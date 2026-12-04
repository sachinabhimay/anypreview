---
'@anypreview/core': minor
'@anypreview/react': minor
---

Editing API (experimental), the base for editing formats:

- `edit` turns editing on: a Viewing/Editing mode menu, Undo and Redo, Save and a save status next to the file name (Unsaved changes, Saving…, Saved, Couldn't save), with a Retry banner when saving fails. Ctrl/⌘+Z, Ctrl+Y or Ctrl/⌘+Shift+Z, and Ctrl/⌘+S while editing.
- `onSave` receives the edited file (without it, Save downloads it); `onChange` and `onSaveStateChange` report edits and status. Options: `author`, `initialMode`, `autoSave` (`'debounced'` or `'immediate'`, with retries), `confirmLeave`, `historyLimit`.
- The controller has `can.edit` and `editing` (mode, undo/redo, save, discard, exportChanges/applyChanges).
- Core: `@anypreview/core/edit` with `createEditSession` and the `FormatDriver` interface for editable renderers, and `patchZip`.

No built-in format is editable yet; CSV and PDF forms come next.
