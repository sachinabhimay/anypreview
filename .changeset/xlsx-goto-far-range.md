---
"@anypreview/react": patch
---

Excel: going to cells far down and across a large sheet (a citation's `goTo`, the name box, a link) now draws them in one update, not one re-render per step as the scroll position was observed, so the range shows quickly even on slow machines. When a sheet has no frozen rows, its first rows are no longer kept drawn after scrolling away from them.
