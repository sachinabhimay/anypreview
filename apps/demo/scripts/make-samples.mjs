// Generates the demo's sample files into public/samples.
// Pure Node for most formats. JPEG, GIF, TIFF, HEIC, AVIF, BMP and the textutil DOCX, DOC, ODT, RTF are
// copied from scripts/converted/ so every machine (and CI's Linux) tests the same files; run with
// --convert on macOS to regenerate them with `sips` / `textutil` and refresh scripts/converted/.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { buildSampleXlsx } from './xlsx-sample.mjs';
import { buildTitlesXlsx } from './titles-sample.mjs';
import { buildTablesXlsx } from './tables-sample.mjs';
import { buildLongDocx, buildReviewDocx, buildSampleDocx } from './docx-sample.mjs';
import { buildLongPptx, buildMediaPptx, buildSamplePptx } from './pptx-sample.mjs';
import { buildArchive, buildEml, buildNotebook } from './misc-samples.mjs';
import { buildOdp, buildOds } from './odf-sample.mjs';
import { buildRichRtf } from './rtf-sample.mjs';
import { readFileSync } from 'node:fs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(root, 'public', 'samples');
mkdirSync(out, { recursive: true });
const write = (name, data) => writeFileSync(join(out, name), data);
/** macOS converters (sips, textutil) by absolute path, so nothing is looked up on PATH; undefined elsewhere. */
const tool = (cmd) => (existsSync(`/usr/bin/${cmd}`) ? `/usr/bin/${cmd}` : undefined);

// ---------- PNG (gradient with shapes and transparency) ----------
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (w * 4 + 1) + 1 + x * 4;
      const t = x / w;
      let r = Math.round(40 + 180 * t), g = Math.round(90 + 100 * (y / h)), b = Math.round(220 - 120 * t), a = 255;
      const dx = x - w * 0.32, dy = y - h * 0.5;
      if (dx * dx + dy * dy < (h * 0.28) ** 2) [r, g, b] = [255, 200, 60];
      if (x > w * 0.58 && x < w * 0.88 && y > h * 0.25 && y < h * 0.75) [r, g, b] = [245, 245, 250];
      if (y > h * 0.9) a = Math.round(255 * (1 - (y - h * 0.9) / (h * 0.1)));
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
write('landscape.png', makePng(1200, 750));

/** A simple bar chart image for the DOCX sample. */
function makeChartPng(w, h) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  const bars = [42, 55, 61, 58, 72, 80, 86, 91];
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * (w * 4 + 1) + 1 + x * 4;
      let [r, g, b] = [255, 255, 255];
      if (y === h - 30 && x > 30) [r, g, b] = [120, 120, 120];
      if ((h - 30 - y) % 50 === 0 && y < h - 30 && x > 30) [r, g, b] = [230, 230, 230];
      const slot = Math.floor((x - 50) / 68);
      const inBar = x > 50 && (x - 50) % 68 < 44 && slot < bars.length;
      if (inBar && y < h - 30 && h - 30 - y < bars[slot] * 2.6) [r, g, b] = slot === bars.length - 1 ? [237, 125, 49] : [68, 114, 196];
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}

const CONVERT = process.argv.includes('--convert');
const convertedDir = join(dirname(fileURLToPath(import.meta.url)), 'converted');
const CONVERTED = ['photo.jpg', 'animation-frame.gif', 'scan.tiff', 'iphone.heic', 'modern.avif', 'bitmap.bmp', 'textutil.docx', 'legacy.doc', 'open.odt', 'textutil.rtf'];

const sips = tool('sips');
if (CONVERT && sips) {
  const src = join(out, 'landscape.png');
  const conv = (fmt, name, width) => {
    try {
      const resize = width ? ['--resampleWidth', String(width)] : [];
      execFileSync(sips, ['-s', 'format', fmt, ...resize, src, '--out', join(out, name)], { stdio: 'ignore' });
    } catch {
      console.warn(`sips could not write ${name}`);
    }
  };
  conv('jpeg', 'photo.jpg');
  conv('gif', 'animation-frame.gif');
  conv('tiff', 'scan.tiff', 480);
  conv('heic', 'iphone.heic');
  conv('avif', 'modern.avif');
  conv('bmp', 'bitmap.bmp', 320);
}

