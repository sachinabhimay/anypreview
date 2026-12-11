// SEC3: a linear element scanner for the lazy `<x …>[\s\S]*?</x>` scans.
import { describe, expect, it } from 'vitest';
import { firstXmlElement, replaceXmlElements, xmlElements } from '../src/xml/elements';
import { expectWithinSync } from './timing';

/** Fails if fn takes longer than a generous bound (a quadratic scan of these inputs takes seconds). */
const quickly = (fn: () => unknown) => expectWithinSync(500, fn);

const spans = (xml: string, local: string) =>
  [...xmlElements(xml, local)].map((e) => ({
    prefix: e.prefix,
    attrs: e.attrs,
    inner: e.inner,
    whole: xml.slice(e.start, e.end),
  }));

describe('xmlElements', () => {
  it('finds elements with and without content, prefixes and attributes', () => {
    const xml = '<cols><col min="1" max="2"/><x:col a="1">t</x:col><col/></cols>';
    expect(spans(xml, 'col')).toEqual([
      {
        prefix: '',
        attrs: ' min="1" max="2"',
        inner: undefined,
        whole: '<col min="1" max="2"/>',
      },
      {
        prefix: 'x:',
        attrs: ' a="1"',
        inner: 't',
        whole: '<x:col a="1">t</x:col>',
      },
      { prefix: '', attrs: '', inner: undefined, whole: '<col/>' },
    ]);
    expect(spans(xml, 'cols')).toHaveLength(1);
  });

  it('does not take a longer name or a prefix for the element', () => {
    expect(spans('<cols/><colBreaks/><c:col/><colx/>', 'col')).toEqual([{ prefix: 'c:', attrs: '', inner: undefined, whole: '<c:col/>' }]);
    expect(spans('<c:chart/><c r="A1"><v>1</v></c>', 'c')).toEqual([
      {
        prefix: '',
        attrs: ' r="A1"',
        inner: '<v>1</v>',
        whole: '<c r="A1"><v>1</v></c>',
      },
    ]);
  });

  it('skips a start tag broken by "<" and an element that is never closed, as the regex did', () => {
    expect(spans('<f a="<"/><f b="1"/>', 'f').map((s) => s.whole)).toEqual(['<f b="1"/>']);
    expect(spans('<x:f>never closed<f>ok</f>', 'f').map((s) => s.whole)).toEqual(['<f>ok</f>']);
  });

  it('ends an element at the first close tag (not nested ones), like a lazy regex', () => {
    expect(spans('<a><a>x</a></a>', 'a').map((s) => s.whole)).toEqual(['<a><a>x</a>']);
  });

  it('replaces and finds the first match', () => {
    expect(replaceXmlElements('<r><t>1</t><t/></r>', 't', (e) => (e.inner ? `<t>${Number(e.inner) + 1}</t>` : ''))).toBe('<r><t>2</t></r>');
    expect(replaceXmlElements('<r/>', 't', () => 'x')).toBe('<r/>');
    expect(firstXmlElement('<cols/><cols><col/></cols>', 'cols', (e) => e.inner !== undefined)?.inner).toBe('<col/>');
  });

  it('stays linear on crafted input', () => {
    quickly(() => [...xmlElements('<cols>'.repeat(50_000), 'cols')]);
    quickly(() => [...xmlElements('<x:cols>'.repeat(50_000), 'cols')]);
    quickly(() => [...xmlElements('<cols '.repeat(50_000), 'cols')]);
    quickly(() => [...xmlElements(`<sectPr${' '.repeat(200_000)}`, 'sectPr')]);
    quickly(() => [...xmlElements('<c><f t="shared">'.repeat(30_000), 'c')]);
    quickly(() => [...xmlElements(`<${'a'.repeat(100_000)}<${'a'.repeat(100_000)}`, 'col')]);
  });
});
