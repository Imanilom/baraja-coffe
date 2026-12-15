#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
BACKUP_SCRIPT="$REPO_DIR/scripts/backup-mongo-vps.sh"
CRON_FILE="/etc/cron.d/baraja-mongo-backup"
LOG_FILE="/var/log/baraja-mongo-backup.log"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "$EUID" -eq 0 ]] || fail "Run with sudo: sudo bash scripts/install-backup-cron.sh"
[[ -f "$BACKUP_SCRIPT" ]] || fail "Backup script not found: $BACKUP_SCRIPT"

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y cron

tmp_file="$(mktemp)"
trap 'rm -f "$tmp_file"' EXIT

cat >"$tmp_file" <<EOF
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

0 2 * * * root /bin/bash "$BACKUP_SCRIPT" >> "$LOG_FILE" 2>&1
EOF

install -m 0644 "$tmp_file" "$CRON_FILE"
touch "$LOG_FILE"
chmod 0644 "$LOG_FILE"

systemctl enable --now cron >/dev/null
systemctl restart cron

printf 'Daily MongoDB backup scheduled at 02:00. Log: %s\n' "$LOG_FILE"