// ---------- SVG ----------
write('diagram.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
  <defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#4f7cff"/><stop offset="1" stop-color="#9b5cff"/></linearGradient></defs>
  <rect width="640" height="360" rx="24" fill="url(#g)"/>
  <g font-family="system-ui, sans-serif" fill="#fff">
    <text x="40" y="80" font-size="34" font-weight="700">AnyPreview</text>
    <text x="40" y="118" font-size="18" opacity=".85">Vector images stay sharp at any zoom level.</text>
  </g>
  <g fill="none" stroke="#fff" stroke-width="3">
    <rect x="40" y="170" width="150" height="120" rx="12"/><rect x="245" y="170" width="150" height="120" rx="12"/><rect x="450" y="170" width="150" height="120" rx="12"/>
    <path d="M190 230h55M395 230h55"/>
  </g>
  <g font-family="system-ui, sans-serif" fill="#fff" font-size="18" text-anchor="middle">
    <text x="115" y="236">Load</text><text x="320" y="236">Detect</text><text x="525" y="236">Render</text>
  </g>
  <script>alert('scripts inside SVG never run in the viewer')</script>
</svg>
`);

// ---------- PDF (hand-written, two pages, standard fonts) ----------
function makePdf() {
  const esc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
  const text = (x, y, size, font, s) => `BT /${font} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`;
  const page1 = [
    '0.18 0.44 0.87 rg 0 742 612 50 re f',
    '1 1 1 rg', text(50, 760, 22, 'F2', 'AnyPreview sample PDF'),
    '0.1 0.12 0.18 rg',
    text(50, 700, 16, 'F2', '1. Rendered in your browser'),
    text(50, 676, 12, 'F1', 'This PDF is drawn with pdf.js running in a Web Worker. No server is involved.'),
    text(50, 660, 12, 'F1', 'Try selecting this text: a transparent text layer sits on top of the canvas.'),
    text(50, 620, 16, 'F2', '2. Zoom and rotate'),
    text(50, 596, 12, 'F1', 'Use the toolbar to zoom from 25% to 500% and to rotate pages in 90 degree steps.'),
    text(50, 580, 12, 'F1', 'Pages are re-rendered at the new scale so text stays sharp.'),
    text(50, 540, 16, 'F2', '3. Standard fonts'),
    text(50, 516, 12, 'F1', 'Helvetica is not embedded in this file; pdf.js loads its standard font data instead.'),
    text(50, 500, 12, 'F3', 'Courier: the quick brown fox jumps over the lazy dog 0123456789'),
    '0.93 0.95 0.98 rg 50 380 512 90 re f', '0.18 0.44 0.87 RG 2 w 50 380 512 90 re S',
    '0.1 0.12 0.18 rg', text(66, 440, 13, 'F2', 'Tip'), text(66, 420, 12, 'F1', 'Open your own PDF from the sidebar to test real-world documents.'),
    text(50, 60, 10, 'F1', 'Page 1 of 2'),
  ].join('\n');
  const rows = [['Format', 'Engine', 'Status'], ['PDF', 'pdf.js', 'Ready'], ['Images', 'Browser', 'Ready'], ['CSV', 'Own parser', 'Ready'], ['DOCX', 'Own renderer', 'Next'], ['XLSX', 'Own renderer', 'Next'], ['PPTX', 'Own renderer', 'Next']];
  const table = rows.flatMap((r, i) => {
    const y = 680 - i * 28;
    return [
      i === 0 ? '0.18 0.44 0.87 rg 50 ' + (y - 8) + ' 512 28 re f' : i % 2 ? '0.95 0.96 0.98 rg 50 ' + (y - 8) + ' 512 28 re f' : '',
      i === 0 ? '1 1 1 rg' : '0.1 0.12 0.18 rg',
      text(62, y, 12, i === 0 ? 'F2' : 'F1', r[0]), text(232, y, 12, i === 0 ? 'F2' : 'F1', r[1]), text(422, y, 12, i === 0 ? 'F2' : 'F1', r[2]),
    ];
  });
  const page2 = ['0.1 0.12 0.18 rg', text(50, 740, 20, 'F2', 'Format support'), ...table,
    '0.2 0.7 0.4 rg 50 300 120 120 re f', '0.95 0.6 0.2 rg 196 300 120 120 re f', '0.85 0.25 0.3 rg 342 300 120 120 re f',
    '0.1 0.12 0.18 rg', text(50, 270, 12, 'F1', 'Vector shapes and colours are drawn by the PDF content stream.'),
    text(50, 60, 10, 'F1', 'Page 2 of 2')].join('\n');

  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>';
  const res = '<< /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >>';
  objs[3] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources ${res} /Contents 8 0 R >>`;
  objs[4] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources ${res} /Contents 9 0 R >>`;
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[6] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[7] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>';
  objs[8] = `<< /Length ${Buffer.byteLength(page1)} >>\nstream\n${page1}\nendstream`;
  objs[9] = `<< /Length ${Buffer.byteLength(page2)} >>\nstream\n${page2}\nendstream`;
  objs[10] = '<< /Title (AnyPreview sample) /Producer (AnyPreview make-samples) >>';

  let pdf = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 10 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
write('report.pdf', makePdf());

// ---------- PDF form (AcroForm: text field, checkbox, radio group, drop-down) ----------
function makeFormPdf() {
  const esc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
  const text = (x, y, size, font, s) => `BT /${font} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`;
  const content = [
    '0.1 0.12 0.18 rg',
    text(50, 740, 20, 'F2', 'Registration form'),
    text(50, 696, 12, 'F1', 'Name'),
    text(50, 654, 12, 'F1', 'I agree to the terms'),
    text(50, 614, 12, 'F1', 'Size'),
    text(170, 614, 12, 'F1', 'S'), text(230, 614, 12, 'F1', 'M'), text(290, 614, 12, 'F1', 'L'),
    text(50, 566, 12, 'F1', 'Country'),
  ].join('\n');
  const on = '0 g 3 3 10 10 re f';
  // A round dot (four Bezier quarters) for the radio buttons' "on" look.
  const dot = '0 g 12 8 m 12 10.21 10.21 12 8 12 c 5.79 12 4 10.21 4 8 c 4 5.79 5.79 4 8 4 c 10.21 4 12 5.79 12 8 c f';
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R /AcroForm 7 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R /Annots [9 0 R 10 0 R 12 0 R 13 0 R 14 0 R 15 0 R] >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objs[6] = `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`;
  objs[7] = '<< /Fields [9 0 R 10 0 R 11 0 R 15 0 R] /DA (/Helv 0 Tf 0 g) /DR << /Font << /Helv 4 0 R >> >> /NeedAppearances true >>';
  objs[8] = '<< /Title (AnyPreview form sample) /Producer (AnyPreview make-samples) >>';
  const widget = '/Type /Annot /Subtype /Widget /F 4 /P 3 0 R';
  objs[9] = `<< ${widget} /FT /Tx /T (name) /TU (Name) /Rect [170 688 450 712] /DA (/Helv 12 Tf 0 g) /V (Ada Lovelace) /MK << /BC [0.6 0.6 0.6] >> >>`;
  objs[10] = `<< ${widget} /FT /Btn /T (agree) /TU (I agree to the terms) /Rect [190 650 206 666] /V /Off /AS /Off /MK << /BC [0 0 0] >> /AP << /N << /Yes 16 0 R /Off 17 0 R >> >> >>`;
  objs[11] = '<< /FT /Btn /Ff 49152 /T (size) /V /M /Kids [12 0 R 13 0 R 14 0 R] >>';
  ['S', 'M', 'L'].forEach((v, i) => {
    const x = 150 + i * 60;
    objs[12 + i] = `<< ${widget} /Parent 11 0 R /TU (Size ${v}) /Rect [${x} 610 ${x + 16} 626] /AS /${v === 'M' ? 'M' : 'Off'} /MK << /BC [0 0 0] >> /AP << /N << /${v} 18 0 R /Off 17 0 R >> >> >>`;
  });
  objs[15] = `<< ${widget} /FT /Ch /Ff 131072 /T (country) /TU (Country) /Rect [170 560 330 582] /DA (/Helv 12 Tf 0 g) /Opt [(India) (Germany) (Japan)] /V (Germany) /MK << /BC [0.6 0.6 0.6] >> >>`;
  objs[16] = `<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] /Length ${on.length} >>\nstream\n${on}\nendstream`;
  objs[17] = '<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] /Length 0 >>\nstream\n\nendstream';
  objs[18] = `<< /Type /XObject /Subtype /Form /BBox [0 0 16 16] /Length ${dot.length} >>\nstream\n${dot}\nendstream`;

  let pdf = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R /Info 8 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
write('form.pdf', makeFormPdf());

// ---------- long PDF (virtualization): 500 pages, every 50th landscape, one rare word ----------
function makeLongPdf(count = 500) {
  const esc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
  const text = (x, y, size, font, s) => `BT /${font} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`;
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const res = '<< /Font << /F1 3 0 R /F2 4 0 R >> >>';
  // A balanced page tree (groups of 25 under the root), as most PDF writers make: with one flat
  // list of 500 pages, pdf.js reads every page object to count them, which defeats range loading.
  const GROUP = 25;
  const groups = Math.ceil(count / GROUP);
  const firstGroupId = 5 + 2 * count;
  const groupKids = Array.from({ length: groups }, () => []);
  for (let n = 1; n <= count; n++) {
    const landscape = n % 50 === 0;
    const [w, h] = landscape ? [792, 612] : [612, 792];
    const lines = [
      `0.18 0.44 0.87 rg 0 ${h - 50} ${w} 50 re f`,
      '1 1 1 rg', text(50, h - 32, 18, 'F2', `Long document, page ${n} of ${count}`),
      '0.1 0.12 0.18 rg',
    ];
    for (let l = 0; l < 30; l++) {
      lines.push(text(50, h - 90 - l * 20, 11, 'F1', `Section ${n}.${l + 1}: virtualized pages are drawn only near the view, so long files stay fast.`));
    }
    if (n === 437) lines.push(text(50, 80, 12, 'F2', 'The word zanzibarite appears only on this page.'));
    lines.push(text(50, 40, 10, 'F1', `Page ${n} of ${count}${landscape ? ' (landscape)' : ''}`));
    const stream = lines.join('\n');
    const pageId = objs.length;
    const contentId = pageId + 1;
    const group = Math.floor((n - 1) / GROUP);
    objs[pageId] = `<< /Type /Page /Parent ${firstGroupId + group} 0 R /MediaBox [0 0 ${w} ${h}] /Resources ${res} /Contents ${contentId} 0 R >>`;
    objs[contentId] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
    groupKids[group].push(`${pageId} 0 R`);
  }
  groupKids.forEach((kids, g) => {
    objs[firstGroupId + g] = `<< /Type /Pages /Parent 2 0 R /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  });
  objs[2] = `<< /Type /Pages /Kids [${groupKids.map((_, g) => `${firstGroupId + g} 0 R`).join(' ')}] /Count ${count} >>`;
  let pdf = '%PDF-1.7\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
