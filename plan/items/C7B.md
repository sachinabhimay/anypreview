---
id: C7B
title: PowerPoint quote and chars citations report slide 1 whatever slide they are on
status: done
priority: P1
size: S
area: citations
spec: docs/specs/citations.spec.md
pr: 52
created: 2026-12-09
updated: 2026-12-09
---

Found by C7 in the site playground (slides.pptx): a quote on slide 2 ('Faster opening: 0.6 s median', page hint 2) and chars 347–394 (on slide 3 by extractText units) are highlighted in the right place, but their CitationResult.page is 1, so the Citations panel says 'Slide 1'. Region and pages targets report the right slide. Fix the page the resolver gives for PowerPoint text (per-slide spans in the citation text), and add a test that checks result.page for a quote on a later slide.

## Log

- 2026-12-09: done (#52)
- 2026-12-09: Fixed in #52: text of decks drawn whole is split per slide ([data-slide]), so quote and chars results report their slide.
