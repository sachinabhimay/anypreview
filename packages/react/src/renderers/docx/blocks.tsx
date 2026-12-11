import { createContext, useContext, useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { Block, BorderLine, DocxRevision, Inline, Paragraph, ParagraphStyle, RunStyle, Table } from '@anypreview/core';
import { fontFamily, singleLineFactor } from '../../fonts';
import { ChartView } from '../../chart/ChartView';
import { ElementView, SlideContext } from '../pptx/slide';
import { CopyTab } from '../../CopyTab';
import { useI18n } from '../../messages';
import { tablePiece } from './tableGrid';
import type { CellClip } from './paginate';

export interface DocxRenderContext {
  /** Package path → blob: URL. */
  media: Map<string, string>;
  pageNumber: number;
  pageCount: number;
  tabSize: number;
  onInternalLink: (anchor: string) => void;
  /** Changes when fonts finish loading, so tab stops are re-measured. */
  layoutEpoch: number;
  /** Tracked changes, and the colour of each author's (All Markup). */
  revisions?: DocxRevision[];
  authors?: string[];
}

/** One colour per author of tracked changes, as Word picks them (by author, in order). */
const AUTHOR_COLORS = ['#b5082e', '#2b579a', '#7a3db8', '#c35400', '#0d7c66', '#a4373a', '#5b6b00', '#8a0c6c'];

/** A piece of a tracked change, drawn as Word's All Markup does: colour by author, and the change's own marks. */
function RevisionMark({ rev, children }: { rev: number; children: ReactNode }) {
  const ctx = useContext(DocxContext);
  const { m, locale } = useI18n();
  const r = ctx.revisions?.[rev];
  if (!r) return children;
  const color = AUTHOR_COLORS[Math.max(0, ctx.authors?.indexOf(r.author ?? '') ?? 0) % AUTHOR_COLORS.length];
  const date = r.date && !Number.isNaN(new Date(r.date).getTime()) ? new Date(r.date).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '';
  const title = [m.changeKind(r.kind, r.target), r.author ?? m.unknownAuthor, date].filter(Boolean).join(' · ');
  const Tag = r.kind === 'del' || r.kind === 'moveFrom' ? 'del' : r.kind === 'format' ? 'span' : 'ins';
  return (
    <Tag className={`dp-docx__rev dp-docx__rev--${r.kind}`} data-rev={rev} title={title} style={{ color, textDecorationColor: color }}>
      {children}
    </Tag>
  );
}

export const DocxContext = createContext<DocxRenderContext>({
  media: new Map(),
  pageNumber: 1,
  pageCount: 1,
  tabSize: 48,
  onInternalLink: () => {},
  layoutEpoch: 0,
});

// ---------- CSS mapping ----------

export function runCss(s: RunStyle): CSSProperties {
  const css: CSSProperties = {};
  if (s.fontFamily) css.fontFamily = fontFamily(s.fontFamily);
  if (s.size) css.fontSize = `${s.size}pt`;
  if (s.bold) css.fontWeight = 700;
  if (s.italic) css.fontStyle = 'italic';
  const lines = [s.underline ? 'underline' : '', s.strike || s.doubleStrike ? 'line-through' : ''].filter(Boolean);
  if (lines.length) {
    css.textDecorationLine = lines.join(' ');
    if (s.underline === 'double' || s.doubleStrike) css.textDecorationStyle = 'double';
    else if (s.underline === 'dotted') css.textDecorationStyle = 'dotted';
    else if (s.underline === 'dashed') css.textDecorationStyle = 'dashed';
    else if (s.underline === 'wavy') css.textDecorationStyle = 'wavy';
    if (s.underline === 'thick') css.textDecorationThickness = '2px';
    if (s.underlineColor) css.textDecorationColor = s.underlineColor;
  }
  if (s.color) css.color = s.color;
  if (s.highlight ?? s.shading) css.backgroundColor = s.highlight ?? s.shading;
  if (s.vertAlign) {
    css.verticalAlign = s.vertAlign === 'superscript' ? 'super' : 'sub';
    css.fontSize = `${(s.size ?? 11) * 0.65}pt`;
    css.lineHeight = 0;
  }
  if (s.caps) css.textTransform = 'uppercase';
  if (s.smallCaps) css.fontVariant = 'small-caps';
  if (s.spacing) css.letterSpacing = `${s.spacing}px`;
  return css;
}

function borderCss(b: BorderLine | undefined): string | undefined {
  if (!b) return undefined;
  if (b.style === 'none') return 'none';
  return `${b.width}px ${b.style} ${b.color}`;
}

export function paragraphCss(p: Paragraph): CSSProperties {
  const s = p.style;
  const css: CSSProperties = {
    ...runCss({ ...p.markStyle, underline: undefined, strike: undefined, highlight: undefined, shading: undefined, vertAlign: undefined }),
    // Vertical spacing lives on the block wrapper (see BlockBox), so it adds up like Word's and
    // floating images can keep flowing into the following paragraphs.
    margin: `0 ${s.indentRight}px 0 ${s.indentLeft}px`,
    textIndent: s.firstLine || undefined,
    textAlign: s.align,
  };
  const factor = singleLineFactor(p.markStyle.fontFamily);
  if (s.line?.rule === 'auto') css.lineHeight = s.line.multiple * factor;
  else if (s.line?.rule === 'exact') css.lineHeight = `${s.line.px}px`;
  else if (s.line?.rule === 'atLeast') css.lineHeight = `max(${s.line.px}px, ${factor}em)`;
  else css.lineHeight = factor;
  if (s.shading) css.backgroundColor = s.shading;
  if (s.borders) {
    css.borderTop = borderCss(s.borders.top);
    css.borderRight = borderCss(s.borders.right);
    css.borderBottom = borderCss(s.borders.bottom);
    css.borderLeft = borderCss(s.borders.left);
    if (s.borders.top) css.paddingTop = 2;
    if (s.borders.bottom) css.paddingBottom = 2;
    if (s.borders.left) css.paddingLeft = 6;
    if (s.borders.right) css.paddingRight = 6;
  }
  if (s.rtl) css.direction = 'rtl';
  return css;
}

// ---------- inline content ----------

const floatCss = (wrap: 'inline' | 'left' | 'right' | 'block'): CSSProperties =>
  wrap === 'left'
    ? { float: 'left', margin: '0 12px 6px 0' }
    : wrap === 'right'
      ? { float: 'right', margin: '0 0 6px 12px' }
      : wrap === 'block'
        ? { display: 'block', margin: '6px auto' }
        : { verticalAlign: 'bottom' };

function InlineView({ inline }: { inline: Inline }): ReactNode {
  const shown = <InlineContent inline={inline} />;
  if ('rev' in inline && inline.rev !== undefined) return <RevisionMark rev={inline.rev}>{shown}</RevisionMark>;
  if (inline.type === 'text' && inline.former) return <RevisionMark rev={inline.former.rev}>{shown}</RevisionMark>;
  return shown;
}

function InlineContent({ inline }: { inline: Inline }): ReactNode {
  const ctx = useContext(DocxContext);
  const { m } = useI18n();
  switch (inline.type) {
    case 'text':
      // Text covered by review comments is tinted; the comment cards sit in the margin.
      return inline.comments ? (
        <span className="dp-docx__commented" data-comments={inline.comments.join(' ')} style={runCss(inline.style)}>
          {inline.text}
        </span>
      ) : (
        <span style={runCss(inline.style)}>{inline.text}</span>
      );
    case 'commentRef':
      return <span className="dp-docx__commentref" data-comment-ref={inline.id} aria-hidden />;
    case 'drawing':
      // Pre-drawn shapes (SmartArt), drawn with the PowerPoint shape renderer.
      return (
        <span className="dp-docx__drawing" role="group" aria-label={m.diagram} style={{ width: inline.width, height: inline.height, ...floatCss(inline.wrap), display: inline.wrap === 'block' ? 'block' : 'inline-block' }}>
          <SlideContext.Provider value={{ media: ctx.media, onSlideLink: () => {} }}>
            {inline.elements.map((el, i) => (
              <ElementView key={i} el={el} />
            ))}
          </SlideContext.Provider>
        </span>
      );
    case 'tab':
      // Width is set by layoutTabs once the line is laid out.
      return (
        <span className="dp-docx__tab" data-tab style={runCss(inline.style)}>
          {'\t'}
        </span>
      );
    case 'break':
      return <br />;
    case 'field':
      // Page numbers depend on the layout, so search leaves them out.
      return (
        <span style={runCss(inline.style)} data-search-skip>
          {inline.field === 'page' ? ctx.pageNumber : ctx.pageCount}
        </span>
      );
    case 'noteRef':
      return (
        <a className="dp-docx__noteref" data-footnote={inline.kind === 'footnote' ? inline.label : undefined} href={`#dp-note-${inline.kind}-${inline.label}`} style={runCss(inline.style)} onClick={(e) => { e.preventDefault(); ctx.onInternalLink(`dp-note-${inline.kind}-${inline.label}`); }}>
          {inline.label}
        </a>
      );
    case 'link': {
      const internal = inline.href.startsWith('#');
      return (
        <a
          href={internal ? undefined : inline.href}
          target={internal ? undefined : '_blank'}
          rel={internal ? undefined : 'noopener noreferrer nofollow'}
          role={internal ? 'link' : undefined}
          tabIndex={internal ? 0 : undefined}
          className="dp-docx__link"
          onClick={(e) => {
            if (internal) {
              e.preventDefault();
              ctx.onInternalLink(inline.href.slice(1));
            }
          }}
        >
          {inline.children.map((c, i) => (
            <InlineView key={i} inline={c} />
          ))}
        </a>
      );
    }
    case 'image': {
      const src = ctx.media.get(inline.src);
      return src ? (
        // The size in the file decides the shape (Word stretches pictures to it), loaded or not:
        // otherwise a picture measured before it loads would take a different height when drawn.
        <img className="dp-docx__img" src={src} alt={inline.alt ?? ''} width={inline.width} height={inline.height} style={{ ...floatCss(inline.wrap), aspectRatio: inline.width && inline.height ? `${inline.width} / ${inline.height}` : undefined }} draggable={false} />
      ) : null;
    }
    case 'placeholder':
      return (
        <span className="dp-docx__placeholder" style={{ width: inline.width, height: inline.height, ...floatCss(inline.wrap), display: inline.wrap === 'block' ? 'flex' : 'inline-flex' }}>
          {inline.label}
        </span>
      );
    case 'chart':
      return (
        <span className="dp-docx__chart" style={{ width: inline.width, height: inline.height, ...floatCss(inline.wrap), display: inline.wrap === 'block' ? 'block' : 'inline-block' }}>
          <ChartView chart={inline.chart} width={inline.width} height={inline.height} />
        </span>
      );
    case 'textbox':
      return (
        <span
          className="dp-docx__textbox"
          style={{
            width: inline.width,
            minHeight: inline.height,
            backgroundColor: inline.fill,
            border: borderCss(inline.border),
            ...floatCss(inline.wrap),
            display: inline.wrap === 'block' ? 'block' : 'inline-block',
          }}
        >
          <Blocks blocks={inline.blocks} />
        </span>
      );
  }
}

// ---------- blocks ----------

/** Horizontal extent of a DOM range on the line that starts at `lineTop` (handles nested inline elements). */
function lineExtent(range: Range, lineTop: number, lineBottom: number): number {
  let left = Infinity;
  let right = -Infinity;
  for (const r of range.getClientRects()) {
    if (!r.width || r.bottom <= lineTop + 1 || r.top >= lineBottom - 1) continue;
    left = Math.min(left, r.left);
    right = Math.max(right, r.right);
  }
  return right > left ? right - left : 0;
}

/**
 * Word-style tab stops: each tab grows to reach the next stop (custom stops first, then the
 * default grid), honouring left / centre / right / decimal alignment and dot or dash leaders.
 */
function layoutTabs(el: HTMLElement, style: ParagraphStyle, tabSize: number) {
  const tabs = [...el.querySelectorAll<HTMLElement>('[data-tab]')].filter((t) => t.closest('p, .dp-docx__p') === el);
  if (!tabs.length) return;
  const cs = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  // Pages may be scaled with CSS zoom; work in unscaled CSS pixels.
  const scale = box.width / (Number.parseFloat(cs.width) || box.width) || 1;
  const contentLeft = box.left + (Number.parseFloat(cs.paddingLeft) + Number.parseFloat(cs.borderLeftWidth)) * scale;
  const stops = style.tabs ?? [];
  for (const t of tabs) {
    t.style.width = '0px';
    t.removeAttribute('data-leader');
  }
  tabs.forEach((tab, i) => {
    const r = tab.getBoundingClientRect();
    // Position from the left edge of the text column (paragraph indents included).
    const x = (r.left - contentLeft) / scale + style.indentLeft;
    let stop = stops.find((s) => s.pos > x + 0.5 && s.align !== 'bar');
    if (!stop && style.firstLine < 0 && x < style.indentLeft - 0.5) stop = { pos: style.indentLeft, align: 'left' };
    if (!stop) {
      const after = Math.max(x, stops.length ? stops[stops.length - 1]!.pos : 0);
      stop = { pos: (Math.floor(after / tabSize + 1e-6) + 1) * tabSize, align: 'left' };
    }
    let width = stop.pos - x;
    if (stop.align !== 'left') {
      const range = document.createRange();
      range.setStartAfter(tab);
      const next = tabs[i + 1];
      if (next) range.setEndBefore(next);
      else range.setEnd(el, el.childNodes.length);
      let segment = lineExtent(range, r.top, r.bottom) / scale;
      if (stop.align === 'decimal') {
        // Align on the decimal point: measure only the text before the first '.'.
        const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
          if (!range.intersectsNode(n)) continue;
          const dot = n.data.indexOf('.');
          if (dot < 0) continue;
          const upToDot = document.createRange();
          upToDot.setStart(range.startContainer, range.startOffset);
          upToDot.setEnd(n, dot);
          segment = lineExtent(upToDot, r.top, r.bottom) / scale;
          break;
        }
      }
      width -= stop.align === 'center' ? segment / 2 : segment;
    }
    tab.style.width = `${Math.max(0, width)}px`;
    if (stop.leader) tab.dataset.leader = stop.leader;
  });
}

