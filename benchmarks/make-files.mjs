// Generates the benchmark files (small / medium / large per format) into benchmarks/files/.
// Everything is built in plain Node, so every machine benchmarks byte-identical files.
// The files are large (the biggest are tens of MB) and are never committed.
//
//   node benchmarks/make-files.mjs            make any file that is missing
//   node benchmarks/make-files.mjs --force    rebuild them all
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { buildLongPptx } from '../apps/demo/scripts/pptx-sample.mjs';
import { CASES } from './cases.mjs';

export const FILES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'files');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const CITIES = ['London', 'Paris', 'Berlin', 'Madrid', 'Rome', 'Lisbon', 'Vienna', 'Prague', 'Oslo', 'Dublin'];
const WORDS = 'the quick report shows steady growth across every region while costs stayed flat and the team shipped faster previews for large documents in the browser'.split(' ');
/** Deterministic filler text: the same seed always gives the same sentence. */
const sentence = (seed, len = 18) => {
  const w = [];
  for (let i = 0; i < len; i++) w.push(WORDS[(seed * 31 + i * 17) % WORDS.length]);
  const s = w.join(' ');
  return s[0].toUpperCase() + s.slice(1) + '.';
};

// ---------- PDF: `pages` letter pages of text, a balanced page tree ----------
function pdf(pages) {
  const pdfEsc = (s) => s.replace(/[\\()]/g, (c) => '\\' + c);
  const text = (x, y, size, font, s) => `BT /${font} ${size} Tf ${x} ${y} Td (${pdfEsc(s)}) Tj ET`;
  const objs = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const res = '<< /Font << /F1 3 0 R /F2 4 0 R >> >>';
  const GROUP = 25;
  const groups = Math.ceil(pages / GROUP);
  const firstGroupId = 5 + 2 * pages;
  const groupKids = Array.from({ length: groups }, () => []);
  for (let n = 1; n <= pages; n++) {
    const [w, h] = [612, 792];
    const lines = [`0.18 0.44 0.87 rg 0 ${h - 50} ${w} 50 re f`, '1 1 1 rg', text(50, h - 32, 18, 'F2', `Benchmark document, page ${n} of ${pages}`), '0.1 0.12 0.18 rg'];
    for (let l = 0; l < 32; l++) lines.push(text(50, h - 90 - l * 20, 10, 'F1', sentence(n * 40 + l, 16)));
    // A simple chart-like block of vector shapes on every page.
    for (let b = 0; b < 8; b++) lines.push(`0.${2 + b} 0.5 0.8 rg ${60 + b * 60} 60 40 ${20 + ((n + b) * 13) % 60} re f`);
    lines.push('0 0 0 rg', text(50, 40, 9, 'F1', `Page ${n} of ${pages}`));
    const stream = lines.join('\n');
    const pageId = objs.length;
    const group = Math.floor((n - 1) / GROUP);
    objs[pageId] = `<< /Type /Page /Parent ${firstGroupId + group} 0 R /MediaBox [0 0 ${w} ${h}] /Resources ${res} /Contents ${pageId + 1} 0 R >>`;
    objs[pageId + 1] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
    groupKids[group].push(`${pageId} 0 R`);
  }
  groupKids.forEach((kids, g) => {
    objs[firstGroupId + g] = `<< /Type /Pages /Parent 2 0 R /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  });
  objs[2] = `<< /Type /Pages /Kids [${groupKids.map((_, g) => `${firstGroupId + g} 0 R`).join(' ')}] /Count ${pages} >>`;
  const parts = ['%PDF-1.7\n%\xE2\xE3\xCF\xD3\n'];
  let size = Buffer.byteLength(parts[0], 'latin1');
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = size;
    const o = `${i} 0 obj\n${objs[i]}\nendobj\n`;
    parts.push(o);
    size += Buffer.byteLength(o, 'latin1');
  }
  parts.push(`xref\n0 ${objs.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < objs.length; i++) parts.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  parts.push(`trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`);
  return Buffer.from(parts.join(''), 'latin1');
}

// ---------- DOCX: about `pages` pages of headings, paragraphs, lists and a table every few pages ----------
function docx(pages) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const run = (s, rPr = '') => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}<w:t xml:space="preserve">${esc(s)}</w:t></w:r>`;
  const para = (content, pPr = '') => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${content}</w:p>`;
  const cell = (s, shade) => `<w:tc><w:tcPr><w:tcW w:w="2340" w:type="dxa"/>${shade ? '<w:shd w:val="clear" w:color="auto" w:fill="DDE7F7"/>' : ''}</w:tcPr>${para(run(s, shade ? '<w:b/>' : ''))}</w:tc>`;
  const body = [];
  for (let pg = 1; pg <= pages; pg++) {
    body.push(para(run(`Section ${pg}`), '<w:pStyle w:val="Heading1"/>'));
    // About one page of text: 6 paragraphs of ~60 words plus a short list.
    for (let i = 0; i < 6; i++) {
      const s = pg * 10 + i;
      body.push(para(run(sentence(s, 22) + ' ') + run(sentence(s + 1, 8), '<w:b/>') + run(' ' + sentence(s + 2, 26))));
    }
    for (let i = 0; i < 3; i++) body.push(para(run(`Point ${pg}.${i + 1}: ${sentence(pg + i, 10)}`), '<w:ind w:left="720" w:hanging="360"/>'));
    if (pg % 5 === 0) {
      const rows = [`<w:tr>${['Region', 'Units', 'Revenue', 'Growth'].map((h) => cell(h, true)).join('')}</w:tr>`];
      for (let r = 0; r < 8; r++) rows.push(`<w:tr>${[CITIES[(pg + r) % CITIES.length], String((pg * 37 + r * 11) % 900), `${(pg * 7 + r) % 100}.00`, `${(r * 3) % 12}%`].map((v) => cell(v)).join('')}</w:tr>`);
      body.push(`<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblGrid>${'<w:gridCol w:w="2340"/>'.repeat(4)}</w:tblGrid>${rows.join('')}</w:tbl>`);
    }
  }
  const document = `${XML}<w:document ${W}><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `${XML}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="2F5496"/><w:sz w:val="32"/></w:rPr></w:style></w:styles>`;
  return zipSync({
    '[Content_Types].xml': strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/_rels/document.xml.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'word/document.xml': strToU8(document),
    'word/styles.xml': strToU8(styles),
  }, { level: 6 });
}

// ---------- XLSX: `rows` rows × 8 columns, frozen header, a merge every 5,000 rows ----------
function xlsx(rows) {
  const col = (c) => String.fromCharCode(65 + c);
  const header = ['Order', 'Customer', 'City', 'Units', 'Price', 'Total', 'Shipped', 'Note'];
  const out = [`<row r="1">${header.map((h, c) => `<c r="${col(c)}1" t="inlineStr" s="1"><is><t>${h}</t></is></c>`).join('')}</row>`];
  const merges = [];
  for (let i = 1; i <= rows; i++) {
    const r = i + 1;
    const units = ((i * 13) % 97) + 1;
    const price = ((i * 7919) % 10000) / 100;
    const note = i % 5000 === 0 ? `Checkpoint ${i / 5000}` : '';
    if (note) merges.push(`<mergeCell ref="G${r}:H${r}"/>`);
    out.push(
      `<row r="${r}"><c r="A${r}"><v>${i}</v></c><c r="B${r}" t="inlineStr"><is><t>Customer ${i}</t></is></c><c r="C${r}" t="inlineStr"><is><t>${CITIES[i % CITIES.length]}</t></is></c>` +
        `<c r="D${r}"><v>${units}</v></c><c r="E${r}" s="2"><v>${price}</v></c><c r="F${r}" s="2"><f>D${r}*E${r}</f><v>${(units * price).toFixed(2)}</v></c>` +
        (note ? `<c r="G${r}" t="inlineStr" s="1"><is><t>${note}</t></is></c>` : `<c r="G${r}" t="inlineStr"><is><t>${i % 3 ? 'yes' : 'no'}</t></is></c>`) +
        '</row>',
    );
  }
  const sheet =
    `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="2" width="22" customWidth="1"/><col min="3" max="3" width="12" customWidth="1"/></cols>' +
    `<sheetData>${out.join('')}</sheetData>` +
    (merges.length ? `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>` : '') +
    '</worksheet>';
  const styles =
    `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>` +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE7F7"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
    '<cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return zipSync({
    '[Content_Types].xml': strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/styles.xml': strToU8(styles),
  }, { level: 6 });
}

