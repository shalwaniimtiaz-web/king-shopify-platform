const express = require('express');
const router = express.Router();

// Get cart
router.get('/:sessionId', (req, res) => {
    const sessionId = req.params.sessionId;
    const customerId = req.query.customer_id;
    
    let query = 'SELECT c.*, p.name, p.price, p.image FROM cart c JOIN products p ON c.product_id = p.id WHERE c.session_id = ?';
    let params = [sessionId];
    
    if (customerId) {
        query = 'SELECT c.*, p.name, p.price, p.image FROM cart c JOIN products p ON c.product_id = p.id WHERE c.customer_id = ? OR c.session_id = ?';
        params = [customerId, sessionId];
    }
    
    req.db.query(query, params, (err, results) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        
        let total = 0;
        results.forEach(item => total += item.price * item.quantity);
        
        res.json({ success: true, cart: results, total, item_count: results.length });
    });
});

// Add to cart
router.post('/add', (req, res) => {
    const { store_id, session_id, customer_id, product_id, quantity } = req.body;
    
    req.db.query(
        'SELECT id, quantity FROM cart WHERE session_id = ? AND product_id = ?',
        [session_id, product_id],
        (err, existing) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            
            if (existing.length > 0) {
                const newQuantity = existing[0].quantity + (quantity || 1);
                req.db.query('UPDATE cart SET quantity = ? WHERE id = ?', [newQuantity, existing[0].id],
                    (err) => {
                        if (err) return res.status(500).json({ success: false, error: err.message });
                        res.json({ success: true, message: 'Cart updated' });
                    }
                );
            } else {
                req.db.query(
                    'INSERT INTO cart (store_id, session_id, customer_id, product_id, quantity) VALUES (?, ?, ?, ?, ?)',
                    [store_id || 1, session_id, customer_id || null, product_id, quantity || 1],
                    (err, result) => {
                        if (err) return res.status(500).json({ success: false, error: err.message });
                        res.json({ success: true, message: 'Added to cart', cartId: result.insertId });
                    }
                );
            }
        }
    );
});

// Update quantity
router.put('/:cartId', (req, res) => {
    const cartId = req.params.cartId;
    const { quantity } = req.body;
    
    if (quantity <= 0) {
        req.db.query('DELETE FROM cart WHERE id = ?', [cartId],
            (err) => {
                if (err) return res.status(500).json({ success: false, error: err.message });
                res.json({ success: true, message: 'Item removed' });
            }
        );
    } else {
        req.db.query('UPDATE cart SET quantity = ? WHERE id = ?', [quantity, cartId],
            (err) => {
                if (err) return res.status(500).json({ success: false, error: err.message });
                res.json({ success: true, message: 'Cart updated' });
            }
        );
    }
});

// Remove from cart
router.delete('/:cartId', (req, res) => {
    req.db.query('DELETE FROM cart WHERE id = ?', [req.params.cartId],
        (err) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, message: 'Item removed' });
        }
    );
});

// Clear cart
router.delete('/clear/:sessionId', (req, res) => {
    const sessionId = req.params.sessionId;
    const customerId = req.query.customer_id;
    
    let query = 'DELETE FROM cart WHERE session_id = ?';
    let params = [sessionId];
    
    if (customerId) {
        query = 'DELETE FROM cart WHERE customer_id = ? OR session_id = ?';
        params = [customerId, sessionId];
    }
    
    req.db.query(query, params, (err) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        res.json({ success: true, message: 'Cart cleared' });
    });
});

module.exports = router;