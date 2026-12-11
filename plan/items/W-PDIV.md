---
id: W-PDIV
title: "Word: React warns '<p> cannot contain a nested <div>' for drawings inside a paragraph"
status: done
priority: P1
rank: 9
size: S
area: word
created: 2026-12-08
updated: 2026-12-11
---

Seen in the Playwright web-server log on 2026-12-08 (while running the Excel specs): ParagraphView renders a <p> whose children include a slide-element <div> (TextBodyView inside a drawing, e.g. SmartArt or a text box). The DOM nesting is invalid HTML and React logs a console error. Fix: render paragraphs that hold block-level drawings as a <div role=paragraph> or make the drawing's wrapper a <span display:inline-block>.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 9
- 2026-12-10: TC1 console guard (tests/visual/fixtures/test.ts) allow-lists this one; remove the ALLOWED entry in the fix. Seen in Chromium for samples/review.docx, poi/shapes-with-text.docx, python-docx/shp-inline-shape-access.docx and libreoffice/framebackgrounds.odt (a <div> from TextBodyView inside ParagraphView's <p>, both in the measuring copy and on the page).
- 2026-12-10: Also '<p> cannot contain a nested <p>' / 'In HTML, <p> cannot be a descendant of <p>' for the same files (TextBodyView paragraphs inside a Word paragraph); same fix.
- 2026-12-11: done
