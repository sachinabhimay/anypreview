---
id: C3H
title: "Citations: goTo a shape while presenting stays on slide 1 (citations-cells tests fail on main)"
status: done
priority: P2
size: S
area: citations
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-11
---

Found by citations-order (C5C), 2026-12-09: on main (b7babdf), tests/visual/citations-cells.spec.ts 'goTo shows the slide in the slideshow, with the shape outlined on the stage' and 'goTo a hidden slide while presenting…' (C3B) fail in Chromium on macOS, alone and in parallel: after goTo('title') the presenter count stays '1 / 2'. Not caused by C5C (same failure with C5C's changes stashed). Check whether PR #57 (citations-sheets-slides) already fixes it; otherwise look at PptxRenderer's regionPages.reveal / presentingRef while presenting.

## Log

- 2026-12-10: TC1 (10 Dec 2026): still failing on macOS Chromium after #71/#72/#73 (main 6217331 + TC1), every run, with and without the console guard: after goTo('title') the count stays '1 / 2'. Linux CI passes the same commit (CI run 48479796628, all three browsers), so it is macOS- or headed-timing-specific. Same root as C3G.
- 2026-12-11: done
