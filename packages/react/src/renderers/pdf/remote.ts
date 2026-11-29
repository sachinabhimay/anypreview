/**
 * Feeds pdf.js a PDF that stays on its server: pdf.js asks for byte ranges as pages need them and
 * this fetches exactly those, with the source's own headers and credentials. The start of the file
 * (already fetched while detecting its type) is handed over up front, so it is never fetched twice.
 */
import { PDFDataRangeTransport } from 'pdfjs-dist';
import type { RemoteFile } from '@anypreview/core';
import { warn } from '../../util';

export class RemoteRangeTransport extends PDFDataRangeTransport {
  readonly #remote: RemoteFile;
  readonly #abort = new AbortController();
  /** Bytes fetched so far (the start included), for tests and diagnostics. */
  bytesFetched: number;

  constructor(remote: RemoteFile, head: Uint8Array) {
    super(remote.length, head);
    this.#remote = remote;
    this.bytesFetched = head.length;
  }

  override requestDataRange(begin: number, end: number): void {
    void this.#fetch(begin, end, 2);
  }

  async #fetch(begin: number, end: number, attempts: number): Promise<void> {
    const headers = new Headers(this.#remote.headers);
    headers.set('Range', `bytes=${begin}-${end - 1}`);
    try {
      const response = await fetch(this.#remote.url, { headers, credentials: this.#remote.credentials, signal: this.#abort.signal });
      if (response.status !== 206 && response.status !== 200) throw new Error(`Range request failed: ${response.status}`);
      let chunk = new Uint8Array(await response.arrayBuffer());
      // A server that suddenly ignores Range sends the whole file; take the part that was asked for.
      if (response.status === 200) chunk = chunk.subarray(begin, end);
      this.bytesFetched += chunk.length;
      this.onDataRange(begin, chunk);
    } catch (err) {
      if (this.#abort.signal.aborted) return;
      if (attempts > 1) return this.#fetch(begin, end, attempts - 1);
      warn('could not read part of the PDF', err);
    }
  }

  override abort(): void {
    this.#abort.abort();
  }
}
