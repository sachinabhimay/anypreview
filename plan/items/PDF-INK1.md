---
id: PDF-INK1
title: "PDF ink tool: pdf.js throws 'DrawingEditor.#currentDraw.isCancellable' on clicks after drawing (WebKit)"
status: done
priority: P1
size: S
area: pdf
created: 2026-12-10
updated: 2026-12-11
---

Found by the TC1 console guard (10 Dec 2026) in CI WebKit (PR #80); it reproduces locally on macOS WebKit in about 2 of 3 runs at 3 workers: tests/visual/pdf-annotations.spec.ts 'undo removes the annotation; undoing everything is clean and saves the original' (and, locally, 'forms and annotations share one undo history'). After an ink stroke, choosing Select and then clicking Undo, every pointerdown throws 'TypeError: null is not an object (evaluating DrawingEditor.#currentDraw.isCancellable)' from the capture-phase window pointerdown listener that pdf.js's DrawingEditor.startDrawing adds (pdfjs-dist 6.5.438, the latest). The listener should be aborted with #currentDrawingAC when the stroke ends (_endDraw → _cleanup); in failing runs it outlives the stroke, and #currentDraw is null once Select ends the drawing session. Wrapping window.addEventListener to trace it changes the timing and the failure stops, so look at it with a trace or a breakpoint. Undo and save still work; the effect is an uncaught error on every later click. Fix: find what leaves the session's AbortController un-aborted (a second startDrawing or a missed pointerup under load, or our setTool/updateMode racing the stroke). Work around it in editors.ts, e.g. end the drawing session before changing mode, and report it upstream if it is pdf.js's. Remove the PDF-INK1 entry from ALLOWED in tests/visual/fixtures/test.ts.

## Log

- 2026-12-11: done
- 2026-12-11: Cause: WebKit garbage-collects the AbortSignal.any() result a stroke's window listeners are registered with, so aborting the stroke never removes them. Holding each combined signal until it aborts fixes it (70/70 WebKit runs, was 12/35 failing); stopping orphaned controllers alone did not.
