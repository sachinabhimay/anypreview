import { describe, expect, it } from 'vitest';
import { createEditSession, EncodingError, openCsv, type CsvOp } from '../src/edit';

const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** Files in different styles; an unchanged model must write each back byte for byte. */
const STYLES: Record<string, Uint8Array> = {
  lf: utf8('name,qty\napple,3\npear,10\n'),
  crlf: utf8('name,qty\r\napple,3\r\npear,10\r\n'),
  mixed: utf8('a,b\r\n1,2\n3,4\r5,6'),
  noTrailingNewline: utf8('a,b\n1,2'),
  quoted: utf8('"name","note"\n"apple","red, round"\n"pear","say ""hi"""\n'),
  multiline: utf8('id,text\n1,"line one\nline two"\n2,plain\n'),
  semicolon: utf8('a;b;c\n1;2;3\n'),
  tsv: utf8('a\tb\n1\t2\n'),
  ragged: utf8('a,b,c\n1\n2,3\n'),
  blankLines: utf8('a,b\n\n1,2\n\n'),
  bom: Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('a,b\n1,2\n')]),
  utf16le: Uint8Array.from([0xff, 0xfe, ...Array.from('a,b\n1,ü\n').flatMap((c) => [c.charCodeAt(0), 0])]),
  cp1252: Uint8Array.from([...utf8('name,city\nJos'), 0xe9, ...utf8(',Z'), 0xfc, ...utf8('rich\n')]),
};

function open(bytes: Uint8Array, opts: Parameters<typeof openCsv>[1] = {}) {
  const { model, driver } = openCsv(bytes, opts);
  return { model, driver, session: createEditSession(driver, bytes, model) };
}
const set = (r: number, c: number, value: string): CsvOp => ({ type: 'csv.setCells', cells: [[r, c, value]] });

