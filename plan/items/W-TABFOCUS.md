---
id: W-TABFOCUS
title: "Flaky: docx-editing 'Tab reaches editable paragraphs, Enter opens one' under load"
status: done
priority: P1
size: S
area: testing
created: 2026-12-10
updated: 2026-12-11
---

Found by TC1 (10 Dec 2026). In a full Chromium run with 3 workers and PW_COVERAGE=1, 'keyboard: Tab reaches editable paragraphs, Enter opens one' failed: after Enter, no textbox named 'Paragraph text' appeared within 5 s. It passes when run alone. Find the race (Enter pressed before the paragraph is editable, or focus lost on a relayout) and wait on a signal; repeat-each 20 under load to confirm.

## Log

- 2026-12-11: done
