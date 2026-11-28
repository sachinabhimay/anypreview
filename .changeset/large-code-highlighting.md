---
"@anypreview/react": minor
---

Large code files are highlighted. Files over 64 KB are highlighted in a Web Worker, 500 lines at a time, carrying the grammar state from block to block (a 250 KB file shows its colours in 0.6 s instead of 1.4 s, with no main-thread freeze over 50 ms instead of 0.4 s); the 300 KB "highlighting off" limit is gone. Without workers they are highlighted on the main thread in short slices. New option `createHighlightWorker` supplies the worker yourself. Also fixed: long unwrapped code files laid their lines side by side in windowed blocks, and turning on line wrapping added a blank line between lines.