write('long.pdf', makeLongPdf());

// ---------- text formats ----------
write('README.md', `# AnyPreview

A React library that previews **documents in the browser** — no server, no uploads.

## Supported today

| Format | Engine | Notes |
| --- | --- | --- |
| PDF | pdf.js | Text selection, zoom, rotate |
| Images | Browser | PNG, JPEG, GIF, WebP, AVIF, SVG… |
| CSV / TSV | Own parser | Delimiter detection |
| Markdown | markdown-it | Sanitized, highlighted code |

## Example

\`\`\`tsx
import { DocViewer } from '@anypreview/react';
import '@anypreview/react/styles.css';

export function Preview({ file }: { file: File }) {
  return <DocViewer source={file} />;
}
\`\`\`

> Raw HTML in Markdown is ignored, so this is safe: <script>alert(1)</script>

- [x] Detection by magic bytes
- [x] Sandboxed HTML
- [ ] DOCX, XLSX, PPTX — next

Visit https://example.com for more.
`);

write('app.ts', `// A small TypeScript sample for the code viewer.
type Kind = 'pdf' | 'image' | 'csv';

interface Doc {
  name: string;
  kind: Kind;
  size: number;
}

export function largest(docs: Doc[]): Doc | undefined {
  return docs.reduce<Doc | undefined>((best, d) => (!best || d.size > best.size ? d : best), undefined);
}

const docs: Doc[] = [
  { name: 'report.pdf', kind: 'pdf', size: 4_200 },
  { name: 'photo.jpg', kind: 'image', size: 88_000 },
  { name: 'people.csv', kind: 'csv', size: 512 },
];

console.log(\`Largest: \${largest(docs)?.name}\`);
`);

