const express = require('express');
const router = express.Router();
console.log('🔥🔥🔥 NEW CORRECT products.js - USING STORES TABLE');

// GET all products
router.get('/', (req, res) => {
    req.db.query(`
        SELECT p.*, 
               s.store_name as seller_name,
               c.name as category_name,
               (SELECT COUNT(*) FROM order_items WHERE product_id = p.id) as total_orders
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        LEFT JOIN categories c ON p.category_id = c.id
        ORDER BY p.created_at DESC
        LIMIT 50
    `, (err, results) => {
        if (err) {
            console.error('❌ Error in products query:', err.message);
            return res.status(500).json({ success: false, error: err.message });
        }
        console.log(`✅ Found ${results.length} products`);
        res.json({ success: true, products: results });
    });
});

module.exports = router;