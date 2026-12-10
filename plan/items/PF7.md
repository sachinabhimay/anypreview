---
id: PF7
title: "Markdown and notebooks: load the Shiki highlighter only for fenced code"
status: todo
priority: P2
size: S
area: perf
spec: docs/REFACTOR-AUDIT-2026-12.md
created: 2026-12-10
updated: 2026-12-10
---

RA2 m2. The markdown (115 kB gzip) and notebook (117 kB) units carry the Shiki highlighter (66 kB gzip) even for documents with no code block. Load it the first time a fenced block or code cell needs highlighting (packages/react/src/renderers/MarkdownRenderer.tsx, NotebookRenderer.tsx, renderers/highlight.ts). Done: a markdown file without code loads no highlighter chunk (network check in a browser test); budgets updated.
