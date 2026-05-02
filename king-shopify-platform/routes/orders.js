const express = require('express');
const router = express.Router();
// GET customer orders
router.get('/customers/:customerId/orders', async (req, res) => {
    try {
        const [orders] = await db.query(`
            SELECT o.*, 
                   COUNT(oi.id) as item_count,
                   SUM(oi.price * oi.quantity) as total_amount
            FROM orders o
            LEFT JOIN order_items oi ON o.id = oi.order_id
            WHERE o.customer_id = ?
            GROUP BY o.id
            ORDER BY o.created_at DESC
        `, [req.params.customerId]);
        
        res.json(orders);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});
// GET all orders for admin
router.get('/', (req, res) => {
    const db = req.db;
    
    const query = `
        SELECT 
            o.*,
            s.store_name,
            COUNT(oi.id) as total_items
        FROM orders o
        LEFT JOIN stores s ON o.store_id = s.id
        LEFT JOIN order_items oi ON o.id = oi.order_id
        GROUP BY o.id
        ORDER BY o.created_at DESC
    `;
    
    db.query(query, (err, orders) => {
        if (err) {
            console.error('Error fetching orders:', err);
            return res.status(500).json({ 
                success: false, 
                error: err.message,
                orders: []
            });
        }
        
        res.json({ 
            success: true, 
            orders: orders,
            count: orders.length
        });
    });
});

// GET single order by ID
router.get('/:id', (req, res) => {
    const db = req.db;
    const orderId = req.params.id;
    
    const orderQuery = `
        SELECT 
            o.*,
            s.store_name
        FROM orders o
        LEFT JOIN stores s ON o.store_id = s.id
        WHERE o.id = ?
    `;
    
    db.query(orderQuery, [orderId], (err, orders) => {
        if (err) {
            console.error('Error fetching order:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (orders.length === 0) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        
        const order = orders[0];
        
        // Get order items
        const itemsQuery = `
            SELECT oi.*, p.image, p.sku
            FROM order_items oi
            LEFT JOIN products p ON oi.product_id = p.id
            WHERE oi.order_id = ?
        `;
        
        db.query(itemsQuery, [orderId], (err, items) => {
            if (err) {
                console.error('Error fetching order items:', err);
                return res.json({ success: true, order: order, items: [] });
            }
            
            res.json({
                success: true,
                order: order,
                items: items
            });
        });
    });
});

// Update order status
router.put('/:id/status', (req, res) => {
    const db = req.db;
    const orderId = req.params.id;
    const { order_status, payment_status, admin_notes } = req.body;
    
    let query = 'UPDATE orders SET ';
    const updates = [];
    const params = [];
    
    if (order_status) {
        updates.push('order_status = ?');
        params.push(order_status);
    }
    
    if (payment_status) {
        updates.push('payment_status = ?');
        params.push(payment_status);
    }
    
    if (admin_notes) {
        updates.push('admin_notes = CONCAT(IFNULL(admin_notes, ""), ?)');
        params.push('\n' + admin_notes);
    }
    
    if (updates.length === 0) {
        return res.status(400).json({ success: false, message: 'No fields to update' });
    }
    
    updates.push('updated_at = NOW()');
    query += updates.join(', ') + ' WHERE id = ?';
    params.push(orderId);
    
    db.query(query, params, (err, result) => {
        if (err) {
            console.error('Error updating order:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({
            success: true,
            message: 'Order updated successfully'
        });
    });
});

// Delete order
router.delete('/:id', (req, res) => {
    const db = req.db;
    const orderId = req.params.id;
    
    // Start transaction
    db.beginTransaction(err => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        
        // Delete order items first
        db.query('DELETE FROM order_items WHERE order_id = ?', [orderId], (err) => {
            if (err) {
                return db.rollback(() => {
                    res.status(500).json({ success: false, error: err.message });
                });
            }
            
            // Delete order
            db.query('DELETE FROM orders WHERE id = ?', [orderId], (err, result) => {
                if (err) {
                    return db.rollback(() => {
                        res.status(500).json({ success: false, error: err.message });
                    });
                }
                
                db.commit(err => {
                    if (err) {
                        return db.rollback(() => {
                            res.status(500).json({ success: false, error: err.message });
                        });
                    }
                    
                    res.json({
                        success: true,
                        message: 'Order deleted successfully'
                    });
                });
            });
        });
    });
});

module.exports = router;