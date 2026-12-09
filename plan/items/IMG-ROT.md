---
id: IMG-ROT
title: Rotating a picture logs 'Maximum update depth exceeded'
status: in-progress
priority: P1
rank: 8
size: S
area: images
owner: img-rot
branch: claude/img-rot
created: 2026-12-08
updated: 2026-12-10
---

Found while testing C2. Open any picture (e.g. landscape.png) in the harness and call rotate(): React logs 'Maximum update depth exceeded' ~70 times, even with no citations. Likely the fit scale (useFitScale with the sideways size) oscillating as the rotated box changes the scroll bars. The picture ends up drawn correctly. Done: no console errors after rotating, with a Playwright check that listens for them.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 8
- 2026-12-10: claimed by img-rot
