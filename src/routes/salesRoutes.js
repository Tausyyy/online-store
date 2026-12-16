import { Router } from 'express';
import { salesCache } from '../services/salesCache.js';

const router = Router();

router.get('/reports/product-sales', async (req, res, next) => {
  try {
    const result = await salesCache.getProductSales();

    res.json({
      success: true,
      data: result.report,
      source: result.source,
    });
  } catch (error) {
    next(error);
  }
});

router.delete('/reports/product-sales/cache', async (req, res, next) => {
  try {
    await salesCache.invalidateProductSales();

    res.json({
      success: true,
      message: 'Product sales cache invalidated',
    });
  } catch (error) {
    next(error);
  }
});

export default router;
