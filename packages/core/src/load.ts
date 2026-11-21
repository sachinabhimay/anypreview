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
}

export interface LoadedFile {
  bytes: Uint8Array;
  /** File name from the File object, Content-Disposition or the URL path. */
  fileName?: string;
  /** MIME type from the File object or the Content-Type header. */
  mimeType?: string;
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
  const response = await fetch(url, {
    headers: req.headers,
    credentials: req.credentials,
    signal: options.signal,
  });
  if (!response.ok) throw new Error(`Request failed: ${response.status} ${response.statusText}`);
  const bytes = await readStream(response, options);
  return {
    bytes,
    fileName: fileNameFromDisposition(response.headers.get('content-disposition')) ?? fileNameFromUrl(url),
    mimeType: response.headers.get('content-type') ?? undefined,
  };
}
