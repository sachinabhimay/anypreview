/**
 * A focused check of an XLSX package for what Excel is strict about: things that make it show
 * "We found a problem with some content … Do you want us to try to recover as much as we can?" even
 * though LibreOffice (and our own parser) open the file without complaint. It complements the
 * ECMA-376 schema validation (the Open XML SDK validator, run in CI), which checks each part's
 * shape but not how the parts agree with each other.
 *
 * Covered (each a known repair trigger):
 * - the package: every part has a content type, overrides name parts that exist, relationships have
 *   unique ids and internal targets that exist, and the related part has the right content type;
 * - XML that is not well formed;
 * - the workbook: unique sheet names and ids, defined names (unique per scope, valid scope, not
 *   empty), and no table named like a defined name;
 * - shared strings: `uniqueCount` and every `t="s"` index;
 * - each worksheet: the order of its elements (CT_Worksheet), rows and cells ascending and where
 *   their row says, cell values that match their type, shared formulas with a master, column ranges,
 *   `<dimension>`, merges that do not overlap (nor cover a single cell), hyperlinks, conditional
 *   formats, data validations, frozen panes, references within the sheet's limits;
 * - tables: unique ids and names, a ref that matches the columns, header cells that match the column
 *   names, the AutoFilter, no overlap with other tables or merges;
 * - the calculation chain: every entry is a formula cell that exists;
 * - comments: valid, unique cells and authors;
 * - drawing anchors: `from` before `to`.
 */
import { unzipSync, strFromU8 } from 'fflate';
import { attrLocal, kid, kids, parseXml, XmlError, type El } from './xml.ts';

export interface Problem {
  part: string;
  message: string;
}

const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;

