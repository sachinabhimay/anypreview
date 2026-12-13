/**
 * Every piece of text the viewer itself shows or announces. Pass a partial override through the
 * `messages` prop to translate or reword it; anything left out falls back to English.
 *
 * Messages that include values are functions, so translations can handle plurals and word order.
 * Numbers arrive raw; format them as your language needs (e.g. `n.toLocaleString('ar')`).
 * Text that comes from the document itself, and technical details in error messages from the
 * parsers, are not part of this catalogue.
 */
import { createContext, useContext } from 'react';
import { formatBytes } from './util';
import type { CitationLocation, CitationResult, CitationStatus, CitationTarget } from './citations/types';

export type PageKind = 'page' | 'slide' | 'sheet';

export interface Messages {
  // ---- viewer shell ----
  viewer: string;
  viewerFor: (fileName: string) => string;
  documentContent: string;
  loading: string;
  loadingProgress: (percent: number) => string;
  loadingBytes: (size: string) => string;
  preparing: string;
  reading: string;
  openFailed: string;
  displayFailed: string;
  unlocking: string;
  protectedFile: string;
  pageAnnouncement: (kind: PageKind, page: number, count: number) => string;

  // ---- toolbar ----
  documentControls: string;
  untitled: string;
  toggleSidePanel: string;
  sidePanelTitle: string;
  pageName: (kind: PageKind) => string;
  pageNavigation: (kind: PageKind) => string;
  pageNumber: (kind: PageKind) => string;
  previousPage: (kind: PageKind) => string;
  nextPage: (kind: PageKind) => string;
  pageOf: (count: string) => string;
  find: string;
  findShortcut: string;
  zoomOut: string;
  zoomIn: string;
  zoom: string;
  zoomShortcut: string;
  zoomAuto: string;
  zoomFitWidth: string;
  zoomFitPage: string;
  zoomActual: string;
  rotate: string;
  download: string;
  print: string;
  printShortcut: string;
  preparingPrint: string;
  printFailed: string;
  fullScreen: string;

  // ---- editing ----
  editMode: string;
  modeView: string;
  modeEdit: string;
  modeSuggest: string;
  undo: string;
  redo: string;
  save: string;
  saveStatusUnsaved: string;
  saveStatusSaving: string;
  saveStatusSaved: string;
  saveStatusError: string;
  saveFailed: string;
  retry: string;
  dismiss: string;
  insertRowAbove: string;
  insertRowBelow: string;
  deleteRows: string;
  insertColumnLeft: string;
  insertColumnRight: string;
  deleteColumns: string;
  insertRowsAbove: (n: number) => string;
  insertRowsBelow: (n: number) => string;
  insertColumnsLeft: (n: number) => string;
  insertColumnsRight: (n: number) => string;
  deleteRowsCount: (n: number) => string;
  deleteColumnsCount: (n: number) => string;
  hideRows: (n: number) => string;
  hideColumns: (n: number) => string;
  unhideRows: string;
  unhideColumns: string;
  rowActions: string;
  columnActions: string;
  cellEditor: (address: string) => string;
  tableGrid: string;
  formulaBar: (address: string) => string;
  /** Excel's name box: the active cell, and Go To. */
  nameBox: string;
  definedNames: string;
  goToInvalid: string;
  goToUnknownName: (name: string) => string;
  goToNotARange: (name: string) => string;
  goToUnknownSheet: string;
  goToManySheets: string;
  /** Status bar figures for a selection, e.g. `statValue(statSum, "6")` → "Sum: 6". */
  statAverage: string;
  statCount: string;
  statNumericCount: string;
  statMin: string;
  statMax: string;
  statSum: string;
  statValue: (label: string, value: string) => string;
  customizeStatusBar: string;
  paragraphEditor: string;
  textFormatting: string;
  bold: string;
  italic: string;
  underline: string;
  draftFound: (when: string) => string;
  draftRestore: string;
  draftDiscard: string;
  editTools: string;
  moreActions: string;
  toolSelect: string;
  toolHighlight: string;
  toolFreeText: string;
  toolInk: string;
  toolStamp: string;
  toolSignature: string;
  signatureTitle: string;
  signatureDraw: string;
  signatureType: string;
  signatureUpload: string;
  signatureDrawArea: string;
  signatureClear: string;
  signatureName: string;
  signatureChooseImage: string;
  signatureDescription: string;
  signatureDescriptionHint: string;
  signatureDefaultDescription: string;
  signatureAdd: string;
  cancel: string;

