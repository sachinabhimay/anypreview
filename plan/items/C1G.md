---
id: C1G
title: "App-supplied match worker from a blob: WebKit refuses its module import under worker-src blob:"
status: todo
priority: P2
size: S
area: citations
created: 2026-12-10
updated: 2026-12-10
---

Found by the TC1 console guard (10 Dec 2026): in WebKit, tests/visual/citations-quality.spec.ts 'createMatchWorker starts the app's worker…' (C1E) logs the page error 'Importing a module script failed.' The harness's blobMatchWorker is a blob: module worker that does import '<http URL of matcher.worker.ts>'. WebKit checks that import against worker-src (Chromium uses script-src), so under 'worker-src blob:' it is refused: 'Refused to load … because it does not appear in the worker-src directive'. Matching then falls back to the main thread, and the test still passes its own checks, which don't confirm that the worker matched. Fix: (1) the test should check that matching ran in the app's worker (for example a message counted from inside it); (2) the harness, and the CSP section of apps/site/content/docs/installation.mdx, should start the worker from a blob holding the whole built worker file (fetch the bundled matcher.worker.js and make a blob of it), which works in all three engines; (3) remove the C1G entry from ALLOWED.
