/** One cell of the grid: its look (styles, conditional formatting, borders, frozen panes, citations) and what it holds. */
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import type { Cell, CellStyle, CfResult } from '@anypreview/core';
import { columnLetters } from '@anypreview/core/internal/xlsx/address';
import { cellCitation, type CellCitationLook, type RowCitation } from '../../citations/cell-look';
import { CellTextarea } from './CellTextarea';
import { fitNumber, fontString } from './cellFit';
import { CfIcon } from './CfIcon';
import type { CellEditor } from './grid-types';
import type { Layout } from './layout';
import { spillAt, type Spill } from './overflow';
import { Runs } from './Runs';
import type { CellScene } from './scene';
import { SpillBox } from './spill';
import { edgeCss, fontCss, heavier, horizontalAlign } from './styles';

const GRIDLINE = '1px solid #e1e1e1';
const NO_LINE = '1px solid transparent';
/** Room a number may use before it counts as too wide: the cell minus its border and part of the padding (Excel's margins are ~2px). */
const FIT_CHROME = 5;

/** A cell with everything that decides how it looks. */
interface StyledCell {
  r: number;
  c: number;
  /** Its column's place in the layout. */
  ci: number;
  key: string;
  cell: Cell | undefined;
  /** Index of its style in the sheet's styles. */
  si: number;
  style: CellStyle;
  span: ReturnType<Layout['spans']['get']>;
  cf: CfResult | undefined;
  /** The text shown, before numbers are shortened to fit. */
  text: string;
}

function styledCell({ sheet, layout, styler, cellView }: CellScene, r: number, c: number, ci: number): StyledCell {
  const key = `${r},${c}`;
  const cell = cellView(r, c);
  const si = styler.of(r, c, cell);
  const cf = sheet.conditional.get(r)?.get(c);
  return { r, c, ci, key, cell, si, style: styler.styles[si] ?? styler.styles[0]!, span: layout.spans.get(key), cf, text: cf?.text ?? cell?.text ?? '' };
}

/** Fonts, fills and colours: the cell's style, then its number format's colour, then conditional formatting. */
function lookCss({ styler }: CellScene, { cell, si, style, cf }: StyledCell): CSSProperties {
  const css: CSSProperties = { ...styler.css[si] };
  const fill = (color: string) => {
    css.backgroundColor = color;
    css.backgroundImage = undefined;
  };
  css.textAlign = horizontalAlign(style, cell);
  if (cell?.formatColor) css.color = cell.formatColor;
  if (cf?.scaleColor) fill(cf.scaleColor);
  if (cf?.style?.font) Object.assign(css, fontCss(cf.style.font));
  if (cf?.style?.fill?.color) fill(cf.style.fill.color);
  if (cf?.textColor) css.color = cf.textColor;
  return css;
}

/** Each grid line is drawn once, by the cell on its left / above. */
function addBorders(css: CSSProperties, { sheet, layout, styler, cellView }: CellScene, { r, c, ci, style, span, cf }: StyledCell): void {
  const styleAt = (row: number, col: number): CellStyle | undefined => styler.styles[styler.of(row, col, cellView(row, col))];
  const rightCol = layout.cols[ci + (span?.colSpan ?? 1)];
  const right = heavier(style.border.right, rightCol !== undefined ? styleAt(r, rightCol)?.border.left : undefined);
  const bottom = heavier(style.border.bottom, styleAt((span ? span.r2 : r) + 1, c)?.border.top);
  const filled = !!(style.fill?.color || style.fill?.gradient);
  const line = sheet.showGridLines && !filled ? GRIDLINE : NO_LINE;
  css.borderRight = right ? edgeCss(right) : line;
  css.borderBottom = bottom ? edgeCss(bottom) : line;
  // Left / top borders of the first column / row have no cell before them.
  if (ci === 0 && style.border.left) css.borderLeft = edgeCss(style.border.left);
  if (r === layout.rows[0] && style.border.top) css.borderTop = edgeCss(style.border.top);
  const own = cf?.style?.border;
  if (own?.right) css.borderRight = edgeCss(own.right);
  if (own?.bottom) css.borderBottom = edgeCss(own.bottom);
  if (own?.left) css.borderLeft = edgeCss(own.left);
  if (own?.top) css.borderTop = edgeCss(own.top);
}

