import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadSource } from '../src/load';

const FILE = new Uint8Array(300_000).map((_, i) => i % 251);

/** A fake server for FILE. `ranges`: honour Range headers; `expose`: send Content-Range. */
function server({ ranges = true, expose = true, encoding }: { ranges?: boolean; expose?: boolean; encoding?: string } = {}) {
  const calls: Array<string | null> = [];
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range');
    calls.push(range);
    const m = range && /^bytes=(\d+)-(\d+)$/.exec(range);
    if (ranges && m) {
      const [a, b] = [Number(m[1]), Math.min(Number(m[2]), FILE.length - 1)];
      const headers: Record<string, string> = { 'content-type': 'application/pdf' };
      if (expose) headers['content-range'] = `bytes ${a}-${b}/${FILE.length}`;
      if (encoding) headers['content-encoding'] = encoding;
      return new Response(FILE.slice(a, b + 1), { status: 206, headers });
    }
    return new Response(FILE, { status: 200, headers: { 'content-type': 'application/pdf', 'content-length': String(FILE.length) } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('loadSource with ranges', () => {
  it('keeps an accepted file remote after reading only its head', async () => {
    const calls = server();
    const seen: number[] = [];
    const file = await loadSource('https://example.com/big.pdf', {
      ranges: { headBytes: 1024, accept: (head, info) => (seen.push(head.length, info.length), true) },
    });
    expect(calls).toEqual(['bytes=0-1023']);
    expect(seen).toEqual([1024, FILE.length]);
    expect(file.bytes).toEqual(FILE.slice(0, 1024));
    expect(file.remote).toEqual({ url: 'https://example.com/big.pdf', headers: undefined, credentials: undefined, length: FILE.length });
    expect(file.fileName).toBe('big.pdf');
  });

  it('downloads the whole file when the file is not accepted', async () => {
    const calls = server();
    const file = await loadSource('https://example.com/a.pdf', { ranges: { accept: () => false } });
    expect(calls).toEqual(['bytes=0-65535', null]);
    expect(file.remote).toBeUndefined();
    expect(file.bytes).toEqual(FILE);
  });

  it('uses the response as the file when the server ignores Range', async () => {
    const calls = server({ ranges: false });
    const accept = vi.fn(() => true);
    const file = await loadSource('https://example.com/a.pdf', { ranges: { accept } });
    expect(calls).toEqual(['bytes=0-65535']);
    expect(accept).not.toHaveBeenCalled();
    expect(file.bytes).toEqual(FILE);
  });

  it('falls back to a full download when Content-Range is hidden (CORS) or the range is compressed', async () => {
    for (const opts of [{ expose: false }, { encoding: 'gzip' }]) {
      const calls = server(opts);
      const file = await loadSource('https://example.com/a.pdf', { ranges: { accept: () => true } });
      expect(calls).toEqual(['bytes=0-65535', null]);
      expect(file.remote).toBeUndefined();
      expect(file.bytes).toEqual(FILE);
    }
  });

  it('returns a file smaller than the head directly', async () => {
    const calls = server();
    const accept = vi.fn(() => true);
    const file = await loadSource('https://example.com/a.pdf', { ranges: { headBytes: 400_000, accept } });
    expect(calls).toEqual(['bytes=0-399999']);
    expect(accept).not.toHaveBeenCalled();
    expect(file.bytes).toEqual(FILE);
    expect(file.remote).toBeUndefined();
  });

  it('applies maxBytes to the total size of a remote file', async () => {
    server();
    await expect(loadSource('https://example.com/a.pdf', { maxBytes: 1000, ranges: { accept: () => true } })).rejects.toThrow(/larger than/);
  });

  it('passes headers and credentials through, adding Range', async () => {
    server();
    const file = await loadSource({ url: 'https://example.com/a.pdf', headers: { Authorization: 'Bearer t' }, credentials: 'include' }, { ranges: { accept: () => true } });
    const init = vi.mocked(fetch).mock.calls[0]![1]!;
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer t');
    expect(init.credentials).toBe('include');
    expect(file.remote?.headers).toEqual({ Authorization: 'Bearer t' });
  });
});