  // ---- search ----
  searchPlaceholder: string;
  searchStatus: (current: number, count: number) => string;
  noResults: string;
  previousMatch: string;
  nextMatch: string;
  matchCase: string;
  wholeWords: string;
  closeSearch: string;

  // ---- side panel ----
  sideNavigation: string;
  sidePanelTabs: string;
  pagesTab: (kind: PageKind) => string;
  outlineTab: string;
  thumbnailsList: (kind: PageKind) => string;
  thumbnail: (kind: PageKind, page: number) => string;
  noOutline: string;
  outline: string;
  expand: string;
  collapse: string;

  // ---- citations ----
  citationsTab: string;
  noCitations: string;
  /** Where a citation is among those that can be shown, in document order. */
  citationPosition: (n: number, count: number) => string;
  /** A citation's status, with the reason when it is not shown. */
  citationStatus: (status: CitationStatus, reason?: CitationResult['reason']) => string;
  /** Other pages an ambiguous or approximate citation was also found on. */
  citationAlsoOn: (kind: PageKind, pages: number[]) => string;
  /** What a citation points at, for targets that are not quotes (quotes show their text). */
  citationTarget: (kind: PageKind, target: Exclude<CitationTarget, { type: 'quote' }>) => string;
  /** Where a citation is in a format without pages: "Lines 12–14", "Cell 3, output", a JSON path (C6). */
  citationLocation: (location: CitationLocation) => string;
  nextCitation: string;
  previousCitation: string;

  // ---- passwords ----
  password: string;
  wrongPassword: string;
  open: string;
  opening: string;
  decryptedLocally: string;

  // ---- common renderer text ----
  view: string;
  preview: string;
  source: string;
  notShownYet: (items: string[]) => string;
  readFailed: (what: 'document' | 'spreadsheet' | 'presentation' | 'pdf' | 'notebook' | 'archive' | 'message' | 'tiff' | 'json') => string;
  close: string;
  unknownAuthor: string;
  untitledEntry: string;

  // ---- PDF ----
  pdfProtected: string;
  openingPdf: string;

  // ---- Word ----
  layingOut: string;
  endnotes: string;
  commentCount: (n: number) => string;
  showComments: string;
  comments: string;
  resolved: string;
  pageLabel: (page: number, count: number) => string;
  diagram: string;
  chart: string;
  /** Tracked changes (Word Review). */
  changeCount: (n: number) => string;
  markup: string;
  markupMode: (mode: 'all' | 'simple' | 'final' | 'original') => string;
  /** What a tracked change did, e.g. "Inserted", "Deleted row". */
  changeKind: (kind: 'ins' | 'del' | 'moveFrom' | 'moveTo' | 'format', target: 'text' | 'mark' | 'paragraph' | 'row') => string;
  trackedChange: string;
  accept: string;
  reject: string;
  acceptAll: string;
  rejectAll: string;

  // ---- PowerPoint ----
  slideCount: (n: number) => string;
  speakerNotes: string;
  present: string;
  hidden: string;
  slideTitle: (n: number) => string;
  slideshow: (slide: number, count: number) => string;
  video: string;
  audio: string;

  // ---- spreadsheets ----
  sheets: string;
  sheetGrid: (name: string) => string;
  selectAll: string;
  resizeHint: string;
  resizeWidth: (px: number) => string;
  resizeHeight: (px: number) => string;
  noVisibleSheets: string;
  largeSheet: (rows: number, cols: number) => string;
  noChart: string;
  note: string;
  comment: string;
  drawing: string;

