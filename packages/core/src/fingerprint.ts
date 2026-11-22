/**
 * A cheap content fingerprint for recognising a document again (e.g. to remember the reading
 * position): the length plus two FNV-1a hashes over the first and last 64 KB. Not a security hash.
 */
const SAMPLE = 64 * 1024;

function fnv1a(bytes: Uint8Array, start: number, end: number, seed: number): number {
  let h = seed >>> 0;
  for (let i = start; i < end; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function fingerprint(bytes: Uint8Array): string {
  const n = bytes.length;
  const headEnd = Math.min(n, SAMPLE);
  const tailStart = Math.max(headEnd, n - SAMPLE);
  // Two seeds over both samples: 64 bits, so unrelated files practically never collide.
  const a = fnv1a(bytes, tailStart, n, fnv1a(bytes, 0, headEnd, 0x811c9dc5));
  const b = fnv1a(bytes, 0, headEnd, fnv1a(bytes, tailStart, n, 0x050c5d1f ^ n));
  return `${n.toString(36)}-${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`;
}
