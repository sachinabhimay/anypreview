import { describe, expect, it } from 'vitest';
import { JSON_KINDS, jsonKey, jsonText, jsonTree, jsonTreeToText, parseJsonTree } from '../src/json/tree';

const sample = { name: 'Ada', tags: ['a', 'b'], nested: { empty: {}, list: [], n: -1.5e-7, t: true, z: null }, 'quote"key': 'line\nbreak' };

describe('jsonTree', () => {
  it('lists nodes in document order with depth, kind, key, size and subtree end', () => {
    const t = jsonTree(sample);
    expect(t.count).toBe(12);
    const row = (i: number) => [JSON_KINDS[t.kind[i]!], t.depth[i], jsonKey(t, i), t.size[i], t.end[i], jsonText(t, i), t.last[i]];
    expect(row(0)).toEqual(['object', 0, undefined, 4, 12, undefined, 1]);
    expect(row(1)).toEqual(['string', 1, 'name', 0, 2, '"Ada"', 0]);
    expect(row(2)).toEqual(['array', 1, 'tags', 2, 5, undefined, 0]);
    expect(row(4)).toEqual(['string', 2, undefined, 0, 5, '"b"', 1]);
    expect(row(5)).toEqual(['object', 1, 'nested', 5, 11, undefined, 0]);
    expect(row(8)).toEqual(['number', 2, 'n', 0, 9, '-1.5e-7', 0]);
    expect(row(10)).toEqual(['null', 2, 'z', 0, 11, 'null', 1]);
    expect(row(11)).toEqual(['string', 1, 'quote"key', 0, 12, '"line\\nbreak"', 1]);
  });

  it('pretty-prints exactly as JSON.stringify does', () => {
    for (const v of [sample, [], {}, 3, 'x', null, [[[]], [{}], { a: [1, { b: [2, 3] }] }]]) {
      expect(jsonTreeToText(jsonTree(v))).toBe(JSON.stringify(v, null, 2));
    }
  });

  it('handles nesting far deeper than the call stack allows', () => {
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
    const t = parseJsonTree(deep);
    expect(t.count).toBe(100_000);
    expect(t.depth[99_999]).toBe(99_999);
    expect(t.end[0]).toBe(100_000);
  });

  it('tells the empty key apart from no key, and keeps keys with any characters', () => {
    const t = jsonTree({ '': [1], ':x': 'y' });
    expect([jsonKey(t, 1), jsonKey(t, 2), jsonKey(t, 3)]).toEqual(['', undefined, ':x']);
    expect(jsonText(t, 3)).toBe('"y"');
  });

  it('throws a SyntaxError for invalid JSON', () => {
    expect(() => parseJsonTree('{"a": }')).toThrow(SyntaxError);
  });

  it('survives structured clone', () => {
    const t = jsonTree(sample);
    expect(jsonTreeToText(structuredClone(t))).toBe(JSON.stringify(sample, null, 2));
  });
});
