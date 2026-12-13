/** OpenDocument text styles → the Word model's run, paragraph and border styles. */
import type { BorderLine, Borders, LineSpacing, ParagraphStyle, RunStyle, TabStopDef } from '../docx/types';
import { attr, element, elements } from '../xml/parse';
import { border, color, lengthPx, sizePt, type OdfStyles, type StyleProps } from './common';

export function borderLine(v: string | undefined): BorderLine | undefined {
  const b = border(v);
  if (!b) return undefined;
  const style = b.style === 'double' || b.style === 'dotted' || b.style === 'dashed' ? b.style : 'solid';
  return { style, width: b.width, color: b.color };
}

export function borders(p: Record<string, string>): Borders | undefined {
  const all = p.border;
  const out: Borders = { top: borderLine(p['border-top'] ?? all), right: borderLine(p['border-right'] ?? all), bottom: borderLine(p['border-bottom'] ?? all), left: borderLine(p['border-left'] ?? all) };
  return out.top || out.right || out.bottom || out.left ? out : undefined;
}

/** text-properties → run style. */
export function runStyle(t: Record<string, string>, st: OdfStyles, base: RunStyle): RunStyle {
  const out: RunStyle = { ...base };
  const family = st.fontFamily(t);
  if (family) out.fontFamily = family;
  const size = sizePt(t['font-size'], base.size ?? 12);
  if (size) out.size = size;
  if (t['font-weight']) out.bold = t['font-weight'] === 'bold' || Number(t['font-weight']) >= 600;
  if (t['font-style']) out.italic = t['font-style'] === 'italic' || t['font-style'] === 'oblique';
  const u = t['text-underline-style'];
  if (u) out.underline = u === 'none' ? undefined : t['text-underline-type'] === 'double' ? 'double' : u === 'dotted' ? 'dotted' : u === 'dash' || u === 'long-dash' ? 'dashed' : u === 'wave' ? 'wavy' : t['text-underline-width'] === 'bold' ? 'thick' : 'single';
  if (t['text-underline-color'] && t['text-underline-color'] !== 'font-color') out.underlineColor = color(t['text-underline-color']);
  if (t['text-line-through-style']) out.strike = t['text-line-through-style'] !== 'none';
  if (t.color) out.color = color(t.color);
  if (t['background-color'] && t['background-color'] !== 'transparent') out.highlight = color(t['background-color']);
  const pos = t['text-position'];
  if (pos) out.vertAlign = pos.startsWith('super') || Number.parseFloat(pos) > 0 ? 'superscript' : pos.startsWith('sub') || Number.parseFloat(pos) < 0 ? 'subscript' : undefined;
  if (t['font-variant'] === 'small-caps') out.smallCaps = true;
  if (t['text-transform'] === 'uppercase') out.caps = true;
  if (t['letter-spacing'] && t['letter-spacing'] !== 'normal') out.spacing = lengthPx(t['letter-spacing']);
  if (t.display === 'none') out.hidden = true;
  return out;
}

function lineSpacing(p: Record<string, string>): LineSpacing | undefined {
  const lh = p['line-height'];
  if (lh?.endsWith('%')) return { rule: 'auto', multiple: Number(lh.slice(0, -1)) / 100 };
  if (lh && lh !== 'normal') return { rule: 'exact', px: lengthPx(lh) };
  if (p['line-height-at-least']) return { rule: 'atLeast', px: lengthPx(p['line-height-at-least']) };
  return undefined;
}

/** paragraph-properties → paragraph style, without its tab stops. */
export function paragraphStyle(p: StyleProps): ParagraphStyle {
  const pp = p.paragraph;
  const align = pp['text-align'];
  return {
    align: align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right' : align === 'justify' ? 'justify' : 'left',
    indentLeft: lengthPx(pp['margin-left']),
    indentRight: lengthPx(pp['margin-right']),
    firstLine: lengthPx(pp['text-indent']),
    spaceBefore: lengthPx(pp['margin-top']),
    spaceAfter: lengthPx(pp['margin-bottom']),
    line: lineSpacing(pp),
    shading: pp['background-color'] && pp['background-color'] !== 'transparent' ? color(pp['background-color']) : undefined,
    borders: borders(pp),
    rtl: pp['writing-mode']?.startsWith('rl'),
    widowControl: true,
    keepLines: pp['keep-together'] === 'always',
  };
}

/** A paragraph style's tab stops, from the nearest style up its parents that sets them. */
export function tabStops(styleName: string | undefined, st: OdfStyles): TabStopDef[] | undefined {
  const out: TabStopDef[] = [];
  const seen = new Set<string>();
  for (let n = styleName; n && !seen.has(n); ) {
    seen.add(n);
    const s = st.element(n, 'paragraph');
    const ts = element(element(s, 'paragraph-properties'), 'tab-stops');
    for (const t of elements(ts, 'tab-stop')) {
      const type = attr(t, 'type');
      const leader = attr(t, 'leader-text');
      out.push({
        pos: lengthPx(attr(t, 'position')),
        align: type === 'center' ? 'center' : type === 'right' ? 'right' : type === 'char' ? 'decimal' : 'left',
        leader: leader === '.' ? 'dot' : leader === '-' ? 'hyphen' : leader === '_' ? 'underscore' : undefined,
      });
    }
    if (ts) break;
    n = attr(s, 'parent-style-name');
  }
  return out.length ? out.sort((a, b) => a.pos - b.pos) : undefined;
}
