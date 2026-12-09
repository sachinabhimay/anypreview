---
"@anypreview/react": minor
"@anypreview/core": minor
---

Smaller citation improvements.

- Highlights meet WCAG 2.2 AA contrast in light, dark and forced colors, with dark-theme colours for text highlights and region boxes (C1C).
- Regions in inches or points on pictures use the picture's own DPI (PNG pHYs, JPEG JFIF or EXIF). Small PDF pages and Word pages that grow past their set height place region boxes correctly (C2B).
- `toW3C` writes polygons as an `SvgSelector`, and takes a `pageHeight` option for regions measured from the bottom left (C4D).
- The Claude, OpenAI and Gemini adapters take a `sources` table that maps web and search-result citations to the documents you showed (C4C).
- Search and `extractText` read the HTML body of emails, and citations quoting it are found and highlighted inside the body (C0B).
- Chart titles, axis titles and data labels in Word and PowerPoint are searchable and part of `extractText` (C0C).
- `createMatchWorker` lets the app start the citation matching worker itself, for strict Content Security Policies and custom bundlers (C1E).
- Shapes in a turned or flipped group are outlined turned with their group, and `goTo` a hidden slide while presenting shows it (C3B).
