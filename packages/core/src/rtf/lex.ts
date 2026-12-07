/**
 * RTF lexer: turns the bytes of an RTF file into a tree of groups, control words, text and hex
 * bytes. Text is kept as raw bytes (one char per byte) because its code page is only known while
 * the document is read (it depends on the current font).
 */

export type RtfNode = RtfGroup | RtfWord | RtfText | RtfHex | RtfBin;

export interface RtfGroup {
  k: 'g';
  items: RtfNode[];
}

/** A control word (`\b0`, `\fs24`) or a control symbol (`\~`, `\*`), with its numeric parameter. */
export interface RtfWord {
  k: 'w';
  name: string;
  param?: number;
}

/** Literal text, one char per byte (latin1). */
export interface RtfText {
  k: 't';
  s: string;
}

/** A `\'hh` byte. */
export interface RtfHex {
  k: 'x';
  b: number;
}

/** Raw bytes after `\binN`. */
export interface RtfBin {
  k: 'b';
  data: Uint8Array;
}

/** Groups nested deeper than this are dropped (no real document comes close; stops stack abuse). */
export const MAX_DEPTH = 256;

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const hexValue = (c: number) => (isDigit(c) ? c - 0x30 : c >= 0x61 && c <= 0x66 ? c - 0x57 : c >= 0x41 && c <= 0x46 ? c - 0x37 : -1);

/** Read the whole file into its outermost group (the `{\rtf1 …}` one, or a synthetic root). */
export function lexRtf(bytes: Uint8Array): RtfGroup {
  const root: RtfGroup = { k: 'g', items: [] };
  const stack: RtfGroup[] = [root];
  let skipDepth = 0; // > 0 while inside groups past MAX_DEPTH
  let text = '';
  const top = () => stack[stack.length - 1]!;
  const flush = () => {
    if (text) {
      if (!skipDepth) top().items.push({ k: 't', s: text });
      text = '';
    }
  };
  const push = (node: RtfNode) => {
    flush();
    if (!skipDepth) top().items.push(node);
  };
  const n = bytes.length;
  let i = 0;
  while (i < n) {
    const c = bytes[i]!;
    if (c === 0x7b) {
      // {
      flush();
      i++;
      if (skipDepth || stack.length > MAX_DEPTH) {
        skipDepth++;
        continue;
      }
      const g: RtfGroup = { k: 'g', items: [] };
      top().items.push(g);
      stack.push(g);
    } else if (c === 0x7d) {
      // }
      flush();
      i++;
      if (skipDepth) skipDepth--;
      else if (stack.length > 1) stack.pop();
    } else if (c === 0x5c) {
      // backslash
      i++;
      if (i >= n) break;
      const d = bytes[i]!;
      if (isLetter(d)) {
        let j = i;
        while (j < n && j - i < 32 && isLetter(bytes[j]!)) j++;
        const name = String.fromCharCode(...bytes.subarray(i, j));
        let param: number | undefined;
        let k = j;
        const neg = bytes[k] === 0x2d && isDigit(bytes[k + 1] ?? 0);
        if (neg) k++;
        if (isDigit(bytes[k] ?? 0)) {
          let v = 0;
          let digits = 0;
          while (k < n && isDigit(bytes[k]!)) {
            if (digits < 10) v = v * 10 + (bytes[k]! - 0x30);
            digits++;
            k++;
          }
          param = neg ? -v : v;
        } else k = j;
        if (bytes[k] === 0x20) k++; // the delimiting space belongs to the control word
        i = k;
        if (name === 'bin' && param !== undefined && param > 0) {
          const len = Math.min(param, n - i);
          push({ k: 'b', data: bytes.subarray(i, i + len) });
          i += len;
        } else push({ k: 'w', name, param });
      } else if (d === 0x27) {
        // \'hh
        const h1 = hexValue(bytes[i + 1] ?? 0);
        const h2 = hexValue(bytes[i + 2] ?? 0);
        if (h1 >= 0 && h2 >= 0) {
          push({ k: 'x', b: h1 * 16 + h2 });
          i += 3;
        } else i++;
      } else if (d === 0x0d || d === 0x0a) {
        // A backslash before a line break is a paragraph mark.
        push({ k: 'w', name: 'par' });
        i++;
      } else {
        // Control symbol: \{ \} \\ are literal text, the rest are words named by the symbol.
        if (d === 0x7b || d === 0x7d || d === 0x5c) text += String.fromCharCode(d);
        else push({ k: 'w', name: String.fromCharCode(d) });
        i++;
      }
    } else if (c === 0x0d || c === 0x0a) {
      i++; // line breaks in the file are not text
    } else if (c === 0x09) {
      // A literal tab is a tab (Cocoa writes them in list markers).
      push({ k: 'w', name: 'tab' });
      i++;
    } else if (c === 0) {
      i++;
    } else {
      let j = i;
      while (j < n) {
        const b = bytes[j]!;
        if (b === 0x7b || b === 0x7d || b === 0x5c || b === 0x0d || b === 0x0a || b === 0x09 || b === 0) break;
        j++;
      }
      // Chunked to stay under the argument limit of String.fromCharCode.
      for (let s = i; s < j; s += 8192) text += String.fromCharCode(...bytes.subarray(s, Math.min(j, s + 8192)));
      i = j;
    }
  }
  flush();
  // The document is the first group; anything else at top level is noise.
  const first = root.items.find((x): x is RtfGroup => x.k === 'g');
  return first ?? root;
}
