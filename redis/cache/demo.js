import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import { createClient } from "redis";
import { createProductSalesCache, DATA_KEY } from "./cache.js";
import { readProductSales } from "./report.js";

const mongo = new MongoClient(
    process.env.MONGODB_URI ||
    "mongodb://127.0.0.1:27017/online_store"
);

const redis = createClient({
    url: process.env.REDIS_URL ||
        "redis://127.0.0.1:6379",
    disableOfflineQueue: true,
    socket: {
        connectTimeout: 1000,
        reconnectStrategy: false
    }
});

redis.on("error", err => {
    console.error("[Redis]", err.message);
});

let mongoReads = 0;

try {
    await mongo.connect();
    await redis.connect();

    const db = mongo.db();

    const cache = createProductSalesCache({
        redis,
        db,
        loadReport: async () => {
            mongoReads++;
            return readProductSales(db);
        }
    });

    await cache.invalidateProductSales();

    // Проверка Cache Miss
    const first = await cache.getProductSales();

    assert.equal(first.source, "miss");
    assert.equal(first.report.rows.length, 20);
    assert.equal(mongoReads, 1);

    console.log("[PASS] Cache Miss: отчёт получен из MongoDB");

    // Проверка Cache Hit
    const second = await cache.getProductSales();

    assert.equal(second.source, "hit");
    assert.deepEqual(first.report, second.report);
    assert.equal(mongoReads, 1);

    console.log("[PASS] Cache Hit: отчёт получен из Redis");
    console.log("[PASS] Повторного обращения к MongoDB нет");

    // Проверка сериализации
    const raw = await redis.get(DATA_KEY);

    assert.deepEqual(JSON.parse(raw), first.report);

    console.log("[PASS] Сериализация JSON корректна");

    // Проверка TTL
    const ttl = await redis.ttl(DATA_KEY);

    assert.ok(ttl > 0 && ttl <= 60);

    console.log("[PASS] TTL:", ttl, "сек.");

    // Проверка инвалидации
    await cache.invalidateProductSales();

    assert.equal(await redis.exists(DATA_KEY), 0);

    console.log("[PASS] Инвалидация: ключ удалён");

    // Повторное заполнение кэша
    const third = await cache.getProductSales();

    assert.equal(third.source, "miss");
    assert.equal(mongoReads, 2);

    console.log("[PASS] После инвалидации выполнен Cache Miss");

    console.log("\nВсего запросов отчёта: 3");
    console.log("Обращений к MongoDB:", mongoReads);
    console.log("\nВсе проверки пройдены");
} finally {
    if (redis.isOpen) {
        redis.destroy();
    }

    await mongo.close();
}