// ---------- CSV: `rows` rows × 6 columns ----------
function csv(rows) {
  const out = ['id,customer,city,amount,date,status'];
  for (let i = 1; i <= rows; i++) {
    out.push(`${i},Customer ${i},${CITIES[i % CITIES.length]},${((i * 7919) % 100000) / 100},2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')},${i % 3 ? 'paid' : 'open'}`);
  }
  return out.join('\n') + '\n';
}

// ---------- Log: `lines` timestamped lines ----------
function log(lines) {
  const levels = ['INFO', 'DEBUG', 'WARN', 'INFO', 'ERROR'];
  const out = [];
  const t0 = Date.UTC(2026, 10, 1);
  for (let i = 1; i <= lines; i++) {
    out.push(`${new Date(t0 + i * 997).toISOString()} ${levels[i % levels.length].padEnd(5)} worker-${i % 8} request ${i} served in ${(i * 37) % 900} ms`);
  }
  return out.join('\n') + '\n';
}

// ---------- PNG: a `w`×`h` RGB gradient with shapes ----------
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png([w, h]) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < w; x++) {
      const i = y * stride + 1 + x * 3;
      const dx = x - w * 0.35, dy = y - h * 0.5;
      const inSun = dx * dx + dy * dy < (h * 0.25) ** 2;
      // A little deterministic noise so the image doesn't compress to nothing.
      const n = (x * 7 + y * 13) % 23;
      raw[i] = inSun ? 250 : (40 + (180 * x) / w + n) & 255;
      raw[i + 1] = inSun ? 200 : (90 + (100 * y) / h + n) & 255;
      raw[i + 2] = inSun ? 60 : (220 - (120 * x) / w + n) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- JSON: an array of `records` objects (nested, mixed types) ----------
function json(records) {
  const parts = [];
  for (let i = 0; i < records; i++) {
    parts.push(JSON.stringify({ id: i, customer: `Customer ${i}`, city: CITIES[i % CITIES.length], active: i % 3 !== 0, total: ((i * 7919) % 100000) / 100, tags: [`t${i % 7}`, `t${i % 11}`], address: { street: `${(i % 900) + 1} Main Street`, zip: String(10000 + (i % 89999)) }, ...(i % 50 === 0 ? { note: null } : {}) }));
  }
  return Buffer.from(`[\n${parts.join(',\n')}\n]\n`);
}

const BUILDERS = { pdf, docx, pptx: (n) => buildLongPptx(n), xlsx, csv, log, png, json };

/** A PDF of `pages` letter pages of text (the citations benchmark makes its own size). */
export const buildPdf = pdf;

/** Makes every benchmark file that is missing (or all of them with force). Returns the files made. */
export function makeFiles({ force = false, only, cases = CASES } = {}) {
  mkdirSync(FILES_DIR, { recursive: true });
  const made = [];
  for (const c of cases) {
    if (only && !only(c)) continue;
    const path = join(FILES_DIR, c.file);
    if (!force && existsSync(path)) continue;
    const t = performance.now();
    writeFileSync(path, BUILDERS[c.builder](c.param));
    made.push(c.file);
    console.log(`  made ${c.file} in ${Math.round(performance.now() - t)} ms`);
  }
  return made;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  makeFiles({ force: process.argv.includes('--force') });
}
