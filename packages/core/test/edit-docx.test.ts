import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { parseDocx, type Block, type DocxDocument, type Paragraph } from '../src';
import { createEditSession, openDocxForEditing, paragraphPart, readParagraphXml, setRunFormat, writeParagraphParts, type DocxPart, type DocxRunItem } from '../src/edit';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

const text = (v: string): DocxRunItem => ({ t: 'text', v });

/** Every paragraph, tables included, in document order. */
function paragraphs(doc: DocxDocument): Paragraph[] {
  const out: Paragraph[] = [];
  const walk = (blocks: Block[]) => {
    for (const b of blocks) {
      if (b.type === 'paragraph') out.push(b);
      else if (b.type === 'table') for (const row of b.rows) for (const cell of row.cells) walk(cell.blocks);
    }
  };
  for (const s of doc.sections) walk(s.blocks);
  return out;
}
const plain = (p: Paragraph) => p.inlines.map((i) => (i.type === 'text' ? i.text : i.type === 'tab' ? '\t' : i.type === 'break' ? '\n' : '')).join('');

const makeLookup = (xml: string) => () => readParagraphXml(xml);

describe('setRunFormat', () => {
  it('switches bold, italic and underline in schema order, leaving the rest', () => {
    expect(setRunFormat('<w:rPr><w:rFonts w:ascii="Arial"/><w:color w:val="FF0000"/></w:rPr>', 'w:', { bold: true, underline: true })).toBe(
      '<w:rPr><w:rFonts w:ascii="Arial"/><w:b/><w:color w:val="FF0000"/><w:u w:val="single"/></w:rPr>',
    );
    expect(setRunFormat('<w:rPr><w:b/><w:i/></w:rPr>', 'w:', { bold: false })).toBe('<w:rPr><w:b w:val="0"/><w:i/></w:rPr>');
    expect(setRunFormat('', 'w:', { italic: true })).toBe('<w:rPr><w:i/></w:rPr>');
    expect(setRunFormat('<w:rPr><w:sz w:val="24"/></w:rPr>', 'w:', {})).toBe('<w:rPr><w:sz w:val="24"/></w:rPr>');
  });
});

describe('Word editing', () => {
  it('marks paragraphs of plain runs as editable, and not those with links or fields', async () => {
    const bytes: Uint8Array = await buildSampleDocx();
    const doc = parseDocx(bytes, { sources: true });
    const all = paragraphs(doc);
    const editable = all.filter((p) => p.source);
    expect(editable.length).toBeGreaterThan(5);
    expect(all.some((p) => !p.source && p.inlines.some((i) => i.type === 'link'))).toBe(true);
    for (const p of editable) expect(p.inlines.every((i) => (i.type === 'text' || i.type === 'tab' || i.type === 'break' ? i.run !== undefined : true))).toBe(true);
    // Without the option nothing is recorded.
    expect(paragraphs(parseDocx(bytes)).some((p) => p.source)).toBe(false);
  });

  it('saves an edited paragraph; every other paragraph and part is unchanged', async () => {
    const bytes: Uint8Array = await buildSampleDocx();
    const doc = parseDocx(bytes, { sources: true });
    const target = paragraphs(doc).find((p) => p.source && plain(p).length > 10)!;
    const part = paragraphPart(target);
    part.runs[0]!.items.unshift(text('Edited: '));
    const { model, driver } = openDocxForEditing(bytes);
    const session = createEditSession(driver, bytes, model);
    expect(await session.save()).toBe(bytes);
    session.dispatch({ type: 'docx.setParagraph', at: target.source!.start, parts: [part] });
    const saved = await session.save();

    const after = paragraphs(parseDocx(saved));
    const before = paragraphs(parseDocx(bytes));
    expect(after.length).toBe(before.length);
    const changed = after.filter((p, i) => plain(p) !== plain(before[i]!));
    expect(changed.map(plain)).toEqual([`Edited: ${plain(target)}`]);
    // Outside the edited paragraph, document.xml is the same text; other parts are the same bytes.
    const a = unzipSync(bytes);
    const b = unzipSync(saved);
    for (const name of Object.keys(a)) if (name !== 'word/document.xml') expect(Buffer.from(b[name]!).equals(Buffer.from(a[name]!)), name).toBe(true);
    const xa = strFromU8(a['word/document.xml']!);
    const xb = strFromU8(b['word/document.xml']!);
    expect(xb.slice(0, target.source!.start)).toBe(xa.slice(0, target.source!.start));
    expect(xb.slice(xb.length - (xa.length - target.source!.end))).toBe(xa.slice(target.source!.end));

    session.undo();
    expect(await session.save()).toBe(bytes);
  });
});


