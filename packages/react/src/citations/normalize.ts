/**
 * Text normalisation for citation matching (CIT-8), applied the same way to the document and to
 * quotes: Unicode NFKC and lower case, any run of whitespace to one space, soft hyphens, zero-width
 * characters and end-of-line hyphenation removed, typographic quotes and dashes folded to plain ones.
 * Each normalised character remembers which source characters it came from.
 */

export interface Normalized {
  text: string;
  /** For each normalised character, where its source starts and ends. */
  from: Int32Array;
  to: Int32Array;
}

const SKIP = /[­᠎​-‍⁠﻿]/u;
const SPACE = /\s/u;
const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;
const FOLD: Record<string, string> = {};
for (const c of '‘’‚‛′‵`´') FOLD[c] = "'";
for (const c of '“”„‟″‶«»') FOLD[c] = '"';
for (const c of '‐‑‒–—―−﹘﹣－') FOLD[c] = '-';
const HYPHENS = new Set(['-', '‐', '‑']);

/** Is the hyphen at `i` breaking a word over a line end ("hyphen-\nation")? Returns where the word goes on, or -1. */
function lineEndHyphen(src: string, i: number, prev: string): number {
  if (!LETTER.test(prev)) return -1;
  let j = i + 1;
  while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j++;
  if (src[j] !== '\n' && src[j] !== '\r') return -1;
  while (j < src.length && SPACE.test(src[j]!)) j++;
  return j < src.length && LETTER.test(src[j]!) ? j : -1;
}

/** Normalises `src[from, to)` into the builder; returns where it stopped (always `to`, or past it to finish a cluster). */
class Builder {
  text = '';
  from = new Int32Array(64);
  to = new Int32Array(64);
  n = 0;
  private last = '';

  private push(s: string, a: number, b: number) {
    for (const ch of s) {
      for (let k = 0; k < ch.length; k++) {
        if (this.n === this.from.length) {
          const f = new Int32Array(this.n * 2);
          f.set(this.from);
          this.from = f;
          const t = new Int32Array(this.n * 2);
          t.set(this.to);
          this.to = t;
        }
        this.from[this.n] = a;
        this.to[this.n] = b;
        this.n++;
      }
      this.text += ch;
      this.last = ch;
    }
  }

  /** Extend the last character's source to `b` (characters that were dropped inside it). */
  private extend(b: number) {
    if (this.n) this.to[this.n - 1] = Math.max(this.to[this.n - 1]!, b);
  }

  run(src: string, i: number, to: number): number {
    while (i < to) {
      const c = src[i]!;
      if (SKIP.test(c)) {
        i++;
        continue;
      }
      if (SPACE.test(c)) {
        let j = i + 1;
        while (j < src.length && (SPACE.test(src[j]!) || SKIP.test(src[j]!))) j++;
        if (this.n && this.last !== ' ') this.push(' ', i, i + 1);
        i = j;
        continue;
      }
      if (HYPHENS.has(c)) {
        const next = lineEndHyphen(src, i, this.last);
        if (next >= 0) {
          this.extend(i);
          i = next;
          continue;
        }
      }
      // A character with the combining marks after it, normalised together.
      let j = i + 1;
      if (c >= '\ud800' && c <= '\udbff' && j < src.length) j++;
      while (j < src.length && MARK.test(src[j]!)) j++;
      const cluster = src.slice(i, j);
      const folded = FOLD[cluster] ?? cluster.normalize('NFKC').toLowerCase();
      // NFKC can turn a character into spaces or typographic ones (e.g. "…" stays dots).
      for (const ch of folded) {
        if (SPACE.test(ch)) {
          if (this.n && this.last !== ' ') this.push(' ', i, j);
        } else this.push(FOLD[ch] ?? ch, i, j);
      }
      i = j;
    }
    return i;
  }

  result(): Normalized {
    // No trailing space.
    let n = this.n;
    let text = this.text;
    if (text.endsWith(' ')) {
      text = text.slice(0, -1);
      n--;
    }
    return { text, from: this.from.slice(0, n), to: this.to.slice(0, n) };
  }
}

/** Normalise a short text (a quote, a prefix) at once. */
export function normalize(src: string): Normalized {
  const b = new Builder();
  b.run(src, 0, src.length);
  return b.result();
}

/** Normalise a long text in pieces, calling `pause` between them (to yield to the browser). */
export async function normalizeLong(src: string, pause: () => Promise<void> | void, chunk = 16384): Promise<Normalized> {
  const b = new Builder();
  let i = 0;
  while (i < src.length) {
    i = b.run(src, i, Math.min(src.length, i + chunk));
    if (i < src.length) await pause();
  }
  return b.result();
}