write('script.py', `#!/usr/bin/env python3
"""Detected as Python by its file name; the shebang works too."""
from dataclasses import dataclass


@dataclass
class Page:
    number: int
    text: str

    def words(self) -> int:
        return len(self.text.split())


pages = [Page(i, "lorem ipsum " * i) for i in range(1, 4)]
print(sum(p.words() for p in pages))
`);

write('notes.txt', `Plain text sample
=================

Plain text files are shown with line numbers and an optional word wrap toggle.
The encoding is detected automatically (UTF-8, UTF-16 with or without BOM, or Windows-1252).

Unicode works: café · naïve · 日本語 · emoji 📄
\tTabs are preserved.
This is a very long line that keeps going so you can try the wrap toggle in the viewer toolbar and see how the text reflows inside the available width instead of scrolling sideways.
`);

write('people.csv', `id,name,email,city,joined,score
1,Ada Lovelace,ada@example.com,London,1843-07-10,98.5
2,Alan Turing,alan@example.com,Wilmslow,1936-05-28,99.1
3,Grace Hopper,grace@example.com,"New York, NY",1952-01-01,97.3
4,"Edsger ""EWD"" Dijkstra",edsger@example.com,Austin,1959-12-01,96.0
5,Barbara Liskov,barbara@example.com,Boston,1974-06-01,95.4
6,Ken Thompson,ken@example.com,"Murray Hill, NJ",1969-08-01,94.8
7,Margaret Hamilton,margaret@example.com,Cambridge,1965-03-15,99.4
8,Donald Knuth,don@example.com,Stanford,1962-09-01,97.9
9,Frances Allen,fran@example.com,"Peru, NY",1957-07-15,95.0
10,"Multi-line
note",multi@example.com,Nowhere,2000-01-01,
`);

