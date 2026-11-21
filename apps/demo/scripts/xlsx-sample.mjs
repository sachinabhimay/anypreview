// Builds a feature-rich XLSX by hand, straight from ECMA-376 SpreadsheetML.
// Used for the demo sample and as a test fixture for the parser.
import { strToU8, zipSync } from 'fflate';
import { chartXml, CHART_CONTENT_TYPE } from './chart-sample.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Excel serial for a UTC date. */
const serial = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;

class Styles {
  numFmts = [];
  fonts = ['<font><sz val="11"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font>'];
  fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  /** Differential formats for conditional formatting. */
  dxfs = [];
  #cache = new Map();

  #add(list, xml) {
    const i = list.indexOf(xml);
    if (i >= 0) return i;
    list.push(xml);
    return list.length - 1;
  }

  numFmt(code) {
    const existing = this.numFmts.find((f) => f.code === code);
    if (existing) return existing.id;
    const id = 164 + this.numFmts.length;
    this.numFmts.push({ id, code });
    return id;
  }

  /** style({ font: '<b/><sz val="14"/>', fill: '<patternFill .../>', border: '...', numFmt: 'code' | id, align: 'horizontal="center"' }) */
  style({ font = '', fill, border, numFmt = 0, align } = {}) {
    const key = JSON.stringify(arguments[0] ?? {});
    if (this.#cache.has(key)) return this.#cache.get(key);
    const fontId = font ? this.#add(this.fonts, `<font>${font}${font.includes('<sz') ? '' : '<sz val="11"/>'}${font.includes('<color') ? '' : '<color theme="1"/>'}${font.includes('<name') ? '' : '<name val="Calibri"/>'}</font>`) : 0;
    const fillId = fill ? this.#add(this.fills, `<fill>${fill}</fill>`) : 0;
    const borderId = border ? this.#add(this.borders, `<border>${border}</border>`) : 0;
    const fmtId = typeof numFmt === 'number' ? numFmt : this.numFmt(numFmt);
    const attrs = `numFmtId="${fmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"`;
    const xml = align ? `<xf ${attrs} applyAlignment="1"><alignment ${align}/></xf>` : `<xf ${attrs}/>`;
    const id = this.#add(this.xfs, xml);
    this.#cache.set(key, id);
    return id;
  }

  dxf(xml) {
    this.dxfs.push(xml);
    return this.dxfs.length - 1;
  }

  xml() {
    const nf = this.numFmts.length ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((f) => `<numFmt numFmtId="${f.id}" formatCode="${esc(f.code)}"/>`).join('')}</numFmts>` : '';
    return `${XML}<styleSheet ${NS}>${nf}<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts><fills count="${this.fills.length}">${this.fills.join('')}</fills><borders count="${this.borders.length}">${this.borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${this.dxfs.length ? `<dxfs count="${this.dxfs.length}">${this.dxfs.map((d) => `<dxf>${d}</dxf>`).join('')}</dxfs>` : ''}</styleSheet>`;
  }
}

class Strings {
  items = [];
  index(xml) {
    const i = this.items.indexOf(xml);
    if (i >= 0) return i;
    this.items.push(xml);
    return this.items.length - 1;
  }
  text(s) {
    return this.index(`<si><t xml:space="preserve">${esc(s)}</t></si>`);
  }
  rich(runs) {
    return this.index(`<si>${runs.map(([text, rPr]) => `<r>${rPr ? `<rPr>${rPr}</rPr>` : ''}<t xml:space="preserve">${esc(text)}</t></r>`).join('')}</si>`);
  }
  xml() {
    return `${XML}<sst ${NS} count="${this.items.length}" uniqueCount="${this.items.length}">${this.items.join('')}</sst>`;
  }
}

class SheetBuilder {
  rows = new Map();
  cols = [];
  merges = [];
  links = [];
  rowProps = new Map();
  constructor(strings) {
    this.strings = strings;
  }
  /** set('B2', value, style, { formula, rich }) */
  set(ref, value, s = 0, opts = {}) {
    const row = Number(ref.match(/\d+/)[0]);
    if (!this.rows.has(row)) this.rows.set(row, []);
    let inner = '';
    let t = '';
    if (opts.formula) inner += `<f>${esc(opts.formula)}</f>`;
    if (opts.rich) {
      t = ' t="s"';
      inner += `<v>${this.strings.rich(opts.rich)}</v>`;
    } else if (opts.error) {
      t = ' t="e"';
      inner += `<v>${esc(value)}</v>`;
    } else if (typeof value === 'string') {
      if (opts.formula) {
        t = ' t="str"';
        inner += `<v>${esc(value)}</v>`;
      } else {
        t = ' t="s"';
        inner += `<v>${this.strings.text(value)}</v>`;
      }
    } else if (typeof value === 'boolean') {
      t = ' t="b"';
      inner += `<v>${value ? 1 : 0}</v>`;
    } else if (typeof value === 'number') {
      inner += `<v>${value}</v>`;
    }
    this.rows.get(row).push(`<c r="${ref}"${s ? ` s="${s}"` : ''}${t}>${inner}</c>`);
    return this;
  }
  xml({ frozen, gridLines = true, tabColor, extra = '' } = {}) {
    const pane = frozen
      ? `<pane${frozen.cols ? ` xSplit="${frozen.cols}"` : ''}${frozen.rows ? ` ySplit="${frozen.rows}"` : ''} topLeftCell="${frozen.topLeft}" activePane="bottomRight" state="frozen"/>`
      : '';
    const rows = [...this.rows.keys()].sort((a, b) => a - b).map((r) => {
      const p = this.rowProps.get(r);
      const attrs = p?.ht ? ` ht="${p.ht}" customHeight="1"` : '';
      return `<row r="${r}"${attrs}>${this.rows.get(r).join('')}</row>`;
    });
    const cols = this.cols.length ? `<cols>${this.cols.map(([min, max, w]) => `<col min="${min}" max="${max}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const merges = this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const links = this.links.length ? `<hyperlinks>${this.links.map(([ref, rid, loc]) => `<hyperlink ref="${ref}"${rid ? ` r:id="${rid}"` : ''}${loc ? ` location="${esc(loc)}"` : ''}/>`).join('')}</hyperlinks>` : '';
    return `${XML}<worksheet ${NS}>${tabColor ? `<sheetPr><tabColor ${tabColor}/></sheetPr>` : ''}<sheetViews><sheetView workbookViewId="0"${gridLines ? '' : ' showGridLines="0"'}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows.join('')}</sheetData>${merges}${links}${extra}</worksheet>`;
  }
}

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office Theme"><a:themeElements><a:clrScheme name="Office">
<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
<a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2>
<a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3>
<a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6>
<a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme>
<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>
<a:fmtScheme name="Office"/></a:themeElements></a:theme>`;

export function buildSampleXlsx() {
  const st = new Styles();
  const ss = new Strings();
  const thin = (c = 'theme="0" tint="-0.249977111117893"') => `<left style="thin"><color ${c}/></left><right style="thin"><color ${c}/></right><top style="thin"><color ${c}/></top><bottom style="thin"><color ${c}/></bottom><diagonal/>`;
  const solid = (color) => `<patternFill patternType="solid"><fgColor ${color}/><bgColor indexed="64"/></patternFill>`;

  // ---------- Summary ----------
  const sum = new SheetBuilder(ss);
  const title = st.style({ font: '<b/><sz val="18"/><color theme="0"/>', fill: solid('theme="4"'), align: 'horizontal="center" vertical="center"' });
  const subtitle = st.style({ font: '<i/><color theme="1" tint="0.34998626667073579"/>', align: 'horizontal="center"' });
  const header = st.style({ font: '<b/><color theme="4" tint="-0.249977111117893"/>', fill: solid('theme="4" tint="0.79998168889431442"'), border: '<left/><right/><top/><bottom style="medium"><color theme="4"/></bottom><diagonal/>', align: 'horizontal="center"' });
  const month = st.style({ numFmt: 'mmm yyyy', border: thin() });
  const money = st.style({ numFmt: 8, border: thin() });
  const pct = st.style({ numFmt: '0.0%', border: thin() });
  const totalLabel = st.style({ font: '<b/>', border: '<left/><right/><top style="double"><color auto="1"/></top><bottom/><diagonal/>' });
  const totalMoney = st.style({ font: '<b/>', numFmt: 8, border: '<left/><right/><top style="double"><color auto="1"/></top><bottom/><diagonal/>' });
  const totalPct = st.style({ font: '<b/>', numFmt: '0.0%', border: '<left/><right/><top style="double"><color auto="1"/></top><bottom/><diagonal/>' });

  sum.cols.push([1, 1, 14], [2, 4, 15], [5, 5, 11], [6, 6, 4], [7, 7, 34]);
  sum.set('A1', 'Quarterly budget', title).merges.push('A1:E1');
  sum.rowProps.set(1, { ht: 36 });
  sum.set('A2', 'All figures in USD · generated for the doc-preview demo', subtitle).merges.push('A2:E2');
  ['Month', 'Revenue', 'Costs', 'Profit', 'Margin'].forEach((h, i) => sum.set(`${'ABCDE'[i]}3`, h, header));
  const data = [
    [serial(2026, 1, 1), 48200, 31750.5],
    [serial(2026, 2, 1), 51900, 33120],
    [serial(2026, 3, 1), 39800, 42410.25],
    [serial(2026, 4, 1), 56300, 35980],
    [serial(2026, 5, 1), 61250.75, 38400],
    [serial(2026, 6, 1), 58900, 36150],
  ];
  data.forEach(([d, rev, cost], i) => {
    const r = i + 4;
    sum.set(`A${r}`, d, month).set(`B${r}`, rev, money).set(`C${r}`, cost, money);
    sum.set(`D${r}`, rev - cost, money, { formula: `B${r}-C${r}` }).set(`E${r}`, (rev - cost) / rev, pct, { formula: `D${r}/B${r}` });
  });
  const tRev = data.reduce((a, d) => a + d[1], 0);
  const tCost = data.reduce((a, d) => a + d[2], 0);
  sum.set('A10', 'Total', totalLabel).set('B10', tRev, totalMoney, { formula: 'SUM(B4:B9)' }).set('C10', tCost, totalMoney, { formula: 'SUM(C4:C9)' });
  sum.set('D10', tRev - tCost, totalMoney, { formula: 'SUM(D4:D9)' }).set('E10', (tRev - tCost) / tRev, totalPct, { formula: 'D10/B10' });

  const noteHead = st.style({ font: '<b/><color theme="4"/>' });
  const wrap = st.style({ align: 'vertical="top" wrapText="1"', fill: solid('theme="7" tint="0.79998168889431442"'), border: thin('theme="7"') });
  sum.set('G3', 'Notes', noteHead);
  sum.set('G4', 'March costs include a one-off equipment purchase, which is why profit went negative that month. Long text wraps inside the cell.', wrap).merges.push('G4:G7');
  sum.set('A12', 'Spills into empty neighbours: text that is wider than its column keeps going, just like in Excel.', 0);
  sum.set('A13', '', 0, { rich: [['Rich text: ', null], ['bold', '<b/><sz val="11"/><color theme="1"/><rFont val="Calibri"/>'], [', ', null], ['red italic', '<i/><sz val="11"/><color rgb="FFC00000"/><rFont val="Calibri"/>'], [' and ', null], ['big', '<sz val="16"/><color theme="4"/><rFont val="Calibri"/>']] });
  const link = st.style({ font: '<u/><color theme="10"/>' });
  sum.set('A14', 'Open example.com', link).links.push(['A14', 'rId1']);
  sum.set('B14', 'Jump to Data!A1', link).links.push(['B14', null, 'Data!A1']);
  sum.set('A15', '#DIV/0!', st.style({ align: 'horizontal="center"' }), { error: true, formula: '1/0' });
  sum.set('B15', true, 0).set('C15', 'centred', st.style({ align: 'horizontal="center"' })).set('D15', 'indented', st.style({ align: 'horizontal="left" indent="2"' }));
  sum.set('E15', 'right', st.style({ align: 'horizontal="right"' }));
  sum.set('A16', 'Gradient', st.style({ font: '<b/><color theme="0"/>', fill: '<gradientFill degree="0"><stop position="0"><color theme="4"/></stop><stop position="1"><color theme="5"/></stop></gradientFill>', align: 'horizontal="center"' })).merges.push('A16:C16');
  sum.set('D16', 'Strike', st.style({ font: '<strike/>' })).set('E16', 'Courier', st.style({ font: '<name val="Courier New"/><sz val="10"/>' }));

  // ---------- Data ----------
  const dataSheet = new SheetBuilder(ss);
  const dh = st.style({ font: '<b/><color theme="0"/>', fill: solid('theme="9"'), align: 'horizontal="center"' });
  const zebra = st.style({ fill: solid('theme="9" tint="0.79998168889431442"') });
  const zebraMoney = st.style({ fill: solid('theme="9" tint="0.79998168889431442"'), numFmt: 4 });
  const zebraDate = st.style({ fill: solid('theme="9" tint="0.79998168889431442"'), numFmt: 'yyyy-mm-dd' });
  const plainMoney = st.style({ numFmt: 4 });
  const plainDate = st.style({ numFmt: 'yyyy-mm-dd' });
  dataSheet.cols.push([1, 1, 10], [2, 2, 24], [3, 3, 8], [4, 5, 12], [6, 6, 10], [7, 7, 12]);
  ['SKU', 'Product', 'Qty', 'Unit price', 'Total', 'In stock', 'Restocked'].forEach((h, i) => dataSheet.set(`${'ABCDEFG'[i]}1`, h, dh));
  const products = ['Widget', 'Gadget', 'Doohickey', 'Sprocket', 'Gizmo', 'Thingamajig', 'Whatsit', 'Contraption'];
  for (let i = 0; i < 60; i++) {
    const r = i + 2;
    const z = i % 2 === 1;
    const qty = (i * 37) % 120;
    const price = Math.round((3 + ((i * 7.31) % 40)) * 100) / 100;
    dataSheet.set(`A${r}`, `P-${String(1000 + i)}`, z ? zebra : 0)
      .set(`B${r}`, `${products[i % products.length]} ${'ABCDEFGH'[i % 8]}${i}`, z ? zebra : 0)
      .set(`C${r}`, qty, z ? zebra : 0)
      .set(`D${r}`, price, z ? zebraMoney : plainMoney)
      .set(`E${r}`, Math.round(qty * price * 100) / 100, z ? zebraMoney : plainMoney, { formula: `C${r}*D${r}` })
      .set(`F${r}`, qty > 10, z ? zebra : 0)
      .set(`G${r}`, serial(2026, 1 + (i % 12), 1 + (i % 28)), z ? zebraDate : plainDate);
  }

  // ---------- Formats ----------
  const fmt = new SheetBuilder(ss);
  const fh = st.style({ font: '<b/>', border: '<left/><right/><top/><bottom style="thin"><color auto="1"/></bottom><diagonal/>' });
  const code = st.style({ font: '<name val="Courier New"/><sz val="10"/><color theme="1" tint="0.249977111117893"/>' });
  fmt.cols.push([1, 1, 38], [2, 2, 16], [3, 3, 30]);
  fmt.set('A1', 'Format code', fh).set('B1', 'Raw value', fh).set('C1', 'Displayed', fh);
  const samples = [
    ['General', 1234.5678],
    ['0.00', 3.14159],
    ['#,##0', 1234567],
    ['#,##0.00 "kg"', 72.5],
    ['0.0%', 0.4567],
    ['"$"#,##0.00_);[Red]("$"#,##0.00)', -1234.5],
    ['[Green]#,##0;[Red]-#,##0;"zero"', -42],
    ['[Green]#,##0;[Red]-#,##0;"zero"', 0],
    ['[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', 2750000],
    ['0.00E+00', 0.000123],
    ['# ?/?', 2.75],
    ['yyyy-mm-dd', serial(2026, 11, 21)],
    ['dddd, mmmm d, yyyy', serial(2026, 11, 21)],
    ['h:mm AM/PM', 0.6875],
    ['[h]:mm:ss', 1.5034722],
    ['000-000-0000', 5551234567],
    ['@" (text)"', 'hello'],
  ];
  samples.forEach(([c, v], i) => {
    const r = i + 2;
    fmt.set(`A${r}`, c, code).set(`B${r}`, v, 0).set(`C${r}`, v, typeof v === 'string' ? st.style({ numFmt: c }) : st.style({ numFmt: c }));
  });

  // ---------- Rules: conditional formatting, comments, numbers too wide for their column ----------
  const rules = new SheetBuilder(ss);
  rules.cols.push([1, 1, 12], [2, 2, 16], [3, 3, 11], [4, 4, 9], [5, 5, 14], [6, 6, 11], [7, 7, 6]);
  ['Region', 'Sales', 'Growth', 'Score', 'Status', 'Change', 'Narrow'].forEach((h, i) => rules.set(`${'ABCDEFG'[i]}1`, h, dh));
  const regions = [
    ['North', 12400, 0.12, 91, 'On track', 340],
    ['South', 8300, -0.04, 64, 'Late', -120],
    ['East', 15100, 0.21, 78, 'On track', 1250],
    ['West', 5600, 0.01, 42, 'Late (blocked)', -560],
    ['Central', 9900, -0.09, 55, 'Done', 80],
    ['North', 11200, 0.06, 87, 'Done', 1720],
  ];
  const growthFmt = st.style({ numFmt: '0%' });
  const changeFmt = st.style({ numFmt: '#,##0' });
  regions.forEach(([region, sales, growth, score, status, change], i) => {
    const r = i + 2;
    rules.set(`A${r}`, region).set(`B${r}`, sales, plainMoney).set(`C${r}`, growth, growthFmt).set(`D${r}`, score);
    rules.set(`E${r}`, status).set(`F${r}`, change, changeFmt);
  });
  rules.set('G2', 1234567.891).set('G3', 3.14159265358979).set('G4', serial(2026, 11, 21), plainDate).set('G5', 7);
  rules.set('A9', 'Hover the red and purple corners for a note and a comment thread.');
  const red = st.dxf('<font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill>');
  const greenBold = st.dxf('<font><b/><color rgb="FF006100"/></font><fill><patternFill><bgColor rgb="FFC6EFCE"/></patternFill></fill>');
  const dupe = st.dxf('<font><i/><color rgb="FF9C5700"/></font><fill><patternFill><bgColor rgb="FFFFEB9C"/></patternFill></fill>');
  const topBorder = st.dxf('<border><left style="thin"><color rgb="FF4472C4"/></left><right style="thin"><color rgb="FF4472C4"/></right><top style="thin"><color rgb="FF4472C4"/></top><bottom style="thin"><color rgb="FF4472C4"/></bottom></border>');
  const X14 = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';
  const cf = [
    '<conditionalFormatting sqref="A2:A7"><cfRule type="duplicateValues" dxfId="' + dupe + '" priority="7"/></conditionalFormatting>',
    '<conditionalFormatting sqref="B2:B7"><cfRule type="dataBar" priority="1"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF638EC6"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" ' + X14 + '><x14:id>{00000000-0000-0000-0000-000000000001}</x14:id></ext></extLst></cfRule><cfRule type="top10" dxfId="' + topBorder + '" priority="6" rank="1"/></conditionalFormatting>',
    '<conditionalFormatting sqref="C2:C7"><cfRule type="iconSet" priority="2"><iconSet iconSet="3Arrows"><cfvo type="percent" val="0"/><cfvo type="num" val="0"/><cfvo type="num" val="0.1"/></iconSet></cfRule></conditionalFormatting>',
    '<conditionalFormatting sqref="D2:D7"><cfRule type="colorScale" priority="3"><colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/><color rgb="FFF8696B"/><color rgb="FFFFEB84"/><color rgb="FF63BE7B"/></colorScale></cfRule></conditionalFormatting>',
    '<conditionalFormatting sqref="E2:E7"><cfRule type="containsText" dxfId="' + red + '" priority="4" operator="containsText" text="late"><formula>NOT(ISERROR(SEARCH("late",E2)))</formula></cfRule></conditionalFormatting>',
    '<conditionalFormatting sqref="F2:F7"><cfRule type="cellIs" dxfId="' + greenBold + '" priority="5" operator="greaterThan"><formula>1000</formula></cfRule><cfRule type="dataBar" priority="8"><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="FF63BE7B"/></dataBar><extLst><ext uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}" ' + X14 + '><x14:id>{00000000-0000-0000-0000-000000000002}</x14:id></ext></extLst></cfRule></conditionalFormatting>',
    '<conditionalFormatting sqref="A2:F7"><cfRule type="expression" dxfId="' + st.dxf('<font><b/></font>') + '" priority="9"><formula>$D2&gt;=85</formula></cfRule></conditionalFormatting>',
  ].join('');
  const x14bar = (id, extra) => `<x14:cfRule type="dataBar" id="{00000000-0000-0000-0000-00000000000${id}}"><x14:dataBar minLength="0" maxLength="100" ${extra}><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:negativeFillColor rgb="FFFF0000"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule>`;
  const ext = `<extLst><ext uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}" ${X14}><x14:conditionalFormattings>`
    + `<x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">${x14bar(1, 'gradient="0"')}<xm:sqref>B2:B7</xm:sqref></x14:conditionalFormatting>`
    + `<x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">${x14bar(2, 'border="1"').replace('<x14:negativeFillColor', '<x14:borderColor rgb="FF63BE7B"/><x14:negativeFillColor')}<xm:sqref>F2:F7</xm:sqref></x14:conditionalFormatting>`
    + `</x14:conditionalFormattings></ext></extLst>`;

  const hidden = new SheetBuilder(ss);
  hidden.set('A1', 'This sheet is hidden and should not appear as a tab.');

  const sheets = [
    ['Summary', sum.xml({ frozen: { rows: 3, topLeft: 'A4' }, tabColor: 'theme="4"' }), '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/>'],
    ['Data', dataSheet.xml({ frozen: { rows: 1, cols: 1, topLeft: 'B2' }, tabColor: 'rgb="FF70AD47"' })],
    ['Formats', fmt.xml({ gridLines: false })],
    ['Rules', rules.xml({ extra: cf + ext }), '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments1.xml"/><Relationship Id="rId2" Type="http://schemas.microsoft.com/office/2017/10/relationships/threadedComment" Target="../threadedComments/threadedComment1.xml"/>'],
    ['Secret', hidden.xml(), null, 'hidden'],
  ];
  // The Summary sheet gets a drawing with a line chart below the table.
  sheets[0][1] = sheets[0][1].replace('</worksheet>', '<drawing r:id="rIdDraw"/></worksheet>');
  sheets[0][2] += `<Relationship Id="rIdDraw" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>`;

  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/drawings/drawing2.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="${CHART_CONTENT_TYPE}"/><Override PartName="/xl/charts/chart2.xml" ContentType="${CHART_CONTENT_TYPE}"/><Override PartName="/xl/chartsheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml"/><Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/><Override PartName="/xl/threadedComments/threadedComment1.xml" ContentType="application/vnd.ms-excel.threadedcomments+xml"/><Override PartName="/xl/persons/person.xml" ContentType="application/vnd.ms-excel.person+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook ${NS}><workbookPr defaultThemeVersion="166925"/><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets.map(([name, , , state], i) => `<sheet name="${esc(name)}" sheetId="${i + 1}"${state ? ` state="${state}"` : ''} r:id="rId${i + 1}"/>`).join('')}<sheet name="Cost mix" sheetId="${sheets.length + 1}" r:id="rIdCS"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdCS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/><Relationship Id="rId90" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId91" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId92" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId93" Type="http://schemas.microsoft.com/office/2017/10/relationships/person" Target="persons/person.xml"/></Relationships>`,
    'xl/theme/theme1.xml': THEME,
  };
  sheets.forEach(([, xml, rels], i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = xml;
    if (rels) files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`;
  });
  // Drawings: a line chart anchored on Summary (A18:F34) and a pie chart filling the chart sheet.
  const XDR = 'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"';
  const frame = (name) => `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="${name}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
  const drawRels = (chart) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/${chart}"/></Relationships>`;
  files['xl/drawings/drawing1.xml'] = `${XML}<xdr:wsDr ${XDR}><xdr:twoCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>17</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>34</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>${frame('Revenue chart')}<xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
  files['xl/drawings/_rels/drawing1.xml.rels'] = drawRels('chart1.xml');
  files['xl/drawings/drawing2.xml'] = `${XML}<xdr:wsDr ${XDR}><xdr:absoluteAnchor><xdr:pos x="0" y="0"/><xdr:ext cx="8661400" cy="6286500"/>${frame('Cost mix')}<xdr:clientData/></xdr:absoluteAnchor></xdr:wsDr>`;
  files['xl/drawings/_rels/drawing2.xml.rels'] = drawRels('chart2.xml');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'];
  files['xl/charts/chart1.xml'] = chartXml({
    title: 'Revenue and costs',
    categories: months,
    plots: [{ type: 'line', series: [{ name: 'Revenue', values: data.map((d) => d[1]), fmt: '"$"#,##0' }, { name: 'Costs', values: data.map((d) => d[2]), fmt: '"$"#,##0', color: 'ED7D31' }] }],
  });
  files['xl/charts/chart2.xml'] = chartXml({
    title: 'Cost mix (H1)',
    categories: ['Salaries', 'Infrastructure', 'Licences', 'Travel', 'Other'],
    plots: [{ type: 'doughnut', series: [{ name: 'Cost', values: [118000, 54000, 21000, 9800, 14010], fmt: '"$"#,##0', labels: '"$"#,##0,"k"' }] }],
    legend: 'r',
  });
  files['xl/chartsheets/sheet1.xml'] = `${XML}<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr/><sheetViews><sheetView workbookViewId="0"/></sheetViews><drawing r:id="rId1"/></chartsheet>`;
  files['xl/chartsheets/_rels/sheet1.xml.rels'] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing2.xml"/></Relationships>`;

  // A legacy note on A1 and a threaded comment with a reply on B1 (Excel also writes a placeholder note for it).
  files['xl/comments1.xml'] = `${XML}<comments ${NS}><authors><author>Dana Reviewer</author><author>tc={B1}</author></authors><commentList>`
    + `<comment ref="A1" authorId="0"><text><r><rPr><b/><sz val="9"/><color indexed="81"/><rFont val="Tahoma"/></rPr><t xml:space="preserve">Dana Reviewer:</t></r><r><rPr><sz val="9"/><color indexed="81"/><rFont val="Tahoma"/></rPr><t xml:space="preserve">
Regions repeat on purpose: duplicates are highlighted.</t></r></text></comment>`
    + `<comment ref="B1" authorId="1"><text><t>[Threaded comment] Your version of Excel allows you to read this threaded comment.</t></text></comment>`
    + `</commentList></comments>`;
  files['xl/threadedComments/threadedComment1.xml'] = `${XML}<ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">`
    + `<threadedComment ref="B1" dT="2026-11-20T09:30:00.00" personId="{11111111-0000-0000-0000-000000000001}" id="{22222222-0000-0000-0000-000000000001}"><text>Should the bars start at zero?</text></threadedComment>`
    + `<threadedComment ref="B1" dT="2026-11-20T10:05:00.00" personId="{11111111-0000-0000-0000-000000000002}" id="{22222222-0000-0000-0000-000000000002}" parentId="{22222222-0000-0000-0000-000000000001}"><text>Yes, they use the min and max of the range here.</text></threadedComment>`
    + `</ThreadedComments>`;
  files['xl/persons/person.xml'] = `${XML}<personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"><person displayName="Sam Analyst" id="{11111111-0000-0000-0000-000000000001}" userId="sam" providerId="None"/><person displayName="Dana Reviewer" id="{11111111-0000-0000-0000-000000000002}" userId="dana" providerId="None"/></personList>`;

  // Strings and styles are complete only after every sheet has been built.
  files['xl/styles.xml'] = st.xml();
  files['xl/sharedStrings.xml'] = ss.xml();

  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])));
}
