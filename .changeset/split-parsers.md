---
"@anypreview/core": patch
"@anypreview/react": patch
---

Smaller downloads per format. Each renderer now loads only its own parsers, and `@anypreview/core` ships one file per module, so an app's bundler puts each format's code in the chunk that uses it. Measured gzip, on top of the shared viewer: CSV 102 → 5 kB, JSON 102 → 6 kB, Word 127 → 56 kB, Excel 125 → 32 kB, PowerPoint 114 → 24 kB. The viewer itself, loaded before any document, drops from about 158 to 112 kB. The parse worker, which starts only for files of 512 KB and up, still holds every parser.
