import { createCartService } from '../../redis/cart/cart.js';
import { pool, redisClient } from '../config/database.js';

export const cartService = createCartService({
  pool,
  redis: redisClient,
});
