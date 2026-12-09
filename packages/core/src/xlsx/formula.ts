/**
 * A small Excel formula evaluator for conditional-formatting rules (`$B2>100`, `MOD(ROW(),2)=0`,
 * `ISNUMBER(SEARCH("x",A1))`...). It reads the sheet's cached values; it never recalculates other
 * formulas. Anything outside the supported grammar or function list throws `FormulaUnsupported`,
 * and the caller skips the rule.
 */

export type ErrorValue = { error: string };
export type Scalar = number | string | boolean | null | ErrorValue;
export type Value = Scalar | Scalar[];

export class FormulaUnsupported extends Error {}

export interface FormulaContext {
  /** Cached value of a cell (0-based); null when empty. */
  value(row: number, col: number): Scalar;
  /** The cell the rule is being evaluated for. */
  row: number;
  col: number;
  /** Relative references are written for this cell (top-left of the rule's range). */
  baseRow: number;
  baseCol: number;
  /** Excel serial for "today" (TODAY / time-period rules). */
  today: number;
}

type Token =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'err'; v: string }
  | { t: 'ref'; v: string }
  | { t: 'name'; v: string }
  | { t: 'op'; v: string };

const isErr = (v: unknown): v is ErrorValue => typeof v === 'object' && v !== null && 'error' in v;

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === ' ' || ch === '\n' || ch === '\t') {
      i++;
      continue;
    }
    if (ch === '"') {
      let s = '';
      i++;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            s += '"';
            i += 2;
            continue;
          }
          break;
        }
        s += src[i++];
      }
      i++;
      out.push({ t: 'str', v: s });
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num && !/^[A-Za-z$]/.test(src.slice(i + num[0].length)) && !/^\d+:/.test(src.slice(i))) {
      out.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const err = /^#(NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A)/.exec(src.slice(i));
    if (err) {
      out.push({ t: 'err', v: err[0] });
      i += err[0].length;
      continue;
    }
    if (src[i] === "'" || /[A-Za-z_\\]/.test(ch) && /^[A-Za-z_\\][\w.]*!/.test(src.slice(i))) {
      // References to other sheets aren't resolved.
      throw new FormulaUnsupported('cross-sheet reference');
    }
    const ref = /^\$?[A-Za-z]{1,3}\$?\d+(:\$?[A-Za-z]{1,3}\$?\d+)?/.exec(src.slice(i));
    if (ref && !/^[\w(]/.test(src.slice(i + ref[0].length))) {
      out.push({ t: 'ref', v: ref[0] });
      i += ref[0].length;
      continue;
    }
    const name = /^[A-Za-z_][\w.]*/.exec(src.slice(i));
    if (name) {
      const up = name[0].toUpperCase();
      if (up === 'TRUE' || up === 'FALSE') out.push({ t: 'bool', v: up === 'TRUE' });
      else out.push({ t: 'name', v: up.replace(/^_XLFN\./, '') });
      i += name[0].length;
      continue;
    }
    const op = /^(<>|<=|>=|[-+*/^&=<>(),%:])/.exec(src.slice(i));
    if (op) {
      out.push({ t: 'op', v: op[0] });
      i += op[0].length;
      continue;
    }
    throw new FormulaUnsupported(`character ${ch}`);
  }
  return out;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

type Node =
  | { k: 'lit'; v: Scalar }
  | { k: 'ref'; r1: CellRef; r2?: CellRef }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'pct'; a: Node }
  | { k: 'fn'; name: string; args: Node[] };

interface CellRef {
  row: number;
  col: number;
  absRow: boolean;
  absCol: boolean;
}

function parseRef(s: string): CellRef {
  const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(s)!;
  return { absCol: !!m[1], col: colIndex(m[2]!), absRow: !!m[3], row: Number(m[4]) - 1 };
}