  // ---- CSV ----
  rowsAndColumns: (rows: number, more: boolean, cols: number) => string;
  showingFirst: (rows: number) => string;
  delimiter: string;
  tableArea: string;
  delimiterName: (d: ',' | '\t' | ';' | '|') => string;
  firstRowHeader: string;

  // ---- code, text, Markdown, JSON, HTML ----
  codeInfo: (language: string | undefined, lines: number, encoding: string) => string;
  highlightingOff: string;
  wrapLines: string;
  taskDone: string;
  taskNotDone: string;
  invalidJson: string;
  /** A collapsed array's or object's size in the JSON tree. */
  jsonItems: (n: number) => string;
  jsonKeys: (n: number) => string;
  tree: string;
  raw: string;
  expandAll: string;
  collapseAll: string;
  htmlStatus: (scripts: boolean, network: boolean) => string;
  htmlPreview: string;

  // ---- images, media ----
  image: string;
  cantDisplay: (format: string) => string;
  pictureCantShow: (format: string) => string;
  heicUnavailable: string;
  cantDecode: (format: string) => string;
  heicHelp: string;
  decodeHelp: string;
  decodingHeic: string;
  cantPlay: (format: string) => string;
  pageImage: (page: number) => string;
  /** A page of a TIFF that could not be decoded. */
  pageNotDecoded: (page: number) => string;

  // ---- notebooks ----
  notebookInfo: (language: string | undefined, cells: number) => string;
  savedOutputs: string;

  // ---- ZIP ----
  archiveContents: string;
  archiveInfo: (files: number, size: string) => string;
  selectFile: string;

  // ---- email ----
  from: string;
  to: string;
  cc: string;
  bcc: string;
  replyTo: string;
  date: string;
  attachments: string;
  attachment: (name: string) => string;
  previewAttachment: (name: string) => string;
  noSubject: string;
  messageBody: string;
  remoteImagesBlocked: string;
  loadImages: string;

  // ---- unsupported ----
  comingSoon: (format: 'xlsb' | 'doc' | 'xls' | 'ppt' | 'epub') => string;
  /** A 97–2003 Office file from an older version, e.g. ("Word 6/95", "doc"). */
  oldVersion: (version: string, kind: 'doc' | 'xls' | 'ppt') => string;
  /** A password-protected 97–2003 Office file (opening these isn't supported yet). */
  protectedLegacy: (kind: 'doc' | 'xls' | 'ppt') => string;
  noPreview: string;
  fileLabel: string;
  detectedLabel: string;
  sizeLabel: string;
  useDownload: string;
}

