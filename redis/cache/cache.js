import { randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { readProductSales, getCacheTtl } from "./report.js";

export const DATA_KEY = "store:v1:sales:{top20}:data";
export const LOCK_KEY = "store:v1:sales:{top20}:lock";
export const LOCK_TTL = 5;

const PUBLISH_SCRIPT = `
    if redis.call("GET", KEYS[2]) == ARGV[1] then
        redis.call("SET", KEYS[1], ARGV[2], "EX", ARGV[3])
        redis.call("DEL", KEYS[2])
        return 1
    end
    return 0
`;

const RELEASE_SCRIPT = `
    if redis.call("GET", KEYS[1]) == ARGV[1] then
        return redis.call("DEL", KEYS[1])
    end
    return 0
`;

async function redisCall(redis, operation) {
    if (!redis.isReady) {
        throw new Error("Redis unavailable");
    }

    let timer;

    try {
        return await Promise.race([
            operation(),
            new Promise((_, reject) => {
                timer = setTimeout(() => {
                    reject(new Error("Redis timeout"));
                }, 500);
            })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

export function createProductSalesCache({
    redis,
    db,
    loadReport = () => readProductSales(db)
}) {
    let pendingRead = null;

    async function readSource() {
        if (!pendingRead) {
            pendingRead = Promise.resolve()
                .then(loadReport)
                .finally(() => {
                    pendingRead = null;
                });
        }

        return pendingRead;
    }

    async function tryRedis(operation) {
        try {
            return await redisCall(redis, operation);
        } catch {
            return undefined;
        }
    }

    async function getCached() {
        const raw = await tryRedis(
            () => redis.get(DATA_KEY)
        );

        if (raw === undefined || raw === null) {
            return raw;
        }

        try {
            const report = JSON.parse(raw);

            if (
                !Array.isArray(report.rows) ||
                getCacheTtl(report) <= 0
            ) {
                return null;
            }

            return report;
        } catch {
            return null;
        }
    }

    async function getProductSales() {
        const cached = await getCached();

        if (cached) {
            return { report: cached, source: "hit" };
        }

        if (cached === undefined) {
            return {
                report: await readSource(),
                source: "bypass"
            };
        }

        const token = randomBytes(16).toString("hex");

        const acquired = await tryRedis(() =>
            redis.set(LOCK_KEY, token, {
                NX: true,
                EX: LOCK_TTL
            })
        );

        if (acquired === undefined) {
            return {
                report: await readSource(),
                source: "bypass"
            };
        }

        if (acquired === "OK") {
            try {
                const secondCheck = await getCached();

                if (secondCheck) {
                    return {
                        report: secondCheck,
                        source: "hit"
                    };
                }

                const report = await readSource();
                const ttl = getCacheTtl(report);

                if (ttl > 0) {
                    await tryRedis(() =>
                        redis.eval(PUBLISH_SCRIPT, {
                            keys: [DATA_KEY, LOCK_KEY],
                            arguments: [
                                token,
                                JSON.stringify(report),
                                String(ttl)
                            ]
                        })
                    );
                }

                return { report, source: "miss" };
            } finally {
                await tryRedis(() =>
                    redis.eval(RELEASE_SCRIPT, {
                        keys: [LOCK_KEY],
                        arguments: [token]
                    })
                );
            }
        }

        for (let attempt = 0; attempt < 3; attempt++) {
            await sleep(50 + Math.floor(Math.random() * 101));

            const cached = await getCached();

            if (cached) {
                return { report: cached, source: "hit" };
            }

            if (cached === undefined) {
                return {
                    report: await readSource(),
                    source: "bypass"
                };
            }
        }

        return {
            report: await readSource(),
            source: "miss"
        };
    }

    async function invalidateProductSales() {
        return redisCall(redis, () =>
            redis.del([DATA_KEY, LOCK_KEY])
        );
    }

    return {
        getProductSales,
        invalidateProductSales
    };
}
