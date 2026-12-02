# ADR-0006: Saving is host-owned; status and autosave live in the library

## Status
Proposed

## Context
A client-side library cannot know where files live. Apps need bytes in the original format, a
reliable status to show, and optionally autosave. Users expect status text near the title
("Saving…", "Saved") and Ctrl/Cmd+S to work.

## Decision
- `save(): Promise<Uint8Array>` always returns the edited file. It calls `onSave(bytes, info)` if
  given (which may return a promise); otherwise the default UI downloads the file.
- `autoSave: 'off' (default) | 'debounced' | 'immediate'` with `autoSaveDelay` (2 s). Failures back
  off exponentially up to 60 s. Pending autosave is flushed on `visibilitychange: hidden`.
- `saveStatus: 'clean' | 'unsaved' | 'saving' | 'saved' | 'error'`, with `onSaveStateChange`.
- Ctrl/Cmd+S is intercepted only while focus is in the viewer and in an editing mode.
- `confirmLeave` (off by default) adds a `beforeunload` guard only while dirty.

## Alternatives Considered
- **Built-in upload (PUT to a URL)** — tempting, but auth, retries and conflict handling are app
  concerns; a URL option invites insecure setups.
- **Autosave on by default** — surprising for a viewer, and pointless without `onSave`.
- **Always add `beforeunload`** — overrides hosts' own guards and router flows.

## Consequences
- Positive: works with any backend; consistent status UI; no network code in the library.
- Negative: every host writes a few lines of `onSave`.

## Trade-offs
Integration simplicity for the host's storage over a turnkey but opinionated saving path.
