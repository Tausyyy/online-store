import { createClient } from "redis";
import { createProductSalesCache } from "./cache.js";

export async function invalidateSalesCache(url) {
    const redis = createClient({
        url,
        disableOfflineQueue: true,
        socket: {
            connectTimeout: 1000,
            reconnectStrategy: false
        }
    });

    redis.on("error", err => {
        console.warn("[Redis]", err.message);
    });

    try {
        await redis.connect();

        const cache = createProductSalesCache({ redis });
        const deleted = await cache.invalidateProductSales();

        console.log(
            "[PASS] Кэш отчёта инвалидирован. Удалено ключей:",
            deleted
        );

        return true;
    } catch (error) {
        console.warn(
            "[WARN] Инвалидация Redis не выполнена:",
            error.message
        );

        return false;
    } finally {
        if (redis.isOpen) redis.destroy();
    }
}
