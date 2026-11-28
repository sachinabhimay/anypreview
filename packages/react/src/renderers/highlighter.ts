import { createHighlighterCore, type GrammarState, type HighlighterCore } from 'shiki/core';
import { highlightLines } from './highlight-core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { bundledLanguages, bundledLanguagesAlias } from 'shiki/langs';
import { ensureContrast } from '../contrast';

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
  }).then((hl) => {
    replacements = {
      'github-light': readable(hl, 'github-light', LIGHT_BACKGROUNDS),
      'github-dark': readable(hl, 'github-dark', DARK_BACKGROUNDS),
    };
    return hl;
  });
  return highlighterPromise;
}

/** Backgrounds code is drawn on (viewer background and surface panels) in each theme. */
const LIGHT_BACKGROUNDS = ['#ffffff', '#f6f7f9'];
const DARK_BACKGROUNDS = ['#16191f', '#1e222a'];
let replacements: Record<string, Record<string, string>> = {};

/**
 * The GitHub themes assume their own backgrounds; a few token colours (orange parameters, red
 * keywords, grey comments) fall short of WCAG AA on ours. Map each to the nearest colour that
 * reaches 4.5:1, so highlighting stays recognisable and readable.
 */
function readable(hl: HighlighterCore, theme: string, backgrounds: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const t = hl.getTheme(theme);
  const colours = new Set<string>();
  if (t.fg) colours.add(t.fg);
  for (const s of t.settings ?? []) if (s.settings?.foreground) colours.add(s.settings.foreground);
  for (const c of colours) {
    const fixed = ensureContrast(c, backgrounds);
    if (fixed.toLowerCase() !== c.toLowerCase()) out[c.toLowerCase()] = fixed;
  }
  return out;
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
    colorReplacements: replacements,
  });
}

/** Highlight lines on this thread, continuing from `state` (see highlight-core.ts). */
export function highlightLinesHere(hl: HighlighterCore, code: string, lang: string, state?: GrammarState) {
  return highlightLines(hl, code, lang, replacements, state);
}

/**
 * What the highlight worker needs to highlight `lang`, as plain data: the grammar (with the ones
 * it embeds), both themes and the readability colour fixes. The worker then needs neither Shiki's
 * language list nor its themes, so it stays small. Undefined when Shiki has no such language.
 */
export async function grammarForWorker(lang: string | undefined): Promise<{ id: string; langs: unknown[]; themes: unknown[]; replacements: Record<string, Record<string, string>> } | undefined> {
  const id = resolveLanguage(lang);
  const loader = id
    ? ((bundledLanguages as Record<string, () => Promise<{ default: unknown[] }>>)[id] ??
      (bundledLanguagesAlias as Record<string, () => Promise<{ default: unknown[] }>>)[id])
    : undefined;
  if (!id || !loader) return undefined;
  const hl = await getHighlighter();
  const mod = await loader();
  return { id, langs: mod.default, themes: [hl.getTheme('github-light'), hl.getTheme('github-dark')], replacements };
}