/** Frozen rows and columns stick to the edges, above the cells that scroll under them. */
function addFrozen(css: CSSProperties, { geometry }: CellScene, { r, c }: StyledCell): void {
  const top = geometry.stickyTop.get(r);
  const left = geometry.stickyLeft.get(c);
  if (top !== undefined || left !== undefined) {
    css.position = 'sticky';
    if (top !== undefined) css.top = top;
    if (left !== undefined) css.left = left;
    css.zIndex = top !== undefined && left !== undefined ? 4 : 3;
    css.backgroundColor ??= '#ffffff';
  }
  if (r === geometry.lastFrozenRow) addShadow(css, 'inset 0 -1px 0 #9aa0a6');
  if (c === geometry.lastFrozenCol) addShadow(css, 'inset -1px 0 0 #9aa0a6');
}

function addShadow(css: CSSProperties, shadow: string): void {
  css.boxShadow = css.boxShadow ? `${css.boxShadow}, ${shadow}` : shadow;
}

/** Numbers and dates never spill or wrap: too wide, they shorten or show "####". */
function fittedText({ layout, geometry, styler }: CellScene, { ci, cell, si, style, span, cf, text }: StyledCell): string {
  const { align } = style;
  if (!text || (cell?.type !== 'number' && cell?.type !== 'date') || align.wrap || align.shrink || align.rotation) return text;
  let available = -FIT_CHROME - (align.indent ? align.indent * 9 : 0) - (cf?.icon ? 16 : 0);
  for (let k = 0; k < (span?.colSpan ?? 1); k++) {
    const c = layout.cols[ci + k];
    if (c !== undefined) available += geometry.colWidth(c);
  }
  const general = /^general$/i.test(style.numFmt || 'General');
  const font = cf?.style?.font ? fontString({ ...style.font, ...cf.style.font }) : styler.fonts[si]!;
  return fitNumber(text, cell.value as number, general && cell.type === 'number' && !cf?.text, available, font);
}

function CellLink({ href, onLink, children }: { href: string; onLink: (href: string) => void; children: ReactNode }) {
  if (!href.startsWith('#')) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    );
  }
  return (
    <a
      onClick={(e) => {
        e.preventDefault();
        // Don't let the cell's own click re-select it after jumping.
        e.stopPropagation();
        onLink(href);
      }}
      role="link"
      tabIndex={0}
    >
      {children}
    </a>
  );
}

function Rotated({ degrees, children }: { degrees: number; children: ReactNode }) {
  // 255: upright letters, one under the other. Above 90: clockwise.
  const style: CSSProperties = degrees === 255 ? { writingMode: 'vertical-rl', textOrientation: 'upright' } : { transform: `rotate(${degrees <= 90 ? -degrees : degrees - 90}deg)` };
  return (
    <span className="dp-xl__rotated" style={style}>
      {children}
    </span>
  );
}

function DataBar({ bar }: { bar: NonNullable<CfResult['dataBar']> }) {
  return (
    <span
      className="dp-xl__databar"
      style={{
        left: `${bar.start * 100}%`,
        width: `${(bar.end - bar.start) * 100}%`,
        background: bar.gradient ? `linear-gradient(${bar.negative ? 'to left' : 'to right'}, ${bar.color}, ${bar.color}22)` : bar.color,
        borderColor: bar.borderColor ?? (bar.gradient ? bar.color : 'transparent'),
      }}
    />
  );
}

/** What the cell holds, `shown` being its text as it fits. */
function cellContent(scene: CellScene, { cell, style, cf, text }: StyledCell, shown: string): ReactNode {
  let content: ReactNode = cell?.runs && !cf?.text && shown === text ? <Runs runs={cell.runs} /> : shown;
  if (cell?.link && text) {
    content = (
      <CellLink href={cell.link} onLink={scene.onLink}>
        {content}
      </CellLink>
    );
  }
  if (style.align.rotation) content = <Rotated degrees={style.align.rotation}>{content}</Rotated>;
  if (cf?.showValue === false) content = null;
  if (cf?.dataBar || cf?.icon) {
    content = (
      <>
        {cf.dataBar && <DataBar bar={cf.dataBar} />}
        {cf.icon && <CfIcon set={cf.icon.set} index={cf.icon.index} />}
        <span className="dp-xl__cftext">{content}</span>
      </>
    );
  }
  return content;
}

const isOpenIn = (editor: CellEditor | undefined, r: number, c: number) => editor?.where === 'cell' && editor.row === r && editor.col === c;

/**
 * The cell at (r, c), where `ci` is its column's place in the layout. `guests` are texts overflowing
 * from unmounted columns that this cell draws, and `cites` the citations that meet its row. A plain
 * function, not a component: a sheet mounts thousands of cells, and each would cost a fiber.
 */
