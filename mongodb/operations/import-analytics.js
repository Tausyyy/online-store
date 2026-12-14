import { MongoClient } from 'mongodb';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MONGODB_URI =
  process.env.MONGODB_URI ??
  'mongodb://localhost:27017,localhost:27018,localhost:27019/online_store?replicaSet=rs0';

const PG_DATABASE = 'online_store_lab5_analytics';

async function readPostgres(sql) {
  const { stdout } = await execFileAsync(
    'psql',
    [
      '-h', '127.0.0.1',
      '-p', '5432',
      '-U', 'postgres',
      '-d', PG_DATABASE,
      '-X',
      '-A',
      '-t',
      '-F', '\t',
      '-c', sql
    ],
    {
      env: { ...process.env, PGPASSWORD: process.env.PGPASSWORD ?? '' },
      maxBuffer: 10 * 1024 * 1024
    }
  );

  return stdout.trim()
    ? stdout.trim().split('\n').map(line => line.split('\t'))
    : [];
}

async function main() {
  const client = new MongoClient(MONGODB_URI);

  try {
    await client.connect();
    const db = client.db('online_store');

    console.log('Читаем данные PostgreSQL...');

    const products = await readPostgres(`
      SELECT product_id, name, description, brand, publication_status
      FROM products ORDER BY product_id
    `);

    const skus = await readPostgres(`
      SELECT sku_id, product_id, article, size, color,
             price, stock_quantity, status
      FROM sku ORDER BY sku_id
    `);

    const orders = await readPostgres(`
      SELECT order_id, customer_id, status, customer_name,
             customer_phone, delivery_method, payment_method,
             created_at
      FROM orders ORDER BY order_id
    `);

    const items = await readPostgres(`
      SELECT order_item_id, order_id, sku_id, quantity, fixed_price
      FROM order_items ORDER BY order_item_id
    `);

    const datasets = [
      ['analytics_products', products, row => ({
        _id: Number(row[0]),
        productId: String(row[0]),
        name: row[1],
        description: row[2],
        brand: row[3],
        publicationStatus: row[4]
      })],
      ['analytics_skus', skus, row => ({
        _id: Number(row[0]),
        skuId: Number(row[0]),
        productId: Number(row[1]),
        article: row[2],
        size: row[3],
        color: row[4],
        price: Number(row[5]),
        stockQuantity: Number(row[6]),
        status: row[7]
      })],
      ['analytics_orders', orders, row => ({
        _id: Number(row[0]),
        orderId: Number(row[0]),
        customerId: Number(row[1]),
        status: row[2],
        customerName: row[3],
        customerPhone: row[4],
        deliveryMethod: row[5],
        paymentMethod: row[6],
        createdAt: new Date(row[7])
      })],
      ['analytics_order_items', items, row => ({
        _id: Number(row[0]),
        orderItemId: Number(row[0]),
        orderId: Number(row[1]),
        skuId: Number(row[2]),
        quantity: Number(row[3]),
        fixedPrice: Number(row[4])
      })]
    ];

    for (const [name, rows, mapRow] of datasets) {
      const collection = db.collection(name);

      if (rows.length > 0) {
        const operations = rows.map(row => {
          const document = mapRow(row);
          return {
            replaceOne: {
              filter: { _id: document._id },
              replacement: document,
              upsert: true
            }
          };
        });

        await collection.bulkWrite(operations);
      }

      console.log(`${name}: импортировано ${rows.length}`);
    }

    console.log('Импорт завершён успешно.');
  } finally {
    await client.close();
  }
}

main().catch(error => {
  console.error('Ошибка импорта:', error.message);
  process.exitCode = 1;
});
