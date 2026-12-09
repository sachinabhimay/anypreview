import { describe, expect, it } from 'vitest';
import { jsonTree } from '@anypreview/core';
import { lineLocation, xmlPath } from '../src/citations/locate';
import { partLocation } from '../src/citations/part';
import { ancestors, jsonLines, jsonPath, lineOf, nodesToOpen } from '../src/renderers/jsonCitations';

describe('lines (C6)', () => {
  const text = 'one\ntwo\nthree\nfour\n';
  it('gives the 1-based lines a range covers', () => {
    expect(lineLocation(text, 0, 3)).toEqual({ kind: 'lines', from: 1, to: 1 });
    expect(lineLocation(text, 5, 12)).toEqual({ kind: 'lines', from: 2, to: 3 });
  });
  it('does not count the line end after the last character', () => {
    expect(lineLocation(text, 4, 8)).toEqual({ kind: 'lines', from: 2, to: 2 });
  });
});

describe('XML paths (C6)', () => {
  const xml = [
    '<?xml version="1.0"?>',
    '<!-- <fake>not an element</fake> -->',
    '<rss><channel><title>News</title>',
    '<item><title>First</title><br/></item>',
    '<item><title>Second <![CDATA[<b>bold</b>]]> story</title></item>',
    '</channel></rss>',
  ].join('\n');
  const at = (s: string) => xmlPath(xml, xml.indexOf(s));

  it('names each element from the root, with its place among same-named siblings', () => {
    expect(at('News')).toBe('/rss/channel/title');
    expect(at('First')).toBe('/rss/channel/item/title');
    expect(at('Second')).toBe('/rss/channel/item[2]/title');
  });
  it('skips comments and CDATA, and closes elements that ended', () => {
    expect(at('story')).toBe('/rss/channel/item[2]/title');
    expect(at('<item><title>Second')).toBe('/rss/channel');
  });
  it('includes the element whose tag the offset is in', () => {
    expect(xmlPath(xml, xml.indexOf('<title>First') + 2)).toBe('/rss/channel/item/title');
  });
  it('gives nothing outside the root element', () => {
    expect(xmlPath(xml, 3)).toBeUndefined();
  });
});

describe('marked parts (C6)', () => {
  it('reads notebook cells and email parts', () => {
    expect(partLocation('cell:3')).toEqual({ kind: 'cell', cell: 3 });
    expect(partLocation('output:2')).toEqual({ kind: 'cell', cell: 2, output: true });
    expect(partLocation('subject')).toEqual({ kind: 'email', part: 'subject' });
    expect(partLocation('cell:0')).toBeUndefined();
    expect(partLocation('nonsense')).toBeUndefined();
  });
});

describe('JSON citations (C6)', () => {
  const tree = jsonTree({ store: 'Books', orders: [{ id: 1, 'first name': 'Mira', items: [{ title: 'Tea' }] }] });
  const lines = jsonLines(tree);
  const line = (s: string) => lineOf(lines, lines.text.indexOf(s));
  const nodeOf = (l: number) => {
    const r = lines.rows[l]!;
    return r < 0 ? ~r : r;
  };

  it('is the tree fully expanded, one row per line, as extractText gives it', () => {
    expect(lines.text.split('\n')).toEqual(['{', '"store": "Books",', '"orders": [', '{', '"id": 1,', '"first name": "Mira",', '"items": [', '{', '"title": "Tea"', '}', ']', '}', ']', '}']);
    expect(lines.rows).toHaveLength(14);
  });

  it('names a value by its path', () => {
    expect(jsonPath(tree, nodeOf(line('"Tea"')))).toBe('$.orders[0].items[0].title');
    expect(jsonPath(tree, nodeOf(line('"Mira"')))).toBe('$.orders[0]["first name"]');
    expect(jsonPath(tree, 0)).toBe('$');
  });

  it('opens the containers around a value, and a container to show its closing bracket', () => {
    const tea = nodeOf(line('"Tea"'));
    expect(ancestors(tree, tea).map((i) => jsonPath(tree, i))).toEqual(['$', '$.orders', '$.orders[0]', '$.orders[0].items', '$.orders[0].items[0]']);
    expect(nodesToOpen(tree, lines, line('"Tea"')).length).toBe(5);
    // The "]" closing "items": its own node is opened too.
    const closer = lines.text.split('\n').indexOf(']');
    expect(nodesToOpen(tree, lines, closer).map((i) => jsonPath(tree, i))).toEqual(['$', '$.orders', '$.orders[0]', '$.orders[0].items']);
  });
});
