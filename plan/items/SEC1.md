---
id: SEC1
title: Fix the 3 open CodeQL alerts on main (email ReDoS, worker dynamic method call, demo sanitisation)
status: in-progress
priority: P1
rank: 0
size: S
area: security
owner: security-quality
branch: claude/security-quality
created: 2026-12-10
updated: 2026-12-10
---

Open on main: js/redos (error) packages/core/src/email/parse.ts:114 — a crafted email can make parsing very slow; js/unvalidated-dynamic-method-call packages/react/src/parse.worker.ts:24; js/incomplete-sanitization apps/demo/scripts/pptx-sample.mjs:148. Fix each at the root with a test (a timing-bounded test for the ReDoS), and check for the same pattern elsewhere.

## Log

- 2026-12-10: claimed by security-quality
