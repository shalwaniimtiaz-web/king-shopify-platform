const express = require('express');
const router = express.Router();
console.log('🚀🚀🚀 SELLER-STORES.js - BRAND NEW FILE');

// GET all stores (sellers)
router.get('/', (req, res) => {
    console.log('📢 SELLER-STORES API called at:', new Date().toISOString());
    
    req.db.query(
        'SELECT id, store_name, store_email, owner_name, is_active, created_at FROM stores ORDER BY created_at DESC',
        (err, results) => {
            if (err) {
                console.error('❌ Database error:', err.message);
                return res.status(500).json({ 
                    success: false, 
                    error: err.message,
                    hint: 'Check if stores table exists'
                });
            }
            console.log(`✅ Found ${results.length} stores`);
            res.json({ 
                success: true, 
                sellers: results,
                message: 'Data from stores table',
                count: results.length
            });
        }
    );
});

module.exports = router;