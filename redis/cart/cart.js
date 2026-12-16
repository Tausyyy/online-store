
import { readFile } from 'node:fs/promises';

const luaScript = await readFile(new URL('./cart.lua', import.meta.url), 'utf8');

function getKeys(cartId) {
  const tag = `{${cartId}}`;

  return {
    hash: `store:v1:cart:${tag}:data`,
    sortedSet: `store:v1:cart:${tag}:items`
  };
}

function getExpirySql() {
  return `
    FLOOR(
      EXTRACT(
        EPOCH FROM LEAST(
          COALESCE(expires_at, created_at + INTERVAL '7 days'),
          created_at + INTERVAL '7 days'
        )
      ) * 1000
    )::BIGINT AS effective_expires_at_ms
  `;
}

function validateQuantity(quantity) {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new Error('Quantity must be a positive integer');
  }
}

function normalizeHeader(row) {
  return {
    cartId: Number(row.cart_id),
    customerId: Number(row.customer_id),
    status: row.status,
    rev: Number(row.rev),
    createdAt: new Date(row.created_at).toISOString(),
    expiresAtMs: Number(row.effective_expires_at_ms)
  };
}

async function loadItems(queryable, cartId) {
  const result = await queryable.query(
    `SELECT
       ci.sku_id,
       s.article,
       s.size,
       s.color,
       s.price::TEXT AS price,
       p.name AS product_name,
       ci.quantity
     FROM cart_items ci
     JOIN sku s ON s.sku_id = ci.sku_id
     JOIN products p ON p.product_id = s.product_id
     WHERE ci.cart_id = $1
     ORDER BY ci.sku_id`,
    [cartId]
  );

  return result.rows.map(row => ({
    skuId: Number(row.sku_id),
    article: row.article,
    size: row.size,
    color: row.color,
    price: row.price,
    productName: row.product_name,
    quantity: Number(row.quantity)
  }));
}

async function loadHeader(queryable, cartId, customerId) {
  const result = await queryable.query(
    `SELECT
       cart_id,
       customer_id,
       status,
       rev,
       created_at,
       ${getExpirySql()}
     FROM carts
     WHERE cart_id = $1 AND customer_id = $2`,
    [cartId, customerId]
  );

  if (result.rowCount === 0) {
    throw new Error('Cart not found');
  }

  return normalizeHeader(result.rows[0]);
}

async function publishSnapshot(redis, header, items) {
  const keys = getKeys(header.cartId);

  try {
    const result = await redis.eval(luaScript, {
      keys: [keys.hash, keys.sortedSet],
      arguments: [
        String(header.rev),
        String(header.customerId),
        header.createdAt,
        String(header.expiresAtMs),
        String(Date.now()),
        JSON.stringify(items)
      ]
    });

    return result === 1;
  } catch {
    return false;
  }
}

async function deleteRedisCart(redis, cartId) {
  const keys = getKeys(cartId);

  try {
    await redis.del([keys.hash, keys.sortedSet]);
    return true;
  } catch {
    return false;
  }
}

async function readCachedCart(redis, header) {
  const keys = getKeys(header.cartId);

  try {
    const data = await redis.hGetAll(keys.hash);

    if (!data || Object.keys(data).length === 0) {
      return null;
    }

    if (
      Number(data.rev) !== header.rev ||
      Number(data.customerId) !== header.customerId
    ) {
      return null;
    }

    const sortedItems = await redis.zRangeWithScores(
      keys.sortedSet,
      0,
      -1
    );

    const items = Object.entries(data)
      .filter(([key]) => key.startsWith('item:'))
      .map(([, value]) => JSON.parse(value))
      .sort((a, b) => a.skuId - b.skuId);

    if (sortedItems.length !== items.length) {
      return null;
    }

    const scoresMatch = sortedItems.every(entry => {
      const item = items.find(
        current => String(current.skuId) === entry.value
      );

      return item && Number(entry.score) === item.quantity;
    });

    if (!scoresMatch) {
      return null;
    }

    return items;
  } catch {
    return null;
  }
}

function createResult(header, items, source, redisSynced) {
  return {
    cart: {
      cartId: header.cartId,
      customerId: header.customerId,
      status: header.status,
      rev: header.rev,
      createdAt: header.createdAt,
      expiresAt: new Date(header.expiresAtMs).toISOString(),
      items
    },
    source,
    redisSynced
  };
}

