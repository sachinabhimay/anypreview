---
id: SQ2
title: "Small SonarQube code smells: signature dialog tablist focus (S6852), shiftEdits default object (S7737)"
status: todo
priority: P2
size: S
area: react
created: 2026-12-10
updated: 2026-12-10
---

Found in SEC2. (1) packages/react/src/renderers/pdf/SignatureDialog.tsx: the role=tablist container handles onKeyDown but is not focusable (S6852). Check the roving tabindex with a keyboard and a screen reader, then move the handler onto the tabs or give the list tabIndex={-1}. (2) packages/core/src/edit/xlsx-structure.ts shiftEdits: the default value of the result parameter is an object literal (S7737). Make it optional and build the default inside. Rescan with scripts/sonar.sh to confirm 0 code smells.
