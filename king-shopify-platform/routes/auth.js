const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// Register new seller/store
router.post('/register', async (req, res) => {
    try {
        const {
            store_name,
            store_email,
            owner_name,
            owner_phone,
            password,
            country_id,
            store_url,
            store_description,
            store_address
        } = req.body;

        // Check if store already exists
        req.db.query(
            'SELECT id FROM stores WHERE store_email = ? OR store_url = ?',
            [store_email, store_url],
            async (err, existing) => {
                if (err) {
                    console.error('Database error:', err);
                    return res.status(500).json({
                        success: false,
                        message: 'Database error',
                        error: err.message
                    });
                }

                if (existing.length > 0) {
                    return res.status(400).json({
                        success: false,
                        message: 'Store with this email or URL already exists'
                    });
                }

                // Hash password
                const salt = await bcrypt.genSalt(10);
                const hashedPassword = await bcrypt.hash(password, salt);

                // Get country details for currency
                req.db.query(
                    'SELECT currency_code FROM countries WHERE id = ?',
                    [country_id],
                    (err, country) => {
                        if (err) {
                            console.error('Country fetch error:', err);
                            return res.status(500).json({
                                success: false,
                                message: 'Error fetching country',
                                error: err.message
                            });
                        }

                        if (country.length === 0) {
                            return res.status(400).json({
                                success: false,
                                message: 'Invalid country selected'
                            });
                        }

                        // Insert new store
                        req.db.query(
                            `INSERT INTO stores (
                                store_name, store_email, store_url, owner_name, 
                                owner_phone, password, store_currency,
                                store_description, store_address, is_active, subscription_plan
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                            [
                                store_name,
                                store_email,
                                store_url,
                                owner_name,
                                owner_phone || null,
                                hashedPassword,
                                country[0].currency_code,
                                store_description || null,
                                store_address || null,
                                0, // is_active = 0 (pending approval)
                                'free' // default subscription
                            ],
                            (err, result) => {
                                if (err) {
                                    console.error('Store creation error:', err);
                                    return res.status(500).json({
                                        success: false,
                                        message: 'Error creating store',
                                        error: err.message
                                    });
                                }

                                // Generate JWT token
                                const token = jwt.sign(
                                    { 
                                        id: result.insertId,
                                        email: store_email,
                                        store_name: store_name
                                    },
                                    process.env.JWT_SECRET || 'your-secret-key',
                                    { expiresIn: '7d' }
                                );

                                res.status(201).json({
                                    success: true,
                                    message: 'Store registered successfully. Pending approval.',
                                    token,
                                    store: {
                                        id: result.insertId,
                                        store_name,
                                        store_email,
                                        owner_name,
                                        store_url,
                                        currency: country[0].currency_code
                                    }
                                });
                            }
                        );
                    }
                );
            }
        );

    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error during registration',
            error: error.message
        });
    }
});

// Login
router.post('/login', (req, res) => {
    try {
        const { email, password } = req.body;

        // Find store by email
        req.db.query(
            'SELECT * FROM stores WHERE store_email = ?',
            [email],
            async (err, stores) => {
                if (err) {
                    console.error('Database error:', err);
                    return res.status(500).json({
                        success: false,
                        message: 'Database error',
                        error: err.message
                    });
                }

                if (stores.length === 0) {
                    return res.status(401).json({
                        success: false,
                        message: 'Invalid email or password'
                    });
                }

                const store = stores[0];

                // Check if store is active
                if (!store.is_active) {
                    return res.status(403).json({
                        success: false,
                        message: 'Account pending approval. Please wait for admin verification.'
                    });
                }

                // Verify password
                const isMatch = await bcrypt.compare(password, store.password);
                if (!isMatch) {
                    return res.status(401).json({
                        success: false,
                        message: 'Invalid email or password'
                    });
                }

                // Generate JWT
                const token = jwt.sign(
                    { 
                        id: store.id,
                        email: store.store_email,
                        store_name: store.store_name
                    },
                    process.env.JWT_SECRET || 'your-secret-key',
                    { expiresIn: '7d' }
                );

                res.json({
                    success: true,
                    message: 'Login successful',
                    token,
                    store: {
                        id: store.id,
                        store_name: store.store_name,
                        store_email: store.store_email,
                        owner_name: store.owner_name,
                        store_currency: store.store_currency,
                        is_active: store.is_active
                    }
                });
            }
        );

    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({
            success: false,
            message: 'Server error during login',
            error: error.message
        });
    }
});

module.exports = router;