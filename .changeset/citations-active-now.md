---
"@anypreview/react": patch
---

`getState().citations.active` now shows the citation that `citations.next()`, `prev()` or `goTo()` went to straight away. Before, it kept the previous id until React had rendered the move, so a caller that read the state right after `next()` could get the old citation, or `undefined` the first time.
