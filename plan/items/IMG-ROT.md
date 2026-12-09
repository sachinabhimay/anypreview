---
id: IMG-ROT
title: Rotating a picture logs 'Maximum update depth exceeded'
status: done
priority: P1
rank: 8
size: S
area: images
owner: img-rot
branch: claude/img-rot
pr: 73
created: 2026-12-08
updated: 2026-12-10
---

Found while testing C2. Open any picture (e.g. landscape.png) in the harness and call rotate(): React logs 'Maximum update depth exceeded' ~70 times, even with no citations. Likely the fit scale (useFitScale with the sideways size) oscillating as the rotated box changes the scroll bars. The picture ends up drawn correctly. Done: no console errors after rotating, with a Playwright check that listens for them.

## Log

- 2026-12-09: stability first (9 Dec 2026): P1, rank 8
- 2026-12-10: claimed by img-rot
- 2026-12-10: Paused (WIP on claude/img-rot-353d3e). Root cause found and fixed: useFitScale's effect depended on the natural-size object's identity; ImageRenderer passed a new {w,h} each render when sideways, so onInfo -> shell setInfo -> rerender looped (61 errors before, 0 after). Fixed in fit.ts (deps on scale + known) and ImageRenderer (useMemo). tests/visual/image-rotate.spec.ts passes in all 3 browsers. Next: TC1 (coverage-map) owns the shared console guard tests/visual/fixtures/test.ts, so drop fixtures/react-errors.ts and switch the spec to that guard, or to a plain page.on('console') check; remove any IMG-ROT allow entry in TC1's guard; finish the Chromium survey (partial: only review.docx DOM-nesting errors, likely W-PDIV; see notes img-rot-react-errors.md) and file items; open PR; review; done.
- 2026-12-10: in review (#73)
- 2026-12-10: done (#73)
