---
'@anypreview/core': patch
'@anypreview/react': patch
---

Security: email parsing no longer slows down on crafted Content-Type headers (a linear scanner replaces a regex that could backtrack), and the parse worker only runs parsers from an explicit list.
