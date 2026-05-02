const express = require('express');
const router = express.Router();

// GET all withdrawals for admin
router.get('/', (req, res) => {
    const db = req.db;
    
    const query = `
        SELECT 
            w.*,
            s.store_name,
            s.owner_name,
            s.store_email,
            spa.account_type,
            spa.account_details
        FROM seller_withdrawals w
        LEFT JOIN stores s ON w.seller_id = s.id
        LEFT JOIN seller_payment_accounts spa ON w.payment_account_id = spa.id
        ORDER BY 
            CASE w.withdrawal_status
                WHEN 'pending' THEN 1
                WHEN 'processing' THEN 2
                WHEN 'completed' THEN 3
                WHEN 'rejected' THEN 4
            END,
            w.created_at DESC
    `;
    
    db.query(query, (err, withdrawals) => {
        if (err) {
            console.error('Error fetching withdrawals:', err);
            return res.status(500).json({ 
                success: false, 
                error: err.message,
                withdrawals: []
            });
        }
        
        res.json({ 
            success: true, 
            withdrawals: withdrawals,
            count: withdrawals.length
        });
    });
});

// GET pending withdrawals count
router.get('/pending/count', (req, res) => {
    const db = req.db;
    
    db.query(
        'SELECT COUNT(*) as count FROM seller_withdrawals WHERE withdrawal_status = "pending"',
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({
                success: true,
                count: result[0].count
            });
        }
    );
});

// GET single withdrawal by ID
router.get('/:id', (req, res) => {
    const db = req.db;
    const withdrawalId = req.params.id;
    
    const query = `
        SELECT 
            w.*,
            s.store_name,
            s.owner_name,
            s.store_email,
            s.store_currency,
            spa.account_type,
            spa.account_details,
            sb.available_balance,
            sb.total_earnings
        FROM seller_withdrawals w
        LEFT JOIN stores s ON w.seller_id = s.id
        LEFT JOIN seller_payment_accounts spa ON w.payment_account_id = spa.id
        LEFT JOIN seller_balances sb ON w.seller_id = sb.store_id
        WHERE w.id = ?
    `;
    
    db.query(query, [withdrawalId], (err, results) => {
        if (err) {
            console.error('Error fetching withdrawal:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Withdrawal not found' });
        }
        
        res.json({
            success: true,
            withdrawal: results[0]
        });
    });
});

// Update withdrawal status (approve/reject)
router.put('/:id/status', (req, res) => {
    const db = req.db;
    const withdrawalId = req.params.id;
    const { status, admin_notes, transaction_id } = req.body;
    
    // Validate status
    const validStatuses = ['pending', 'processing', 'completed', 'rejected'];
    if (!validStatuses.includes(status)) {
        return res.status(400).json({ 
            success: false, 
            message: 'Invalid status. Must be: pending, processing, completed, or rejected' 
        });
    }
    
    // Start transaction
    db.beginTransaction(err => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        
        // Get withdrawal details first
        db.query(
            'SELECT seller_id, amount, withdrawal_status FROM seller_withdrawals WHERE id = ?',
            [withdrawalId],
            (err, withdrawals) => {
                if (err) {
                    return db.rollback(() => {
                        res.status(500).json({ success: false, error: err.message });
                    });
                }
                
                if (withdrawals.length === 0) {
                    return db.rollback(() => {
                        res.status(404).json({ success: false, message: 'Withdrawal not found' });
                    });
                }
                
                const withdrawal = withdrawals[0];
                
                // If approving a pending withdrawal, update seller balance
                if (status === 'completed' && withdrawal.withdrawal_status === 'pending') {
                    db.query(
                        'UPDATE seller_balances SET withdrawn_total = withdrawn_total + ? WHERE store_id = ?',
                        [withdrawal.amount, withdrawal.seller_id],
                        (err) => {
                            if (err) {
                                return db.rollback(() => {
                                    res.status(500).json({ success: false, error: err.message });
                                });
                            }
                            
                            updateWithdrawalStatus();
                        }
                    );
                } 
                // If rejecting, add amount back to available balance
                else if (status === 'rejected' && withdrawal.withdrawal_status === 'pending') {
                    db.query(
                        'UPDATE seller_balances SET available_balance = available_balance + ? WHERE store_id = ?',
                        [withdrawal.amount, withdrawal.seller_id],
                        (err) => {
                            if (err) {
                                return db.rollback(() => {
                                    res.status(500).json({ success: false, error: err.message });
                                });
                            }
                            
                            updateWithdrawalStatus();
                        }
                    );
                } else {
                    updateWithdrawalStatus();
                }
                
                function updateWithdrawalStatus() {
                    let query = 'UPDATE seller_withdrawals SET withdrawal_status = ?, processed_at = NOW()';
                    const params = [status];
                    
                    if (admin_notes) {
                        query += ', admin_notes = ?';
                        params.push(admin_notes);
                    }
                    
                    if (transaction_id) {
                        query += ', transaction_id = ?';
                        params.push(transaction_id);
                    }
                    
                    query += ' WHERE id = ?';
                    params.push(withdrawalId);
                    
                    db.query(query, params, (err) => {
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
                                message: `Withdrawal ${status} successfully`
                            });
                        });
                    });
                }
            }
        );
    });
});

// Bulk update withdrawals
router.post('/bulk-update', (req, res) => {
    const db = req.db;
    const { withdrawal_ids, status, admin_notes } = req.body;
    
    if (!withdrawal_ids || !Array.isArray(withdrawal_ids) || withdrawal_ids.length === 0) {
        return res.status(400).json({ success: false, message: 'No withdrawal IDs provided' });
    }
    
    if (!status) {
        return res.status(400).json({ success: false, message: 'Status is required' });
    }
    
    const placeholders = withdrawal_ids.map(() => '?').join(',');
    const query = `UPDATE seller_withdrawals SET withdrawal_status = ?, admin_notes = CONCAT(IFNULL(admin_notes, ""), ?), processed_at = NOW() WHERE id IN (${placeholders})`;
    const params = [status, admin_notes ? '\n' + admin_notes : '', ...withdrawal_ids];
    
    db.query(query, params, (err, result) => {
        if (err) {
            console.error('Error bulk updating withdrawals:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({
            success: true,
            message: `Updated ${result.affectedRows} withdrawals`,
            affectedRows: result.affectedRows
        });
    });
});

module.exports = router;