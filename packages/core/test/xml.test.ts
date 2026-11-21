import { describe, expect, it } from 'vitest';
import { attr, boolAttr, element, elements, parseXml, path, textContent } from '../src/xml/parse';
import { resolvePartPath } from '../src/ooxml/package';

describe('parseXml', () => {
  it('parses elements, attributes, text and entities', () => {
    const doc = parseXml(`<?xml version="1.0"?>
<!-- comment -->
<root a="1" b='two &amp; &quot;three&quot;'><item id="x">A &lt; B &#65;&#x42;</item><empty/></root>`);
    expect(doc.name).toBe('root');
    expect(doc.attrs).toEqual({ a: '1', b: 'two & "three"' });
    const item = element(doc, 'item')!;
    expect(textContent(item)).toBe('A < B AB');
    expect(elements(doc).map((e) => e.name)).toEqual(['item', 'empty']);
  });

  it('keeps whitespace inside text and supports CDATA', () => {
    const doc = parseXml('<t xml:space="preserve">  two  spaces <![CDATA[<raw> & stuff]]></t>');
    expect(textContent(doc)).toBe('  two  spaces <raw> & stuff');
  });

  it('matches by local name across namespace prefixes', () => {
    const doc = parseXml('<x:worksheet xmlns:x="ns" xmlns:r="rel"><x:sheetData><x:row r="1"/></x:sheetData><x:link r:id="rId3" x:flag="true"/></x:worksheet>');
    expect(path(doc, 'sheetData', 'row')?.attrs.r).toBe('1');
    const link = element(doc, 'link');
    expect(attr(link, 'id')).toBe('rId3');
    expect(boolAttr(link, 'flag')).toBe(true);
  });

  it('skips DOCTYPE with internal subset', () => {
    const doc = parseXml('<!DOCTYPE note [<!ENTITY a "b">]><note>ok</note>');
    expect(textContent(doc)).toBe('ok');
  });

  it('handles a byte order mark and attributes split across lines', () => {
    const doc = parseXml('﻿<a\n  x="1"\n  y = "2" />');
    expect(doc.attrs).toEqual({ x: '1', y: '2' });
  });

  it('throws on garbage', () => {
    expect(() => parseXml('no xml here')).toThrow();
  });
});

describe('resolvePartPath', () => {
  it.each([
    ['xl/workbook.xml', 'worksheets/sheet1.xml', 'xl/worksheets/sheet1.xml'],
    ['xl/worksheets/sheet1.xml', '../drawings/drawing1.xml', 'xl/drawings/drawing1.xml'],
    ['xl/workbook.xml', '/xl/styles.xml', 'xl/styles.xml'],
    ['', 'xl/workbook.xml', 'xl/workbook.xml'],
  ])('%s + %s → %s', (from, target, expected) => {
    expect(resolvePartPath(from, target)).toBe(expected);
  });
});
