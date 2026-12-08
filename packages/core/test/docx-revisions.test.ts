import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { docxText, extractText, parseDocx, revisionAuthors, revisionView, type Block, type DocxDocument, type Paragraph } from '../src';
import { createEditSession, openDocxForEditing, resolveRevisions } from '../src/edit';
// @ts-expect-error -- plain JS module without types
import { buildTrackedChangesDocx } from '../../../apps/demo/scripts/docx-sample.mjs';

const bytes: Uint8Array = buildTrackedChangesDocx({ deletedParagraphs: 2 });
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const docXml = (b: Uint8Array) => strFromU8(unzipSync(b)['word/document.xml']!);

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
const lines = (doc: DocxDocument) => docxText(doc).split('\n');

describe('reading tracked changes', () => {
  const doc = parseDocx(bytes, { revisions: true, sources: true });
  const revs = doc.revisions!;

  it('records each change with its kind, author, date and position', () => {
    const kinds = revs.map((r) => `${r.kind}/${r.target}`);
    expect(kinds).toContain('ins/text');
    expect(kinds).toContain('del/text');
    expect(kinds).toContain('format/text');
    expect(kinds).toContain('format/paragraph');
    expect(kinds).toContain('del/mark');
    expect(kinds).toContain('ins/mark');
    expect(kinds).toContain('moveFrom/text');
    expect(kinds).toContain('moveTo/text');
    expect(kinds).toContain('ins/row');
    expect(kinds).toContain('del/row');
    expect(revisionAuthors(doc)).toEqual(['Alice Editor', 'Bob Reviewer']);
    expect(revs.find((r) => r.kind === 'ins')!.date).toBe('2026-12-01T10:00:00Z');
    // Moves are paired by name; every change in the body has a position.
    expect(revs.filter((r) => r.move === 'move1')).toHaveLength(2);
    const xml = docXml(bytes);
    for (const r of revs) expect(xml.slice(r.at!, r.at! + 12)).toMatch(/^<w:(ins|del|moveFrom|moveTo|rPrChange|pPrChange)\b/);
  });

  it('keeps deleted text, marked, and leaves paragraphs with changes out of text editing', () => {
    const term = paragraphs(doc).find((p) => p.inlines.some((i) => i.type === 'text' && i.text === 'twelve'))!;
    const twelve = term.inlines.find((i) => i.type === 'text' && i.text === 'twelve')!;
    expect(twelve.type === 'text' && revs[twelve.rev!]!.kind).toBe('del');
    expect(term.source).toBeUndefined();
    // The paragraph after an inserted mark may be joined to it, so it is not editable either.
    expect(paragraphs(doc).find((p) => p.inlines.some((i) => i.type === 'text' && i.text === 'joined on reject.'))!.source).toBeUndefined();
    expect(paragraphs(doc).find((p) => p.inlines.some((i) => i.type === 'text' && i.text === 'End of draft.'))!.source).toBeDefined();
  });

  it('without `revisions` reads the final text, as No Markup shows it', () => {
    expect(docxText(parseDocx(bytes))).toBe(docxText(revisionView(doc, 'final')));
  });
});

