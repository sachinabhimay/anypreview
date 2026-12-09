---
id: X1B
title: "Excel overflow: comment markers and gridlines under spilled text"
status: todo
priority: P1
rank: 17
size: S
area: excel
spec: docs/specs/excel.spec.md
created: 2026-12-07
updated: 2026-12-09
---

XL-5 says overflowing text draws below neighbours' borders, selection and comment markers. Since X1 the active cell's frame is above the text, but the red/purple comment corners of empty neighbour cells (a background gradient) and the gridlines are drawn under it. Excel also hides the gridlines between the owner and the cells its text covers. Draw the markers as a positioned layer above the overflow box (z-index 2, like the selection frame) and hide the gridlines inside the overflow run.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 17
