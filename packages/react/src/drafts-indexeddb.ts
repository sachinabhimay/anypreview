/**
 * `@anypreview/react/drafts-indexeddb`: a DraftStore in the browser's IndexedDB, for apps that want
 * unsaved edits to survive a reload or a crash. Separate from the main entry so no app gets storage
 * code it did not ask for (ADR-0005, ADR-0007).
 *
 * Drafts contain document content. They are kept per origin in this browser, can be evicted by the
 * browser (storage pressure, Safari's seven-day limit), and can be read by any script on the page;
 * use `clear()` when a user signs out, and do not use drafts for documents that must not be stored
 * on the device.
 */
import type { Draft, DraftStore } from '@anypreview/core/edit';

export interface IndexedDbDraftStoreOptions {
  /** Database name; use one per app or per signed-in user (default `anypreview-drafts`). */
  name?: string;
  /** Drafts older than this are removed when the store opens (default 7 days). */
  ttl?: number;
}

const STORE = 'drafts';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'));
  });
}

export function indexedDbDraftStore(options: IndexedDbDraftStoreOptions = {}): DraftStore {
  const name = options.name ?? 'anypreview-drafts';
  const ttl = options.ttl ?? 7 * 24 * 60 * 60 * 1000;
  let db: Promise<IDBDatabase> | undefined;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB is not available here.'));
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => {
        const database = r.result;
        // Old drafts go when the store opens.
        void sweep(database).catch(() => undefined);
        resolve(database);
      };
      r.onerror = () => reject(r.error ?? new Error('IndexedDB could not be opened.'));
    }));
  const tx = async (mode: IDBTransactionMode) => (await open()).transaction(STORE, mode).objectStore(STORE);
  const sweep = async (database: IDBDatabase) => {
    const store = database.transaction(STORE, 'readwrite').objectStore(STORE);
    const now = Date.now();
    const [keys, drafts] = await Promise.all([request(store.getAllKeys()), request(store.getAll() as IDBRequest<Draft[]>)]);
    keys.forEach((key, i) => {
      const d = drafts[i];
      if (!d || typeof d.savedAt !== 'number' || d.savedAt + ttl < now || d.expiresAt < now) store.delete(key);
    });
  };
  return {
    get: async (key) => (await request((await tx('readonly')).get(key))) as Draft | undefined,
    put: async (key, draft) => void (await request((await tx('readwrite')).put({ ...draft, expiresAt: Math.min(draft.expiresAt, draft.savedAt + ttl) }, key))),
    delete: async (key) => void (await request((await tx('readwrite')).delete(key))),
    clear: async () => void (await request((await tx('readwrite')).clear())),
  };
}
