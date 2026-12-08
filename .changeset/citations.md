---
"@anypreview/core": minor
"@anypreview/react": minor
---

Citations: show where an answer came from.

- `@anypreview/react`: a `citations` prop (and `viewer.citations` / the handle's `citations`) takes quotes, character offsets into `extractText`'s text, or page ranges. Each resolves to `found`, `approximate`, `ambiguous`, `not-found` or `unsupported` (`onCitationsResolved`), is highlighted with the CSS Custom Highlight API (overlay boxes where it is missing), and `goTo`, `next` and `prev` bring it into view, also in long PDF and Word documents whose pages are drawn as they scroll in. Quotes match after normalising whitespace, case, quotes, dashes and hyphenation, with prefix/suffix and page hints, and approximately (up to 10% different), in slices that keep the page responsive. `onCitationClick` reports clicks on a highlight. The matcher is a separate chunk that only viewers with citations load.
- `@anypreview/core`: `docxTextMap(doc)` gives `docxText` with where each body block, table row and note lies in it, so Word text offsets can be mapped to laid-out pages.
