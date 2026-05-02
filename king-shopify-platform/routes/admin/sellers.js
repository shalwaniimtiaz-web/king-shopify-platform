const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');

// ========== GET ALL SELLERS ==========
router.get('/', (req, res) => {
    req.db.query(`
        SELECT s.*, 
               u.email, u.created_at as user_created,
               (SELECT COUNT(*) FROM products WHERE store_id = s.id) as total_products,
               (SELECT COUNT(*) FROM orders o 
                JOIN order_items oi ON o.id = oi.order_id 
                WHERE oi.store_id = s.id) as total_orders,
               (SELECT SUM(total_amount) FROM orders o 
                JOIN order_items oi ON o.id = oi.order_id 
                WHERE oi.store_id = s.id AND o.payment_status = 'paid') as total_sales,
               sb.available_balance,
               sb.pending_balance
        FROM sellers s
        LEFT JOIN users u ON s.user_id = u.id
        LEFT JOIN seller_balances sb ON s.id = sb.store_id
        ORDER BY s.created_at DESC
    `, (err, results) => {
        if (err) {
            console.error('Error fetching sellers:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, sellers: results });
    });
});

// ========== GET SINGLE SELLER ==========
router.get('/:id', (req, res) => {
    const sellerId = req.params.id;
    
    req.db.query(`
        SELECT s.*, 
               u.email, u.first_name, u.last_name, u.phone,
               (SELECT COUNT(*) FROM products WHERE store_id = s.id) as total_products,
               (SELECT COUNT(*) FROM orders o 
                JOIN order_items oi ON o.id = oi.order_id 
                WHERE oi.store_id = s.id) as total_orders,
               (SELECT SUM(total_amount) FROM orders o 
                JOIN order_items oi ON o.id = oi.order_id 
                WHERE oi.store_id = s.id AND o.payment_status = 'paid') as total_sales,
               sb.available_balance,
               sb.pending_balance,
               sb.total_earnings,
               sb.withdrawn_total
        FROM sellers s
        LEFT JOIN users u ON s.user_id = u.id
        LEFT JOIN seller_balances sb ON s.id = sb.store_id
        WHERE s.id = ?
    `, [sellerId], (err, results) => {
        if (err) {
            console.error('Error fetching seller:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Seller not found' });
        }
        
        // Get recent products
        req.db.query(
            'SELECT id, name, price, image, created_at FROM products WHERE store_id = ? ORDER BY created_at DESC LIMIT 5',
            [sellerId],
            (err, products) => {
                if (err) {
                    console.error('Error fetching seller products:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                // Get recent orders
                req.db.query(`
                    SELECT o.id, o.order_number, o.total_amount, o.created_at, o.order_status
                    FROM orders o
                    JOIN order_items oi ON o.id = oi.order_id
                    WHERE oi.store_id = ?
                    GROUP BY o.id
                    ORDER BY o.created_at DESC
                    LIMIT 5
                `, [sellerId], (err, orders) => {
                    if (err) {
                        console.error('Error fetching seller orders:', err);
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    
                    // Get payment accounts
                    req.db.query(
                        'SELECT id, account_type, account_details, is_default FROM seller_payment_accounts WHERE seller_id = ?',
                        [sellerId],
                        (err, paymentAccounts) => {
                            if (err) {
                                console.error('Error fetching payment accounts:', err);
                                return res.status(500).json({ success: false, error: err.message });
                            }
                            
                            res.json({
                                success: true,
                                seller: {
                                    ...results[0],
                                    recent_products: products,
                                    recent_orders: orders,
                                    payment_accounts: paymentAccounts
                                }
                            });
                        }
                    );
                });
            }
        );
    });
});

// ========== UPDATE SELLER STATUS ==========
router.put('/:id/status', (req, res) => {
    const sellerId = req.params.id;
    const { status, reason } = req.body; // status: active, suspended, pending
    
    if (!['active', 'suspended', 'pending'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    
    req.db.query(
        'UPDATE sellers SET is_active = ?, updated_at = NOW() WHERE id = ?',
        [status === 'active' ? 1 : 0, sellerId],
        (err, result) => {
            if (err) {
                console.error('Error updating seller status:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            // Log activity
            req.db.query(
                'INSERT INTO activity_logs (store_id, user_type, user_id, action, description) VALUES (?, ?, ?, ?, ?)',
                [1, 'admin', req.adminId || 1, 'update_seller_status', 
                 `Seller ${sellerId} status changed to ${status}`]
            );
            
            res.json({ 
                success: true, 
                message: `Seller ${status === 'active' ? 'activated' : 'suspended'} successfully` 
            });
        }
    );
});

// ========== APPROVE NEW SELLER ==========
router.post('/:id/approve', (req, res) => {
    const sellerId = req.params.id;
    const { commission_rate } = req.body;
    
    req.db.query(
        'UPDATE sellers SET is_active = 1, approved_at = NOW(), commission_rate = ? WHERE id = ?',
        [commission_rate || 10.00, sellerId],
        (err, result) => {
            if (err) {
                console.error('Error approving seller:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            // Initialize seller balance
            req.db.query(
                'INSERT INTO seller_balances (store_id, total_earnings, available_balance, pending_balance) VALUES (?, 0, 0, 0)',
                [sellerId]
            );
            
            // Send notification (you would implement email here)
            
            res.json({ success: true, message: 'Seller approved successfully' });
        }
    );
});

// ========== DELETE SELLER ==========
router.delete('/:id', (req, res) => {
    const sellerId = req.params.id;
    
    // Check if seller has orders
    req.db.query(`
        SELECT COUNT(*) as order_count FROM orders o 
        JOIN order_items oi ON o.id = oi.order_id 
        WHERE oi.store_id = ?
    `, [sellerId], (err, result) => {
        if (err) {
            console.error('Error checking seller orders:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (result[0].order_count > 0) {
            return res.status(400).json({ 
                success: false, 
                message: 'Cannot delete seller with existing orders. Suspend instead.' 
            });
        }
        
        // Delete seller (cascade will handle related records)
        req.db.query('DELETE FROM sellers WHERE id = ?', [sellerId], (err, result) => {
            if (err) {
                console.error('Error deleting seller:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ success: true, message: 'Seller deleted successfully' });
        });
    });
});

// ========== GET SELLER STATISTICS ==========
router.get('/:id/stats', (req, res) => {
    const sellerId = req.params.id;
    const { period } = req.query; // week, month, year
    
    let dateFilter = '';
    if (period === 'week') {
        dateFilter = 'AND DATE(o.created_at) >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)';
    } else if (period === 'month') {
        dateFilter = 'AND DATE(o.created_at) >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)';
    } else if (period === 'year') {
        dateFilter = 'AND DATE(o.created_at) >= DATE_SUB(CURDATE(), INTERVAL 365 DAY)';
    }
    
    req.db.query(`
        SELECT 
            DATE(o.created_at) as date,
            COUNT(DISTINCT o.id) as orders,
            SUM(oi.quantity) as items_sold,
            SUM(oi.total) as revenue
        FROM orders o
        JOIN order_items oi ON o.id = oi.order_id
        WHERE oi.store_id = ? AND o.payment_status = 'paid' ${dateFilter}
        GROUP BY DATE(o.created_at)
        ORDER BY date DESC
    `, [sellerId], (err, dailyStats) => {
        if (err) {
            console.error('Error fetching seller stats:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        // Get category breakdown
        req.db.query(`
            SELECT 
                c.name as category,
                COUNT(DISTINCT o.id) as orders,
                SUM(oi.quantity) as items_sold,
                SUM(oi.total) as revenue
            FROM orders o
            JOIN order_items oi ON o.id = oi.order_id
            JOIN products p ON oi.product_id = p.id
            LEFT JOIN categories c ON p.category_id = c.id
            WHERE oi.store_id = ? AND o.payment_status = 'paid'
            GROUP BY c.id
            ORDER BY revenue DESC
        `, [sellerId], (err, categoryStats) => {
            if (err) {
                console.error('Error fetching category stats:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({
                success: true,
                stats: {
                    daily: dailyStats,
                    categories: categoryStats
                }
            });
        });
    });
});

module.exports = router;