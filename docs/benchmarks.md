# Benchmarks

How fast AnyPreview opens and scrolls files of each format at three sizes, and how much memory it uses. The suite lives in [`benchmarks/`](../benchmarks). It is run by hand and is never part of the test run or CI gating.

## Running it

```bash
npx playwright install chromium   # once
npm run bench                     # builds the demo, makes the files, runs everything (~15 min)
npm run bench -- --only pdf,docx-large --runs 3
npm run bench -- --no-build       # reuse the last demo build
```

Results go to `benchmarks/results/<date>-<commit>.json` and `benchmarks/results/latest.json` (not committed), and the table is printed.

To compare a branch with main:

```bash
git worktree add ../anypreview-main main && (cd ../anypreview-main && npm ci)
npm run bench -- --repo ../anypreview-main --out base.json   # main, built and served by this runner
npm run bench -- --out head.json                               # this branch
npm run bench:compare -- base.json head.json                   # markdown table of the changes
```

`--repo` benchmarks another checkout with this checkout's files and runner, so both sides measure exactly the same thing. `bench:compare` marks a change only when it is over 10% (`--threshold`) and over the metric's noise floor (20 ms for first content, 50 ms for idle, 2 MB for heap, 4 ms for the p95 frame, 1 long frame, 10 ms for the worst frame); `--fail` exits with code 1 if anything got worse. The committed [`benchmarks/baseline.json`](../benchmarks/baseline.json) holds the results below, so `npm run bench:compare -- benchmarks/baseline.json benchmarks/results/latest.json` works without a second run (on the same kind of machine).

The **Benchmarks** workflow (Actions → Benchmarks → Run workflow) does the same on a GitHub runner: it benchmarks the chosen branch and a base ref (main by default) on one runner and writes the comparison to the run summary. Hosted runners are noisy; treat differences under about 15% as noise there.

