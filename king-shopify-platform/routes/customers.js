const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

// Get customer profile
router.get('/:id', (req, res) => {
    const id = req.params.id;
    req.db.query(
        'SELECT id, email, first_name, last_name, phone, created_at FROM customers WHERE id = ?',
        [id],
        (err, results) => {
            if (err) {
                console.error('Error fetching customer:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            if (results.length === 0) {
                return res.status(404).json({ success: false, message: 'Customer not found' });
            }
            res.json({ success: true, customer: results[0] });
        }
    );
});

// Update customer profile
router.put('/:id', (req, res) => {
    const id = req.params.id;
    const { first_name, last_name, phone } = req.body;
    
    req.db.query(
        'UPDATE customers SET first_name=?, last_name=?, phone=? WHERE id=?',
        [first_name, last_name, phone, id],
        (err, result) => {
            if (err) {
                console.error('Error updating customer:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Customer not found' });
            }
            res.json({ success: true, message: 'Profile updated successfully' });
        }
    );
});

// Get customer orders
router.get('/:id/orders', (req, res) => {
    const id = req.params.id;
    
    req.db.query(
        'SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC',
        [id],
        (err, results) => {
            if (err) {
                console.error('Error fetching customer orders:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, orders: results });
        }
    );
});

// Register new customer
router.post('/register', async (req, res) => {
    try {
        const { email, first_name, last_name, phone, password, store_id } = req.body;
        
        // Check if email already exists
        req.db.query('SELECT id FROM customers WHERE email = ?', [email], async (err, existing) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (existing.length > 0) {
                return res.status(400).json({ success: false, message: 'Email already registered' });
            }
            
            // Hash password
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(password, salt);
            
            // Insert new customer
            req.db.query(
                'INSERT INTO customers (store_id, email, first_name, last_name, phone, password) VALUES (?, ?, ?, ?, ?, ?)',
                [store_id || 1, email, first_name, last_name, phone, hashedPassword],
                (err, result) => {
                    if (err) {
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    
                    // Generate JWT token
                    const token = jwt.sign(
                        { id: result.insertId, email, type: 'customer' },
                        process.env.JWT_SECRET || 'your-secret-key-change-this',
                        { expiresIn: '7d' }
                    );
                    
                    res.status(201).json({
                        success: true,
                        message: 'Customer registered successfully',
                        token,
                        customer: {
                            id: result.insertId,
                            email,
                            first_name,
                            last_name
                        }
                    });
                }
            );
        });
    } catch (error) {
        console.error('Registration error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Customer login
router.post('/login', (req, res) => {
    try {
        const { email, password } = req.body;
        
        req.db.query('SELECT * FROM customers WHERE email = ?', [email], async (err, customers) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (customers.length === 0) {
                return res.status(401).json({ success: false, message: 'Invalid email or password' });
            }
            
            const customer = customers[0];
            const isMatch = await bcrypt.compare(password, customer.password);
            
            if (!isMatch) {
                return res.status(401).json({ success: false, message: 'Invalid email or password' });
            }
            
            const token = jwt.sign(
                { id: customer.id, email: customer.email, type: 'customer' },
                process.env.JWT_SECRET || 'your-secret-key-change-this',
                { expiresIn: '7d' }
            );
            
            res.json({
                success: true,
                message: 'Login successful',
                token,
                customer: {
                    id: customer.id,
                    email: customer.email,
                    first_name: customer.first_name,
                    last_name: customer.last_name
                }
            });
        });
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

module.exports = router;