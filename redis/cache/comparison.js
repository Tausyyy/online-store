import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { MongoClient } from "mongodb";
import { createClient } from "redis";
import { createProductSalesCache } from "./cache.js";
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

const mongoTimes = [];
const redisTimes = [];

function average(values) {
    return values.reduce((a, b) => a + b, 0)
        / values.length;
}

try {
    await mongo.connect();
    await redis.connect();

    const db = mongo.db();

    const cache = createProductSalesCache({
        redis,
        db
    });

    await cache.invalidateProductSales();
    await cache.getProductSales();

    // Прогрев соединений
    for (let i = 0; i < 5; i++) {
        await readProductSales(db);
        await cache.getProductSales();
    }

    for (let i = 0; i < 100; i++) {
        let start = performance.now();

        const direct = await readProductSales(db);

        mongoTimes.push(performance.now() - start);

        start = performance.now();

        const cached = await cache.getProductSales();

        redisTimes.push(performance.now() - start);

        assert.equal(cached.source, "hit");
        assert.deepEqual(cached.report, direct);
    }

    const mongoAvg = average(mongoTimes);
    const redisAvg = average(redisTimes);

    console.table([
        {
            source: "MongoDB",
            requests: 100,
            averageMs: mongoAvg.toFixed(3)
        },
        {
            source: "Redis",
            requests: 100,
            averageMs: redisAvg.toFixed(3)
        }
    ]);

    console.log(
        "MongoDB / Redis:",
        (mongoAvg / redisAvg).toFixed(2)
    );

    console.log("[PASS] Все результаты совпадают");
    console.log("[PASS] Сравнение завершено");
} finally {
    if (redis.isOpen) redis.destroy();
    await mongo.close();
}
