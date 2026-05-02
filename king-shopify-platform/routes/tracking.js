const express = require('express');
const router = express.Router();

// Get tracking info for an order
router.get('/:orderNumber', (req, res) => {
    const orderNumber = req.params.orderNumber;
    
    req.db.query(
        `SELECT o.*, ot.* 
         FROM orders o 
         LEFT JOIN order_tracking ot ON o.id = ot.order_id 
         WHERE o.order_number = ? 
         ORDER BY ot.created_at DESC`,
        [orderNumber],
        (err, results) => {
            if (err) {
                console.error('Error fetching tracking:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (results.length === 0) {
                return res.status(404).json({ success: false, message: 'Order not found' });
            }
            
            const order = results[0];
            const trackingHistory = results.filter(r => r.id).map(r => ({
                id: r.id,
                status: r.status,
                location: r.location,
                description: r.description,
                created_at: r.created_at
            }));
            
            res.json({
                success: true,
                order: {
                    order_number: order.order_number,
                    order_status: order.order_status,
                    created_at: order.created_at,
                    tracking_number: order.tracking_number,
                    carrier: order.carrier,
                    estimated_delivery: order.estimated_delivery
                },
                tracking_history: trackingHistory
            });
        }
    );
});

// Add tracking update (for sellers/admins)
router.post('/', (req, res) => {
    const { order_id, status, location, description, tracking_number, carrier, estimated_delivery } = req.body;
    
    req.db.beginTransaction(err => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        
        // Add tracking record
        req.db.query(
            'INSERT INTO order_tracking (order_id, status, location, description, tracking_number, carrier, estimated_delivery) VALUES (?, ?, ?, ?, ?, ?, ?)',
            [order_id, status, location, description, tracking_number, carrier, estimated_delivery],
            (err, result) => {
                if (err) {
                    return req.db.rollback(() => {
                        res.status(500).json({ success: false, error: err.message });
                    });
                }
                
                // Update order with latest tracking info
                let updateFields = [];
                let updateParams = [];
                
                if (tracking_number) {
                    updateFields.push('tracking_number = ?');
                    updateParams.push(tracking_number);
                }
                
                if (carrier) {
                    updateFields.push('shipping_method = ?');
                    updateParams.push(carrier);
                }
                
                if (status) {
                    updateFields.push('order_status = ?');
                    updateParams.push(status);
                }
                
                if (updateFields.length > 0) {
                    updateParams.push(order_id);
                    req.db.query(
                        `UPDATE orders SET ${updateFields.join(', ')} WHERE id = ?`,
                        updateParams,
                        (err) => {
                            if (err) {
                                return req.db.rollback(() => {
                                    res.status(500).json({ success: false, error: err.message });
                                });
                            }
                            
                            req.db.commit(err => {
                                if (err) {
                                    return req.db.rollback(() => {
                                        res.status(500).json({ success: false, error: err.message });
                                    });
                                }
                                
                                res.json({
                                    success: true,
                                    message: 'Tracking added successfully',
                                    trackingId: result.insertId
                                });
                            });
                        }
                    );
                } else {
                    req.db.commit(err => {
                        if (err) {
                            return req.db.rollback(() => {
                                res.status(500).json({ success: false, error: err.message });
                            });
                        }
                        
                        res.json({
                            success: true,
                            message: 'Tracking added successfully',
                            trackingId: result.insertId
                        });
                    });
                }
            }
        );
    });
});

// Get all tracking updates for an order (internal ID)
router.get('/order/:orderId', (req, res) => {
    const orderId = req.params.orderId;
    
    req.db.query(
        'SELECT * FROM order_tracking WHERE order_id = ? ORDER BY created_at DESC',
        [orderId],
        (err, results) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, tracking: results });
        }
    );
});

module.exports = router;