const express = require('express');
const router = express.Router();
const crypto = require('crypto');

// ============ GET ALL SETTINGS ============
router.get('/', (req, res) => {
    const storeId = 1; // Default store
    
    req.db.query(
        'SELECT setting_key, setting_value FROM settings WHERE store_id = ?',
        [storeId],
        (err, results) => {
            if (err) {
                console.error('Error fetching settings:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            // Default settings with fallback values
            const settings = {
                platform_name: 'King Shopify',
                support_email: 'support@kingshopify.com',
                support_phone: '+1 (555) 123-4567',
                address: '123 Marketplace St, New York, NY 10001',
                default_currency: 'USD',
                date_format: 'Y-m-d',
                timezone: 'UTC',
                items_per_page: '12',
                bank_name: '',
                account_holder: '',
                account_number: '',
                routing: '',
                swift: '',
                bank_currency: 'USD'
            };
            
            // Override defaults with database values
            results.forEach(row => {
                settings[row.setting_key] = row.setting_value;
            });
            
            res.json({ success: true, settings });
        }
    );
});

// ============ UPDATE PLATFORM INFO ============
router.put('/platform', (req, res) => {
    const storeId = 1;
    const { platform_name, support_email, support_phone, address } = req.body;
    
    const settings = [
        ['platform_name', platform_name],
        ['support_email', support_email],
        ['support_phone', support_phone],
        ['address', address]
    ];
    
    req.db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        let completed = 0;
        let hasError = false;
        
        settings.forEach(([key, value]) => {
            req.db.query(
                `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
                 VALUES (?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
                [storeId, key, value, value],
                (err) => {
                    if (err) {
                        hasError = true;
                        console.error(`Error saving ${key}:`, err);
                    }
                    
                    completed++;
                    if (completed === settings.length) {
                        if (hasError) {
                            return req.db.rollback(() => {
                                res.status(500).json({ 
                                    success: false, 
                                    message: 'Some settings failed to save' 
                                });
                            });
                        }
                        
                        req.db.commit(err => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ 
                                        success: false, 
                                        error: err.message 
                                    });
                                });
                            }
                            
                            res.json({ 
                                success: true, 
                                message: 'Platform info updated successfully' 
                            });
                        });
                    }
                }
            );
        });
    });
});

// ============ UPDATE GENERAL SETTINGS ============
router.put('/general', (req, res) => {
    const storeId = 1;
    const { default_currency, date_format, timezone, items_per_page } = req.body;
    
    const settings = [
        ['default_currency', default_currency],
        ['date_format', date_format],
        ['timezone', timezone],
        ['items_per_page', items_per_page.toString()]
    ];
    
    req.db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        let completed = 0;
        let hasError = false;
        
        settings.forEach(([key, value]) => {
            req.db.query(
                `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
                 VALUES (?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
                [storeId, key, value, value],
                (err) => {
                    if (err) {
                        hasError = true;
                        console.error(`Error saving ${key}:`, err);
                    }
                    
                    completed++;
                    if (completed === settings.length) {
                        if (hasError) {
                            return req.db.rollback(() => {
                                res.status(500).json({ 
                                    success: false, 
                                    message: 'Some settings failed to save' 
                                });
                            });
                        }
                        
                        req.db.commit(err => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ 
                                        success: false, 
                                        error: err.message 
                                    });
                                });
                            }
                            
                            res.json({ 
                                success: true, 
                                message: 'General settings updated successfully' 
                            });
                        });
                    }
                }
            );
        });
    });
});

