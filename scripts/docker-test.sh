#!/usr/bin/env bash
# Run the browser tests in the same Linux container CI uses, so a pass here means a pass in CI and
# Linux screenshot baselines can be made locally.
#
#   scripts/docker-test.sh visual [playwright args]   visual tests (all browsers unless --project=…)
#   scripts/docker-test.sh update [playwright args]   same, writing new Linux baselines
#   scripts/docker-test.sh site   [playwright args]   build the docs site and run its smoke tests
#   scripts/docker-test.sh shell                      a shell in the container
#
# The image is x86-64 like GitHub's runners (emulated on Apple Silicon: slower, but screenshots match).
# Linux node_modules and the site's build caches live in Docker volumes, so the Mac's copies are never touched.
set -euo pipefail

IMAGE="mcr.microsoft.com/playwright:v$(node -p "require('./node_modules/@playwright/test/package.json').version")-noble"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MODE="${1:-visual}"
shift || true

VOLUMES=()
for dir in node_modules apps/demo/node_modules apps/site/node_modules packages/core/node_modules packages/react/node_modules apps/site/.next apps/site/.source; do
  VOLUMES+=(-v "anypreview-$(echo "$dir" | tr '/' '-'):/work/$dir")
done

# Install Linux dependencies when package-lock.json changes (a hash is kept inside the volume).
PREP='h=$(sha1sum package-lock.json | cut -c1-40); if [ "$(cat node_modules/.lock-hash 2>/dev/null)" != "$h" ]; then npm ci --no-audit --no-fund && echo "$h" > node_modules/.lock-hash; fi'

case "$MODE" in
  visual) CMD="$PREP && npx playwright test $*" ;;
  update) CMD="$PREP && npx playwright test --update-snapshots=all $*" ;;
  site) CMD="$PREP && node apps/demo/scripts/make-samples.mjs && npm run build -w @anypreview/core && npm run build -w @anypreview/react && npm run build:site && npx playwright test -c playwright.site.config.ts $*" ;;
  shell) CMD="$PREP && bash" ;;
  *) echo "usage: $0 visual|update|site|shell [playwright args]" >&2; exit 2 ;;
esac

TTY=()
[ -t 0 ] && [ -t 1 ] && TTY=(-it)

exec docker run --rm ${TTY[@]+"${TTY[@]}"} --platform linux/amd64 --ipc=host \
  -e CI=1 -e HOME=/root \
  -v "$ROOT:/work" "${VOLUMES[@]}" -w /work \
  "$IMAGE" bash -c "$CMD"
