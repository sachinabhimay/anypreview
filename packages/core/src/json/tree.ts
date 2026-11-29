/**
 * A JSON document as a flat table of nodes in document order (preorder), held in typed arrays.
 * Compared with the parsed value this copies from a worker quickly and lets a viewer list rows
 * without recursion: a node's children follow it, and `end[i]` is the index after its subtree.
 */

/** Node kinds, as stored in `JsonTree.kind`. */
export const JSON_KINDS = ['null', 'boolean', 'number', 'string', 'array', 'object'] as const;
export type JsonKind = (typeof JSON_KINDS)[number];

export interface JsonTree {
  count: number;
  /** Index into JSON_KINDS. */
  kind: Uint8Array;
  depth: Uint32Array;
  /** Index just after the node's subtree (its next sibling, or its parent's end). */
  end: Uint32Array;
  /** Number of children (arrays and objects). */
  size: Uint32Array;
  /** 1 for the last child of its parent (no trailing comma), and for the root. */
  last: Uint8Array;
  /**
   * Every node's member name (object members) and primitive value as JSON text (strings quoted and
   * escaped), packed into one string: one string copies and stores far more cheaply than hundreds
   * of thousands. Read them with `jsonKey` and `jsonText`.
   */
  strings: string;
  /** Per node: start of its key, start of its text, and the end of its text, in `strings`. */
  keyAt: Uint32Array;
  textAt: Uint32Array;
  textEnd: Uint32Array;
}

/** Member name of node `i`, if it is an object member. */
export function jsonKey(tree: JsonTree, i: number): string | undefined {
  const a = tree.keyAt[i]!;
  const b = tree.textAt[i]!;
  // A key is stored with a leading marker so the empty key "" differs from "no key".
  return a === b ? undefined : tree.strings.slice(a + 1, b);
}

/** Node `i` as JSON text if it is a primitive (strings quoted and escaped). */
export function jsonText(tree: JsonTree, i: number): string | undefined {
  const a = tree.textAt[i]!;
  const b = tree.textEnd[i]!;
  return a === b ? undefined : tree.strings.slice(a, b);
}

const KIND = { null: 0, boolean: 1, number: 2, string: 3, array: 4, object: 5 } as const;

/** Flatten a parsed JSON value (iteratively, so deep nesting cannot overflow the stack). */
export function jsonTree(value: unknown): JsonTree {
  const kind: number[] = [];
  const depth: number[] = [];
  const end: number[] = [];
  const size: number[] = [];
  const last: number[] = [];
  // Strings are gathered in chunks and joined once at the end.
  const parts: string[] = [];
  let length = 0;
  const keyAt: number[] = [];
  const textAt: number[] = [];
  const textEnd: number[] = [];
  const put = (str: string) => {
    parts.push(str);
    length += str.length;
  };
  interface Frame {
    i: number;
    value: unknown[] | Record<string, unknown>;
    keys?: string[];
    pos: number;
    len: number;
    lastChild: number;
  }
  const stack: Frame[] = [];

  const add = (v: unknown, k: string | undefined, d: number): void => {
    const i = kind.length;
    depth.push(d);
    last.push(0);
    keyAt.push(length);
    if (k !== undefined) put(`:${k}`);
    textAt.push(length);
    if (v !== null && typeof v === 'object') {
      const isArray = Array.isArray(v);
      const keys = isArray ? undefined : Object.keys(v);
      const len = isArray ? v.length : keys!.length;
      kind.push(isArray ? KIND.array : KIND.object);
      size.push(len);
      textEnd.push(length);
      end.push(0);
      stack.push({ i, value: v as unknown[] | Record<string, unknown>, keys, pos: 0, len, lastChild: -1 });
      return;
    }
    const t = typeof v;
    kind.push(v === null ? KIND.null : t === 'boolean' ? KIND.boolean : t === 'number' ? KIND.number : KIND.string);
    size.push(0);
    put(t === 'string' ? JSON.stringify(v) : String(v));
    textEnd.push(length);
    end.push(i + 1);
  };

  add(value, undefined, 0);
  while (stack.length) {
    const f = stack[stack.length - 1]!;
    if (f.pos < f.len) {
      const k = f.keys?.[f.pos];
      const child = k !== undefined ? (f.value as Record<string, unknown>)[k] : (f.value as unknown[])[f.pos];
      f.pos++;
      f.lastChild = kind.length;
      add(child, k, depth[f.i]! + 1);
    } else {
      end[f.i] = kind.length;
      if (f.lastChild >= 0) last[f.lastChild] = 1;
      stack.pop();
    }
  }
  last[0] = 1;
  return {
    count: kind.length,
    kind: Uint8Array.from(kind),
    depth: Uint32Array.from(depth),
    end: Uint32Array.from(end),
    size: Uint32Array.from(size),
    last: Uint8Array.from(last),
    strings: parts.join(''),
    keyAt: Uint32Array.from(keyAt),
    textAt: Uint32Array.from(textAt),
    textEnd: Uint32Array.from(textEnd),
  };
}

/** Parse JSON text into a flat tree. Throws a SyntaxError for invalid JSON. */
export function parseJsonTree(json: string): JsonTree {
  return jsonTree(JSON.parse(json));
}

/** The document pretty-printed, as `JSON.stringify(value, null, indent)` would write it. */
export function jsonTreeToText(tree: JsonTree, indent = 2): string {
  const out: string[] = [];
  const pad = (d: number) => ' '.repeat(d * indent);
  // Closing brackets owed, innermost last: [node index, depth].
  const closers: Array<[number, number]> = [];
  for (let i = 0; i < tree.count; i++) {
    const k = jsonKey(tree, i);
    const d = tree.depth[i]!;
    const head = `${pad(d)}${k !== undefined ? `${JSON.stringify(k)}: ` : ''}`;
    const kind = tree.kind[i]!;
    const comma = tree.last[i] ? '' : ',';
    if (kind === KIND.array || kind === KIND.object) {
      const [open, close] = kind === KIND.array ? ['[', ']'] : ['{', '}'];
      if (!tree.size[i]) out.push(`${head}${open}${close}${comma}`);
      else {
        out.push(`${head}${open}`);
        closers.push([i, d]);
      }
    } else out.push(`${head}${jsonText(tree, i)}${comma}`);
    // Close every container whose subtree ends here.
    while (closers.length && tree.end[closers[closers.length - 1]![0]] === i + 1) {
      const [c, cd] = closers.pop()!;
      out.push(`${pad(cd)}${tree.kind[c] === KIND.array ? ']' : '}'}${tree.last[c] ? '' : ','}`);
    }
  }
  return out.join('\n');
}
