const express = require('express');
const router = express.Router();
console.log('📋📋📋 ORDER-LIST.js - BRAND NEW FILE');

// GET all orders
router.get('/', (req, res) => {
    console.log('📢 ORDERS API called at:', new Date().toISOString());
    
    req.db.query(
        `SELECT o.*, c.first_name, c.last_name 
         FROM orders o 
         LEFT JOIN customers c ON o.customer_id = c.id 
         ORDER BY o.created_at DESC`,
        (err, results) => {
            if (err) {
                console.error('❌ Orders error:', err.message);
                return res.status(500).json({ success: false, error: err.message });
            }
            console.log(`✅ Found ${results.length} orders`);
            res.json({ 
                success: true, 
                orders: results,
                count: results.length
            });
        }
    );
});

module.exports = router;