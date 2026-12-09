---
"@anypreview/react": patch
---

Word and RTF: the content of a vertically merged table cell that is taller than its rows on a page now carries on to the next page instead of being cut off at the page edge. It is cut between lines (never through a floating picture) and continues in the merge's piece on the next page, below any repeated header rows. Rows are laid out as Word does: a merged cell that needs more room makes the last row it spans taller, pushing the rows after it down.
