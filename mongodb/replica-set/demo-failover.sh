#!/usr/bin/env bash
set -euo pipefail

COMPOSE_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/compose.yaml"
SERVICES=(mongo1 mongo2 mongo3)

mongo_eval() {
    local service="$1"
    local expression="$2"
    docker compose -f "$COMPOSE_FILE" exec -T "$service" mongosh --quiet --eval "$expression"
}

get_primary() {
    local service
    for service in "${SERVICES[@]}"; do
        if mongo_eval "$service" 'db.hello().isWritablePrimary' 2>/dev/null | grep -q '^true$'; then
            printf '%s\n' "$service"
            return 0
        fi
    done
    return 1
}

printf '\n1. Текущая конфигурация Replica Set:\n'
mongo_eval mongo1 'rs.status().members.forEach(m => print(m.name + " | " + m.stateStr))'

PRIMARY="$(get_primary || true)"
if [[ -z "$PRIMARY" ]]; then
    echo 'Primary не найден. Убедитесь, что Replica Set запущен и выборы завершены.' >&2
    exit 1
fi

echo "Текущий Primary: $PRIMARY"

printf '\n2. Записываем тестовый документ на $PRIMARY с writeConcern majority...\n'
mongo_eval "$PRIMARY" 'db.getSiblingDB("online_store").replica_set_demo.insertOne({scenario:"failover", marker:"before-election", createdAt:new Date()}, {writeConcern:{w:"majority", wtimeout:10000}})'

printf '\n3. Останавливаем текущий Primary (%s)...\n' "$PRIMARY"
docker compose -f "$COMPOSE_FILE" stop "$PRIMARY"

printf '\n4. Ожидаем автоматического выбора нового Primary (до 90 секунд)...\n'
NEW_PRIMARY=''
for ((i = 0; i < 90; i++)); do
    for service in "${SERVICES[@]}"; do
        [[ "$service" == "$PRIMARY" ]] && continue
        if mongo_eval "$service" 'db.hello().isWritablePrimary' 2>/dev/null | grep -q '^true$'; then
            NEW_PRIMARY="$service"
            break 2
        fi
    done
    sleep 1
done

if [[ -z "$NEW_PRIMARY" ]]; then
    echo 'Новый Primary не выбран за 90 секунд. Проверьте состояние узлов.' >&2
    exit 1
fi

echo "Новый Primary: $NEW_PRIMARY"

printf '\n5. Проверяем, что ранее подтверждённая запись доступна на новом Primary:\n'
mongo_eval "$NEW_PRIMARY" 'printjson(db.getSiblingDB("online_store").replica_set_demo.find({marker:"before-election"}).sort({createdAt:-1}).limit(1).toArray())'

printf '\n6. Возвращаем прежний узел %s в Replica Set...\n' "$PRIMARY"
docker compose -f "$COMPOSE_FILE" start "$PRIMARY"

printf '\nОжидаем возвращения прежнего узла в состав Replica Set...\n'
sleep 10

if ! mongo_eval "$NEW_PRIMARY" 'rs.status().members.forEach(m => print(m.name + " | " + m.stateStr))'; then
    echo 'Узел запускается дольше обычного. Проверьте позже состояние Replica Set.' >&2
fi

echo 'Демонстрация failover завершена. Новый Primary выбран автоматически.'
