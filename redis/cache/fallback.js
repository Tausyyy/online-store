import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import { createClient } from "redis";
import { createProductSalesCache } from "./cache.js";
import { createCacheMetrics } from "./metrics.js";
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
    console.log("[Redis]", err.message);
});

try {
    await mongo.connect();

    let unavailable = false;

    try {
        await redis.connect();
    } catch {
        unavailable = true;
        console.log("[PASS] Redis недоступен");
    }

    assert.equal(unavailable, true,
        "Перед тестом необходимо остановить Redis");

    const db = mongo.db();

    const expected = await readProductSales(db);

    const cache = createCacheMetrics(
        createProductSalesCache({ redis, db })
    );

    const result = await cache.getProductSales();

    assert.equal(result.source, "bypass");
    assert.equal(result.report.rows.length, 20);
    assert.deepEqual(result.report, expected);

    console.log("[PASS] Выполнен обход Redis");
    console.log("[PASS] Отчёт получен напрямую из MongoDB");
    console.log("[PASS] Данные совпадают с источником");

    const metrics = cache.snapshot();

    assert.equal(metrics.bypasses, 1);
    assert.equal(metrics.errors, 0);

    console.table(metrics);

    console.log("[PASS] Работа при отказе Redis подтверждена");
} finally {
    if (redis.isOpen) redis.destroy();
    await mongo.close();
}
