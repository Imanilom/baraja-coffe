#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
COMPOSE_ARGS=(-f "$REPO_DIR/docker-compose.yml" -f "$REPO_DIR/docker-compose.vps.yml")

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

require_command() {
  command -v "$1" >/dev/null 2>&1 || fail "Command not found: $1"
}

require_command git
require_command docker

cd "$REPO_DIR"
branch="${DEPLOY_BRANCH:-$(git branch --show-current)}"
[[ -n "$branch" ]] || fail "Cannot determine the deployment branch"

log "Updating branch '${branch}'"
git fetch --prune origin
git pull --ff-only origin "$branch"

log "Validating Docker Compose configuration"
docker compose "${COMPOSE_ARGS[@]}" config --quiet

log "Building and restarting VPS services"
docker compose "${COMPOSE_ARGS[@]}" up -d --build --remove-orphans redis mongodb app

log "Waiting for containers to become healthy/running"
for attempt in $(seq 1 60); do
  mongodb_status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' baraja_mongodb_vps 2>/dev/null || true)"
  app_status="$(docker inspect --format '{{.State.Status}}' barajahub 2>/dev/null || true)"

  if [[ "$mongodb_status" == "healthy" && "$app_status" == "running" ]]; then
    break
  fi

  [[ "$attempt" -lt 60 ]] || fail "VPS services did not become ready within 10 minutes"
  sleep 10
done

docker compose "${COMPOSE_ARGS[@]}" ps
docker image prune -f >/dev/null

log "VPS update completed"
