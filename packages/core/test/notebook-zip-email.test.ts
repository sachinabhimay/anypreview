import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detect, parseAnsi, parseEmail, parseNotebook, readZip, readZipEntry } from '../src';
// @ts-expect-error -- plain JS module without types
import { buildArchive, buildEml, buildNotebook } from '../../../apps/demo/scripts/misc-samples.mjs';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const enc = new TextEncoder();

describe('notebooks', () => {
  const text = buildNotebook({ png }) as string;
  const nb = parseNotebook(text);

  it('is detected from content and extension', () => {
    expect(detect({ bytes: enc.encode(text) }).kind).toBe('notebook');
    expect(detect({ bytes: enc.encode(text), fileName: 'a.ipynb' }).kind).toBe('notebook');
    expect(detect({ bytes: enc.encode('{"cells": 1}') }).kind).toBe('json');
  });

  it('reads cells, execution counts and outputs', () => {
    expect(nb.language).toBe('python');
    expect(nb.cells.map((c) => c.type)).toEqual(['markdown', 'code', 'code', 'markdown', 'code', 'code', 'raw', 'code']);
    const [, load, table, , chart, error] = nb.cells;
    expect(load).toMatchObject({ type: 'code', executionCount: 1, outputs: [{ type: 'stream', name: 'stdout', text: '6 rows loaded\n' }] });
    expect(table?.type === 'code' && table.outputs[0]?.type === 'data' && Object.keys(table.outputs[0].data)).toEqual(['text/plain', 'text/html']);
    expect(chart?.type === 'code' && chart.outputs[1]?.type === 'data' && chart.outputs[1].data['image/png']).toBe(Buffer.from(png).toString('base64'));
    expect(error?.type === 'code' && error.outputs.map((o) => o.type)).toEqual(['stream', 'error']);
  });

  it('reads nbformat 3', () => {
    const v3 = parseNotebook(JSON.stringify({ nbformat: 3, metadata: {}, worksheets: [{ cells: [
      { cell_type: 'heading', level: 2, source: 'Title' },
      { cell_type: 'code', input: ['x = 1'], prompt_number: 7, outputs: [{ output_type: 'pyout', text: ['1'], png: 'AAAA' }] },
    ] }] }));
    expect(v3.cells[0]).toEqual({ type: 'markdown', source: '## Title' });
    expect(v3.cells[1]).toMatchObject({ type: 'code', source: 'x = 1', executionCount: 7, outputs: [{ type: 'data', data: { 'text/plain': '1', 'image/png': 'AAAA' } }] });
  });

  it('turns ANSI colour codes into spans', () => {
    expect(parseAnsi('\u001b[0;31mKeyError\u001b[0m: x \u001b[38;5;124mq\u001b[39m')).toEqual([
      { text: 'KeyError', color: 'red' },
      { text: ': x ' },
      { text: 'q' },
    ]);
  });
});

describe('zip archives', () => {
  const zip = buildArchive({ 'a.txt': 'hello', 'dir/b.csv': 'x,y\n1,2\n', 'big.txt': 'z'.repeat(100000) }) as Uint8Array;

  it('lists entries from the central directory', () => {
    const { entries } = readZip(zip);
    expect(entries.map((e) => [e.path, e.size])).toEqual([['a.txt', 5], ['dir/b.csv', 8], ['big.txt', 100000]]);
    expect(entries[0]!.modified).toBe('2026-11-20T09:30:00');
  });

  it('extracts single entries', () => {
    const { entries } = readZip(zip);
    expect(new TextDecoder().decode(readZipEntry(zip, entries[1]!))).toBe('x,y\n1,2\n');
    expect(readZipEntry(zip, entries[2]!).length).toBe(100000);
  });

  it('never inflates past the declared size, and refuses oversized entries', () => {
    const { entries } = readZip(zip);
    const lying = { ...entries[2]!, size: 10 };
    expect(readZipEntry(zip, lying).length).toBe(10);
    expect(() => readZipEntry(zip, entries[2]!, 1000)).toThrow(/too large/);
  });
});

