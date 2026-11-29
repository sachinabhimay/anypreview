/** Anything the viewer can open. */
export type DocSource =
  | string
  | URL
  | { url: string | URL; headers?: HeadersInit; credentials?: RequestCredentials }
  | Blob
  | File
  | ArrayBuffer
  | Uint8Array;

export interface LoadOptions {
  signal?: AbortSignal;
  /** Called with bytes received and the total when known. */
  onProgress?: (loaded: number, total: number | undefined) => void;
  /** Refuse files larger than this many bytes. */
  maxBytes?: number;
  /**
   * For URL sources: first ask the server for just the start of the file. When it answers with a
   * partial response, `accept` sees those bytes and decides whether to keep the file remote (the
   * result then has `remote` and only the head bytes); otherwise the whole file is downloaded.
   */
  ranges?: RangeOptions;
}

export interface RangeOptions {
  /** Bytes to read up front (default 64 KB). */
  headBytes?: number;
  /** Keep the file remote? Called with the head bytes, the total size and what is known of the name and type. */
  accept: (head: Uint8Array, info: { length: number; fileName?: string; mimeType?: string }) => boolean;
}

/** A file left on its server, to be read in pieces with HTTP range requests. */
export interface RemoteFile {
  url: string;
  headers?: HeadersInit;
  credentials?: RequestCredentials;
  /** Total size in bytes. */
  length: number;
}

export interface LoadedFile {
  bytes: Uint8Array;
  /** File name from the File object, Content-Disposition or the URL path. */
  fileName?: string;
  /** MIME type from the File object or the Content-Type header. */
  mimeType?: string;
  /** Set when the file was left on its server (see `LoadOptions.ranges`); `bytes` then holds only its start. */
  remote?: RemoteFile;
}

/** Total size from a `Content-Range: bytes 0-65535/123456` header, when the server sent one. */
function totalFromContentRange(header: string | null): number | undefined {
  const m = header && /^bytes\s+\d+-\d+\/(\d+)\s*$/i.exec(header);
  return m ? Number(m[1]) : undefined;
}

function fileNameFromDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const star = /filename\*\s*=\s*(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1]!.trim().replace(/^"|"$/g, ''));
    } catch {
      /* fall through */
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  return plain?.[1]?.trim();
}

function fileNameFromUrl(url: string): string | undefined {
  try {
    const path = new URL(url, typeof location === 'undefined' ? 'http://localhost/' : location.href).pathname;
    const last = path.split('/').pop();
    return last ? decodeURIComponent(last) : undefined;
  } catch {
    return undefined;
  }
}

function tooLarge(size: number, max?: number): void {
  if (max !== undefined && size > max) {
    throw new Error(`File is ${size} bytes, larger than the ${max}-byte limit`);
  }
}

async function readStream(response: Response, options: LoadOptions): Promise<Uint8Array> {
  const lengthHeader = response.headers.get('content-length');
  // Content-Length is the compressed size when the response is gzip/br encoded, so treat it as a hint.
  const encoded = !!response.headers.get('content-encoding');
  const total = lengthHeader && !encoded ? Number(lengthHeader) : undefined;
  if (total !== undefined) tooLarge(total, options.maxBytes);
  if (!response.body) return new Uint8Array(await response.arrayBuffer());

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    tooLarge(loaded, options.maxBytes);
    options.onProgress?.(loaded, total);
  }
  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/** Load any supported source into memory. */
export async function loadSource(source: DocSource, options: LoadOptions = {}): Promise<LoadedFile> {
  if (source instanceof Uint8Array) return { bytes: source };
  if (source instanceof ArrayBuffer) return { bytes: new Uint8Array(source) };
  if (typeof Blob !== 'undefined' && source instanceof Blob) {
    tooLarge(source.size, options.maxBytes);
    const bytes = new Uint8Array(await source.arrayBuffer());
    options.onProgress?.(bytes.length, bytes.length);
    const fileName = typeof File !== 'undefined' && source instanceof File ? source.name : undefined;
    return { bytes, fileName, mimeType: source.type || undefined };
  }

  const req: { url: string | URL; headers?: HeadersInit; credentials?: RequestCredentials } =
    typeof source === 'string' || source instanceof URL ? { url: source } : (source as { url: string | URL });
  const url = String(req.url);
  const describe = (response: Response) => ({
    fileName: fileNameFromDisposition(response.headers.get('content-disposition')) ?? fileNameFromUrl(url),
    mimeType: response.headers.get('content-type') ?? undefined,
  });

  if (options.ranges) {
    const headBytes = options.ranges.headBytes ?? 64 * 1024;
    const headers = new Headers(req.headers);
    headers.set('Range', `bytes=0-${headBytes - 1}`);
    const probe = await fetch(url, { headers, credentials: req.credentials, signal: options.signal });
    if (!probe.ok) throw new Error(`Request failed: ${probe.status} ${probe.statusText}`);
    // A server that ignores Range sends the whole file: read it as usual.
    if (probe.status !== 206) return { bytes: await readStream(probe, options), ...describe(probe) };
    // Cross-origin servers must expose Content-Range for the size to be readable; compressed
    // ranges can't be stitched together. Either way, fall back to a full download.
    const length = totalFromContentRange(probe.headers.get('content-range'));
    const head = new Uint8Array(await probe.arrayBuffer());
    const info = describe(probe);
    if (length !== undefined && !probe.headers.get('content-encoding')) {
      tooLarge(length, options.maxBytes);
      if (head.length >= length) {
        options.onProgress?.(head.length, length);
        return { bytes: head, ...info };
      }
      if (options.ranges.accept(head, { length, ...info })) {
        options.onProgress?.(length, length);
        return { bytes: head, ...info, remote: { url, headers: req.headers, credentials: req.credentials, length } };
      }
    }
  }

  const response = await fetch(url, {
    headers: req.headers,
    credentials: req.credentials,
    signal: options.signal,
  });
  if (!response.ok) throw new Error(`Request failed: ${response.status} ${response.statusText}`);
  const bytes = await readStream(response, options);
  return { bytes, ...describe(response) };
}
