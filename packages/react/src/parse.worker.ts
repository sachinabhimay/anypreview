// Parses Office, OpenDocument and CSV files off the main thread (see parse.ts).
import { openWorkbook, PARSERS, type ParseRequest, type ParseResponse, type SessionRequest, type WorkbookReader } from './parsers';

/** Workbooks kept open between requests, by the id of the request that opened them. */
const open = new Map<number, WorkbookReader>();

function handle(req: ParseRequest | SessionRequest): unknown {
  switch (req.session) {
    case 'open': {
      const reader = openWorkbook(req.kind, req.bytes);
      open.set(req.id, reader);
      return { handle: req.id, workbook: reader.workbook, first: reader.first };
    }
    case 'sheet': {
      const reader = open.get(req.handle);
      if (!reader) throw new Error('This workbook is no longer open.');
      return reader.readSheet(req.index);
    }
    case 'close':
      open.delete(req.handle);
      return undefined;
    default:
      return (PARSERS[req.kind] as (b: Uint8Array, a: unknown) => unknown)(req.bytes, req.args ?? {});
  }
}

self.onmessage = (e: MessageEvent<ParseRequest | SessionRequest>) => {
  const { id } = e.data;
  let reply: ParseResponse;
  try {
    reply = { id, model: handle(e.data) };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    reply = { id, error: { name: error.name, message: error.message } };
  }
  (self as unknown as Worker).postMessage(reply);
};