write('prices-semicolon.csv', `Product;Price;Stock
Notebook;3,50;120
Pen;1,20;800
Backpack;24,99;35
`);

write('inventory.tsv', `sku\tproduct\tqty\tprice
A-100\tWidget\t12\t3.99
A-101\tGadget\t4\t12.50
B-200\tDoohickey\t0\t7.25
`);

write('data.json', JSON.stringify({
  name: 'anypreview',
  version: '0.1.0',
  formats: { ready: ['pdf', 'image', 'csv', 'markdown', 'html', 'json', 'code'], next: ['docx', 'xlsx', 'pptx'] },
  features: [
    { id: 'detect', description: 'Magic bytes, ZIP and CFB container inspection', done: true },
    { id: 'zoom', description: 'Zoom 25% – 500%', done: true },
    { id: 'virtualize', description: 'Render only visible pages', done: false },
  ],
  limits: { maxBytes: null, workers: true },
  numbers: Array.from({ length: 30 }, (_, i) => i * i),
}, null, 2));

write('feed.xml', `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>AnyPreview releases</title>
    <link>https://example.com</link>
    <item>
      <title>0.1.0</title>
      <description>PDF, images, CSV, Markdown, HTML, JSON and code.</description>
    </item>
  </channel>
</rss>
`);

write('page.html', `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>HTML sample</title>
  <style>
    body { font-family: Georgia, serif; max-width: 680px; margin: 40px auto; padding: 0 20px; color: #222; line-height: 1.6; }
    h1 { color: #2f6fde; }
    .card { border: 1px solid #ddd; border-radius: 10px; padding: 16px 20px; background: #fafbff; }
    #status { font-family: system-ui; font-weight: 600; color: #1a7f37; }
  </style>
</head>
<body>
  <h1>Sandboxed HTML</h1>
  <p>This page is shown in an <code>&lt;iframe sandbox&gt;</code> with its own opaque origin, so it can't read the host page.</p>
  <div class="card">
    <p id="status">Scripts are blocked — this text did not change.</p>
    <p>External images are blocked too: <img src="https://example.com/tracker.png" alt="(blocked image)"></p>
    <p><a href="https://example.com">Links</a> open in a new tab.</p>
  </div>
  <script>document.getElementById('status').textContent = 'Scripts are running (allowScripts is on).';</script>
</body>
</html>
`);

// ---------- audio (2 s, 440 Hz → 660 Hz) ----------
function makeWav() {
  const rate = 22050, seconds = 2, n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const f = i < n / 2 ? 440 : 660;
    const env = Math.min(1, i / 800, (n - i) / 800);
    buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * f * i) / rate) * 9000 * env), 44 + i * 2);
  }
  return buf;
}
write('tone.wav', makeWav());

// ---------- Office ----------
const officeHtml = join(out, '.office-source.html');
writeFileSync(officeHtml, `<html><body><h1>Quarterly report</h1><p>This document was generated for the AnyPreview demo.</p>
<h2>Highlights</h2><ul><li><b>Revenue</b> grew 12%</li><li><i>Costs</i> fell 3%</li></ul>
<table border="1"><tr><th>Region</th><th>Q1</th><th>Q2</th></tr><tr><td>North</td><td>120</td><td>140</td></tr><tr><td>South</td><td>98</td><td>101</td></tr></table>
</body></html>`);
const textutil = tool('textutil');
if (CONVERT && textutil) {
  for (const [fmt, name] of [['docx', 'textutil.docx'], ['doc', 'legacy.doc'], ['odt', 'open.odt'], ['rtf', 'textutil.rtf']]) {
    execFileSync(textutil, ['-convert', fmt, officeHtml, '-output', join(out, name)]);
  }
}
rmSync(officeHtml);

