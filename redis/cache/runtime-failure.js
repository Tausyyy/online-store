import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { MongoClient } from "mongodb";
import { createClient } from "redis";
import { createProductSalesCache } from "./cache.js";
import { createCacheMetrics } from "./metrics.js";

const container = "online_store_lab8_redis_dev";

const mongo = new MongoClient(
    process.env.MONGODB_URI ||
    "mongodb://127.0.0.1:27017/online_store"
);

const redis = createClient({
    url: "redis://127.0.0.1:6379",
    disableOfflineQueue: true,
    socket: {
        connectTimeout: 1000,
        reconnectStrategy: retries =>
            Math.min(100 * (retries + 1), 1000)
    }
});

redis.on("error", err => {
    console.log("[Redis]", err.message);
});

async function waitFor(condition) {
    for (let i = 0; i < 100; i++) {
        if (condition()) return;
        await sleep(100);
    }

    throw new Error("Превышено время ожидания");
}

function docker(action) {
    execFileSync("docker", [action, container], {
        stdio: "inherit"
    });
}

let stopped = false;

try {
    await mongo.connect();
    await redis.connect();

    const cache = createCacheMetrics(
        createProductSalesCache({
            redis,
            db: mongo.db()
        })
    );

    await cache.invalidateProductSales();

    const first = await cache.getProductSales();
    const second = await cache.getProductSales();

    assert.equal(first.source, "miss");
    assert.equal(second.source, "hit");
    assert.deepEqual(first.report, second.report);

    console.log("[PASS] Штатная работа Redis");

    stopped = true;
    docker("stop");

    await waitFor(() => !redis.isReady);

    console.log("[PASS] Потеря соединения обнаружена");

    const fallback = await cache.getProductSales();

    assert.equal(fallback.source, "bypass");
    assert.deepEqual(fallback.report, first.report);

    console.log("[PASS] Отчёт получен из MongoDB");
    console.log("[PASS] Данные не повреждены");

    docker("start");
    stopped = false;

    await waitFor(() => redis.isReady);

    console.log("[PASS] Соединение восстановлено");

    await cache.invalidateProductSales();

    const recovered = await cache.getProductSales();
    const cached = await cache.getProductSales();

    assert.equal(recovered.source, "miss");
    assert.equal(cached.source, "hit");
    assert.deepEqual(cached.report, first.report);

    console.log("[PASS] Кэширование снова работает");

    const metrics = cache.snapshot();

    assert.equal(metrics.totalRequests, 5);
    assert.equal(metrics.hits, 2);
    assert.equal(metrics.misses, 2);
    assert.equal(metrics.bypasses, 1);
    assert.equal(metrics.errors, 0);

    console.table(metrics);

    console.log("[PASS] Все проверки отказа пройдены");
} finally {
    try {
        if (stopped) docker("start");
    } finally {
        if (redis.isOpen) redis.destroy();
        await mongo.close();
    }
}
