---
id: WD97-PICT
title: .doc pictures in PICT and TIFF, and OLE objects' pictures
status: todo
priority: P3
size: S
area: word
depends: [WD97]
spec: docs/specs/legacy-office.spec.md
created: 2026-12-11
updated: 2026-12-11
---

readBlip skips PICT and TIFF blips (not displayable). Decode TIFF via the existing TIFF decoder; PICT stays a placeholder. Check OLE objects show their cached picture.
