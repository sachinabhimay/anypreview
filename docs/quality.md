# Code quality: SonarQube and CodeQL

AnyPreview is checked by two static analysers:

- **CodeQL** runs on GitHub for every pull request and on `main` (code scanning). Its alerts are in the repository's Security tab.
- **SonarQube** runs locally, on demand, with `scripts/sonar.sh`. It is a SonarQube Community server in Docker and the scanner run natively. Its settings are in `sonar-project.properties`.

## Running the SonarQube scan

```bash
scripts/sonar.sh scan    # starts the server if needed, then analyses the working tree
scripts/sonar.sh stop    # stops the server; its data is kept
```

- **Server:** container `sonarqube-anypreview` at http://localhost:9000. Its data is in the Docker volumes `sonarqube-anypreview-*`, which `scripts/docker-test.sh clean` leaves alone.
- **First time:** run `scripts/sonar.sh start`, log in as admin/admin and set a password. Then create a *Global analysis* token and save it to `.sonar/token` (gitignored). In a git worktree, copy the token from the main checkout's `.sonar/token`.
- **Results:** http://localhost:9000/dashboard?id=anypreview, or the web API, for example:

```bash
T=$(cat .sonar/token)
curl -s -u "$T:" "http://localhost:9000/api/measures/component?component=anypreview&metricKeys=bugs,vulnerabilities,code_smells,security_hotspots"
curl -s -u "$T:" "http://localhost:9000/api/issues/search?componentKeys=anypreview&resolved=false&ps=100"
```

A *Global analysis* token can read measures and issues but not the hotspot list: `api/hotspots/search` answers "Insufficient privileges". The `security_hotspots` measure gives the count. Log in to the dashboard to review individual hotspots.

The quality profiles are SonarQube's defaults ("Sonar way core"). The only rules switched off are two CSS rules, and only for `apps/site/app/shadcn.css` (Tailwind v4 syntax; see `sonar-project.properties`).

## Rules we hold ourselves to

- No Bugs and no Vulnerabilities open in SonarQube, and no open CodeQL alerts.
- No regex that can backtrack polynomially on file content or other input we don't control. Use a hand-written scanner (`indexOf` and a loop) when a regex would need overlapping alternatives, nested quantifiers, or a lazy scan to a close tag. Add a test that parses a hostile input within a time bound.
- A finding that is safe is marked in the code with `// NOSONAR <rule>` and a comment saying why, and is listed below.

## SEC1 and SEC2: the 2026-12-10 scan

The code was ~50,000 lines (`ncloc`) across `packages/core`, `packages/react`, `apps/demo`, `apps/site` and `scripts`.

### Counts

| | Before (main, 6217331) | After (SEC2) |
| --- | ---: | ---: |
| Bugs | 7 (3 critical, 4 major) | 0 |
| Vulnerabilities | 3 (3 minor) | 0 |
| Security hotspots | 0 | 0 |
| Code smells | 9 (8 major, 1 minor) | 7 (6 major, 1 minor) |
| **All issues** | **19** (3 critical, 12 major, 4 minor) | **7** (6 major, 1 minor) |
| CodeQL alerts | 3 (1 error, 2 warnings) | 0 (SEC1, [#77](https://github.com/sachinabhimay/anypreview/pull/77)) |

Earlier scans, at ~27,000 lines, had already fixed 197 issues: 81 bugs, 6 vulnerabilities and 110 code smells.

### CodeQL (SEC1)

| Alert | Where | Fix |
| --- | --- | --- |
| `js/redos` (error) | `core/src/email/parse.ts` | Header parameters were split with a regex whose alternatives overlap, so a crafted `Content-Type` hung the parser. A linear scanner does it now; tests time hostile headers. |
| `js/unvalidated-dynamic-method-call` | `react/src/parse.worker.ts` | The parser is looked up in a `Map` built from `PARSERS`' own entries, never by indexing an object with the message's `kind`. |
| `js/incomplete-sanitization` | `demo/scripts/pptx-sample.mjs` | A first-occurrence `.replace('>', …)` became a literal; the sample is unchanged. |

### Bugs (SEC2)

| Rule | Where | Fix |
| --- | --- | --- |
| S2871: `sort()` without a compare function (3, critical) | `scripts/bundle-size/check.mjs`, `scripts/plan/lib.mjs` ×2 | An explicit UTF-16 code-unit comparator: the same order as before, stated, and independent of locale (unlike `localeCompare`). |
| S5850: regex anchors and alternation | `scripts/plan/lib.mjs` (front matter quoting) | Grouped as intended: `(?:^[\s"[])\|:\s\|(?:\s$)`. |
| S6959: `reduce()` without an initial value (3) | `react/src/citations/adapters/openai.ts`, `cells.ts`, `matcher.ts` | Each array was already checked to be non-empty; its first element is now passed as the initial value. |

### Vulnerabilities: reviewed and safe

| Rule | Where | Why it is safe |
| --- | --- | --- |
| S5332: http URL (2) | `react/src/citations/adapters/csv-fragment.ts`, `w3c.ts` | `http://tools.ietf.org/rfc/rfc7111`, `…/rfc3778` and `http://www.w3.org/TR/media-frags/` are identifiers (W3C Web Annotation `conformsTo` values). They are compared as strings and never fetched, so changing them to https would break interoperability. Marked `NOSONAR`. |
| S4036: `PATH` used to find a program | `scripts/plan/cli.mjs` (`git`) | A developer tool, run from the developer's own shell, never shipped. The `git` on their `PATH` is the one they already trust. Marked `NOSONAR`. |

### Security hotspots

None, before or after.

### Code smells fixed along the way

- **S8786: super-linear regexes in core (2).** `edit/sheet-xml.ts` `splitSheetData` and the cell `r=` rewrite in `edit/xlsx-structure.ts` both read worksheet XML from the file being opened:
  - Both are now `indexOf` scanners (`setCellRef`).
  - `setCellRef` also fixes a bug: a cell written as `<c>` with no attributes got its `r="…"` appended after its closing tag.
  - The same lazy `[^>]*?…>` tag pattern, which Sonar reported once, was in the read path too (`xlsx/sheetData.ts`: `<sheetData>`, `<row>`, `<c>`). There, every unclosed tag rescanned to the end of the part: 325 ms for 100 KB, growing with the square of the size.
  - Every OOXML tag scan in `core` now uses `[^<>]*` (XML forbids a raw `<` in attribute values, so this is exact) and stops at the next tag.
  - Tests: `packages/core/test/xml-scan-hostile.test.ts`.

### Deferred

| Item | Priority | What |
| --- | --- | --- |
| [SEC3](../plan/items/SEC3.md) | P1 | Tag scans that can still go quadratic on a crafted file: lazy `[\s\S]*?</tag>` element scans in the xlsx editor and in `docx.ts`, the shared-formula scan in `edit/xlsx.ts`, and the `<head>` injection in the HTML and email renderers. |
| [SQ1](../plan/items/SQ1.md) | P2 | S8786 ×5 in `scripts/plan/lib.mjs`. They only read our own plan files, so this is hygiene. |
| [SQ2](../plan/items/SQ2.md) | P2 | S6852: the signature dialog's `tablist` is not focusable (check with a keyboard and a screen reader first). S7737: an object-literal default parameter in `shiftEdits`. |

These 7 smells are all that SonarQube reports after SEC2.
