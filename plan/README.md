# Plan

The work still to do, one file per item in [`items/`](items). Done items move to monthly summaries in `archive/` (see [Archive](#archive)). This folder is the source of truth for:
- what is planned;
- each item's priority and status;
- who is working on it;
- what can start next.

The specs in `docs/specs/` hold the detail. `docs/ROADMAP.md` keeps the history and the narrative.

```bash
npm run plan -- next            # what can start now (to do, unowned, dependencies done)
npm run plan -- board           # in progress, in review, ready, waiting, recently done
npm run plan -- list --area excel
npm run plan -- show X1
```

## Current focus: legacy Office formats (since 11 Dec 2026)

Word, PowerPoint and Excel 97–2003 files (.doc, .ppt, .xls) are P0: LEG0 (spec, test files, shared readers), then WD97, PPT1 and XLS1. Each reads into the model its modern format already uses, so the existing renderers, search, text extraction and citations work unchanged. The remaining stability P1s wait until these land.

## Before that: stability first (9–11 Dec 2026)

The library is made stable before new features land. P1 holds the bugs (wrong or broken saved files first), the test and CI items that make a green run trustworthy, and the 1.0 release (REL1, last). New features (XE2–XE5, X3–X7, E4C2, E4D, …) stay at P2 and on hold until P1 is done. A bug found along the way is filed at P1.

## An item

`items/X1.md`:

```markdown
---
id: X1
title: Excel text overflow as in Excel (the title bug)
status: in-progress        # todo · in-progress · review · blocked · deferred · done
priority: P0               # P0 now · P1 next · P2 later · P3 someday
rank: 1                    # order within a priority (lower first)
size: M                    # S · S-M · M · L · XL
area: excel
depends: [T1]              # ids that must be done first
spec: docs/specs/excel.spec.md
owner: excel-x1            # the session or person working on it
branch: claude/excel-x1
pr: 31
created: 2026-12-07
updated: 2026-12-07
---

What it is, what done looks like, notes.

## Log

- 2026-12-07: claimed by excel-x1
```

## Workflow

1. **Pick:** `npm run plan -- next` lists the best items that can start. Higher priority comes first, then lower rank; an item is ready when every item it depends on is done.
2. **Claim:** `npm run plan -- claim X1 --owner <session> --branch <branch>`. When a coordinator starts sessions in parallel, it claims their items on `main` first, so no two sessions take the same item.
3. **Work:** add notes with `npm run plan -- log X1 "…"`.
4. **Defer:** anything left for later becomes an item in the same change. This covers follow-ups, known limits, bugs found in another area, and workarounds to remove: `npm run plan -- add X1B --title "…" --area excel --priority P2 --size S`. A mention in a reply, a PR body or a session note is not enough on its own.
5. **Review:** once the PR is open, run `npm run plan -- review X1 --pr 31`.
6. **Done:** the PR that finishes an item runs `npm run plan -- done X1 --pr 31` in its last commit. Merging the PR is what makes it true on `main`.

## Archive

Open items keep one file each, so parallel PRs rarely touch the same file. Done items don't need that: at the start of each month, move the items done before it into `archive/YYYY-MM.md` (by the month each was done) in a PR of its own:

```bash
npm run plan -- archive --dry-run   # what would move
npm run plan -- archive             # done before the 1st of this month; or --before YYYY-MM-DD
```

Each item becomes one section of its month's file: id, title, area, priority, size, PRs, done date, owner, a link to its last commit and the first paragraph of its body. The item's file is deleted (git history keeps it). Running it again adds to the month's file and keeps the sections sorted by id.

Archived ids stay part of the plan: `show <ID>` prints the section, `list --all` lists them as done, a dependency on one counts as done, `check` validates against them, and `add` refuses an archived id. They can't be claimed or changed. Scripts read every item, archived included, with `loadAllItems('plan')` from `scripts/plan/lib.mjs`.

Only edit your own items in a branch, so parallel branches don't conflict. Every other file in this folder changes only through the CLI or by hand in a plan PR.

`npm run plan -- check` validates every item: fields, unknown or circular dependencies, owners for work in progress. CI runs it with the tool's own tests (`npm run test:plan`).
