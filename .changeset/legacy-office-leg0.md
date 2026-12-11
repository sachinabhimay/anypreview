---
"@anypreview/core": patch
"@anypreview/react": patch
---

Word, Excel and PowerPoint 97–2003 files: `detect()` now reports `unsupportedVersion` for Word 6/95, Excel 5/95 and PowerPoint 95 files and `encrypted` for password-protected .doc/.xls/.ppt files, and the viewer names the old version or says the file is protected instead of "coming soon". The compound-file reader is hardened against hostile files: sector chains stop at the end of the file and at the stream's size, claimed sizes never allocate more than the chain holds, the mini-stream cutoff is fixed at 4096, and the directory tree is walked without recursion.
