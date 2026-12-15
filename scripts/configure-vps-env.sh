#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$REPO_DIR/.env"

[[ -f "$ENV_FILE" ]] || {
  printf 'ERROR: Environment file not found: %s\n' "$ENV_FILE" >&2
  exit 1
}

sed -i 's/\r$//' "$ENV_FILE"

MONGO_ROOT_PASSWORD="$(sed -n 's/^MONGO_ROOT_PASSWORD=//p' "$ENV_FILE")"
[[ -n "$MONGO_ROOT_PASSWORD" ]] || {
  printf 'ERROR: MONGO_ROOT_PASSWORD is missing from %s\n' "$ENV_FILE" >&2
  exit 1
}

MONGO_URI="mongodb://baraja_admin:${MONGO_ROOT_PASSWORD}@127.0.0.1:27017/prod?authSource=admin&replicaSet=rs0"
MONGO_URI_SED="${MONGO_URI//&/\\&}"

sed -i "s|^MONGO_ROOT_USERNAME=.*|MONGO_ROOT_USERNAME=baraja_admin|" "$ENV_FILE"
sed -i "s|^MONGO_PROD=.*|MONGO_PROD=${MONGO_URI_SED}|" "$ENV_FILE"

if grep -q '^MONGO_URI=' "$ENV_FILE"; then
  sed -i "s|^MONGO_URI=.*|MONGO_URI=${MONGO_URI_SED}|" "$ENV_FILE"
else
  printf '\nMONGO_URI=%s\n' "$MONGO_URI" >>"$ENV_FILE"
fi

chmod 600 "$ENV_FILE"
mkdir -p "$REPO_DIR/backups"

if [[ ! -s "$REPO_DIR/mongo-keyfile" ]]; then
  openssl rand -base64 756 >"$REPO_DIR/mongo-keyfile"
fi
sudo chown 999:999 "$REPO_DIR/mongo-keyfile"
sudo chmod 400 "$REPO_DIR/mongo-keyfile"

cd "$REPO_DIR"
docker compose -f docker-compose.yml -f docker-compose.vps.yml config --quiet

printf 'VPS environment configured for local MongoDB.\n'
