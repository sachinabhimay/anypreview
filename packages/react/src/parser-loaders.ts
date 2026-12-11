/**
 * Main-thread parsers, loaded per renderer. Each group is its own chunk, fetched together with the
 * renderer that uses it (see registry.ts), so it is ready by the time the renderer first draws and
 * small files still parse during render. Anything that asks before then waits for the load.
 */
import type { ParseKind, Parsers, WorkbookReader } from './parsers';

type Opener = (kind: 'xlsx' | 'ods', bytes: Uint8Array) => WorkbookReader;
type Group = { parsers: Partial<Parsers>; openWorkbook?: Opener };

const GROUPS = {
  word: () => import('./parsers/docx-parsers').then((m): Group => ({ parsers: m.wordParsers })),
  doc: () => import('./parsers/doc-parsers').then((m): Group => ({ parsers: m.docParsers })),
  sheet: () => import('./parsers/xlsx-parsers').then((m): Group => ({ parsers: m.sheetParsers, openWorkbook: m.openWorkbook })),
  slides: () => import('./parsers/pptx-parsers').then((m): Group => ({ parsers: m.slideParsers })),
  // PowerPoint 97–2003: only fetched when a .ppt opens.
  legacySlides: () => import('./parsers/ppt-parsers').then((m): Group => ({ parsers: m.legacySlideParsers })),
  csv: () => import('./parsers/csv-parsers').then((m): Group => ({ parsers: m.csvParsers })),
  json: () => import('./parsers/json-parsers').then((m): Group => ({ parsers: m.jsonParsers })),
  // extractText only: loaded the first time it is called.
  extract: () => import('./parsers/extract-parsers').then((m): Group => ({ parsers: m.extractParsers })),
};
type GroupName = keyof typeof GROUPS;

const GROUP_OF: Record<ParseKind, GroupName> = { docx: 'word', odt: 'word', rtf: 'word', doc: 'doc', xlsx: 'sheet', ods: 'sheet', pptx: 'slides', odp: 'slides', ppt: 'legacySlides', csv: 'csv', json: 'json', extract: 'extract' };

const loaded = new Map<GroupName, Group>();
const loading = new Map<GroupName, Promise<Group>>();

function loadGroup(name: GroupName): Promise<Group> {
  const done = loaded.get(name);
  if (done) return Promise.resolve(done);
  let p = loading.get(name);
  if (!p) {
    p = GROUPS[name]().then((g) => {
      loaded.set(name, g);
      return g;
    });
    // A failed load (network) can be tried again.
    p.catch(() => loading.delete(name));
    loading.set(name, p);
  }
  return p;
}

/** Load the parsers for these kinds (the registry calls this alongside a renderer's chunk). */
export function preloadParsers(kinds: ParseKind[]): Promise<void> {
  return Promise.all([...new Set(kinds.map((k) => GROUP_OF[k]))].map(loadGroup)).then(() => undefined);
}

/** The parser for a kind if its group is loaded. */
export function loadedParser<K extends ParseKind>(kind: K): Parsers[K] | undefined {
  return loaded.get(GROUP_OF[kind])?.parsers[kind] as Parsers[K] | undefined;
}

export function loadParser<K extends ParseKind>(kind: K): Promise<Parsers[K]> {
  return loadGroup(GROUP_OF[kind]).then((g) => g.parsers[kind] as Parsers[K]);
}

/** The workbook opener if the spreadsheet parsers are loaded. */
export const loadedWorkbookOpener = (): Opener | undefined => loaded.get('sheet')?.openWorkbook;

export const loadWorkbookOpener = (): Promise<Opener> => loadGroup('sheet').then((g) => g.openWorkbook!);