/**
 * Drawings and text boxes hold blocks (their own paragraphs, shape boxes). A <p> cannot hold those
 * (W-PDIV): the parser would close it, and React warns. Such a paragraph is a <div role=paragraph>.
 */
function holdsBlocks(inlines: readonly Inline[]): boolean {
  return inlines.some((i) => i.type === 'drawing' || i.type === 'textbox' || (i.type === 'link' && holdsBlocks(i.children)));
}

function ParagraphView({ p }: { p: Paragraph }) {
  const ctx = useContext(DocxContext);
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (ref.current) layoutTabs(ref.current, p.style, ctx.tabSize);
  }, [p, ctx.tabSize, ctx.pageNumber, ctx.pageCount, ctx.layoutEpoch]);
  const empty = !p.inlines.length && !p.marker;
  const marker = p.marker && (
    <span
      className="dp-docx__marker"
      style={{
        ...runCss(p.marker.style),
        minWidth: p.marker.suffix === 'tab' && p.style.firstLine < 0 ? -p.style.firstLine : undefined,
        paddingRight: p.marker.suffix === 'tab' ? 4 : undefined,
      }}
    >
      {p.marker.text}
      {p.marker.suffix === 'space' ? ' ' : p.marker.suffix === 'tab' ? <CopyTab /> : null}
    </span>
  );
  const Tag = holdsBlocks(p.inlines) ? 'div' : 'p';
  const heading = p.headingLevel ? { role: 'heading', 'aria-level': p.headingLevel } : Tag === 'div' ? { role: 'paragraph' } : {};
  return (
    <Tag ref={ref as RefObject<HTMLParagraphElement>} className="dp-docx__p" style={paragraphCss(p)} {...heading} data-anchor={p.anchors?.join(' ')} data-source={p.source ? `${p.source.start}:${p.source.part ?? 0}` : undefined} data-rev={p.former?.rev}>
      {marker}
      {p.inlines.map((inl, i) => (
        <InlineView key={i} inline={inl} />
      ))}
      {empty && '​'}
      {/* A tracked paragraph mark: a pilcrow drawn by CSS, so it is not part of the text. */}
      {p.markRev !== undefined && (
        <RevisionMark rev={p.markRev}>
          <span className="dp-docx__mark" aria-hidden />
        </RevisionMark>
      )}
    </Tag>
  );
}

