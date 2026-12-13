/** The globals substream: what every sheet shares (fonts, formats, strings, names) and the sheet list. */
import { ByteReader, checkLength, Problems } from '../legacy/reader';
import { biffRecords, ContinuedReader, type BiffRecord } from '../legacy/records';
import { INDEXED_COLORS } from '../xlsx/colors';
import type { FontStyle, Sheet, TextRun } from '../xlsx/types';
import { BIFF8, need, readString, recordBytes, T, u16, u32 } from './biff';
import type { FormulaContext } from './formula';
import { fontAt, readFont } from './styles';

/** Why an .xls can't be shown: an older version (Excel 5/95 and before) or a password. */
export class XlsUnsupportedError extends Error {
  override name = 'XlsUnsupportedError';
  constructor(
    readonly reason: 'old-version' | 'encrypted',
    message: string,
  ) {
    super(message);
  }
}

const BUILTIN_NAMES = [
  'Consolidate_Area',
  'Auto_Open',
  'Auto_Close',
  'Extract',
  'Database',
  'Criteria',
  'Print_Area',
  'Print_Titles',
  'Recorder',
  'Data_Form',
  'Auto_Activate',
  'Auto_Deactivate',
  'Sheet_Title',
  '_FilterDatabase',
];

export interface SharedString {
  text: string;
  runs?: TextRun[];
}

export interface BoundSheet {
  name: string;
  state: Sheet['state'];
  /** Offset of the sheet's BOF in the Workbook stream. */
  offset: number;
  /** BOUNDSHEET's dt: 0 worksheet, 1 macro sheet, 2 chart sheet, 6 VBA module. */
  type: number;
}

/** Everything in the globals substream that sheets need. */
export interface Globals {
  fonts: FontStyle[];
  formats: Map<number, string>;
  /** Raw XF records, resolved into styles once the palette is known (PALETTE may follow XF). */
  xfs: Uint8Array[];
  palette: string[];
  sst: SharedString[];
  sheets: BoundSheet[];
  names: Array<{ name: string; hidden: boolean; itab: number; rgce: Uint8Array; extra: Uint8Array }>;
  date1904: boolean;
  codePage: number;
  formula: FormulaContext;
}

function readSst(rec: BiffRecord, g: Globals, problems: Problems): SharedString[] {
  const r = new ContinuedReader(rec);
  const total = recordBytes(rec);
  r.skip(4);
  const unique = r.u32();
  const out: SharedString[] = [];
  try {
    for (let i = 0; i < unique && !r.atEnd; i++) {
      const cch = r.u16();
      const flags = r.u8();
      const cRun = flags & 0x08 ? r.u16() : 0;
      const cbExt = flags & 0x04 ? checkLength(r.u32(), total, 'Phonetic block') : 0;
      const text = r.string(cch, (flags & 1) === 1);
      const s: SharedString = { text };
      if (cRun) {
        const raw = r.read(cRun * 4);
        const runs: TextRun[] = [];
        let at = 0;
        let font: FontStyle | undefined;
        for (let k = 0; k <= cRun; k++) {
          const ich = k < cRun ? Math.min(u16(raw, k * 4), text.length) : text.length;
          if (ich > at) runs.push(font ? { text: text.slice(at, ich), font } : { text: text.slice(at, ich) });
          if (k < cRun) {
            at = Math.max(at, ich);
            font = fontAt(g.fonts, u16(raw, k * 4 + 2));
          }
        }
        if (runs.length > 1 || runs[0]?.font) s.runs = runs;
      }
      if (cbExt) r.skip(cbExt);
      out.push(s);
    }
  } catch (err) {
    // A damaged table keeps the strings before the damage.
    problems.add('shared strings', err instanceof Error ? err.message : String(err));
  }
  return out;
}