To refresh the table on this page: `npm run bench -- --out benchmarks/baseline.json`, then `npm run bench:report -- benchmarks/baseline.json --update docs/benchmarks.md`. The [Benchmarks page](https://anypreview.pages.dev/docs/benchmarks) on the docs site reads `benchmarks/baseline.json` at build time, so it updates with the next site deploy.

## What is measured

Each file is opened in the demo's test harness (`harness.html?file=…`, toolbar on) from the **production build**, served by a small local server that supports byte ranges. Every run uses a fresh browser context, so nothing is cached between runs. Each file gets one warm-up run (discarded) and then five measured runs; the tables show medians, and the JSON also keeps the 95th percentile and every run.

| Metric | Meaning |
| --- | --- |
| First content | Time from navigation start until the first real content is on screen: a PDF page canvas with pixels, a Word page or slide with text, a spreadsheet, CSV or text cell with text, a decoded image. Checked after every animation frame. Includes downloading and starting the app, which is about 0.35 s for any file on the machine below. |
| Idle | Time until the page has had no frame longer than 50 ms for one second (Long Animation Frames API plus frame gaps). Background work that keeps the main thread busy after first content shows up here. Capped at 30 s. |
| Peak heap | Highest `performance.memory.usedJSHeapSize` (Chromium, with `--enable-precise-memory-info`), sampled every 25 ms and every frame from load to the end of the scroll test. **Main thread only**: memory in workers (where large Office and CSV files are parsed) and decoded image or canvas pixels are not included. |
| Scroll p95 frame | The main scroll area is scrolled at a steady 3,000 px/s for 3 s (bouncing at the ends), driven by `requestAnimationFrame`. This is the 95th percentile of the frame intervals; 17 ms is a perfect 60 Hz. |
| Long frames | Frames during the scroll that took more than 50 ms. |
| Worst frame | The longest frame interval during the scroll. |

The JSON also has the time `onLoad` fired, frames dropped against 60 Hz, and the total blocking time of long animation frames during the scroll.

Images that fit the window do not scroll, so their scroll columns are empty.

## Citations

`npm run bench:citations` checks the citation budget of [the spec](specs/citations.spec.md) (§4): 100 quote citations resolve within 2 s, with no main-thread task over 50 ms (`PerformanceObserver` `longtask`), in a 500-page PDF (1.6 M characters, so it is matched in the worker) and in the demo's 181-page `long.docx` (0.4 M characters, matched on the main thread in slices). It takes the quotes from `extractText` (90 exact, 10 with two typos, half with a page hint), times `citations.set()` to `onCitationsResolved`, and exits with code 1 when a case is over budget. `--runs 5`, `--only pdf`, `--no-build` work as above. Like the other benchmarks it is run by hand, not in CI.

On an Apple M-series laptop (Chromium, December 2026): PDF 0.5–0.8 s, Word about 0.2 s, no long tasks.

## The files

All files are generated by [`benchmarks/make-files.mjs`](../benchmarks/make-files.mjs) in plain Node (deterministic, so every machine tests byte-identical files) into `benchmarks/files/`, which is not committed. `npm run bench` makes any that are missing; `npm run bench:files -- --force` rebuilds them.

| Format | Small | Medium | Large | Content |
| --- | --- | --- | --- | --- |
| PDF | 5 pages | 100 pages | 1,000 pages | Letter pages of text with a header bar and a few filled shapes, balanced page tree |
| Word | 3 sections | 50 | 400 | Each section: heading, six paragraphs with bold runs, an indented list; a table every fifth section. 3, 43 and 343 pages as laid out on main |
| PowerPoint | 5 slides | 50 | 300 | Title-and-content slides (the demo's long-deck generator) |
| Excel | 1,000 rows | 20,000 | 200,000 | 8 columns, inline strings, numbers, a formula column, frozen header, a merge every 5,000 rows |
| CSV | 1,000 rows | 100,000 | 1,000,000 | 6 columns |
| Text / log | 1,000 lines | 100,000 | 1,000,000 | Timestamped log lines |
| Image (PNG) | 800 × 600 | 4000 × 3000 | 8000 × 6000 | RGB gradient with shapes and noise |

## Results

These results are from main at `ec06110`, before the long-Word-documents rework (#17: pages drawn only near the view, measuring in slices) landed, so the Word rows are its "before" numbers. A single run after it, on the same machine, gave the 343-page file 55 MB peak heap instead of 172 MB and first content in 1.2 s instead of 0.6 s; refresh the baseline for a full comparison.

<!-- bench:results:start -->
- **Machine**: Apple M5 (10 cores), 16 GB RAM, macOS 26.6.2
- **Browser**: Chromium 159.0.8154.6 (headless, 1280×900, device scale 1)
- **Build**: demo production build, commit `ec06110` on `claude/benchmarks-a90079`
- **Runs**: 5 per file after 1 warm-up run; medians shown. Load average at start: 18.5, 8.3, 5.7
- **Date**: 2026-12-07, Node v24.16.0

| Format | Size | File | First content | Idle | Peak heap | Scroll p95 frame | Long frames | Worst frame |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PDF | small | 5 pages (24 KB) | 404 ms | 404 ms | 7.6 MB | 17 ms | 0 | 17 ms |
| PDF | medium | 100 pages (474 KB) | 389 ms | 389 ms | 12 MB | 17 ms | 0 | 17 ms |
| PDF | large | 1,000 pages (4.6 MB) | 419 ms | 419 ms | 21 MB | 17 ms | 0 | 17 ms |
| Word | small | 3 pages (2 KB) | 371 ms | 371 ms | 6.6 MB | 17 ms | 0 | 17 ms |
| Word | medium | 43 pages (7 KB) | 434 ms | 435 ms | 26 MB | 17 ms | 0 | 17 ms |
| Word | large | 343 pages (34 KB) | 623 ms | 915 ms | 172 MB | 17 ms | 1 | 133 ms |
| PowerPoint | small | 5 slides (10 KB) | 371 ms | 371 ms | 6.7 MB | 17 ms | 0 | 17 ms |
| PowerPoint | medium | 50 slides (51 KB) | 354 ms | 354 ms | 7.8 MB | 17 ms | 0 | 17 ms |
| PowerPoint | large | 300 slides (278 KB) | 379 ms | 379 ms | 16 MB | 17 ms | 0 | 17 ms |
| Excel | small | 1,000 rows (49 KB) | 594 ms | 611 ms | 19 MB | 17 ms | 0 | 17 ms |
| Excel | medium | 20,000 rows (962 KB) | 688 ms | 688 ms | 28 MB | 17 ms | 0 | 33 ms |
| Excel | large | 200,000 rows (9.7 MB) | 4415 ms | 4421 ms | 100 MB | 17 ms | 1 | 67 ms |
| CSV | small | 1,000 rows (45 KB) | 457 ms | 466 ms | 8.5 MB | 17 ms | 0 | 17 ms |
| CSV | medium | 100,000 rows (4.8 MB) | 627 ms | 631 ms | 33 MB | 17 ms | 0 | 17 ms |
| CSV | large | 1,000,000 rows (49.6 MB) | 2044 ms | 2055 ms | 253 MB | 17 ms | 0 | 17 ms |
| Text / log | small | 1,000 lines (67 KB) | 414 ms | 414 ms | 6.8 MB | 17 ms | 0 | 17 ms |
| Text / log | medium | 100,000 lines (6.7 MB) | 408 ms | 408 ms | 31 MB | 17 ms | 0 | 17 ms |
| Text / log | large | 1,000,000 lines (68.4 MB) | 512 ms | 512 ms | 168 MB | 17 ms | 0 | 17 ms |
| Image (PNG) | small | 800 × 600 (784 KB) | 430 ms | 430 ms | 6.1 MB | — | — | — |
| Image (PNG) | medium | 4000 × 3000 (6.6 MB) | 479 ms | 479 ms | 19 MB | — | — | — |
| Image (PNG) | large | 8000 × 6000 (7.9 MB) | 425 ms | 425 ms | 22 MB | — | — | — |
<!-- bench:results:end -->

## Notes on this run

- **The machine was busy.** Other work was running at the same time (a Docker VM using about four cores; load average 18.5 at the start). Timings are therefore pessimistic and noisier than on an idle machine. The biggest effect was on the large Excel file: 4.4 s to first content here, 2.5 s in a single trial run earlier on the same machine with less load. Compare runs made under similar conditions, and prefer `--repo` comparisons, which run both sides back to back.
- **Starting the app costs about 0.35–0.4 s** (download, parse and start the production bundle from localhost), so small files of every format land there.
- **PDF, PowerPoint and text stay flat with size.** A 1,000-page PDF shows its first page as fast as a 5-page one (byte ranges, pages drawn near the view only); a 300-slide deck and a 1,000,000-line log do the same.
- **Word is the outlier among the paged formats.** At 343 pages it takes 0.9 s to go idle, peaks at 172 MB of heap, and has a 133 ms frame while scrolling. These are the numbers from before the Word rework (#17); see the note above the table.
- **Spreadsheets cost the most at size.** 200,000 Excel rows take 4.4 s to first content and 1,000,000 CSV rows 2.0 s, with 100 MB and 253 MB of main-thread heap. Parsing runs in a worker, so the main thread stays responsive (first content and idle are almost the same) and scrolling stays at 60 Hz.
- **Scrolling is smooth almost everywhere**: the 95th-percentile frame is 17 ms (60 Hz) for every file; the only frames over 50 ms were in the largest Word and Excel files.
- **Image heap is not image memory.** Decoded pixels live outside the JS heap, so the 8000 × 6000 PNG (192 MB decoded) shows only 22 MB.
