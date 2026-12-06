// Hand-built Rich Text Format sample (RTF 1.9.1) for the demo and as a parser fixture. It is written
// the way Word writes RTF, and touches every feature the reader supports: fonts and colours, character
// and paragraph formatting, both list syntaxes (\ls and Word 6 \pn), a table with merged cells, a PNG
// picture, links, bookmarks, a footnote, headers and footers, Unicode and code-page text, and an
// unknown ignorable destination that must not show.

/** Hex for \pict data, in lines of 128 digits as Word writes it. */
const hexLines = (bytes) => Buffer.from(bytes).toString('hex').replace(/(.{128})/g, '$1\n');

/** Text to RTF: escapes, and \uN with a "?" fallback for anything outside ASCII. */
const t = (s) =>
  [...String(s)]
    .map((ch) => {
      const c = ch.codePointAt(0);
      if (ch === '\\' || ch === '{' || ch === '}') return `\\${ch}`;
      if (c < 0x80) return ch;
      // Astral characters become a surrogate pair of \u words (signed 16-bit, as RTF wants).
      const units = c > 0xffff ? [0xd800 + ((c - 0x10000) >> 10), 0xdc00 + ((c - 0x10000) & 0x3ff)] : [c];
      return units.map((u) => `\\u${u > 0x7fff ? u - 0x10000 : u}?`).join('');
    })
    .join('');

/**
 * @param {{ png: Uint8Array, pngWidth: number, pngHeight: number }} opts
 * @returns {Uint8Array}
 */
