---
id: RA3
title: onInfo merges that change nothing must not re-render (update-loop guard); console.error to warn
status: done
priority: P1
rank: 13
size: S
area: quality
depends: [PF5]
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-12
---

RA2 M4 and m6. controller.tsx merges renderer reports with setInfo((prev) => ({ ...prev, ...next })), always a new object, so any renderer effect that reports on each render loops (IMG-ROT, #73, was one; there are 68 onInfo calls). Return prev when every value in next is Object.is-equal: a pure mergeInfo in its own module with unit tests. Add a browser check that opening, zooming and rotating each sample format logs no 'Maximum update depth'. Also send the three console.error calls in viewer/citations.ts through warn (util.ts). Touches base, so after PF5.

## Log

- 2026-12-12: done
- 2026-12-12: Done in the email update-loop fix: mergeInfo (viewer/merge-info.ts, unit tests) and the citation console.errors through warn. The EmailRenderer's attachment registration depended on options.pdf/workers; apps passing them inline looped (6,545 renders a second) and Next.js navigation stalled on the docs' Email and ZIP page. headless.spec checks five formats settle with inline options; the every-format zoom/rotate sweep is RA3B.
