---
'@anypreview/core': minor
'@anypreview/react': minor
---

Drafts (experimental): with `edit.drafts: { store }`, unsaved changes are kept so they survive a reload or a crash, and offered back with Restore and Discard when the same file opens again. Never on by default and never applied without asking; keyed by `documentId` and a fingerprint of the file; removed after save, discard or undoing everything; expire after `ttl`. Stores: `indexedDbDraftStore` from the new `@anypreview/react/drafts-indexeddb` entry, `memoryDraftStore` from `@anypreview/core/edit`, or your own.
