---
id: C0B
title: Search and extract text inside HTML email bodies
status: todo
priority: P1
rank: 11
size: S
area: citations
spec: docs/specs/citations.spec.md
created: 2026-12-07
updated: 2026-12-09
---

The HTML body of an email is drawn in a sandboxed iframe, which search (collectText) does not enter, so in-viewer search cannot find body text of HTML mail. extractText already returns the subject and the sanitised body's text (packages/react/src/extract-html.ts). Done when search walks the same-origin body frame (it is allow-same-origin), highlights matches in it, and extract-text.spec.ts compares the frame's search text with extractText. Plain-text bodies already match.