describe('revisionView', () => {
  const doc = parseDocx(bytes, { revisions: true });

  it('No Markup: every change accepted, paragraphs joined where a mark was deleted', () => {
    const text = lines(revisionView(doc, 'final'));
    expect(text).toContain('The term is eighteen months.');
    expect(text).toContain('Payment is due within 30 days after delivery.');
    expect(text).toContain('Notices go to the address above.');
    expect(text.some((l) => l.includes('Removed paragraph'))).toBe(false);
    expect(text).toContain('Split here, ');
    expect(text).toContain('Stays here.');
    expect(text).toContain('Destination: Moved sentence.');
    expect(text).toContain('New row');
    expect(text).not.toContain('Old row');
  });

  it('Original: every change rejected', () => {
    const view = revisionView(doc, 'original');
    const text = lines(view);
    expect(text).toContain('The term is twelve months.');
    expect(text).toContain('Payment is due after delivery.');
    expect(text.filter((l) => l.startsWith('Removed paragraph'))).toHaveLength(2);
    expect(text).toContain('Split here, joined on reject.');
    expect(text).toContain('Moved sentence. Stays here.');
    expect(text).toContain('Destination: ');
    expect(text).toContain('Old row');
    expect(text).not.toContain('New row');
    // The formatting before the change.
    const important = paragraphs(view).flatMap((p) => p.inlines).find((i) => i.type === 'text' && i.text === 'Important:')!;
    expect(important.type === 'text' && important.style.bold).toBeFalsy();
    const centred = paragraphs(view).find((p) => p.inlines.some((i) => i.type === 'text' && i.text.startsWith('Centred')))!;
    expect(centred.style.align).not.toBe('center');
  });

  it('All Markup: both, each piece naming its change, changed paragraphs flagged; Simple Markup: final text, flagged', () => {
    const all = revisionView(doc, 'all');
    const term = paragraphs(all).find((p) => p.inlines.some((i) => i.type === 'text' && i.text === 'twelve'))!;
    expect(term.changed).toBe(true);
    expect(term.inlines.filter((i) => i.type === 'text' && i.rev !== undefined).map((i) => i.type === 'text' && i.text)).toEqual(['twelve', 'eighteen']);
    expect(lines(all)).toContain('The term is twelveeighteen months.');
    expect(paragraphs(all).find((p) => p.inlines.some((i) => i.type === 'text' && i.text === 'End of draft.'))!.changed).toBeUndefined();

    const simple = revisionView(doc, 'simple');
    expect(docxText(simple)).toBe(docxText(revisionView(doc, 'final')));
    const flagged = paragraphs(simple).find((p) => p.inlines.some((i) => i.type === 'text' && i.text.includes('eighteen')))!;
    expect(flagged.changed).toBe(true);
    expect(flagged.inlines.every((i) => !('rev' in i) || i.rev === undefined)).toBe(true);
  });

  it('decided changes show as decided in every mode', () => {
    const ins = doc.revisions!.find((r) => r.kind === 'ins' && r.target === 'text' && r.author === 'Alice Editor')!;
    const view = revisionView(doc, 'all', (r) => (r === ins ? 'reject' : undefined));
    expect(lines(view)).toContain('The term is twelve months.');
  });

  it('extractText reads the mode asked for', () => {
    expect(extractText(bytes, { type: 'docx' }).text).toBe(docxText(revisionView(doc, 'final')));
    expect(extractText(bytes, { type: 'docx', markup: 'original' }).text).toContain('The term is twelve months.');
    expect(extractText(bytes, { type: 'docx', markup: 'all' }).text).toContain('twelveeighteen');
  });
});

describe('accepting and rejecting in the XML', () => {
  const wrap = (body: string) => `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`;
  const at = (xml: string, tag: string) => xml.indexOf(tag);

  it('unwraps or removes inserted and deleted text', () => {
    const xml = wrap('<w:p><w:r><w:t>a</w:t></w:r><w:ins w:id="1"><w:r><w:t>b</w:t></w:r></w:ins><w:del w:id="2"><w:r><w:delText xml:space="preserve">c</w:delText></w:r></w:del></w:p>');
    const ins = at(xml, '<w:ins');
    const del = at(xml, '<w:del ');
    expect(resolveRevisions(xml, new Map([[ins, 'accept'], [del, 'accept']]))).toBe(wrap('<w:p><w:r><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r></w:p>'));
    expect(resolveRevisions(xml, new Map([[ins, 'reject'], [del, 'reject']]))).toBe(wrap('<w:p><w:r><w:t>a</w:t></w:r><w:r><w:t xml:space="preserve">c</w:t></w:r></w:p>'));
    // Undecided changes are kept byte for byte.
    expect(resolveRevisions(xml, new Map([[ins, 'accept']]))).toBe(wrap('<w:p><w:r><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r><w:del w:id="2"><w:r><w:delText xml:space="preserve">c</w:delText></w:r></w:del></w:p>'));
  });

  it('formatting changes: accept drops the record, reject restores the old properties', () => {
    const xml = wrap('<w:p><w:pPr><w:jc w:val="center"/><w:pPrChange w:id="3"><w:pPr><w:ind w:left="720"/></w:pPr></w:pPrChange></w:pPr><w:r><w:rPr><w:b/><w:rPrChange w:id="4"><w:rPr><w:i/></w:rPr></w:rPrChange></w:rPr><w:t>x</w:t></w:r></w:p>');
    const pc = at(xml, '<w:pPrChange');
    const rc = at(xml, '<w:rPrChange');
    expect(resolveRevisions(xml, new Map([[pc, 'accept'], [rc, 'accept']]))).toBe(wrap('<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>x</w:t></w:r></w:p>'));
    expect(resolveRevisions(xml, new Map([[pc, 'reject'], [rc, 'reject']]))).toBe(wrap('<w:p><w:pPr><w:ind w:left="720"/></w:pPr><w:r><w:rPr><w:i/></w:rPr><w:t>x</w:t></w:r></w:p>'));
  });

  it('joins paragraphs when a mark goes: first paragraph properties, last mark', () => {
    const xml = wrap('<w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:del w:id="5"/></w:rPr></w:pPr><w:r><w:t>one </w:t></w:r></w:p><w:p><w:pPr><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>two</w:t></w:r></w:p>');
    const mark = at(xml, '<w:del');
    expect(resolveRevisions(xml, new Map([[mark, 'accept']]))).toBe(wrap('<w:p><w:pPr><w:jc w:val="center"/><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>one </w:t></w:r><w:r><w:t>two</w:t></w:r></w:p>'));
    expect(resolveRevisions(xml, new Map([[mark, 'reject']]))).toBe(wrap('<w:p><w:pPr><w:jc w:val="center"/><w:rPr></w:rPr></w:pPr><w:r><w:t>one </w:t></w:r></w:p><w:p><w:pPr><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>two</w:t></w:r></w:p>'));
  });

  it('removes table rows, and a table left with none', () => {
    const row = (rev: string, text: string) => `<w:tr><w:trPr>${rev}</w:trPr><w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc></w:tr>`;
    const xml = wrap(`<w:tbl>${row('<w:ins w:id="6"/>', 'new')}${row('', 'kept')}</w:tbl><w:tbl>${row('<w:del w:id="7"/>', 'old')}</w:tbl>`);
    const ins = at(xml, '<w:ins');
    const del = at(xml, '<w:del');
    expect(resolveRevisions(xml, new Map([[ins, 'reject'], [del, 'accept']]))).toBe(wrap(`<w:tbl>${row('', 'kept')}</w:tbl>`));
    expect(resolveRevisions(xml, new Map([[ins, 'accept'], [del, 'reject']]))).toBe(wrap(`<w:tbl>${row('', 'new')}${row('', 'kept')}</w:tbl><w:tbl>${row('', 'old')}</w:tbl>`));
  });
});

