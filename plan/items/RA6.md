---
id: RA6
title: Decide the public core API before 1.0 (153 values in the root entry)
status: todo
priority: P2
size: M
area: quality
depends: [PF5]
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-10
---

RA2 m7. The core root exports 153 values and 62 types, including internals (parseXml, OpcPackage, xmlPath, presetNames, MAX_ROWS, the table helpers) and renamed re-exports (resolveDrawingColor, jsonSearchText). With PF5's subpath entries, decide what the root keeps for applications and mark renderer helpers internal; record it in the API docs. Wanted before REL1.
