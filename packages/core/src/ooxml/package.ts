import { unzipSync } from 'fflate';
import { readZip, readZipEntry, readZipEntryHead, ZIP_BOMB_RATIO, ZipBombError, type ZipEntry } from '../zip/archive';
import { attr, elements, parseXml, type XmlElement } from '../xml/parse';

export interface Relationship {
  id: string;
  type: string;
  /** Absolute part path inside the package (no leading slash), or the URL for external targets. */
  target: string;
  external: boolean;
}

const decoder = new TextDecoder();

/** Resolve a relationship target against the part that owns the relationship. */
export function resolvePartPath(fromPart: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const base = fromPart.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') base.pop();
    else if (seg !== '.' && seg !== '') base.push(seg);
  }
  return base.join('/');
}

/** An Open Packaging Conventions (OPC) package: the ZIP container behind DOCX, XLSX and PPTX. */
/** All parts together may unpack to at most this, or ZIP_BOMB_RATIO × the file's size if larger. */
const MIN_UNPACK_BUDGET = 64 * 1024 * 1024;

export class OpcPackage {
  /** Entries from the central directory; each is inflated the first time it is read. */
  private readonly entries = new Map<string, ZipEntry>();
  private readonly files = new Map<string, Uint8Array>();
  private readonly lowerIndex = new Map<string, string>();
  private readonly xmlCache = new Map<string, XmlElement | undefined>();
  /** Bytes unpacked so far, against the budget (a small file must not unpack to gigabytes). */
  private unpacked = 0;
  private readonly budget: number;

  constructor(private readonly zip: Uint8Array) {
    this.budget = Math.max(MIN_UNPACK_BUDGET, zip.length * ZIP_BOMB_RATIO);
    let entries: ZipEntry[] | undefined;
    try {
      entries = readZip(zip).entries.filter((e) => !e.isDirectory);
    } catch {
      // A damaged central directory: let fflate try the whole archive.
    }
    if (entries) for (const e of entries) this.entries.set(e.path, e);
    else {
      // Without a directory everything is unpacked now, still within the budget.
      let total = 0;
      const files = unzipSync(zip, {
        filter: (f) => {
          total += f.originalSize;
          if (total > this.budget) throw new ZipBombError('This file would unpack to far more than real files do, so it is not opened.');
          return true;
        },
      });
      for (const [name, data] of Object.entries(files)) this.files.set(name, data);
    }
    for (const name of [...this.entries.keys(), ...this.files.keys()]) this.lowerIndex.set(name.toLowerCase(), name);
  }

  /** Part names are case-insensitive in OPC. */
  private find(path: string): string | undefined {
    const clean = path.replace(/^\//, '');
    return this.entries.has(clean) || this.files.has(clean) ? clean : this.lowerIndex.get(clean.toLowerCase());
  }

  has(path: string): boolean {
    return this.find(path) !== undefined;
  }

  /** Every part name in the package. */
  names(): string[] {
    return [...this.lowerIndex.values()];
  }

  /**
   * A part's bytes. Kept for later reads unless `keep` is false (large parts read once, such as
   * worksheets, are then not held in memory).
   */
  bytes(path: string, keep = true): Uint8Array | undefined {
    const name = this.find(path);
    if (!name) return undefined;
    const cached = this.files.get(name);
    if (cached) return cached;
    const entry = this.entries.get(name);
    if (!entry) return undefined;
    if (this.unpacked + entry.size > this.budget) {
      throw new ZipBombError(`This file would unpack to more than ${Math.round(this.budget / 1048576)} MB, far more than real files do, so it is not opened.`);
    }
    let data: Uint8Array;
    try {
      data = readZipEntry(this.zip, entry);
    } catch (err) {
      // A damaged part counts as missing; a part that would unpack to too much stops the file.
      if (err instanceof ZipBombError) throw err;
      return undefined;
    }
    this.unpacked += data.length;
    if (keep) this.files.set(name, data);
    return data;
  }

  /** About the first `n` bytes of a part as text, without decompressing the rest. */
  head(path: string, n: number): string | undefined {
    const name = this.find(path);
    if (!name) return undefined;
    const cached = this.files.get(name);
    const entry = this.entries.get(name);
    let b: Uint8Array | undefined;
    try {
      b = cached ? cached.subarray(0, n) : entry ? readZipEntryHead(this.zip, entry, n) : undefined;
    } catch {
      return undefined;
    }
    // A UTF-8 sequence cut at the end decodes as U+FFFD, which is harmless here.
    return b ? decoder.decode(b) : undefined;
  }

  text(path: string, keep = true): string | undefined {
    const b = this.bytes(path, keep);
    return b ? decoder.decode(b) : undefined;
  }

  xml(path: string): XmlElement | undefined {
    const key = path.toLowerCase();
    if (!this.xmlCache.has(key)) {
      const t = this.text(path);
      this.xmlCache.set(key, t === undefined ? undefined : parseXml(t));
    }
    return this.xmlCache.get(key);
  }

  /** Relationships of a part (`xl/workbook.xml` → `xl/_rels/workbook.xml.rels`), keyed by id. */
  rels(partPath: string): Map<string, Relationship> {
    const parts = partPath.split('/');
    const file = parts.pop()!;
    const relsPath = [...parts, '_rels', `${file}.rels`].join('/');
    const doc = this.xml(relsPath);
    const map = new Map<string, Relationship>();
    for (const r of elements(doc, 'Relationship')) {
      const id = attr(r, 'Id') ?? '';
      const target = attr(r, 'Target') ?? '';
      const external = attr(r, 'TargetMode') === 'External';
      map.set(id, { id, type: attr(r, 'Type') ?? '', target: external ? target : resolvePartPath(partPath, target), external });
    }
    return map;
  }

  /** First relationship of a part whose type ends with `/typeSuffix`. */
  relOfType(partPath: string, typeSuffix: string): Relationship | undefined {
    for (const r of this.rels(partPath).values()) if (r.type.endsWith(`/${typeSuffix}`)) return r;
    return undefined;
  }

  /** The main document part from the package relationships (`_rels/.rels`). */
  mainPart(): string | undefined {
    const doc = this.xml('_rels/.rels');
    for (const r of elements(doc, 'Relationship')) {
      if ((attr(r, 'Type') ?? '').endsWith('/officeDocument')) return resolvePartPath('', attr(r, 'Target') ?? '');
    }
    return undefined;
  }
}
