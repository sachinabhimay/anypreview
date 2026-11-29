// Highlights large code files off the main thread, block by block (see renderers/highlight.ts).
// Grammars and themes arrive with each job as plain data, so this bundle holds only Shiki's core.
import { createHighlighterCore, type HighlighterCore, type LanguageRegistration, type ThemeRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { highlightLines } from './renderers/highlight-core';
import type { HighlightRequest, HighlightResponse } from './renderers/highlight';
import { toError } from './util';

let highlighter: Promise<HighlighterCore> | undefined;
/** The job being worked on; a newer start or a cancel stops the old one between blocks. */
let current = 0;
const post = (msg: HighlightResponse) => (self as unknown as Worker).postMessage(msg);

self.onmessage = async (e: MessageEvent<HighlightRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    if (msg.job === current) current = 0;
    return;
  }
  const { job, text, lang, langs, themes, replacements, blockLines } = msg;
  current = job;
  try {
    highlighter ??= createHighlighterCore({ themes: themes as ThemeRegistration[], langs: [], engine: createJavaScriptRegexEngine({ forgiving: true }) });
    const hl = await highlighter;
    const missing = (langs as LanguageRegistration[]).filter((l) => !hl.getLoadedLanguages().includes(l.name));
    if (missing.length) await hl.loadLanguage(...missing);
    const lines = text.split('\n');
    let state: ReturnType<typeof highlightLines>['state'];
    for (let b = 0; b * blockLines < lines.length; b++) {
      if (current !== job) return;
      const r = highlightLines(hl, lines.slice(b * blockLines, (b + 1) * blockLines).join('\n'), lang, replacements, state);
      state = r.state;
      post({ type: 'block', job, block: b, html: r.html });
      // Let a cancel or a newer job in now and then.
      if (b % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    post({ type: 'done', job });
  } catch (err) {
    post({ type: 'error', job, message: toError(err).message });
  }
};
