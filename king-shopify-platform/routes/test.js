const express = require('express');
const router = express.Router();

// Simple test route
router.get('/', (req, res) => {
    res.json({
        success: true,
        message: 'Test route is working!',
        timestamp: new Date().toISOString()
    });
});

// Test database connection
router.get('/db', (req, res) => {
    req.db.query('SELECT 1 + 1 AS solution', (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Database connection failed',
                error: err.message
            });
        }
        res.json({
            success: true,
            message: 'Database connected successfully',
            solution: results[0].solution
        });
    });
});

// Test products count
router.get('/products-count', (req, res) => {
    req.db.query('SELECT COUNT(*) as count FROM products', (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Failed to get product count',
                error: err.message
            });
        }
        res.json({
            success: true,
            totalProducts: results[0].count
        });
    });
});

// Test categories
router.get('/categories', (req, res) => {
    req.db.query('SELECT COUNT(*) as count FROM categories', (err, results) => {
        if (err) {
            return res.status(500).json({
                success: false,
                message: 'Failed to get category count',
                error: err.message
            });
        }
        res.json({
            success: true,
            totalCategories: results[0].count
        });
    });
});

module.exports = router;