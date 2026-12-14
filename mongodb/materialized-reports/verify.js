import assert from 'node:assert/strict';

// Независимый контроль: не повторяем aggregation pipeline, а считаем в JS по исходным данным.
export async function expectedSales(db) {
  const expected = new Map();
  const bySku = new Map();
  const orders = new Set();
  const productIds = new Map();
  for await (const p of db.collection('analytics_products').find()) {
    assert.equal(typeof p.productId, 'string', 'Некорректный productId');
    assert(!expected.has(p.productId), 'Дубликат productId в источнике');
    productIds.set(p._id, p.productId);
    expected.set(p.productId, { productName: p.name, quantity: 0, revenue: 0, orders: new Set() });
  }
  assert(expected.size > 0, 'Нет товаров: сначала выполните импорт участника №1');
  for await (const s of db.collection('analytics_skus').find()) {
    assert(productIds.has(s.productId), `SKU ${s.skuId}: отсутствует товар`);
    assert(!bySku.has(s.skuId), `Дубликат SKU ${s.skuId}`);
    bySku.set(s.skuId, productIds.get(s.productId));
  }
  for await (const o of db.collection('analytics_orders').find()) orders.add(o.orderId);
  for await (const item of db.collection('analytics_order_items').find()) {
    assert(bySku.has(item.skuId), `Позиция ${item._id}: отсутствует SKU`);
    assert(orders.has(item.orderId), `Позиция ${item._id}: отсутствует заказ`);
    assert(Number.isSafeInteger(item.quantity) && item.quantity > 0, 'Некорректное количество');
    assert(Number.isFinite(item.fixedPrice) && item.fixedPrice >= 0, 'Некорректная цена');
    const row = expected.get(bySku.get(item.skuId));
    row.quantity += item.quantity;
    row.revenue += item.quantity * item.fixedPrice;
    row.orders.add(item.orderId);
  }
  return expected;
}

export async function verifyReport(collection, expected, calculatedAt) {
  const seen = new Set();
  let totalQuantity = 0;
  let totalRevenue = 0;
  for await (const row of collection.find()) {
    const control = expected.get(row._id);
    assert(control, `Лишняя группа: ${row._id}`);
    assert(!seen.has(row._id), `Дубликат: ${row._id}`);
    seen.add(row._id);
    assert.equal(row.productId, row._id);
    assert.equal(row.productName, control.productName);
    assert.equal(row.totalQuantity, control.quantity, `Количество: ${row._id}`);
    assert.equal(row.orderCount, control.orders.size, `Заказы: ${row._id}`);
    assert(Math.abs(row.totalRevenue - control.revenue) <= 0.005001, `Сумма: ${row._id}`);
    assert.equal(row.calculatedAt.getTime(), calculatedAt.getTime());
    totalQuantity += row.totalQuantity;
    totalRevenue += row.totalRevenue;
  }
  assert.equal(seen.size, expected.size, 'Число групп не совпадает');
  return { groups: seen.size, totalQuantity, totalRevenue: Number(totalRevenue.toFixed(2)), calculatedAt };
}
