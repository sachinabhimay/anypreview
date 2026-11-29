---
"@anypreview/react": patch
---

`@anypreview/react` no longer contains its own copy of `@anypreview/core`: it imports the `@anypreview/core` package it depends on, so apps using both ship core once. The package's JavaScript is 344 KB without core (its `dist` shrinks from 8.6 MB to 7.3 MB). The parse worker still includes what it needs.
