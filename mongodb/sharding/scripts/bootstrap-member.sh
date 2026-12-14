set -eu

: "${MONGO_ROOT_USERNAME:?MONGO_ROOT_USERNAME is required}"
: "${MONGO_ROOT_PASSWORD:?MONGO_ROOT_PASSWORD is required}"
: "${BOOTSTRAP_REPLICA_SET:?BOOTSTRAP_REPLICA_SET is required}"
: "${BOOTSTRAP_MEMBERS:?BOOTSTRAP_MEMBERS is required}"
: "${BOOTSTRAP_CONFIG_SERVER:?BOOTSTRAP_CONFIG_SERVER is required}"
: "${BOOTSTRAP_MARKER_PATH:?BOOTSTRAP_MARKER_PATH is required}"

if [ -f "$BOOTSTRAP_MARKER_PATH" ]; then
  exec docker-entrypoint.sh "$@"
fi

docker-entrypoint.sh "$@" &
server_pid=$!

forward_signal() {
  kill -TERM "$server_pid" 2>/dev/null || true
}

trap forward_signal TERM INT

attempt=0
until mongosh --quiet --host 127.0.0.1:27017 \
  --eval 'quit(db.adminCommand({ ping: 1 }).ok ? 0 : 2)' >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo "Bootstrap member did not start in time." >&2
    forward_signal
    wait "$server_pid" || true
    exit 1
  fi
  sleep 2
done

mongosh --quiet --host 127.0.0.1:27017 \
  --file /scripts/bootstrap-member.js

attempt=0
until mongosh --quiet --host 127.0.0.1:27017 \
  --eval 'quit(db.hello().isWritablePrimary ? 0 : 2)' >/dev/null 2>&1; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 60 ]; then
    echo "Bootstrap replica set did not elect a primary in time." >&2
    forward_signal
    wait "$server_pid" || true
    exit 1
  fi
  sleep 2
done

mongosh --quiet --host 127.0.0.1:27017 \
  --file /scripts/create-root-user.js

touch "$BOOTSTRAP_MARKER_PATH"
chown 999:999 "$BOOTSTRAP_MARKER_PATH"

wait "$server_pid"
