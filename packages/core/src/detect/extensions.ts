import type { DocKind } from '../types';

export interface ExtInfo {
  kind: DocKind;
  mime: string;
  language?: string;
}

const code = (language: string, mime = 'text/plain'): ExtInfo => ({ kind: 'code', mime, language });

/** Extension → format. Keys are lower-case, without the dot. */
export const EXTENSIONS: Record<string, ExtInfo> = {
  pdf: { kind: 'pdf', mime: 'application/pdf' },

  png: { kind: 'image', mime: 'image/png' },
  apng: { kind: 'image', mime: 'image/apng' },
  jpg: { kind: 'image', mime: 'image/jpeg' },
  jpeg: { kind: 'image', mime: 'image/jpeg' },
  jfif: { kind: 'image', mime: 'image/jpeg' },
  gif: { kind: 'image', mime: 'image/gif' },
  webp: { kind: 'image', mime: 'image/webp' },
  avif: { kind: 'image', mime: 'image/avif' },
  bmp: { kind: 'image', mime: 'image/bmp' },
  ico: { kind: 'image', mime: 'image/x-icon' },
  heic: { kind: 'image', mime: 'image/heic' },
  heif: { kind: 'image', mime: 'image/heif' },
  tif: { kind: 'image', mime: 'image/tiff' },
  tiff: { kind: 'image', mime: 'image/tiff' },
  jxl: { kind: 'image', mime: 'image/jxl' },
  svg: { kind: 'svg', mime: 'image/svg+xml' },
  emf: { kind: 'image', mime: 'image/emf' },
  wmf: { kind: 'image', mime: 'image/wmf' },

  docx: { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  docm: { kind: 'docx', mime: 'application/vnd.ms-word.document.macroEnabled.12' },
  dotx: { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template' },
  pptx: { kind: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  pptm: { kind: 'pptx', mime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12' },
  ppsx: { kind: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow' },
  potx: { kind: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.template' },
  xlsx: { kind: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  xlsm: { kind: 'xlsx', mime: 'application/vnd.ms-excel.sheet.macroEnabled.12' },
  xltx: { kind: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template' },
  doc: { kind: 'doc', mime: 'application/msword' },
  xls: { kind: 'xls', mime: 'application/vnd.ms-excel' },
  ppt: { kind: 'ppt', mime: 'application/vnd.ms-powerpoint' },
  odt: { kind: 'odt', mime: 'application/vnd.oasis.opendocument.text' },
  ods: { kind: 'ods', mime: 'application/vnd.oasis.opendocument.spreadsheet' },
  odp: { kind: 'odp', mime: 'application/vnd.oasis.opendocument.presentation' },
  rtf: { kind: 'rtf', mime: 'application/rtf' },
  epub: { kind: 'epub', mime: 'application/epub+zip' },
  zip: { kind: 'zip', mime: 'application/zip' },
  ipynb: { kind: 'notebook', mime: 'application/x-ipynb+json' },
  eml: { kind: 'email', mime: 'message/rfc822' },
  msg: { kind: 'email', mime: 'application/vnd.ms-outlook' },

  csv: { kind: 'csv', mime: 'text/csv' },
  tsv: { kind: 'tsv', mime: 'text/tab-separated-values' },
  html: { kind: 'html', mime: 'text/html' },
  htm: { kind: 'html', mime: 'text/html' },
  xhtml: { kind: 'html', mime: 'application/xhtml+xml' },
  md: { kind: 'markdown', mime: 'text/markdown' },
  markdown: { kind: 'markdown', mime: 'text/markdown' },
  mdx: { kind: 'markdown', mime: 'text/markdown' },
  json: { kind: 'json', mime: 'application/json' },
  geojson: { kind: 'json', mime: 'application/geo+json' },
  xml: { kind: 'xml', mime: 'application/xml' },
  txt: { kind: 'text', mime: 'text/plain' },
  text: { kind: 'text', mime: 'text/plain' },
  log: { kind: 'text', mime: 'text/plain' },

  js: code('javascript', 'text/javascript'),
  mjs: code('javascript', 'text/javascript'),
  cjs: code('javascript', 'text/javascript'),
  jsx: code('jsx', 'text/javascript'),
  ts: code('typescript'),
  mts: code('typescript'),
  cts: code('typescript'),
  tsx: code('tsx'),
  css: code('css', 'text/css'),
  scss: code('scss'),
  less: code('less'),
  py: code('python'),
  rb: code('ruby'),
  go: code('go'),
  rs: code('rust'),
  java: code('java'),
  kt: code('kotlin'),
  swift: code('swift'),
  c: code('c'),
  h: code('c'),
  cpp: code('cpp'),
  cc: code('cpp'),
  hpp: code('cpp'),
  cs: code('csharp'),
  php: code('php'),
  sh: code('shellscript'),
  bash: code('shellscript'),
  zsh: code('shellscript'),
  ps1: code('powershell'),
  sql: code('sql'),
  yaml: code('yaml'),
  yml: code('yaml'),
  toml: code('toml'),
  ini: code('ini'),
  dockerfile: code('docker'),
  vue: code('vue'),
  svelte: code('svelte'),
  graphql: code('graphql'),
  lua: code('lua'),
  dart: code('dart'),
  r: code('r'),
  scala: code('scala'),
  diff: code('diff'),
  patch: code('diff'),

  mp4: { kind: 'video', mime: 'video/mp4' },
  m4v: { kind: 'video', mime: 'video/mp4' },
  webm: { kind: 'video', mime: 'video/webm' },
  mov: { kind: 'video', mime: 'video/quicktime' },
  ogv: { kind: 'video', mime: 'video/ogg' },
  mp3: { kind: 'audio', mime: 'audio/mpeg' },
  wav: { kind: 'audio', mime: 'audio/wav' },
  ogg: { kind: 'audio', mime: 'audio/ogg' },
  oga: { kind: 'audio', mime: 'audio/ogg' },
  flac: { kind: 'audio', mime: 'audio/flac' },
  m4a: { kind: 'audio', mime: 'audio/mp4' },
  aac: { kind: 'audio', mime: 'audio/aac' },
};

/** Files identified by their full name rather than an extension. */
const SPECIAL_NAMES: Record<string, ExtInfo> = {
  dockerfile: code('docker'),
  makefile: code('make'),
  '.gitignore': code('ini'),
  '.env': code('ini'),
};

export function extensionOf(fileName: string | undefined): string | undefined {
  if (!fileName) return undefined;
  const base = fileName.split(/[\\/]/).pop() ?? '';
  const clean = base.split(/[?#]/)[0]!.toLowerCase();
  if (SPECIAL_NAMES[clean]) return clean;
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return undefined;
  return clean.slice(dot + 1);
}

export function infoForFileName(fileName: string | undefined): (ExtInfo & { ext: string }) | undefined {
  const ext = extensionOf(fileName);
  if (!ext) return undefined;
  const info = SPECIAL_NAMES[ext] ?? EXTENSIONS[ext];
  return info ? { ...info, ext } : undefined;
}

/** MIME → format, used when the server sends a specific Content-Type. */
export function infoForMime(mime: string | undefined): (ExtInfo & { ext: string }) | undefined {
  if (!mime) return undefined;
  const clean = mime.split(';')[0]!.trim().toLowerCase();
  // Generic types carry no information.
  if (!clean || clean === 'application/octet-stream' || clean === 'binary/octet-stream') return undefined;
  for (const [ext, info] of Object.entries(EXTENSIONS)) {
    if (info.mime === clean) return { ...info, ext };
  }
  if (clean === 'text/x-markdown') return { kind: 'markdown', mime: 'text/markdown', ext: 'md' };
  if (clean === 'text/xml') return { kind: 'xml', mime: 'application/xml', ext: 'xml' };
  if (clean.endsWith('+json')) return { kind: 'json', mime: clean, ext: 'json' };
  if (clean.endsWith('+xml')) return { kind: 'xml', mime: clean, ext: 'xml' };
  return undefined;
}
