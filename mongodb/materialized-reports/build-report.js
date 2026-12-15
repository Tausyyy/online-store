import { MongoClient } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { salesPipeline } from './report-pipeline.js';
import { expectedSales, verifyReport } from './verify.js';

const URI = process.env.MONGODB_URI ??
  'mongodb://localhost:27017,localhost:27018,localhost:27019/online_store?replicaSet=rs0';
const DB = process.env.MONGODB_DB ?? 'online_store';
const TARGET = 'product_sales_summary';
const STAGING = `${TARGET}_build_${randomUUID().replaceAll('-', '')}`;

async function main() {
  const client = new MongoClient(URI);
  let db;
  let created = false;
  try {
    await client.connect();
    db = client.db(DB);
    // Не публикуем отчёт при отсутствии хотя бы одной исходной коллекции.
    for (const name of ['analytics_products', 'analytics_skus', 'analytics_orders', 'analytics_order_items']) {
      if (!(await db.listCollections({ name }, { nameOnly: true }).hasNext())) {
        throw new Error(`Нет коллекции ${name}: выполните import-analytics.js`);
      }
    }
    const calculatedAt = new Date();
    const expected = await expectedSales(db);
    await db.collection('analytics_skus').createIndex({ productId: 1 });
    await db.collection('analytics_order_items').createIndex({ skuId: 1 });
    const staging = await db.createCollection(STAGING);
    created = true;
    const runPipeline = () => db.collection('analytics_products')
      .aggregate(salesPipeline(STAGING, calculatedAt), { allowDiskUse: true }).toArray();
    await runPipeline();
    const stats = await verifyReport(staging, expected, calculatedAt);
    console.log('[PASS] Число групп, количество, сумма, число заказов и время сверены:', stats);
    if (process.argv.includes('--verify-repeat')) {
      await runPipeline();
      await verifyReport(staging, expected, calculatedAt);
      console.log('[PASS] Повторный $merge не создаёт дубликатов, значения совпадают');
    }
    await staging.createIndex({ totalRevenue: -1 });
    // Публикация полной версии одним переименованием в рамках той же БД.
    // Устаревшие группы не остаются; старый отчёт сохраняется до публикации.
    await staging.rename(TARGET, { dropTarget: true });
    created = false;
    console.log(`[PASS] Опубликован ${DB}.${TARGET}`);

    // Lab 8: инвалидация Redis после публикации отчёта.
    if (process.env.REDIS_URL) {
      try {
        const { invalidateSalesCache } =
          await import('../../redis/cache/invalidate.js');
        await invalidateSalesCache(process.env.REDIS_URL);
      } catch (error) {
        console.warn('[WARN] Ошибка инвалидации:', error.message);
      }
    }

    const sample = await db.collection(TARGET).find().sort({ totalRevenue: -1, _id: 1 }).limit(5).toArray();
    console.table(sample);
  } finally {
    if (created) {
      try { await db.collection(STAGING).drop(); }
      catch (error) { console.error('Не удалось удалить временную коллекцию:', error.message); }
    }
    await client.close();
  }
}

main().catch(error => { console.error('[FAIL]', error); process.exitCode = 1; });
