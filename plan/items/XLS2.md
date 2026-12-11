---
id: XLS2
title: .xls charts and pictures
status: todo
priority: P2
size: L
area: excel
depends: [XLS1]
spec: docs/specs/legacy-office.spec.md
created: 2026-12-11
updated: 2026-12-11
---

XLS1 shows .xls sheets without their drawings: the sheet says 'Not shown yet: charts' or 'pictures'. 1) Embedded charts (BIFF8 chart substreams: BOF dt=0x20 inside a worksheet, with SERIES, AI, CHART records) and chart sheets (BOUNDSHEET dt=2, shown as empty tabs) should be read into ChartModel so the existing chart renderer draws them. 2) Pictures: OBJ ot=8 with the MSODRAWING shape's BLIP from the MSODRAWINGGROUP blip store (PNG, JPEG, EMF/WMF via metafileToSvg, DIB), anchored by the OfficeArt client anchor (cells + offsets) into SheetDrawing. Text boxes and shapes (ot=6, 0x1E…) could reuse the PPT1 OfficeArt shape reader. Test files: poi/SimpleWithImages.xls, the demo budget.xls (embedded chart on Summary, chart sheet 'Cost mix').
