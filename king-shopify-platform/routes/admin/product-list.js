const express = require('express');
const router = express.Router();
console.log('📦📦📦 PRODUCT-LIST.js - BRAND NEW FILE');

// GET all products
router.get('/', (req, res) => {
    console.log('📢 PRODUCTS API called at:', new Date().toISOString());
    
    req.db.query(
        `SELECT p.*, s.store_name as seller_name 
         FROM products p 
         LEFT JOIN stores s ON p.store_id = s.id 
         ORDER BY p.created_at DESC`,
        (err, results) => {
            if (err) {
                console.error('❌ Products error:', err.message);
                return res.status(500).json({ success: false, error: err.message });
            }
            console.log(`✅ Found ${results.length} products`);
            res.json({ 
                success: true, 
                products: results,
                count: results.length
            });
        }
    );
});

module.exports = router;