describe('email (.eml)', () => {
  const eml = enc.encode(buildEml({ png, csv: 'a,b\n1,2\n' }) as string);
  const msg = parseEmail(eml);

  it('is detected from content', () => {
    expect(detect({ bytes: eml }).kind).toBe('email');
    expect(detect({ bytes: eml, fileName: 'x.eml' }).kind).toBe('email');
  });

  it('decodes headers, including encoded words', () => {
    expect(msg.subject).toBe('Q2 results ✓ ready for review');
    expect(msg.from).toBe('Renée Analyst <renee@example.com>');
    expect(msg.to).toBe('Sam Reviewer <sam@example.com>, team@example.com');
    expect(msg.date).toBe('2026-11-20T09:30:00.000Z');
  });

  it('keeps both bodies, decoding quoted-printable UTF-8', () => {
    expect(msg.text).toContain('revenue is up 12% — see the attached CSV.');
    expect(msg.html).toContain('<span style="color:#107c41">12%</span> — see');
    expect(msg.html).toContain('cid:chart@example.com');
  });

  it('separates inline images from attachments, with RFC 2231 file names', () => {
    expect(msg.attachments.map((a) => [a.name, a.mime, a.inline, a.contentId])).toEqual([
      ['chart.png', 'image/png', true, 'chart@example.com'],
      ['q2-sales–final.csv', 'text/csv', false, undefined],
      ['notes.txt', 'text/plain', false, undefined],
    ]);
    expect([...msg.attachments[0]!.data]).toEqual([...png]);
    expect(new TextDecoder().decode(msg.attachments[1]!.data)).toBe('a,b\n1,2\n');
  });

  const withHeader = (contentType: string) =>
    enc.encode(`From: a@example.com\r\nSubject: x\r\nMIME-Version: 1.0\r\nContent-Type: ${contentType}\r\n\r\nbody\r\n`);

  it('splits header parameters at semicolons outside quotes only', () => {
    const m = parseEmail(withHeader('text/plain; charset=utf-8; name="a;b \\"c\\".txt"'));
    expect(m.text).toBe('body\r\n');
    const att = parseEmail(withHeader('application/octet-stream; name="a;b \\"c\\".txt"'));
    expect(att.attachments.map((a) => a.name)).toEqual(['a;b "c".txt']);
  });

  // SEC1: the old parameter regex backtracked polynomially (CodeQL js/redos) on these.
  it.each([
    ['backslashes in an unclosed quote', `text/plain; name="${'\\'.repeat(50_000)}`],
    ['runs of quotes and backslashes', `text/plain; ${'"\\'.repeat(30_000)}`],
    ['many empty parameters', `text/plain${';'.repeat(100_000)}`],
  ])('parses a hostile Content-Type (%s) quickly', (_name, contentType) => {
    const bytes = withHeader(contentType);
    const start = performance.now();
    parseEmail(bytes);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

const msgDir = join(import.meta.dirname, '../../../corpus/files/poi/msg');
describe.skipIf(!existsSync(msgDir))('email (Outlook .msg)', () => {
  const load = (name: string) => new Uint8Array(readFileSync(join(msgDir, name)));

  it('is detected as email', () => {
    expect(detect({ bytes: load('quick.msg') }).kind).toBe('email');
  });

  it('reads subject, sender, date and plain body', () => {
    const m = parseEmail(load('quick.msg'));
    expect(m).toMatchObject({ subject: 'Test the content transformer', from: 'Kevin Roast', date: '2007-06-14T09:42:53.500Z' });
    expect(m.text).toContain('The quick brown fox jumps over the lazy dog');
  });

  it('prefers the internet headers for addresses', () => {
    const m = parseEmail(load('example_received_unicode.msg'));
    expect(m.from).toBe('"Mike Farman" <mike.farman@alfresco.com>');
    expect(m.cc).toContain('nick.burch@alfresco.com');
  });

  it('reads the HTML body and inline images', () => {
    const m = parseEmail(load('attachment_msg_inlineImg.msg'));
    expect(m.html).toMatch(/^<html/);
    expect(m.attachments.filter((a) => a.inline).map((a) => a.name)).toEqual(['image001.png', 'image002.png', 'image003.png', 'image006.jpg']);
  });

  it('uses the code page for 8-bit strings', () => {
    expect(parseEmail(load('cyrillic_message.msg')).subject).toBe('Автоматический ответ подсистемы обмена данными ФГУП "Почта России".');
  });

  it('lists file attachments without mixing in embedded messages', () => {
    const m = parseEmail(load('attachment_msg_pdf.msg'));
    expect(m.html).toBeUndefined();
    expect(m.attachments.map((a) => [a.name, a.data.length])).toEqual([['smbprn.00009008.KdcPjl.pdf', 13539]]);
  });
});
