
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { createClient } from 'redis';
import { createCartService } from './cart.js';
import { readFile } from 'node:fs/promises';

const { Pool } = pg;

const pool = new Pool({
  host: '127.0.0.1',
  port: 5433,
  user: 'postgres',
  password: 'postgres',
  database: 'online_store'
});

const redis = createClient({
  url: 'redis://127.0.0.1:6379'
});

redis.on('error', error => {
  console.error('Redis error:', error.message);
});

let customerId;
let skuId;

let cartId;
let categoryId;
let productId;
let testSkuId;
let redisConnected = false;

let hashKey;
let sortedSetKey;
let luaScript;

const service = createCartService({ pool, redis });

before(async () => {
  await redis.connect();
  redisConnected = true;

  const customerResult = await pool.query(
    `INSERT INTO customers (email, password_hash)
     VALUES ($1, $2)
     RETURNING customer_id`,
    [`cart-test-${Date.now()}@example.com`, 'test-hash']
  );

  customerId = Number(customerResult.rows[0].customer_id);

  const categoryResult = await pool.query(
    `INSERT INTO categories (name, description)
     VALUES ($1, $2)
     RETURNING category_id`,
    [`Cart Test Category ${Date.now()}`, 'Test category']
  );

  categoryId = Number(categoryResult.rows[0].category_id);

  const productResult = await pool.query(
    `INSERT INTO products (category_id, name, publication_status)
     VALUES ($1, $2, 'published')
     RETURNING product_id`,
    [categoryId, 'Cart Test Product']
  );

  productId = Number(productResult.rows[0].product_id);

  const skuResult = await pool.query(
    `INSERT INTO sku (
       product_id,
       article,
       size,
       color,
       price,
       stock_quantity,
       status
     )
     VALUES ($1, $2, $3, $4, $5, $6, 'on_sale')
     RETURNING sku_id`,
    [productId, `CART-TEST-${Date.now()}`, 'M', 'Black', 100, 10]
  );

  testSkuId = Number(skuResult.rows[0].sku_id);
  skuId = testSkuId;

  const result = await pool.query(
    `INSERT INTO carts (
       customer_id,
       status,
       created_at,
       expires_at
     )
     VALUES (
       $1,
       'active',
       CURRENT_TIMESTAMP,
       CURRENT_TIMESTAMP + INTERVAL '7 days'
     )
     RETURNING cart_id`,
    [customerId]
  );

  cartId = Number(result.rows[0].cart_id);

  const tag = `{${cartId}}`;

  hashKey = `store:v1:cart:${tag}:data`;
  sortedSetKey = `store:v1:cart:${tag}:items`;

  luaScript = await readFile(
    new URL('./cart.lua', import.meta.url),
    'utf8'
  );
});

after(async () => {
  try {
    if (cartId && redisConnected) {
      await redis.del([hashKey, sortedSetKey]);
    }

          if (cartId) {
        await pool.query(
          'DELETE FROM cart_items WHERE cart_id = $1',
          [cartId]
        );
        await pool.query(
          'DELETE FROM carts WHERE cart_id = $1',
          [cartId]
        );
      }

      if (testSkuId) {
        await pool.query(
          'DELETE FROM sku WHERE sku_id = $1',
          [testSkuId]
        );
      }

      if (productId) {
        await pool.query(
          'DELETE FROM products WHERE product_id = $1',
          [productId]
        );
      }

      if (categoryId) {
        await pool.query(
          'DELETE FROM categories WHERE category_id = $1',
          [categoryId]
        );
      }

      if (customerId) {
        await pool.query(
          'DELETE FROM customers WHERE customer_id = $1',
          [customerId]
        );
      }
    
  } finally {
    if (redis.isOpen) {
      await redis.quit().catch(() => {});
    }

    await pool.end();
  }
});

