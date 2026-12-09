---
"@anypreview/react": minor
---

Citations in the remaining formats: code, XML, JSON, notebooks, email and HTML pages.

- Results in formats without pages carry `location` (lines, an XML element path, a JSON path, a notebook cell or output, the email subject or body), and the Citations panel shows it.
- JSON opens collapsed rows to reach a citation; large code files draw the cited lines first.
- Email: a new `attachment` target cites text inside an attachment, resolved without opening it; going to it opens the attachment in the email's preview. Clicking a highlight inside an HTML email body goes to its citation (not yet in WebKit).
- HTML pages: without `html.allowScripts` the page is now searchable and citable (read in its same-origin, script-less frame). With `html.allowScripts` the page runs in an opaque-origin frame; search stays off and text citations resolve as `unsupported` (`no-text`).
- `extractText` for HTML now keeps `noscript` content, matching what the viewer shows.
- Quotes as models write them: leading, trailing or middle ellipses (`...`, `[…]`) and surrounding quote marks are matched part by part.
