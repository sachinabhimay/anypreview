/**
 * Synchronous SHA-1 / SHA-256 / SHA-384 / SHA-512. Office key derivation hashes 50,000–100,000
 * times in a row; Web Crypto's digest is async per call, which makes that loop slow, so these run
 * synchronously. Round constants are derived from the primes at load time (as the standard defines
 * them), not typed in by hand.
 */

export type HashName = 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512';

function primes(n: number): number[] {
  const out: number[] = [];
  for (let c = 2; out.length < n; c++) if (out.every((p) => c % p !== 0)) out.push(c);
  return out;
}

/** floor(x^(1/k)) for a BigInt x (Newton's method). */
function iroot(x: bigint, k: bigint): bigint {
  if (x < 2n) return x;
  let r = 1n << BigInt(Math.ceil(x.toString(2).length / Number(k)) + 1);
  for (;;) {
    const next = ((k - 1n) * r + x / r ** (k - 1n)) / k;
    if (next >= r) return r;
    r = next;
  }
}

const MASK64 = (1n << 64n) - 1n;
/** First 64 bits of the fractional part of p^(1/k). */
const frac64 = (p: number, k: bigint) => iroot(BigInt(p) << (64n * k), k) & MASK64;

const P80 = primes(80);
/** SHA-512 round constants as [hi, lo] pairs; SHA-256's are the high halves of the first 64. */
const K512 = new Int32Array(160);
P80.forEach((p, i) => {
  const v = frac64(p, 3n);
  K512[2 * i] = Number(v >> 32n);
  K512[2 * i + 1] = Number(v & 0xffffffffn);
});
const K256 = new Int32Array(64).map((_, i) => K512[2 * i]!);
const initial64 = (from: number) =>
  new Int32Array(16).map((_, j) => {
    const v = frac64(P80[from + (j >> 1)]!, 2n);
    return j % 2 ? Number(v & 0xffffffffn) : Number(v >> 32n);
  });
const H512 = initial64(0);
const H384 = initial64(8);
const H256 = new Int32Array(8).map((_, i) => H512[2 * i]!);

/** Message padded to whole blocks with the bit length appended (big-endian). */
function pad(msg: Uint8Array, block: number, lenBytes: number): Uint8Array {
  const total = Math.ceil((msg.length + 1 + lenBytes) / block) * block;
  const out = new Uint8Array(total);
  out.set(msg);
  out[msg.length] = 0x80;
  const bits = msg.length * 8;
  const v = new DataView(out.buffer);
  v.setUint32(total - 4, bits >>> 0);
  v.setUint32(total - 8, Math.floor(bits / 2 ** 32));
  return out;
}

function words(h: Int32Array, n: number): Uint8Array {
  const out = new Uint8Array(n * 4);
  const v = new DataView(out.buffer);
  for (let i = 0; i < n; i++) v.setInt32(i * 4, h[i]!);
  return out;
}

