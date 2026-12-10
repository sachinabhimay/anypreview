---
id: SEC2
title: Run the SonarQube scan and fix bugs, vulnerabilities and security hotspots
status: done
priority: P1
rank: 0
size: M
area: security
owner: security-quality
branch: claude/security-quality
pr: 78
created: 2026-12-10
updated: 2026-12-10
---

scripts/sonar.sh scan (local SonarQube in Docker; token in .sonar/token). Last run was at ~27k lines; the code is now ~47k. Fix all Bugs, Vulnerabilities and reviewed Security Hotspots. File Code Smells as grouped plan items (by rule) rather than fixing all at once. Record the before/after counts in a new docs/quality.md.

## Log

- 2026-12-10: claimed by security-quality
- 2026-12-10: Waiting for Docker: Docker Desktop is not running, so scripts/sonar.sh cannot start the server; the user is asked to start it. SEC2 follows in its own PR.
- 2026-12-10: Scan run with Docker up: bugs 7→0, vulnerabilities 3→0, hotspots 0, smells 9→7 (SQ1, SQ2); remaining tag scans in SEC3. See docs/quality.md.
- 2026-12-10: in review (#78)
- 2026-12-10: done (#78)
