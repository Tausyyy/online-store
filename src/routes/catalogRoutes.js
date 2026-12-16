import { Router } from 'express';
import {
  getProducts,
  getCategories,
} from '../services/catalogService.js';

const router = Router();

router.get('/products', async (req, res, next) => {
  try {
    const products = await getProducts();

    res.json({
      success: true,
      data: products,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/categories', async (req, res, next) => {
  try {
    const categories = await getCategories();

    res.json({
      success: true,
      data: categories,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
