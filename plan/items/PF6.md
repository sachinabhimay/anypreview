---
id: PF6
title: Load Office decryption only for protected files
status: todo
priority: P2
size: S
area: perf
depends: [PF5]
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-10
---

RA2 m3. office/decrypt, crypto/hash and cfb/reader (11.5 kB minified) are in base; only protected files need them. Keep isEncryptedOffice (cheap) in base and import decryptOffice with the password form (packages/react/src/controller.tsx, DocViewer.tsx, PasswordForm.tsx). Measure base before and after with npm run size.
