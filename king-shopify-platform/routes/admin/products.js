const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Configure multer for product images
const uploadDir = path.join(__dirname, '../../public/uploads/products');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, 'product-' + uniqueSuffix + ext);
    }
});

const upload = multer({ 
    storage: storage,
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);
        
        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Only image files are allowed'));
        }
    }
});

// ========== GET ALL PRODUCTS ==========
router.get('/', (req, res) => {
    let { search, category, status, seller, page, limit } = req.query;
    page = parseInt(page) || 1;
    limit = parseInt(limit) || 20;
    const offset = (page - 1) * limit;
    
    let query = `
        SELECT p.*, 
               s.store_name as seller_name,
               c.name as category_name,
               (SELECT COUNT(*) FROM order_items WHERE product_id = p.id) as total_orders
        FROM products p
        LEFT JOIN sellers s ON p.store_id = s.id
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE 1=1
    `;
    let countQuery = `SELECT COUNT(*) as total FROM products p WHERE 1=1`;
    let params = [];
    let countParams = [];
    
    if (search) {
        query += ` AND (p.name LIKE ? OR p.sku LIKE ? OR p.description LIKE ?)`;
        countQuery += ` AND (name LIKE ? OR sku LIKE ? OR description LIKE ?)`;
        const searchPattern = `%${search}%`;
        params.push(searchPattern, searchPattern, searchPattern);
        countParams.push(searchPattern, searchPattern, searchPattern);
    }
    
    if (category) {
        query += ` AND p.category_id = ?`;
        countQuery += ` AND category_id = ?`;
        params.push(category);
        countParams.push(category);
    }
    
    if (status === 'active') {
        query += ` AND p.is_published = 1`;
        countQuery += ` AND is_published = 1`;
    } else if (status === 'draft') {
        query += ` AND p.is_published = 0`;
        countQuery += ` AND is_published = 0`;
    }
    
    if (seller) {
        query += ` AND p.store_id = ?`;
        countQuery += ` AND store_id = ?`;
        params.push(seller);
        countParams.push(seller);
    }
    
    query += ` ORDER BY p.created_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);
    
    req.db.query(query, params, (err, products) => {
        if (err) {
            console.error('Error fetching products:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        req.db.query(countQuery, countParams, (err, countResult) => {
            if (err) {
                console.error('Error counting products:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({
                success: true,
                products: products,
                pagination: {
                    page: page,
                    limit: limit,
                    total: countResult[0].total,
                    pages: Math.ceil(countResult[0].total / limit)
                }
            });
        });
    });
});

// ========== GET SINGLE PRODUCT ==========
router.get('/:id', (req, res) => {
    const productId = req.params.id;
    
    req.db.query(`
        SELECT p.*, 
               s.store_name as seller_name,
               s.store_email as seller_email,
               c.name as category_name,
               (SELECT COUNT(*) FROM order_items WHERE product_id = p.id) as total_orders,
               (SELECT SUM(quantity) FROM order_items WHERE product_id = p.id) as total_sold
        FROM products p
        LEFT JOIN sellers s ON p.store_id = s.id
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE p.id = ?
    `, [productId], (err, results) => {
        if (err) {
            console.error('Error fetching product:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }
        
        // Get recent orders for this product
        req.db.query(`
            SELECT o.order_number, o.created_at, oi.quantity, oi.price, o.customer_name
            FROM order_items oi
            JOIN orders o ON oi.order_id = o.id
            WHERE oi.product_id = ?
            ORDER BY o.created_at DESC
            LIMIT 10
        `, [productId], (err, orders) => {
            if (err) {
                console.error('Error fetching product orders:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            // Get reviews
            req.db.query(`
                SELECT * FROM product_reviews 
                WHERE product_id = ? 
                ORDER BY created_at DESC
            `, [productId], (err, reviews) => {
                if (err) {
                    console.error('Error fetching reviews:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                res.json({
                    success: true,
                    product: {
                        ...results[0],
                        recent_orders: orders,
                        reviews: reviews
                    }
                });
            });
        });
    });
});

// ========== UPDATE PRODUCT STATUS ==========
router.put('/:id/status', (req, res) => {
    const productId = req.params.id;
    const { status } = req.body; // publish, unpublish
    
    const isPublished = status === 'publish' ? 1 : 0;
    
    req.db.query(
        'UPDATE products SET is_published = ?, updated_at = NOW() WHERE id = ?',
        [isPublished, productId],
        (err, result) => {
            if (err) {
                console.error('Error updating product status:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                message: `Product ${status === 'publish' ? 'published' : 'unpublished'} successfully` 
            });
        }
    );
});

// ========== UPDATE PRODUCT ==========
router.put('/:id', upload.single('image'), (req, res) => {
    const productId = req.params.id;
    const { name, price, description, brand, stock, category_id, is_published } = req.body;
    
    req.db.query('SELECT image FROM products WHERE id = ?', [productId], (err, results) => {
        if (err) {
            console.error('Error fetching product for update:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }
        
        const currentImage = results[0].image;
        let newImage = currentImage;
        
        if (req.file) {
            newImage = req.file.filename;
            
            // Delete old image if not default
            if (currentImage && currentImage !== 'default-product.jpg') {
                const oldImagePath = path.join(uploadDir, currentImage);
                if (fs.existsSync(oldImagePath)) {
                    fs.unlinkSync(oldImagePath);
                }
            }
        }
        
        req.db.query(
            `UPDATE products 
             SET name = ?, price = ?, description = ?, brand = ?, 
                 stock = ?, category_id = ?, image = ?, is_published = ?, updated_at = NOW()
             WHERE id = ?`,
            [name, price, description, brand, stock, category_id, newImage, is_published, productId],
            (err, result) => {
                if (err) {
                    console.error('Error updating product:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                res.json({ 
                    success: true, 
                    message: 'Product updated successfully',
                    image: newImage
                });
            }
        );
    });
});

// ========== DELETE PRODUCT ==========
router.delete('/:id', (req, res) => {
    const productId = req.params.id;
    
    // Check if product has orders
    req.db.query('SELECT COUNT(*) as count FROM order_items WHERE product_id = ?', [productId], (err, result) => {
        if (err) {
            console.error('Error checking product orders:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (result[0].count > 0) {
            return res.status(400).json({ 
                success: false, 
                message: 'Cannot delete product with existing orders. Unpublish instead.' 
            });
        }
        
        // Get image to delete
        req.db.query('SELECT image FROM products WHERE id = ?', [productId], (err, results) => {
            if (err) {
                console.error('Error fetching product image:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            const image = results[0]?.image;
            
            // Delete from database
            req.db.query('DELETE FROM products WHERE id = ?', [productId], (err, result) => {
                if (err) {
                    console.error('Error deleting product:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                // Delete image file
                if (image && image !== 'default-product.jpg') {
                    const imagePath = path.join(uploadDir, image);
                    if (fs.existsSync(imagePath)) {
                        fs.unlinkSync(imagePath);
                    }
                }
                
                res.json({ success: true, message: 'Product deleted successfully' });
            });
        });
    });
});

// ========== BULK ACTIONS ==========
router.post('/bulk', (req, res) => {
    const { action, productIds } = req.body;
    
    if (!productIds || !productIds.length) {
        return res.status(400).json({ success: false, message: 'No products selected' });
    }
    
    let query = '';
    let message = '';
    
    switch(action) {
        case 'publish':
            query = 'UPDATE products SET is_published = 1 WHERE id IN (?)';
            message = 'Products published successfully';
            break;
        case 'unpublish':
            query = 'UPDATE products SET is_published = 0 WHERE id IN (?)';
            message = 'Products unpublished successfully';
            break;
        case 'delete':
            // Check if any have orders
            req.db.query('SELECT product_id FROM order_items WHERE product_id IN (?)', [productIds], (err, results) => {
                if (err) {
                    console.error('Error checking products for bulk delete:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                if (results.length > 0) {
                    return res.status(400).json({ 
                        success: false, 
                        message: 'Some products have orders and cannot be deleted' 
                    });
                }
                
                // Get images to delete
                req.db.query('SELECT image FROM products WHERE id IN (?)', [productIds], (err, images) => {
                    if (err) {
                        console.error('Error fetching product images:', err);
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    
                    // Delete from database
                    req.db.query('DELETE FROM products WHERE id IN (?)', [productIds], (err, result) => {
                        if (err) {
                            console.error('Error bulk deleting products:', err);
                            return res.status(500).json({ success: false, error: err.message });
                        }
                        
                        // Delete image files
                        images.forEach(img => {
                            if (img.image && img.image !== 'default-product.jpg') {
                                const imagePath = path.join(uploadDir, img.image);
                                if (fs.existsSync(imagePath)) {
                                    fs.unlinkSync(imagePath);
                                }
                            }
                        });
                        
                        res.json({ success: true, message: 'Products deleted successfully' });
                    });
                });
            });
            return;
        default:
            return res.status(400).json({ success: false, message: 'Invalid action' });
    }
    
    req.db.query(query, [productIds], (err, result) => {
        if (err) {
            console.error('Error in bulk action:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ success: true, message });
    });
});

module.exports = router;