---
id: C5E
title: "Citations: the order-on-undrawn-pages tests (C5C) are flaky in WebKit"
status: done
priority: P1
rank: 6
size: S
area: citations
depends: [C5C]
spec: docs/specs/citations.spec.md
owner: flaky-c5e
branch: claude/flaky-c5e-767bee
pr: 70
created: 2026-12-09
updated: 2026-12-10
---

tests/visual/citations-order.spec.ts fails intermittently in WebKit CI: on main (f06cf4e, ':190 long Word document…', flaky) and on #63 (':86 long PDF: text placed by its pdf.js position…' failed twice, ':132 long PDF turned by the viewer' failed once). These tests came with C5C (#59). Find the race (pdf.js text positions vs page drawing, or the order being read before layout settles), fix it in the code or with a deterministic wait on a real signal, not a longer timeout, and run the file 50 times in WebKit (--repeat-each) to show it is stable.

## Log

- 2026-12-10: claimed by flaky-c5e
- 2026-12-10: cause: getState().citations.active read the last render, next() commits in a later React task
- 2026-12-10: in review (#70)
- 2026-12-10: done (#70)
