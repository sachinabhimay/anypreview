---
id: LEG0
title: "Legacy Office (DOC, PPT, XLS): spec, test files and the shared binary-record readers"
status: done
priority: P0
rank: 1
size: S-M
area: formats
spec: docs/specs/legacy-office.spec.md
owner: legacy-doc
pr: 89
created: 2026-12-11
updated: 2026-12-11
---

Spec in docs/specs/legacy-office.spec.md. Test files: add Apache POI test-data .doc/.ppt/.xls files to the corpus manifest (licence: Apache-2.0; list each with what it exercises) and generate small samples with LibreOffice (headless convert from the existing DOCX/PPTX/XLSX samples) for the demo. Shared code in packages/core/src/legacy/: a little-endian record reader over CFB streams with bounds checks, and the Windows code-page/compressed-Unicode string decoding the three formats share. CFB reader limits (sector chains, cycles, sizes) reviewed for hostile files. The viewer currently says 'coming soon' for these kinds (messages.ts comingSoon).

## Log

- 2026-12-11: done (#89)
