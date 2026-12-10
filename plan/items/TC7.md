---
id: TC7
title: "Tests: thinly tested formats (archives, email, notebooks, Markdown, media, TIFF, code)"
status: todo
priority: P2
size: M
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- Archives: open an entry, go back, folders, a nested ZIP, an encrypted entry's message, path-traversal names shown as plain names, an archive with thousands of entries (windowed).
- Email: attachment list, open one in a nested viewer and back, download it; plain-text-only and HTML-only emails; search highlights in the body.
- Notebooks: image, HTML and error outputs; Markdown cells with math; a large notebook.
- Markdown: tables, task lists, fenced code highlighting, relative links and images.
- Media: audio and video open with labelled native controls, play/pause from the keyboard, an unplayable codec shows a message.
- Images: animated GIF, JPEG EXIF orientation; TIFF multi-page navigation and thumbnails.
- Code and text: UTF-16 and Latin-1 files, very long lines, CRLF.
- Print: pictures, notebooks, JSON and CSV; a failed print shows its message.
- Citations in RTF, ODT, ODP and ODS each have one end-to-end test.
