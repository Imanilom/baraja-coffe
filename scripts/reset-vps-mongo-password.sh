#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$REPO_DIR/.env"

MONGO_ROOT_PASSWORD="$(sed -n 's/^MONGO_ROOT_PASSWORD=//p' "$ENV_FILE")"
MONGO_URI="$(sed -n 's/^MONGO_URI=//p' "$ENV_FILE")"

[[ -n "$MONGO_ROOT_PASSWORD" ]] || {
  printf 'ERROR: MONGO_ROOT_PASSWORD is missing from %s\n' "$ENV_FILE" >&2
  exit 1
}

docker exec \
  -e "NEW_MONGO_PASSWORD=$MONGO_ROOT_PASSWORD" \
  baraja_mongodb_vps \
  sh -c 'mongosh --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --quiet --eval "db.getSiblingDB(\"admin\").updateUser(\"baraja_admin\", {pwd: process.env.NEW_MONGO_PASSWORD})"'

docker run --rm --network host -e MONGO_URI mongo:7 \
  mongosh "$MONGO_URI" --quiet --eval 'db.adminCommand({ ping: 1 }).ok'
