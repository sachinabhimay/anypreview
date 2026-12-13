export type { DocKind, DetectInput, DetectionResult, DetectionSource } from './types';
export {
  detect,
  matchMagic,
  inspectZip,
  inspectCfb,
  readCfbDirectory,
  classifyText,
  infoForFileName,
  infoForMime,
  extensionOf,
  EXTENSIONS,
} from './detect/index';
export { decodeText, detectEncoding, looksBinary, readBom } from './text/decode';
export type { DecodedText, TextEncodingName } from './text/decode';
export { parseCsv, detectDelimiter, scoreDelimiters, CSV_DELIMITERS } from './csv/parse';
export type { CsvParseOptions, CsvParseResult, CsvSource, DelimiterScore } from './csv/parse';
export { loadSource } from './load';
export type { DocSource, LoadOptions, LoadedFile, RangeOptions, RemoteFile } from './load';
export { parseXml, element, elements, attr, numAttr, boolAttr, textContent, localName, path as xmlPath, decodeEntities } from './xml/parse';
export type { XmlElement, XmlNode } from './xml/parse';
export { OpcPackage, resolvePartPath } from './ooxml/package';
export type { Relationship } from './ooxml/package';
export { decryptOffice, isEncryptedOffice, UnsupportedEncryptionError, WrongPasswordError } from './office/decrypt';
export { readCfb } from './cfb/reader';
export { parseOdt } from './odf/odt';
export { parseOds } from './odf/ods';
export { parseOdp } from './odf/odp';
export { parsePpt, PptUnsupportedError } from './ppt/parse';
export { openXls, parseXls } from './xls/parse';
export { XlsUnsupportedError } from './xls/globals';
export type { ParseXlsOptions, XlsReader } from './xls/parse';
export { readTiff, decodeTiffPage } from './tiff/decode';
export { parseHeif, hevcCodecString } from './heif/parse';
export type { HeifImage, HeifTile } from './heif/parse';
export type { TiffPageInfo, DecodedTiffPage, TiffJpegTile } from './tiff/decode';
export { metafileToSvg, metafileToSvgBytes, isMetafileMime } from './metafile';
export type { MetafileSvg } from './metafile';
export { parseNotebook, parseAnsi } from './notebook/parse';
export type { Notebook, NotebookCell, NotebookOutput, MimeBundle, AnsiSpan } from './notebook/parse';
export { readZip, readZipEntry, ZipBombError } from './zip/archive';
export type { ZipArchive, ZipEntry } from './zip/archive';
export { parseEmail, parseEml, parseMsg } from './email/parse';
export type { EmailMessage, EmailAttachment } from './email/parse';
export type { Cfb } from './cfb/reader';
export { parseXlsx, openXlsx } from './xlsx/parse';
export { columnIndex, columnLetters, parseCellRef, parseRange } from './xlsx/address';
export { safeHref } from './links';
export { escapeHtml } from './util/html';
export { jsonKey, jsonText, jsonTree, jsonTreeToText, parseJsonTree, JSON_KINDS, type JsonKind, type JsonTree } from './json/tree';
export { allCells, cellAt, cellCount, cellIndex, cellOf, emptyCells, packCells, textAt, CELL_TYPES, type CellStore } from './xlsx/cells';
export { copyRange, expandToMerges, rangeLabel, rangeOf, rowsToHtml, rowsToTsv, type CellRange, type HtmlCell } from './xlsx/clipboard';
export type { ParseXlsxOptions, XlsxReader } from './xlsx/parse';
export { formatValue, formatGeneral, isDateFormat, serialToDate, isoToSerial, builtinFormat, BUILTIN_FORMATS } from './xlsx/numfmt';
export type { FormatResult, FormatOptions } from './xlsx/numfmt';
export { evaluateConditionalFormats, readConditionalFormats, iconCount, todaySerial } from './xlsx/conditional';
export { evaluateFormula, FormulaUnsupported } from './xlsx/formula';
export type { FormulaContext, Scalar as FormulaScalar } from './xlsx/formula';
export { applyTint, resolveColor, INDEXED_COLORS, DEFAULT_THEME } from './xlsx/colors';
export { builtinTableStyle, tableAt, tableCellFormat, BUILTIN_TABLE_STYLES, TABLE_STYLE_ELEMENTS, type TableCellFormat } from './xlsx/tables';
export { definedNameAreas, definedNameLabel, findDefinedName, formatReference, parseAreaRef, parseReference, quoteSheetName, readDefinedNames, resolveGoTo, sheetIndexByName, splitSheetPrefix, MAX_COLS, MAX_ROWS } from './xlsx/names';
export { forEachCellIn, selectionStats, type SelectionStats, type StatsView } from './xlsx/aggregate';
export type { GoToError, GoToResult, ParsedArea } from './xlsx/names';
export type * from './xlsx/types';
export { parseDocx } from './docx/parse';
export type { ParseDocxOptions } from './docx/parse';
export { revisionAuthors, revisionView } from './docx/revisions';
export type { MarkupMode, RevisionDecision } from './docx/revisions';
export type * from './docx/types';
export { parsePptx } from './pptx/parse';
export type * from './pptx/types';
export { resolveColor as resolveDrawingColor, readColorScheme, readClrMap, DEFAULT_CLR_MAP } from './drawingml/color';
export type { ColorContext as DrawingColorContext } from './drawingml/color';
export { presetGeometry, customGeometry, presetNames } from './drawingml/geometry';
export { parseChartXml, parseChartPart } from './chart/parse';
export { chartText, dataLabelText, pieLabelText, pieValues } from './chart/text';
export type * from './chart/types';
export { fingerprint } from './fingerprint';
export { parseRtf } from './rtf/parse';
export { isRtf } from './rtf/signature';
export { parseDoc, DocNotSupportedError } from './doc/parse';
export { extractText, joinUnits, CORE_TEXT_KINDS, TextExtractionUnsupportedError } from './extract/index';
// Each format's text on its own module, so a renderer that reuses one loads only that format.
export { SearchText } from './extract/sink';
export { docxBlocks, docxText, docxTextMap } from './extract/docx';
export type { DocxTextMap, FlowBlock, FlowSpan } from './extract/docx';
export { slideText } from './extract/slides';
export { sheetCharts, sheetText } from './extract/sheets';
export { csvText, jsonText as jsonSearchText } from './extract/data';
export type { ExtractedText, ExtractTextOptions, TextUnit, TextUnitKind } from './extract/index';
