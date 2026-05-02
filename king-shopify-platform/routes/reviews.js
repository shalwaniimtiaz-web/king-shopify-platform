const express = require('express');
const router = express.Router();

// Get reviews for a product
router.get('/product/:productId', (req, res) => {
    const productId = req.params.productId;
    const { page = 1, limit = 10 } = req.query;
    const offset = (page - 1) * limit;
    
    // Get reviews with pagination
    req.db.query(
        `SELECT SQL_CALC_FOUND_ROWS * FROM product_reviews 
         WHERE product_id = ? AND is_approved = 1 
         ORDER BY created_at DESC 
         LIMIT ? OFFSET ?`,
        [productId, parseInt(limit), parseInt(offset)],
        (err, reviews) => {
            if (err) {
                console.error('Error fetching reviews:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            // Get total count
            req.db.query('SELECT FOUND_ROWS() as total', (err, totalResult) => {
                if (err) {
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                // Get review stats
                req.db.query(
                    'SELECT AVG(rating) as average_rating, COUNT(*) as total_reviews FROM product_reviews WHERE product_id = ? AND is_approved = 1',
                    [productId],
                    (err, stats) => {
                        if (err) {
                            return res.status(500).json({ success: false, error: err.message });
                        }
                        
                        res.json({
                            success: true,
                            reviews: reviews,
                            stats: {
                                average_rating: parseFloat(stats[0]?.average_rating || 0).toFixed(1),
                                total_reviews: stats[0]?.total_reviews || 0
                            },
                            pagination: {
                                current_page: parseInt(page),
                                total_pages: Math.ceil(totalResult[0].total / limit),
                                total_items: totalResult[0].total,
                                items_per_page: parseInt(limit)
                            }
                        });
                    }
                );
            });
        }
    );
});

// Add a review
router.post('/', (req, res) => {
    const { product_id, customer_id, customer_name, customer_email, rating, title, review, images } = req.body;
    
    // Validate required fields
    if (!product_id || !customer_name || !customer_email || !rating || !review) {
        return res.status(400).json({ 
            success: false, 
            message: 'Missing required fields' 
        });
    }
    
    // Validate rating
    if (rating < 1 || rating > 5) {
        return res.status(400).json({ 
            success: false, 
            message: 'Rating must be between 1 and 5' 
        });
    }
    
    // Check if customer already reviewed this product
    if (customer_id) {
        req.db.query(
            'SELECT id FROM product_reviews WHERE product_id = ? AND customer_id = ?',
            [product_id, customer_id],
            (err, existing) => {
                if (err) {
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                if (existing.length > 0) {
                    return res.status(400).json({ 
                        success: false, 
                        message: 'You have already reviewed this product' 
                    });
                }
                
                insertReview();
            }
        );
    } else {
        insertReview();
    }
    
    function insertReview() {
        const query = `INSERT INTO product_reviews 
                       (product_id, customer_id, customer_name, customer_email, rating, title, review, images, is_approved) 
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`;
        
        req.db.query(
            query,
            [product_id, customer_id || null, customer_name, customer_email, rating, title || null, review, images || null],
            (err, result) => {
                if (err) {
                    console.error('Error adding review:', err);
                    return res.status(500).json({ 
                        success: false, 
                        error: err.message 
                    });
                }
                
                res.json({
                    success: true,
                    message: 'Review submitted successfully. Pending approval.',
                    reviewId: result.insertId
                });
            }
        );
    }
});

// Check if customer reviewed a product
router.get('/check/:customerId/:productId', (req, res) => {
    const { customerId, productId } = req.params;
    
    req.db.query(
        'SELECT id, rating, review, created_at FROM product_reviews WHERE customer_id = ? AND product_id = ?',
        [customerId, productId],
        (err, results) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({
                success: true,
                hasReviewed: results.length > 0,
                review: results[0] || null
            });
        }
    );
});

// Mark review as helpful
router.post('/:reviewId/helpful', (req, res) => {
    const reviewId = req.params.reviewId;
    
    req.db.query(
        'UPDATE product_reviews SET helpful_count = helpful_count + 1 WHERE id = ?',
        [reviewId],
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Review not found' });
            }
            res.json({ success: true, message: 'Thank you for your feedback' });
        }
    );
});

// Admin: Get pending reviews
router.get('/admin/pending', (req, res) => {
    req.db.query(
        `SELECT r.*, p.name as product_name 
         FROM product_reviews r 
         JOIN products p ON r.product_id = p.id 
         WHERE r.is_approved = 0 
         ORDER BY r.created_at DESC`,
        (err, results) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, reviews: results });
        }
    );
});

// Admin: Approve review
router.put('/admin/:reviewId/approve', (req, res) => {
    const reviewId = req.params.reviewId;
    
    req.db.query(
        'UPDATE product_reviews SET is_approved = 1 WHERE id = ?',
        [reviewId],
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Review not found' });
            }
            res.json({ success: true, message: 'Review approved successfully' });
        }
    );
});

// Admin: Delete review
router.delete('/admin/:reviewId', (req, res) => {
    const reviewId = req.params.reviewId;
    
    req.db.query(
        'DELETE FROM product_reviews WHERE id = ?',
        [reviewId],
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Review not found' });
            }
            res.json({ success: true, message: 'Review deleted successfully' });
        }
    );
});

module.exports = router;