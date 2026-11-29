/**
 * ODF enhanced geometry (draw:enhanced-geometry): the formula-driven paths behind LibreOffice's
 * custom shapes. Equations are evaluated, then draw:enhanced-path is turned into SVG path data in
 * the shape's own box.
 */
import type { GeometryPath } from '../pptx/types';
import { attr, elements, type XmlElement } from '../xml/parse';

type Env = { w: number; h: number; vb: [number, number, number, number]; mods: number[]; eq: (i: number) => number };

/** A tiny expression evaluator for draw:equation formulas. */
function evaluate(src: string, env: Env): number {
  const tokens = src.match(/\?f\d+|\$\d+|[A-Za-z]+|\d*\.?\d+(?:[eE][-+]?\d+)?|[-+*/(),]/g) ?? [];
  let p = 0;
  const peek = () => tokens[p];
  const next = () => tokens[p++];
  const primary = (): number => {
    const t = next();
    if (t === undefined) return 0;
    if (t === '(') {
      const v = expr();
      next();
      return v;
    }
    if (t === '-') return -primary();
    if (t === '+') return primary();
    if (t.startsWith('?f')) return env.eq(Number(t.slice(2)));
    if (t.startsWith('$')) return env.mods[Number(t.slice(1))] ?? 0;
    if (/^[\d.]/.test(t)) return Number(t);
    const [l, tp, vw, vh] = env.vb;
    const vars: Record<string, number> = {
      pi: Math.PI, left: l, top: tp, right: l + vw, bottom: tp + vh, width: vw, height: vh,
      logwidth: vw, logheight: vh, xstretch: 0, ystretch: 0, hasstroke: 1, hasfill: 1, logleft: l, logtop: tp,
    };
    if (t in vars && peek() !== '(') return vars[t]!;
    // Function call.
    next();
    const args: number[] = [];
    if (peek() !== ')') {
      for (;;) {
        args.push(expr());
        if (peek() === ',') {
          next();
          continue;
        }
        break;
      }
    }
    next();
    const [a = 0, b = 0, c = 0] = args;
    switch (t) {
      case 'abs':
        return Math.abs(a);
      case 'sqrt':
        return Math.sqrt(Math.max(0, a));
      case 'sin':
        return Math.sin(a);
      case 'cos':
        return Math.cos(a);
      case 'tan':
        return Math.tan(a);
      case 'atan':
        return Math.atan(a);
      case 'atan2':
        return Math.atan2(a, b);
      case 'min':
        return Math.min(a, b);
      case 'max':
        return Math.max(a, b);
      case 'if':
        return a > 0 ? b : c;
      default:
        return 0;
    }
  };
  const term = (): number => {
    let v = primary();
    while (peek() === '*' || peek() === '/') {
      const op = next();
      const r = primary();
      v = op === '*' ? v * r : r === 0 ? 0 : v / r;
    }
    return v;
  };
  const expr = (): number => {
    let v = term();
    while (peek() === '+' || peek() === '-') {
      const op = next();
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = expr();
  return Number.isFinite(v) ? v : 0;
}

/** Evaluate an enhanced geometry for a w×h box; undefined if it has no usable path. */
export function enhancedGeometry(geom: XmlElement, w: number, h: number): GeometryPath[] | undefined {
  const pathSrc = attr(geom, 'enhanced-path');
  if (!pathSrc) return undefined;
  const vbAttr = (attr(geom, 'viewBox') ?? `0 0 ${w} ${h}`).split(/\s+/).map(Number);
  const vb: [number, number, number, number] = [vbAttr[0] ?? 0, vbAttr[1] ?? 0, vbAttr[2] || 1, vbAttr[3] || 1];
  const mods = (attr(geom, 'modifiers') ?? '').trim().split(/\s+/).filter(Boolean).map(Number);
  const formulas = elements(geom, 'equation').map((e) => attr(e, 'formula') ?? '0');
  const cache = new Map<number, number>();
  const stack = new Set<number>();
  const env: Env = {
    w,
    h,
    vb,
    mods,
    eq: (i) => {
      if (cache.has(i)) return cache.get(i)!;
      if (stack.has(i) || !formulas[i]) return 0;
      stack.add(i);
      const v = evaluate(formulas[i]!, env);
      stack.delete(i);
      cache.set(i, v);
      return v;
    },
  };
  const sx = w / vb[2];
  const sy = h / vb[3];
  const X = (v: number) => (v - vb[0]) * sx;
  const Y = (v: number) => (v - vb[1]) * sy;
  const f = (n: number) => Math.round(n * 100) / 100;

  // Tokenise: commands are letters; parameters are numbers, ?fN or $N.
  const tokens = pathSrc.match(/[A-Za-z]|\?f\d+|\$\d+|-?\d*\.?\d+(?:[eE][-+]?\d+)?/g) ?? [];
  const isCmd = (t: string | undefined) => !!t && /^[A-Za-z]$/.test(t);
  const val = (t: string) => (t.startsWith('?f') ? env.eq(Number(t.slice(2))) : t.startsWith('$') ? (mods[Number(t.slice(1))] ?? 0) : Number(t));

  const out: GeometryPath[] = [];
  let d = '';
  let fill = true;
  let stroke = true;
  let cur: [number, number] = [0, 0];
  let start: [number, number] = [0, 0];
  const flush = () => {
    if (d.trim()) out.push({ d: d.trim(), fill, stroke });
    d = '';
    fill = true;
    stroke = true;
  };
  /** Point on the ellipse inscribed in a box at angle (radians, from the centre's x axis, y down). */
  const arcTo = (l: number, t: number, r: number, b: number, from: [number, number], to: [number, number], clockwise: boolean, moveFirst: boolean) => {
    const cx = (l + r) / 2;
    const cy = (t + b) / 2;
    const rx = Math.abs(r - l) / 2 || 1e-6;
    const ry = Math.abs(b - t) / 2 || 1e-6;
    const a0 = Math.atan2((from[1] - cy) / ry, (from[0] - cx) / rx);
    let a1 = Math.atan2((to[1] - cy) / ry, (to[0] - cx) / rx);
    if (clockwise) {
      while (a1 <= a0) a1 += Math.PI * 2;
    } else {
      while (a1 >= a0) a1 -= Math.PI * 2;
    }
    const s: [number, number] = [cx + rx * Math.cos(a0), cy + ry * Math.sin(a0)];
    const e: [number, number] = [cx + rx * Math.cos(a1), cy + ry * Math.sin(a1)];
    d += `${moveFirst || !d.trim() ? ` M${f(X(s[0]))} ${f(Y(s[1]))}` : ` L${f(X(s[0]))} ${f(Y(s[1]))}`} A${f(rx * sx)} ${f(ry * sy)} 0 ${Math.abs(a1 - a0) > Math.PI ? 1 : 0} ${clockwise ? 1 : 0} ${f(X(e[0]))} ${f(Y(e[1]))}`;
    cur = e;
  };

  let cmd = 'M';
  for (let i = 0; i < tokens.length; ) {
    if (isCmd(tokens[i])) cmd = tokens[i++]!;
    const take = (n: number) => {
      const vals: number[] = [];
      for (let k = 0; k < n; k++) {
        const t = tokens[i];
        if (t === undefined || isCmd(t)) return undefined;
        vals.push(val(t));
        i++;
      }
      return vals;
    };
    switch (cmd) {
      case 'M':
      case 'L': {
        const v = take(2);
        if (!v) break;
        cur = [v[0]!, v[1]!];
        if (cmd === 'M') start = cur;
        d += ` ${cmd}${f(X(v[0]!))} ${f(Y(v[1]!))}`;
        if (cmd === 'M') cmd = 'L';
        continue;
      }
      case 'C': {
        const v = take(6);
        if (!v) break;
        cur = [v[4]!, v[5]!];
        d += ` C${f(X(v[0]!))} ${f(Y(v[1]!))} ${f(X(v[2]!))} ${f(Y(v[3]!))} ${f(X(v[4]!))} ${f(Y(v[5]!))}`;
        continue;
      }
      case 'Q': {
        const v = take(4);
        if (!v) break;
        cur = [v[2]!, v[3]!];
        d += ` Q${f(X(v[0]!))} ${f(Y(v[1]!))} ${f(X(v[2]!))} ${f(Y(v[3]!))}`;
        continue;
      }
      case 'Z':
        d += ' Z';
        cur = start;
        break;
      case 'N':
        flush();
        break;
      case 'F':
        fill = false;
        break;
      case 'S':
        stroke = false;
        break;
      case 'T':
      case 'U': {
        // angle-ellipse(to): centre, radii, start and end angles in degrees (counter-clockwise).
        const v = take(6);
        if (!v) break;
        const [cx, cy, rx, ry, s0, s1] = v as [number, number, number, number, number, number];
        const a0 = (-s0 * Math.PI) / 180;
        let a1 = (-s1 * Math.PI) / 180;
        if (Math.abs(s1 - s0) >= 360 || s0 === s1) a1 = a0 - Math.PI * 2 + 1e-6;
        const n = Math.max(8, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 18)));
        for (let k = 0; k <= n; k++) {
          const a = a0 + ((a1 - a0) * k) / n;
          const px = cx + rx * Math.cos(a);
          const py = cy + ry * Math.sin(a);
          d += ` ${k === 0 ? (cmd === 'U' || !d.trim() ? 'M' : 'L') : 'L'}${f(X(px))} ${f(Y(py))}`;
          cur = [px, py];
        }
        if (cmd === 'U') start = [cx + rx * Math.cos(a0), cy + ry * Math.sin(a0)];
        continue;
      }
      case 'A': // arcto counter-clockwise
      case 'B': // arc counter-clockwise (move first)
      case 'W': // clockwise arcto
      case 'V': {
        // clockwise arc
        const v = take(8);
        if (!v) break;
        arcTo(v[0]!, v[1]!, v[2]!, v[3]!, [v[4]!, v[5]!], [v[6]!, v[7]!], cmd === 'W' || cmd === 'V', cmd === 'B' || cmd === 'V');
        continue;
      }
      case 'X':
      case 'Y': {
        // elliptical quadrant: X starts horizontally, Y vertically; alternates.
        let horizontal = cmd === 'X';
        let any = false;
        for (;;) {
          const v = take(2);
          if (!v) break;
          any = true;
          const [ex, ey] = v as [number, number];
          const rx = Math.abs(ex - cur[0]);
          const ry = Math.abs(ey - cur[1]);
          // Sweep flag: (starts horizontal ⇔ moves right) ⇔ moves down.
          const sweep = (horizontal === (ex > cur[0])) === (ey > cur[1]) ? 1 : 0;
          d += ` A${f(rx * sx)} ${f(ry * sy)} 0 0 ${sweep} ${f(X(ex))} ${f(Y(ey))}`;
          cur = [ex, ey];
          horizontal = !horizontal;
        }
        if (any) continue;
        break;
      }
      default:
        break;
    }
    if (i < tokens.length && !isCmd(tokens[i])) i++; // skip a stray parameter
  }
  flush();
  return out.length ? out : undefined;
}
