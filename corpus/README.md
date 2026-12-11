# Test corpus

Real documents saved by Microsoft Office, LibreOffice, Google Docs and other producers, used by the visual
regression tests and (later) the benchmarks. The files themselves are **not committed**; they are
downloaded from openly licensed upstream test suites, pinned to exact commits:

| Source | Licence | Used for |
| --- | --- | --- |
| [apache/poi](https://github.com/apache/poi) `test-data/` | Apache-2.0 | DOCX, XLSX, PPTX (incl. charts, comments, SmartArt, malformed files); DOC, PPT, XLS (97–2003, incl. old versions and encrypted files) |
| [python-openxml/python-docx](https://github.com/python-openxml/python-docx) | MIT | DOCX |
| [scanny/python-pptx](https://github.com/scanny/python-pptx) | MIT | PPTX (incl. charts) |
| [mozilla/pdf.js](https://github.com/mozilla/pdf.js) | Apache-2.0 | PDF |

```bash
npm run corpus:fetch    # download into corpus/files/, verify size and SHA-256
```

```bash
npm run corpus:verify   # re-check downloaded files against lock.json
```

- `manifest.json` lists every file with its source repository, path, commit, size, licence and tier:
  - `feature`: exercises a specific capability
  - `realworld`: a typical document from the wild
  - `robustness`: malformed or fuzzed input that must not crash the viewer
- Password-protected files carry their (public, test-only) `password`; the tests check that a wrong
  password is refused and that the file opens with the right one.
- `lock.json` records the SHA-256 of each file the first time it is downloaded. Commit it, so later
  downloads are checked against exactly the same bytes.
- To add a file, append an entry to `manifest.json` with a commit-pinned
  `raw.githubusercontent.com` URL and its exact size, then run `npm run corpus:fetch`.
