import { cloneForPrint, type PrintJob } from '../../print';

/** Printable area (CSS px) that fits both Letter and A4 with the print margins: long and short side. */
const PRINT_LONG = 940;
const PRINT_SHORT = 680;

/**
 * The sheet on screen, as Excel prints it by default: the used range (plus any drawings), no
 * headings or gridlines, no selection, scaled to fit the page width.
 */
export function sheetPrintJob(root: HTMLElement): PrintJob {
  const chart = root.querySelector('.dp-xl__chartsheet');
  if (chart) {
    const copy = cloneForPrint(chart);
    copy.style.width = '100%';
    return { flow: copy, landscape: true };
  }
  const canvas = root.querySelector<HTMLElement>('.dp-xl__canvas');
  const table = canvas?.querySelector<HTMLTableElement>('table');
  if (!canvas || !table) return {};
  const headerW = Number.parseFloat(table.querySelector<HTMLElement>('colgroup col')?.style.width ?? '') || 0;
  const headerH = Number.parseFloat((table.tHead?.rows[0] as HTMLElement | undefined)?.style.height ?? '') || 20;
  const rows = [...table.tBodies[0]!.rows];
  // Extent of drawings (charts, pictures, shapes) in sheet px, so they are kept whole.
  let drawRight = 0;
  let drawBottom = 0;
  for (const d of canvas.querySelectorAll<HTMLElement>('.dp-xl__drawing')) {
    drawRight = Math.max(drawRight, (Number.parseFloat(d.style.left) || 0) + (Number.parseFloat(d.style.width) || 0));
    drawBottom = Math.max(drawBottom, (Number.parseFloat(d.style.top) || 0) + (Number.parseFloat(d.style.height) || 0));
  }
  // Used range: the last row / column with something in it.
  let lastRow = -1;
  rows.forEach((tr, i) => {
    if ([...tr.cells].some((td) => td.tagName === 'TD' && (td.textContent?.trim() || td.querySelector('img, svg')))) lastRow = i;
  });
  // Last used column, from cell positions and the column widths (sheet px, unaffected by zoom).
  const dataCols = [...table.querySelectorAll<HTMLElement>('col[data-col]')].map((c) => ({ c: Number(c.dataset.col), w: Number.parseFloat(c.style.width) || 0 }));
  let lastIdx = -1;
  for (const td of table.querySelectorAll<HTMLTableCellElement>('tbody td')) {
    if (!td.textContent?.trim() && !td.querySelector('img, svg')) continue;
    const c = Number(td.dataset.cell?.split(',')[1]);
    lastIdx = Math.max(lastIdx, dataCols.findIndex((x) => x.c === c) + td.colSpan - 1);
  }
  const cellsWidth = dataCols.slice(0, lastIdx + 1).reduce((a, x) => a + x.w, 0);
  let y = headerH;
  let keepRows = 0;
  let height = 0;
  rows.forEach((tr, i) => {
    if (i <= lastRow || y < drawBottom) {
      keepRows = i + 1;
      height = y + (Number.parseFloat(tr.style.height) || tr.offsetHeight) - headerH;
    }
    y += Number.parseFloat(tr.style.height) || tr.offsetHeight;
  });
  height = Math.max(height, drawBottom - headerH);
  const width = Math.max(cellsWidth, drawRight - headerW, 1);

  const copy = cloneForPrint(canvas);
  copy.style.zoom = '1';
  copy.querySelector('.dp-xl__range')?.remove();
  // Spacers for columns not mounted (wide sheets): the copy keeps the mounted columns only.
  copy.querySelectorAll('.dp-xl__colgap').forEach((el) => el.remove());
  const copyRows = [...copy.querySelectorAll('tbody > tr')];
  copyRows.slice(keepRows).forEach((tr) => tr.remove());
  for (const td of copy.querySelectorAll<HTMLElement>('td')) {
    td.classList.remove('dp-xl__sel', 'dp-xl__inrange', 'dp-xl__hasnote', 'dp-xl__hasthread');
    td.removeAttribute('aria-selected');
    // Gridlines are for the screen (Excel doesn't print them by default).
    for (const side of ['Right', 'Bottom'] as const) {
      if (td.style[`border${side}Color`] === 'rgb(225, 225, 225)') td.style[`border${side}Color`] = 'transparent';
    }
    if (td.style.position === 'sticky') td.style.position = '';
    td.style.boxShadow = '';
  }
  // Fit the width; and if it then only just misses one page, fit that page too (as Excel scales).
  const landscape = width > PRINT_SHORT;
  const [pageW, pageH] = landscape ? [PRINT_LONG, PRINT_SHORT] : [PRINT_SHORT, PRINT_LONG];
  let zoom = Math.min(1, pageW / Math.max(1, width));
  if (height * zoom > pageH && height * zoom < pageH * 1.15) zoom = pageH / height;
  const clip = document.createElement('div');
  clip.style.cssText = `overflow:hidden;width:${width}px;height:${height}px;zoom:${zoom}`;
  copy.style.marginLeft = `${-headerW}px`;
  copy.style.marginTop = `${-headerH}px`;
  clip.append(copy);
  return {
    flow: clip,
    landscape,
    css: '.dp-print .dp-xl__colhead, .dp-print .dp-xl__rowhead, .dp-print .dp-xl__corner { visibility: hidden; } .dp-print .dp-xl__resize { display: none; } .dp-print tr { break-inside: avoid; }',
  };
}
