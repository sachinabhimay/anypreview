import { describe, expect, it, vi } from 'vitest';
import { loadPosition, savePosition } from '../src/position';

function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe('remembered positions', () => {
  it('saves and loads per document, keeping the most recent', () => {
    const s = memory();
    let now = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now++);
    for (let i = 0; i < 5; i++) savePosition(`doc${i}`, { page: i + 1, zoom: 'fit-width', rotation: 0 }, s, 3);
    expect(loadPosition('doc4', s)).toMatchObject({ page: 5, zoom: 'fit-width' });
    expect(loadPosition('doc0', s)).toBeUndefined();
  });

  it('keeps only well-formed fields from storage (it is untrusted)', () => {
    const s = memory({ 'anypreview:positions': JSON.stringify({ x: { page: -3, zoom: 'huge', rotation: 45, offset: 7, t: 1 } }) });
    expect(loadPosition('x', s)).toEqual({ page: undefined, offset: undefined, scroll: undefined, zoom: undefined, rotation: 0, t: 1 });
  });

  it('moves positions saved before the rename to the new key', () => {
    const s = memory({ 'doc-preview:positions': JSON.stringify({ old: { page: 9, t: 5 } }) });
    expect(loadPosition('old', s)?.page).toBe(9);
    expect(s.data.has('doc-preview:positions')).toBe(false);
    expect(s.data.has('anypreview:positions')).toBe(true);
  });
});