export function readGlobals(stream: Uint8Array, problems: Problems): Globals {
  const g: Globals = {
    fonts: [],
    formats: new Map(),
    xfs: [],
    palette: [...INDEXED_COLORS],
    sst: [],
    sheets: [],
    names: [],
    date1904: false,
    codePage: 1252,
    formula: { sheetNames: [], names: [], xti: [], books: [] },
  };
  const fontRecords: Uint8Array[] = [];
  let sstRecord: BiffRecord | undefined;
  let first = true;
  try {
    for (const rec of biffRecords(new ByteReader(stream), { continues: true })) {
      const d = rec.data;
      if (first) {
        first = false;
        if (rec.type !== T.bof || d.length < 4) throw new Error('This is not an Excel workbook (no BOF record).');
        if (u16(d, 0) !== BIFF8) throw new XlsUnsupportedError('old-version', 'This is an Excel 5/95 workbook; only Excel 97 and later are supported.');
        continue;
      }
      if (rec.type === T.eof) break;
      if (rec.type === T.filePass) throw new XlsUnsupportedError('encrypted', 'This workbook is password-protected; opening protected .xls files isn’t supported yet.');
      try {
        switch (rec.type) {
          case T.codePage:
            need(d, 2);
            g.codePage = u16(d, 0);
            break;
          case T.dateMode:
            need(d, 2);
            g.date1904 = u16(d, 0) === 1;
            break;
          case T.font:
            fontRecords.push(d);
            break;
          case T.format: {
            need(d, 5);
            g.formats.set(u16(d, 0), new ContinuedReader({ data: d.subarray(5), continues: rec.continues }).string(u16(d, 2), (d[4]! & 1) === 1));
            break;
          }
          case T.xf:
            g.xfs.push(d);
            break;
          case T.palette: {
            need(d, 2);
            const n = Math.min(u16(d, 0), (d.length - 2) >> 2, 56);
            for (let i = 0; i < n; i++) g.palette[8 + i] = [d[2 + i * 4]!, d[3 + i * 4]!, d[4 + i * 4]!].map((v) => v.toString(16).padStart(2, '0')).join('');
            break;
          }
          case T.boundSheet: {
            need(d, 8);
            const hs = d[4]! & 3;
            const r = new ContinuedReader({ data: d.subarray(6), continues: [] });
            const cch = r.u8();
            const name = r.string(cch, (r.u8() & 1) === 1);
            g.sheets.push({ name: name || `Sheet${g.sheets.length + 1}`, state: hs === 1 ? 'hidden' : hs === 2 ? 'veryHidden' : 'visible', offset: u32(d, 0), type: d[5]! });
            break;
          }
          case T.sst:
            // Read once the fonts are known: rich-text runs name them.
            sstRecord = rec;
            break;
          case T.name:
            readName(rec, g);
            break;
          case T.supBook: {
            need(d, 4);
            const ctab = u16(d, 0);
            const cch = u16(d, 2);
            if (cch === 0x0401) g.formula.books.push({ kind: 'self', sheets: [], names: [] });
            else if (cch === 0x3a01) g.formula.books.push({ kind: 'addin', sheets: [], names: [] });
            else {
              const r = new ContinuedReader({ data: d.subarray(2), continues: rec.continues });
              const read = () => r.string(r.u16(), (r.u8() & 1) === 1);
              const path = read();
              const sheets: string[] = [];
              for (let i = 0; i < ctab && !r.atEnd; i++) sheets.push(read());
              g.formula.books.push({ kind: 'external', path: externalBookName(path), sheets, names: [] });
            }
            break;
          }
          case T.externName: {
            const book = g.formula.books.at(-1);
            need(d, 8);
            if (book) book.names.push(readString(d, 6, false).text);
            break;
          }
          case T.externSheet: {
            need(d, 2);
            const n = Math.min(u16(d, 0), Math.floor((d.length - 2) / 6));
            for (let i = 0; i < n; i++) g.formula.xti.push({ book: u16(d, 2 + i * 6), first: u16(d, 4 + i * 6), last: u16(d, 6 + i * 6) });
            break;
          }
        }
      } catch (err) {
        if (err instanceof XlsUnsupportedError) throw err;
        problems.add(`record 0x${rec.type.toString(16)}`, err instanceof Error ? err.message : String(err));
      }
    }
  } catch (err) {
    if (err instanceof XlsUnsupportedError || first) throw err;
    // The globals end early: what was read still opens.
    problems.add('workbook globals', err instanceof Error ? err.message : String(err));
  }
  if (first) throw new Error('This workbook stream is empty.');
  g.fonts = fontRecords.flatMap((d) => problems.guard('font', () => [readFont(d, g.palette)], []));
  if (sstRecord) g.sst = problems.guard('shared strings', () => readSst(sstRecord!, g, problems), []);
  g.formula.sheetNames = g.sheets.map((s) => s.name);
  g.formula.names = g.names.map((n) => n.name.replace(/^_xlnm\./, ''));
  return g;
}

/** The file name of an external workbook path (VirtualPath, with its control characters). */
function externalBookName(path: string): string {
  // Characters 1–8 encode the path's drive, directory and volume separators.
  const clean = Array.from(path, (ch) => (ch.charCodeAt(0) <= 8 ? '/' : ch)).join('');
  return clean.slice(clean.lastIndexOf('/') + 1) || clean;
}

/** NAME (Lbl, MS-XLS 2.4.150): a defined name and its formula. */
function readName(rec: BiffRecord, g: Globals) {
  const d = rec.data;
  need(d, 15);
  const grbit = u16(d, 0);
  const cch = d[3]!;
  const cce = u16(d, 4);
  const itab = u16(d, 8);
  const r = new ContinuedReader({ data: d.subarray(14), continues: rec.continues });
  const builtin = (grbit & 0x20) !== 0;
  let name = r.string(cch, (r.u8() & 1) === 1);
  if (builtin) name = `_xlnm.${BUILTIN_NAMES[name.charCodeAt(0)] ?? name}`;
  const rgce = r.read(checkLength(cce, recordBytes(rec), 'Name formula'));
  const rest: number[] = [];
  while (!r.atEnd && rest.length < 0x10000) rest.push(r.u8());
  g.names.push({ name, hidden: (grbit & 1) !== 0, itab, rgce, extra: Uint8Array.from(rest) });
}
