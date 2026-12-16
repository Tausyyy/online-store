BEGIN;

DROP INDEX IF EXISTS idx_carts_customer_active;

DROP INDEX IF EXISTS uq_cart_items_cart_sku;

ALTER TABLE carts
DROP CONSTRAINT IF EXISTS carts_rev_nonnegative;

ALTER TABLE carts
DROP COLUMN IF EXISTS rev;

COMMIT;
