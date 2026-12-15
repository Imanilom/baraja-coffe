#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

SSH_HOST="${SSH_HOST:-43.134.70.28}"
SSH_USER="${SSH_USER:-ubuntu}"
SSH_PORT="${SSH_PORT:-22}"
SSH_KEY="${SSH_KEY:-}"
REMOTE_BACKUP_DIR="${REMOTE_BACKUP_DIR:-/home/ubuntu/baraja-coffe/backups}"
LOCAL_BACKUP_DIR="${LOCAL_BACKUP_DIR:-$REPO_DIR/mongo-backups}"
DB_NAME="${MONGO_DB:-prod}"
BACKUP_FILE="${1:-${BACKUP_FILE:-}}"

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

checksum_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail "Command not found: sha256sum or shasum"
  fi
}

require_command ssh
require_command scp
require_command awk

ssh_args=(-p "$SSH_PORT" -o StrictHostKeyChecking=accept-new)
scp_args=(-P "$SSH_PORT" -o StrictHostKeyChecking=accept-new)

if [[ -n "$SSH_KEY" ]]; then
  [[ -f "$SSH_KEY" ]] || fail "SSH key not found: $SSH_KEY"
  ssh_args+=(-i "$SSH_KEY" -o BatchMode=yes)
  scp_args+=(-i "$SSH_KEY" -o BatchMode=yes)
fi

remote_target="${SSH_USER}@${SSH_HOST}"
printf -v remote_backup_dir_q '%q' "$REMOTE_BACKUP_DIR"
printf -v remote_backup_pattern_q '%q' "baraja-${DB_NAME}-*.archive.gz"

if [[ -z "$BACKUP_FILE" ]]; then
  log "Finding latest ${DB_NAME} backup on VPS"
  BACKUP_FILE="$(
    ssh "${ssh_args[@]}" "$remote_target" \
      "find $remote_backup_dir_q -maxdepth 1 -type f -name $remote_backup_pattern_q -printf '%f\\n' | sort | tail -n 1"
  )"
fi

[[ -n "$BACKUP_FILE" ]] || fail "No backup found for database '${DB_NAME}'"
[[ "$BACKUP_FILE" != */* ]] || fail "BACKUP_FILE must be a filename, not a path"
[[ "$BACKUP_FILE" == baraja-${DB_NAME}-*.archive.gz ]] ||
  fail "Invalid backup filename: $BACKUP_FILE"

remote_path="${REMOTE_BACKUP_DIR}/${BACKUP_FILE}"
printf -v remote_path_q '%q' "$remote_path"

ssh "${ssh_args[@]}" "$remote_target" \
  "test -s $remote_path_q" ||
  fail "Remote backup does not exist or is empty: $remote_path"

mkdir -p "$LOCAL_BACKUP_DIR"
local_path="${LOCAL_BACKUP_DIR}/${BACKUP_FILE}"

if [[ -e "$local_path" && "${OVERWRITE:-0}" != "1" ]]; then
  fail "Local file already exists: $local_path (set OVERWRITE=1 to replace it)"
fi

log "Downloading ${BACKUP_FILE}"
scp "${scp_args[@]}" "${remote_target}:${remote_path}" "$local_path"

[[ -s "$local_path" ]] || fail "Downloaded file is empty: $local_path"

log "Verifying SHA-256 checksum"
remote_checksum="$(
  ssh "${ssh_args[@]}" "$remote_target" \
    "sha256sum -- $remote_path_q | awk '{print \$1}'"
)"
local_checksum="$(checksum_file "$local_path")"

[[ "$remote_checksum" == "$local_checksum" ]] ||
  fail "Checksum mismatch. Remote=${remote_checksum} Local=${local_checksum}"

log "Download completed: $local_path"
printf 'SHA-256: %s\n' "$local_checksum"
printf 'Size: %s bytes\n' "$(wc -c <"$local_path" | awk '{print $1}')"
