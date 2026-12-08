---
id: W-PDIV
title: "Word: React warns '<p> cannot contain a nested <div>' for drawings inside a paragraph"
status: todo
priority: P3
size: S
area: word
created: 2026-12-08
updated: 2026-12-08
---

Seen in the Playwright web-server log on 2026-12-08 (while running the Excel specs): ParagraphView renders a <p> whose children include a slide-element <div> (TextBodyView inside a drawing, e.g. SmartArt or a text box). The DOM nesting is invalid HTML and React logs a console error. Fix: render paragraphs that hold block-level drawings as a <div role=paragraph> or make the drawing's wrapper a <span display:inline-block>.
