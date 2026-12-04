/**
 * WCAG contrast helpers: measure two colours, and nudge a foreground colour toward black or white
 * just far enough to reach a target ratio (keeping its hue), for theme colours we don't control.
 */

type Rgb = [number, number, number];

function parseHex(hex: string): Rgb | undefined {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(hex.trim());
  if (!m) return undefined;
  const h = m[1]!.length === 3 ? m[1]!.replace(/./g, '$&$&') : m[1]!;
  return [Number.parseInt(h.slice(0, 2), 16), Number.parseInt(h.slice(2, 4), 16), Number.parseInt(h.slice(4, 6), 16)];
}

const toHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

function luminance([r, g, b]: Rgb): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrastRatio(a: string, b: string): number {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return 21;
  const [l1, l2] = [luminance(ca), luminance(cb)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

/**
 * The colour, moved toward black (light backgrounds) or white (dark ones) in small steps until it
 * reaches `ratio` against every background. Unchanged if it already does.
 */
export function ensureContrast(fg: string, backgrounds: string[], ratio = 4.5): string {
  const c = parseHex(fg);
  if (!c) return fg;
  if (backgrounds.every((bg) => contrastRatio(fg, bg) >= ratio)) return fg;
  const darkBg = backgrounds.every((bg) => luminance(parseHex(bg) ?? [255, 255, 255]) < 0.2);
  const target: Rgb = darkBg ? [255, 255, 255] : [0, 0, 0];
  for (let t = 0.04; t <= 1; t += 0.04) {
    const mixed = toHex(c.map((v, i) => v + (target[i]! - v) * t) as Rgb);
    if (backgrounds.every((bg) => contrastRatio(mixed, bg) >= ratio)) return mixed;
  }
  return toHex(target);
}
