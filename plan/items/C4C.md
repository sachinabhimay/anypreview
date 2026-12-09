---
id: C4C
title: "Citation adapters: map Claude search_result_location and OpenAI/Gemini web results when the viewer shows that source (app-supplied table)"
status: done
priority: P1
rank: 10
size: S
area: citations
depends: [C4]
spec: docs/specs/citations.spec.md
owner: citations-small
branch: claude/citations-small-816336
pr: 54
created: 2026-12-08
updated: 2026-12-09
---

`fromClaude` skips `search_result_location` and `web_search_result_location`; `fromOpenAI` skips `url_citation`; `fromGemini` skips `web` chunks (all as `unsupported-type`). When the viewer shows the cited search result or page itself, an app-supplied table (search result index or URL to the shown source) could map them to quotes.

Found while doing C4.

## Log

- 2026-12-09: claimed by citations-small
- 2026-12-09: in review (#54)
- 2026-12-09: done (#54)
