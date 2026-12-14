set -eu

: "${MONGO_ROOT_USERNAME:?MONGO_ROOT_USERNAME is required}"
: "${MONGO_ROOT_PASSWORD:?MONGO_ROOT_PASSWORD is required}"

attempt=0
until mongosh --quiet --host mongos:27017 \
  --username "$MONGO_ROOT_USERNAME" \
  --password "$MONGO_ROOT_PASSWORD" \
  --authenticationDatabase admin \
  --eval 'quit(db.adminCommand({ ping: 1 }).ok ? 0 : 2)' >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo "mongos did not accept authenticated connections in time." >&2
    exit 1
  fi
  sleep 2
done

mongosh --quiet --host mongos:27017 \
  --username "$MONGO_ROOT_USERNAME" \
  --password "$MONGO_ROOT_PASSWORD" \
  --authenticationDatabase admin \
  --file /scripts/init-sharded-cluster.js

echo "Sharded cluster is ready."
