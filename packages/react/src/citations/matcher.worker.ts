/**
 * The citation matcher in a worker (C1B): quote and character targets of texts over 1 MB are
 * resolved here, so normalising and matching never hold the page's main thread. The text is sent
 * once and kept (with its normalised form) for the jobs that follow.
 */
import { resolveCitations } from './matcher';
import type { MatchRequest, MatchResponse } from './resolve';

let text = '';
const jobs = new Map<number, AbortController>();

self.onmessage = (e: MessageEvent<MatchRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    jobs.get(msg.id)?.abort();
    return;
  }
  if (msg.text !== undefined) text = msg.text;
  const ac = new AbortController();
  jobs.set(msg.id, ac);
  const reply = (r: MatchResponse) => {
    jobs.delete(msg.id);
    self.postMessage(r);
  };
  // No page to keep responsive here: long slices cost less.
  resolveCitations(msg.list, { text, spans: msg.spans }, { pageCount: msg.pageCount, signal: ac.signal, sliceMs: 200 }).then(
    (results) => reply({ id: msg.id, results }),
    (err: unknown) => reply({ id: msg.id, error: { name: (err as Error)?.name ?? 'Error', message: String((err as Error)?.message ?? err) } }),
  );
};