function parse(tokens: Token[]): Node {
  let p = 0;
  const peek = () => tokens[p];
  const isOp = (v: string) => {
    const t = tokens[p];
    return t?.t === 'op' && t.v === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new FormulaUnsupported(`expected ${v}`);
    p++;
  };

  const binary = (ops: string[], next: () => Node) => (): Node => {
    let a = next();
    while (peek()?.t === 'op' && ops.includes(peek()!.v as string)) {
      const op = (tokens[p++] as { v: string }).v;
      a = { k: 'bin', op, a, b: next() };
    }
    return a;
  };

  const primary = (): Node => {
    const t = tokens[p++];
    if (!t) throw new FormulaUnsupported('unexpected end');
    switch (t.t) {
      case 'num':
        return { k: 'lit', v: t.v };
      case 'str':
        return { k: 'lit', v: t.v };
      case 'bool':
        return { k: 'lit', v: t.v };
      case 'err':
        return { k: 'lit', v: { error: t.v } };
      case 'ref': {
        const [a, b] = t.v.split(':');
        return { k: 'ref', r1: parseRef(a!), r2: b ? parseRef(b) : undefined };
      }
      case 'name': {
        if (!isOp('(')) throw new FormulaUnsupported(`name ${t.v}`);
        p++;
        const args: Node[] = [];
        if (!isOp(')')) {
          for (;;) {
            args.push(comparison());
            if (isOp(',')) {
              p++;
              continue;
            }
            break;
          }
        }
        expect(')');
        return { k: 'fn', name: t.v, args };
      }
      case 'op':
        if (t.v === '(') {
          const e = comparison();
          expect(')');
          return e;
        }
        if (t.v === '-' || t.v === '+') return { k: 'un', op: t.v, a: unary() };
        throw new FormulaUnsupported(`operator ${t.v}`);
    }
  };
  const postfix = (): Node => {
    let a = primary();
    while (isOp('%')) {
      p++;
      a = { k: 'pct', a };
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp('-') || isOp('+')) {
      const op = (tokens[p++] as { v: string }).v;
      return { k: 'un', op, a: unary() };
    }
    return postfix();
  };
  const power = binary(['^'], unary);
  const mult = binary(['*', '/'], power);
  const add = binary(['+', '-'], mult);
  const concat = binary(['&'], add);
  const comparison: () => Node = binary(['=', '<>', '<', '>', '<=', '>='], concat);

  const root = comparison();
  if (p < tokens.length) throw new FormulaUnsupported('trailing tokens');
  return root;
}

const ERR_VALUE: ErrorValue = { error: '#VALUE!' };
const ERR_DIV: ErrorValue = { error: '#DIV/0!' };

function toNumber(v: Scalar): number | ErrorValue {
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isErr(v)) return v;
  const n = Number(v.trim());
  return v.trim() !== '' && Number.isFinite(n) ? n : ERR_VALUE;
}

