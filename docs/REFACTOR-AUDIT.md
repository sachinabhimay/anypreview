# Refactor audit — November 2026

Scope: `packages/core` (15.5k lines), `packages/react` (11.2k lines), build and CI. Measured with
`tsc` under stricter flags, oxlint 1.95 (React, React hooks, import, TypeScript and unicorn rules)
and targeted searches; then read where the numbers pointed.

**Overall:** the code is in good shape for its size. Strict TypeScript with
`noUncheckedIndexedAccess`, no `any`, no `@ts-ignore`, no TODOs, every `catch` deliberate and
commented, a public API documented with TSDoc, and good test coverage through the corpus and
browser tests. The findings are mostly about tooling that was missing, a few large files, and
leftovers from the renames.

Status: ✅ fixed in this change · ➖ left as is (reason given)

## Major

| # | Finding | Fix | Status |
| --- | --- | --- | --- |
| M1 | **No linter.** 26 `eslint-disable` comments refer to a linter that never runs, so hook dependency mistakes go unnoticed (two stale-closure bugs were found by hand this month: the search state race and the delayed search re-run). typescript-eslint does not support TypeScript 7, which the repo uses. | oxlint 1.95 (MIT, Rust, no TypeScript dependency) with the React hooks, React, import, TypeScript and unicorn plugins; `npm run lint`, run in CI with warnings as errors. It honours the existing `eslint-disable` comments. | ✅ |
| M2 | **The React package has no unit tests.** 11k lines are tested only through browser tests, including pure logic (sheet layout, column windows, JSON rows, pagination, link and range helpers). `npm test` ran core only. | Pure logic moved into modules (M3) and tested with Vitest in Node; `npm test` runs both packages. | ✅ |
| M3 | **Oversized modules.** `XlsxRenderer.tsx` 1,483 lines (one 840-line component), `DocxRenderer.tsx` 788 lines with a 260-line pure pagination function inside a component file. | Split out pure helpers and self-contained components: `xlsx/styles.ts`, `xlsx/layout.ts`, `xlsx/CommentPopover.tsx`, `xlsx/drawings.tsx`, `xlsx/print.ts`, `xlsx/ChartSheetView.tsx`; `docx/paginate.ts`. No behaviour change. | ✅ |
| M4 | **Old names at runtime.** Saved positions use the storage key `doc-preview:positions`; log messages mix `[doc-preview]` and `[anypreview]`; the stylesheet header and the demo title say doc-preview. | Key `anypreview:positions`, reading the old key once so readers keep their places; one log prefix; names fixed. | ✅ |

## Minor

| # | Finding | Fix | Status |
| --- | --- | --- | --- |
| m1 | Compiler checks that cost almost nothing are off: unused locals and parameters, implicit returns, `override`, switch fall-through (5 errors in all). | Turned on in `tsconfig.base.json`; the 5 fixed. | ✅ |
| m2 | Duplicated helpers: `escapeHtml` ×4, "save bytes as a file" ×3, `err instanceof Error ? err : new Error(String(err))` ×10. | One `escapeHtml` in core, one `downloadBytes` and one `toError` in react. | ✅ |
| m3 | 12 `console` calls with two prefixes and no single switch. | One `warn` helper with one prefix. | ✅ |
| m4 | The JSON tree's "N items" / "N keys" are hard-coded English. | New `jsonItems` / `jsonKeys` messages (translatable, pseudo-localised). | ✅ |
| m5 | `SearchIndex` is not exported, although custom renderers can report one through `RendererInfo.searchIndex`. | Exported. | ✅ |
| m6 | `engines` says Node ≥ 18; Node 18 and 20 are past end of life. | Node ≥ 22. | ✅ |
| m7 | 24 exports used only inside their own file (wider surface than needed, harder to see what is shared). | `export` removed where nothing imports them. | ✅ |
| m8 | Lint findings worth fixing: a statement written as a ternary (chart bars), an unparenthesised comparison chain (ODF arcs), an unused variable and parameter, a missing hook dependency, an array rebuilt every render (TIFF), a layout effect that sets state without dependencies (Word comments margin). | Fixed; behaviour unchanged. | ✅ |

## Nits

| # | Finding | Fix | Status |
| --- | --- | --- | --- |
| n1 | Workers cast `self as unknown as Worker`. | ➖ The precise type needs TypeScript's `WebWorker` library, which conflicts with `DOM` in the same project; any fix is still a cast. | ➖ |
| n2 | No `.editorconfig`; contributors' editors guess indentation and line endings. | Added. | ✅ |
| n3 | The CCITT fax decoder's `else if (bits.bit())` chain reads like duplicate conditions (each call reads the next bit). | Commented, with the lint rule disabled for that function. | ✅ |
| n4 | 386 non-null assertions (`!`), almost all array reads under `noUncheckedIndexedAccess`. | ➖ The usual cost of that flag; each is a bounded index. |
| n5 | `exactOptionalPropertyTypes` (406 errors) and `noPropertyAccessFromIndexSignature` (213) are off. | ➖ Churn for little gain in this code base. |
| n6 | React Compiler advisories from oxlint (refs read during render for "latest value" refs, `setState` in effects that sync with the DOM). | ➖ The library does not use the React Compiler and these patterns are deliberate; the rules are off in the lint config with that reason. |
| n7 | The `@anypreview/source` export condition points at `src/` files that are not published. | ➖ Only the monorepo sets that condition; publint and attw pass. |
| n8 | Two worker clients (parse, highlight) share the same start-up and fallback shape. | ➖ About 30 lines each, with different protocols; a shared abstraction would not be simpler yet. |

## Afterwards

- `npm run lint` (oxlint, warnings are errors, unused suppressions reported) and `npm test` (core: 504 tests; react: 10 new tests for sheet layout, JSON rows, Word pagination and saved positions) run in CI.
- Largest files now: `XlsxRenderer.tsx` 1,083 lines (from 1,483), `DocxRenderer.tsx` 454 (from 788).
- Checked on macOS in all three browsers (949 passed, 260 skipped), plus typecheck, build, publint and the docs site build. The Linux screenshot comparison runs in CI (Docker was not running locally).
- Recommended next: `exactOptionalPropertyTypes` file by file as code is touched; Word pagination in a worker (now that `paginate` is a pure module).
