---
id: TC5
title: "Tests: security, hostile and broken input, passwords"
status: todo
priority: P1
size: M
area: testing
spec: docs/testing/coverage.md
created: 2026-12-10
updated: 2026-12-10
---

Scenarios from docs/testing/coverage.md (TC1). Native Playwright, behaviour/DOM/geometry assertions, no screenshots unless the look is the point. Tests use the shared console guard (tests/visual/fixtures/test.ts). Tick the rows in coverage.md and run npm run test:coverage-map.

- Password form: an encrypted DOCX/XLSX/PPTX without a password shows the form; a wrong password shows the message and keeps the field focused; the right one opens; Cancel or Escape. The same for a password-protected PDF.
- Unit tests for core/src/office/decrypt.ts that do not need the corpus (small fixtures for agile and standard encryption, wrong password).
- Empty (0-byte) file of each kind: a clear message, no crash, no console error.
- Truncated DOCX, XLSX, PPTX, PDF and ZIP, and a file whose extension lies: the error panel or the right viewer, no uncaught error.
- A zip bomb (Office file and plain ZIP): the viewer's message, not a hang.
- Markdown, notebook outputs and email HTML: <script>, on* handlers, javascript: and data: links, <iframe>, SVG with script are removed or inert (no dialog, no request, no console error).
- A javascript: link in a DOCX, PPTX and PDF is not clickable (onLinkClick not called with it).
- Email: remote images blocked on screen, no request sent (route check), until allowed.
- HTML: external resources blocked unless allowExternalResources; no request leaves the page.
- SVG pictures with script or external references stay inert.
- XML with a DTD and entities: no entity expansion (billion laughs) and no external fetch.
- URL sources: 404, network failure and a CORS failure each show a message; maxBytes shows the too-large message.
