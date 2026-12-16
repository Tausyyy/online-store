import { createProductSalesCache } from '../../redis/cache/cache.js';
import {
  mongoClient,
  redisClient,
} from '../config/database.js';

const db = mongoClient.db(process.env.MONGODB_DB);

export const salesCache = createProductSalesCache({
  redis: redisClient,
  db,
});
