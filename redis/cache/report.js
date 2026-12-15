export const MAX_REPORT_AGE_MS = 600_000;
export const MAX_CACHE_TTL = 60;

export class ReportUnavailableError extends Error {
    constructor(message) {
        super(message);
        this.code = "REPORT_UNAVAILABLE";
        this.status = 503;
    }
}

export function getCacheTtl(report, now = Date.now()) {
    const calculatedAt = Date.parse(report.calculatedAt);

    if (!Number.isFinite(calculatedAt)) {
        return 0;
    }

    const remaining = Math.floor(
        (calculatedAt + MAX_REPORT_AGE_MS - now) / 1000
    );

    return Math.max(0, Math.min(MAX_CACHE_TTL, remaining));
}

export async function readProductSales(db) {
    const documents = await db
        .collection("product_sales_summary")
        .find({}, {
            projection: {
                _id: 0,
                productId: 1,
                productName: 1,
                totalQuantity: 1,
                totalRevenue: 1,
                orderCount: 1,
                calculatedAt: 1
            }
        })
        .sort({ totalRevenue: -1, _id: 1 })
        .limit(20)
        .toArray();

    if (documents.length === 0) {
        throw new ReportUnavailableError(
            "Материализованный отчёт отсутствует"
        );
    }

    const timestamp = new Date(
        documents[0].calculatedAt
    ).getTime();

    if (
        !Number.isFinite(timestamp) ||
        Date.now() - timestamp >= MAX_REPORT_AGE_MS
    ) {
        throw new ReportUnavailableError(
            "Отчёт устарел. Требуется пересчёт"
        );
    }

    if (documents.some(
        doc => new Date(doc.calculatedAt).getTime() !== timestamp
    )) {
        throw new ReportUnavailableError(
            "Обнаружены разные версии отчёта"
        );
    }

    return {
        calculatedAt: new Date(timestamp).toISOString(),
        rows: documents.map(doc => ({
            productId: String(doc.productId),
            productName: doc.productName,
            totalQuantity: doc.totalQuantity,
            totalRevenue: Number(doc.totalRevenue).toFixed(2),
            orderCount: doc.orderCount
        }))
    };
}
