---
id: T-LOAD
title: "Local full Chromium run: corpus, RTF and PDF signature tests fail under the default worker count"
status: done
priority: P1
rank: 5
size: S
area: testing
owner: test-load
branch: claude/test-load
pr: 72
created: 2026-12-07
updated: 2026-12-10
---

Seen 7 Dec 2026 on a Mac (excel-x1): npx playwright test --project=chromium with default workers gave 48 failures in corpus.spec (samples), rtf.spec and pdf-signatures.spec; the same specs pass when run on their own (59 passed) and with --workers=4. Likely load (timeouts or fonts not settled) rather than a rendering change. Find the cause and make the full local run reliable, or cap local workers in playwright.config.ts.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 5
- 2026-12-10: claimed by test-load
- 2026-12-10: Paused (WIP, test-load). Machine: 10 cores (4P+6E), 16 GB; default = 5 workers; load average 57-68 with other sessions' runs. Found so far: (1) a fresh worktree has no local darwin baselines (git-ignored), so the first full run fails every corpus screenshot (152 of 154 in run 1); (2) another worktree's Vite on the same port was silently reused (reuseExistingServer), so a whole run hit a dead server: fixed in this commit with a per-checkout port and a /__checkout/<id>.txt identity check that playwright.config.ts waits on; (3) real load failures: worker.spec long-task ratio (timing assertion; make it best-of-N), xlsx-rows-columns Ctrl+Shift+= (header click landed on column C under load, or a stale selection: check the trace), first a11y tests hit the 60 s test timeout on a cold dev server. Next: rerun the full Chromium suite with this config, classify, replace fixed sleeps (a11y, headless, i18n, position, large*, drafts, print, selection) with a shared waitForStable helper like corpus.spec's, consider warming the dev server (or a lower local worker cap), document local runs in CONTRIBUTING.md.
- 2026-12-10: in review (#72)
- 2026-12-10: Verified on the 10-core Mac at the default 5 workers, while flaky-c3i ran 50x repeats (load average 15-28): two consecutive full Chromium runs green (764/764, 5.3 and 5.6 min); Firefox 610 passed (1 csv-editing failure, the 100k-row grid behind the 5 s default after 'loaded', fixed and re-checked 72/72); WebKit 610 passed. Firefox and WebKit had no local macOS baselines, so their run used --update-snapshots=missing. Causes and fixes in PR #72; remaining fixed sleeps in T-SLEEP.
- 2026-12-10: done (#72)
