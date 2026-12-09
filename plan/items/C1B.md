---
id: C1B
title: "Citations: match in a worker for texts over 1 MB, and a performance check"
status: done
priority: P1
rank: 3
size: S
area: citations
depends: [C1]
spec: docs/specs/citations.spec.md
owner: citations-quality
branch: claude/citations-quality
pr: 51
created: 2026-12-08
updated: 2026-12-09
---

C1 matches on the main thread in slices of about 12 ms (normalising, exact and approximate matching yield between slices). The spec asks for a worker when the text is over 1 MB, and for 100 quote citations in a 500-page PDF or the 181-page Word document to resolve within 2 s with no task over 50 ms. Done when matching moves to a worker above 1 MB, a benchmark measures that budget (long tasks via PerformanceObserver), and the anchored edit-distance step for very long quotes (up to 4,000 characters, a DP over the quote and its window) is sliced or bounded.

## Log

- 2026-12-09: claimed by citations-quality
- 2026-12-09: in review (#51)
- 2026-12-09: done (#51)