describe('accept and reject as saved edits', () => {
  const open = () => {
    const doc = parseDocx(bytes, { revisions: true, sources: true });
    const { model, driver } = openDocxForEditing(bytes);
    return { doc, session: createEditSession(driver, bytes, model) };
  };
  const all = (doc: DocxDocument, decision: 'accept' | 'reject') => doc.revisions!.map((r) => ({ type: 'docx.resolveRevision' as const, at: r.at!, decision }));

  for (const [decision, mode] of [['accept', 'final'], ['reject', 'original']] as const) {
    it(`${decision} all: the saved file has no changes left and reads as ${mode} did`, async () => {
      const { doc, session } = open();
      session.dispatch(all(doc, decision));
      const saved = await session.save();
      const again = parseDocx(saved, { revisions: true });
      expect(again.revisions).toEqual([]);
      expect(docxText(again)).toBe(docxText(revisionView(doc, mode)));
      expect(docXml(saved)).not.toMatch(/<w:(ins|del|moveFrom|moveTo|rPrChange|pPrChange)\b/);
      // Other parts are untouched.
      expect(unzipSync(saved)['word/styles.xml']).toEqual(unzipSync(bytes)['word/styles.xml']);
    });
  }

  it('one change, then undo back to the original bytes', async () => {
    const { doc, session } = open();
    const twelve = doc.revisions!.find((r) => r.kind === 'del' && r.target === 'text' && r.author === 'Alice Editor')!;
    session.dispatch({ type: 'docx.resolveRevision', at: twelve.at!, decision: 'reject' });
    const saved = await session.save();
    const again = parseDocx(saved, { revisions: true });
    expect(again.revisions).toHaveLength(doc.revisions!.length - 1);
    expect(lines(revisionView(again, 'all'))).toContain('The term is twelveeighteen months.');
    expect(lines(revisionView(again, 'original'))).toContain('The term is twelve months.');
    expect(session.undo()).toBe(true);
    expect(await session.save()).toBe(bytes);
  });

  it('a text edit and a decided change in one save', async () => {
    const { doc, session } = open();
    const end = paragraphs(doc).find((p) => p.source && p.inlines.some((i) => i.type === 'text' && i.text === 'End of draft.'))!;
    session.dispatch([
      { type: 'docx.setParagraph', at: end.source!.start, parts: [{ runs: [{ at: end.source!.start, k: 0, items: [{ t: 'text', v: 'The end.' }] }] }] },
      ...all(doc, 'accept'),
    ]);
    const text = lines(parseDocx(await session.save()));
    expect(text).toContain('The end.');
    expect(text).toContain('The term is eighteen months.');
  });
});
