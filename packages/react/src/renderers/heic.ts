import type { HeifImage } from '@anypreview/core';
import { parseHeif } from '@anypreview/core/internal/heif/parse';

/**
 * Decode a HEIC image with the browser's own HEVC decoder (WebCodecs). Safari shows HEIC in <img>
 * directly; Chromium-based browsers can decode HEVC through WebCodecs where the platform provides a
 * decoder. Tiles are decoded and stitched, then irot / imir are applied.
 */
export async function decodeHeic(bytes: Uint8Array): Promise<Blob> {
  const img = parseHeif(bytes);
  const VD = (globalThis as { VideoDecoder?: typeof VideoDecoder }).VideoDecoder;
  if (!VD) throw new HeicUnsupported();

  // "Main Still Picture" streams are also valid Main: try both codec strings.
  const candidates = [img.codec, img.codec.replace(/^hvc1\.(A|B|C)?3\./, (_, space: string | undefined) => `hvc1.${space ?? ''}1.`)];
  let config: VideoDecoderConfig | undefined;
  for (const codec of new Set(candidates)) {
    const c: VideoDecoderConfig = { codec, description: img.description as BufferSource, optimizeForLatency: true };
    try {
      if ((await VD.isConfigSupported(c)).supported) {
        config = c;
        break;
      }
    } catch {
      // try the next one
    }
  }
  if (!config) throw new HeicUnsupported();

  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d')!;
  const byTimestamp = new Map(img.tiles.map((t, i) => [i, t]));
  let failure: unknown;
  const decoder = new VD({
    output: (frame) => {
      const t = byTimestamp.get(frame.timestamp);
      if (t) ctx.drawImage(frame, t.x, t.y, img.tileWidth, img.tileHeight);
      frame.close();
    },
    error: (e) => {
      failure = e;
    },
  });
  decoder.configure(config);
  img.tiles.forEach((t, i) => decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: i, data: t.data as BufferSource })));
  await decoder.flush();
  decoder.close();
  if (failure) throw failure instanceof Error ? failure : new Error(String(failure));

  const out = orient(canvas, img);
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not draw the HEIC image.');
  return blob;
}

/** Apply irot (counter-clockwise) and imir in the order the file lists them. */
function orient(src: HTMLCanvasElement, img: HeifImage): HTMLCanvasElement {
  let cur = src;
  for (const t of img.transforms) {
    const next = document.createElement('canvas');
    const ctx = next.getContext('2d')!;
    if (t === 'rot' && img.rotation) {
      const sideways = img.rotation % 180 !== 0;
      next.width = sideways ? cur.height : cur.width;
      next.height = sideways ? cur.width : cur.height;
      ctx.translate(next.width / 2, next.height / 2);
      ctx.rotate((-img.rotation * Math.PI) / 180);
      ctx.drawImage(cur, -cur.width / 2, -cur.height / 2);
    } else if (t === 'mir' && img.mirror !== undefined) {
      next.width = cur.width;
      next.height = cur.height;
      if (img.mirror === 0) ctx.setTransform(-1, 0, 0, 1, cur.width, 0);
      else ctx.setTransform(1, 0, 0, -1, 0, cur.height);
      ctx.drawImage(cur, 0, 0);
    } else continue;
    cur = next;
  }
  return cur;
}

class HeicUnsupported extends Error {
  constructor() {
    super("This browser has no HEVC decoder, so it can't show HEIC photos.");
    this.name = 'HeicUnsupported';
  }
}
