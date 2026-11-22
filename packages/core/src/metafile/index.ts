/**
 * EMF / WMF pictures. Office files embed them for clip art, charts pasted from other apps, Equation
 * Editor formulas and OLE previews; browsers can't show them, so they are converted to SVG.
 */
import { convertEmf, metafileToSvg, type MetafileSvg } from './emf';
import { convertWmf } from './wmf';

export { convertEmf, convertWmf, metafileToSvg };
export type { MetafileSvg };

export const isMetafileMime = (mime: string | undefined) => mime === 'image/emf' || mime === 'image/wmf' || mime === 'image/x-emf' || mime === 'image/x-wmf';

/** Convert to SVG bytes for use as an image, or undefined when the picture can't be drawn. */
export function metafileToSvgBytes(bytes: Uint8Array): Uint8Array | undefined {
  try {
    return new TextEncoder().encode(metafileToSvg(bytes).svg);
  } catch {
    return undefined;
  }
}
