---
id: SIZE2
title: "Base bundle budget: stop base's size depending on lazy chunk hashes"
status: done
priority: P1
size: S-M
area: perf
created: 2026-12-10
updated: 2026-12-11
---

Found in SEC1 (#77). The base entry chunk embeds the content-hashed file names of 79 lazy chunks, so changing any parser or renderer changes those hashes and moves base's gzip size by ±10–20 B. main had 1 B of headroom (130,899 of 130,900), so #77 failed the bundle check with nothing of its own in base. #77 raised base to 131,200 gzip and 114,200 brotli as a stopgap. Real fix, one of: a separate chunk manifest that base loads; shorter or stable chunk names (e.g. hash length or names without hashes for the size build); or a measurement in scripts/bundle-size/check.mjs that replaces hash bytes with a fixed placeholder before compressing. Then put base's headroom back to the usual margin. Related: the refactor and efficiency audit RA2 (docs/REFACTOR-AUDIT.md).

## Log

- 2026-12-11: done
- 2026-12-11: check.mjs swaps content hashes in file names (the consumer build's and @anypreview/react's chunk hashes) for same-length stand-ins derived from the file's name before compressing. A change to a lazy renderer left base's measured size unchanged to the byte (130,916 gzip). Base budget back to size + 5%: 137,500 gzip, 119,500 brotli; PF5 regenerates it.
