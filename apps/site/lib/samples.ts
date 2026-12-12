/** Sample files served from /samples/ (copied from the demo app by scripts/copy-assets.mjs). */
export interface Sample {
  file: string;
  label: string;
  /** Format family, for grouping in the playground. */
  group: string;
  note?: string;
}

export const SAMPLES: Sample[] = [
  { group: 'Word', file: 'report.docx', label: 'Report', note: 'styles, lists, tables' },
  { group: 'Word', file: 'review.docx', label: 'Review', note: 'columns, comments, SmartArt' },
  { group: 'Excel', file: 'budget.xlsx', label: 'Budget', note: 'three sheets, charts' },
  { group: 'Excel', file: 'large.xlsx', label: 'Large workbook', note: '100,000 rows' },
  { group: 'Excel', file: 'wide.xlsx', label: 'Wide sheet', note: '3,000 columns' },
  { group: 'PowerPoint', file: 'slides.pptx', label: 'Slides', note: 'shapes, tables, notes' },
  { group: 'PowerPoint', file: 'media.pptx', label: 'Media deck', note: 'sound, transitions' },
  { group: 'Office 97–2003', file: 'report.doc', label: 'Word 97 (DOC)', note: 'the report, saved by LibreOffice' },
  { group: 'Office 97–2003', file: 'budget.xls', label: 'Excel 97 (XLS)', note: 'the budget, saved by LibreOffice' },
  { group: 'Office 97–2003', file: 'slides.ppt', label: 'PowerPoint 97 (PPT)', note: 'the slides, saved by LibreOffice' },
  { group: 'PDF', file: 'report.pdf', label: 'Two-page report' },
  { group: 'PDF', file: 'form.pdf', label: 'Form', note: 'fillable fields' },
  { group: 'PDF', file: 'long.pdf', label: 'Long PDF', note: '500 pages' },
  { group: 'OpenDocument', file: 'open.odt', label: 'Text (ODT)' },
  { group: 'OpenDocument', file: 'budget.ods', label: 'Spreadsheet (ODS)' },
  { group: 'OpenDocument', file: 'deck.odp', label: 'Presentation (ODP)' },
  { group: 'Rich Text', file: 'rich.rtf', label: 'RTF', note: 'lists, table, picture' },
  { group: 'Data', file: 'people.csv', label: 'CSV', note: 'quotes, newlines' },
  { group: 'Data', file: 'large.csv', label: 'Large CSV', note: '100,000 rows' },
  { group: 'Data', file: 'data.json', label: 'JSON', note: 'tree view' },
  { group: 'Data', file: 'feed.xml', label: 'XML' },
  { group: 'Text and code', file: 'README.md', label: 'Markdown' },
  { group: 'Text and code', file: 'app.ts', label: 'TypeScript' },
  { group: 'Text and code', file: 'script.py', label: 'Python' },
  { group: 'Text and code', file: 'large.log', label: 'Large log', note: '100,000 lines' },
  { group: 'Text and code', file: 'large.ts', label: 'Large TypeScript', note: '30,000 lines, highlighted in a worker' },
  { group: 'Text and code', file: 'analysis.ipynb', label: 'Jupyter notebook' },
  { group: 'Images', file: 'photo.jpg', label: 'JPEG' },
  { group: 'Images', file: 'landscape.png', label: 'PNG' },
  { group: 'Images', file: 'diagram.svg', label: 'SVG', note: 'scripts blocked' },
  { group: 'Images', file: 'scan.tiff', label: 'TIFF', note: 'multi-page' },
  { group: 'Images', file: 'iphone.heic', label: 'HEIC', note: 'needs HEVC' },
  { group: 'Mail and archives', file: 'message.eml', label: 'Email (EML)' },
  { group: 'Mail and archives', file: 'archive.zip', label: 'ZIP archive' },
  { group: 'Web and media', file: 'page.html', label: 'HTML page', note: 'sandboxed' },
  { group: 'Web and media', file: 'tone.wav', label: 'WAV audio' },
];

export const sampleUrl = (file: string) => `/samples/${file}`;
