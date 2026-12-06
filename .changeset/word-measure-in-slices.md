---
"@anypreview/react": patch
---

Word documents are measured a slice at a time, yielding to the browser between slices, so opening a long one no longer freezes the page: at 721 pages the longest main-thread task is 85 ms instead of 479 ms, and the first page shows a little sooner (1.0 s instead of 1.17 s). Only the current slice is kept in the hidden measured copy.

Pictures keep the size stored in the file, also once loaded: a picture stretched in Word is drawn stretched, and its height no longer depends on whether it had loaded when the page was measured.
