# ADR-0008: Explicit modes, one-shot tools and a command registry

## Status
Proposed

## Context
Official editors share a model: an explicit mode control (Viewing / Editing / Suggesting), a
default Select tool that Escape returns to, one-shot tools with a lock, and a single-line
toolbar. Keys conflict between products (Enter in grids, Ctrl+Y vs Ctrl+Shift+Z) and with the host
page (single-letter shortcuts). Today `onKeyDown` in `controller.tsx` hard-codes viewer keys.

## Decision
- `editing.mode: 'view' | 'edit' | 'suggest'`, default `'view'`; `'suggest'` only for DOCX.
- Tools are one-shot by default, with a lock toggle; Escape backs out one level (popover → edit
  → tool → Select).
- A command registry (refactor R4): each command has an id, label, icon, shortcuts, scope
  (`viewer`, `grid`, `text`, `tool`) and `enabled`. The toolbar, overflow menu, tooltips and the
  keyboard handler all read it. Apps can rebind or disable shortcuts.
- Redo accepts both Ctrl+Y and Ctrl/Cmd+Shift+Z. Single-letter tool keys are off by default
  (`edit.letterShortcuts`). Grid Enter behaviour is configurable (`enterBehavior`, default
  `'edit'`).

## Alternatives Considered
- **Always-editable (no mode)** — common in simple grids, but invites accidental edits in a
  viewer and conflicts with viewer keys (arrows, space).
- **Per-renderer key handling** — current approach; cannot resolve conflicts or show shortcuts
  consistently.

## Consequences
- Positive: familiar behaviour; one place for keys and toolbar; configurable for hosts.
- Negative: R4/R5 refactor of the toolbar and keyboard code before editing ships.

## Trade-offs
A small framework of our own (registry) for predictable, conflict-free keys across formats.