export function createCartService({ pool, redis }) {
  async function mutateCart(cartId, customerId, operation) {
    const client = await pool.connect();
    let committed = false;

    try {
      await client.query('BEGIN');

      const result = await client.query(
        `SELECT
           cart_id,
           customer_id,
           status,
           rev,
           created_at,
           ${getExpirySql()}
         FROM carts
         WHERE cart_id = $1 AND customer_id = $2
         FOR UPDATE`,
        [cartId, customerId]
      );

      if (result.rowCount === 0) {
        throw new Error('Cart not found');
      }

      let header = normalizeHeader(result.rows[0]);

      if (header.status !== 'active') {
        throw new Error('Cart is not active');
      }

      if (header.expiresAtMs <= Date.now()) {
        await client.query(
          `UPDATE carts
           SET status = 'expired', rev = rev + 1
           WHERE cart_id = $1`,
          [cartId]
        );

        await client.query('COMMIT');
        committed = true;

        await deleteRedisCart(redis, cartId);

        throw new Error('Cart has expired');
      }

      await operation(client);

      await client.query(
        'UPDATE carts SET rev = rev + 1 WHERE cart_id = $1',
        [cartId]
      );

      header = await loadHeader(client, cartId, customerId);
      const items = await loadItems(client, cartId);

      await client.query('COMMIT');
      committed = true;

      const redisSynced = await publishSnapshot(redis, header, items);

      return createResult(header, items, 'postgres', redisSynced);
    } catch (error) {
      if (!committed) {
        await client.query('ROLLBACK');
      }

      throw error;
    } finally {
      client.release();
    }
  }

  async function getCart(cartId, customerId) {
    const client = await pool.connect();
    let committed = false;

    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');

      const header = await loadHeader(client, cartId, customerId);

      if (header.status !== 'active') {
        throw new Error('Cart is not active');
      }

      if (header.expiresAtMs <= Date.now()) {
        await client.query(
          `UPDATE carts
           SET status = 'expired', rev = rev + 1
           WHERE cart_id = $1 AND status = 'active'`,
          [cartId]
        );

        await client.query('COMMIT');
        committed = true;

        await deleteRedisCart(redis, cartId);

        throw new Error('Cart has expired');
      }

      const cachedItems = await readCachedCart(redis, header);

      if (cachedItems !== null) {
        await client.query('COMMIT');
        committed = true;

        return createResult(header, cachedItems, 'redis', true);
      }

      const items = await loadItems(client, cartId);

      await client.query('COMMIT');
      committed = true;

      const redisSynced = await publishSnapshot(redis, header, items);

      return createResult(header, items, 'postgres', redisSynced);
    } catch (error) {
      if (!committed) {
        await client.query('ROLLBACK');
      }

      throw error;
    } finally {
      client.release();
    }
  }

  async function addItem(cartId, customerId, skuId, quantity) {
    validateQuantity(quantity);

    return mutateCart(cartId, customerId, async client => {
      const skuResult = await client.query(
        `SELECT sku_id
         FROM sku
         WHERE sku_id = $1 AND status = 'on_sale'`,
        [skuId]
      );

      if (skuResult.rowCount === 0) {
        throw new Error('SKU is not available for sale');
      }

      await client.query(
        `INSERT INTO cart_items (cart_id, sku_id, quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (cart_id, sku_id)
         DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
        [cartId, skuId, quantity]
      );
    });
  }

  async function setItemQuantity(cartId, customerId, skuId, quantity) {
    validateQuantity(quantity);

    return mutateCart(cartId, customerId, async client => {
      const skuResult = await client.query(
        `SELECT sku_id
         FROM sku
         WHERE sku_id = $1 AND status = 'on_sale'`,
        [skuId]
      );

      if (skuResult.rowCount === 0) {
        throw new Error('SKU is not available for sale');
      }

      await client.query(
        `INSERT INTO cart_items (cart_id, sku_id, quantity)
         VALUES ($1, $2, $3)
         ON CONFLICT (cart_id, sku_id)
         DO UPDATE SET quantity = EXCLUDED.quantity`,
        [cartId, skuId, quantity]
      );
    });
  }

  async function removeItem(cartId, customerId, skuId) {
    return mutateCart(cartId, customerId, async client => {
      await client.query(
        `DELETE FROM cart_items
         WHERE cart_id = $1 AND sku_id = $2`,
        [cartId, skuId]
      );
    });
  }

  return {
    getCart,
    addItem,
    setItemQuantity,
    removeItem
  };
}