// Converted samples: refresh the stored copies after --convert, otherwise use them.
mkdirSync(convertedDir, { recursive: true });
for (const name of CONVERTED) {
  if (CONVERT && existsSync(join(out, name))) copyFileSync(join(out, name), join(convertedDir, name));
  else if (existsSync(join(convertedDir, name))) copyFileSync(join(convertedDir, name), join(out, name));
}

// Feature-rich DOCX built from the WordprocessingML spec (see docx-sample.mjs).
write('report.docx', buildSampleDocx({ chartPng: makeChartPng(600, 300), photoPng: makePng(480, 300) }));
write('review.docx', buildReviewDocx());
write('long.docx', buildLongDocx(120));

// Feature-rich XLSX built from the SpreadsheetML spec (see xlsx-sample.mjs).
write('budget.xlsx', buildSampleXlsx());
write('titles.xlsx', buildTitlesXlsx());
write('tables.xlsx', buildTablesXlsx());

// Feature-rich PPTX built from the PresentationML spec (see pptx-sample.mjs).
write('slides.pptx', buildSamplePptx({ photoPng: makePng(800, 500) }));
// A 200-slide deck: far slides are unmounted (see PptxRenderer).
write('long.pptx', buildLongPptx(200));
write('media.pptx', buildMediaPptx({ posterPng: makePng(240, 150), wav: makeWav() }));

// 97–2003 binary Office files (LEG0): the feature samples above, saved by LibreOffice as .doc, .ppt
// and .xls. `--convert` or `--convert-legacy` (only these) with LibreOffice installed remakes them
// (soffice --headless --convert-to); otherwise the stored copies in scripts/converted are used.
const CONVERT_LEGACY = CONVERT || process.argv.includes('--convert-legacy');
const LEGACY = [
  ['report.docx', 'doc', 'report.doc'],
  ['slides.pptx', 'ppt', 'slides.ppt'],
  ['budget.xlsx', 'xls', 'budget.xls'],
];
const soffice = ['/Applications/LibreOffice.app/Contents/MacOS/soffice', '/usr/bin/soffice', '/usr/bin/libreoffice', '/usr/local/bin/soffice', '/opt/homebrew/bin/soffice'].find((p) => existsSync(p));
for (const [source, format, name] of LEGACY) {
  if (CONVERT_LEGACY && soffice) {
    const work = join(convertedDir, '.soffice');
    mkdirSync(work, { recursive: true });
    // A private profile, so a running LibreOffice or its settings don't interfere.
    execFileSync(soffice, [`-env:UserInstallation=file://${join(work, 'profile')}`, '--headless', '--convert-to', format, '--outdir', work, join(out, source)], { stdio: 'ignore' });
    copyFileSync(join(work, source.replace(/\.\w+$/, `.${format}`)), join(convertedDir, name));
    rmSync(work, { recursive: true, force: true });
  }
  if (existsSync(join(convertedDir, name))) copyFileSync(join(convertedDir, name), join(out, name));
}

console.log(`Samples written to ${out}`);
console.log(CONVERT ? 'Converted samples regenerated with sips / textutil' : 'Converted samples copied from scripts/converted/');

// ---------- notebook, archive, email ----------
const chartPng = makeChartPng(640, 320);
write('analysis.ipynb', buildNotebook({ png: chartPng }));
const salesCsv = 'month,region,revenue,units\nJan,East,14000,100\nFeb,North,12500,90\nMar,West,9100,65\nApr,East,15000,110\nMay,North,13000,95\nJun,West,9000,70\n';
write('message.eml', buildEml({ png: chartPng, csv: salesCsv }));
write('archive.zip', buildArchive({
  'README.md': readFileSync(join(out, 'README.md')),
  'data/people.csv': readFileSync(join(out, 'people.csv')),
  'data/sales.csv': salesCsv,
  'images/landscape.png': readFileSync(join(out, 'landscape.png')),
  'images/diagram.svg': readFileSync(join(out, 'diagram.svg')),
  'reports/report.pdf': readFileSync(join(out, 'report.pdf')),
  'reports/budget.xlsx': readFileSync(join(out, 'budget.xlsx')),
  'src/app.ts': readFileSync(join(out, 'app.ts')),
}));

// ---------- Rich Text Format, built from the RTF 1.9.1 spec (see rtf-sample.mjs) ----------
write('rich.rtf', buildRichRtf({ png: makeChartPng(600, 300), pngWidth: 600, pngHeight: 300 }));

