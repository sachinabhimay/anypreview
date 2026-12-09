---
"@anypreview/react": minor
---

Citations: offsets checked against their quote, matching in a worker, and better order and announcements.

- A `chars` target can carry the text expected there: `{ type: 'chars', start, end, quote }`. The offsets are used when the text there matches the quote (after normalising), and the quote is matched otherwise, nearest the offsets; the result's `via` says which (`'chars'` or `'quote'`). `fromClaude` now maps `char_location` to this by default (`charLocation: 'both'`); `'quote'` and `'chars'` give the quote or the bare offsets as before. `fromW3C` reads a `TextPositionSelector` and a `TextQuoteSelector` together as offsets with their quote.
- Texts over 1 MB are matched in a Web Worker (with `workers: false`, or where a worker cannot start, on the main thread in slices). The approximate-match step for long quotes is much cheaper and yields as it goes, so resolving never holds the page for long.
- Region and page citations are ordered among the text of their page by how far down the page they start (results carry `top`), in the Citations panel, `next()` / `prev()` and Tab order.
- Going to the same citation twice in a row is announced to screen readers again.
