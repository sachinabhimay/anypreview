---
id: SEC3
title: Make the remaining XML and HTML tag scans linear on crafted files
status: done
priority: P1
size: S-M
area: security
created: 2026-12-10
updated: 2026-12-11
---

Found in SEC2. SEC2 made the worksheet tag scans stop at the next tag ([^<>]*), and rewrote splitSheetData and the cell r= edit as indexOf scanners. These patterns can still go quadratic on a crafted file, because a missing close tag makes every start rescan to the end of the part:
- lazy [\s\S]*?</tag> element scans in packages/core/src/edit/xlsx-structure.ts (the generic element matcher near line 54, <cols> near 298 and 314, TABLE_COLUMN near 733);
- docx.ts sectPr removal (line ~173);
- xlsx.ts shared-formula scan (line ~150), whose two [^<>]* around t="…" are polynomial within one tag;
- the <head>/<html> injection in react HtmlRenderer.tsx and EmailRenderer.tsx (HTML allows '<' in attribute values, so use an indexOf scanner there rather than [^<>]).
For each: an indexOf-based scan, or a pre-check that the close tag exists, plus a timing-bounded test like packages/core/test/xml-scan-hostile.test.ts. detect/text.ts LEADING_XML_NOISE only reads the first 8 KB, so it can stay.

## Log

- 2026-12-11: done
