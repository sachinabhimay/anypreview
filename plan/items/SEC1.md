---
id: SEC1
title: Fix the 3 open CodeQL alerts on main (email ReDoS, worker dynamic method call, demo sanitisation)
status: done
priority: P1
rank: 0
size: S
area: security
owner: security-quality
branch: claude/security-quality
pr: 77
created: 2026-12-10
updated: 2026-12-10
---

Open on main: js/redos (error) packages/core/src/email/parse.ts:114 — a crafted email can make parsing very slow; js/unvalidated-dynamic-method-call packages/react/src/parse.worker.ts:24; js/incomplete-sanitization apps/demo/scripts/pptx-sample.mjs:148. Fix each at the root with a test (a timing-bounded test for the ReDoS), and check for the same pattern elsewhere.

## Log

- 2026-12-10: claimed by security-quality
- 2026-12-10: Paused (WIP). Done: the 3 CodeQL fixes in commit 318e8e6 (email splitParams scanner + hostile-header tests, worker parser allow-list map, pptx sample literal); typecheck and lint pass; searched for the same patterns (detect/text.ts regexes are bounded to 8 KB and linear, other single .replace calls are templates). Next: run core+react unit tests and Playwright, add a changeset (core, react: patch), open the PR, confirm CodeQL is clear. SEC2 not started: the first sonar scan was stopped mid-analysis; rerun scripts/sonar.sh scan (copy ../../../.sonar/token to .sonar/token in the worktree).
- 2026-12-10: in review (#77)
- 2026-12-10: done (#77)
