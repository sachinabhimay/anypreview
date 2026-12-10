/**
 * Email messages: RFC 5322 / MIME (.eml) and Outlook (.msg, MS-OXMSG). Both produce the same model:
 * headers, an HTML and/or text body, and attachments (inline images carry their Content-ID so the
 * viewer can resolve `cid:` links).
 */
import { readCfb } from '../cfb/reader';

export interface EmailMessage {
  subject?: string;
  from?: string;
  to?: string;
  cc?: string;
  bcc?: string;
  replyTo?: string;
  /** ISO date when it could be parsed, else the raw header. */
  date?: string;
  html?: string;
  text?: string;
  attachments: EmailAttachment[];
}

export interface EmailAttachment {
  name: string;
  mime: string;
  data: Uint8Array;
  /** Content-ID without angle brackets, for inline images referenced as cid:… */
  contentId?: string;
  /** Shown inside the body rather than as a separate file. */
  inline: boolean;
}

// ---------- shared helpers ----------

const latin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function decodeCharset(bytes: Uint8Array, charset: string | undefined): string {
  const label = (charset ?? 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '');
  try {
    return new TextDecoder(label === 'us-ascii' ? 'utf-8' : label).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function base64Bytes(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/]/g, '');
  try {
    return Uint8Array.from(atob(clean + '==='.slice((clean.length + 3) % 4)), (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array(0);
  }
}

function quotedPrintable(s: string): Uint8Array {
  const out: number[] = [];
  const t = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === '=' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) {
      out.push(Number.parseInt(t.slice(i + 1, i + 3), 16));
      i += 2;
    } else out.push(c.charCodeAt(0) & 0xff);
  }
  return new Uint8Array(out);
}

/** RFC 2047 encoded words: =?charset?B|Q?text?= (whitespace between adjacent words is dropped). */
function decodeWords(s: string): string {
  return s
    .replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, '$1')
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([BbQq])\?([^?]*)\?=/g, (_m, cs: string, enc: string, text: string) =>
      decodeCharset(enc.toUpperCase() === 'B' ? base64Bytes(text) : quotedPrintable(text.replace(/_/g, ' ')), cs),
    );
}

function isoDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  // Without a trailing comment such as "(UTC)". Done by hand: a regex here backtracks on long input.
  let text = raw.trimEnd();
  if (text.endsWith(')')) {
    const open = text.lastIndexOf('(');
    if (open >= 0) text = text.slice(0, open);
  }
  const d = new Date(text.trim());
  return Number.isNaN(d.getTime()) ? raw : d.toISOString();
}

// ---------- MIME (.eml) ----------

interface Headers {
  get: (name: string) => string | undefined;
}

function parseHeaders(block: string): Headers {
  const map = new Map<string, string>();
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    if (!map.has(name)) map.set(name, line.slice(i + 1).trim());
  }
  return { get: (n) => map.get(n.toLowerCase()) };
}

/**
 * Split a header at the semicolons that are outside quoted strings, dropping empty pieces. A
 * hand-written scanner, linear in the header's length: a regex with alternatives that overlap
 * backtracks polynomially on crafted headers. An unclosed quote runs to the end of the header.
 */
function splitParams(header: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < header.length; i++) {
    const c = header[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ';') {
      if (i > start) parts.push(header.slice(start, i));
      start = i + 1;
    }
  }
  if (header.length > start) parts.push(header.slice(start));
  return parts;
}

