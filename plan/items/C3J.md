---
id: C3J
title: "Slideshow: goTo a slide while presenting stays on the first slide (macOS Chromium, local)"
status: todo
priority: P1
size: S
area: citations
created: 2026-12-10
updated: 2026-12-10
---

Found by TC1 (10 Dec 2026). On macOS in Chromium, two tests in citations-cells.spec.ts › PowerPoint slides and shapes fail every time locally, with or without the console guard: 'goTo shows the slide in the slideshow, with the shape outlined on the stage' and 'goTo a hidden slide while presenting shows it…'. After the slideshow opens at '1 / 2', citations.goTo('title') leaves the presenter count at '1 / 2' (expected '2 / 2'). CI on Linux passes the same commit (main 6217331). Find why the presenter doesn't follow goTo there (focus, full-screen or timing), fix it, and check that both tests pass locally on macOS.
