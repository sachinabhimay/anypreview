/**
 * Slide citations: a whole slide (outlined like a cited page), or one shape on it, found by name,
 * id or place, drawn as a region in the slide's overlay layer (C2). Loaded on demand by the matcher.
 */
import { clipToPage } from './region';
import type { CitationSlideShape, CitationSlides } from './hosts';
import type { CitationResult, SlideTarget } from './types';

/** The shape a citation names: a 0-based place among the slide's own shapes, or a name or id. */
export function findShape(shapes: readonly CitationSlideShape[], key: string | number): CitationSlideShape | undefined {
  if (typeof key === 'number') return Number.isInteger(key) && key >= 0 ? shapes.filter((s) => s.depth === 0)[key] : undefined;
  const want = key.trim().toLowerCase();
  if (!want) return undefined;
  // Ids: `4`, `#4`; a SmartArt shape's GUID with or without braces, in any case (C3E).
  const bare = (s: string) => {
    const t = s.toLowerCase();
    return t.startsWith('{') && t.endsWith('}') ? t.slice(1, -1) : t;
  };
  const id = bare(want.startsWith('#') ? want.slice(1) : want);
  return shapes.find((s) => s.name?.trim().toLowerCase() === want) ?? shapes.find((s) => s.id !== undefined && bare(s.id) === id);
}

/** The shape's corners (turned by its rotation) in fractions of the slide. */
export function shapeCorners(s: CitationSlideShape, width: number, height: number): number[] {
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  const a = ((Number.isFinite(s.rotation) ? s.rotation : 0) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const out: number[] = [];
  for (const [dx, dy] of [
    [-s.w / 2, -s.h / 2],
    [s.w / 2, -s.h / 2],
    [s.w / 2, s.h / 2],
    [-s.w / 2, s.h / 2],
  ] as const) {
    out.push((cx + dx * cos - dy * sin) / width, (cy + dx * sin + dy * cos) / height);
  }
  return out;
}

/** Resolve a slide citation against the deck (§6: slide out of range, unknown shape). */
export function resolveSlide(id: string, t: SlideTarget, deck: CitationSlides | undefined): CitationResult {
  if (!deck) return { id, status: 'unsupported', reason: 'target' };
  if (!Number.isInteger(t.slide) || t.slide < 1 || t.slide > deck.count) return { id, status: 'not-found', reason: 'out-of-range' };
  const page = t.slide;
  if (t.shape === undefined || t.shape === null) return { id, status: 'found', page, pageEnd: page };
  if (typeof t.shape !== 'string' && typeof t.shape !== 'number') return { id, status: 'not-found', reason: 'invalid', page };
  const shape = findShape(deck.shapes(page - 1) ?? [], t.shape);
  if (!shape) return { id, status: 'not-found', reason: typeof t.shape === 'number' ? 'out-of-range' : 'no-match', page };
  if (!(shape.w > 0 || shape.h > 0) || !(deck.width > 0) || !(deck.height > 0)) return { id, status: 'not-found', reason: 'invalid', page };
  // A line has no width or height: give it a hairline box so it can be outlined.
  const thin = { ...shape, w: Math.max(shape.w, 2), h: Math.max(shape.h, 2), x: shape.w > 0 ? shape.x : shape.x - 1, y: shape.h > 0 ? shape.y : shape.y - 1 };
  const region = clipToPage(shapeCorners(thin, deck.width, deck.height));
  if (!region.length) return { id, status: 'not-found', reason: 'out-of-range', page };
  return { id, status: 'found', page, pageEnd: page, region };
}