function sha1(msg: Uint8Array): Uint8Array {
  const m = pad(msg, 64, 8);
  const v = new DataView(m.buffer);
  const h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]);
  const w = new Int32Array(80);
  for (let off = 0; off < m.length; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = v.getInt32(off + t * 4);
    for (let t = 16; t < 80; t++) {
      const x = w[t - 3]! ^ w[t - 8]! ^ w[t - 14]! ^ w[t - 16]!;
      w[t] = (x << 1) | (x >>> 31);
    }
    let [a, b, c, d, e] = h as unknown as [number, number, number, number, number];
    for (let t = 0; t < 80; t++) {
      let f: number;
      let k: number;
      if (t < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (t < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (t < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const tmp = (((a << 5) | (a >>> 27)) + f + e + k + w[t]!) >>> 0;
      e = d;
      d = c;
      c = (b << 30) | (b >>> 2);
      b = a;
      a = tmp;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
  }
  return words(h, 5);
}

function sha256(msg: Uint8Array): Uint8Array {
  const m = pad(msg, 64, 8);
  const v = new DataView(m.buffer);
  const h = H256.slice();
  const w = new Int32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < m.length; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = v.getInt32(off + t * 4);
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15]!;
      const y = w[t - 2]!;
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h as unknown as number[] as [number, number, number, number, number, number, number, number];
    for (let t = 0; t < 64; t++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[t]! + w[t]!) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    const vals = [a, b, c, d, e, f, g, hh];
    for (let i = 0; i < 8; i++) h[i] = (h[i]! + vals[i]!) >>> 0;
  }
  return words(h, 8);
}

const TWO32 = 4294967296;

/** SHA-512 family on 32-bit halves; `init` picks SHA-512 or SHA-384. */
function sha512(msg: Uint8Array, init: Int32Array, outWords: number): Uint8Array {
  const m = pad(msg, 128, 16);
  const v = new DataView(m.buffer);
  const h = init.slice();
  const wh = new Int32Array(80);
  const wl = new Int32Array(80);
  for (let off = 0; off < m.length; off += 128) {
    for (let t = 0; t < 16; t++) {
      wh[t] = v.getInt32(off + t * 8);
      wl[t] = v.getInt32(off + t * 8 + 4);
    }
    for (let t = 16; t < 80; t++) {
      // σ1 = rotr19 ^ rotr61 ^ shr6
      let xh = wh[t - 2]!;
      let xl = wl[t - 2]!;
      const s1h = ((xh >>> 19) | (xl << 13)) ^ ((xl >>> 29) | (xh << 3)) ^ (xh >>> 6);
      const s1l = ((xl >>> 19) | (xh << 13)) ^ ((xh >>> 29) | (xl << 3)) ^ ((xl >>> 6) | (xh << 26));
      // σ0 = rotr1 ^ rotr8 ^ shr7
      xh = wh[t - 15]!;
      xl = wl[t - 15]!;
      const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
      const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
      const lo = (s1l >>> 0) + (wl[t - 7]! >>> 0) + (s0l >>> 0) + (wl[t - 16]! >>> 0);
      wl[t] = lo >>> 0;
      wh[t] = (s1h + wh[t - 7]! + s0h + wh[t - 16]! + Math.floor(lo / TWO32)) >>> 0;
    }
    let ah = h[0]!, al = h[1]!, bh = h[2]!, bl = h[3]!, ch = h[4]!, cl = h[5]!, dh = h[6]!, dl = h[7]!;
    let eh = h[8]!, el = h[9]!, fh = h[10]!, fl = h[11]!, gh = h[12]!, gl = h[13]!, hh = h[14]!, hl = h[15]!;
    for (let t = 0; t < 80; t++) {
      // Σ1(e) = rotr14 ^ rotr18 ^ rotr41
      const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
      const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
      const chh = (eh & fh) ^ (~eh & gh);
      const chl = (el & fl) ^ (~el & gl);
      const t1l = (hl >>> 0) + (S1l >>> 0) + (chl >>> 0) + (K512[2 * t + 1]! >>> 0) + (wl[t]! >>> 0);
      const t1h = (hh + S1h + chh + K512[2 * t]! + wh[t]! + Math.floor(t1l / TWO32)) >>> 0;
      // Σ0(a) = rotr28 ^ rotr34 ^ rotr39
      const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
      const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
      const mjh = (ah & bh) ^ (ah & ch) ^ (bh & ch);
      const mjl = (al & bl) ^ (al & cl) ^ (bl & cl);
      const t2l = (S0l >>> 0) + (mjl >>> 0);
      const t2h = (S0h + mjh + Math.floor(t2l / TWO32)) >>> 0;
      hh = gh;
      hl = gl;
      gh = fh;
      gl = fl;
      fh = eh;
      fl = el;
      const el2 = (dl >>> 0) + (t1l >>> 0);
      eh = (dh + t1h + Math.floor(el2 / TWO32)) >>> 0;
      el = el2 >>> 0;
      dh = ch;
      dl = cl;
      ch = bh;
      cl = bl;
      bh = ah;
      bl = al;
      const al2 = (t1l >>> 0) + (t2l >>> 0);
      ah = (t1h + t2h + Math.floor(al2 / TWO32)) >>> 0;
      al = al2 >>> 0;
    }
    const vals = [ah, al, bh, bl, ch, cl, dh, dl, eh, el, fh, fl, gh, gl, hh, hl];
    for (let i = 0; i < 16; i += 2) {
      const lo = (h[i + 1]! >>> 0) + (vals[i + 1]! >>> 0);
      h[i] = (h[i]! + vals[i]! + Math.floor(lo / TWO32)) >>> 0;
      h[i + 1] = lo >>> 0;
    }
  }
  return words(h, outWords);
}

export function hash(name: HashName, ...parts: Uint8Array[]): Uint8Array {
  let msg: Uint8Array;
  if (parts.length === 1) msg = parts[0]!;
  else {
    msg = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      msg.set(p, o);
      o += p.length;
    }
  }
  switch (name) {
    case 'SHA-1':
      return sha1(msg);
    case 'SHA-256':
      return sha256(msg);
    case 'SHA-384':
      return sha512(msg, H384, 12);
    case 'SHA-512':
      return sha512(msg, H512, 16);
  }
}

export const HASH_SIZES: Record<HashName, number> = { 'SHA-1': 20, 'SHA-256': 32, 'SHA-384': 48, 'SHA-512': 64 };
