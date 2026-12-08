import type { RegionTarget } from '../types';
import { arr, Collector, isFiniteNumber, isIndex, isObject, polygonBox, str, type AdapterOptions, type AdapterResult } from './common';

/** A flat polygon [x1, y1, x2, y2, …] from numbers or {x, y} / {X, Y} points; undefined when any number is bad. */
function flatPolygon(v: unknown): number[] | undefined {
  const list = arr(v);
  const flat: number[] = [];
  for (const p of list) {
    if (isFiniteNumber(p)) flat.push(p);
    else if (isObject(p) && isFiniteNumber(p.x ?? p.X) && isFiniteNumber(p.y ?? p.Y)) flat.push((p.x ?? p.X) as number, (p.y ?? p.Y) as number);
    else return undefined;
  }
  return flat.length >= 6 && flat.length % 2 === 0 && flat.every((n) => n >= 0) ? flat : undefined;
}

// ---------------------------------------------------------------------------------------------
// Azure AI Document Intelligence

/**
 * Azure AI Document Intelligence (formerly Form Recognizer) layout and prebuilt models. Every
 * element of `analyzeResult` (paragraphs, lines, words, tables, cells, key-value pairs, fields)
 * has `boundingRegions: [{ pageNumber, polygon }]`. `pageNumber` is 1-based; `polygon` is the
 * corners clockwise from top left, `[x1, y1, …, x4, y4]`, from the page's top-left corner, in the
 * page's `unit`: inches for PDF and TIFF, pixels for images.
 */
export interface AzureLayoutOptions extends AdapterOptions {
  /** `analyzeResult.pages`, to read each page's `unit`. */
  pages?: ReadonlyArray<unknown>;
  /** The unit when `pages` doesn't say. Default `'inch'`. */
  unit?: 'inch' | 'pixel';
}

/** What `fromAzureLayout` puts in each citation's `data`. */
export interface AzureCitationData {
  provider: 'azure';
  /** The element's `content`, when an element was given. */
  content?: string;
  region: Record<string, unknown>;
}

/**
 * Turn Azure bounding regions into region citations, one per region (an element that runs over a
 * page break has one region per page). Pass `boundingRegions`, an element that has them, or a list
 * of elements.
 */
export function fromAzureLayout(input: unknown, options?: AzureLayoutOptions): AdapterResult {
  const out = new Collector('azure', options);
  const units = new Map<number, string>();
  for (const p of arr(options?.pages)) if (isObject(p) && isIndex(p.pageNumber) && typeof p.unit === 'string') units.set(p.pageNumber, p.unit);

  const visit = (region: unknown, content: string | undefined) => {
    if (!isObject(region)) {
      out.skip(region, 'bad-value', 'not an object');
      return;
    }
    const page = region.pageNumber;
    const polygon = flatPolygon(region.polygon);
    if (!isIndex(page) || page < 1 || !polygon) {
      out.skip(region, 'bad-value', 'needs a pageNumber from 1 and a polygon of finite numbers');
      return;
    }
    const unit = units.get(page) ?? options?.unit ?? 'inch';
    const target: RegionTarget = { type: 'region', page, box: polygonBox(polygon), polygon, units: unit === 'pixel' ? 'px' : 'in', origin: 'top-left' };
    const data: AzureCitationData = { provider: 'azure', region };
    if (content) data.content = content;
    out.add(target, data);
  };

  const items = Array.isArray(input) ? input : [input];
  for (const item of items) {
    if (isObject(item) && Array.isArray(item.boundingRegions)) for (const r of item.boundingRegions) visit(r, str(item.content));
    else visit(item, undefined);
  }
  return out.result();
}

// ---------------------------------------------------------------------------------------------
// AWS Textract

/**
 * AWS Textract `Blocks` (DetectDocumentText, AnalyzeDocument, and their async Get… results).
 * `Geometry.BoundingBox` is `{ Left, Top, Width, Height }` and `Geometry.Polygon` a list of
 * `{ X, Y }`, both as fractions of the page from its top-left corner. `Page` is 1-based and left
 * out by the synchronous APIs, which read one page.
 */
export interface TextractOptions extends AdapterOptions {
  /** Only these block ids, in this order (for example the blocks an answer cites). */
  ids?: ReadonlyArray<string>;
  /** Only these block types. Default: every type but `PAGE`. Ignored with `ids`. */
  types?: ReadonlyArray<string>;
}

/** What `fromTextract` puts in each citation's `data`. */
export interface TextractCitationData {
  provider: 'textract';
  id?: string;
  blockType?: string;
  text?: string;
}

/** Turn Textract blocks into region citations in page fractions. Pass the response or its `Blocks`. */
export function fromTextract(input: unknown, options?: TextractOptions): AdapterResult {
  const out = new Collector('textract', options);
  const blocks = isObject(input) && Array.isArray(input.Blocks) ? input.Blocks : arr(input);
  let chosen: unknown[];
  if (options?.ids) {
    const byId = new Map<string, unknown>();
    for (const b of blocks) if (isObject(b) && typeof b.Id === 'string') byId.set(b.Id, b);
    chosen = [];
    for (const id of options.ids) {
      const b = byId.get(id);
      if (b) chosen.push(b);
      else out.skip(id, 'unknown-source', `no block with Id ${id}`);
    }
  } else {
    const types = options?.types;
    chosen = blocks.filter((b) => isObject(b) && (types ? types.includes(b.BlockType as string) : b.BlockType !== 'PAGE'));
  }

  for (const b of chosen) {
    if (!isObject(b)) {
      out.skip(b, 'bad-value', 'not an object');
      continue;
    }
    const page = b.Page === undefined ? 1 : b.Page;
    const geo = isObject(b.Geometry) ? b.Geometry : {};
    const bb = isObject(geo.BoundingBox) ? geo.BoundingBox : undefined;
    const polygon = flatPolygon(geo.Polygon);
    const box = bb && [bb.Left, bb.Top, bb.Width, bb.Height].every(isFiniteNumber) ? ([bb.Left, bb.Top, bb.Width, bb.Height] as [number, number, number, number]) : polygon ? polygonBox(polygon) : undefined;
    if (!isIndex(page) || page < 1 || !box || box[2] <= 0 || box[3] <= 0) {
      out.skip(b, 'bad-value', 'needs a Page from 1 and a Geometry with a non-empty BoundingBox or Polygon');
      continue;
    }
    const target: RegionTarget = { type: 'region', page, box, units: 'fraction', origin: 'top-left' };
    if (polygon) target.polygon = polygon;
    const data: TextractCitationData = { provider: 'textract' };
    const id = str(b.Id), blockType = str(b.BlockType), text = str(b.Text);
    if (id) data.id = id;
    if (blockType) data.blockType = blockType;
    if (text) data.text = text;
    out.add(target, data);
  }
  return out.result();
}
