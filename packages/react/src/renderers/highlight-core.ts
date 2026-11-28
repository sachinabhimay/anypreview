/**
 * Block highlighting shared by the page and the highlight worker. Depends on Shiki's core only
 * (no language or theme lists), so the worker bundle stays small.
 */
import type { GrammarState, HighlighterCore } from 'shiki/core';

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Highlight some lines, continuing from `state` (the grammar state where the previous lines
 * ended), to the same markup the plain view draws: one `<span class="line">` per line, ending in a
 * newline, with each token's colours for both themes as CSS variables. Returns the state to carry
 * on from. Very long lines (minified code) are left plain.
 */
export function highlightLines(
  hl: HighlighterCore,
  code: string,
  lang: string,
  replacements: Record<string, Record<string, string>>,
  state?: GrammarState,
): { html: string; state?: GrammarState } {
  const r = hl.codeToTokens(code, {
    lang,
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: false,
    colorReplacements: replacements,
    grammarState: state,
    tokenizeMaxLineLength: 20_000,
  });
  let html = '';
  for (const line of r.tokens) {
    html += '<span class="line">';
    for (const t of line) {
      const style = t.htmlStyle ? Object.entries(t.htmlStyle).map(([k, v]) => `${k}:${v}`).join(';') : '';
      html += style ? `<span style="${escapeHtml(style).replace(/"/g, '&quot;')}">${escapeHtml(t.content)}</span>` : escapeHtml(t.content);
    }
    html += '</span>\n';
  }
  return { html, state: r.grammarState };
}
