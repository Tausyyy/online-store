import { pool } from '../config/database.js';

export async function getProducts() {
  const result = await pool.query(`
    SELECT
      product_id,
      category_id,
      name,
      description,
      brand
    FROM products
    WHERE publication_status = 'published'
    ORDER BY product_id
  `);

  return result.rows;
}

export async function getCategories() {
  const result = await pool.query(`
    SELECT
      category_id,
      name,
      description
    FROM categories
    ORDER BY category_id
  `);

  return result.rows;
}