// ---------- OpenDocument ----------
write('budget.ods', buildOds());
write('deck.odp', buildOdp());

// ---------- large files (virtualization): a 100,000-line log and a 100,000-row CSV ----------
{
  const levels = ['INFO', 'DEBUG', 'WARN', 'INFO', 'ERROR'];
  const lines = [];
  for (let i = 1; i <= 100_000; i++) {
    const t = new Date(Date.UTC(2026, 10, 1) + i * 997).toISOString();
    const msg = i === 77_777 ? 'checksum mismatch on shard quokka-17, retrying' : `request ${i} served in ${(i * 37) % 900} ms`;
    lines.push(`${t} ${levels[i % levels.length].padEnd(5)} worker-${i % 8} ${msg}`);
  }
  write('large.log', lines.join('\n') + '\n');
}
{
  const cities = ['London', 'Paris', 'Berlin', 'Madrid', 'Rome', 'Lisbon', 'Vienna', 'Prague', 'Oslo', 'Dublin'];
  const rows = ['id,customer,city,amount,date,status'];
  for (let i = 1; i <= 100_000; i++) {
    const name = i === 64_321 ? 'Quentin Quokka' : `Customer ${i}`;
    rows.push(`${i},${name},${cities[i % cities.length]},${((i * 7919) % 100000) / 100},2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')},${i % 3 ? 'paid' : 'open'}`);
  }
  write('large.csv', rows.join('\n') + '\n');
}

// ---------- large XLSX (virtualization): 100,000 rows × 8 columns, frozen header, merges ----------
{
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const col = (c) => String.fromCharCode(65 + c);
  const cities = ['London', 'Paris', 'Berlin', 'Madrid', 'Rome', 'Lisbon', 'Vienna', 'Prague'];
  const header = ['Order', 'Customer', 'City', 'Units', 'Price', 'Total', 'Shipped', 'Note'];
  const rows = [`<row r="1">${header.map((h, c) => `<c r="${col(c)}1" t="inlineStr" s="1"><is><t>${h}</t></is></c>`).join('')}</row>`];
  const merges = [];
  for (let i = 1; i <= 100_000; i++) {
    const r = i + 1;
    const units = (i * 13) % 97 + 1;
    const price = ((i * 7919) % 10000) / 100;
    const name = i === 87_654 ? 'Wilhelmina Wombat' : `Customer ${i}`;
    let note = '';
    if (i % 5000 === 0) {
      note = `Checkpoint ${i / 5000}`;
      merges.push(`<mergeCell ref="G${r}:H${r}"/>`);
    }
    rows.push(
      `<row r="${r}">` +
        `<c r="A${r}"><v>${i}</v></c>` +
        `<c r="B${r}" t="inlineStr"><is><t>${esc(name)}</t></is></c>` +
        `<c r="C${r}" t="inlineStr"><is><t>${cities[i % cities.length]}</t></is></c>` +
        `<c r="D${r}"><v>${units}</v></c>` +
        `<c r="E${r}" s="2"><v>${price}</v></c>` +
        `<c r="F${r}" s="2"><f>D${r}*E${r}</f><v>${(units * price).toFixed(2)}</v></c>` +
        (note
          ? `<c r="G${r}" t="inlineStr" s="3"><is><t>${note}</t></is></c>`
          : `<c r="G${r}" t="inlineStr"><is><t>${i % 3 ? 'yes' : 'no'}</t></is></c>`) +
        `</row>`,
    );
  }
  const sheet =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/><col min="3" max="3" width="12" customWidth="1"/><col min="7" max="8" width="12" customWidth="1"/></cols>' +
    `<sheetData>${rows.join('')}</sheetData>` +
    `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` +
    '</worksheet>';
  const styles =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE7F7"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders>' +
    '<cellStyleXfs count="1"><xf/></cellStyleXfs>' +
    '<cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"><alignment horizontal="center"/></xf></cellXfs>' +
    '</styleSheet>';
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/styles.xml': strToU8(styles),
  };
  write('large.xlsx', zipSync(files, { level: 6 }));
}

