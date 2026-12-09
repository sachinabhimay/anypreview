---
id: C6C
title: "Citations: region, cells and slide targets inside email attachments"
status: todo
priority: P3
size: M
area: citations
depends: [C6]
spec: docs/specs/citations.spec.md
created: 2026-12-09
updated: 2026-12-09
---

Attachment targets (C6) resolve quote and chars targets from the attachment's extracted text. Region, cells and slide targets inside an attachment resolve as unsupported, since they need the attachment drawn. Resolve them when the nested viewer opens it (or from parsed structure for cells and slides), and give lines for text attachments in the location.
