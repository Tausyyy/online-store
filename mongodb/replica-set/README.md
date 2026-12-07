# MongoDB Replica Set — участник №4

Конфигурация разворачивает три узла MongoDB 8.0 в Replica Set `rs0` и демонстрирует автоматический выбор нового Primary при остановке текущего.

## Состав файлов

- `compose.yaml` — три узла MongoDB (`mongo1`, `mongo2`, `mongo3`), отдельные Docker volumes и сервис однократной инициализации.
- `init-replica.js` — инициализация Replica Set и ожидание выбора Primary. Выполняется внутри `mongosh` сервисом `mongo-init`.
- `demo-failover.sh` — демонстрация записи данных, остановки текущего Primary, выборов нового Primary, проверки сохранности данных и повторного запуска остановленного узла.

## Требования

- Docker Engine
- Docker Compose plugin (`docker compose`)

## Подготовка

В проекте уже есть отдельный экземпляр MongoDB, описанный в `mongodb/operations/docker-compose.yml`. Он использует порт `27017`, который также нужен узлу `mongo1` в Replica Set. Перед запуском остановите существующий экземпляр из корневого каталога проекта. Его данные при этом сохраняются:

```bash
docker compose -f mongodb/operations/docker-compose.yml stop
```

Перейдите в каталог с конфигурацией Replica Set:

```bash
cd mongodb/replica-set
```

## 1. Запуск и инициализация Replica Set

```bash
docker compose -f compose.yaml up -d
```

После того как все три узла станут доступны, сервис `mongo-init` выполнит `init-replica.js` и инициализирует Replica Set `rs0`.

Проверьте состояние контейнеров:

```bash
docker compose -f compose.yaml ps -a
```

Посмотрите журнал инициализации:

```bash
docker compose -f compose.yaml logs mongo-init
```

## 2. Проверка ролей узлов

```bash
docker compose -f compose.yaml exec mongo1 mongosh --quiet --eval 'rs.status().members.forEach(m => print(m.name + " | " + m.stateStr))'
```

В штатном состоянии один узел имеет роль `PRIMARY`, два остальных — `SECONDARY`. Конкретный узел, выбранный Primary, может отличаться.

Дополнительно можно проверить состояние узла:

```bash
docker compose -f compose.yaml exec mongo1 mongosh --quiet --eval 'db.hello()'
```

## 3. Проверка репликации данных

Создайте тестовый документ с подтверждением записи большинством узлов:

```bash
docker compose -f compose.yaml exec mongo1 mongosh --quiet --eval 'db.getSiblingDB("online_store").replica_set_demo.insertOne({message:"replication test", createdAt:new Date()}, {writeConcern:{w:"majority", wtimeout:10000}})'
```

Проверьте, что документ появился на другом узле:

```bash
docker compose -f compose.yaml exec mongo2 mongosh --quiet --eval 'db.getSiblingDB("online_store").replica_set_demo.find().toArray()'
```

Для явного чтения с Secondary можно открыть оболочку `mongosh` на втором узле:

```bash
docker compose -f compose.yaml exec mongo2 mongosh
```

В оболочке MongoDB выполните:

```javascript
const secondary = db.getMongo();
secondary.setReadPref('secondary');
secondary.getDB('online_store').replica_set_demo.find().toArray();
```

## 4. Демонстрация автоматического переключения Primary

Сделайте скрипт исполняемым:

```bash
chmod +x demo-failover.sh
```

Запустите его из каталога `mongodb/replica-set`:

```bash
./demo-failover.sh
```

Скрипт самостоятельно определит текущий Primary, запишет тестовый документ с `writeConcern: majority`, остановит этот узел и дождётся выбора нового Primary. Затем он проверит наличие ранее записанного документа на новом Primary и запустит остановленный узел обратно.

После выполнения проверьте роли узлов:

```bash
docker compose -f compose.yaml exec mongo1 mongosh --quiet --eval 'rs.status().members.forEach(m => print(m.name + " | " + m.stateStr))'
```

## 5. Строка подключения

Для подключения приложения к Replica Set через опубликованные порты можно использовать URI:

```text
mongodb://localhost:27017,localhost:27018,localhost:27019/online_store?replicaSet=rs0
```

При необходимости задайте его через переменную окружения `MONGODB_URI`.

В конфигурации Replica Set участники объявлены по адресам `host.docker.internal:27017`, `host.docker.internal:27018` и `host.docker.internal:27019`. В `compose.yaml` для этих адресов настроено сопоставление `host.docker.internal` с адресом хоста через `host-gateway`.

Существующие коллекции `product_content`, `product_reviews` и `product_questions` не пересоздаются и не меняют схему. Репликация распространяется на данные базы. Перед подключением приложения убедитесь, что используемая им строка подключения соответствует конфигурации участников Replica Set.

## 6. Остановка

Остановить контейнеры, сохранив данные:

```bash
docker compose -f compose.yaml down
```

Остановить контейнеры и удалить тома с данными Replica Set:

```bash
docker compose -f compose.yaml down -v
```

Команда `down -v` удаляет данные без возможности восстановления. Не используйте её, если требуется сохранить состояние Replica Set.

## Обоснование конфигурации

- Три голосующих узла позволяют сохранить кворум при отказе одного узла: для принятия решений достаточно двух голосов из трёх.
- У `mongo1` задан повышенный `priority`, поэтому при доступности всех узлов он предпочтителен для роли Primary. После его отказа Primary может быть выбран из оставшихся узлов.
- `writeConcern: { w: "majority" }` требует подтверждения записи большинством голосующих узлов и снижает риск потери подтверждённых данных при переключении.
- Узлы `SECONDARY` получают изменения от Primary и могут участвовать в выборах нового Primary.
- Конфигурация не включает аутентификацию и предназначена для учебного запуска. Не используйте её без дополнительной настройки в рабочей среде.
