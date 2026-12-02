# ADR-0002: Edits are operations; history is an operation log

## Status
Proposed

## Context
We need undo/redo, a reliable dirty flag, `onChange` events, draft recovery and, possibly later,
collaboration. Snapshot-based undo (store whole models) is simple but costly for 100 k-row sheets
and gives apps nothing to observe or store.

## Decision
Every edit is a plain-JSON operation `{ type, id, at, author?, …payload }`. A driver's pure
`apply(model, op)` returns the new model and the inverse op. History is two stacks of op groups
(undo, redo), 100 groups by default, grouping edits to the same target less than 500 ms apart.
`dirty` is derived: `revision !== savedRevision`. `pending()` returns ops since the last save;
`exportChanges()`/`applyChanges()` expose the log to apps. Ops carry a schema version.

## Alternatives Considered
- **Snapshots per step** — trivial to implement, memory-heavy at scale, not observable.
- **CRDT (Yjs, Automerge) now** — solves collaboration we do not have yet; heavy dependency;
  op-based design keeps the door open (ops can be mapped to CRDT updates later).
- **Patches from a diffing library (Immer patches)** — generic but not meaningful to apps
  (`/rows/5/cells/3` instead of `xlsx.setCell B6`), and ties core to Immer.

## Consequences
- Positive: cheap undo; meaningful events; drafts are small (ops, not bytes); a path to
  collaboration.
- Negative: each op type needs an inverse and a property test (apply ∘ inverse = identity).

## Trade-offs
More code per op type, in exchange for small drafts, observable edits and predictable undo.
