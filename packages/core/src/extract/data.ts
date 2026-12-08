/**
 * Search text from parsed document models, mirroring what each renderer of `@anypreview/react`
 * draws (see `SearchText`). Keep these in step with the renderers: the Playwright test
 * `tests/visual/extract-text.spec.ts` compares them with the DOM for every demo sample.
 * One module per format, so a renderer that reuses one (long decks use `slideText`) loads only it.
 */
import type { JsonTree } from '../json/tree';
import { jsonTreeToText } from '../json/tree';

// ---------- CSV, JSON ----------

/** CSV rows as the table shows them: the non-empty cells, one per line (the header row first). */
export function csvText(rows: readonly (readonly string[])[]): string {
  const out: string[] = [];
  for (const row of rows) for (const v of row) if (v) out.push(v);
  return out.join('\n');
}

/** JSON as the tree view shows it fully expanded: one line per row, without indentation. */
export function jsonText(tree: JsonTree): string {
  return jsonTreeToText(tree, 0);
}
