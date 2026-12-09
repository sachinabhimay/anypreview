/**
 * Sheets that hold a pivot table. LibreOffice rebuilds pivot tables from their cache when it saves,
 * so the cells it writes there say nothing about our file; run.ts does not compare them.
 */
import { strFromU8, unzipSync } from 'fflate';
import { attrLocal, kid, kids, parseXml } from './xml.ts';

/** The names of the worksheets of an XLSX package that have a pivot table (names decoded once, as Excel reads them). */
export function pivotSheets(bytes: Uint8Array): Set<string> {
  const files = unzipSync(bytes);
  const xml = (path: string) => (files[path] ? parseXml(strFromU8(files[path]), path) : undefined);
  const rels = (part: string) => {
    const slash = part.lastIndexOf('/') + 1;
    return kids(xml(`${part.slice(0, slash)}_rels/${part.slice(slash)}.rels`), 'Relationship');
  };
  const wbRels = new Map(rels('xl/workbook.xml').map((r) => [r.attrs.get('Id'), r.attrs.get('Target')]));
  const out = new Set<string>();
  for (const sheet of kids(kid(xml('xl/workbook.xml'), 'sheets'), 'sheet')) {
    const name = sheet.attrs.get('name');
    const target = wbRels.get(attrLocal(sheet, 'id'));
    if (name === undefined || !target) continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    if (rels(path).some((r) => r.attrs.get('Type')?.endsWith('/pivotTable'))) out.add(name);
  }
  return out;
}
