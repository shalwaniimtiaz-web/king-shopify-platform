const express = require('express');
const router = express.Router();

// Get customer wishlist
router.get('/:customerId', (req, res) => {
    const customerId = req.params.customerId;
    
    req.db.query(
        `SELECT w.*, p.name, p.price, p.image, p.slug 
         FROM wishlist w 
         JOIN products p ON w.product_id = p.id 
         WHERE w.customer_id = ?`,
        [customerId],
        (err, results) => {
            if (err) {
                console.error('Error fetching wishlist:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, wishlist: results });
        }
    );
});

// Add to wishlist
router.post('/add', (req, res) => {
    const { customer_id, product_id } = req.body;
    
    // Check if already in wishlist
    req.db.query(
        'SELECT id FROM wishlist WHERE customer_id = ? AND product_id = ?',
        [customer_id, product_id],
        (err, existing) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (existing.length > 0) {
                return res.json({ success: true, message: 'Product already in wishlist' });
            }
            
            // Add to wishlist
            req.db.query(
                'INSERT INTO wishlist (customer_id, product_id) VALUES (?, ?)',
                [customer_id, product_id],
                (err, result) => {
                    if (err) {
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    res.json({ 
                        success: true, 
                        message: 'Added to wishlist successfully',
                        wishlistId: result.insertId 
                    });
                }
            );
        }
    );
});

// Remove from wishlist
router.delete('/:customerId/:productId', (req, res) => {
    const { customerId, productId } = req.params;
    
    req.db.query(
        'DELETE FROM wishlist WHERE customer_id = ? AND product_id = ?',
        [customerId, productId],
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            if (result.affectedRows === 0) {
                return res.status(404).json({ success: false, message: 'Item not found in wishlist' });
            }
            res.json({ success: true, message: 'Removed from wishlist' });
        }
    );
});

// Check if product is in wishlist
router.get('/check/:customerId/:productId', (req, res) => {
    const { customerId, productId } = req.params;
    
    req.db.query(
        'SELECT id FROM wishlist WHERE customer_id = ? AND product_id = ?',
        [customerId, productId],
        (err, results) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ 
                success: true, 
                inWishlist: results.length > 0,
                wishlistId: results[0]?.id 
            });
        }
    );
});
// routes/wishlist.js – add these endpoints

// POST /api/wishlist/share
router.post('/share', async (req, res) => {
    try {
        const { items, userId } = req.body; // items: array of wishlist items
        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Wishlist is empty' });
        }

        // Generate a unique token
        const token = require('crypto').randomBytes(32).toString('hex');

        const query = `
            INSERT INTO shared_wishlists (token, user_id, items)
            VALUES (?, ?, ?)
        `;
        await db.query(query, [token, userId || null, JSON.stringify(items)]);

        const shareUrl = `${process.env.BASE_URL || 'https://kingshopify.com'}/wishlist.html?share=${token}`;

        res.json({ success: true, token, shareUrl });
    } catch (error) {
        console.error('Error creating share link:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

// GET /api/wishlist/shared/:token
router.get('/shared/:token', async (req, res) => {
    try {
        const { token } = req.params;
        const query = `SELECT items FROM shared_wishlists WHERE token = ? AND expires_at > NOW()`;
        const [rows] = await db.query(query, [token]);
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: 'Shared wishlist not found or expired' });
        }
        const items = JSON.parse(rows[0].items);
        res.json({ success: true, items });
    } catch (error) {
        console.error('Error fetching shared wishlist:', error);
        res.status(500).json({ success: false, message: 'Server error' });
    }
});

module.exports = router;