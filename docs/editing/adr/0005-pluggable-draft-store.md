# ADR-0005: Drafts are optional and go through an app-supplied DraftStore

## Status
Proposed

## Context
Users expect unsaved work to survive a reload. But browser storage is evictable (Safari ITP,
quotas), readable by any XSS on the host page, and may be forbidden by the host's privacy policy.
Word and Docs for the web do not document local draft recovery; embeddable SDKs leave it to the
integrator.

## Decision
Define `DraftStore { get(key), put(key, draft), delete(key), clear?() }` (async). A draft is
`{ schema, fingerprint, format, ops | pdfState, savedAt, expiresAt }`, keyed by an app-supplied
`documentId` plus the core fingerprint of the original bytes. The library ships
`memoryDraftStore()` and, in a separate entry, `indexedDbDraftStore({ name, ttl, encrypt? })`.
Without a store, nothing is persisted. On open, a matching draft is offered ("Restore unsaved
changes?"), never applied silently; a mismatched fingerprint discards it. Writes are debounced,
quota errors are caught and reported through `onError`, and drafts are deleted after save or
discard. The library never calls `navigator.storage.persist()`.

## Alternatives Considered
- **Always-on IndexedDB drafts** — convenient, but a privacy surprise and a data-retention issue
  for hosts.
- **localStorage** — synchronous, 5 MB, strings only.
- **Store full bytes** — simple restore, but large and duplicative; ops are small.

## Consequences
- Positive: privacy by default; hosts can route drafts to their backend; small drafts.
- Negative: recovery depends on host configuration; ops replay must be versioned.

## Trade-offs
Opt-in recovery over a default that silently stores document content in the browser.
