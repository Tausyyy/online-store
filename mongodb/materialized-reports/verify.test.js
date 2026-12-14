import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedSales, verifyReport } from './verify.js';
import { salesPipeline } from './report-pipeline.js';

const at = new Date('2026-01-01T00:00:00Z');
const source = {
  analytics_products: [{ _id: 1, productId: '1', name: 'A' }, { _id: 2, productId: '2', name: 'B' }],
  analytics_skus: [{ skuId: 10, productId: 1 }, { skuId: 11, productId: 1 }],
  analytics_orders: [{ orderId: 5 }, { orderId: 6 }],
  analytics_order_items: [
    { skuId: 10, orderId: 5, quantity: 2, fixedPrice: 10 },
    { skuId: 11, orderId: 5, quantity: 1, fixedPrice: 5 },
    { skuId: 10, orderId: 6, quantity: 1, fixedPrice: 10 }
  ]
};
const collection = rows => ({ find: () => rows });
const db = { collection: name => collection(source[name]) };
const rows = [
  { _id: '1', productId: '1', productName: 'A', totalQuantity: 4, totalRevenue: 35, orderCount: 2, calculatedAt: at },
  { _id: '2', productId: '2', productName: 'B', totalQuantity: 0, totalRevenue: 0, orderCount: 0, calculatedAt: at }
];

test('Контроль учитывает товары без продаж и уникальные заказы', async () => {
  const expected = await expectedSales(db);
  const stats = await verifyReport(collection(rows), expected, at);
  assert.equal(stats.groups, 2);
  assert.equal(stats.totalRevenue, 35);
});
test('Контроль отклоняет неверную сумму и пропущенную группу', async () => {
  const expected = await expectedSales(db);
  await assert.rejects(verifyReport(collection([{ ...rows[0], totalRevenue: 30 }, rows[1]]), expected, at), /Сумма/);
  await assert.rejects(verifyReport(collection([rows[0]]), expected, at), /Число групп/);
});
test('Повтор группы отклоняется', async () => {
  const expected = await expectedSales(db);
  await assert.rejects(verifyReport(collection([...rows, rows[0]]), expected, at), /Дубликат/);
});
test('Pipeline завершает вычисления через $merge с replace', () => {
  assert.deepEqual(salesPipeline('staging', at).at(-1), {
    $merge: { into: 'staging', on: '_id', whenMatched: 'replace', whenNotMatched: 'insert' }
  });
});
