/**
 * Small pieces shared by XLSX cell editing and the row and column engine (`xlsx-structure.ts`,
 * loaded on its own when editing starts, so viewers never carry it).
 */
import type { OpcPackage } from '../ooxml/package';

/** A change Excel refuses, or that this editor cannot write without damaging the file. */
export class XlsxEditError extends Error {
  override name = 'XlsxEditError';
}

/** Parts changed so far, over the original package. Cheap to copy: texts are shared. */
export class PartOverlay {
  constructor(
    readonly pkg: OpcPackage,
    private readonly changed = new Map<string, { path: string; text: string | null }>(),
  ) {}

  text(path: string): string | undefined {
    const c = this.changed.get(path.toLowerCase());
    if (c) return c.text ?? undefined;
    return this.pkg.text(path);
  }

  /** Sets a part's text (null deletes it). */
  set(path: string, text: string | null): void {
    if (text !== null && text === this.text(path)) return;
    this.changed.set(path.toLowerCase(), { path, text });
  }

  clone(): PartOverlay {
    return new PartOverlay(this.pkg, new Map(this.changed));
  }

  /** Changed parts, by path as first written. */
  changes(): Iterable<{ path: string; text: string | null }> {
    return this.changed.values();
  }

  get size(): number {
    return this.changed.size;
  }
}
