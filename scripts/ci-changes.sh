#!/usr/bin/env bash
# Decide which CI jobs a change needs, from the list of changed files on stdin (one per line).
# Prints `checks=…`, `site=…`, `visual=…`, `xlsx=…` and `workflows=…` lines (true/false) for $GITHUB_OUTPUT.
#
#   the plan (plan/, its tool in scripts/plan/)                          → checks (validates the items)
#   text only (docs/, *.md, changesets, licence and community files)  → nothing heavy
#   the docs site (apps/site/)                                         → checks + site
#   the benchmark suite (benchmarks/, its manual workflow)              → checks
#   the Update screenshots workflow and its test                       → checks
#   the workflow lint's pinned tools (.github/workflow-lint/)          → only the workflow lint
#   anything else (library, tests, demo, lockfile, workflows, …)       → everything
#
# Separately, the XLSX save check (tests/xlsx-verify: LibreOffice and the OOXML schemas) runs for
# changes to the code that writes or reads saved workbooks, the check itself and the CI setup.
# And the workflow lint (actionlint, zizmor) runs for changes to the workflows, its pinned tools
# and this script.
set -euo pipefail

checks=false site=false visual=false xlsx=false workflows=false
while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in
    packages/core/src/xlsx/* | packages/core/src/edit/xlsx* | packages/core/src/edit/sheet-xml.ts | packages/core/src/edit/session.ts \
      | packages/core/src/zip/* | packages/core/src/ooxml/* | packages/core/src/xml/* | packages/core/package.json \
      | packages/react/src/renderers/xlsx/* | packages/react/src/parsers/xlsx-parsers.ts \
      | tests/xlsx-verify/* | tests/visual/fixtures/xlsx.ts | apps/demo/scripts/xlsx-sample.mjs | apps/demo/scripts/tables-sample.mjs \
      | apps/demo/scripts/chart-sample.mjs | corpus/manifest.json | corpus/lock.json | package-lock.json \
      | .github/workflows/ci.yml | scripts/ci-changes.sh) xlsx=true ;;
  esac
  case "$f" in
    .github/workflows/* | .github/workflow-lint/* | .github/zizmor.yml | scripts/ci-changes.sh) workflows=true ;;
  esac
  case "$f" in
    plan/* | scripts/plan/*) checks=true ;;
    docs/* | *.md | .changeset/* | LICENSE | packages/*/LICENSE | .editorconfig | .gitguardian.yaml \
      | .github/ISSUE_TEMPLATE/* | .github/CODEOWNERS | .github/FUNDING.yml | .github/pull_request_template.md) ;;
    .github/workflow-lint/* | .github/zizmor.yml) ;;
    apps/site/*) checks=true site=true ;;
    benchmarks/* | .github/workflows/benchmarks.yml) checks=true ;;
    .github/workflows/update-screenshots.yml | scripts/update-screenshots.test.mjs) checks=true ;;
    *) checks=true site=true visual=true ;;
  esac
done

echo "checks=$checks"
echo "site=$site"
echo "visual=$visual"
echo "xlsx=$xlsx"
echo "workflows=$workflows"
