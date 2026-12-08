#!/usr/bin/env bash
# Decide which CI jobs a change needs, from the list of changed files on stdin (one per line).
# Prints `checks=…`, `site=…` and `visual=…` lines (true/false) for $GITHUB_OUTPUT.
#
#   the plan (plan/, its tool in scripts/plan/)                          → checks (validates the items)
#   text only (docs/, *.md, changesets, licence and community files)  → nothing heavy
#   the docs site (apps/site/)                                         → checks + site
#   the benchmark suite (benchmarks/, its manual workflow)              → checks
#   the Update screenshots workflow and its test                       → checks
#   anything else (library, tests, demo, lockfile, workflows, …)       → everything
set -euo pipefail

checks=false site=false visual=false
while IFS= read -r f; do
  [ -z "$f" ] && continue
  case "$f" in
    plan/* | scripts/plan/*) checks=true ;;
    docs/* | *.md | .changeset/* | LICENSE | packages/*/LICENSE | .editorconfig | .gitguardian.yaml \
      | .github/ISSUE_TEMPLATE/* | .github/CODEOWNERS | .github/FUNDING.yml | .github/pull_request_template.md) ;;
    apps/site/*) checks=true site=true ;;
    benchmarks/* | .github/workflows/benchmarks.yml) checks=true ;;
    .github/workflows/update-screenshots.yml | scripts/update-screenshots.test.mjs) checks=true ;;
    *) checks=true site=true visual=true ;;
  esac
done

echo "checks=$checks"
echo "site=$site"
echo "visual=$visual"
