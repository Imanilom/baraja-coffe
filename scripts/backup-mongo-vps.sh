#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${ENV_FILE:-$REPO_DIR/.env}"
BACKUP_DIR="${BACKUP_DIR:-$REPO_DIR/backups}"
DB_NAME="${MONGO_DB:-prod}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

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

require_command docker
require_command flock
[[ -f "$ENV_FILE" ]] || fail "Environment file not found: $ENV_FILE"

MONGO_URI="$(sed -n 's/^MONGO_URI=//p' "$ENV_FILE")"
if [[ -z "$MONGO_URI" ]]; then
  MONGO_URI="$(sed -n 's/^MONGO_PROD=//p' "$ENV_FILE")"
fi
MONGO_URI="${MONGO_URI%$'\r'}"

if [[ "$MONGO_URI" == \"*\" && "$MONGO_URI" == *\" ]]; then
  MONGO_URI="${MONGO_URI:1:${#MONGO_URI}-2}"
elif [[ "$MONGO_URI" == \'*\' && "$MONGO_URI" == *\' ]]; then
  MONGO_URI="${MONGO_URI:1:${#MONGO_URI}-2}"
fi

[[ -n "$MONGO_URI" ]] || fail "MONGO_URI or MONGO_PROD is required in $ENV_FILE"
export MONGO_URI

mkdir -p "$BACKUP_DIR"
exec 9>"$BACKUP_DIR/.backup.lock"
flock -n 9 || fail "Another MongoDB backup is already running"

archive_name="baraja-${DB_NAME}-$(date +%Y%m%d-%H%M%S).archive.gz"
archive_path="$BACKUP_DIR/$archive_name"

log "Creating MongoDB backup for '${DB_NAME}'"
docker run --rm \
  --network host \
  --user "$(id -u):$(id -g)" \
  --entrypoint sh \
  -e MONGO_URI \
  -e MONGO_DB="$DB_NAME" \
  -e ARCHIVE_NAME="$archive_name" \
  -v "$BACKUP_DIR:/backup" \
  mongo:7 \
  -c 'mongodump --uri "$MONGO_URI" --db "$MONGO_DB" --archive="/backup/$ARCHIVE_NAME" --gzip'

[[ -s "$archive_path" ]] || fail "Backup archive was not created: $archive_path"

log "Verifying backup archive"
docker run --rm \
  --network host \
  --entrypoint sh \
  -e MONGO_URI \
  -e ARCHIVE_NAME="$archive_name" \
  -v "$BACKUP_DIR:/backup" \
  mongo:7 \
  -c 'mongorestore --uri "$MONGO_URI" --archive="/backup/$ARCHIVE_NAME" --gzip --dryRun'

log "Removing backups older than ${RETENTION_DAYS} days"
find "$BACKUP_DIR" -maxdepth 1 -type f \
  -name "baraja-${DB_NAME}-*.archive.gz" \
  -mtime "+${RETENTION_DAYS}" -delete

log "Backup completed: $archive_path ($(du -h "$archive_path" | awk '{print $1}'))"
