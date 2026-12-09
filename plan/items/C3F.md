---
id: C3F
title: Flaky PowerPoint presenter goTo citation tests in Chromium
status: todo
priority: P2
size: S
area: citations
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

tests/visual/citations-cells.spec.ts:288 and :334 (slideshow / presenter goTo) fail intermittently in Chromium, also on origin/main at 0b9a59f. Find the race (likely the slideshow mounting after goTo) and wait on state instead.