test('cart lifecycle, restoration and Lua atomicity', async () => {
  const initial = await service.getCart(cartId, customerId);

  assert.equal(initial.source, 'postgres');
  assert.equal(initial.cart.items.length, 0);
  assert.equal(initial.redisSynced, true);

  const added = await service.addItem(
    cartId,
    customerId,
    skuId,
    2
  );

  assert.equal(added.cart.items.length, 1);
  assert.equal(added.cart.items[0].quantity, 2);
  assert.equal(added.cart.rev, 1);

  const hash = await redis.hGetAll(hashKey);

  const sortedItems = await redis.zRangeWithScores(
    sortedSetKey,
    0,
    -1
  );

  assert.equal(Number(hash.rev), added.cart.rev);
  assert.equal(sortedItems.length, 1);
  assert.equal(sortedItems[0].value, String(skuId));
  assert.equal(Number(sortedItems[0].score), 2);

  const hashTtl = await redis.pTTL(hashKey);
  const sortedSetTtl = await redis.pTTL(sortedSetKey);

  const expectedTtl =
    Date.parse(added.cart.expiresAt) - Date.now();

  assert.ok(hashTtl > 0);
  assert.ok(sortedSetTtl > 0);
  assert.ok(Math.abs(hashTtl - expectedTtl) < 2000);
  assert.ok(Math.abs(sortedSetTtl - expectedTtl) < 2000);

  await Promise.all([
    service.addItem(cartId, customerId, skuId, 1),
    service.addItem(cartId, customerId, skuId, 1)
  ]);

  const afterConcurrent = await service.getCart(
    cartId,
    customerId
  );

  assert.equal(afterConcurrent.cart.items[0].quantity, 4);
  assert.equal(afterConcurrent.cart.rev, 3);

  const updated = await service.setItemQuantity(
    cartId,
    customerId,
    skuId,
    5
  );

  assert.equal(updated.cart.items[0].quantity, 5);
  assert.equal(updated.cart.rev, 4);

  await redis.del([hashKey, sortedSetKey]);

  const restored = await service.getCart(cartId, customerId);

  assert.equal(restored.source, 'postgres');
  assert.equal(restored.redisSynced, true);
  assert.equal(restored.cart.items[0].quantity, 5);

  const restoredHash = await redis.hGetAll(hashKey);

  const restoredSortedItems = await redis.zRangeWithScores(
    sortedSetKey,
    0,
    -1
  );

  assert.equal(Number(restoredHash.rev), restored.cart.rev);
  assert.equal(restoredSortedItems.length, 1);
  assert.equal(Number(restoredSortedItems[0].score), 5);

  const staleResult = await redis.eval(luaScript, {
    keys: [hashKey, sortedSetKey],
    arguments: [
      String(restored.cart.rev - 1),
      String(customerId),
      restored.cart.createdAt,
      String(Date.parse(restored.cart.expiresAt)),
      String(Date.now()),
      JSON.stringify([])
    ]
  });

  assert.equal(staleResult, 0);

  const afterStaleSnapshot = await redis.hGetAll(hashKey);

  assert.equal(
    Number(afterStaleSnapshot.rev),
    restored.cart.rev
  );

  const removed = await service.removeItem(
    cartId,
    customerId,
    skuId
  );

  assert.equal(removed.cart.items.length, 0);
  assert.equal(removed.cart.rev, 5);

  const databaseResult = await pool.query(
    `SELECT
       c.rev,
       COUNT(ci.cart_item_id)::INTEGER AS item_count
     FROM carts c
     LEFT JOIN cart_items ci ON ci.cart_id = c.cart_id
     WHERE c.cart_id = $1
     GROUP BY c.cart_id`,
    [cartId]
  );

  assert.equal(Number(databaseResult.rows[0].rev), 5);
  assert.equal(databaseResult.rows[0].item_count, 0);
});

test('cart operations remain available when Redis is unavailable', async () => {
  const unavailableRedis = {
    eval: async () => {
      throw new Error('Redis unavailable');
    },
    hGetAll: async () => {
      throw new Error('Redis unavailable');
    },
    zRangeWithScores: async () => {
      throw new Error('Redis unavailable');
    },
    del: async () => {
      throw new Error('Redis unavailable');
    }
  };

  const fallbackService = createCartService({
    pool,
    redis: unavailableRedis
  });

  const result = await fallbackService.addItem(
    cartId,
    customerId,
    skuId,
    3
  );

  assert.equal(result.redisSynced, false);
  assert.equal(result.source, 'postgres');
  assert.equal(result.cart.items[0].quantity, 3);

  const databaseResult = await pool.query(
    `SELECT quantity
     FROM cart_items
     WHERE cart_id = $1 AND sku_id = $2`,
    [cartId, skuId]
  );

  assert.equal(Number(databaseResult.rows[0].quantity), 3);

  const restored = await service.getCart(cartId, customerId);

  assert.equal(restored.source, 'postgres');
  assert.equal(restored.redisSynced, true);
  assert.equal(restored.cart.items[0].quantity, 3);
});

test('expired cart cannot be restored', async () => {
  await pool.query(
    `UPDATE carts
     SET expires_at = CURRENT_TIMESTAMP - INTERVAL '1 minute'
     WHERE cart_id = $1`,
    [cartId]
  );

  await assert.rejects(
    service.getCart(cartId, customerId),
    { message: 'Cart has expired' }
  );

  const result = await pool.query(
    `SELECT status
     FROM carts
     WHERE cart_id = $1`,
    [cartId]
  );

  assert.equal(result.rows[0].status, 'expired');

  const hash = await redis.hGetAll(hashKey);

  assert.equal(Object.keys(hash).length, 0);
});
