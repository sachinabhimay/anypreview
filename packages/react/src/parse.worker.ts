// Parses Office, OpenDocument and CSV files off the main thread (see parse.ts).
import { OPENERS, PARSERS, type ParseRequest, type ParseResponse, type SessionRequest, type WorkbookOpener, type WorkbookReader } from './parsers';
import { toError } from './util';

/** Workbooks kept open between requests, by the id of the request that opened them. */
const open = new Map<number, WorkbookReader>();

type Parse = (bytes: Uint8Array, args: unknown) => unknown;

/**
 * The parsers and openers a message may name: explicit maps built from the tables' own entries, so a message
 * can never reach an inherited property such as `constructor` or `__proto__`.
 */
const parsers = new Map<string, Parse>(Object.entries(PARSERS).map(([kind, fn]) => [kind, fn as Parse]));
const openers = new Map<string, WorkbookOpener>(Object.entries(OPENERS));

function handle(req: ParseRequest | SessionRequest): unknown {
  switch (req.session) {
    case 'open': {
      const openWorkbook = openers.get(req.kind);
      if (typeof openWorkbook !== 'function') throw new Error(`Unknown workbook kind: ${String(req.kind)}`);
      const reader = openWorkbook(req.bytes);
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
    default: {
      const parse = parsers.get(req.kind);
      if (typeof parse !== 'function') throw new Error(`Unknown document kind: ${String(req.kind)}`);
      return parse(req.bytes, req.args ?? {});
    }
  }
}

self.onmessage = (e: MessageEvent<ParseRequest | SessionRequest>) => {
  const { id } = e.data;
  let reply: ParseResponse;
  try {
    reply = { id, model: handle(e.data) };
  } catch (err) {
    const error = toError(err);
    reply = { id, error: { name: error.name, message: error.message } };
  }
  (self as unknown as Worker).postMessage(reply);
};
