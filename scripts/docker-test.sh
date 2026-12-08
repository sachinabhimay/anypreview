#!/usr/bin/env bash
# Run the browser tests in the same Linux container CI uses, so a pass here means a pass in CI and
# Linux screenshot baselines can be made locally.
#
#   scripts/docker-test.sh visual [playwright args]   visual tests (all browsers unless --project=…)
#   scripts/docker-test.sh update [playwright args]   same, writing new Linux baselines
#   scripts/docker-test.sh site   [playwright args]   build the docs site and run its smoke tests
#   scripts/docker-test.sh shell                      a shell in the container
#   scripts/docker-test.sh clean                      remove dependency volumes of older lock files
#
# Each run works on its own snapshot of the working tree (uncommitted changes, generated samples and
# the corpus included), so you can keep editing, building the site or running other tests while it
# runs, and several runs can go at once. What comes back to the working tree:
#   - new or changed Linux baselines (update mode),
#   - when tests fail, their results in test-results/docker/<run>/ (failure screenshots, traces).
#
# The image is x86-64 like GitHub's runners (emulated on Apple Silicon: slower, but screenshots match).
# Linux node_modules live in Docker volumes keyed by package-lock.json, shared by runs with the same lock.
# KEEP=1 keeps the snapshot (its path is printed) for a look around afterwards.
set -euo pipefail

# The whole script is one function, read before it runs, so editing this file mid-run is safe.
main() {

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
IMAGE="mcr.microsoft.com/playwright:v$(node -p "require('./node_modules/@playwright/test/package.json').version")-noble"
MODE="${1:-visual}"
shift || true

LOCK_HASH="$(shasum package-lock.json | cut -c1-12)"
if [ "$MODE" = clean ]; then
  old=$(docker volume ls -q --filter name='^anypreview-' | grep -v "^anypreview-$LOCK_HASH-" || true)
  if [ -z "$old" ]; then echo "Nothing to remove." >&2; exit 0; fi
  echo "$old" | xargs docker volume rm
  exit 0
fi

# Arguments are quoted for the container's shell, so patterns like -g "a|b" stay one argument.
ARGS=""
if [ $# -gt 0 ]; then ARGS="$(printf ' %q' "$@")"; fi
case "$MODE" in
  visual) RUN="npx playwright test$ARGS" ;;
  update) RUN="npx playwright test --update-snapshots=all$ARGS" ;;
  site) RUN="node apps/demo/scripts/make-samples.mjs && npm run build -w @anypreview/core && npm run build -w @anypreview/react && npm run build:site && npx playwright test -c playwright.site.config.ts$ARGS" ;;
  shell) RUN="bash" ;;
  *) echo "usage: $0 visual|update|site|shell|clean [playwright args]" >&2; exit 2 ;;
esac

# --- Snapshot -------------------------------------------------------------------------------------
NAME="$(date +%Y%m%d-%H%M%S)-$MODE-$$"
SNAP="${TMPDIR:-/tmp}/anypreview-docker/$NAME"
mkdir -p "$SNAP"
cleanup() { if [ "${KEEP:-}" = 1 ]; then echo "Snapshot kept at $SNAP" >&2; else rm -rf "$SNAP"; fi; }
trap cleanup EXIT
# Tracked and new files (not ignored ones such as node_modules or build output), plus the generated
# samples and the downloaded corpus the tests read. Files deleted but not yet committed are skipped.
{
  git ls-files -z --cached --others --exclude-standard
  for extra in apps/demo/public/samples corpus/files; do
    if [ -d "$extra" ]; then find "$extra" -type f -print0; fi
  done
} | while IFS= read -r -d '' f; do if [ -e "$f" ]; then printf '%s\0' "$f"; fi; done |
  tar --null -T - -cf - | tar -xf - -C "$SNAP"

# --- Run ------------------------------------------------------------------------------------------
VOLUMES=()
for dir in node_modules apps/demo/node_modules apps/site/node_modules packages/core/node_modules packages/react/node_modules; do
  VOLUMES+=(-v "anypreview-$LOCK_HASH-$(echo "$dir" | tr '/' '-'):/work/$dir")
done
# Install Linux dependencies once per lock file. Runs sharing the volumes wait for each other here.
PREP='exec 9>node_modules/.install-lock; flock 9; [ -f node_modules/.installed ] || { npm ci --no-audit --no-fund && touch node_modules/.installed; }; flock -u 9'

TTY=()
if [ -t 0 ] && [ -t 1 ]; then TTY=(-it); fi

echo "Docker run $NAME (snapshot of the working tree at $(date +%H:%M:%S))" >&2
status=0
docker run --rm ${TTY[@]+"${TTY[@]}"} --platform linux/amd64 --ipc=host \
  -e CI=1 -e HOME=/root \
  -v "$SNAP:/work" "${VOLUMES[@]}" -w /work \
  "$IMAGE" bash -c "$PREP && $RUN" || status=$?

# --- Results back to the working tree -------------------------------------------------------------
if [ "$MODE" = update ]; then
  # Only Linux baselines that are new or different.
  (cd "$SNAP" && find tests/visual/__screenshots__ -path '*/linux/*' -type f -print0) |
    while IFS= read -r -d '' f; do
      if ! cmp -s "$SNAP/$f" "$f"; then
        mkdir -p "$(dirname "$f")"
        cp "$SNAP/$f" "$f"
        echo "updated baseline: $f"
      fi
    done
fi
# Failure screenshots, traces and reports, when something failed.
if [ "$status" != 0 ]; then
  for dir in test-results playwright-report; do
    if [ -d "$SNAP/$dir" ] && [ -n "$(ls -A "$SNAP/$dir")" ]; then
      mkdir -p "test-results/docker/$NAME"
      cp -R "$SNAP/$dir" "test-results/docker/$NAME/"
    fi
  done
fi
if [ -d "test-results/docker/$NAME" ]; then echo "Results: test-results/docker/$NAME" >&2; fi
exit "$status"
}
main "$@"
