/**
 * Highlighting large code files block by block: in a module worker when possible, so the page
 * stays responsive, otherwise on the main thread in short slices. Blocks arrive in order (each
 * continues from the grammar state where the previous one ended).
 */
import type { ViewerOptions } from '../types';
import { ensureLanguage, getHighlighter, grammarForWorker, highlightLinesHere } from './highlighter';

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

let worker: Worker | undefined;
let workerBroken = false;
let nextJob = 1;
/** Running jobs: their message handler, and what to do if the worker dies. */
const jobs = new Map<number, { onMessage: (r: HighlightResponse) => void; onLost: () => void }>();

function getWorker(create?: () => Worker): Worker | undefined {
  if (workerBroken || typeof Worker === 'undefined') return undefined;
  if (worker) return worker;
  try {
    worker = create ? create() : new Worker(new URL('../highlight.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerBroken = true;
    return undefined;
  }
  worker.onmessage = (e: MessageEvent<HighlightResponse>) => jobs.get(e.data.job)?.onMessage(e.data);
  // The worker could not load (CSP, bundler setup): highlight in place from now on.
  worker.onerror = (e) => {
    e.preventDefault?.();
    workerBroken = true;
    worker?.terminate();
    worker = undefined;
    const lost = [...jobs.values()];
    jobs.clear();
    for (const j of lost) j.onLost();
  };
  return worker;
}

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
  })().catch((err: unknown) => console.warn('[anypreview] highlighting failed', err));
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
  const w = options.workers !== false ? getWorker(options.createHighlightWorker) : undefined;
  if (!w) return highlightHere(text, lang, blockLines, onBlock);
  const job = nextJob++;
  jobs.set(job, {
    onMessage: (r) => {
      if (r.type === 'block') onBlock(r.block, r.html);
      else {
        jobs.delete(job);
        if (r.type === 'error') console.warn('[anypreview] highlighting failed', r.message);
      }
    },
    onLost: here,
  });
  // The grammar is loaded here (Shiki's language list stays out of the worker) and sent along.
  grammarForWorker(lang).then(
    (g) => {
      if (cancelled || !jobs.has(job)) return;
      if (!g) return void jobs.delete(job);
      w.postMessage({ type: 'start', job, text, lang: g.id, langs: g.langs, themes: g.themes, replacements: g.replacements, blockLines } satisfies HighlightRequest);
    },
    (err: unknown) => console.warn('[anypreview] highlighting failed', err),
  );
  return () => {
    cancelled = true;
    if (jobs.delete(job)) worker?.postMessage({ type: 'cancel', job } satisfies HighlightRequest);
    stop?.();
  };
}