describe('splitting, joining and formatting paragraphs', () => {
  async function setup() {
    const bytes: Uint8Array = await buildSampleDocx();
    const doc = parseDocx(bytes, { sources: true });
    const all = paragraphs(doc);
    // Two neighbouring editable paragraphs with text.
    const i = all.findIndex((p, j) => p.source && plain(p).length > 5 && all[j + 1]?.source && plain(all[j + 1]!).length > 5);
    const { model, driver } = openDocxForEditing(bytes);
    return { bytes, a: all[i]!, b: all[i + 1]!, session: createEditSession(driver, bytes, model), count: all.length };
  }
  const reread = (saved: Uint8Array) => paragraphs(parseDocx(saved));

  it('splits a paragraph in two, each keeping the paragraph style', async () => {
    const { a, session, count } = await setup();
    const whole = plain(a);
    const part = paragraphPart(a);
    const firstText = part.runs[0]!.items[0] as { t: 'text'; v: string };
    const cut = Math.min(3, firstText.v.length);
    const left: DocxPart = { runs: [{ ...part.runs[0]!, items: [text(firstText.v.slice(0, cut))] }] };
    const right: DocxPart = { runs: [{ ...part.runs[0]!, items: [text(firstText.v.slice(cut)), ...part.runs[0]!.items.slice(1)] }, ...part.runs.slice(1)] };
    session.dispatch({ type: 'docx.setParagraph', at: a.source!.start, parts: [left, right] });
    const after = reread(await session.save());
    expect(after.length).toBe(count + 1);
    const idx = after.findIndex((p) => plain(p) === firstText.v.slice(0, cut));
    expect(plain(after[idx + 1]!)).toBe(whole.slice(cut));
    expect(after[idx + 1]!.styleId).toBe(a.styleId);
  });

  it('joins the next paragraph into this one', async () => {
    const { a, b, session, count } = await setup();
    const merged: DocxPart = { runs: [...paragraphPart(a).runs, ...paragraphPart(b).runs] };
    session.dispatch([
      { type: 'docx.setParagraph', at: a.source!.start, parts: [merged] },
      { type: 'docx.setParagraph', at: b.source!.start, parts: [] },
    ]);
    const after = reread(await session.save());
    expect(after.length).toBe(count - 1);
    expect(after.map(plain)).toContain(plain(a) + plain(b));
    session.undo();
    expect(reread(await session.save()).length).toBe(count);
  });

  it('makes part of a run bold', async () => {
    const { a, session } = await setup();
    const part = paragraphPart(a);
    const run = part.runs[0]!;
    const t = (run.items[0] as { t: 'text'; v: string }).v;
    part.runs.splice(0, 1, { ...run, items: [text(t.slice(0, 2))], bold: true }, { ...run, items: [text(t.slice(2)), ...run.items.slice(1)] });
    session.dispatch({ type: 'docx.setParagraph', at: a.source!.start, parts: [part] });
    const after = reread(await session.save());
    const p = after.find((x) => plain(x) === plain(a))!;
    const first = p.inlines.find((i) => i.type === 'text')!;
    expect(first.type === 'text' && first.text).toBe(t.slice(0, 2));
    expect(first.type === 'text' && first.style.bold).toBe(true);
  });

  it('keeps a section break on the last part only, and Word paragraph ids unique', () => {
    const xml = '<w:p xmlns:w="w" xmlns:w14="w14" w14:paraId="1A2B3C4D" w14:textId="77777777"><w:pPr><w:jc w:val="center"/><w:sectPr><w:pgSz w:w="12240"/></w:sectPr></w:pPr><w:r><w:t>One two</w:t></w:r></w:p>';
    const run = { at: 0, k: 0 };
    const out = writeParagraphParts(0, [{ runs: [{ ...run, items: [text('One')] }] }, { runs: [{ ...run, items: [text(' two')] }] }], makeLookup(xml));
    const ps = out.split('</w:p>').filter(Boolean);
    expect(ps).toHaveLength(2);
    expect(ps[0]).toContain('w14:paraId="1A2B3C4D"');
    expect(ps[0]).not.toContain('sectPr');
    expect(ps[1]).not.toContain('paraId');
    expect(ps[1]).toContain('<w:sectPr><w:pgSz w:w="12240"/></w:sectPr>');
    expect(ps[1]).toContain('<w:jc w:val="center"/>');
  });

  it('keeps bookmarks where they were among the runs', () => {
    const xml = '<w:p xmlns:w="w"><w:bookmarkStart w:id="0" w:name="a"/><w:r><w:t>One</w:t></w:r><w:bookmarkStart w:id="1" w:name="b"/><w:r><w:t>two</w:t></w:r><w:bookmarkEnd w:id="1"/><w:bookmarkEnd w:id="0"/></w:p>';
    // Split after "One": bookmark b (around "two") goes with the second part.
    const out = writeParagraphParts(0, [{ runs: [{ at: 0, k: 0, items: [text('One')] }] }, { runs: [{ at: 0, k: 1, items: [text('two')] }] }], makeLookup(xml));
    const ps = out.split('</w:p>').filter(Boolean);
    expect(ps[0]).toBe('<w:p xmlns:w="w"><w:bookmarkStart w:id="0" w:name="a"/><w:r><w:t xml:space="preserve">One</w:t></w:r>');
    expect(ps[1]).toBe('<w:p xmlns:w="w"><w:bookmarkStart w:id="1" w:name="b"/><w:r><w:t xml:space="preserve">two</w:t></w:r><w:bookmarkEnd w:id="1"/><w:bookmarkEnd w:id="0"/>');
  });

  it('a paragraph joined away brings its bookmarks with its text', () => {
    const a = '<w:p xmlns:w="w"><w:r><w:t>One</w:t></w:r></w:p>';
    const b = '<w:p xmlns:w="w"><w:bookmarkStart w:id="2" w:name="b"/><w:r><w:t>two</w:t></w:r><w:bookmarkEnd w:id="2"/></w:p>';
    const lookup = (at: number) => readParagraphXml(at === 0 ? a : b);
    const out = writeParagraphParts(0, [{ runs: [{ at: 0, k: 0, items: [text('One')] }, { at: 100, k: 0, items: [text('two')] }] }], lookup, (at) => at === 100);
    expect(out).toBe('<w:p xmlns:w="w"><w:r><w:t xml:space="preserve">One</w:t></w:r><w:bookmarkStart w:id="2" w:name="b"/><w:r><w:t xml:space="preserve">two</w:t></w:r><w:bookmarkEnd w:id="2"/></w:p>');
  });
});

