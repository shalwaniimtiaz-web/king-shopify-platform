const express = require('express');
const router = express.Router();
console.log('🔥🔥🔥 NEW countries.js loaded');

// GET all countries
router.get('/', (req, res) => {
    req.db.query(
        'SELECT id, country_code, country_name, currency_code, currency_symbol, tax_rate, is_active FROM countries ORDER BY country_name',
        (err, results) => {
            if (err) {
                console.error('❌ Error in countries query:', err.message);
                return res.status(500).json({ success: false, error: err.message });
            }
            console.log(`✅ Found ${results.length} countries`);
            res.json({ success: true, countries: results });
        }
    );
});

module.exports = router;