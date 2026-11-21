import { createHighlighterCore, type HighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { bundledLanguages, bundledLanguagesAlias } from 'shiki/langs';

/**
 * Shared Shiki instance. Uses the JavaScript regex engine (no WASM, CSP-friendly) and loads
 * each language grammar on first use, so only the grammars a document needs are downloaded.
 */
let highlighterPromise: Promise<HighlighterCore> | undefined;

export function getHighlighter(): Promise<HighlighterCore> {
  highlighterPromise ??= createHighlighterCore({
    themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  return highlighterPromise;
}

/** Resolve a language id or alias to a bundled grammar id, or undefined if Shiki lacks it. */
export function resolveLanguage(lang: string | undefined): string | undefined {
  if (!lang) return undefined;
  const id = lang.toLowerCase();
  if (id in bundledLanguages) return id;
  const alias = (bundledLanguagesAlias as Record<string, unknown>)[id];
  return alias ? id : undefined;
}

export async function ensureLanguage(hl: HighlighterCore, lang: string | undefined): Promise<string> {
  const id = resolveLanguage(lang);
  if (!id) return 'text';
  if (!hl.getLoadedLanguages().includes(id)) {
    const loader =
      (bundledLanguages as Record<string, () => Promise<unknown>>)[id] ??
      (bundledLanguagesAlias as Record<string, () => Promise<unknown>>)[id];
    if (!loader) return 'text';
    await hl.loadLanguage(loader() as never);
  }
  return id;
}

/** Highlight to HTML with both themes as CSS variables; the stylesheet picks one per theme. */
export function highlightToHtml(hl: HighlighterCore, code: string, lang: string): string {
  return hl.codeToHtml(code, {
    lang,
    themes: { light: 'github-light', dark: 'github-dark' },
    defaultColor: false,
  });
}
