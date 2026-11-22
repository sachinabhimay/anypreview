// Parses Office, OpenDocument and CSV files off the main thread (see parse.ts).
import { PARSERS, type ParseRequest, type ParseResponse } from './parsers';

self.onmessage = (e: MessageEvent<ParseRequest>) => {
  const { id, kind, bytes, args } = e.data;
  let reply: ParseResponse;
  try {
    reply = { id, model: (PARSERS[kind] as (b: Uint8Array, a: unknown) => unknown)(bytes, args ?? {}) };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    reply = { id, error: { name: error.name, message: error.message } };
  }
  (self as unknown as Worker).postMessage(reply);
};
