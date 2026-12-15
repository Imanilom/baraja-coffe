#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$REPO_DIR/.env"

fail() {
  printf 'ERROR: %s\n' "$*" >&2
  exit 1
}

[[ -f "$ENV_FILE" ]] || fail "Environment file not found: $ENV_FILE"

MONGO_ROOT_PASSWORD="$(sed -n 's/^MONGO_ROOT_PASSWORD=//p' "$ENV_FILE")"
[[ -n "$MONGO_ROOT_PASSWORD" ]] || fail "MONGO_ROOT_PASSWORD is missing"

docker exec baraja_mongodb_vps mongosh \
  --username baraja_admin \
  --password "$MONGO_ROOT_PASSWORD" \
  --authenticationDatabase admin \
  --quiet \
  --eval '
    let initialized = false;
    try {
      const status = rs.status();
      initialized = status.ok === 1;
      print("Replica set status exists");
    } catch (error) {
      const message = error.message || "";
      if (!message.includes("no replset config") &&
          !message.includes("does not have a valid replica set config")) {
        throw error;
      }
    }

    if (!initialized) {
      const result = rs.initiate({
        _id: "rs0",
        members: [{ _id: 0, host: "127.0.0.1:27017" }]
      });
      printjson(result);
    }
  '

for attempt in $(seq 1 60); do
  state="$(
    docker exec baraja_mongodb_vps mongosh \
      --username baraja_admin \
      --password "$MONGO_ROOT_PASSWORD" \
      --authenticationDatabase admin \
      --quiet \
      --eval 'print(rs.status().myState)' 2>/dev/null || true
  )"

  if [[ "$state" == "1" ]]; then
    printf 'MongoDB Replica Set rs0 is PRIMARY.\n'
    exit 0
  fi

  [[ "$attempt" -lt 60 ]] || fail "Replica Set did not become PRIMARY"
  sleep 2
done
