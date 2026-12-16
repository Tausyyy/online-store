
import pg from 'pg';
import { createClient } from 'redis';

const pool = new pg.Pool({
  host: '127.0.0.1',
  port: 5432,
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

try {
  await redis.connect();

  const dbResult = await pool.query(
    'SELECT current_database() AS database, COUNT(*) AS carts FROM carts'
  );

  console.log('PostgreSQL:', dbResult.rows[0]);
  console.log('Redis:', await redis.ping());
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await redis.quit().catch(() => {});
  await pool.end();
}
