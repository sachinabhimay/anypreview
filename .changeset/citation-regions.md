---
"@anypreview/react": minor
---

Citations: region targets and cited pages.

- `{ type: 'region', page, box | polygon, units, origin? }` draws a box or polygon on a PDF, Word or PowerPoint page, a picture or a TIFF page, in fractions, points, inches or pixels. On PDF, points default to PDF coordinates (bottom-left origin), with the page's `/Rotate`, CropBox and `UserUnit` allowed for. The shape is drawn in a layer on its page that follows zoom, scrolling and rotation; `goTo` scrolls it into view, the active one is drawn more strongly, and clicking it calls `onCitationClick`. A page that does not exist or a box off the page resolves as `not-found` (`reason: 'out-of-range'`), bad numbers as `not-found` (`reason: 'invalid'`), and a box partly off the page is clipped. Results carry the drawn shape as `region`.
- `{ type: 'pages' }` citations now outline each cited page, the active one more strongly.
- Renderers with pages report them through `RendererInfo.regionPages`.
