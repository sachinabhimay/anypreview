---
id: SQ1
title: "Plan tool: simplify the regexes SonarQube flags as super-linear (S8786)"
status: todo
priority: P2
size: S
area: tooling
created: 2026-12-10
updated: 2026-12-10
---

Found in SEC2. SonarQube S8786 flags 5 regexes in scripts/plan/lib.mjs: /\n*$/ trims (lines ~49, 162, 163), /\s*\n\s*/g (lines ~130 and 235) and the ## Log block regex (~162). They only ever read our own plan files, which are trusted and small, so this is hygiene, not security. Replace the trims with a loop or trimEnd-style helper and the whitespace collapse with split/trim. Keep npm run test:plan green.
