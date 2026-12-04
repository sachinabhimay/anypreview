import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { parseDocx, type Block, type DocxDocument, type Paragraph } from '../src';
import { createEditSession, openDocxForEditing, paragraphRuns, patchParagraphXml, type DocxRunItem } from '../src/edit';
// @ts-expect-error -- plain JS module without types
import { buildSampleDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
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

describe('patchParagraphXml', () => {
  it('keeps each run and its formatting, and only rewrites the text', () => {
    const xml = `<w:p ${W} w:rsidR="00A1"><w:pPr><w:jc w:val="center"/></w:pPr><w:bookmarkStart w:id="0" w:name="intro"/><w:r w:rsidR="1"><w:rPr><w:b/></w:rPr><w:t>Hello</w:t></w:r><w:r><w:t xml:space="preserve"> world</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>`;
    const out = patchParagraphXml(xml, [[text('Hi')], [text(' there & <you>'), { t: 'tab' }, text('!')]]);
    expect(out).toBe(
      `<w:p ${W} w:rsidR="00A1"><w:pPr><w:jc w:val="center"/></w:pPr><w:bookmarkStart w:id="0" w:name="intro"/><w:r w:rsidR="1"><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Hi</w:t></w:r><w:r><w:t xml:space="preserve"> there &amp; &lt;you&gt;</w:t><w:tab/><w:t xml:space="preserve">!</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>`,
    );
  });

  it('drops runs left empty, and adds text to an empty paragraph', () => {
    const xml = `<w:p ${W}><w:r><w:rPr><w:i/></w:rPr><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r></w:p>`;
    expect(patchParagraphXml(xml, [[], [text('b')]])).toBe(`<w:p ${W}><w:r><w:t xml:space="preserve">b</w:t></w:r></w:p>`);
    expect(patchParagraphXml(`<w:p ${W}/>`, [[text('New'), { t: 'br' }, text('line')]])).toBe(`<w:p ${W}><w:r><w:t xml:space="preserve">New</w:t><w:br/><w:t xml:space="preserve">line</w:t></w:r></w:p>`);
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
    const runs = paragraphRuns(target);
    runs[0] = [text('Edited: '), ...runs[0]!];
    const { model, driver } = openDocxForEditing(bytes);
    const session = createEditSession(driver, bytes, model);
    expect(await session.save()).toBe(bytes);
    session.dispatch({ type: 'docx.setParagraph', at: target.source!.start, runs });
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
      const runs = paragraphRuns(p);
      runs[runs.length - 1] = [...runs[runs.length - 1]!, text(' ✓')];
      session.dispatch({ type: 'docx.setParagraph', at: p.source!.start, runs });
    }
    const saved = await session.save();
    const before = paragraphs(parseDocx(bytes)).map(plain);
    const after = paragraphs(parseDocx(saved)).map(plain);
    expect(after.length).toBe(before.length);
    const diff = after.filter((t, i) => t !== before[i]);
    expect(diff).toEqual(targets.map((p) => `${plain(p)} ✓`));
  });
});
