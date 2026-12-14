set -eu

: "${MONGO_SHARD1_REPLICA_SET:?MONGO_SHARD1_REPLICA_SET is required}"
: "${MONGO_SHARD2_REPLICA_SET:?MONGO_SHARD2_REPLICA_SET is required}"
: "${MONGO_ROOT_USERNAME:?MONGO_ROOT_USERNAME is required}"
: "${MONGO_ROOT_PASSWORD:?MONGO_ROOT_PASSWORD is required}"

initialize_shard() {
  host="$1"
  replica_set="$2"

  attempt=0
  until mongosh --quiet --host "${host}:27017" \
    --username "$MONGO_ROOT_USERNAME" \
    --password "$MONGO_ROOT_PASSWORD" \
    --authenticationDatabase admin \
    --eval 'quit(db.adminCommand({ ping: 1 }).ok ? 0 : 2)' >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 60 ]; then
      echo "${host} did not accept authenticated connections in time." >&2
      exit 1
    fi
    sleep 2
  done

  SHARD_REPLICA_SET="$replica_set" SHARD_HOST="${host}:27017" \
    mongosh --quiet --host "${host}:27017" \
      --username "$MONGO_ROOT_USERNAME" \
      --password "$MONGO_ROOT_PASSWORD" \
      --authenticationDatabase admin \
      --file /scripts/init-single-shard.js

  attempt=0
  until mongosh --quiet --host "${host}:27017" \
    --username "$MONGO_ROOT_USERNAME" \
    --password "$MONGO_ROOT_PASSWORD" \
    --authenticationDatabase admin \
    --eval 'quit(db.hello().isWritablePrimary ? 0 : 2)' >/dev/null 2>&1; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 60 ]; then
      echo "${replica_set} did not elect a primary in time." >&2
      exit 1
    fi
    sleep 2
  done
}

initialize_shard shard1 "$MONGO_SHARD1_REPLICA_SET"
initialize_shard shard2 "$MONGO_SHARD2_REPLICA_SET"

echo "Shard replica sets are ready."
