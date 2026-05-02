const express = require('express');
const router = express.Router();

// Get all categories
router.get('/', (req, res) => {
    req.db.query('SELECT * FROM categories WHERE store_id = 1 ORDER BY name', (err, results) => {
        if (err) {
            console.error('Error fetching categories:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, categories: results });
    });
});

// Get single category by ID
router.get('/:id', (req, res) => {
    const categoryId = req.params.id;
    
    req.db.query('SELECT * FROM categories WHERE id = ?', [categoryId], (err, results) => {
        if (err) {
            console.error('Error fetching category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Category not found' });
        }
        
        res.json({ success: true, category: results[0] });
    });
});

// Get products by category ID (exact match only)
router.get('/:id/products', (req, res) => {
    const categoryId = req.params.id;
    
    req.db.query(
        'SELECT p.*, s.store_name FROM products p LEFT JOIN stores s ON p.store_id = s.id WHERE p.category_id = ? AND p.is_published = 1',
        [categoryId],
        (err, results) => {
            if (err) {
                console.error('Error fetching category products:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, products: results });
        }
    );
});

module.exports = router;