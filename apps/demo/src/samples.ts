export interface Sample {
  file: string;
  label: string;
  /** Shown next to the label. */
  hint?: string;
}

export interface SampleGroup {
  title: string;
  status?: 'next';
  samples: Sample[];
}

export const SAMPLE_GROUPS: SampleGroup[] = [
  {
    title: 'PDF',
    samples: [
      { file: 'report.pdf', label: 'Two-page report', hint: 'pdf.js' },
      { file: 'long.pdf', label: 'Long PDF', hint: '500 pages' },
    ],
  },
  {
    title: 'Images',
    samples: [
      { file: 'landscape.png', label: 'PNG', hint: 'transparency' },
      { file: 'photo.jpg', label: 'JPEG' },
      { file: 'animation-frame.gif', label: 'GIF' },
      { file: 'diagram.svg', label: 'SVG', hint: 'script blocked' },
      { file: 'modern.avif', label: 'AVIF' },
      { file: 'bitmap.bmp', label: 'BMP' },
      { file: 'iphone.heic', label: 'HEIC', hint: 'needs HEVC' },
      { file: 'scan.tiff', label: 'TIFF', hint: 'own decoder' },
    ],
  },
  {
    title: 'Word',
    samples: [
      { file: 'report.docx', label: 'Word (DOCX)', hint: 'styles, lists, tables' },
      { file: 'review.docx', label: 'Word: columns & comments', hint: 'SmartArt too' },
      { file: 'textutil.docx', label: 'DOCX from macOS', hint: 'textutil' },
      { file: 'long.docx', label: 'Long Word document', hint: '181 pages' },
    ],
  },
  {
    title: 'Presentations',
    samples: [
      { file: 'slides.pptx', label: 'PowerPoint (PPTX)', hint: 'shapes, tables, notes' },
      { file: 'media.pptx', label: 'PPTX: media & transitions', hint: 'sound, shapes' },
    ],
  },
  {
    title: 'Spreadsheets',
    samples: [
      { file: 'budget.xlsx', label: 'Excel (XLSX)', hint: '3 sheets, styles' },
      { file: 'titles.xlsx', label: 'Excel titles', hint: 'text overflow' },
      { file: 'tables.xlsx', label: 'Excel tables', hint: 'table styles' },
      { file: 'large.xlsx', label: 'Large workbook', hint: '100,000 rows' },
    ],
  },
  {
    title: 'Data',
    samples: [
      { file: 'people.csv', label: 'CSV', hint: 'quotes, newlines' },
      { file: 'prices-semicolon.csv', label: 'CSV (semicolon)', hint: 'auto-detected' },
      { file: 'inventory.tsv', label: 'TSV' },
      { file: 'large.csv', label: 'Large CSV', hint: '100,000 rows' },
      { file: 'data.json', label: 'JSON', hint: 'tree view' },
      { file: 'feed.xml', label: 'XML' },
    ],
  },
  {
    title: 'Text & code',
    samples: [
      { file: 'README.md', label: 'Markdown', hint: 'tables, code' },
      { file: 'app.ts', label: 'TypeScript' },
      { file: 'script.py', label: 'Python' },
      { file: 'notes.txt', label: 'Plain text', hint: 'Unicode' },
      { file: 'large.log', label: 'Large log', hint: '100,000 lines' },
    ],
  },
  {
    title: 'Notebooks, archives & mail',
    samples: [
      { file: 'analysis.ipynb', label: 'Jupyter notebook', hint: 'outputs, plot' },
      { file: 'archive.zip', label: 'ZIP archive', hint: 'preview inside' },
      { file: 'message.eml', label: 'Email (EML)', hint: 'inline image, files' },
    ],
  },
  {
    title: 'Web',
    samples: [{ file: 'page.html', label: 'HTML page', hint: 'sandboxed' }],
  },
  {
    title: 'Media',
    samples: [{ file: 'tone.wav', label: 'WAV audio' }],
  },
  {
    title: 'OpenDocument',
    samples: [
      { file: 'open.odt', label: 'Text (ODT)' },
      { file: 'budget.ods', label: 'Spreadsheet (ODS)' },
      { file: 'deck.odp', label: 'Presentation (ODP)' },
    ],
  },
  {
    title: 'Rich Text',
    samples: [
      { file: 'rich.rtf', label: 'RTF', hint: 'lists, table, picture' },
      { file: 'textutil.rtf', label: 'RTF from macOS' },
    ],
  },
  {
    title: 'Office 97–2003',
    samples: [
      { file: 'report.doc', label: 'Word 97 (DOC)', hint: 'the Word report, saved by LibreOffice' },
      { file: 'legacy.doc', label: 'Word 97 from macOS' },
    ],
  },
];
