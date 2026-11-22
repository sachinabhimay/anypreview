import { describe, expect, it } from 'vitest';
import { fingerprint } from '../src';

describe('fingerprint', () => {
  it('is stable for equal content and differs for different content', () => {
    const a = new Uint8Array(200_000).map((_, i) => i * 7);
    const b = a.slice();
    expect(fingerprint(a)).toBe(fingerprint(b));
    b[199_999] = (b[199_999]! + 1) & 255; // change in the tail sample
    expect(fingerprint(a)).not.toBe(fingerprint(b));
    const c = a.slice();
    c[5] = (c[5]! + 1) & 255; // change in the head sample
    expect(fingerprint(a)).not.toBe(fingerprint(c));
  });

  it('includes the length and handles tiny and empty inputs', () => {
    expect(fingerprint(new Uint8Array(0))).toMatch(/^0-[0-9a-f]{16}$/);
    expect(fingerprint(new Uint8Array([1]))).not.toBe(fingerprint(new Uint8Array([1, 0])));
  });
});
