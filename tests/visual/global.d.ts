export {};

/** The citation shapes the harness passes through (see packages/react/src/citations/types.ts). */
type TestCitation = { id: string; label?: string; target: { type: string; [key: string]: unknown } };
type TestCitationResult = { id: string; status: 'pending' | 'found' | 'approximate' | 'ambiguous' | 'not-found' | 'unsupported'; page?: number; pageEnd?: number; start?: number; end?: number; alsoOn?: number[]; distance?: number; region?: number[]; top?: number; reason?: string; location?: { kind: string; [key: string]: unknown } };

declare global {
  type Citation = TestCitation;
  type CitationResult = TestCitationResult;
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
    /** How many app-supplied citation matching workers the harness started (`&matchworker=blob`). */
    __matchWorkers?: number;
    __renders?: number;
    __edit: { saved: string[]; savedBase64: string[]; statuses: string[]; changes: string[]; failSaves: number };
    /** extractText over the open file, and search's text of an element (see apps/demo/src/harness.tsx). */
    __text: {
      extract: () => Promise<{ text: string; units: Array<{ kind: 'page' | 'sheet' | 'slide' | 'document'; index: number; start: number; end: number; name?: string }> }>;
      collect: (el: Element) => string;
    };
    /** The viewer's citations API and what its events reported (see apps/demo/src/harness.tsx). */
    __cite: {
      handle: () => {
        citations: { set: (list: Citation[]) => void; goTo: (id: string) => void; next: () => void; prev: () => void };
        search: (query: string) => number;
        setZoom: (zoom: number | string) => void;
        rotate: () => void;
        getState: () => { citations: { results: CitationResult[]; active?: string }; page?: number; scale?: number; rotation: number };
      } | null;
      resolved: CitationResult[][];
      clicks: string[];
    };
  }
}
