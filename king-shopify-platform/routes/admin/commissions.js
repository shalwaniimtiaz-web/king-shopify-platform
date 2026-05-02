const express = require('express');
const router = express.Router();

// GET all commissions for admin
router.get('/', (req, res) => {
    const db = req.db;
    
    const query = `
        SELECT 
            c.*,
            s.store_name,
            p.name as product_name
        FROM commissions c
        LEFT JOIN stores s ON c.store_id = s.id
        LEFT JOIN products p ON c.product_id = p.id
        ORDER BY c.created_at DESC
    `;
    
    db.query(query, (err, commissions) => {
        if (err) {
            console.error('Error fetching commissions:', err);
            return res.status(500).json({ 
                success: false, 
                error: err.message,
                commissions: []
            });
        }
        
        res.json({ 
            success: true, 
            commissions: commissions,
            count: commissions.length
        });
    });
});

// GET commission statistics
router.get('/stats', (req, res) => {
    const db = req.db;
    
    const query = `
        SELECT 
            COUNT(*) as total_commissions,
            SUM(commission_amount) as total_commission,
            SUM(seller_earnings) as total_seller_earnings,
            SUM(CASE WHEN status = 'pending' THEN commission_amount ELSE 0 END) as pending_commission,
            SUM(CASE WHEN status = 'paid' THEN commission_amount ELSE 0 END) as paid_commission
        FROM commissions
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching commission stats:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({
            success: true,
            stats: results[0] || {
                total_commissions: 0,
                total_commission: 0,
                total_seller_earnings: 0,
                pending_commission: 0,
                paid_commission: 0
            }
        });
    });
});

// GET commissions by store
router.get('/store/:storeId', (req, res) => {
    const db = req.db;
    const storeId = req.params.storeId;
    
    const query = `
        SELECT * FROM commissions 
        WHERE store_id = ? 
        ORDER BY created_at DESC
    `;
    
    db.query(query, [storeId], (err, commissions) => {
        if (err) {
            console.error('Error fetching store commissions:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({
            success: true,
            commissions: commissions
        });
    });
});

// GET single commission by ID
router.get('/:id', (req, res) => {
    const db = req.db;
    const commissionId = req.params.id;
    
    const query = `
        SELECT 
            c.*,
            s.store_name,
            s.owner_name,
            s.store_email,
            p.name as product_name,
            p.price as product_price,
            o.order_number,
            o.customer_name,
            o.created_at as order_date
        FROM commissions c
        LEFT JOIN stores s ON c.store_id = s.id
        LEFT JOIN products p ON c.product_id = p.id
        LEFT JOIN orders o ON c.order_id = o.id
        WHERE c.id = ?
    `;
    
    db.query(query, [commissionId], (err, results) => {
        if (err) {
            console.error('Error fetching commission:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Commission not found' });
        }
        
        res.json({
            success: true,
            commission: results[0]
        });
    });
});

// Update commission status
router.put('/:id/status', (req, res) => {
    const db = req.db;
    const commissionId = req.params.id;
    const { status, paid_date, notes } = req.body;
    
    const validStatuses = ['pending', 'paid', 'cancelled'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ 
            success: false, 
            message: 'Invalid status. Must be: pending, paid, or cancelled' 
        });
    }
    
    let query = 'UPDATE commissions SET status = ?';
    const params = [status];
    
    if (status === 'paid') {
        query += ', paid_date = ?';
        params.push(paid_date || new Date());
    }
    
    if (notes) {
        query += ', notes = ?';
        params.push(notes);
    }
    
    query += ' WHERE id = ?';
    params.push(commissionId);
    
    db.query(query, params, (err, result) => {
        if (err) {
            console.error('Error updating commission:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({
            success: true,
            message: 'Commission status updated successfully'
        });
    });
});

module.exports = router;