interface Range {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

/** "AB12" → 0-based { row, col }, or undefined when it is not a valid A1 cell within the sheet's limits. */
export function cellRef(ref: string): { row: number; col: number } | undefined {
  const m = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/.exec(ref);
  if (!m) return undefined;
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + ch.charCodeAt(0) - 64;
  const row = Number(m[2]);
  if (col > MAX_COLS || row > MAX_ROWS) return undefined;
  return { row: row - 1, col: col - 1 };
}

export function rangeRef(ref: string): Range | undefined {
  const [a, b, extra] = ref.split(':');
  if (extra !== undefined || !a) return undefined;
  const s = cellRef(a);
  const e = b === undefined ? s : cellRef(b);
  if (!s || !e || e.row < s.row || e.col < s.col) return undefined;
  return { r1: s.row, c1: s.col, r2: e.row, c2: e.col };
}

const sqrefRanges = (sqref: string) => sqref.trim().split(/\s+/).map(rangeRef);
const overlaps = (a: Range, b: Range) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
const contains = (a: Range, row: number, col: number) => row >= a.r1 && row <= a.r2 && col >= a.c1 && col <= a.c2;
const colName = (c: number) => {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const a1 = (row: number, col: number) => `${colName(col)}${row + 1}`;
const rangeText = (r: Range) => `${a1(r.r1, r.c1)}:${a1(r.r2, r.c2)}`;

/** CT_Worksheet's children, in the order the schema requires. */
const WORKSHEET_ORDER = [
  'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges',
  'scenarios', 'autoFilter', 'sortState', 'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr', 'conditionalFormatting',
  'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks',
  'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF',
  'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst',
];
/** Children that may repeat (all others appear at most once). */
const WORKSHEET_REPEATS = new Set(['cols', 'conditionalFormatting']);

/** CT_Workbook's children, in order. */
const WORKBOOK_ORDER = [
  'fileVersion', 'fileSharing', 'workbookPr', 'workbookProtection', 'bookViews', 'sheets', 'functionGroups', 'externalReferences',
  'definedNames', 'calcPr', 'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing',
  'fileRecoveryPr', 'webPublishObjects', 'extLst',
];

/** The content type each relationship type's target must have (by the end of the type URI). */
const REL_CONTENT_TYPES: Record<string, RegExp> = {
  '/officeDocument': /(spreadsheetml\.(sheet|template)\.main|ms-excel\.(sheet|template|addin)\.macroEnabled\.main)\+xml$/,
  '/worksheet': /spreadsheetml\.worksheet\+xml$/,
  '/chartsheet': /spreadsheetml\.chartsheet\+xml$/,
  '/sharedStrings': /spreadsheetml\.sharedStrings\+xml$/,
  '/styles': /spreadsheetml\.styles\+xml$/,
  '/theme': /theme\+xml$/,
  '/table': /spreadsheetml\.table\+xml$/,
  '/comments': /spreadsheetml\.comments\+xml$/,
  '/drawing': /drawing\+xml$/,
  '/chart': /drawingml\.chart\+xml$/,
  '/calcChain': /spreadsheetml\.calcChain\+xml$/,
};

const ERROR_VALUES = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#UNKNOWN!', '#CONNECT!', '#BUSY!', '#PYTHON!']);

interface Rel {
  id: string;
  type: string;
  target: string;
  external: boolean;
}

class Pkg {
  readonly files = new Map<string, Uint8Array>();
  /** Lower-cased path → stored path. */
  readonly names = new Map<string, string>();
  readonly problems: Problem[] = [];
  /** Tables placed so far, by worksheet part. */
  readonly tables = new Map<string, Array<{ part: string; range: Range }>>();
  readonly #xml = new Map<string, El | null>();

  constructor(bytes: Uint8Array) {
    for (const [path, data] of Object.entries(unzipSync(bytes))) {
      if (path.endsWith('/')) continue;
      const lower = path.toLowerCase();
      if (this.names.has(lower)) this.problem(path, 'two zip entries have this name (ignoring case)');
      this.names.set(lower, path);
      this.files.set(path, data);
    }
  }

  problem(part: string, message: string) {
    this.problems.push({ part, message });
  }

  has(path: string) {
    return this.names.has(path.toLowerCase());
  }

  /** The part's XML tree, or undefined (and a problem) when it is missing or not well formed. */
  xml(path: string): El | undefined {
    const stored = this.names.get(path.toLowerCase());
    if (!stored) return undefined;
    if (!this.#xml.has(stored)) {
      let el: El | null = null;
      try {
        el = parseXml(strFromU8(this.files.get(stored)!), stored);
      } catch (e) {
        if (!(e instanceof XmlError)) throw e;
        this.problem(stored, e.message);
      }
      this.#xml.set(stored, el);
    }
    return this.#xml.get(stored) ?? undefined;
  }

  rels(part: string): Rel[] {
    const slash = part.lastIndexOf('/') + 1;
    const relsPath = `${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`;
    const root = this.xml(relsPath);
    if (!root) return [];
    const out: Rel[] = [];
    const ids = new Set<string>();
    for (const r of kids(root, 'Relationship')) {
      const id = r.attrs.get('Id') ?? '';
      if (!id) this.problem(relsPath, 'a relationship without an Id');
      if (ids.has(id)) this.problem(relsPath, `relationship id ${id} is used twice`);
      ids.add(id);
      const external = r.attrs.get('TargetMode') === 'External';
      const rawTarget = r.attrs.get('Target') ?? '';
      const target = external ? rawTarget : resolve(part.slice(0, slash), rawTarget);
      out.push({ id, type: r.attrs.get('Type') ?? '', target, external });
    }
    return out;
  }
}

function resolve(dir: string, target: string): string {
  const path = target.startsWith('/') ? target.slice(1) : dir + target;
  const out: string[] = [];
  for (const seg of decodeURIComponent(path.split('#')[0]!).split('/')) {
    if (seg === '..') out.pop();
    else if (seg !== '.' && seg !== '') out.push(seg);
  }
  return out.join('/');
}

/** Checks an XLSX package; returns every problem found (empty when the file looks sound). */
export function checkXlsx(bytes: Uint8Array): Problem[] {
  let pkg: Pkg;
  try {
    pkg = new Pkg(bytes);
  } catch (e) {
    return [{ part: '(zip)', message: `not a readable zip: ${(e as Error).message}` }];
  }
  const contentType = checkContentTypes(pkg);
  checkRelationships(pkg, contentType);
  const root = pkg.rels('').find((r) => r.type.endsWith('/officeDocument'));
  if (!root || !pkg.has(root.target)) {
    pkg.problem('_rels/.rels', 'no workbook part');
    return pkg.problems;
  }
  checkWorkbook(pkg, root.target);
  return pkg.problems;
}

function checkContentTypes(pkg: Pkg): (path: string) => string | undefined {
  const CT = '[Content_Types].xml';
  const root = pkg.xml(CT);
  if (!root) {
    pkg.problem(CT, 'missing or not well formed');
    return () => undefined;
  }
  const defaults = new Map<string, string>();
  const overrides = new Map<string, string>();
  for (const d of kids(root, 'Default')) {
    const ext = (d.attrs.get('Extension') ?? '').toLowerCase();
    if (defaults.has(ext)) pkg.problem(CT, `two Defaults for .${ext}`);
    defaults.set(ext, d.attrs.get('ContentType') ?? '');
  }
  for (const o of kids(root, 'Override')) {
    const name = (o.attrs.get('PartName') ?? '').replace(/^\//, '').toLowerCase();
    if (overrides.has(name)) pkg.problem(CT, `two Overrides for /${name}`);
    overrides.set(name, o.attrs.get('ContentType') ?? '');
    if (!pkg.has(name)) pkg.problem(CT, `Override for /${name}, which is not in the package`);
  }
  const typeOf = (path: string) => {
    const lower = path.toLowerCase();
    return overrides.get(lower) ?? defaults.get(lower.slice(lower.lastIndexOf('.') + 1));
  };
  for (const path of pkg.files.keys()) {
    if (path === CT) continue;
    if (!typeOf(path)) pkg.problem(path, 'has no content type');
  }
  return typeOf;
}

function checkRelationships(pkg: Pkg, typeOf: (path: string) => string | undefined) {
  for (const path of pkg.files.keys()) {
    const m = /^(.*?)_rels\/([^/]+)\.rels$/.exec(path);
    if (!m) continue;
    const source = m[1]! + m[2]!;
    if (source && !pkg.has(source)) pkg.problem(path, `relationships for ${source}, which is not in the package`);
    for (const rel of pkg.rels(source)) {
      if (rel.external) continue;
      if (!pkg.has(rel.target)) {
        pkg.problem(path, `${rel.id} points at ${rel.target}, which is not in the package`);
        continue;
      }
      const suffix = Object.keys(REL_CONTENT_TYPES).find((s) => rel.type.endsWith(s));
      const ct = typeOf(rel.target);
      if (suffix && ct && !REL_CONTENT_TYPES[suffix]!.test(ct)) pkg.problem(path, `${rel.id} (${suffix.slice(1)}) points at ${rel.target}, whose content type is ${ct}`);
    }
  }
}

interface SheetInfo {
  name: string;
  sheetId: number;
  index: number;
  path?: string;
  /** `row,col` of every cell with a formula. */
  formulas: Set<string>;
  /** `row,col` → the cell's text, for table header checks. */
  text: Map<string, string>;
  merges: Range[];
}

function checkWorkbook(pkg: Pkg, wbPath: string) {
  const wb = pkg.xml(wbPath);
  if (!wb) return;
  checkOrder(pkg, wbPath, wb, WORKBOOK_ORDER, new Set());
  const rels = new Map(pkg.rels(wbPath).map((r) => [r.id, r]));

  // Shared strings first: cells refer to them.
  const sstRel = [...rels.values()].find((r) => r.type.endsWith('/sharedStrings'));
  let strings: string[] = [];
  if (sstRel && pkg.has(sstRel.target)) {
    const sst = pkg.xml(sstRel.target);
    strings = kids(sst, 'si').map(plainText);
    const unique = sst?.attrs.get('uniqueCount');
    if (sst && unique !== undefined && Number(unique) !== strings.length) pkg.problem(sstRel.target, `uniqueCount="${unique}" but ${strings.length} strings`);
  }

  const sheets: SheetInfo[] = [];
  const names = new Set<string>();
  const ids = new Set<number>();
  kids(kid(wb, 'sheets'), 'sheet').forEach((s, index) => {
    const name = s.attrs.get('name') ?? '';
    const sheetId = Number(s.attrs.get('sheetId'));
    if (!name || name.length > 31 || /[\\/?*[\]:]/.test(name) || /^'|'$/.test(name)) pkg.problem(wbPath, `sheet name ${JSON.stringify(name)} is not allowed`);
    if (names.has(name.toLowerCase())) pkg.problem(wbPath, `two sheets are named ${JSON.stringify(name)}`);
    names.add(name.toLowerCase());
    if (!Number.isInteger(sheetId) || sheetId < 1 || ids.has(sheetId)) pkg.problem(wbPath, `sheet ${JSON.stringify(name)} has a missing or repeated sheetId`);
    ids.add(sheetId);
    const rel = rels.get(attrLocal(s, 'id') ?? '');
    if (!rel) pkg.problem(wbPath, `sheet ${JSON.stringify(name)} has no relationship`);
    const path = rel?.type.endsWith('/worksheet') && pkg.has(rel.target) ? rel.target : undefined;
    sheets.push({ name, sheetId, index, path, formulas: new Set(), text: new Map(), merges: [] });
  });
  if (!sheets.length) pkg.problem(wbPath, 'no sheets');

  const definedNames = checkDefinedNames(pkg, wbPath, wb, sheets.length);
  const tableNames = new Map<string, string>();
  const tableIds = new Set<number>();
  for (const sheet of sheets) {
    if (!sheet.path) continue;
    checkWorksheet(pkg, sheet, strings);
    for (const rel of pkg.rels(sheet.path)) {
      if (rel.type.endsWith('/table') && pkg.has(rel.target)) checkTable(pkg, rel.target, sheet, tableNames, tableIds, definedNames);
      if (rel.type.endsWith('/comments') && pkg.has(rel.target)) checkComments(pkg, rel.target);
      if (rel.type.endsWith('/drawing') && pkg.has(rel.target)) checkDrawing(pkg, rel.target);
    }
  }

  const chainRel = [...rels.values()].find((r) => r.type.endsWith('/calcChain'));
  if (chainRel && pkg.has(chainRel.target)) checkCalcChain(pkg, chainRel.target, sheets);
}

function checkOrder(pkg: Pkg, part: string, root: El, order: string[], repeats: Set<string>) {
  let last = -1;
  let lastName = '';
  for (const c of root.children) {
    const at = order.indexOf(c.local);
    if (at < 0) continue; // another namespace's element (mc:AlternateContent, x14 …)
    if (at < last || (at === last && !repeats.has(c.local))) pkg.problem(part, `<${c.local}> ${at === last ? 'appears twice' : `comes after <${lastName}>`}`);
    last = at;
    lastName = c.local;
  }
}

const NAME_RE = /^[\p{L}_\\][\p{L}\p{N}_.\\?]*$/u;

/** Returns the workbook-scoped names (lower case), for the table name check. */
function checkDefinedNames(pkg: Pkg, wbPath: string, wb: El, sheetCount: number): Set<string> {
  const seen = new Set<string>();
  const global = new Set<string>();
  for (const d of kids(kid(wb, 'definedNames'), 'definedName')) {
    const name = d.attrs.get('name') ?? '';
    const scope = d.attrs.get('localSheetId');
    if (!NAME_RE.test(name) || cellRef(name.toUpperCase()) || /^R\d*C\d*$/i.test(name)) pkg.problem(wbPath, `defined name ${JSON.stringify(name)} is not a valid name`);
    if (scope !== undefined && !(Number.isInteger(Number(scope)) && Number(scope) >= 0 && Number(scope) < sheetCount)) pkg.problem(wbPath, `defined name ${name} has localSheetId ${scope}, but there are ${sheetCount} sheets`);
    const key = `${scope ?? ''}|${name.toLowerCase()}`;
    if (seen.has(key)) pkg.problem(wbPath, `defined name ${name} appears twice in the same scope`);
    seen.add(key);
    if (scope === undefined) global.add(name.toLowerCase());
    if (!d.text.trim()) pkg.problem(wbPath, `defined name ${name} has no formula`);
    else checkFormulaRefs(pkg, wbPath, d.text, `defined name ${name}`);
  }
  return global;
}

/** References in a formula outside the sheet's limits (e.g. A1048577 after an insert). */
function checkFormulaRefs(pkg: Pkg, part: string, formula: string, where: string) {
  const code = formula.replace(/"(?:[^"]|"")*"/g, '""').replace(/'(?:[^']|'')*'!/g, 'S!');
  for (const m of code.matchAll(/(?<![\w.$])\$?([A-Z]{1,4})\$?(\d+)(?![\w(])/g)) {
    const col = [...m[1]!].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
    const row = Number(m[2]);
    if (m[1]!.length <= 3 && col <= MAX_COLS && row >= 1 && row <= MAX_ROWS) continue;
    // Four letters and digits, or a cell past the limits, can only be a name if the formula uses one;
    // only flag what looks like a cell reference (one to three letters).
    if (m[1]!.length <= 3 && /^\d+$/.test(m[2]!) && (col > MAX_COLS || row > MAX_ROWS || row < 1)) pkg.problem(part, `${where}: ${m[0]} is outside the sheet`);
  }
  for (const m of code.matchAll(/(?<![\w.$])\$?(\d+):\$?(\d+)(?![\w(])/g)) {
    if (Number(m[1]) < 1 || Number(m[2]) > MAX_ROWS || Number(m[1]) > MAX_ROWS) pkg.problem(part, `${where}: ${m[0]} is outside the sheet`);
  }
}

function checkWorksheet(pkg: Pkg, sheet: SheetInfo, strings: string[]) {
  const part = sheet.path!;
  const ws = pkg.xml(part);
  if (!ws) return;
  checkOrder(pkg, part, ws, WORKSHEET_ORDER, WORKSHEET_REPEATS);
  const rels = new Map(pkg.rels(part).map((r) => [r.id, r]));
  const relOk = (el: El, what: string) => {
    const id = attrLocal(el, 'id');
    if (id !== undefined && !rels.has(id)) pkg.problem(part, `${what} r:id="${id}" has no relationship`);
  };

  const dim = kid(ws, 'dimension')?.attrs.get('ref');
  if (dim !== undefined && !rangeRef(dim)) pkg.problem(part, `<dimension ref="${dim}"> is not a range`);

  // Columns.
  let lastMax = 0;
  for (const c of kids(kid(ws, 'cols'), 'col')) {
    const min = Number(c.attrs.get('min'));
    const max = Number(c.attrs.get('max'));
    if (!(Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min && max <= MAX_COLS)) pkg.problem(part, `<col min="${min}" max="${max}"> is not a valid range`);
    else if (min <= lastMax) pkg.problem(part, `<col min="${min}" max="${max}"> overlaps or comes before the previous <col>`);
    lastMax = Math.max(lastMax, max);
  }

  // Cells.
  const shared = new Map<string, Range>();
  const sharedUses: Array<{ si: string; row: number; col: number }> = [];
  let lastRow = 0;
  for (const row of kids(kid(ws, 'sheetData'), 'row')) {
    const rAttr = row.attrs.get('r');
    const r = rAttr === undefined ? lastRow + 1 : Number(rAttr);
    if (!Number.isInteger(r) || r < 1 || r > MAX_ROWS) {
      pkg.problem(part, `<row r="${rAttr}"> is outside the sheet`);
      continue;
    }
    if (r <= lastRow) pkg.problem(part, `row ${r} comes after row ${lastRow}`);
    lastRow = r;
    let lastCol = -1;
    for (const c of kids(row, 'c')) {
      const ref = c.attrs.get('r');
      const pos = ref === undefined ? { row: r - 1, col: lastCol + 1 } : cellRef(ref);
      if (!pos) {
        pkg.problem(part, `cell r="${ref}" is not a valid reference`);
        continue;
      }
      const where = a1(pos.row, pos.col);
      if (pos.row !== r - 1) pkg.problem(part, `cell ${where} is in <row r="${r}">`);
      if (pos.col <= lastCol) pkg.problem(part, `cell ${where} comes after column ${colName(lastCol)} in its row`);
      lastCol = pos.col;
      // CT_Cell: <f>, <v>, <is>, <extLst>, each at most once, in that order.
      let lastChild = -1;
      for (const child of c.children) {
        const at = ['f', 'v', 'is', 'extLst'].indexOf(child.local);
        if (at < 0) continue;
        if (at <= lastChild) pkg.problem(part, `cell ${where}: <${child.local}> ${at === lastChild ? 'appears twice' : 'is out of order'}`);
        lastChild = at;
      }
      const t = c.attrs.get('t') ?? 'n';
      const v = kid(c, 'v')?.text;
      const f = kid(c, 'f');
      if (f) {
        sheet.formulas.add(`${pos.row},${pos.col}`);
        const ft = f.attrs.get('t');
        const si = f.attrs.get('si');
        if (ft === 'shared' && si !== undefined) {
          const ref2 = f.attrs.get('ref');
          if (ref2 !== undefined) {
            const range = rangeRef(ref2);
            if (!range) pkg.problem(part, `${where}: shared formula ref="${ref2}" is not a range`);
            else if (!contains(range, pos.row, pos.col)) pkg.problem(part, `${where}: shared formula ref="${ref2}" does not contain its master cell`);
            if (shared.has(si)) pkg.problem(part, `${where}: shared formula si="${si}" has two masters`);
            if (range) shared.set(si, range);
            if (!f.text.trim()) pkg.problem(part, `${where}: shared formula master has no formula`);
          } else sharedUses.push({ si, row: pos.row, col: pos.col });
        } else if ((ft === 'array' || ft === 'dataTable') && !rangeRef(f.attrs.get('ref') ?? '')) pkg.problem(part, `${where}: ${ft} formula without a valid ref`);
        if (f.text) checkFormulaRefs(pkg, part, f.text, `cell ${where}`);
      }
      switch (t) {
        case 's':
          if (v === undefined || !/^\d+$/.test(v.trim()) || Number(v) >= strings.length) pkg.problem(part, `cell ${where}: shared string index ${v} (there are ${strings.length})`);
          else sheet.text.set(`${pos.row},${pos.col}`, strings[Number(v)]!);
          break;
        case 'inlineStr': {
          const is = kid(c, 'is');
          if (!is) pkg.problem(part, `cell ${where}: inline string without <is>`);
          else sheet.text.set(`${pos.row},${pos.col}`, plainText(is));
          break;
        }
        case 'str':
          if (!f && v === undefined) pkg.problem(part, `cell ${where}: t="str" without a formula or value`);
          if (v !== undefined) sheet.text.set(`${pos.row},${pos.col}`, v);
          break;
        case 'b':
          if (v !== undefined && v !== '0' && v !== '1') pkg.problem(part, `cell ${where}: boolean ${v}`);
          break;
        case 'e':
          if (v !== undefined && !ERROR_VALUES.has(v)) pkg.problem(part, `cell ${where}: error value ${v}`);
          break;
        case 'n':
        case 'd':
          if (t === 'n' && v !== undefined && v.trim() !== '' && !Number.isFinite(Number(v))) pkg.problem(part, `cell ${where}: number ${JSON.stringify(v)}`);
          if (v !== undefined && t === 'n') sheet.text.set(`${pos.row},${pos.col}`, `\u0000num:${v}`);
          break;
        default:
          pkg.problem(part, `cell ${where}: unknown type t="${t}"`);
      }
    }
  }
  for (const u of sharedUses) {
    const range = shared.get(u.si);
    if (!range) pkg.problem(part, `${a1(u.row, u.col)}: shared formula si="${u.si}" has no master`);
    else if (!contains(range, u.row, u.col)) pkg.problem(part, `${a1(u.row, u.col)}: outside its shared formula's ref ${rangeText(range)}`);
  }

  // Merges.
  const mergeCells = kid(ws, 'mergeCells');
  const merges = kids(mergeCells, 'mergeCell');
  const count = mergeCells?.attrs.get('count');
  if (count !== undefined && Number(count) !== merges.length) pkg.problem(part, `<mergeCells count="${count}"> holds ${merges.length}`);
  if (mergeCells && !merges.length) pkg.problem(part, 'an empty <mergeCells>');
  for (const m of merges) {
    const ref = m.attrs.get('ref') ?? '';
    const range = rangeRef(ref);
    if (!range) {
      pkg.problem(part, `merge ${ref} is not a range`);
      continue;
    }
    if (range.r1 === range.r2 && range.c1 === range.c2) pkg.problem(part, `merge ${ref} covers a single cell`);
    const clash = sheet.merges.find((o) => overlaps(o, range));
    if (clash) pkg.problem(part, `merges ${rangeText(clash)} and ${ref} overlap`);
    sheet.merges.push(range);
  }

  // Ranges in other elements.
  const sqrefOk = (el: El, attr: string, what: string) => {
    const v = el.attrs.get(attr);
    if (v === undefined || !v.trim() || sqrefRanges(v).some((x) => !x)) pkg.problem(part, `${what} ${attr}="${v ?? ''}" is not a valid range list`);
  };
  const af = kid(ws, 'autoFilter');
  if (af && !rangeRef(af.attrs.get('ref') ?? '')) pkg.problem(part, `<autoFilter ref="${af.attrs.get('ref')}"> is not a range`);
  for (const cf of kids(ws, 'conditionalFormatting')) {
    sqrefOk(cf, 'sqref', '<conditionalFormatting>');
    if (!kids(cf, 'cfRule').length) pkg.problem(part, '<conditionalFormatting> without rules');
  }
  const dvs = kid(ws, 'dataValidations');
  if (dvs) {
    const list = kids(dvs, 'dataValidation');
    const n = dvs.attrs.get('count');
    if (n !== undefined && Number(n) !== list.length) pkg.problem(part, `<dataValidations count="${n}"> holds ${list.length}`);
    if (!list.length) pkg.problem(part, 'an empty <dataValidations>');
    for (const dv of list) sqrefOk(dv, 'sqref', '<dataValidation>');
  }
  for (const h of kids(kid(ws, 'hyperlinks'), 'hyperlink')) {
    if (!rangeRef(h.attrs.get('ref') ?? '')) pkg.problem(part, `hyperlink ref="${h.attrs.get('ref')}" is not a range`);
    relOk(h, '<hyperlink>');
  }
  for (const el of ['drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture']) for (const d of kids(ws, el)) relOk(d, `<${el}>`);
  const parts = kid(ws, 'tableParts');
  if (parts) {
    const list = kids(parts, 'tablePart');
    const n = parts.attrs.get('count');
    if (n !== undefined && Number(n) !== list.length) pkg.problem(part, `<tableParts count="${n}"> holds ${list.length}`);
    for (const t of list) relOk(t, '<tablePart>');
  }
  for (const b of ['rowBreaks', 'colBreaks']) {
    const el = kid(ws, b);
    const n = el?.attrs.get('count');
    if (el && n !== undefined && Number(n) !== kids(el, 'brk').length) pkg.problem(part, `<${b} count="${n}"> holds ${kids(el, 'brk').length}`);
  }

  // Frozen panes.
  for (const view of kids(kid(ws, 'sheetViews'), 'sheetView')) {
    const pane = kid(view, 'pane');
    const tl = view.attrs.get('topLeftCell');
    if (tl !== undefined && !cellRef(tl)) pkg.problem(part, `<sheetView topLeftCell="${tl}"> is not a cell`);
    if (!pane) continue;
    const x = Number(pane.attrs.get('xSplit') ?? 0);
    const y = Number(pane.attrs.get('ySplit') ?? 0);
    const state = pane.attrs.get('state') ?? 'split';
    const ptl = pane.attrs.get('topLeftCell');
    const ptlCell = ptl === undefined ? undefined : cellRef(ptl);
    if (ptl !== undefined && !ptlCell) pkg.problem(part, `<pane topLeftCell="${ptl}"> is not a cell`);
    if (state !== 'split') {
      if (!(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < MAX_COLS && y < MAX_ROWS)) pkg.problem(part, `frozen pane xSplit="${x}" ySplit="${y}"`);
      if (!x && !y) pkg.problem(part, 'a frozen pane that freezes nothing');
      if (ptlCell && (ptlCell.row < y || ptlCell.col < x)) pkg.problem(part, `frozen pane topLeftCell ${ptl} is inside the frozen area`);
    }
    for (const sel of kids(view, 'selection')) {
      const cell = sel.attrs.get('activeCell');
      if (cell !== undefined && !cellRef(cell)) pkg.problem(part, `<selection activeCell="${cell}"> is not a cell`);
      const sq = sel.attrs.get('sqref');
      if (sq !== undefined && sqrefRanges(sq).some((r) => !r)) pkg.problem(part, `<selection sqref="${sq}"> is not a valid range list`);
    }
  }
}

/** A string item's text (`<si>` or `<is>`): its runs, without phonetic runs. */
const plainText = (si: El): string => si.children.filter((c) => c.local === 't' || c.local === 'r').map((c) => (c.local === 't' ? c.text : (kid(c, 't')?.text ?? ''))).join('');

function checkTable(pkg: Pkg, part: string, sheet: SheetInfo, names: Map<string, string>, ids: Set<number>, definedNames: Set<string>) {
  const t = pkg.xml(part);
  if (!t) return;
  const id = Number(t.attrs.get('id'));
  if (!Number.isInteger(id) || id < 1 || ids.has(id)) pkg.problem(part, `table id ${t.attrs.get('id')} is missing or used by another table`);
  ids.add(id);
  for (const attr of ['name', 'displayName']) {
    const n = t.attrs.get(attr);
    if (n === undefined) {
      if (attr === 'displayName') pkg.problem(part, 'table without a displayName');
      continue;
    }
    if (!NAME_RE.test(n) || /\s/.test(n) || cellRef(n.toUpperCase())) pkg.problem(part, `table ${attr} ${JSON.stringify(n)} is not a valid name`);
    const other = names.get(n.toLowerCase());
    if (other !== undefined && other !== part) pkg.problem(part, `table ${attr} ${n} is also used by ${other}`);
    names.set(n.toLowerCase(), part);
    if (definedNames.has(n.toLowerCase())) pkg.problem(part, `table ${attr} ${n} is also a defined name`);
  }
  const ref = t.attrs.get('ref') ?? '';
  const range = rangeRef(ref);
  if (!range) {
    pkg.problem(part, `table ref="${ref}" is not a range`);
    return;
  }
  const header = Number(t.attrs.get('headerRowCount') ?? 1);
  const totals = Number(t.attrs.get('totalsRowCount') ?? 0);
  if (range.r2 - range.r1 + 1 < header + totals + (header ? 1 : 0) && header) pkg.problem(part, `table ref ${ref} has no data row`);
  const colsEl = kid(t, 'tableColumns');
  const cols = kids(colsEl, 'tableColumn');
  const width = range.c2 - range.c1 + 1;
  if (cols.length !== width) pkg.problem(part, `table ref ${ref} is ${width} columns wide but has ${cols.length} tableColumns`);
  const count = colsEl?.attrs.get('count');
  if (count !== undefined && Number(count) !== cols.length) pkg.problem(part, `<tableColumns count="${count}"> holds ${cols.length}`);
  const colNames = new Set<string>();
  const colIds = new Set<string>();
  cols.forEach((c, i) => {
    const name = c.attrs.get('name') ?? '';
    if (!name) pkg.problem(part, `table column ${i + 1} has no name`);
    if (colNames.has(name.toLowerCase())) pkg.problem(part, `two table columns are named ${JSON.stringify(name)}`);
    colNames.add(name.toLowerCase());
    const cid = c.attrs.get('id') ?? '';
    if (colIds.has(cid)) pkg.problem(part, `two table columns have id ${cid}`);
    colIds.add(cid);
    // Excel rebuilds the table when a header cell's text differs from its column's name.
    if (header && i < width) {
      const text = sheet.text.get(`${range.r1},${range.c1 + i}`);
      const shown = text === undefined || text.startsWith('\u0000') ? undefined : text;
      if (text?.startsWith('\u0000num:')) pkg.problem(part, `header cell ${a1(range.r1, range.c1 + i)} holds a number, but its column is named ${JSON.stringify(name)}`);
      else if (shown !== undefined && shown !== name.replace(/_x000a_/gi, '\n')) pkg.problem(part, `header cell ${a1(range.r1, range.c1 + i)} says ${JSON.stringify(shown)}, but its column is named ${JSON.stringify(name)}`);
      if (sheet.formulas.has(`${range.r1},${range.c1 + i}`)) pkg.problem(part, `header cell ${a1(range.r1, range.c1 + i)} holds a formula`);
    }
  });
  const af = kid(t, 'autoFilter');
  if (af) {
    const afRange = rangeRef(af.attrs.get('ref') ?? '');
    const expected = { ...range, r2: range.r2 - totals };
    if (!afRange || rangeText(afRange) !== rangeText(expected)) pkg.problem(part, `table autoFilter ref="${af.attrs.get('ref')}" should be ${rangeText(expected)}`);
  }
  for (const m of sheet.merges) if (overlaps(m, range)) pkg.problem(part, `table ${ref} contains merged cells ${rangeText(m)}`);
  const placed = pkg.tables.get(sheet.path!) ?? [];
  for (const p of placed) if (overlaps(p.range, range)) pkg.problem(part, `table ${ref} overlaps ${p.part} (${rangeText(p.range)})`);
  placed.push({ part, range });
  pkg.tables.set(sheet.path!, placed);
}

function checkComments(pkg: Pkg, part: string) {
  const c = pkg.xml(part);
  if (!c) return;
  const authors = kids(kid(c, 'authors'), 'author').length;
  const seen = new Set<string>();
  for (const cm of kids(kid(c, 'commentList'), 'comment')) {
    const ref = cm.attrs.get('ref') ?? '';
    if (!cellRef(ref)) pkg.problem(part, `comment ref="${ref}" is not a cell`);
    if (seen.has(ref)) pkg.problem(part, `two comments on ${ref}`);
    seen.add(ref);
    const author = Number(cm.attrs.get('authorId') ?? 0);
    if (!(Number.isInteger(author) && author >= 0 && author < Math.max(authors, 1))) pkg.problem(part, `comment on ${ref} has authorId ${author} (there are ${authors} authors)`);
  }
}

function checkDrawing(pkg: Pkg, part: string) {
  const d = pkg.xml(part);
  if (!d) return;
  const pos = (el: El | undefined) => {
    const n = (k: string) => Number(kid(el, k)?.text);
    return el ? { col: n('col'), row: n('row') } : undefined;
  };
  for (const a of kids(d, 'twoCellAnchor')) {
    const from = pos(kid(a, 'from'));
    const to = pos(kid(a, 'to'));
    if (!from || !to) {
      pkg.problem(part, 'a twoCellAnchor without <from> or <to>');
      continue;
    }
    const bad = [from, to].some((p) => !(Number.isInteger(p.col) && Number.isInteger(p.row) && p.col >= 0 && p.row >= 0 && p.col < MAX_COLS && p.row < MAX_ROWS));
    if (bad) pkg.problem(part, `anchor from (${from.col},${from.row}) to (${to.col},${to.row}) is outside the sheet`);
    else if (to.row < from.row || to.col < from.col) pkg.problem(part, `anchor ends (${to.col},${to.row}) before it starts (${from.col},${from.row})`);
  }
  for (const a of kids(d, 'oneCellAnchor')) {
    const from = pos(kid(a, 'from'));
    if (!from || !(from.col >= 0 && from.row >= 0)) pkg.problem(part, 'a oneCellAnchor without a valid <from>');
  }
}

function checkCalcChain(pkg: Pkg, part: string, sheets: SheetInfo[]) {
  const chain = pkg.xml(part);
  if (!chain) return;
  let sheetId = 0;
  for (const c of kids(chain, 'c')) {
    if (c.attrs.has('i')) sheetId = Number(c.attrs.get('i'));
    const ref = c.attrs.get('r') ?? '';
    const pos = cellRef(ref);
    const sheet = sheets.find((s) => s.sheetId === sheetId);
    if (!sheet) {
      pkg.problem(part, `entry ${ref} is on sheet id ${sheetId}, which does not exist`);
      continue;
    }
    // Entries for array formulas' other cells (a="1") are not formula cells of their own.
    if (!pos || (!sheet.formulas.has(`${pos.row},${pos.col}`) && c.attrs.get('a') !== '1')) pkg.problem(part, `entry ${sheet.name}!${ref} is not a formula cell (a stale calculation chain)`);
  }
}