// ---------- multi-sheet XLSX (sheets read on demand): a summary, then two 50,000-row sheets ----------
{
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const str = (ref, t) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`;
  const ordersSheet = (year, needleRow, needle, tab) => {
    const rows = [`<row r="1">${['Order', 'Customer', 'Units', 'Price'].map((h, c) => str(`${'ABCD'[c]}1`, h)).join('')}</row>`];
    for (let i = 1; i <= 50_000; i++) {
      const r = i + 1;
      rows.push(`<row r="${r}"><c r="A${r}"><v>${year * 100_000 + i}</v></c>${str(`B${r}`, i === needleRow ? needle : `Customer ${i}`)}<c r="C${r}"><v>${(i * 13) % 97}</v></c><c r="D${r}"><v>${((i * 7919) % 10000) / 100}</v></c></row>`);
    }
    return `${XML}<worksheet ${NS}><sheetPr><tabColor rgb="${tab}"/></sheetPr><sheetData>${rows.join('')}</sheetData></worksheet>`;
  };
  const summary = `${XML}<worksheet ${NS}><sheetData><row r="1">${str('A1', 'Orders by year')}</row><row r="2">${str('A2', '2025')}<c r="B2"><v>50000</v></c></row><row r="3">${str('A3', '2026')}<c r="B3"><v>50000</v></c></row></sheetData></worksheet>`;
  const names = ['Summary', 'Orders 2025', 'Orders 2026'];
  const sheets = [summary, ordersSheet(2025, 12_345, 'Yolanda Yak', 'FFC00000'), ordersSheet(2026, 43_210, 'Zelda Zebra', 'FF70AD47')];
  const files = {
    '[Content_Types].xml': strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`),
    '_rels/.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${XML}<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`),
    ...Object.fromEntries(sheets.map((x, i) => [`xl/worksheets/sheet${i + 1}.xml`, strToU8(x)])),
  };
  write('sheets.xlsx', zipSync(files, { level: 6 }));
}

// ---------- wide XLSX (column windowing): 3,000 columns × 60 rows, frozen first column ----------
{
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const letters = (i) => {
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
  };
  const str = (ref, t) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`;
  const COLS = 3000;
  const rows = [];
  // Header: "Item" then a day number per column.
  rows.push(`<row r="1">${str('A1', 'Item')}${Array.from({ length: COLS - 1 }, (_, k) => str(`${letters(k + 1)}1`, `Day ${k + 1}`)).join('')}</row>`);
  for (let r = 2; r <= 60; r++) {
    let cells = str(`A${r}`, `Item ${r - 1}`);
    for (let c = 1; c < COLS; c++) {
      const ref = `${letters(c)}${r}`;
      cells += r === 40 && c === 2800 ? str(ref, 'Xavier Xylophone') : `<c r="${ref}"><v>${(r * 31 + c * 7) % 1000}</v></c>`;
    }
    rows.push(`<row r="${r}">${cells}</row>`);
  }
  const sheet = `${XML}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="14" customWidth="1"/></cols><sheetData>${rows.join('')}</sheetData><mergeCells count="1"><mergeCell ref="${letters(1500)}5:${letters(1503)}6"/></mergeCells></worksheet>`;
  const files = {
    '[Content_Types].xml': strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${XML}<workbook ${NS}><sheets><sheet name="Wide" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  };
  write('wide.xlsx', zipSync(files, { level: 6 }));
}

// ---------- large JSON (flat tree, parsed in the worker): 50,000 records ----------
{
  const records = [];
  for (let i = 0; i < 50_000; i++) {
    records.push({
      id: i,
      name: i === 43_210 ? 'needle-okapi' : `Record ${i}`,
      active: i % 3 !== 0,
      score: Math.round(((i * 7919) % 10000) / 7) / 10,
      tags: [`t${i % 7}`, `g${i % 11}`],
      owner: { team: `team-${i % 13}`, since: 2000 + (i % 25) },
      note: i % 1000 === 0 ? null : undefined,
    });
  }
  write('large.json', JSON.stringify(records, null, 1));
}

// ---------- large TypeScript (highlighted block by block in a worker): 30,000 lines ----------
{
  const out = ['// Generated sample: a long TypeScript module.'];
  let n = 0;
  let spanned = false;
  while (out.length < 30_000) {
    // A block comment that spans the boundary between the first two 500-line blocks,
    // so highlighting must carry the grammar state across blocks.
    if (!spanned && out.length >= 494) {
      spanned = true;
      out.push('/* This comment starts in the first block', ' * and goes on', ' * across the block boundary', ' * into the second', ' * still a comment', ' */');
      continue;
    }
    n++;
    out.push(
      `export function item${n}(value: number): string {`,
      `  const label = \`Item ${n}: \${value * ${n % 7}}\`; // a comment`,
      n === 1234 ? `  return 'needle-pangolin' + label;` : `  return label.padStart(${n % 40});`,
      '}',
      '',
    );
  }
  // Whole functions only, so the file is valid TypeScript.
  write('large.ts', out.join('\n') + '\n');
}