/** "text/html; charset=utf-8; name*=UTF-8''r%C3%A9sum%C3%A9.pdf" → value and parameters (with RFC 2231). */
function parseParams(header: string | undefined): { value: string; params: Map<string, string> } {
  const params = new Map<string, string>();
  if (!header) return { value: '', params };
  const parts = splitParams(header);
  const value = (parts.shift() ?? '').trim().toLowerCase();
  const continued = new Map<string, string[]>();
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    let key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim().replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
    // RFC 2231: name*0*=…; name*1*=… and charset''percent-encoding.
    const m = /^(.+?)\*(\d+)?(\*)?$/.exec(key);
    if (m) {
      key = m[1]!;
      if (m[3] || (!m[2] && key)) {
        const enc = /^([^']*)'[^']*'(.*)$/.exec(val);
        if (enc) val = decodeCharset(toBytes(enc[2]!.replace(/%([0-9A-Fa-f]{2})/g, (_h, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))), enc[1] || 'utf-8');
        else if (m[3]) {
          try {
            val = decodeURIComponent(val);
          } catch {
            /* keep as is */
          }
        }
      }
      const list = continued.get(key) ?? [];
      list[Number(m[2] ?? 0)] = val;
      continued.set(key, list);
      continue;
    }
    params.set(key, decodeWords(val));
  }
  for (const [k, list] of continued) params.set(k, list.join(''));
  return { value, params };
}

interface Part {
  headers: Headers;
  body: string; // latin1 "byte string"
}

function splitHeaderBody(raw: string): Part {
  const m = /\r?\n\r?\n/.exec(raw);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice(m.index + m[0].length) : '';
  // Headers may be raw UTF-8 (RFC 6532); decode them as such when valid.
  let headText = head;
  try {
    headText = new TextDecoder('utf-8', { fatal: true }).decode(toBytes(head));
  } catch {
    /* latin1 */
  }
  return { headers: parseHeaders(headText), body };
}

function partBytes(p: Part): Uint8Array {
  const cte = (p.headers.get('content-transfer-encoding') ?? '').toLowerCase();
  if (cte === 'base64') return base64Bytes(p.body);
  if (cte === 'quoted-printable') return quotedPrintable(p.body);
  return toBytes(p.body);
}

function walk(p: Part, msg: EmailMessage, depth: number) {
  if (depth > 20) return;
  const type = parseParams(p.headers.get('content-type') ?? 'text/plain');
  const disp = parseParams(p.headers.get('content-disposition'));
  const name = disp.params.get('filename') ?? type.params.get('name');

  if (type.value.startsWith('multipart/')) {
    const boundary = type.params.get('boundary');
    if (!boundary) return;
    const delim = `--${boundary}`;
    const chunks = p.body.split(new RegExp(`\\r?\\n?${delim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?[ \\t]*\\r?\\n?`));
    const parts = chunks.slice(1, -1).length ? chunks.slice(1, -1) : chunks.slice(1);
    const children = parts.filter((c) => c.trim()).map(splitHeaderBody);
    if (type.value === 'multipart/alternative') {
      // Richest alternative last; walk all so both html and text are kept when present.
      for (const c of children) walk(c, msg, depth + 1);
      return;
    }
    for (const c of children) walk(c, msg, depth + 1);
    return;
  }

  const isAttachment = disp.value === 'attachment' || (!!name && !type.value.startsWith('text/'));
  if (!isAttachment && type.value === 'text/html' && msg.html === undefined) {
    msg.html = decodeCharset(partBytes(p), type.params.get('charset'));
    return;
  }
  if (!isAttachment && type.value === 'text/plain' && msg.text === undefined) {
    msg.text = decodeCharset(partBytes(p), type.params.get('charset'));
    return;
  }
  const cid = p.headers.get('content-id')?.replace(/^<|>$/g, '');
  const mime = type.value === 'message/rfc822' ? 'message/rfc822' : type.value || 'application/octet-stream';
  msg.attachments.push({
    name: name ?? (mime === 'message/rfc822' ? 'message.eml' : `attachment-${msg.attachments.length + 1}`),
    mime,
    data: partBytes(p),
    contentId: cid,
    inline: !!cid && disp.value !== 'attachment',
  });
}

export function parseEml(bytes: Uint8Array): EmailMessage {
  const top = splitHeaderBody(latin1(bytes));
  const h = top.headers;
  const msg: EmailMessage = {
    subject: decodeWords(h.get('subject') ?? '') || undefined,
    from: decodeWords(h.get('from') ?? '') || undefined,
    to: decodeWords(h.get('to') ?? '') || undefined,
    cc: decodeWords(h.get('cc') ?? '') || undefined,
    bcc: decodeWords(h.get('bcc') ?? '') || undefined,
    replyTo: decodeWords(h.get('reply-to') ?? '') || undefined,
    date: isoDate(h.get('date')),
    attachments: [],
  };
  walk(top, msg, 0);
  return msg;
}

// ---------- Outlook (.msg) ----------

/** Without trailing NUL characters (by hand: `/\0+$/` is quadratic on long runs of NULs). */
function trimNuls(s: string): string {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 0) end--;
  return s.slice(0, end);
}

const utf16 = (b: Uint8Array) => trimNuls(new TextDecoder('utf-16le').decode(b));

/** FILETIME (100 ns ticks since 1601) → ISO string. */
function fileTime(lo: number, hi: number): string | undefined {
  const ms = (hi * 2 ** 32 + lo) / 10000 - 11644473600000;
  const d = new Date(ms);
  return ms > 0 && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined;
}

export function parseMsg(bytes: Uint8Array): EmailMessage {
  const cfb = readCfb(bytes);
  // Top-level fixed-size properties (dates, code page) live in __properties_version1.0.
  const props = new Map<number, [number, number]>();
  const propStream = cfb.streamAt('__properties_version1.0');
  if (propStream) {
    const v = new DataView(propStream.buffer, propStream.byteOffset, propStream.byteLength);
    for (let o = 32; o + 16 <= propStream.length; o += 16) props.set(v.getUint32(o, true), [v.getUint32(o + 8, true), v.getUint32(o + 12, true)]);
  }
  const time = (tag: number) => {
    const p = props.get(tag);
    return p ? fileTime(p[0], p[1]) : undefined;
  };
  // 8-bit strings use the message code page (PR_MESSAGE_CODEPAGE, else PR_INTERNET_CPID).
  const codePage = props.get(0x3ffd0003)?.[0] ?? props.get(0x3fde0003)?.[0];
  const ansi = codePage === 65001 ? 'utf-8' : codePage && codePage !== 1200 ? `windows-${codePage}` : 'windows-1252';

  const at = (storage: string, name: string) => cfb.streamAt(storage ? `${storage}/${name}` : name);
  /** String property: Unicode (001F) or 8-bit (001E). */
  const str = (tag: string, storage = '') => {
    const u = at(storage, `__substg1.0_${tag}001F`);
    if (u) return utf16(u) || undefined;
    const a = at(storage, `__substg1.0_${tag}001E`);
    return a ? trimNuls(decodeCharset(a, ansi)) || undefined : undefined;
  };
  const bin = (tag: string, storage = '') => at(storage, `__substg1.0_${tag}0102`);
  // Received mail keeps its original internet headers: the most faithful From / To / Date.
  const transport = str('007D');
  // The header block ends at the first blank line.
  const blank = transport ? /\r?\n\r?\n/.exec(transport) : null;
  const th = transport ? parseHeaders(blank ? transport.slice(0, blank.index) : transport) : undefined;
  const header = (name: string) => {
    const v = th?.get(name);
    return v ? decodeWords(v) : undefined;
  };

  const senderName = str('0C1A') ?? str('0042');
  // Exchange-internal addresses ("/O=…/CN=…") mean nothing to a reader: prefer SMTP ones.
  const smtp = (v: string | undefined) => (v && !v.startsWith('/') ? v : undefined);
  const senderEmail = smtp(str('5D01')) ?? smtp(str('0C1F')) ?? smtp(str('0065'));
  const htmlBytes = bin('1013');
  let html = str('1013');
  if (!html && htmlBytes) {
    const cpid = props.get(0x3fde0003)?.[0];
    const meta = /charset=["']?([\w-]+)/i.exec(latin1(htmlBytes.subarray(0, 2048)))?.[1];
    html = decodeCharset(htmlBytes, meta ?? (cpid === 65001 ? 'utf-8' : cpid ? `windows-${cpid}` : 'utf-8'));
  }

  const msg: EmailMessage = {
    subject: str('0037'),
    from: header('from') ?? (senderName && senderEmail && senderName !== senderEmail ? `${senderName} <${senderEmail}>` : (senderName ?? senderEmail)),
    to: header('to') ?? str('0E04'),
    cc: header('cc') ?? str('0E03'),
    bcc: str('0E02'),
    date: time(0x00390040) ?? time(0x0e060040) ?? isoDate(th?.get('date')),
    html: html || undefined,
    text: str('1000'),
    attachments: [],
  };

  for (const entry of cfb.children('')) {
    if (entry.type !== 1 || !entry.name.startsWith('__attach_version1.0_')) continue;
    const s = entry.path;
    const data = bin('3701', s);
    const name = str('3707', s) ?? str('3704', s) ?? str('3001', s) ?? `attachment-${msg.attachments.length + 1}`;
    if (!data) continue; // embedded messages / OLE objects are storages, not shown yet
    const cid = str('3712', s);
    msg.attachments.push({
      name,
      mime: str('370E', s) ?? 'application/octet-stream',
      data,
      contentId: cid?.replace(/^<|>$/g, ''),
      inline: !!cid && !!msg.html?.includes(`cid:${cid.replace(/^<|>$/g, '')}`),
    });
  }
  if (!msg.html && !msg.text && bin('1009')) msg.text = '(This message body is stored only as RTF, which is not shown yet.)';
  return msg;
}

/** Parse either format, by content. */
export function parseEmail(bytes: Uint8Array): EmailMessage {
  const isCfb = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  return isCfb ? parseMsg(bytes) : parseEml(bytes);
}
