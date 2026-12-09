---
id: T-LOAD
title: "Local full Chromium run: corpus, RTF and PDF signature tests fail under the default worker count"
status: in-progress
priority: P1
rank: 5
size: S
area: testing
owner: test-load
branch: claude/test-load
created: 2026-12-07
updated: 2026-12-10
---

Seen 7 Dec 2026 on a Mac (excel-x1): npx playwright test --project=chromium with default workers gave 48 failures in corpus.spec (samples), rtf.spec and pdf-signatures.spec; the same specs pass when run on their own (59 passed) and with --workers=4. Likely load (timeouts or fonts not settled) rather than a rendering change. Find the cause and make the full local run reliable, or cap local workers in playwright.config.ts.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 5
- 2026-12-10: claimed by test-load
