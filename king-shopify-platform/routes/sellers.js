const express = require('express');
const router = express.Router();
console.log('🔥🔥🔥 NEW CORRECT sellers.js - USING STORES TABLE');

// GET all sellers (using stores table)
router.get('/', (req, res) => {
    req.db.query(`
        SELECT 
            s.id,
            s.store_name,
            s.store_email,
            s.owner_name,
            s.owner_phone,
            s.store_currency,
            s.is_active,
            s.created_at,
            (SELECT COUNT(*) FROM products WHERE store_id = s.id) as total_products,
            (SELECT COUNT(*) FROM orders o 
             JOIN order_items oi ON o.id = oi.order_id 
             WHERE oi.store_id = s.id) as total_orders,
            (SELECT SUM(total_amount) FROM orders o 
             JOIN order_items oi ON o.id = oi.order_id 
             WHERE oi.store_id = s.id AND o.payment_status = 'paid') as total_sales,
            sb.available_balance,
            sb.pending_balance,
            sb.total_earnings
        FROM stores s
        LEFT JOIN seller_balances sb ON s.id = sb.store_id
        ORDER BY s.created_at DESC
    `, (err, results) => {
        if (err) {
            console.error('❌ Error in sellers query:', err.message);
            return res.status(500).json({ success: false, error: err.message });
        }
        console.log(`✅ Found ${results.length} sellers from stores table`);
        res.json({ success: true, sellers: results });
    });
});

module.exports = router;