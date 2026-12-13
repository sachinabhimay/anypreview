import { useEffect, useState } from 'react';
import type { FontStyle } from '@anypreview/core';
import { fontFamily } from '../../fonts';

/**
 * Text measurement for spreadsheet cells, used to decide when a number no longer fits its column
 * (Excel then shortens General numbers, or fills the cell with "#").
 */

/** Horizontal padding plus the right border of a cell. */
export const CELL_CHROME = 7;

let ctx: CanvasRenderingContext2D | null | undefined;
const cache = new Map<string, number>();

export function fontString(font: Partial<FontStyle>): string {
  return `${font.italic ? 'italic ' : ''}${font.bold ? 700 : 400} ${font.size ?? 11}pt ${fontFamily(font.name ?? 'Calibri')}`;
}

/** Width of `text` in CSS px at 100% zoom. */
export function measureText(text: string, font: string): number {
  const key = `${font}\u0000${text}`;
  let w = cache.get(key);
  if (w !== undefined) return w;
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * 7;
  ctx.font = font;
  w = ctx.measureText(text).width;
  if (cache.size > 20_000) cache.clear();
  cache.set(key, w);
  return w;
}

/** Re-render once web fonts finish loading, so measurements use the real font. */
export function useFontsVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fonts) return;
    let alive = true;
    const bump = () => {
      if (!alive) return;
      cache.clear();
      setVersion((v) => v + 1);
    };
    fonts.addEventListener?.('loadingdone', bump);
    return () => {
      alive = false;
      fonts.removeEventListener?.('loadingdone', bump);
    };
  }, []);
  return version;
}

/** Shorter renderings of a General-format number, most precise first (as Excel tries them). */
function generalCandidates(value: number): string[] {
  const out: string[] = [];
  const abs = Math.abs(value);
  if (abs >= 1 || value === 0) {
    // Fewer decimals while the integer part still fits.
    const intDigits = abs >= 1 ? Math.floor(Math.log10(abs)) + 1 : 1;
    for (let d = Math.max(0, 10 - intDigits); d >= 0; d--) out.push(String(Number(value.toFixed(d))));
  } else {
    for (let d = 10; d >= 1; d--) out.push(String(Number(value.toFixed(d))));
  }
  // Then scientific notation with shrinking mantissas.
  for (let d = 5; d >= 0; d--) {
    const [mant, exp] = value.toExponential(d).split('e') as [string, string];
    const e = Number(exp);
    out.push(`${trimFraction(mant)}E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}`);
  }
  // Zero after rounding is not a faithful display of a non-zero number.
  return [...new Set(out)].filter((s) => value === 0 || Number(s.replace('E', 'e')) !== 0);
}

/**
 * What a number or date cell shows in `available` px: its text if it fits; for General numbers a
 * shorter rounding; otherwise "#" repeated to fill the cell.
 */
export function fitNumber(text: string, value: number, general: boolean, available: number, font: string): string {
  if (measureText(text, font) <= available) return text;
  if (general) {
    for (const c of generalCandidates(value)) if (c.length < text.length && measureText(c, font) <= available) return c;
  }
  const hash = measureText('#', font);
  return '#'.repeat(Math.max(0, Math.floor(available / hash)));
}

/** A decimal without trailing zeros in its fraction (`1.500` → `1.5`, `2.000` → `2`). */
function trimFraction(s: string): string {
  if (!s.includes('.')) return s;
  let end = s.length;
  while (s[end - 1] === '0') end--;
  if (s[end - 1] === '.') end--;
  return s.slice(0, end);
}
