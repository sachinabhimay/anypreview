---
id: RA7
title: "Small tidy-ups from RA2: unused exports, AnyEditSession, usePopover, one ref shift"
status: done
priority: P2
size: S
area: quality
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-13
---

RA2 m5, m8, m9. Drop export from the 18 values used only in their own file (npm run audit:static lists them). Give RendererInfo.editor a non-generic AnyEditSession type so the three 'as unknown as EditSession' casts go. A usePopover hook shared by xlsx/HeaderMenu.tsx and StatusBar.tsx (27 duplicated lines). One axis-parameterised shift in core/src/xlsx/refs.ts (17 duplicated lines). Unit tests for what moves.

## Log

- 2026-12-13: done
- 2026-12-13: usePopupMenu, one shiftRows for both axes, 21 exports dropped. The session casts went without a new type: the hook's constraint names the session.
