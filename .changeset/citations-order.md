---
"@anypreview/react": patch
---

Citations on pages that aren't drawn yet (long PDFs, long Word documents) are now ordered by where their text really is on the page: pdf.js text positions for PDF, and the laid-out lines for Word. A region low on a page no longer sorts above text that is above it. When the page is drawn, the text is measured once more, without announcing anything. Pages turned by the viewer now turn their text layer too, so search and citation highlights line up with the page.
