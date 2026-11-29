---
"@anypreview/core": minor
"@anypreview/react": patch
---

Security hardening for untrusted files.

- Hyperlinks read from Word, Excel, PowerPoint and OpenDocument files keep only `http`, `https`, `mailto` and `tel` links, links within the document and relative links; `javascript:`, `data:`, `vbscript:`, `file:` and other schemes are dropped, also when disguised with tabs, newlines or leading control characters. With React 18, which does not block `javascript:` URLs, a crafted file could otherwise run script in the host page when a link was clicked. New `safeHref` in core applies the same rule.
- ZIP limits against "zip bombs": an entry over 16 MB that would expand more than 200:1 is refused (real files reach about 75:1), an Office package may unpack to at most 64 MB or 200 × its size, whichever is larger, and detection no longer unpacks an oversized `[Content_Types].xml` or `mimetype`. These raise the new `ZipBombError`.
