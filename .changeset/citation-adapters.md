---
"@anypreview/react": minor
---

Citation adapters in a new entry point, `@anypreview/react/citations`: `fromClaude`, `fromOpenAI`, `fromGemini`, `fromAzureLayout` and `fromTextract` turn each provider's citation output into `citations` for the viewer, and `toW3C` / `fromW3C` convert targets to and from W3C Web Annotation selectors. Quotes are built from the retrieved text, never from OpenAI's `index` or Gemini's byte offsets, and anything that can't be shown is returned in `skipped` with a reason.
