import test from "node:test";
import assert from "node:assert/strict";

import {
    createProductSalesCache,
    DATA_KEY
} from "./cache.js";

import {
    getCacheTtl,
    MAX_REPORT_AGE_MS
} from "./report.js";

import { createCacheMetrics } from "./metrics.js";

function makeReport(age = 0) {
    return {
        calculatedAt: new Date(
            Date.now() - age
        ).toISOString(),
        rows: [
            {
                productId: "114",
                productName: "Test product",
                totalQuantity: 10,
                totalRevenue: "5000.00",
                orderCount: 5
            }
        ]
    };
}

test("TTL свежего отчёта равен 60 секундам", () => {
    assert.equal(getCacheTtl(makeReport()), 60);
});

test("TTL ограничивается оставшимся сроком актуальности", () => {
    const now = Date.now();

    const report = {
        calculatedAt: new Date(
            now - MAX_REPORT_AGE_MS + 30_000
        ).toISOString()
    };

    assert.equal(getCacheTtl(report, now), 30);
});

test("TTL устаревшего отчёта равен нулю", () => {
    assert.equal(
        getCacheTtl(makeReport(MAX_REPORT_AGE_MS)),
        0
    );
});

test("Некорректная дата отчёта отклоняется", () => {
    assert.equal(
        getCacheTtl({ calculatedAt: "invalid" }),
        0
    );
});

test("Cache Hit не обращается к MongoDB", async () => {
    const report = makeReport();

    const redis = {
        isReady: true,
        get: async key => {
            assert.equal(key, DATA_KEY);
            return JSON.stringify(report);
        }
    };

    const cache = createProductSalesCache({
        redis,
        loadReport: async () => {
            assert.fail("MongoDB не должна вызываться");
        }
    });

    const result = await cache.getProductSales();

    assert.equal(result.source, "hit");
    assert.deepEqual(result.report, report);
});

test("Недоступный Redis приводит к Bypass", async () => {
    const report = makeReport();

    const cache = createProductSalesCache({
        redis: { isReady: false },
        loadReport: async () => report
    });

    const result = await cache.getProductSales();

    assert.equal(result.source, "bypass");
    assert.deepEqual(result.report, report);
});

test("Ошибка команды Redis приводит к Bypass", async () => {
    const report = makeReport();

    const cache = createProductSalesCache({
        redis: {
            isReady: true,
            get: async () => {
                throw new Error("Redis connection lost");
            }
        },
        loadReport: async () => report
    });

    const result = await cache.getProductSales();

    assert.equal(result.source, "bypass");
    assert.deepEqual(result.report, report);
});

test("Одновременные запросы объединяют чтение источника", async () => {
    let reads = 0;

    const cache = createProductSalesCache({
        redis: { isReady: false },
        loadReport: async () => {
            reads++;
            return makeReport();
        }
    });

    const results = await Promise.all(
        Array.from(
            { length: 10 },
            () => cache.getProductSales()
        )
    );

    assert.equal(results.length, 10);
    assert.equal(reads, 1);
});

test("Ошибка MongoDB передаётся вызывающему коду", async () => {
    const cache = createProductSalesCache({
        redis: { isReady: false },
        loadReport: async () => {
            throw new Error("MongoDB unavailable");
        }
    });

    await assert.rejects(
        cache.getProductSales(),
        /MongoDB unavailable/
    );
});

test("Метрики Hit, Miss и Bypass рассчитываются правильно", async () => {
    const sources = [
        "hit", "hit", "hit", "miss", "bypass"
    ];

    const metrics = createCacheMetrics({
        getProductSales: async () => ({
            source: sources.shift(),
            report: makeReport()
        })
    });

    for (let i = 0; i < 5; i++) {
        await metrics.getProductSales();
    }

    const result = metrics.snapshot();

    assert.equal(result.totalRequests, 5);
    assert.equal(result.hits, 3);
    assert.equal(result.misses, 1);
    assert.equal(result.bypasses, 1);
    assert.equal(result.hitRatePercent, 75);
    assert.equal(result.missRatePercent, 25);
    assert.equal(result.errors, 0);
});

test("Метрики учитывают ошибки", async () => {
    const metrics = createCacheMetrics({
        getProductSales: async () => {
            throw new Error("Database unavailable");
        }
    });

    await assert.rejects(metrics.getProductSales());

    assert.equal(metrics.snapshot().errors, 1);
    assert.equal(metrics.snapshot().totalRequests, 1);
});