export function renderCell(scene: CellScene, r: number, c: number, ci: number, guests: Spill[] | undefined, cites: RowCitation[] | undefined): ReactNode {
  const { sheet, layout, styler, sel, edit, overflow, m } = scene;
  const at = styledCell(scene, r, c, ci);
  const { key, cell, span, cf, text } = at;
  const css = lookCss(scene, at);
  addBorders(css, scene, at);

  // Text that doesn't fit overflows into empty neighbours, as in Excel (overflow.ts).
  const spill = text && !span && cell?.type === 'string' ? spillAt(overflow, r, ci) : undefined;
  if (spill || guests) {
    // The overflow box places itself from the cell's edge (see SpillBox).
    css.paddingLeft = 0;
    css.paddingRight = 0;
    css.textAlign = 'start';
    if (!spill && guests) {
      const owner = layout.cols[guests[0]!.owner]!;
      css.verticalAlign = styler.css[styler.of(r, owner, scene.cellView(r, owner))]?.verticalAlign;
    }
  }
  addFrozen(css, scene, at);
  // A cited cell (C3): its range's edges and a tint, above the frozen pane's line.
  let cite: CellCitationLook | undefined;
  if (cites?.length) {
    const hidden = { hiddenRow: (i: number) => !!sheet.rows.get(i)?.hidden, hiddenCol: (i: number) => !!sheet.cols.get(i)?.hidden, rtl: sheet.rightToLeft };
    cite = cellCitation(cites, { r1: r, c1: c, r2: span?.r2 ?? r, c2: span?.c2 ?? c }, hidden);
    if (cite) css.boxShadow = css.boxShadow ? `${cite.boxShadow}, ${css.boxShadow}` : cite.boxShadow;
  }
  if (cf?.icon) css.paddingLeft = 19;

  const shown = fittedText(scene, at);
  const content = cellContent(scene, at, shown);
  const full = shown !== text ? text : undefined;
  const comment = scene.comments.get(key);
  const filterButton = styler.filterButton(r, c);
  const active = scene.selection.row === r && scene.selection.col === c;
  const inRange = sel.inRange(r, c);
  const classes = [
    active && 'dp-xl__sel',
    inRange && !active && 'dp-xl__inrange',
    (spill || guests) && 'dp-xl__spillhost',
    (cf?.dataBar || cf?.icon) && 'dp-xl__cfcell',
    filterButton && 'dp-xl__filtercell',
    comment && (comment.threaded ? 'dp-xl__hasthread' : 'dp-xl__hasnote'),
    cite?.className,
  ];
  return (
    <td
      key={c}
      id={scene.cellId(r, c)}
      aria-selected={active || inRange}
      data-cell={key}
      data-citation-cells={cite?.ids}
      rowSpan={span && span.rowSpan > 1 ? span.rowSpan : undefined}
      colSpan={span && span.colSpan > 1 ? span.colSpan : undefined}
      className={classes.filter(Boolean).join(' ') || undefined}
      onMouseEnter={comment ? () => scene.onHoverComment(key) : undefined}
      onMouseLeave={comment ? () => scene.onHoverComment(undefined) : undefined}
      style={css}
      title={full}
      data-full={full}
      onPointerDown={(e: ReactPointerEvent<HTMLElement>) => {
        sel.onCellDown(e, r, c);
        if (!e.shiftKey) scene.onPinComment(comment ? key : undefined);
      }}
      onPointerEnter={() => sel.onCellEnter(r, c)}
      onDoubleClick={edit ? () => edit.start('edit', undefined, { row: r, col: c }) : undefined}
    >
      {edit && isOpenIn(edit.editor, r, c) ? (
        <CellTextarea edit={edit} label={m.cellEditor(`${columnLetters(c)}${r + 1}`)} />
      ) : spill ? (
        <SpillBox scene={scene} row={r} spill={spill} host={ci}>
          {content}
        </SpillBox>
      ) : (
        content
      )}
      {filterButton && <span className="dp-xl__filter" aria-hidden data-search-skip />}
      {guests?.map((s) => {
        const owner = styledCell(scene, r, layout.cols[s.owner]!, s.owner);
        return (
          <SpillBox key={`spill-${s.owner}`} scene={scene} row={r} spill={s} host={ci} copy>
            {owner.cell?.runs && owner.text === owner.cell.text ? <Runs runs={owner.cell.runs} /> : owner.text}
          </SpillBox>
        );
      })}
    </td>
  );
}