interface TableViewProps {
  table: Table;
  rowStart?: number;
  rowEnd?: number;
  repeatHeader?: boolean;
  /** Height of each drawn row, from the paginator (tables with vertically merged cells). */
  heights?: number[];
  /** Merged cells whose content this piece shows only part of. */
  cells?: CellClip[];
  /**
   * Drawn to be measured: vertically merged cells hold their content out of the flow, so the rows
   * take only their own cells' height and the content is measured on its own (see `measure.tsx`).
   */
  measure?: boolean;
}

export function TableView({ table, rowStart = 0, rowEnd = table.rows.length, repeatHeader = false, heights, cells, measure }: TableViewProps) {
  const width = table.columns.reduce((a, b) => a + b, 0);
  const headerRows = repeatHeader ? table.rows.map((r, i) => ({ r, i })).filter(({ r }) => r.header) : [];
  const indexes = [...headerRows.map((h) => h.i), ...Array.from({ length: rowEnd - rowStart }, (_, k) => rowStart + k).filter((i) => !headerRows.some((h) => h.i === i))];
  const pieces = tablePiece(table, indexes);
  const content = (cell: Table['rows'][number]['cells'][number], row: number, col: number, continued: boolean) => {
    if (measure && cell.rowSpan > 1)
      return (
        <div className="dp-docx__merge-measure" data-merge={`${row}:${col}`} style={{ top: cell.padding.top, left: cell.padding.left, right: cell.padding.right }}>
          <Blocks blocks={cell.blocks} />
        </div>
      );
    const clip = cells?.find((k) => k.row === row && k.col === col);
    // A merge cut by a page break: each piece shows its part of the content.
    if (clip)
      return (
        <div className="dp-docx__slice dp-docx__slice--cell" style={{ height: clip.to === undefined ? undefined : clip.to - clip.from }}>
          <div style={{ marginTop: -clip.from }}>
            <Blocks blocks={cell.blocks} />
          </div>
        </div>
      );
    if (continued) return null;
    // Measured in the flow, with a box around the content: rows taller than a page are cut between
    // the cells' lines (W1C, see `measure.tsx`).
    if (measure)
      return (
        <div data-cell-measure={`${row}:${col}`}>
          <Blocks blocks={cell.blocks} />
        </div>
      );
    return <Blocks blocks={cell.blocks} />;
  };
  return (
    <table
      className="dp-docx__table"
      style={{
        width,
        marginLeft: table.align === 'center' ? 'auto' : table.align === 'right' ? 'auto' : table.indent,
        marginRight: table.align === 'center' ? 'auto' : undefined,
      }}
    >
      <colgroup>
        {table.columns.map((w, i) => (
          <col key={i} style={{ width: w }} />
        ))}
      </colgroup>
      <tbody>
        {indexes.map((ri, p) => {
          const row = table.rows[ri]!;
          const height = heights?.[p] ?? row.height?.px;
          return (
            <tr key={ri} data-row={ri} data-rev={row.rev} className={row.rev !== undefined ? 'dp-docx__rev-row' : undefined} style={height ? { height } : undefined}>
              {pieces[p]!.map(({ cell, row: from, col, rowSpan, continued }) => (
                <td
                  key={col}
                  colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                  // A merge cut by a page break: drawn on each page.
                  rowSpan={rowSpan > 1 ? rowSpan : undefined}
                  data-col={col}
                  data-continued={continued || undefined}
                  style={{
                    position: measure && cell.rowSpan > 1 ? 'relative' : undefined,
                    backgroundColor: cell.shading,
                    borderTop: borderCss(cell.borders.top),
                    borderRight: borderCss(cell.borders.right),
                    borderBottom: borderCss(cell.borders.bottom),
                    borderLeft: borderCss(cell.borders.left),
                    verticalAlign: cell.vAlign,
                    padding: `${cell.padding.top}px ${cell.padding.right}px ${cell.padding.bottom}px ${cell.padding.left}px`,
                    height: row.height?.rule === 'exact' ? row.height.px : undefined,
                  }}
                >
                  {content(cell, from, col, continued)}
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function BlockView({ block }: { block: Block }) {
  if (block.type === 'paragraph') return <ParagraphView p={block} />;
  if (block.type === 'table') return <TableView table={block} />;
  return null;
}

/**
 * Wrapper for one block. Paragraph spacing is padding here, so space before/after adds up (Word
 * doesn't collapse it like CSS margins) while floats still flow from one paragraph into the next.
 */
export function BlockBox({ block, children, ...rest }: { block: Block; children?: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const style: CSSProperties | undefined =
    block.type === 'paragraph' ? { paddingTop: block.style.spaceBefore || undefined, paddingBottom: block.style.spaceAfter || undefined } : undefined;
  return (
    // A paragraph with tracked changes shown gets a change bar in the margin.
    <div className="dp-docx__block" style={style} data-changed={(block.type === 'paragraph' && block.changed) || undefined} {...rest}>
      {children ?? <BlockView block={block} />}
    </div>
  );
}

export function Blocks({ blocks }: { blocks: Block[] }) {
  return <>{blocks.map((b, i) => (b.type === 'pageBreak' ? null : <BlockBox key={i} block={b} />))}</>;
}
