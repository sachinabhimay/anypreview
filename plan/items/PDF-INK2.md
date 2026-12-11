---
id: PDF-INK2
title: "Report upstream: WebKit collects an AbortSignal.any() result held only by event listeners (pdf.js drawing listeners outlive their stroke)"
status: todo
priority: P3
size: S
area: pdf
created: 2026-12-11
updated: 2026-12-11
---

Found in PDF-INK1. In WebKit, listeners added with { signal: AbortSignal.any([a, b]) } stay after a or b aborts when nothing else refers to the combined signal (it is collected under load). editors.ts works around it by holding each combined signal from the layer's combinedSignal until it aborts. Make a minimal page that shows it, then file it with WebKit (bugs.webkit.org) and note it for pdf.js (DrawingEditor.startDrawing); remove the workaround once fixed. Needs the user's OK before posting anything.
