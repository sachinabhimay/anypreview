export {};
declare global {
  interface Window {
    __dp: { status: 'loading' | 'loaded' | 'error'; kind?: string; error?: string; loadedAt?: number };
    __edit: { saved: string[]; savedBase64: string[]; statuses: string[]; changes: string[]; failSaves: number };
    /** extractText over the open file, and search's text of an element (see apps/demo/src/harness.tsx). */
    __text: {
      extract: () => Promise<{ text: string; units: Array<{ kind: 'page' | 'sheet' | 'slide' | 'document'; index: number; start: number; end: number; name?: string }> }>;
      collect: (el: Element) => string;
    };
  }
}
