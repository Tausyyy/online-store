import { performance } from "node:perf_hooks";

export function createCacheMetrics(cache) {
    const stats = {
        hit: 0,
        miss: 0,
        bypass: 0,
        errors: 0
    };

    const durations = {
        hit: [],
        miss: [],
        bypass: []
    };

    async function getProductSales() {
        const startedAt = performance.now();

        try {
            const result = await cache.getProductSales();
            const elapsed = performance.now() - startedAt;

            stats[result.source]++;
            durations[result.source].push(elapsed);

            return result;
        } catch (error) {
            stats.errors++;
            throw error;
        }
    }

    function average(values) {
        if (values.length === 0) return null;

        return Number((
            values.reduce((sum, value) => sum + value, 0)
            / values.length
        ).toFixed(3));
    }

    function snapshot() {
        const cacheRequests = stats.hit + stats.miss;

        const percent = value => cacheRequests === 0
            ? 0
            : Number((value / cacheRequests * 100).toFixed(2));

        return {
            totalRequests: cacheRequests + stats.bypass + stats.errors,
            hits: stats.hit,
            misses: stats.miss,
            bypasses: stats.bypass,
            errors: stats.errors,
            hitRatePercent: percent(stats.hit),
            missRatePercent: percent(stats.miss),
            averageHitMs: average(durations.hit),
            averageMissMs: average(durations.miss),
            averageBypassMs: average(durations.bypass)
        };
    }

    return {
        getProductSales,
        invalidateProductSales: cache.invalidateProductSales,
        snapshot
    };
}
