import { Router } from 'express';
import { z } from 'zod';
import { cartService } from '../services/cartService.js';
import { validate } from '../middleware/validate.js';

const router = Router();

const idSchema = z.coerce.number().int().positive();

const cartParams = z.object({
  customerId: idSchema,
  cartId: idSchema,
});

const itemParams = cartParams.extend({
  skuId: idSchema,
});

const quantitySchema = z.object({
  body: z.object({
    quantity: z.number().int().positive(),
  }),
});

function handleCartError(error, next) {
  if (error.message === 'Cart not found') {
    error.status = 404;
    error.code = 'CART_NOT_FOUND';
  } else if (
    error.message === 'Cart has expired' ||
    error.message === 'Cart is not active'
  ) {
    error.status = 409;
    error.code = 'CART_NOT_ACTIVE';
  } else if (
    error.message === 'SKU is not available for sale'
  ) {
    error.status = 400;
    error.code = 'SKU_NOT_AVAILABLE';
  }

  next(error);
}

router.get(
  '/customers/:customerId/carts/:cartId',
  validate(z.object({ params: cartParams })),
  async (req, res, next) => {
    try {
      const { customerId, cartId } = req.validated.params;
      const result = await cartService.getCart(cartId, customerId);

      res.json({ success: true, data: result });
    } catch (error) {
      handleCartError(error, next);
    }
  }
);

router.post(
  '/customers/:customerId/carts/:cartId/items/:skuId',
  validate(z.object({
    params: itemParams,
    ...quantitySchema.shape,
  })),
  async (req, res, next) => {
    try {
      const { customerId, cartId, skuId } = req.validated.params;
      const { quantity } = req.validated.body;

      const result = await cartService.addItem(
        cartId, customerId, skuId, quantity
      );

      res.status(200).json({ success: true, data: result });
    } catch (error) {
      handleCartError(error, next);
    }
  }
);

router.put(
  '/customers/:customerId/carts/:cartId/items/:skuId',
  validate(z.object({
    params: itemParams,
    ...quantitySchema.shape,
  })),
  async (req, res, next) => {
    try {
      const { customerId, cartId, skuId } = req.validated.params;
      const { quantity } = req.validated.body;

      const result = await cartService.setItemQuantity(
        cartId, customerId, skuId, quantity
      );

      res.json({ success: true, data: result });
    } catch (error) {
      handleCartError(error, next);
    }
  }
);

router.delete(
  '/customers/:customerId/carts/:cartId/items/:skuId',
  validate(z.object({ params: itemParams })),
  async (req, res, next) => {
    try {
      const { customerId, cartId, skuId } = req.validated.params;

      const result = await cartService.removeItem(
        cartId, customerId, skuId
      );

      res.json({ success: true, data: result });
    } catch (error) {
      handleCartError(error, next);
    }
  }
);

export default router;
