---
id: PPT2
title: ".ppt fidelity: headers and footers, adjust values, opacity, fields, WordArt"
status: todo
priority: P2
size: M
area: pptx
depends: [PPT1]
spec: docs/specs/legacy-office.spec.md
created: 2026-12-11
updated: 2026-12-11
---

Known limits of PPT1's .ppt reader, found while building it. 1) Master date, footer and slide-number placeholders aren't drawn on slides; the slides' HeadersFootersContainer flags say which to show (seen in LibreOffice's slides.ppt and POI headers_footers.ppt). 2) Shape adjust values are converted only for roundRect, can, cube, bevel, foldedCorner, plaque, frame, hexagon, octagon, parallelogram and trapezoid; arrows, callouts, stars and the like draw with default adjustments. 3) Fill and line opacity (fillOpacity, lineOpacity) are ignored; the model has no opacity. 4) Slide-number, date and time fields (SlideNumberMCAtom, DateTimeMCAtom, GenericDateMCAtom) show as their stored character, not the value. 5) WordArt (shape types 136-175) draws as plain text, without its effect. 6) Shape type 100 (notchedCircularArrow) and other types without a DrawingML preset draw as rectangles. 7) PICT (Mac) pictures aren't shown. 8) Hyperlinks to other slides (InteractiveInfoAtom jump/action 'slide') aren't followed; only URL links are kept. 9) Animations and transitions (SlideShowSlideInfoAtom effectType) aren't read; the slideshow uses no transition.