function toText(v: Scalar): string {
  if (v === null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return String(Number(v.toPrecision(15)));
  if (isErr(v)) return v.error;
  return v;
}

function toBool(v: Scalar): boolean | ErrorValue {
  if (v === null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (isErr(v)) return v;
  const u = v.toUpperCase();
  if (u === 'TRUE') return true;
  if (u === 'FALSE') return false;
  return ERR_VALUE;
}

/** Excel ordering: numbers < text < booleans; text compares case-insensitively; blank acts as 0 or "". */
export function compareValues(a: Scalar, b: Scalar): number {
  const rank = (v: Scalar) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
  if (isErr(a) || isErr(b)) return 0;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (typeof a === 'number') return a - (b as number);
  if (typeof a === 'string') {
    const x = a.toLowerCase();
    const y = (b as string).toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  }
  return Number(a) - Number(b);
}

const scalar = (v: Value): Scalar => (Array.isArray(v) ? (v[0] ?? null) : v);
const flat = (vs: Value[]): Scalar[] => vs.flatMap((v) => (Array.isArray(v) ? v : [v]));

function numericArgs(vs: Value[], direct: Node[]): number[] {
  const out: number[] = [];
  vs.forEach((v, i) => {
    if (Array.isArray(v)) {
      for (const x of v) if (typeof x === 'number') out.push(x);
    } else {
      // Literal arguments count even when they are text numbers or booleans.
      const n = direct[i]?.k === 'ref' ? (typeof v === 'number' ? v : Number.NaN) : toNumber(v);
      if (typeof n === 'number' && !Number.isNaN(n)) out.push(n);
    }
  });
  return out;
}

/** Excel serial → { y, m, d, weekday } (1900 date system). */
function serialParts(serial: number) {
  const ms = Math.round((Math.floor(serial) - 25569) * 86400000);
  const d = new Date(ms);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay() };
}

function matchesCriteria(v: Scalar, criteria: Scalar): boolean {
  let op = '=';
  let target: Scalar = criteria;
  if (typeof criteria === 'string') {
    const m = /^(<>|<=|>=|=|<|>)?(.*)$/.exec(criteria)!;
    op = m[1] ?? '=';
    const rest = m[2]!;
    const n = Number(rest);
    target = rest !== '' && Number.isFinite(n) ? n : rest;
    if (typeof target === 'string' && /[*?]/.test(target) && (op === '=' || op === '<>')) {
      const re = new RegExp(`^${target.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
      const hit = re.test(toText(v));
      return op === '=' ? hit : !hit;
    }
  }
  if (v === null && op === '=' && target === '') return true;
  if (typeof target === 'number' && typeof v !== 'number') return op === '<>';
  const c = compareValues(v, target);
  switch (op) {
    case '<>':
      return c !== 0;
    case '<':
      return c < 0;
    case '>':
      return c > 0;
    case '<=':
      return c <= 0;
    case '>=':
      return c >= 0;
    default:
      return c === 0;
  }
}

function evaluate(node: Node, ctx: FormulaContext): Value {
  switch (node.k) {
    case 'lit':
      return node.v;
    case 'ref': {
      const at = (r: CellRef) => ({
        row: r.absRow ? r.row : r.row + ctx.row - ctx.baseRow,
        col: r.absCol ? r.col : r.col + ctx.col - ctx.baseCol,
      });
      const a = at(node.r1);
      if (!node.r2) return a.row < 0 || a.col < 0 ? { error: '#REF!' } : ctx.value(a.row, a.col);
      const b = at(node.r2);
      const out: Scalar[] = [];
      const rows = Math.abs(b.row - a.row) + 1;
      const cols = Math.abs(b.col - a.col) + 1;
      if (rows * cols > 100_000) throw new FormulaUnsupported('range too large');
      for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r++) {
        for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c++) out.push(ctx.value(r, c));
      }
      return out;
    }
    case 'un': {
      const n = toNumber(scalar(evaluate(node.a, ctx)));
      return isErr(n) ? n : node.op === '-' ? -n : n;
    }
    case 'pct': {
      const n = toNumber(scalar(evaluate(node.a, ctx)));
      return isErr(n) ? n : n / 100;
    }
    case 'bin': {
      const a = scalar(evaluate(node.a, ctx));
      const b = scalar(evaluate(node.b, ctx));
      if (isErr(a)) return a;
      if (isErr(b)) return b;
      switch (node.op) {
        case '&':
          return toText(a) + toText(b);
        case '=':
          return compareValues(a, b) === 0;
        case '<>':
          return compareValues(a, b) !== 0;
        case '<':
          return compareValues(a, b) < 0;
        case '>':
          return compareValues(a, b) > 0;
        case '<=':
          return compareValues(a, b) <= 0;
        case '>=':
          return compareValues(a, b) >= 0;
      }
      const x = toNumber(a);
      const y = toNumber(b);
      if (isErr(x)) return x;
      if (isErr(y)) return y;
      switch (node.op) {
        case '+':
          return x + y;
        case '-':
          return x - y;
        case '*':
          return x * y;
        case '/':
          return y === 0 ? ERR_DIV : x / y;
        case '^':
          return x ** y;
      }
      throw new FormulaUnsupported(node.op);
    }
    case 'fn':
      return callFunction(node, ctx);
  }
}

function callFunction(node: Extract<Node, { k: 'fn' }>, ctx: FormulaContext): Value {
  const { name, args } = node;
  // Lazily-evaluated functions first.
  if (name === 'IF') {
    const c = toBool(scalar(evaluate(args[0]!, ctx)));
    if (isErr(c)) return c;
    const branch = c ? args[1] : args[2];
    return branch ? evaluate(branch, ctx) : c ? true : false;
  }
  if (name === 'IFERROR') {
    const v = scalar(evaluate(args[0]!, ctx));
    return isErr(v) ? scalar(evaluate(args[1]!, ctx)) : v;
  }
  if (name === 'ROW' || name === 'COLUMN') {
    const target = args[0];
    if (!target) return name === 'ROW' ? ctx.row + 1 : ctx.col + 1;
    if (target.k !== 'ref') throw new FormulaUnsupported(name);
    const r = target.r1;
    return name === 'ROW' ? (r.absRow ? r.row : r.row + ctx.row - ctx.baseRow) + 1 : (r.absCol ? r.col : r.col + ctx.col - ctx.baseCol) + 1;
  }

  const vs = args.map((a) => evaluate(a, ctx));
  const s = (i: number) => scalar(vs[i] ?? null);
  const num = (i: number) => toNumber(s(i));
  const txt = (i: number) => toText(s(i));
  const firstErr = (...xs: unknown[]) => xs.find(isErr) as ErrorValue | undefined;

  switch (name) {
    case 'AND':
    case 'OR': {
      const bools = flat(vs).filter((v) => v !== null && typeof v !== 'string').map(toBool);
      const e = firstErr(...bools);
      if (e) return e;
      return name === 'AND' ? bools.every(Boolean) : bools.some(Boolean);
    }
    case 'NOT': {
      const b = toBool(s(0));
      return isErr(b) ? b : !b;
    }
    case 'TRUE':
      return true;
    case 'FALSE':
      return false;
    case 'ISBLANK':
      return s(0) === null;
    case 'ISNUMBER':
      return typeof s(0) === 'number';
    case 'ISTEXT':
      return typeof s(0) === 'string';
    case 'ISNONTEXT':
      return typeof s(0) !== 'string';
    case 'ISLOGICAL':
      return typeof s(0) === 'boolean';
    case 'ISERROR':
      return isErr(s(0));
    case 'ISERR':
      return isErr(s(0)) && (s(0) as ErrorValue).error !== '#N/A';
    case 'ISNA':
      return isErr(s(0)) && (s(0) as ErrorValue).error === '#N/A';
    case 'ISEVEN':
    case 'ISODD': {
      const n = num(0);
      if (isErr(n)) return n;
      const even = Math.trunc(n) % 2 === 0;
      return name === 'ISEVEN' ? even : !even;
    }
    case 'MOD': {
      const a = num(0);
      const b = num(1);
      const e = firstErr(a, b);
      if (e) return e;
      if (b === 0) return ERR_DIV;
      return (a as number) - (b as number) * Math.floor((a as number) / (b as number));
    }
    case 'ABS':
    case 'INT': {
      const n = num(0);
      if (isErr(n)) return n;
      return name === 'ABS' ? Math.abs(n) : Math.floor(n);
    }
    case 'ROUND':
    case 'ROUNDUP':
    case 'ROUNDDOWN': {
      const n = num(0);
      const d = args[1] ? num(1) : 0;
      const e = firstErr(n, d);
      if (e) return e;
      const f = 10 ** (d as number);
      const x = (n as number) * f;
      const r = name === 'ROUND' ? Math.sign(x) * Math.round(Math.abs(x)) : name === 'ROUNDUP' ? Math.sign(x) * Math.ceil(Math.abs(x)) : Math.trunc(x);
      return r / f;
    }
    case 'SUM':
    case 'AVERAGE':
    case 'MAX':
    case 'MIN':
    case 'COUNT': {
      // An error in an argument or a range is the result (COUNT skips them).
      if (name !== 'COUNT') for (const v of vs) {
        const e = Array.isArray(v) ? v.find(isErr) : isErr(v) ? v : undefined;
        if (e) return e as ErrorValue;
      }
      const ns = numericArgs(vs, args);
      if (name === 'SUM') return ns.reduce((a, b) => a + b, 0);
      if (name === 'COUNT') return ns.length;
      if (name === 'AVERAGE') return ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : ERR_DIV;
      if (!ns.length) return 0;
      return name === 'MAX' ? Math.max(...ns) : Math.min(...ns);
    }
    case 'COUNTA':
      return flat(vs).filter((v) => v !== null).length;
    case 'COUNTBLANK':
      return flat(vs).filter((v) => v === null || v === '').length;
    case 'COUNTIF': {
      const range = Array.isArray(vs[0]) ? vs[0] : [s(0)];
      const crit = s(1);
      return range.filter((v) => matchesCriteria(v, crit)).length;
    }
    case 'LEN':
      return txt(0).length;
    case 'LEFT':
    case 'RIGHT': {
      const n = args[1] ? num(1) : 1;
      if (isErr(n)) return n;
      const t = txt(0);
      return name === 'LEFT' ? t.slice(0, n) : n ? t.slice(-n) : '';
    }
    case 'MID': {
      const start = num(1);
      const len = num(2);
      const e = firstErr(start, len);
      if (e) return e;
      return txt(0).substr((start as number) - 1, len as number);
    }
    case 'UPPER':
      return txt(0).toUpperCase();
    case 'LOWER':
      return txt(0).toLowerCase();
    case 'TRIM':
      return txt(0).trim().replace(/ +/g, ' ');
    case 'EXACT':
      return txt(0) === txt(1);
    case 'SEARCH':
    case 'FIND': {
      const needle = txt(0);
      const hay = txt(1);
      const i = name === 'SEARCH' ? hay.toLowerCase().indexOf(needle.toLowerCase()) : hay.indexOf(needle);
      return i < 0 ? ERR_VALUE : i + 1;
    }
    case 'VALUE':
      return num(0);
    case 'TODAY':
      return ctx.today;
    case 'NOW':
      return ctx.today;
    case 'YEAR':
    case 'MONTH':
    case 'DAY':
    case 'WEEKDAY': {
      const n = num(0);
      if (isErr(n)) return n;
      const p = serialParts(n);
      if (name === 'YEAR') return p.y;
      if (name === 'MONTH') return p.m;
      if (name === 'DAY') return p.d;
      const type = args[1] ? num(1) : 1;
      if (type === 2) return ((p.wd + 6) % 7) + 1;
      if (type === 3) return (p.wd + 6) % 7;
      return p.wd + 1;
    }
    default:
      throw new FormulaUnsupported(`function ${name}`);
  }
}

const compiled = new Map<string, Node>();

/** Evaluate `formula` (without the leading "=") for one cell. Throws `FormulaUnsupported`. */
export function evaluateFormula(formula: string, ctx: FormulaContext): Scalar {
  let node = compiled.get(formula);
  if (!node) {
    node = parse(tokenize(formula.replace(/^=/, '')));
    if (compiled.size > 5000) compiled.clear();
    compiled.set(formula, node);
  }
  return scalar(evaluate(node, ctx));
}

export function isErrorValue(v: unknown): v is ErrorValue {
  return isErr(v);
}

export { toBool as formulaToBool, toNumber as formulaToNumber };
