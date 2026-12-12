---
'@anypreview/react': patch
---

Fix: an email with attachments no longer re-renders the viewer in a loop when the app passes `pdf` (or `workers`) as a new object on every render, as `useDocViewer({ source, pdf: { assetsUrl } })` in a component does. The loop kept the page busy and blocked app navigation, such as Next.js links. Renderer reports that change nothing no longer re-render the viewer, and the citation loaders' failures are reported as warnings.
