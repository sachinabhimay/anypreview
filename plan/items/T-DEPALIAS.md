---
id: T-DEPALIAS
title: Dependabot misses fumadocs-ui, an npm alias, so fumadocs updates arrive half done
status: todo
priority: P3
size: S
area: testing
created: 2026-12-13
updated: 2026-12-13
---

apps/site installs fumadocs-ui as npm:@fumadocs/base-ui@<version>, and Dependabot does not update aliases. Its group PR of 13 Dec 2026 (#101) moved fumadocs-core alone, which installed two copies and failed the docs site's type check; it was completed by hand. Either import @fumadocs/base-ui under its own name, or have a check compare the two versions and say what to do.