// ============ UPDATE BANK ACCOUNT ============
router.put('/bank', (req, res) => {
    const storeId = 1;
    const { bank_name, account_holder, account_number, routing, swift, currency } = req.body;
    
    const settings = [
        ['bank_name', bank_name],
        ['account_holder', account_holder],
        ['account_number', account_number],
        ['routing', routing],
        ['swift', swift],
        ['bank_currency', currency]
    ];
    
    req.db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        let completed = 0;
        let hasError = false;
        
        settings.forEach(([key, value]) => {
            req.db.query(
                `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
                 VALUES (?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
                [storeId, key, value, value],
                (err) => {
                    if (err) {
                        hasError = true;
                        console.error(`Error saving ${key}:`, err);
                    }
                    
                    completed++;
                    if (completed === settings.length) {
                        if (hasError) {
                            return req.db.rollback(() => {
                                res.status(500).json({ 
                                    success: false, 
                                    message: 'Some bank details failed to save' 
                                });
                            });
                        }
                        
                        req.db.commit(err => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ 
                                        success: false, 
                                        error: err.message 
                                    });
                                });
                            }
                            
                            res.json({ 
                                success: true, 
                                message: 'Bank account updated successfully' 
                            });
                        });
                    }
                }
            );
        });
    });
});

// ============ GET COUNTRIES ============
router.get('/countries', (req, res) => {
    req.db.query(
        'SELECT id, country_code, country_name, currency_code, currency_symbol, tax_rate, is_active FROM countries ORDER BY country_name',
        (err, results) => {
            if (err) {
                console.error('Error fetching countries:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ success: true, countries: results });
        }
    );
});

// ============ UPDATE ALL TAX RATES ============
router.put('/countries/tax', (req, res) => {
    const { countries } = req.body;
    
    if (!countries || !Array.isArray(countries)) {
        return res.status(400).json({ success: false, message: 'Invalid countries data' });
    }
    
    req.db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        let completed = 0;
        let hasError = false;
        
        countries.forEach(country => {
            req.db.query(
                'UPDATE countries SET tax_rate = ? WHERE id = ?',
                [country.tax_rate, country.id],
                (err) => {
                    if (err) {
                        hasError = true;
                        console.error(`Error updating country ${country.id}:`, err);
                    }
                    
                    completed++;
                    if (completed === countries.length) {
                        if (hasError) {
                            return req.db.rollback(() => {
                                res.status(500).json({ 
                                    success: false, 
                                    message: 'Some tax rates failed to update' 
                                });
                            });
                        }
                        
                        req.db.commit(err => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ 
                                        success: false, 
                                        error: err.message 
                                    });
                                });
                            }
                            
                            res.json({ 
                                success: true, 
                                message: 'Tax rates updated successfully' 
                            });
                        });
                    }
                }
            );
        });
    });
});

// ============ GET API KEYS ============
router.get('/api-keys', (req, res) => {
    const storeId = 1;
    
    req.db.query(
        'SELECT setting_key, setting_value FROM settings WHERE store_id = ? AND setting_key LIKE "api_%"',
        [storeId],
        (err, results) => {
            if (err) {
                console.error('Error fetching API keys:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            const keys = {
                stripe_public: 'pk_live_...',
                stripe_secret: 'sk_live_...',
                jazzcash: 'JC-...',
                jwt: 'your-secret-key-change-this'
            };
            
            results.forEach(row => {
                const key = row.setting_key.replace('api_', '');
                keys[key] = row.setting_value;
            });
            
            res.json({ success: true, keys });
        }
    );
});

// ============ UPDATE API KEYS ============
router.put('/api-keys', (req, res) => {
    const storeId = 1;
    const { stripe_public, stripe_secret, jazzcash, jwt } = req.body;
    
    const keys = [
        ['api_stripe_public', stripe_public],
        ['api_stripe_secret', stripe_secret],
        ['api_jazzcash', jazzcash],
        ['api_jwt', jwt]
    ];
    
    req.db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        let completed = 0;
        let hasError = false;
        
        keys.forEach(([key, value]) => {
            req.db.query(
                `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
                 VALUES (?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
                [storeId, key, value, value],
                (err) => {
                    if (err) {
                        hasError = true;
                        console.error(`Error saving ${key}:`, err);
                    }
                    
                    completed++;
                    if (completed === keys.length) {
                        if (hasError) {
                            return req.db.rollback(() => {
                                res.status(500).json({ 
                                    success: false, 
                                    message: 'Some API keys failed to save' 
                                });
                            });
                        }
                        
                        req.db.commit(err => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ 
                                        success: false, 
                                        error: err.message 
                                    });
                                });
                            }
                            
                            res.json({ 
                                success: true, 
                                message: 'API keys updated successfully' 
                            });
                        });
                    }
                }
            );
        });
    });
});

