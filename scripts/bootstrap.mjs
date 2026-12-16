import pg from 'pg'
import { MongoClient } from 'mongodb'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

const sql = new pg.Client({ connectionString: process.env.DATABASE_URL })
const mongo = new MongoClient(process.env.MONGODB_URI)
const db = mongo.db(process.env.MONGODB_DB)

async function migrate() {
  await sql.query('BEGIN')
  try {
    await sql.query('SELECT pg_advisory_xact_lock(80045)')
    const { rows } = await sql.query("SELECT to_regclass('public.lab8_ready') AS marker")
    if (!rows[0].marker) {
      for (const file of [
        'migrations/create_tables.sql.sql',
        'migrations/001_add_constraints.up.sql',
        'migrations/002_add_indexes.up.sql',
        'migrations/003_cart_redis_support.up.sql',
        'data/data.sql'
      ]) {
        const script = await readFile(file, 'utf8')
        await sql.query(script.replace(/^\s*BEGIN;/i, '').replace(/COMMIT;\s*$/i, ''))
      }
      await sql.query("INSERT INTO schema_migrations(version,description) VALUES ('003','Cart revision and unique SKU')")
      await sql.query('CREATE TABLE lab8_ready AS SELECT now() AS initialized_at')
    }
    await sql.query('COMMIT')
  } catch (error) {
    await sql.query('ROLLBACK')
    throw error
  }
}

async function refresh() {
  const { rows } = await sql.query(`
    SELECT p.product_id AS "_id", p.product_id AS "productId",
           p.name AS "productName", sum(i.quantity)::int AS "totalQuantity",
           sum(i.quantity*i.fixed_price) AS "totalRevenue",
           count(DISTINCT i.order_id)::int AS "orderCount"
    FROM order_items i JOIN sku s USING(sku_id)
    JOIN products p USING(product_id)
    GROUP BY p.product_id,p.name`)
  if (!rows.length) throw Error('Empty demo orders')
  const calculatedAt = new Date()
  const staging = db.collection('lab8_staging')
  await staging.deleteMany({})
  await staging.insertMany(rows.map(row => ({ ...row, calculatedAt })))
  await staging.rename('product_sales_summary', { dropTarget: true })
  console.log(calculatedAt, rows.length)
}

await rm('/tmp/ready', { force: true })
await sql.connect()
await migrate()
await mongo.connect()
while (true) {
  await refresh()
  await writeFile('/tmp/ready', 'ok')
  await sleep(240000)
}
