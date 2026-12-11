// SEC3: the CSP goes in after <head> (or <html>) with a linear scan.
import { describe, expect, it } from 'vitest';
import { insertAfterStartTag } from '../src/renderers/frame-highlights';
import { expectWithinSync } from '../../core/test/timing';

describe('insertAfterStartTag', () => {
  it('inserts after the first start tag, any case, with or without attributes', () => {
    expect(insertAfterStartTag('<html><HEAD lang="en"><title>x</title></HEAD>', 'head', (m) => `${m}[csp]`)).toBe('<html><HEAD lang="en">[csp]<title>x</title></HEAD>');
    expect(insertAfterStartTag('<html><head><head>', 'head', (m) => `${m}!`)).toBe('<html><head>!<head>');
    expect(insertAfterStartTag('<html dir="rtl"><body/>', 'html', (m) => `${m}<head/>`)).toBe('<html dir="rtl"><head/><body/>');
  });

  it('returns undefined without the tag, or without its end, so the caller wraps the document', () => {
    expect(insertAfterStartTag('<header>x</header>', 'head', () => '!')).toBeUndefined();
    expect(insertAfterStartTag('<head', 'head', () => '!')).toBeUndefined();
    expect(insertAfterStartTag('<head attr="x"', 'head', () => '!')).toBeUndefined();
  });

  it('stays linear on many start tags with no end', () => {
    expectWithinSync(500, () => {
      expect(insertAfterStartTag('<head '.repeat(100_000), 'head', () => '!')).toBeUndefined();
      expect(insertAfterStartTag('<html\t'.repeat(100_000), 'html', () => '!')).toBeUndefined();
    });
  });
});
