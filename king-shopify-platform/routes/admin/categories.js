const express = require('express');
const router = express.Router();

// GET all categories for admin
router.get('/', (req, res) => {
    const db = req.db;
    
    const query = `
        SELECT 
            c.*,
            s.store_name,
            (SELECT COUNT(*) FROM products WHERE category_id = c.id) as product_count,
            pc.name as parent_name
        FROM categories c
        LEFT JOIN stores s ON c.store_id = s.id
        LEFT JOIN categories pc ON c.parent_id = pc.id
        ORDER BY 
            CASE 
                WHEN c.parent_id IS NULL THEN 0 
                ELSE 1 
            END,
            c.name ASC
    `;
    
    db.query(query, (err, categories) => {
        if (err) {
            console.error('Error fetching categories:', err);
            return res.status(500).json({ 
                success: false, 
                error: err.message,
                categories: []
            });
        }
        
        res.json({ 
            success: true, 
            categories: categories,
            count: categories.length
        });
    });
});

// GET single category by ID
router.get('/:id', (req, res) => {
    const db = req.db;
    const categoryId = req.params.id;
    
    const query = `
        SELECT 
            c.*,
            s.store_name,
            pc.name as parent_name
        FROM categories c
        LEFT JOIN stores s ON c.store_id = s.id
        LEFT JOIN categories pc ON c.parent_id = pc.id
        WHERE c.id = ?
    `;
    
    db.query(query, [categoryId], (err, results) => {
        if (err) {
            console.error('Error fetching category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Category not found' });
        }
        
        res.json({
            success: true,
            category: results[0]
        });
    });
});

// Create new category
router.post('/', (req, res) => {
    const db = req.db;
    const { store_id, name, slug, description, parent_id, sort_order, is_active } = req.body;
    
    // Validate required fields
    if (!name || !slug) {
        return res.status(400).json({ 
            success: false, 
            message: 'Name and slug are required' 
        });
    }
    
    const query = `
        INSERT INTO categories 
        (store_id, name, slug, description, parent_id, sort_order, is_active, created_at) 
        VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
    `;
    
    const params = [
        store_id || 1, 
        name, 
        slug, 
        description || null, 
        parent_id || null, 
        sort_order || 0, 
        is_active !== undefined ? is_active : 1
    ];
    
    db.query(query, params, (err, result) => {
        if (err) {
            console.error('Error creating category:', err);
            
            // Check for duplicate slug
            if (err.code === 'ER_DUP_ENTRY') {
                return res.status(400).json({ 
                    success: false, 
                    message: 'Category with this slug already exists' 
                });
            }
            
            return res.status(500).json({ 
                success: false, 
                error: err.message 
            });
        }
        
        res.status(201).json({
            success: true,
            message: 'Category created successfully',
            categoryId: result.insertId
        });
    });
});

// Update category
router.put('/:id', (req, res) => {
    const db = req.db;
    const categoryId = req.params.id;
    const { name, slug, description, parent_id, sort_order, is_active } = req.body;
    
    const updates = [];
    const params = [];
    
    if (name) {
        updates.push('name = ?');
        params.push(name);
    }
    
    if (slug) {
        updates.push('slug = ?');
        params.push(slug);
    }
    
    if (description !== undefined) {
        updates.push('description = ?');
        params.push(description);
    }
    
    if (parent_id !== undefined) {
        updates.push('parent_id = ?');
        params.push(parent_id);
    }
    
    if (sort_order !== undefined) {
        updates.push('sort_order = ?');
        params.push(sort_order);
    }
    
    if (is_active !== undefined) {
        updates.push('is_active = ?');
        params.push(is_active);
    }
    
    if (updates.length === 0) {
        return res.status(400).json({ success: false, message: 'No fields to update' });
    }
    
    const query = `UPDATE categories SET ${updates.join(', ')} WHERE id = ?`;
    params.push(categoryId);
    
    db.query(query, params, (err, result) => {
        if (err) {
            console.error('Error updating category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({
            success: true,
            message: 'Category updated successfully'
        });
    });
});

// Delete category
router.delete('/:id', (req, res) => {
    const db = req.db;
    const categoryId = req.params.id;
    
    // Check if category has products
    db.query(
        'SELECT COUNT(*) as count FROM products WHERE category_id = ?',
        [categoryId],
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (result[0].count > 0) {
                return res.status(400).json({ 
                    success: false, 
                    message: 'Cannot delete category with products. Move products first.' 
                });
            }
            
            // Check if category has subcategories
            db.query(
                'SELECT COUNT(*) as count FROM categories WHERE parent_id = ?',
                [categoryId],
                (err, subResult) => {
                    if (err) {
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    
                    if (subResult[0].count > 0) {
                        return res.status(400).json({ 
                            success: false, 
                            message: 'Cannot delete category with subcategories. Delete subcategories first.' 
                        });
                    }
                    
                    // Delete the category
                    db.query(
                        'DELETE FROM categories WHERE id = ?',
                        [categoryId],
                        (err, deleteResult) => {
                            if (err) {
                                return res.status(500).json({ success: false, error: err.message });
                            }
                            
                            res.json({
                                success: true,
                                message: 'Category deleted successfully'
                            });
                        }
                    );
                }
            );
        }
    );
});

module.exports = router;