import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hash, type HashName } from '../src/crypto/hash';

const NODE: Record<HashName, string> = { 'SHA-1': 'sha1', 'SHA-256': 'sha256', 'SHA-384': 'sha384', 'SHA-512': 'sha512' };
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

describe('hash', () => {
  // Lengths around every block and padding boundary.
  const lengths = [0, 1, 3, 55, 56, 63, 64, 65, 68, 111, 112, 127, 128, 129, 200, 1000];
  for (const name of Object.keys(NODE) as HashName[]) {
    it(`${name} matches node:crypto`, () => {
      for (const n of lengths) {
        const msg = new Uint8Array(n).map((_, i) => (i * 31 + n) & 0xff);
        expect(hex(hash(name, msg)), `length ${n}`).toBe(createHash(NODE[name]).update(msg).digest('hex'));
      }
    });
  }
  it('hashes several parts as one message', () => {
    const a = new Uint8Array([1, 2, 3]);
    const b = new Uint8Array([4, 5]);
    expect(hex(hash('SHA-512', a, b))).toBe(hex(hash('SHA-512', new Uint8Array([1, 2, 3, 4, 5]))));
  });
});