export function buildRichRtf({ png, pngWidth, pngHeight }) {
  const P = '\\pard\\plain\\sa160\\sl276\\slmult1\\f0\\fs22 ';
  const H1 = '\\pard\\plain\\s1\\outlinelevel0\\keepn\\sb120\\sa200\\f1\\fs40\\b\\cf2 ';
  const H2 = '\\pard\\plain\\s2\\outlinelevel1\\keepn\\sb240\\sa120\\f1\\fs28\\b\\cf2 ';
  const cellBorders = ['t', 'l', 'b', 'r'].map((s) => `\\clbrdr${s}\\brdrs\\brdrw10\\brdrcf7`).join('');
  const row = (cells, { header = false } = {}) => {
    const defs = cells.map((c) => `${c.vmerge ?? ''}${c.hmerge ?? ''}${c.fill ? `\\clcbpat${c.fill}` : ''}\\clvertalc${cellBorders}\\cellx${c.right}`).join('');
    const text = cells.map((c) => `\\pard\\plain\\intbl\\sa0${c.align ?? '\\ql'}\\f1\\fs20${header ? '\\b\\cf8' : ''} ${t(c.text ?? '')}\\cell`).join('\n');
    return `\\trowd\\trgaph108\\trleft0${header ? '\\trhdr' : ''}\\trrh360${defs}\n${text}\n\\row\n`;
  };
  const rtf = String.raw`{\rtf1\ansi\ansicpg1252\deff0\deflang1033\deftab720
{\fonttbl{\f0\froman\fcharset0\fprq2 Times New Roman;}{\f1\fswiss\fcharset0\fprq2 Arial;}{\f2\fmodern\fcharset0\fprq1 Courier New;}{\f3\ftech\fcharset2\fprq2 Symbol;}{\f4\froman\fcharset204\fprq2 Times New Roman{\*\falt Times New Roman Cyr};}{\f5\fnil\fcharset128\fprq1 MS Mincho;}}
{\colortbl;\red0\green0\blue0;\red31\green78\blue121;\red192\green0\blue0;\red255\green255\blue0;\red221\green235\blue247;\red0\green112\blue192;\red127\green127\blue127;\red255\green255\blue255;\red242\green242\blue242;}
{\stylesheet{\ql\sa160\f0\fs22 Normal;}{\s1\outlinelevel0\keepn\f1\fs40\b heading 1;}{\s2\outlinelevel1\keepn\f1\fs28\b heading 2;}}
{\*\listtable
{\list\listtemplateid1\listhybrid{\listlevel\levelnfc23\levelstartat1\levelfollow0{\leveltext\'01\u-3913 ?;}{\levelnumbers;}\f3\fi-360\li720}{\listlevel\levelnfc23\levelstartat1\levelfollow0{\leveltext\'01o;}{\levelnumbers;}\f2\fi-360\li1440}\listid100}
{\list\listtemplateid2{\listlevel\levelnfc0\levelstartat1\levelfollow0{\leveltext\'02\'00.;}{\levelnumbers\'01;}\fi-360\li720}{\listlevel\levelnfc4\levelstartat1\levelfollow0{\leveltext\'02\'01);}{\levelnumbers\'01;}\fi-360\li1440}\listid200}}
{\*\listoverridetable{\listoverride\listid100\listoverridecount0\ls1}{\listoverride\listid200\listoverridecount0\ls2}}
{\info{\title AnyPreview RTF sample}{\author AnyPreview}}
{\*\generator AnyPreview sample script;}
{\*\anypreviewprivate This text is in an unknown ignorable destination and must never appear.}
\paperw12240\paperh15840\margl1440\margr1440\margt1440\margb1440
\sectd\headery708\footery708
{\header\pard\plain\qr\f1\fs16\cf7 AnyPreview \endash  RTF sample\par}
{\footer\pard\plain\qc\f1\fs16\cf7 Page {\field{\*\fldinst PAGE}{\fldrslt 1}} of {\field{\*\fldinst NUMPAGES}{\fldrslt 1}}\par}
${H1}{\*\bkmkstart top}{\*\bkmkend top}Rich Text Format sample\par
${P}This document is {\b plain RTF}, read by AnyPreview's own parser and drawn by the Word page layout. It mixes {\b bold}, {\i italic}, {\ul underline}, {\uldb double} and {\ulwave wavy} underlines, {\strike strikethrough}, {\cf3 red text}, {\highlight4 highlighted} and {\chcbpat5 shaded} runs, {\scaps Small Caps}, H{\sub 2}O and E = mc{\super 2}, {\f2 monospace}, {\f1\fs30\cf6 large Arial} and {\fs16 small} text.{\super\chftn}{\footnote\pard\plain\sa0\f0\fs18{\super\chftn} Footnotes are read from \\footnote groups.}\par
${H2}Paragraphs\par
${P}\qc Centred paragraph.\par
${P}\qr Right-aligned paragraph.\par
${P}\qj\fi360 Justified, with a first-line indent: RTF keeps paragraph properties in the group state, so each \\pard starts afresh and every paragraph says what it needs. This one is long enough to wrap onto a second line.\par
${P}\li720\ri720\sb60\sa60\cbpat9\brdrl\brdrs\brdrw40\brdrcf6\brsp80 A quotation, indented half an inch on both sides, with a shaded background and a blue rule on its left.\par
${P}\tqr\tldot\tx9360 Dotted leader to a right tab\tab 42\par
${H2}Table\par
${row([{ text: 'Region', right: 2340, fill: 2 }, { text: 'Sales', right: 4590, fill: 2, hmerge: '\\clmgf', align: '\\qc' }, { right: 6840, fill: 2, hmerge: '\\clmrg' }, { text: 'Notes', right: 9360, fill: 2 }], { header: true })}${row([{ text: '', right: 2340, fill: 9 }, { text: 'Q1', right: 4590, fill: 9, align: '\\qc' }, { text: 'Q2', right: 6840, fill: 9, align: '\\qc' }, { text: '', right: 9360, fill: 9 }])}${row([{ text: 'North', right: 2340, vmerge: '\\clvmgf' }, { text: '1,200', right: 4590, align: '\\qr' }, { text: '1,350', right: 6840, align: '\\qr' }, { text: 'Merged down two rows', right: 9360, vmerge: '\\clvmgf' }])}${row([{ right: 2340, vmerge: '\\clvmrg' }, { text: '980', right: 4590, align: '\\qr' }, { text: '1,010', right: 6840, align: '\\qr' }, { right: 9360, vmerge: '\\clvmrg' }])}${row([{ text: 'South', right: 2340 }, { text: '760', right: 4590, align: '\\qr' }, { text: '845', right: 6840, align: '\\qr' }, { text: '', right: 9360 }])}${P}\sb120 Two list syntaxes follow.\par
${H2}Lists\par
${P}\fi-360\li720\ls1\ilvl0{\listtext\pard\plain\f3\fs22 \'b7\tab}Bullets from a Word 97 list table\par
${P}\fi-360\li1440\ls1\ilvl1{\listtext\pard\plain\f2\fs22 o\tab}a second level\par
${P}\fi-360\li720\ls1\ilvl0{\listtext\pard\plain\f3\fs22 \'b7\tab}and back to the first\par
${P}\fi-360\li720\ls2\ilvl0 Numbered items worked out from \\ls and \\ilvl\par
${P}\fi-360\li1440\ls2\ilvl1 with letters below\par
${P}\fi-360\li1440\ls2\ilvl1 counting on\par
${P}\fi-360\li720\ls2\ilvl0 then back to two\par
${P}\fi-360\li720{\*\pn\pnlvlbody\pnucrm\pnstart1\pnindent360\pnhang{\pntxta .}}Word 6 numbering (\\pn), in Roman numerals\par
${P}\fi-360\li720{\*\pn\pnlvlbody\pnucrm\pnstart1\pnindent360\pnhang{\pntxta .}}a second item\par
${P}\fi-360\li720{\*\pn\pnlvlblt\pnf3\pnindent360\pnhang{\pntxtb\'b7}}and a Word 6 bullet\par
${H2}Pictures and links\par
${P}\qc{\*\shppict{\pict{\*\picprop}\pngblip\picw${pngWidth}\pich${pngHeight}\picwgoal${pngWidth * 15}\pichgoal${pngHeight * 15}\picscalex80\picscaley80
${hexLines(png)}}}{\nonshppict{\pict\wmetafile8\picw100\pich100 0100}}\par
${P}Visit {\field{\*\fldinst{HYPERLINK "https://github.com/sachinabhimay/anypreview"}}{\fldrslt{\ul\cf6 AnyPreview on GitHub}}}, or jump back to the {\field{\*\fldinst{HYPERLINK \\l "top"}}{\fldrslt{\ul\cf6 top of this document}}}.\par
${H2}Unicode and code pages\par
${P}\uc1 Greek ${t('αβγ δέλτα')}, Chinese ${t('中文')}, arrows ${t('→ ⇒')} and an emoji ${t('😀')} use \\u; curly \ldblquote quotes\rdblquote , an em dash \emdash  and caf\'e9 come from code page 1252.\par
${P}Cyrillic from \\'hh bytes in a code page 1251 font: {\f4 \'cf\'f0\'e8\'e2\'e5\'f2, \'ec\'e8\'f0!}\par
${P}Japanese from Shift_JIS bytes: {\f5 \'93\'fa\'96\'7b\'8c\'ea}\par
}`;
  return new TextEncoder().encode(rtf);
}