const root = join(import.meta.dirname, '../../..');
const manifestPath = join(root, 'corpus/manifest.json');
const corpus = existsSync(manifestPath)
  ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as { files: Array<{ file: string; format: string; tier: string; password?: string }> }).files.filter(
      (f) => f.format === 'docx' && f.tier !== 'robustness' && !f.password && existsSync(join(root, 'corpus/files', f.file)),
    )
  : [];

describe.skipIf(!corpus.length)('Word editing on the corpus', () => {
  it.each(corpus.map((f) => [f.file] as const))('%s: edited paragraphs read back, the rest is unchanged', async (file) => {
    const bytes = new Uint8Array(readFileSync(join(root, 'corpus/files', file)));
    let doc: DocxDocument;
    try {
      doc = parseDocx(bytes, { sources: true });
    } catch {
      return; // not a document we can read; nothing to edit
    }
    const targets = paragraphs(doc).filter((p) => p.source && plain(p).trim()).slice(0, 3);
    if (!targets.length) return;
    const { model, driver } = openDocxForEditing(bytes);
    const session = createEditSession(driver, bytes, model);
    for (const p of targets) {
      const part = paragraphPart(p);
      part.runs[part.runs.length - 1]!.items.push(text(' ✓'));
      session.dispatch({ type: 'docx.setParagraph', at: p.source!.start, parts: [part] });
    }
    const saved = await session.save();
    const before = paragraphs(parseDocx(bytes)).map(plain);
    const after = paragraphs(parseDocx(saved)).map(plain);
    expect(after.length).toBe(before.length);
    const diff = after.filter((t, i) => t !== before[i]);
    expect(diff).toEqual(targets.map((p) => `${plain(p)} ✓`));
  });
});
