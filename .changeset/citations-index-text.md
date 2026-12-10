---
"@anypreview/react": patch
---

Opening a large CSV, code or log file no longer joins the whole text of the document when there are no citations. A 1,000,000-row CSV peaked at about 1.2 GB of JavaScript heap and had a 400 ms main-thread task while loading; it now peaks at about 250 MB.
