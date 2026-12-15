#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$REPO_DIR/.env"
BACKUP_DIR="$REPO_DIR/backups"

VPS_URI="$(sed -n 's/^MONGO_PROD=//p' "$ENV_FILE")"
VPS_URI="${VPS_URI%$'\r'}"

if [[ "$VPS_URI" == \"*\" && "$VPS_URI" == *\" ]]; then
  VPS_URI="${VPS_URI:1:${#VPS_URI}-2}"
elif [[ "$VPS_URI" == \'*\' && "$VPS_URI" == *\' ]]; then
  VPS_URI="${VPS_URI:1:${#VPS_URI}-2}"
fi

[[ -n "$VPS_URI" ]] || {
  printf 'ERROR: MONGO_PROD is missing from %s\n' "$ENV_FILE" >&2
  exit 1
}

ARCHIVE_NAME="${ARCHIVE_NAME:-$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'baraja-prod-*.archive.gz' -printf '%f\n' | sort | tail -n 1)}"
[[ -n "$ARCHIVE_NAME" ]] || {
  printf 'ERROR: No Atlas archive found in %s\n' "$BACKUP_DIR" >&2
  exit 1
}

cd "$REPO_DIR"
docker compose -f docker-compose.yml -f docker-compose.vps.yml run --rm --no-deps mongodb \
  mongorestore --uri "$VPS_URI" --archive="/backup/$ARCHIVE_NAME" --gzip \
  --nsFrom='prod.*' --nsTo='prod.*' --drop

docker run --rm --network host -e VPS_URI mongo:7 mongosh "$VPS_URI" --quiet --eval \
  'const dbProd = db.getSiblingDB("prod"); printjson(dbProd.getCollectionNames().filter((name) => !name.startsWith("system.")).map((name) => ({ collection: name, count: dbProd.getCollection(name).countDocuments() })));'
