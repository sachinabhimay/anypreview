/** OpenDocument text in a shape or cell → the slide model's text body. */
import { safeHref } from '../links';
import type { SlideTextRun, TextBody, TextParagraph } from '../pptx/types';
import { attr, element, elements, localName, type XmlElement } from '../xml/parse';
import { color, lengthPx, odfText, sizePt, type OdfStyles, type StyleProps } from './common';

/** A run without its text. */
type RunStyle = Omit<SlideTextRun, 'text'>;

interface TextContext {
  /** The shape's style. */
  props: StyleProps;
  base: RunStyle;
  st: OdfStyles;
}

/** text-properties → run style, over the style around it. */
function runOf(t: Record<string, string>, base: RunStyle, st: OdfStyles): RunStyle {
  const size = sizePt(t['font-size'], base.size) ?? base.size;
  const pos = t['text-position'];
  return {
    ...base,
    size,
    font: st.fontFamily(t) ?? base.font,
    bold: t['font-weight'] ? t['font-weight'] === 'bold' || Number(t['font-weight']) >= 600 : base.bold,
    italic: t['font-style'] ? t['font-style'] === 'italic' : base.italic,
    underline: t['text-underline-style'] ? t['text-underline-style'] !== 'none' : base.underline,
    strike: t['text-line-through-style'] ? t['text-line-through-style'] !== 'none' : base.strike,
    color: color(t.color) ?? base.color,
    baseline: pos ? (pos.startsWith('super') || Number.parseFloat(pos) > 0 ? 30 : pos.startsWith('sub') || Number.parseFloat(pos) < 0 ? -25 : undefined) : undefined,
  };
}

/** A paragraph's content as runs. */
function runsOf(p: XmlElement, base: RunStyle, st: OdfStyles): SlideTextRun[] {
  const runs: SlideTextRun[] = [];
  const walk = (el: XmlElement, style: RunStyle, link?: string) => {
    for (const c of el.children) {
      if (typeof c === 'string') {
        if (c) runs.push({ ...style, text: c, link });
        continue;
      }
      const n = localName(c.name);
      if (n === 'span') walk(c, runOf(st.props(attr(c, 'style-name'), 'text').text, style, st), link);
      else if (n === 'a') walk(c, style, safeHref(attr(c, 'href')));
      else if (n === 'line-break') runs.push({ ...style, text: '', isBreak: true });
      else if (n === 's') runs.push({ ...style, text: ' '.repeat(Number(attr(c, 'c') ?? 1)), link });
      else if (n === 'tab') runs.push({ ...style, text: '\t', link });
      else runs.push({ ...style, text: odfText(c), link });
    }
  };
  walk(p, base);
  return runs;
}

/** A text:p / text:h. `base`: the run style around it. */
function paragraph(p: XmlElement, level: number, { props, base, st }: TextContext, bullet?: TextParagraph['bullet']): TextParagraph {
  const pp = st.props(attr(p, 'style-name'), 'paragraph');
  const pa = { ...props.paragraph, ...pp.paragraph };
  const run0 = runOf(pp.text, base, st);
  const align = pa['text-align'];
  const lh = pa['line-height'];
  return {
    align: align === 'center' ? 'center' : align === 'end' || align === 'right' ? 'right' : align === 'justify' ? 'justify' : 'left',
    level,
    marginLeft: lengthPx(pa['margin-left']),
    indent: lengthPx(pa['text-indent']),
    spaceBefore: lengthPx(pa['margin-top']),
    spaceAfter: lengthPx(pa['margin-bottom']),
    lineSpacing: lh?.endsWith('%') ? { pct: Number(lh.slice(0, -1)) } : lh && lh !== 'normal' ? { pt: (lengthPx(lh) * 72) / 96 } : undefined,
    bullet,
    runs: runsOf(p, run0, st),
    endSize: run0.size,
  };
}

/** A text:list: its paragraphs with their bullets. */
function listParagraphs(el: XmlElement, level: number, styleName: string | undefined, context: TextContext): TextParagraph[] {
  const out: TextParagraph[] = [];
  const ls = attr(el, 'style-name') ?? styleName;
  const lsEl = ls ? context.st.listStyles.get(ls) : undefined;
  const lv = elements(lsEl).find((e) => Number(attr(e, 'level')) === level);
  let counter = 0;
  for (const item of elements(el)) {
    for (const c of elements(item)) {
      const n = localName(c.name);
      if (n === 'p' || n === 'h') {
        counter++;
        let bullet: TextParagraph['bullet'];
        if (lv && localName(lv.name) === 'list-level-style-bullet') bullet = { text: attr(lv, 'bullet-char') ?? '•', color: color(attr(element(lv, 'text-properties'), 'color')) };
        else if (lv && localName(lv.name) === 'list-level-style-number') bullet = { text: `${attr(lv, 'num-prefix') ?? ''}${counter}${attr(lv, 'num-suffix') ?? '.'}` };
        // Presentation outlines are lists without a visible bullet when the style says none.
        out.push(paragraph(c, level - 1, context, localName(item.name) === 'list-header' ? undefined : bullet));
      } else if (n === 'list') out.push(...listParagraphs(c, level + 1, ls, context));
    }
  }
  return out;
}

/** The text of a shape or cell; undefined when there is none. */
export function textBody(container: XmlElement, props: StyleProps, st: OdfStyles): TextBody | undefined {
  const g = props.graphic;
  const context: TextContext = { props, base: runOf(props.text, { size: 18 }, st), st };
  const paragraphs: TextParagraph[] = [];
  for (const c of elements(container)) {
    const n = localName(c.name);
    if (n === 'p' || n === 'h') paragraphs.push(paragraph(c, 0, context));
    else if (n === 'list') paragraphs.push(...listParagraphs(c, 1, undefined, context));
  }
  if (!paragraphs.length || paragraphs.every((p) => !p.runs.some((r) => r.text.trim()))) return undefined;
  const va = g['textarea-vertical-align'];
  return {
    insets: { l: lengthPx(g['padding-left'], 9.6), t: lengthPx(g['padding-top'], 4.8), r: lengthPx(g['padding-right'], 9.6), b: lengthPx(g['padding-bottom'], 4.8) },
    anchor: va === 'middle' ? 'middle' : va === 'bottom' ? 'bottom' : 'top',
    anchorCenter: g['textarea-horizontal-align'] === 'center',
    wrap: g['wrap-option'] !== 'no-wrap',
    fontScale: 1,
    lineReduction: 0,
    columns: 1,
    paragraphs,
  };
}
