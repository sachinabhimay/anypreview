import type { SlideElement } from '@anypreview/core';
import type { CitationSlideShape } from '../../citations/hosts';

type Place = (x: number, y: number) => [number, number];

/**
 * A slide's own shapes for citations (C3), depth first, in slide pixels. Group members are placed
 * in their group's box and turned with it: a group's flips and rotation (applied about its centre,
 * as the slide draws it) move each member's centre and turn its box (C3B).
 */
export function citationShapes(elements: readonly SlideElement[]): CitationSlideShape[] {
  const out: CitationSlideShape[] = [];
  const walk = (list: readonly SlideElement[], depth: number, ox: number, oy: number, place: Place, mirrored: boolean, turn: number) => {
    for (const e of list) {
      if (e.inherited) continue;
      const rot = Number.isFinite(e.rotation) ? e.rotation : 0;
      const [cx, cy] = place(ox + e.x + e.w / 2, oy + e.y + e.h / 2);
      // A mirrored box turned by r is the same box turned by -r.
      const rotation = norm((mirrored ? -rot : rot) + turn);
      out.push({ id: e.shapeId, name: e.shapeName, x: cx - e.w / 2, y: cy - e.h / 2, w: e.w, h: e.h, rotation, depth });
      if (e.type !== 'group') continue;
      // Members are drawn in the group's box: flipped, then turned about its centre.
      const gx = ox + e.x + e.w / 2;
      const gy = oy + e.y + e.h / 2;
      const a = (rot * Math.PI) / 180;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const sx = e.flipH ? -1 : 1;
      const sy = e.flipV ? -1 : 1;
      const inner: Place = (x, y) => {
        const dx = (x - gx) * sx;
        const dy = (y - gy) * sy;
        return place(gx + dx * cos - dy * sin, gy + dx * sin + dy * cos);
      };
      const flips = (e.flipH ? 1 : 0) + (e.flipV ? 1 : 0);
      // Inside a mirrored parent, this group's own turn reads the other way.
      walk(e.children, depth + 1, ox + e.x, oy + e.y, inner, mirrored !== (flips % 2 === 1), norm((mirrored ? -rot : rot) + turn));
    }
  };
  walk(elements, 0, 0, 0, (x, y) => [x, y], false, 0);
  return out;
}

const norm = (deg: number) => {
  const d = Math.round((((deg % 360) + 360) % 360) * 1e6) / 1e6;
  return d === 360 ? 0 : d;
};
