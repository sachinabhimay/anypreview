import { unzipSync } from 'fflate';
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
export class OpcPackage {
  private readonly files: Record<string, Uint8Array>;
  private readonly lowerIndex = new Map<string, string>();
  private readonly xmlCache = new Map<string, XmlElement | undefined>();

  constructor(bytes: Uint8Array) {
    this.files = unzipSync(bytes);
    for (const name of Object.keys(this.files)) this.lowerIndex.set(name.toLowerCase(), name);
  }

  /** Part names are case-insensitive in OPC. */
  private find(path: string): string | undefined {
    const clean = path.replace(/^\//, '');
    return this.files[clean] ? clean : this.lowerIndex.get(clean.toLowerCase());
  }

  has(path: string): boolean {
    return this.find(path) !== undefined;
  }

  bytes(path: string): Uint8Array | undefined {
    const name = this.find(path);
    return name ? this.files[name] : undefined;
  }

  text(path: string): string | undefined {
    const b = this.bytes(path);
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
