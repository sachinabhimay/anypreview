---
id: T-XLSLOAD
title: The .xls first-screen test still goes over its second when the whole suite loads the machine
status: todo
priority: P2
size: S
area: testing
created: 2026-12-13
updated: 2026-12-13
---

legacy-xls.spec.ts (65,536-row sheet) keeps its 1,000 ms limit on the best of five runs. In a full Firefox run on 13 Dec 2026 the best was 1,128 ms, with a load average near 14; alone it takes 549-578 ms in Firefox, the same as main. Retrying does not help while the load lasts. Run the timing assertion away from the parallel tests (a Playwright project of its own, after the others, with one worker), or keep only the comparison with the .xlsx there. Follows T-XLSMS.
