import assert from "node:assert/strict";
import { MongoClient } from "mongodb";
import { createClient } from "redis";
import { createProductSalesCache } from "./cache.js";
import { createCacheMetrics } from "./metrics.js";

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

try {
    await mongo.connect();
    await redis.connect();

    const cache = createCacheMetrics(
        createProductSalesCache({
            redis,
            db: mongo.db()
        })
    );

    for (let cycle = 0; cycle < 10; cycle++) {
        await cache.invalidateProductSales();

        for (let request = 0; request < 10; request++) {
            await cache.getProductSales();
        }
    }

    const metrics = cache.snapshot();

    console.table(metrics);

    assert.equal(metrics.totalRequests, 100);
    assert.equal(metrics.hits, 90);
    assert.equal(metrics.misses, 10);
    assert.equal(metrics.hitRatePercent, 90);
    assert.equal(metrics.missRatePercent, 10);
    assert.equal(metrics.errors, 0);
    assert.equal(metrics.bypasses, 0);

    console.log("[PASS] Метрики рассчитаны корректно");
} finally {
    if (redis.isOpen) redis.destroy();
    await mongo.close();
}
