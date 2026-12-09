---
id: PL1
title: "Plan tool: archive done items into a monthly summary"
status: done
priority: P1
rank: 0
size: S
area: tooling
owner: plan-archive
branch: claude/plan-archive
pr: 69
created: 2026-12-10
updated: 2026-12-10
---

Add 'npm run plan -- archive [--before YYYY-MM-DD]' that moves done items into plan/archive/YYYY-MM.md (one section per item: id, title, PR, done date, one-paragraph summary) and deletes their files. 'show', 'list --all', 'check' and dependency checks must still find archived ids (a done dependency stays satisfied). Keep one file per open item (it avoids merge conflicts between parallel PRs). Run it once for items done before this month.

## Log

- 2026-12-10: claimed by plan-archive
- 2026-12-10: in review (#69)
- 2026-12-10: done (#69)