// ============ REGENERATE API KEY ============
router.post('/regenerate-key', (req, res) => {
    const { key_type } = req.body;
    const storeId = 1;
    
    // Generate new random key
    const newKey = crypto.randomBytes(32).toString('hex');
    
    const keyMap = {
        'stripe_public': 'api_stripe_public',
        'stripe_secret': 'api_stripe_secret',
        'jazzcash': 'api_jazzcash',
        'jwt': 'api_jwt'
    };
    
    const dbKey = keyMap[key_type];
    if (!dbKey) {
        return res.status(400).json({ success: false, message: 'Invalid key type' });
    }
    
    req.db.query(
        `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
         VALUES (?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
        [storeId, dbKey, newKey, newKey],
        (err) => {
            if (err) {
                console.error('Error regenerating key:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                message: 'Key regenerated successfully',
                key: newKey
            });
        }
    );
});

// ============ GET PAYMENT METHODS ============
router.get('/payment-methods', (req, res) => {
    const storeId = 1;
    
    req.db.query(
        'SELECT setting_key, setting_value FROM settings WHERE store_id = ? AND setting_key LIKE "payment_%"',
        [storeId],
        (err, results) => {
            if (err) {
                console.error('Error fetching payment methods:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            const methods = {
                card_enabled: true,
                bank_enabled: true,
                jazzcash_enabled: true,
                easypaisa_enabled: true,
                cod_enabled: true
            };
            
            results.forEach(row => {
                const key = row.setting_key.replace('payment_', '');
                methods[key] = row.setting_value === '1';
            });
            
            res.json({ success: true, methods });
        }
    );
});

// ============ UPDATE PAYMENT METHOD ============
router.put('/payment-methods/:method', (req, res) => {
    const storeId = 1;
    const { method } = req.params;
    const { enabled } = req.body;
    
    const validMethods = ['card', 'bank', 'jazzcash', 'easypaisa', 'cod'];
    if (!validMethods.includes(method)) {
        return res.status(400).json({ success: false, message: 'Invalid payment method' });
    }
    
    req.db.query(
        `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
         VALUES (?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
        [storeId, `payment_${method}_enabled`, enabled ? '1' : '0', enabled ? '1' : '0'],
        (err) => {
            if (err) {
                console.error('Error updating payment method:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                message: `Payment method ${enabled ? 'enabled' : 'disabled'} successfully` 
            });
        }
    );
});

// ============ UPDATE COMMISSION RATES ============
router.put('/commissions', (req, res) => {
    const storeId = 1;
    const { default: defaultRate, featured, premium } = req.body;
    
    const rates = [
        ['commission_default', defaultRate.toString()],
        ['commission_featured', featured.toString()],
        ['commission_premium', premium.toString()]
    ];
    
    req.db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        let completed = 0;
        let hasError = false;
        
        rates.forEach(([key, value]) => {
            req.db.query(
                `INSERT INTO settings (store_id, setting_key, setting_value, created_at) 
                 VALUES (?, ?, ?, NOW())
                 ON DUPLICATE KEY UPDATE setting_value = ?, updated_at = NOW()`,
                [storeId, key, value, value],
                (err) => {
                    if (err) {
                        hasError = true;
                        console.error(`Error saving ${key}:`, err);
                    }
                    
                    completed++;
                    if (completed === rates.length) {
                        if (hasError) {
                            return req.db.rollback(() => {
                                res.status(500).json({ 
                                    success: false, 
                                    message: 'Some commission rates failed to save' 
                                });
                            });
                        }
                        
                        req.db.commit(err => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ 
                                        success: false, 
                                        error: err.message 
                                    });
                                });
                            }
                            
                            res.json({ 
                                success: true, 
                                message: 'Commission rates updated successfully' 
                            });
                        });
                    }
                }
            );
        });
    });
});

module.exports = router;