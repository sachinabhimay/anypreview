---
id: C3F
title: "Citations: say the sheet when next/prev step to another sheet of one cell citation"
status: todo
priority: P3
size: S
area: citations
depends: [C3D]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

From C3D. next() and prev() step through the sheets of a defined name over several sheets, but stay on the same citation, so the live region says nothing (only the sheet tab changes). Announce the sheet ("Detail, 2 of 2 sheets") through the controller's announcement, with a message in messages.ts, and cover it in citations-panel.spec.ts.
