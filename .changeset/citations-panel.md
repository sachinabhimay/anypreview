---
"@anypreview/react": minor
---

Citations panel, keyboard and screen-reader support, and `useCitations`.

- `showCitations` adds a Citations tab to the side panel: every citation with its label, quote (or what it points at), page and status in words, shown ones in document order. Clicking an entry goes to it, and the active citation stays in sync with the document, the keys and the app. The panel is a chunk of its own, loaded only when used; `<DocViewerCitations viewer>` is the list on its own for custom layouts.
- `]` and `[` go to the next and previous citation (commands `nextCitation` and `previousCitation`, rebindable through `shortcuts`). Tab reaches each highlighted citation in document order, through an invisible focusable mark over it named "Citation 2 of 5: [2]"; Enter calls `onCitationClick`. A polite live region announces each citation that becomes active, with its quote or why it is not shown.
- `useCitations(viewer)` gives the panel's state and actions for a list of your own: entries in document order with `text`, `statusText`, `alsoOn`, `place` and `name`, the active entry, the count, and `goTo` / `next` / `prev` / `set`.
- New messages for translation: `citationsTab`, `noCitations`, `citationPosition`, `citationStatus`, `citationAlsoOn`, `citationTarget`, `nextCitation`, `previousCitation`. `SidebarTab` and `defaultSidebar` accept `'citations'`.
