---
id: LEG-ENC
title: "Legacy Office encryption: open password-protected DOC, PPT and XLS (RC4, RC4 CryptoAPI, XOR)"
status: todo
priority: P2
size: M
area: security
depends: [WD97, PPT1, XLS1]
spec: docs/specs/legacy-office.spec.md
created: 2026-12-11
updated: 2026-12-11
---

Found while specifying LEG0: the 97–2003 formats encrypt in place with RC4 (Word, Excel), RC4 CryptoAPI or XOR obfuscation (Excel), unlike the Agile/Standard OOXML encryption decryptOffice handles. Detect it and ask for the password with the existing form; until then, say the file is protected.
