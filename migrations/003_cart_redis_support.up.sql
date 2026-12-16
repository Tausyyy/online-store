BEGIN;

DO $$
DECLARE
    item_group RECORD;
BEGIN
    FOR item_group IN
        SELECT
            cart_id,
            sku_id,
            MIN(cart_item_id) AS keep_id,
            SUM(quantity)::INTEGER AS total_quantity
        FROM cart_items
        GROUP BY cart_id, sku_id
        HAVING COUNT(*) > 1
    LOOP
        UPDATE cart_items
        SET quantity = item_group.total_quantity
        WHERE cart_item_id = item_group.keep_id;

        DELETE FROM cart_items
        WHERE cart_id = item_group.cart_id
          AND sku_id = item_group.sku_id
          AND cart_item_id <> item_group.keep_id;
    END LOOP;
END $$;

ALTER TABLE carts
ADD COLUMN rev BIGINT NOT NULL DEFAULT 0;

ALTER TABLE carts
ADD CONSTRAINT carts_rev_nonnegative CHECK (rev >= 0);

CREATE UNIQUE INDEX uq_cart_items_cart_sku
ON cart_items (cart_id, sku_id);

CREATE INDEX idx_carts_customer_active
ON carts (customer_id, cart_id)
WHERE status = 'active';

COMMIT;
