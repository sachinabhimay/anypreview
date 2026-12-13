/**
 * Highlighting large code files block by block: in a module worker when possible, so the page
 * stays responsive, otherwise on the main thread in short slices. Blocks arrive in order (each
 * continues from the grammar state where the previous one ended).
 */
import type { ViewerOptions } from '../types';
import { ensureLanguage, getHighlighter, grammarForWorker, highlightLinesHere } from './highlighter';
import { warn } from '../util';
import { WorkerClient } from '../worker-client';

export type HighlightRequest =
  | {
      type: 'start';
      job: number;
      text: string;
      /** Language id, with its grammar (and the ones it embeds), themes and colour fixes as plain data. */
      lang: string;
      langs: unknown[];
      themes: unknown[];
      replacements: Record<string, Record<string, string>>;
      blockLines: number;
    }
  | { type: 'cancel'; job: number };

export type HighlightResponse = { type: 'block'; job: number; block: number; html: string } | { type: 'done'; job: number } | { type: 'error'; job: number; message: string };

const client = new WorkerClient<HighlightRequest, HighlightResponse>({
  spawn: () => new Worker(new URL('../highlight.worker.ts', import.meta.url), { type: 'module' }),
  jobOf: (reply) => reply.job,
});

/** Main-thread fallback: one block per task, so input and painting get in between. */
function highlightHere(text: string, lang: string, blockLines: number, onBlock: (block: number, html: string) => void): () => void {
  let cancelled = false;
  (async () => {
    const hl = await getHighlighter();
    const id = await ensureLanguage(hl, lang);
    if (id === 'text') return;
    const lines = text.split('\n');
    let state: ReturnType<typeof highlightLinesHere>['state'];
    for (let b = 0; b * blockLines < lines.length; b++) {
      if (cancelled) return;
      const r = highlightLinesHere(hl, lines.slice(b * blockLines, (b + 1) * blockLines).join('\n'), id, state);
      state = r.state;
      onBlock(b, r.html);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  })().catch((err: unknown) => warn('highlighting failed', err));
  return () => {
    cancelled = true;
  };
}

/**
 * Highlight `text` as `lang` in blocks of `blockLines` lines; `onBlock` receives each block's HTML
 * (`<span class="line">…</span>` per line). Returns a function that stops the work.
 */
export function highlightBlocks(text: string, lang: string, blockLines: number, options: ViewerOptions, onBlock: (block: number, html: string) => void): () => void {
  let stop: (() => void) | undefined;
  let cancelled = false;
  const here = () => {
    if (!cancelled) stop = highlightHere(text, lang, blockLines, onBlock);
  };
  if (options.workers === false || !client.start(options.createHighlightWorker)) return highlightHere(text, lang, blockLines, onBlock);
  const job = client.add({
    onReply: (r) => {
      if (r.type === 'block') return onBlock(r.block, r.html);
      client.finish(job);
      if (r.type === 'error') warn('highlighting failed', r.message);
    },
    onLost: here,
  });
  // The grammar is loaded here (Shiki's language list stays out of the worker) and sent along.
  grammarForWorker(lang).then(
    (g) => {
      if (cancelled || !client.has(job)) return;
      if (!g) return void client.finish(job);
      client.post({ type: 'start', job, text, lang: g.id, langs: g.langs, themes: g.themes, replacements: g.replacements, blockLines });
    },
    (err: unknown) => warn('highlighting failed', err),
  );
  return () => {
    cancelled = true;
    if (client.finish(job)) client.post({ type: 'cancel', job });
    stop?.();
  };
}
