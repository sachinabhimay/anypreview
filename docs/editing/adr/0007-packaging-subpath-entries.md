# ADR-0007: Editing ships as subpath entries and lazy chunks

## Status
Proposed

## Context
Viewer-only apps must not pay for editing (N2). Options: a new `@anypreview/edit` package, or new
entries in the existing packages.

## Decision
- `@anypreview/core/edit` (session, drivers, writers, ZIP patcher), not imported by the main entry.
- `@anypreview/react` gains the `edit` options and the `editing` controller slice (types and
  small wiring); edit layers, tool UI and the pdf.js bridge are lazy chunks loaded only when
  `edit` is on.
- `@anypreview/react/drafts-indexeddb` for the IndexedDB draft store.
All in the same MIT packages, versioned together by Changesets.

## Alternatives Considered
- **Separate `@anypreview/edit` package** — clear boundary, but editing needs renderer internals
  (models, windowing, the controller), so the package would depend on unstable internals of
  `@anypreview/react` and versions would have to move in lockstep anyway.
- **Everything in the main entry** — simplest, but violates N2.

## Consequences
- Positive: one install, no internal API leaking across packages, zero cost when unused.
- Negative: must check with size-limit tests that the main chunk does not grow.

## Trade-offs
Package simplicity over a hard package boundary that would be fake in practice.
