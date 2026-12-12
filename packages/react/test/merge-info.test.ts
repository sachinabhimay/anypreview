import { describe, expect, it } from 'vitest';
import { mergeInfo } from '../src/viewer/merge-info';

describe('mergeInfo', () => {
  it('returns the same object when nothing changes, so React skips the re-render', () => {
    const outline = [{ title: 'A', page: 1 }];
    const prev = { pageCount: 3, outline };
    expect(mergeInfo(prev, {})).toBe(prev);
    expect(mergeInfo(prev, { pageCount: 3 })).toBe(prev);
    expect(mergeInfo(prev, { pageCount: 3, outline })).toBe(prev);
  });

  it('treats a missing key and undefined alike', () => {
    const prev = { pageCount: 3 };
    expect(mergeInfo(prev, { citationText: undefined })).toBe(prev);
  });

  it('merges when a value changes, keeping the rest', () => {
    const prev = { pageCount: 3, scale: 1 };
    const next = mergeInfo(prev, { scale: 2 });
    expect(next).not.toBe(prev);
    expect(next).toEqual({ pageCount: 3, scale: 2 });
  });

  it('compares objects by identity, and clears a value set to undefined', () => {
    const prev = { outline: [{ title: 'A', page: 1 }] };
    expect(mergeInfo(prev, { outline: [{ title: 'A', page: 1 }] })).not.toBe(prev);
    expect(mergeInfo(prev, { outline: undefined })).toEqual({ outline: undefined });
  });

  it('counts NaN as unchanged', () => {
    const prev = { scale: Number.NaN };
    expect(mergeInfo(prev, { scale: Number.NaN })).toBe(prev);
  });
});