describe('CSV editing', () => {
  it.each(Object.entries(STYLES))('%s: an unchanged model is written back byte for byte', async (_name, bytes) => {
    const { model, driver } = open(bytes, _name === 'cp1252' ? { encoding: 'windows-1252' } : {});
    expect(await driver.serialize(bytes, model, [])).toEqual(bytes);
  });

  it('an edit changes only its own line', async () => {
    const bytes = STYLES.crlf!;
    const { session } = open(bytes);
    session.dispatch(set(2, 1, '12'));
    expect(text(await session.save())).toBe('name,qty\r\napple,3\r\npear,12\r\n');
  });

  it('quotes new values when they need it, and keeps a quote-everything style', async () => {
    const plain = open(STYLES.lf!).session;
    plain.dispatch({ type: 'csv.setCells', cells: [[1, 0, 'red, ripe'], [2, 0, 'say "hi"'], [2, 1, ' padded']] });
    expect(text(await plain.save())).toBe('name,qty\n"red, ripe",3\n"say ""hi"""," padded"\n');

    const quoted = open(STYLES.quoted!).session;
    quoted.dispatch(set(1, 0, 'plum'));
    expect(text(await quoted.save())).toBe('"name","note"\n"plum","red, round"\n"pear","say ""hi"""\n');
  });

  it('writes edits in a TSV with tabs, and in a semicolon file with semicolons', async () => {
    const tsv = open(STYLES.tsv!).session;
    tsv.dispatch(set(1, 1, 'x;y'));
    expect(text(await tsv.save())).toBe('a\tb\n1\tx;y\n');
    const semi = open(STYLES.semicolon!).session;
    semi.dispatch(set(1, 1, 'x;y'));
    expect(text(await semi.save())).toBe('a;b;c\n1;"x;y";3\n');
  });

  it('inserts and deletes rows; undo returns the original file exactly', async () => {
    const bytes = STYLES.mixed!;
    const { session } = open(bytes);
    session.dispatch({ type: 'csv.insertRows', at: 2, rows: [['new', 'row']] });
    session.dispatch({ type: 'csv.deleteRows', at: 0, count: 1 });
    // The first line break (CRLF) went with the header; the others are kept.
    expect(text(await session.save())).toBe('1,2\r\nnew,row\r\n3,4\r5,6');
    session.undo();
    session.undo();
    expect(session.exportChanges()).toEqual([]);
    expect(await session.save()).toBe(bytes);
  });

  it('undoing a deleted row restores it from the original text', async () => {
    const bytes = STYLES.quoted!;
    const { session, driver } = open(bytes);
    session.dispatch({ type: 'csv.deleteRows', at: 1, count: 1 });
    session.dispatch(set(1, 1, 'changed'));
    session.undo();
    session.undo();
    session.dispatch(set(0, 0, 'name'));
    // Same value as before: nothing to write differently, so the bytes match.
    expect(await driver.serialize(bytes, session.getState().model, session.exportChanges())).toEqual(bytes);
  });

  it('inserts and deletes columns, padding short rows only where needed', async () => {
    const { session } = open(STYLES.ragged!);
    session.dispatch({ type: 'csv.insertColumns', at: 1, count: 1 });
    expect(text(await session.save())).toBe('a,,b,c\n1,\n2,,3\n');
    session.dispatch({ type: 'csv.deleteColumns', at: 0, count: 2 });
    expect(text(await session.save())).toBe('b,c\n\n3\n');
    session.undo();
    session.undo();
    expect(await session.save()).toBe(STYLES.ragged);
  });

  it('deleting a column of a ragged file and undoing it gives every row its own length back', async () => {
    const bytes = utf8('a,b,c\n1\n2,3\n');
    const { session } = open(bytes);
    session.dispatch({ type: 'csv.deleteColumns', at: 1, count: 2 });
    expect(text(await session.save())).toBe('a\n1\n2\n');
    session.undo();
    expect(text(await session.save())).toBe('a,b,c\n1\n2,3\n');
  });

  it('a cell past the end of a short row pads it, and undo shortens it again', async () => {
    const bytes = STYLES.ragged!;
    const { session, driver } = open(bytes);
    session.dispatch(set(1, 2, 'x'));
    expect(text(await session.save())).toBe('a,b,c\n1,,x\n2,3\n');
    session.undo();
    expect(session.getState().model.rows[1]).toEqual(['1']);
    expect(await driver.serialize(bytes, session.getState().model, [])).toEqual(bytes);
  });

  it('keeps the byte-order mark and the encoding', async () => {
    const bom = open(STYLES.bom!).session;
    bom.dispatch(set(1, 0, 'é'));
    expect(Array.from((await bom.save()).subarray(0, 3))).toEqual([0xef, 0xbb, 0xbf]);

    const utf16 = open(STYLES.utf16le!).session;
    utf16.dispatch(set(1, 0, 'ß'));
    const saved = await utf16.save();
    expect(Array.from(saved.subarray(0, 2))).toEqual([0xff, 0xfe]);
    expect(new TextDecoder('utf-16le').decode(saved.subarray(2))).toBe('a,b\nß,ü\n');

    const cp = open(STYLES.cp1252!, { encoding: 'windows-1252' }).session;
    cp.dispatch(set(1, 1, 'München'));
    const out = await cp.save();
    expect(new TextDecoder('windows-1252').decode(out)).toBe('name,city\nJosé,München\n');
    expect(out.includes(0xfc)).toBe(true);
  });

  it('refuses a character the encoding cannot hold, keeping the changes', async () => {
    const { session } = open(STYLES.cp1252!, { encoding: 'windows-1252' });
    session.dispatch(set(1, 1, 'Tōkyō 🗼'));
    await expect(session.save()).rejects.toBeInstanceOf(EncodingError);
    expect(session.getState().dirty).toBe(true);
  });

  it('a paste is one undo step; typing in one cell is grouped', async () => {
    let t = 0;
    const { model, driver } = openCsv(STYLES.lf!);
    const session = createEditSession(driver, STYLES.lf!, model, { now: () => t });
    session.dispatch({ type: 'csv.setCells', cells: [[1, 0, 'x'], [1, 1, 'y'], [2, 0, 'z']] });
    session.dispatch(set(2, 1, '1'));
    t += 100;
    session.dispatch(set(2, 1, '12'));
    session.undo();
    expect(session.getState().model.rows[2]).toEqual(['z', '10']);
    session.undo();
    expect(session.getState().model.rows).toEqual([['name', 'qty'], ['apple', '3'], ['pear', '10']]);
  });

  it('refuses edits outside the table', () => {
    const { session } = open(STYLES.lf!);
    expect(() => session.dispatch(set(9, 0, 'x'))).toThrow(RangeError);
    expect(() => session.dispatch({ type: 'csv.deleteRows', at: 2, count: 5 })).toThrow(RangeError);
  });
});
