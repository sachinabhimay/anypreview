---
id: C3G
title: "Slideshow: goTo a hidden slide while presenting stays on the current slide (test fails on main)"
status: done
priority: P1
rank: 20
size: S
area: citations
depends: [C3B]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-11
---

Found while testing #57. tests/visual/citations-cells.spec.ts 'goTo a hidden slide while presenting shows it…' (C3B) fails locally on macOS Chromium at main b7babdf too, run alone: the presenter counter stays '1 / 2' instead of 'Hidden' after goTo. Check whether CI's Linux run passes; find why PptxRenderer's presenting path does not take the hidden slide (regionPages reads presentingRef live since #54).

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 20
- 2026-12-10: TC1 (10 Dec 2026): still fails locally on macOS Chromium at main 6217331; passes on Linux CI. See C3H, which is the same presenter-goTo failure.
- 2026-12-11: done
- 2026-12-11: Cause: goTo first scrolled to an overlay box already drawn on the slide list, behind the slideshow, and returned before moving the slideshow. revealRegion now takes only a box inside the page element shown now (regions.element). Chromium 70/70, was 8/35 failing; also fixes C3H.
