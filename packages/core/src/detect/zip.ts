import { unzipSync } from 'fflate';
import type { DocKind } from '../types';

export interface ContainerHit {
  kind: DocKind;
  mime: string;
  ext: string;
  macroEnabled?: boolean;
  notes?: string[];
}

interface OoxmlType {
  kind: DocKind;
  ext: string;
  mime: string;
  macro?: boolean;
}

/** Main-part content types from ECMA-376 and the Microsoft macro variants. */
const OOXML_MAIN: Record<string, OoxmlType> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml':
    { kind: 'docx', ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml':
    { kind: 'docx', ext: 'dotx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.template' },
  'application/vnd.ms-word.document.macroEnabled.main+xml':
    { kind: 'docx', ext: 'docm', mime: 'application/vnd.ms-word.document.macroEnabled.12', macro: true },
  'application/vnd.ms-word.template.macroEnabledTemplate.main+xml':
    { kind: 'docx', ext: 'dotm', mime: 'application/vnd.ms-word.template.macroEnabled.12', macro: true },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml':
    { kind: 'pptx', ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow.main+xml':
    { kind: 'pptx', ext: 'ppsx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.slideshow' },
  'application/vnd.openxmlformats-officedocument.presentationml.template.main+xml':
    { kind: 'pptx', ext: 'potx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.template' },
  'application/vnd.ms-powerpoint.presentation.macroEnabled.main+xml':
    { kind: 'pptx', ext: 'pptm', mime: 'application/vnd.ms-powerpoint.presentation.macroEnabled.12', macro: true },
  'application/vnd.ms-powerpoint.slideshow.macroEnabled.main+xml':
    { kind: 'pptx', ext: 'ppsm', mime: 'application/vnd.ms-powerpoint.slideshow.macroEnabled.12', macro: true },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml':
    { kind: 'xlsx', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template.main+xml':
    { kind: 'xlsx', ext: 'xltx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.template' },
  'application/vnd.ms-excel.sheet.macroEnabled.main+xml':
    { kind: 'xlsx', ext: 'xlsm', mime: 'application/vnd.ms-excel.sheet.macroEnabled.12', macro: true },
  'application/vnd.ms-excel.sheet.binary.macroEnabled.main':
    { kind: 'xlsx', ext: 'xlsb', mime: 'application/vnd.ms-excel.sheet.binary.macroEnabled.12', macro: true },
};

const ODF_MIME: Record<string, { kind: DocKind; ext: string }> = {
  'application/vnd.oasis.opendocument.text': { kind: 'odt', ext: 'odt' },
  'application/vnd.oasis.opendocument.spreadsheet': { kind: 'ods', ext: 'ods' },
  'application/vnd.oasis.opendocument.presentation': { kind: 'odp', ext: 'odp' },
  'application/epub+zip': { kind: 'epub', ext: 'epub' },
};

const decoder = new TextDecoder();

/**
 * Look inside a ZIP to tell OOXML, ODF and EPUB apart.
 * Only `[Content_Types].xml` and `mimetype` are decompressed; every other entry is skipped
 * after reading its name from the central directory.
 */
export function inspectZip(bytes: Uint8Array): ContainerHit {
  const names: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => {
        names.push(f.name);
        // Both are small; a huge one is not unpacked (it could be a "zip bomb").
        return (f.name === '[Content_Types].xml' || f.name === 'mimetype') && f.originalSize <= 16 * 1024 * 1024;
      },
    });
  } catch (err) {
    return { kind: 'zip', mime: 'application/zip', ext: 'zip', notes: [`ZIP could not be read: ${String(err)}`] };
  }

  const mimetype = files['mimetype'];
  if (mimetype) {
    const value = decoder.decode(mimetype).trim();
    const odf = ODF_MIME[value];
    if (odf) return { kind: odf.kind, ext: odf.ext, mime: value };
  }

  const contentTypes = files['[Content_Types].xml'];
  if (contentTypes) {
    const xml = decoder.decode(contentTypes);
    // Override elements carry ContentType="..."; the first main-part match wins.
    for (const match of xml.matchAll(/ContentType\s*=\s*"([^"]+)"/g)) {
      const hit = OOXML_MAIN[match[1]!];
      if (hit) return { kind: hit.kind, ext: hit.ext, mime: hit.mime, macroEnabled: hit.macro };
    }
  }

  // Fallback for files whose [Content_Types].xml is missing or non-standard.
  const has = (prefix: string) => names.some((n) => n.startsWith(prefix));
  const fallback = 'Identified by folder layout; [Content_Types].xml had no known main part';
  if (has('word/')) return { kind: 'docx', ext: 'docx', mime: OOXML_MAIN[Object.keys(OOXML_MAIN)[0]!]!.mime, notes: [fallback] };
  if (has('ppt/')) return { kind: 'pptx', ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', notes: [fallback] };
  if (has('xl/')) return { kind: 'xlsx', ext: 'xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', notes: [fallback] };

  return { kind: 'zip', mime: 'application/zip', ext: 'zip', notes: [`${names.length} entries`] };
}
