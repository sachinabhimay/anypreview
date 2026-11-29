/**
 * Jupyter notebooks (.ipynb, nbformat 4 and the older 3). The model keeps each cell's source and
 * its stored outputs as MIME bundles; nothing is executed.
 */

export interface Notebook {
  /** Language of code cells, e.g. "python". */
  language: string;
  nbformat: number;
  cells: NotebookCell[];
}

export type NotebookCell =
  | { type: 'markdown'; source: string; attachments?: Record<string, MimeBundle> }
  | { type: 'raw'; source: string }
  | { type: 'code'; source: string; executionCount?: number; outputs: NotebookOutput[] };

/** MIME type → content (text, or base64 for binary images). */
export type MimeBundle = Record<string, string>;

export type NotebookOutput =
  | { type: 'stream'; name: 'stdout' | 'stderr'; text: string }
  | { type: 'data'; data: MimeBundle; executionCount?: number }
  | { type: 'error'; ename: string; evalue: string; traceback: string[] };

/** nbformat stores multi-line strings as arrays of lines. */
const joinText = (v: unknown): string => (Array.isArray(v) ? v.join('') : typeof v === 'string' ? v : '');

function bundle(v: unknown): MimeBundle {
  const out: MimeBundle = {};
  if (!v || typeof v !== 'object') return out;
  for (const [mime, content] of Object.entries(v as Record<string, unknown>)) {
    // JSON outputs (application/json, vnd.*+json) are objects; keep them as text.
    out[mime] = typeof content === 'string' || Array.isArray(content) ? joinText(content) : JSON.stringify(content, null, 2);
  }
  return out;
}

function output(o: Record<string, unknown>): NotebookOutput | undefined {
  const type = o.output_type;
  if (type === 'stream') return { type: 'stream', name: o.name === 'stderr' ? 'stderr' : 'stdout', text: joinText(o.text) };
  if (type === 'execute_result' || type === 'display_data' || type === 'pyout' || type === 'display') {
    // nbformat 3 put MIME types at the top level with short names ("png", "text", "html").
    const data = o.data ? bundle(o.data) : bundle(v3Bundle(o));
    return { type: 'data', data, executionCount: typeof o.execution_count === 'number' ? o.execution_count : undefined };
  }
  if (type === 'error' || type === 'pyerr') {
    return { type: 'error', ename: String(o.ename ?? 'Error'), evalue: String(o.evalue ?? ''), traceback: Array.isArray(o.traceback) ? o.traceback.map(String) : [] };
  }
  return undefined;
}

const V3_MIME: Record<string, string> = { text: 'text/plain', html: 'text/html', png: 'image/png', jpeg: 'image/jpeg', svg: 'image/svg+xml', latex: 'text/latex', json: 'application/json', javascript: 'application/javascript' };
function v3Bundle(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, mime] of Object.entries(V3_MIME)) if (k in o) out[mime] = o[k];
  return out;
}

function cell(c: Record<string, unknown>, v3: boolean): NotebookCell | undefined {
  const source = joinText(v3 && c.cell_type === 'code' ? c.input : c.source);
  switch (c.cell_type) {
    case 'markdown':
      return { type: 'markdown', source, attachments: c.attachments ? Object.fromEntries(Object.entries(c.attachments as Record<string, unknown>).map(([k, b]) => [k, bundle(b)])) : undefined };
    case 'heading': // nbformat 3
      return { type: 'markdown', source: `${'#'.repeat(Number(c.level) || 1)} ${source}` };
    case 'raw':
      return { type: 'raw', source };
    case 'code': {
      const count = v3 ? c.prompt_number : c.execution_count;
      return {
        type: 'code',
        source,
        executionCount: typeof count === 'number' ? count : undefined,
        outputs: (Array.isArray(c.outputs) ? c.outputs : []).map((o) => output(o as Record<string, unknown>)).filter((o): o is NotebookOutput => !!o),
      };
    }
    default:
      return undefined;
  }
}

export function parseNotebook(text: string): Notebook {
  const json = JSON.parse(text) as Record<string, unknown>;
  const nbformat = Number(json.nbformat ?? 4);
  const meta = (json.metadata ?? {}) as Record<string, Record<string, unknown> | undefined>;
  const language = String(meta.language_info?.name ?? meta.kernelspec?.language ?? 'python');
  const v3 = nbformat < 4;
  const raw = v3 ? ((json.worksheets as Array<{ cells?: unknown[] }> | undefined)?.flatMap((w) => w.cells ?? []) ?? []) : ((json.cells as unknown[]) ?? []);
  if (!Array.isArray(raw)) throw new Error('This notebook has no cells.');
  return { language, nbformat, cells: raw.map((c) => cell(c as Record<string, unknown>, v3)).filter((c): c is NotebookCell => !!c) };
}

/** Plain text from ANSI-coloured output, plus colour spans (SGR codes 30–37, 90–97, bold). */
export interface AnsiSpan {
  text: string;
  color?: string;
  bold?: boolean;
}

const ANSI_COLORS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

export function parseAnsi(text: string): AnsiSpan[] {
  const out: AnsiSpan[] = [];
  let color: string | undefined;
  let bold = false;
  // eslint-disable-next-line no-control-regex
  const re = /\x1b\[([\d;]*)m/g;
  let last = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index), color, bold: bold || undefined });
    const codes = (m[1] || '0').split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i]!;
      // 256-colour / true-colour (38;5;n, 38;2;r;g;b and the 48 background forms): skip their arguments.
      if (code === 38 || code === 48) {
        i += codes[i + 1] === 5 ? 2 : codes[i + 1] === 2 ? 4 : 0;
        continue;
      }
      if (code === 0) {
        color = undefined;
        bold = false;
      } else if (code === 1) bold = true;
      else if (code === 22) bold = false;
      else if (code >= 30 && code <= 37) color = ANSI_COLORS[code - 30];
      else if (code >= 90 && code <= 97) color = `bright-${ANSI_COLORS[code - 90]}`;
      else if (code === 39) color = undefined;
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ text: text.slice(last), color, bold: bold || undefined });
  // Drop any other escape sequences (cursor moves, 256-colour codes).
  // eslint-disable-next-line no-control-regex
  return out.map((s) => ({ ...s, text: s.text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '') })).filter((s) => s.text);
}
