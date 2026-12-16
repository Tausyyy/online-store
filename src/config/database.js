import pg from 'pg';
import { MongoClient } from 'mongodb';
import { createClient } from 'redis';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export const mongoClient = new MongoClient(process.env.MONGODB_URI);

export const redisClient = createClient({
  url: process.env.REDIS_URL,
});

redisClient.on('error', (err) => {
  console.error('Redis error:', err.message);
});

export async function connectDatabases() {
  await pool.query('SELECT 1');
  console.log('PostgreSQL connected');

  await mongoClient.connect();
  console.log('MongoDB connected');

  try {
    await redisClient.connect();
    console.log('Redis connected');
  } catch (error) {
    console.error('Redis unavailable, cache operations may use fallback:', error.message);
  }
}

export async function closeDatabases() {
  await Promise.allSettled([
    pool.end(),
    mongoClient.close(),
    redisClient.isOpen ? redisClient.quit() : Promise.resolve(),
  ]);
}
