---
"@anypreview/react": patch
---

Word editing: a paragraph reached with Tab keeps the focus when the pages are laid out again (for example when web fonts finish loading), so Enter still opens it. In long documents, pages drawn while scrolling join the tab order too.