const NAMES: Record<PageKind, string> = { page: 'Page', slide: 'Slide', sheet: 'Sheet' };
const lower = (k: PageKind) => NAMES[k].toLowerCase();
/** A sheet name as a reference prefix: quoted unless it is a plain word. */
const sheetPrefix = (name: string) => (/^[A-Za-z_][\w.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

export const en: Messages = {
  viewer: 'Document viewer',
  viewerFor: (name) => `Document viewer: ${name}`,
  documentContent: 'Document content',
  loading: 'Loading…',
  loadingProgress: (p) => `Loading ${p}%`,
  loadingBytes: (size) => `Loading ${size}`,
  preparing: 'Preparing viewer…',
  reading: 'Reading the document…',
  openFailed: 'Could not open the file.',
  displayFailed: 'This document could not be displayed.',
  unlocking: 'Unlocking…',
  protectedFile: 'This file is password-protected.',
  pageAnnouncement: (k, p, n) => `${NAMES[k]} ${p} of ${n}`,

  documentControls: 'Document controls',
  untitled: 'Document',
  toggleSidePanel: 'Toggle side panel',
  sidePanelTitle: 'Pages and outline',
  pageName: (k) => NAMES[k],
  pageNavigation: (k) => `${NAMES[k]} navigation`,
  pageNumber: (k) => `${NAMES[k]} number`,
  previousPage: (k) => `Previous ${lower(k)}`,
  nextPage: (k) => `Next ${lower(k)}`,
  pageOf: (count) => `of ${count}`,
  find: 'Find in document',
  findShortcut: 'Find (Ctrl F)',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  zoom: 'Zoom',
  zoomShortcut: 'Zoom (Ctrl 0 resets)',
  zoomAuto: 'Automatic',
  zoomFitWidth: 'Fit width',
  zoomFitPage: 'Fit page',
  zoomActual: 'Actual size',
  rotate: 'Rotate',
  download: 'Download',
  print: 'Print',
  printShortcut: 'Print (Ctrl P)',
  preparingPrint: 'Preparing to print…',
  printFailed: 'Printing failed.',
  fullScreen: 'Full screen',

  editMode: 'Mode',
  modeView: 'Viewing',
  modeEdit: 'Editing',
  modeSuggest: 'Suggesting',
  undo: 'Undo',
  redo: 'Redo',
  save: 'Save',
  saveStatusUnsaved: 'Unsaved changes',
  saveStatusSaving: 'Saving…',
  saveStatusSaved: 'Saved',
  saveStatusError: "Couldn't save",
  saveFailed: "Couldn't save your changes.",
  retry: 'Retry',
  dismiss: 'Dismiss',
  insertRowAbove: 'Insert row above',
  insertRowBelow: 'Insert row below',
  deleteRows: 'Delete rows',
  insertColumnLeft: 'Insert column left',
  insertColumnRight: 'Insert column right',
  deleteColumns: 'Delete columns',
  insertRowsAbove: (n) => (n === 1 ? 'Insert 1 row above' : `Insert ${n} rows above`),
  insertRowsBelow: (n) => (n === 1 ? 'Insert 1 row below' : `Insert ${n} rows below`),
  insertColumnsLeft: (n) => (n === 1 ? 'Insert 1 column left' : `Insert ${n} columns left`),
  insertColumnsRight: (n) => (n === 1 ? 'Insert 1 column right' : `Insert ${n} columns right`),
  deleteRowsCount: (n) => (n === 1 ? 'Delete row' : `Delete ${n} rows`),
  deleteColumnsCount: (n) => (n === 1 ? 'Delete column' : `Delete ${n} columns`),
  hideRows: (n) => (n === 1 ? 'Hide row' : `Hide ${n} rows`),
  hideColumns: (n) => (n === 1 ? 'Hide column' : `Hide ${n} columns`),
  unhideRows: 'Unhide rows',
  unhideColumns: 'Unhide columns',
  rowActions: 'Row actions',
  columnActions: 'Column actions',
  cellEditor: (address) => `Cell ${address}`,
  tableGrid: 'Table',
  formulaBar: (address) => `Formula bar, ${address}`,
  nameBox: 'Name box',
  definedNames: 'Defined names',
  goToInvalid: 'Reference isn’t valid.',
  goToUnknownName: (name) => `There is no name “${name}” in this workbook.`,
  goToNotARange: (name) => `“${name}” doesn’t refer to cells.`,
  goToUnknownSheet: 'There is no sheet with that name.',
  goToManySheets: 'A selection can only be on one sheet.',
  statAverage: 'Average',
  statCount: 'Count',
  statNumericCount: 'Numerical Count',
  statMin: 'Min',
  statMax: 'Max',
  statSum: 'Sum',
  statValue: (label, value) => `${label}: ${value}`,
  customizeStatusBar: 'Status bar figures',
  paragraphEditor: 'Paragraph text',
  textFormatting: 'Text formatting',
  bold: 'Bold',
  italic: 'Italic',
  underline: 'Underline',
  draftFound: (when) => `You have unsaved changes from ${when}.`,
  draftRestore: 'Restore',
  draftDiscard: 'Discard',
  editTools: 'Editing tools',
  moreActions: 'More',
  toolSelect: 'Select',
  toolHighlight: 'Highlight',
  toolFreeText: 'Text',
  toolInk: 'Draw',
  toolStamp: 'Image',
  toolSignature: 'Signature',
  signatureTitle: 'Add signature',
  signatureDraw: 'Draw',
  signatureType: 'Type',
  signatureUpload: 'Upload',
  signatureDrawArea: 'Sign here with a mouse, pen or finger',
  signatureClear: 'Clear',
  signatureName: 'Name',
  signatureChooseImage: 'Image of your signature',
  signatureDescription: 'Description',
  signatureDescriptionHint: 'Read out by screen readers and saved with the signature.',
  signatureDefaultDescription: 'Signature',
  signatureAdd: 'Add',
  cancel: 'Cancel',

  searchPlaceholder: 'Find in document',
  searchStatus: (c, n) => `${c} of ${n}`,
  noResults: 'No results',
  previousMatch: 'Previous match',
  nextMatch: 'Next match',
  matchCase: 'Match case',
  wholeWords: 'Whole words only',
  closeSearch: 'Close search',

  sideNavigation: 'Document navigation',
  sidePanelTabs: 'Side panel',
  pagesTab: (k) => (k === 'slide' ? 'Slides' : 'Pages'),
  outlineTab: 'Outline',
  thumbnailsList: (k) => `${NAMES[k]}s`,
  thumbnail: (k, p) => `${NAMES[k]} ${p}`,
  noOutline: 'This document has no outline.',
  outline: 'Outline',
  expand: 'Expand',
  collapse: 'Collapse',

  citationsTab: 'Citations',
  noCitations: 'No citations.',
  citationPosition: (n, count) => `Citation ${n} of ${count}`,
  citationStatus: (s, r) =>
    ({
      pending: 'Looking…',
      found: 'Found',
      approximate: 'Approximate match',
      ambiguous: 'Several matches',
      'not-found': r === 'limit' ? 'Not found: over the limit' : r === 'invalid' ? 'Not found: invalid target' : r === 'no-text' ? 'Not found: no text' : 'Not found',
      unsupported: 'Not supported in this format',
    })[s],
  citationAlsoOn: (k, pages) => `Also on ${lower(k)}${pages.length > 1 ? 's' : ''} ${pages.join(', ')}`,
  citationTarget: (k, t) => {
    switch (t.type) {
      case 'chars':
        return `Characters ${t.start}–${t.end}`;
      case 'pages':
        return t.to && t.to !== t.from ? `${NAMES[k]}s ${t.from}–${t.to}` : `${NAMES[k]} ${t.from}`;
      case 'region':
        return `Area on ${lower(k)} ${t.page}`;
      case 'cells':
        // "Sheet1!B2:D9" (quoted as Excel writes it when needed); a range with its own sheet as is.
        return t.range.includes('!') ? t.range : typeof t.sheet === 'number' ? `Sheet ${t.sheet}, ${t.range}` : `${sheetPrefix(t.sheet)}!${t.range}`;
      case 'slide':
        return t.shape === undefined || t.shape === null ? `Slide ${t.slide}` : `Slide ${t.slide}, ${typeof t.shape === 'number' ? `shape ${t.shape + 1}` : t.shape}`;
      case 'attachment': {
        const name = typeof t.attachment === 'number' ? `attachment ${t.attachment + 1}` : t.attachment;
        return t.target.type === 'quote' ? `${name}: ${t.target.quote}` : `${name}: ${en.citationTarget('page', t.target)}`;
      }
    }
  },
  citationLocation: (l) => {
    switch (l.kind) {
      case 'lines': {
        const lines = l.to > l.from ? `Lines ${l.from}–${l.to}` : `Line ${l.from}`;
        return l.path ? `${l.path} (${lines.toLowerCase()})` : lines;
      }
      case 'path':
        return l.path;
      case 'cell':
        return l.output ? `Cell ${l.cell}, output` : `Cell ${l.cell}`;
      case 'email':
        return l.part === 'subject' ? 'Subject' : 'Message body';
      case 'attachment': {
        const inner = l.location ? en.citationLocation(l.location) : l.page !== undefined ? `page ${l.page}` : '';
        return inner ? `${l.name}, ${inner.charAt(0).toLowerCase()}${inner.slice(1)}` : l.name;
      }
    }
  },
  nextCitation: 'Next citation',
  previousCitation: 'Previous citation',

  password: 'Password',
  wrongPassword: 'Incorrect password, try again.',
  open: 'Open',
  opening: 'Opening…',
  decryptedLocally: 'The file is decrypted on this device; the password is not sent anywhere.',

  view: 'View',
  preview: 'Preview',
  source: 'Source',
  notShownYet: (items) => `Not shown yet: ${items.join(', ')}.`,
  readFailed: (w) =>
    ({
      document: 'The document could not be read.',
      spreadsheet: 'The spreadsheet could not be read.',
      presentation: 'The presentation could not be read.',
      pdf: 'The PDF could not be opened.',
      notebook: 'The notebook could not be read.',
      archive: 'The archive could not be read.',
      message: 'The message could not be read.',
      tiff: 'This TIFF image could not be read.',
      json: 'Invalid JSON',
    })[w],
  close: 'Close',
  unknownAuthor: 'Unknown author',
  untitledEntry: 'Untitled',

  pdfProtected: 'This PDF is password-protected.',
  openingPdf: 'Opening PDF…',

  layingOut: 'Laying out pages…',
  endnotes: 'Endnotes',
  commentCount: (n) => plural(n, 'comment', 'comments'),
  showComments: 'Show comments',
  comments: 'Comments',
  resolved: 'Resolved',
  pageLabel: (p, n) => `Page ${p} of ${n}`,
  diagram: 'Diagram',
  chart: 'Chart',
  changeCount: (n) => plural(n, 'tracked change', 'tracked changes'),
  markup: 'Markup',
  markupMode: (mode) => ({ all: 'All Markup', simple: 'Simple Markup', final: 'No Markup', original: 'Original' })[mode],
  changeKind: (kind, target) => {
    if (kind === 'format') return target === 'paragraph' ? 'Paragraph formatted' : 'Formatted';
    const verb = { ins: 'Inserted', del: 'Deleted', moveFrom: 'Moved away', moveTo: 'Moved here' }[kind];
    return target === 'mark' ? `${verb} paragraph mark` : target === 'row' ? `${verb} row` : verb;
  },
  trackedChange: 'Tracked change',
  accept: 'Accept',
  reject: 'Reject',
  acceptAll: 'Accept all',
  rejectAll: 'Reject all',

  slideCount: (n) => plural(n, 'slide', 'slides'),
  speakerNotes: 'Speaker notes',
  present: 'Present',
  hidden: 'Hidden',
  slideTitle: (n) => `Slide ${n}`,
  slideshow: (s, n) => `Slideshow, slide ${s} of ${n}`,
  video: 'Video',
  audio: 'Audio',

  sheets: 'Sheets',
  sheetGrid: (name) => `Sheet ${name}`,
  selectAll: 'Select all',
  resizeHint: 'Drag to resize, double-click to fit',
  resizeWidth: (px) => `Width: ${px} px`,
  resizeHeight: (px) => `Height: ${px} px`,
  noVisibleSheets: 'This workbook has no visible sheets.',
  largeSheet: (r, c) => `Showing the first ${r.toLocaleString('en')} rows and ${c} columns. Large-sheet support is coming.`,
  noChart: 'This chart sheet has no chart that can be shown yet.',
  note: 'Note',
  comment: 'Comment',
  drawing: 'Drawing',

  rowsAndColumns: (r, more, c) => `${r.toLocaleString('en')}${more ? '+' : ''} rows · ${plural(c, 'column', 'columns')}`,
  showingFirst: (n) => `showing first ${n.toLocaleString('en')}`,
  delimiter: 'Delimiter',
  tableArea: 'Table',
  delimiterName: (d) => ({ ',': 'Comma', '\t': 'Tab', ';': 'Semicolon', '|': 'Pipe' })[d],
  firstRowHeader: 'First row is header',

  codeInfo: (lang, lines, enc) => `${lang ?? 'plain text'} · ${plural(lines, 'line', 'lines')} · ${enc}`,
  highlightingOff: 'highlighting off for large files',
  wrapLines: 'Wrap lines',
  taskDone: 'Task, done',
  taskNotDone: 'Task, not done',
  invalidJson: 'Invalid JSON',
  jsonItems: (n) => plural(n, 'item', 'items'),
  jsonKeys: (n) => plural(n, 'key', 'keys'),
  tree: 'Tree',
  raw: 'Raw',
  expandAll: 'Expand all',
  collapseAll: 'Collapse all',
  htmlStatus: (s, n) => `${s ? 'Scripts on' : 'Scripts off'} · ${n ? 'network on' : 'network off'}`,
  htmlPreview: 'HTML preview',

  image: 'Image',
  cantDisplay: (f) => `This browser can't display ${f} images.`,
  pictureCantShow: (f) => `This ${f} picture can't be shown.`,
  heicUnavailable: 'Safari shows them natively, as do Chrome and Edge on systems with HEVC support. You can also download the file.',
  cantDecode: (f) => `This browser couldn't decode this ${f} image.`,
  heicHelp: 'Safari supports it natively; a built-in decoder for other browsers is planned.',
  decodeHelp: 'It may use a variant of the format this browser does not support, or the file may be damaged. Try another browser or download it.',
  decodingHeic: 'Decoding HEIC…',
  cantPlay: (f) => `This browser can't play ${f} files.`,
  pageImage: (p) => `Page ${p}`,
  pageNotDecoded: (p) => `Page ${p} could not be decoded.`,

  notebookInfo: (lang, cells) => `Jupyter notebook${lang ? ` · ${lang}` : ''} · ${plural(cells, 'cell', 'cells')}`,
  savedOutputs: 'Saved outputs, not re-run',

  archiveContents: 'Archive contents',
  archiveInfo: (files, size) => `${plural(files, 'file', 'files')} · ${size} uncompressed`,
  selectFile: 'Select a file to preview it.',

  from: 'From',
  to: 'To',
  cc: 'Cc',
  bcc: 'Bcc',
  replyTo: 'Reply to',
  date: 'Date',
  attachments: 'Attachments',
  attachment: (name) => `Attachment ${name}`,
  previewAttachment: (name) => `Preview ${name}`,
  noSubject: '(no subject)',
  messageBody: 'Message body',
  remoteImagesBlocked: 'Remote images are blocked to protect your privacy.',
  loadImages: 'Load images',

  comingSoon: (f) =>
    `Previews for ${
      {
        xlsb: 'Excel binary workbooks (XLSB)',
        doc: 'legacy Word documents',
        xls: 'legacy Excel spreadsheets',
        ppt: 'legacy PowerPoint presentations',
        epub: 'EPUB books',
      }[f]
    } are coming soon.`,
  oldVersion: (version, kind) => {
    const [noun, app] = ({ doc: ['document', 'Word'], xls: ['workbook', 'Excel'], ppt: ['presentation', 'PowerPoint'] } as const)[kind];
    return `This is ${/^[AEIOU]/.test(version) ? 'an' : 'a'} ${version} ${noun}; only ${app} 97 and later are supported.`;
  },
  protectedLegacy: (kind) => `This file is password-protected; opening protected .${kind} files isn't supported yet.`,
  noPreview: 'No preview is available for this file type.',
  fileLabel: 'File',
  detectedLabel: 'Detected',
  sizeLabel: 'Size',
  useDownload: 'Use the download button to open it in another app.',
};

/** What components read: the merged messages plus locale-aware formatting. */
export interface I18n {
  m: Messages;
  locale?: string;
  dir: 'ltr' | 'rtl';
  /** A number in the viewer's locale. */
  num: (n: number) => string;
  /** A scale (1 = 100%) as a percentage in the viewer's locale. */
  pct: (scale: number) => string;
  /** A byte count with a unit, in the viewer's locale. */
  bytes: (n: number) => string;
}

const RTL_LANGUAGES = new Set(['ar', 'arc', 'ckb', 'dv', 'fa', 'he', 'iw', 'ks', 'ku', 'ps', 'sd', 'syr', 'ug', 'ur', 'yi']);

/** Text direction for a BCP 47 locale (Intl's own answer where the browser has it). */
export function localeDirection(locale: string | undefined): 'ltr' | 'rtl' {
  if (!locale) return 'ltr';
  try {
    const loc = new Intl.Locale(locale) as Intl.Locale & { getTextInfo?: () => { direction?: string }; textInfo?: { direction?: string } };
    const info = loc.getTextInfo?.() ?? loc.textInfo;
    if (info?.direction === 'rtl' || info?.direction === 'ltr') return info.direction;
    return RTL_LANGUAGES.has(loc.language) ? 'rtl' : 'ltr';
  } catch {
    return 'ltr';
  }
}

export function createI18n(messages: Partial<Messages> | undefined, locale: string | undefined, dir?: 'ltr' | 'rtl'): I18n {
  const loc = (() => {
    try {
      return locale ? Intl.getCanonicalLocales(locale)[0] : undefined;
    } catch {
      return undefined;
    }
  })();
  // Without a locale the viewer speaks English, so numbers stay in English format too.
  const nf = new Intl.NumberFormat(loc ?? 'en');
  const pf = new Intl.NumberFormat(loc ?? 'en', { style: 'percent', maximumFractionDigits: 0 });
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
  const bf = units.map((unit) => new Intl.NumberFormat(loc, { style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1 }));
  return {
    m: { ...en, ...messages },
    locale: loc,
    dir: dir ?? localeDirection(loc),
    num: (n) => nf.format(n),
    pct: (v) => pf.format(Math.round(v * 100) / 100),
    bytes: (n) => {
      if (!loc) return formatBytes(n);
      let i = 0;
      let v = n;
      while (v >= 1024 && i < units.length - 1) {
        v /= 1024;
        i++;
      }
      return bf[i]!.format(i ? v : Math.round(v));
    },
  };
}

export const I18nContext = createContext<I18n>(createI18n(undefined, undefined));

/** The viewer's messages and formatters (English outside a DocViewer). */
export function useI18n(): I18n {
  return useContext(I18nContext);
}

const ACCENTS: Record<string, string> = {
  a: 'á', b: 'ƀ', c: 'ç', d: 'ð', e: 'é', f: 'ƒ', g: 'ĝ', h: 'ĥ', i: 'î', j: 'ĵ', k: 'ķ', l: 'ļ', m: 'ɱ',
  n: 'ñ', o: 'ö', p: 'þ', q: 'ǫ', r: 'ŕ', s: 'š', t: 'ţ', u: 'û', v: 'ṽ', w: 'ŵ', x: 'ẋ', y: 'ý', z: 'ž',
  A: 'Å', B: 'Ɓ', C: 'Ç', D: 'Ð', E: 'É', F: 'Ƒ', G: 'Ĝ', H: 'Ĥ', I: 'Î', J: 'Ĵ', K: 'Ķ', L: 'Ļ', M: 'Ṁ',
  N: 'Ñ', O: 'Ö', P: 'Þ', Q: 'Ǫ', R: 'Ŕ', S: 'Š', T: 'Ţ', U: 'Û', V: 'Ṽ', W: 'Ŵ', X: 'Ẋ', Y: 'Ý', Z: 'Ž',
};

/**
 * Pseudo-translations for testing: every message becomes accented and about 30% longer inside
 * ⟦brackets⟧, so hard-coded text and cramped layouts stand out. `rtl: true` instead renders each
 * message right-to-left (like Chrome's en-XB pseudo-locale) to check mirrored layouts; use it with
 * `dir="rtl"`.
 */
export function pseudoMessages(options: { rtl?: boolean } = {}): Messages {
  const transform = (text: string) => {
    if (options.rtl) return `‮${text}‬`;
    const accented = text.replace(/[A-Za-z]/g, (c) => ACCENTS[c] ?? c);
    const pad = '·'.repeat(Math.ceil(text.length * 0.3));
    return `⟦${accented}${pad ? ` ${pad}` : ''}⟧`;
  };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(en)) {
    out[key] = typeof value === 'function' ? (...args: unknown[]) => transform(String((value as (...a: unknown[]) => unknown)(...args))) : transform(value as string);
  }
  return out as unknown as Messages;
}
