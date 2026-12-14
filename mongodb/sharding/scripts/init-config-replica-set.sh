set -eu

: "${MONGO_CONFIG_REPLICA_SET:?MONGO_CONFIG_REPLICA_SET is required}"
: "${MONGO_ROOT_USERNAME:?MONGO_ROOT_USERNAME is required}"
: "${MONGO_ROOT_PASSWORD:?MONGO_ROOT_PASSWORD is required}"

direct_mongosh() {
  mongosh --quiet --host config1:27017 \
    --username "$MONGO_ROOT_USERNAME" \
    --password "$MONGO_ROOT_PASSWORD" \
    --authenticationDatabase admin "$@"
}

replica_set_mongosh() {
  mongosh --quiet \
    --host "${MONGO_CONFIG_REPLICA_SET}/config1:27017,config2:27017,config3:27017" \
    --username "$MONGO_ROOT_USERNAME" \
    --password "$MONGO_ROOT_PASSWORD" \
    --authenticationDatabase admin "$@"
}

attempt=0
until direct_mongosh --eval 'quit(db.adminCommand({ ping: 1 }).ok ? 0 : 2)' >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo "Config server did not accept authenticated connections in time." >&2
    exit 1
  fi
  sleep 2
done

direct_mongosh --file /scripts/init-config-replica-set.js

attempt=0
until replica_set_mongosh --eval 'quit(db.hello().isWritablePrimary ? 0 : 2)' >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo "Config server replica set did not elect a primary in time." >&2
    exit 1
  fi
  sleep 2
done

echo "Config server replica set is ready."
