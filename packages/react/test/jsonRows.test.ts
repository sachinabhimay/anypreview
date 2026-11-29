import { describe, expect, it } from 'vitest';
import { jsonTree } from '@anypreview/core';
import { openTo, rowText, summarizer, visibleRows } from '../src/renderers/jsonRows';
import { en } from '../src/messages';

const tree = jsonTree({ a: [1, 2], b: { c: true }, d: [] });
const summary = summarizer(en);
const text = (open: Uint8Array) => Array.from(visibleRows(tree, open), (r) => rowText(tree, open, r, summary));

describe('JSON tree rows', () => {
  it('lists open containers with their children and closing brackets', () => {
    expect(text(openTo(tree, 2))).toEqual(['{', '"a": [', '1,', '2', '],', '"b": {', '"c": true', '},', '"d": []', '}']);
  });

  it('summarises closed containers, in the viewer language', () => {
    expect(text(openTo(tree, 1))).toEqual(['{', '"a": [2 items],', '"b": {1 key},', '"d": []', '}']);
    expect(text(openTo(tree, 0))).toEqual(['{3 keys}']);
  });

  it('opens everything', () => {
    expect(text(new Uint8Array(tree.count).fill(1))).toHaveLength(10);
  });
});
