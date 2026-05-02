const express = require('express');
const crypto = require('crypto');

// This router factory expects a database connection (db) from server.js
module.exports = function(db) {
    const router = express.Router();

    // GET /api/wishlist/shared/:token
    router.get('/shared/:token', (req, res) => {
        const { token } = req.params;
        const query = `SELECT items FROM shared_wishlists WHERE token = ? AND expires_at > NOW()`;

        db.query(query, [token], (err, rows) => {
            if (err) {
                console.error('Error fetching shared wishlist:', err);
                return res.status(500).json({ success: false, message: 'Database error' });
            }
            if (rows.length === 0) {
                return res.status(404).json({ success: false, message: 'Shared wishlist not found or expired' });
            }
            try {
                const items = JSON.parse(rows[0].items);
                res.json({ success: true, items });
            } catch (parseErr) {
                console.error('Error parsing wishlist items:', parseErr);
                res.status(500).json({ success: false, message: 'Invalid wishlist data' });
            }
        });
    });

    // POST /api/wishlist/share
    router.post('/share', (req, res) => {
        const { items, userId } = req.body;

        if (!items || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ success: false, message: 'Wishlist is empty' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        const query = `
            INSERT INTO shared_wishlists (token, user_id, items)
            VALUES (?, ?, ?)
        `;

        db.query(query, [token, userId || null, JSON.stringify(items)], (err, result) => {
            if (err) {
                console.error('Error creating share link:', err);
                return res.status(500).json({ success: false, message: 'Database error' });
            }

            const baseUrl = process.env.BASE_URL || 'http://localhost:3000';
            const shareUrl = `${baseUrl}/wishlist.html?share=${token}`;

            res.json({ success: true, token, shareUrl });
        });
    });

    return router;
};