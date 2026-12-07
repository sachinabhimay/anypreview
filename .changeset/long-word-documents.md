---
"@anypreview/react": minor
---

Long Word documents draw only the pages near the view.

- Documents of more than 30 pages keep every page's frame (its size and label) but draw only the pages within two screens of the view. The outline, search, links and the page number box reach every page, and thumbnails and printing draw pages from the layout. A 181-page document has 705 elements in the page instead of 19,660 and a 44 MB heap instead of 78 MB; at 721 pages, 1,785 elements instead of 78,520.
- In those documents, search leaves out headers, footers and comment cards, which repeat on every page.
