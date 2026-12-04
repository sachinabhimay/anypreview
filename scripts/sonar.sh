#!/usr/bin/env bash
# Local SonarQube code-quality scan: a SonarQube Community server in Docker, the scanner run natively.
#
#   scripts/sonar.sh start   start the server (http://localhost:9000) and wait until it is up
#   scripts/sonar.sh scan    analyse the working tree (starts the server if needed)
#   scripts/sonar.sh stop    stop the server (its data is kept)
#
# First time: run `start`, open http://localhost:9000, log in as admin/admin, choose a new password,
# then create a token (My Account > Security > Generate token, type "Global analysis") and save it to
# .sonar/token (gitignored) or export it as SONAR_TOKEN.
#
# The server keeps its data in Docker volumes named sonarqube-anypreview-*. They are deliberately not
# named anypreview-*, which `scripts/docker-test.sh clean` removes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

SERVER_IMAGE="sonarqube:26.12.0.136340-community"
SCANNER="@sonar/scan@5.1.0"
CONTAINER="sonarqube-anypreview"
URL="http://localhost:9000"

up() { curl -fsS "$URL/api/system/status" 2>/dev/null | grep -q '"status":"UP"'; }

start() {
  if up; then return; fi
  if [ -n "$(docker ps -aq --filter "name=^$CONTAINER$")" ]; then
    docker start "$CONTAINER" >/dev/null
  else
    docker run -d --name "$CONTAINER" -p 127.0.0.1:9000:9000 \
      -v sonarqube-anypreview-data:/opt/sonarqube/data \
      -v sonarqube-anypreview-extensions:/opt/sonarqube/extensions \
      -v sonarqube-anypreview-logs:/opt/sonarqube/logs \
      "$SERVER_IMAGE" >/dev/null
  fi
  printf 'Waiting for SonarQube at %s' "$URL" >&2
  for _ in $(seq 1 120); do
    if up; then echo ' up.' >&2; return; fi
    printf '.' >&2; sleep 2
  done
  echo " not up after 4 minutes; see: docker logs $CONTAINER" >&2
  exit 1
}

scan() {
  start
  local token="${SONAR_TOKEN:-}"
  [ -z "$token" ] && [ -f .sonar/token ] && token="$(tr -d '[:space:]' < .sonar/token)"
  if [ -z "$token" ]; then
    echo "No token. Create one at $URL (My Account > Security) and save it to .sonar/token." >&2
    exit 1
  fi
  SONAR_TOKEN="$token" npx --yes "$SCANNER" -Dsonar.host.url="$URL" -Dsonar.qualitygate.wait=false
  echo "Results: $URL/dashboard?id=anypreview" >&2
}

case "${1:-scan}" in
  start) start; echo "Open $URL" >&2 ;;
  scan) scan ;;
  stop) docker stop "$CONTAINER" >/dev/null && echo "Stopped." >&2 ;;
  *) echo "usage: $0 start|scan|stop" >&2; exit 2 ;;
esac
