/**
 * Main-thread parsers, loaded per renderer. Each group is its own chunk, fetched together with the
 * renderer that uses it (see registry.ts), so it is ready by the time the renderer first draws and
 * small files still parse during render. Anything that asks before then waits for the load.
 */
import type { DocKind } from '@anypreview/core';
import type { ParseKind, Parsers, WorkbookKind, WorkbookOpener } from './parsers';

/** What the chunk with a kind's parser must hold; workbooks are opened sheet by sheet too. */
type GroupFor<K extends ParseKind> = K extends WorkbookKind ? { parsers: Pick<Parsers, K>; openers: Record<K, WorkbookOpener> } : { parsers: Pick<Parsers, K> };

/** A chunk of parsers, fetched once; `loaded` is set when it has arrived. */
interface LazyGroup<G> {
  loaded?: G;
  load(): Promise<G>;
}

function lazyGroup<G>(fetch: () => Promise<G>): LazyGroup<G> {
  let loading: Promise<G> | undefined;
  const group: LazyGroup<G> = {
    load() {
      loading ??= fetch().then(
        (g) => (group.loaded = g),
        (err: unknown) => {
          // A failed load (network) can be tried again.
          loading = undefined;
          throw err;
        },
      );
      return loading;
    },
  };
  return group;
}

const word = lazyGroup(() => import('./parsers/docx-parsers').then((m) => ({ parsers: m.wordParsers })));
const sheet = lazyGroup(() => import('./parsers/xlsx-parsers').then((m) => ({ parsers: m.sheetParsers, openers: m.sheetOpeners })));
const slides = lazyGroup(() => import('./parsers/pptx-parsers').then((m) => ({ parsers: m.slideParsers })));

/** The chunk each kind's parser is in. Kinds with a chunk of their own are fetched only when such a file opens. */
const GROUP_OF: { [K in ParseKind]: LazyGroup<GroupFor<K>> } = {
  docx: word,
  odt: word,
  rtf: lazyGroup(() => import('./parsers/rtf-parsers').then((m) => ({ parsers: m.rtfParsers }))),
  doc: lazyGroup(() => import('./parsers/doc-parsers').then((m) => ({ parsers: m.docParsers }))),
  xlsx: sheet,
  ods: sheet,
  xls: lazyGroup(() => import('./parsers/xls-parsers').then((m) => ({ parsers: m.legacySheetParsers, openers: m.legacySheetOpeners }))),
  pptx: slides,
  odp: slides,
  ppt: lazyGroup(() => import('./parsers/ppt-parsers').then((m) => ({ parsers: m.legacySlideParsers }))),
  csv: lazyGroup(() => import('./parsers/csv-parsers').then((m) => ({ parsers: m.csvParsers }))),
  json: lazyGroup(() => import('./parsers/json-parsers').then((m) => ({ parsers: m.jsonParsers }))),
  // extractText only: loaded the first time it is called.
  extract: lazyGroup(() => import('./parsers/extract-parsers').then((m) => ({ parsers: m.extractParsers }))),
};

/** Load the parser for a kind ahead of use (the registry calls this alongside a renderer's chunk). */
export const preloadParser = (kind: ParseKind): Promise<unknown> => GROUP_OF[kind].load();

/** Start loading the parser of a document's kind, when it has one. A failed load is tried again, and reported, by whoever needs the parser. */
export function prefetchParser(kind: DocKind): void {
  if (Object.hasOwn(GROUP_OF, kind)) preloadParser(kind as DocKind & ParseKind).catch(() => {});
}

/** The parser for a kind if its group is loaded. */
export const loadedParser = <K extends ParseKind>(kind: K): Parsers[K] | undefined => (GROUP_OF[kind].loaded?.parsers as Pick<Parsers, K> | undefined)?.[kind];

export const loadParser = <K extends ParseKind>(kind: K): Promise<Parsers[K]> => GROUP_OF[kind].load().then((g) => (g.parsers as Pick<Parsers, K>)[kind]);

/** The workbook opener for a kind if its spreadsheet parsers are loaded. */
export const loadedOpener = (kind: WorkbookKind): WorkbookOpener | undefined => (GROUP_OF[kind].loaded?.openers as Partial<Record<WorkbookKind, WorkbookOpener>> | undefined)?.[kind];
