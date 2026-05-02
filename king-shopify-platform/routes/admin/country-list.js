const express = require('express');
const router = express.Router();
console.log('🌍🌍🌍 COUNTRY-LIST.js - BRAND NEW FILE');

// GET all countries
router.get('/', (req, res) => {
    console.log('📢 COUNTRIES API called at:', new Date().toISOString());
    
    req.db.query(
        'SELECT id, country_code, country_name, currency_code, currency_symbol, tax_rate, is_active FROM countries ORDER BY country_name',
        (err, results) => {
            if (err) {
                console.error('❌ Countries error:', err.message);
                return res.status(500).json({ success: false, error: err.message });
            }
            console.log(`✅ Found ${results.length} countries`);
            res.json({ 
                success: true, 
                countries: results,
                count: results.length
            });
        }
    );
});

module.exports = router;