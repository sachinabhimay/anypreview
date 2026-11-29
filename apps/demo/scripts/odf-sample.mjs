// Hand-built OpenDocument samples (ODF 1.3) for the demo and as parser fixtures.
import { strToU8, zipSync } from 'fflate';

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" xmlns:smil="urn:oasis:names:tc:opendocument:xmlns:smil-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3"';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function pack(mime, content, styles) {
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="${mime}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/><manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  // The mimetype entry must come first and be stored uncompressed.
  return zipSync({ mimetype: [strToU8(mime), { level: 0 }], 'content.xml': strToU8(content), 'styles.xml': strToU8(styles), 'META-INF/manifest.xml': strToU8(manifest) });
}

/** A budget spreadsheet: styles, numbers with display text, a date, a merge, column widths. */
export function buildOds() {
  const cell = (text, { type = 'string', value, style, span } = {}) => {
    const v = type === 'float' || type === 'percentage' || type === 'currency' ? ` office:value-type="${type}" office:value="${value}"` : type === 'date' ? ` office:value-type="date" office:date-value="${value}"` : ' office:value-type="string"';
    return `<table:table-cell${style ? ` table:style-name="${style}"` : ''}${span ? ` table:number-columns-spanned="${span}"` : ''}${v}><text:p>${esc(text)}</text:p></table:table-cell>${span ? '<table:covered-table-cell/>'.repeat(span - 1) : ''}`;
  };
  const rows = [
    `<table:table-row table:style-name="rTitle">${cell('Budget 2026', { style: 'title', span: 4 })}</table:table-row>`,
    `<table:table-row>${['Item', 'Q1', 'Q2', 'Change'].map((h) => cell(h, { style: 'head' })).join('')}</table:table-row>`,
    ...[['Hosting', 1200, 1350], ['Licences', 800, 760], ['Travel', 450, 610]].map(([k, a, b]) =>
      `<table:table-row>${cell(k)}${cell(`$${a.toLocaleString('en-US')}.00`, { type: 'currency', value: a, style: 'money' })}${cell(`$${b.toLocaleString('en-US')}.00`, { type: 'currency', value: b, style: 'money' })}${cell(`${(((b - a) / a) * 100).toFixed(1)}%`, { type: 'percentage', value: (b - a) / a, style: b > a ? 'up' : 'down' })}</table:table-row>`),
    `<table:table-row>${cell('Updated')}${cell('21/11/2026', { type: 'date', value: '2026-11-21' })}</table:table-row>`,
    '<table:table-row table:number-rows-repeated="1048570"><table:table-cell table:number-columns-repeated="1024"/></table:table-row>',
  ];
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:automatic-styles>
<style:style style:name="co1" style:family="table-column"><style:table-column-properties style:column-width="3.5cm"/></style:style>
<style:style style:name="co2" style:family="table-column"><style:table-column-properties style:column-width="2.4cm"/></style:style>
<style:style style:name="rTitle" style:family="table-row"><style:table-row-properties style:row-height="0.9cm"/></style:style>
<style:style style:name="title" style:family="table-cell"><style:table-cell-properties fo:background-color="#2f6fde" style:vertical-align="middle"/><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="16pt" fo:font-weight="bold" fo:color="#ffffff"/></style:style>
<style:style style:name="head" style:family="table-cell"><style:table-cell-properties fo:background-color="#dde7fb" fo:border-bottom="0.06pt solid #2f6fde"/><style:text-properties fo:font-weight="bold"/></style:style>
<style:style style:name="money" style:family="table-cell"><style:paragraph-properties fo:text-align="end"/></style:style>
<style:style style:name="up" style:family="table-cell"><style:paragraph-properties fo:text-align="end"/><style:text-properties fo:color="#c00000"/></style:style>
<style:style style:name="down" style:family="table-cell"><style:paragraph-properties fo:text-align="end"/><style:text-properties fo:color="#21a179"/></style:style>
</office:automatic-styles><office:body><office:spreadsheet><table:table table:name="Budget"><table:table-column table:style-name="co1"/><table:table-column table:style-name="co2" table:number-columns-repeated="3"/>${rows.join('')}</table:table>
<table:table table:name="Notes"><table:table-row>${cell('Second sheet: OpenDocument spreadsheets can hold several tables.')}</table:table-row></table:table></office:spreadsheet></office:body></office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${NS}><office:styles><style:default-style style:family="table-cell"><style:text-properties fo:font-size="10pt" style:font-name="Arial"/></style:default-style></office:styles></office:document-styles>`;
  return pack('application/vnd.oasis.opendocument.spreadsheet', content, styles);
}

/** Two slides: a master background bar, a title, a custom shape with enhanced geometry, a list. */
export function buildOdp() {
  const styles = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${NS}><office:styles>
<style:style style:name="standard" style:family="graphic"><style:graphic-properties draw:fill="solid" draw:fill-color="#729fcf" svg:stroke-color="#3465a4"/><style:text-properties fo:font-size="18pt" style:font-name="Liberation Sans"/></style:style>
<draw:gradient draw:name="sky" draw:style="linear" draw:start-color="#2f6fde" draw:end-color="#8e5cd9" draw:angle="900"/>
</office:styles><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout>
<style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#ffffff"/></style:style>
<style:style style:name="bar" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="gradient" draw:fill-gradient-name="sky" draw:stroke="none"/></style:style>
</office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="Mdp1"><draw:custom-shape draw:style-name="bar" svg:x="0cm" svg:y="14.95cm" svg:width="28cm" svg:height="0.8cm"><draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="rectangle" draw:enhanced-path="M 0 0 L 21600 0 21600 21600 0 21600 Z N"/></draw:custom-shape></style:master-page></office:master-styles></office:document-styles>`;
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS}><office:automatic-styles>
<style:style style:name="dp2" style:family="drawing-page"><style:drawing-page-properties presentation:transition-type="automatic" smil:type="fade" presentation:transition-speed="medium"/></style:style>
<style:style style:name="title" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="none" draw:stroke="none" draw:textarea-vertical-align="middle"/><style:text-properties fo:font-size="36pt" fo:font-weight="bold" fo:color="#1f2a44"/></style:style>
<style:style style:name="body" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="none" draw:stroke="none"/><style:text-properties fo:font-size="20pt" fo:color="#333333"/></style:style>
<style:style style:name="star" style:family="graphic" style:parent-style-name="standard"><style:graphic-properties draw:fill="solid" draw:fill-color="#ffc000" svg:stroke-color="#ed7d31" svg:stroke-width="0.08cm"/></style:style>
<style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/></style:style>
<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="●"><style:list-level-properties text:space-before="0.3cm" text:min-label-width="0.6cm"/></text:list-level-style-bullet></text:list-style>
</office:automatic-styles><office:body><office:presentation>
<draw:page draw:name="Slide 1" draw:master-page-name="Default"><draw:frame presentation:class="title" draw:style-name="title" svg:x="2cm" svg:y="4cm" svg:width="24cm" svg:height="3cm"><draw:text-box><text:p text:style-name="P1">OpenDocument presentation</text:p></draw:text-box></draw:frame>
<draw:custom-shape draw:style-name="star" svg:x="12cm" svg:y="8.5cm" svg:width="4cm" svg:height="4cm"><draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="star5" draw:modifiers="8100" draw:enhanced-path="M 10800 0 L ?f1 ?f2 21600 8260 ?f3 ?f4 17476 21600 10800 ?f5 4124 21600 ?f6 ?f4 0 8260 ?f7 ?f2 Z N"><draw:equation draw:name="f0" draw:formula="$0"/><draw:equation draw:name="f1" draw:formula="10800+?f0*0.36"/><draw:equation draw:name="f2" draw:formula="8260"/><draw:equation draw:name="f3" draw:formula="21600-?f0*0.95"/><draw:equation draw:name="f4" draw:formula="13300"/><draw:equation draw:name="f5" draw:formula="17000"/><draw:equation draw:name="f6" draw:formula="?f0*0.95"/><draw:equation draw:name="f7" draw:formula="10800-?f0*0.36"/></draw:enhanced-geometry></draw:custom-shape></draw:page>
<draw:page draw:name="Slide 2" draw:master-page-name="Default" draw:style-name="dp2"><draw:frame presentation:class="title" draw:style-name="title" svg:x="2cm" svg:y="1cm" svg:width="24cm" svg:height="2.5cm"><draw:text-box><text:p>What maps where</text:p></draw:text-box></draw:frame>
<draw:frame presentation:class="outline" draw:style-name="body" svg:x="2cm" svg:y="4cm" svg:width="24cm" svg:height="9cm"><draw:text-box><text:list text:style-name="L1"><text:list-item><text:p>Pages and master pages become slides and layouts</text:p></text:list-item><text:list-item><text:p>Custom shapes keep their own formula geometry</text:p></text:list-item><text:list-item><text:p>Transitions play in the slideshow</text:p></text:list-item></text:list></draw:text-box></draw:frame>
<presentation:notes><draw:frame presentation:class="notes"><draw:text-box><text:p>Speaker notes come across too.</text:p></draw:text-box></draw:frame></presentation:notes></draw:page>
</office:presentation></office:body></office:document-content>`;
  return pack('application/vnd.oasis.opendocument.presentation', content, styles);
}
