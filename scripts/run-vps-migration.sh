#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ATLAS_ENV="$REPO_DIR/.env.atlas"
VPS_ENV="$REPO_DIR/.env"

[[ -f "$ATLAS_ENV" ]] || {
  printf 'ERROR: Atlas environment file not found: %s\n' "$ATLAS_ENV" >&2
  exit 1
}

ATLAS_URI="$(sed -n 's/^MONGO_PROD=//p' "$ATLAS_ENV")"
VPS_URI="$(sed -n 's/^MONGO_PROD=//p' "$VPS_ENV")"

ATLAS_URI="${ATLAS_URI%$'\r'}"
VPS_URI="${VPS_URI%$'\r'}"

if [[ "$ATLAS_URI" == \"*\" && "$ATLAS_URI" == *\" ]]; then
  ATLAS_URI="${ATLAS_URI:1:${#ATLAS_URI}-2}"
elif [[ "$ATLAS_URI" == \'*\' && "$ATLAS_URI" == *\' ]]; then
  ATLAS_URI="${ATLAS_URI:1:${#ATLAS_URI}-2}"
fi

printf 'Atlas URI scheme: %s (length: %s)\n' "${ATLAS_URI%%:*}" "${#ATLAS_URI}"

[[ -n "$ATLAS_URI" ]] || {
  printf 'ERROR: MONGO_PROD is missing from %s\n' "$ATLAS_ENV" >&2
  exit 1
}
[[ -n "$VPS_URI" ]] || {
  printf 'ERROR: MONGO_PROD is missing from %s\n' "$VPS_ENV" >&2
  exit 1
}

export ATLAS_URI
export VPS_URI
export TARGET_DB="${TARGET_DB:-prod_clone}"

bash "$SCRIPT_DIR/migrate-atlas-to-vps.sh"
