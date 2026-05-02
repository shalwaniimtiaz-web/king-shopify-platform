const express = require('express');
const mysql = require('mysql2');
const dotenv = require('dotenv');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

// Load environment variables
dotenv.config();

const app = express();

// ============ FIXED CORS CONFIGURATION ============
app.use(cors({
    origin: true,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// ============ ADMIN WITHDRAWAL ROUTES (MUST BE FIRST) ============
app.get('/api/admin/withdrawals/total-pending', (req, res) => {
    // Total pending commissions
    const sqlPending = 'SELECT COALESCE(SUM(commission_amount),0) as total FROM commissions WHERE status = "pending"';
    // Total completed withdrawals (money already taken out)
    const sqlCompleted = 'SELECT COALESCE(SUM(amount),0) as total FROM admin_withdrawals WHERE status = "completed"';
    
    db.query(sqlPending, (err, pendingResult) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        db.query(sqlCompleted, (err, completedResult) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            const pendingCommissions = parseFloat(pendingResult[0].total);
            const completedWithdrawals = parseFloat(completedResult[0].total);
            const available = pendingCommissions - completedWithdrawals;
            res.json({ success: true, total: available > 0 ? available : 0 });
        });
    });
});

app.get('/api/admin/withdrawals/history', (req, res) => {
    console.log('✅ history route called');
    db.query('SELECT * FROM admin_withdrawals ORDER BY requested_at DESC', (err, results) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        res.json({ success: true, withdrawals: results });
    });
});

app.post('/api/admin/withdrawals/request', (req, res) => {
    const { amount, bank_details, transaction_id, admin_notes } = req.body;
    if (!amount || amount <= 0) return res.status(400).json({ success: false, message: 'Invalid amount' });

    db.query('SELECT COALESCE(SUM(commission_amount),0) as total FROM commissions WHERE status="pending"', (err, result) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        const available = parseFloat(result[0].total);
        if (amount > available) {
            return res.status(400).json({ success: false, message: `Amount exceeds pending commissions ($${available})` });
        }

        db.query(
            'INSERT INTO admin_withdrawals (amount, bank_details, transaction_id, admin_notes, status) VALUES (?, ?, ?, ?, "pending")',
            [amount, bank_details || null, transaction_id || null, admin_notes || null],
            (err, insertResult) => {
                if (err) {
                    console.error('Insert error:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                res.json({ success: true, message: 'Withdrawal request submitted', id: insertResult.insertId });
            }
        );
    });
});

app.put('/api/admin/seller-withdrawals/:id/status', (req, res) => {
    console.log('✅ Seller withdrawal status update hit - ID:', req.params.id);
    const { status, transaction_id, admin_notes } = req.body;
    const id = req.params.id;

    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        // Get withdrawal details from seller_withdrawals
        db.query('SELECT seller_id, amount FROM seller_withdrawals WHERE id = ?', [id], (err, withdrawal) => {
            if (err || withdrawal.length === 0) {
                return db.rollback(() => res.status(500).json({ success: false, error: err ? err.message : 'Withdrawal not found' }));
            }

            const sellerId = withdrawal[0].seller_id;
            const withdrawAmount = parseFloat(withdrawal[0].amount);

            // Update seller withdrawal status
            let updateQuery = 'UPDATE seller_withdrawals SET withdrawal_status = ?';
            const params = [status];
            if (transaction_id) {
                updateQuery += ', transaction_id = ?';
                params.push(transaction_id);
            }
            if (admin_notes) {
                updateQuery += ', admin_notes = ?';
                params.push(admin_notes);
            }
            if (status === 'completed') {
                updateQuery += ', processed_at = NOW()';
            }
            updateQuery += ' WHERE id = ?';
            params.push(id);

            db.query(updateQuery, params, (err) => {
                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                // If completed, mark pending commissions as paid (up to withdrawal amount)
                if (status === 'completed') {
                    db.query(
                        `SELECT id, commission_amount FROM commissions 
                         WHERE store_id = ? AND status = 'pending'
                         ORDER BY created_at ASC`,
                        [sellerId],
                        (err, commissions) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                            let remaining = withdrawAmount;
                            const toUpdate = [];
                            for (const comm of commissions) {
                                const commAmount = parseFloat(comm.commission_amount);
                                if (remaining <= 0) break;
                                if (commAmount <= remaining) {
                                    toUpdate.push(comm.id);
                                    remaining -= commAmount;
                                } else {
                                    break;
                                }
                            }

                            if (toUpdate.length > 0) {
                                const placeholders = toUpdate.map(() => '?').join(',');
                                db.query(
                                    `UPDATE commissions SET status = 'paid', paid_date = NOW() WHERE id IN (${placeholders})`,
                                    toUpdate,
                                    (err) => {
                                        if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                        db.commit(err => {
                                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                            res.json({ success: true, message: 'Seller withdrawal completed, commissions marked paid' });
                                        });
                                    }
                                );
                            } else {
                                db.commit(err => {
                                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                    res.json({ success: true, message: 'Seller withdrawal completed, no pending commissions' });
                                });
                            }
                        }
                    );
                } else {
                    db.commit(err => {
                        if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                        res.json({ success: true, message: 'Seller withdrawal status updated' });
                    });
                }
            });
        });
    });
});

// ============ STATIC FILES ============
// Serve static files from the public directory at root level
app.use(express.static(path.join(__dirname, 'public')));

// Also serve from /king-shopify-platform/public for backward compatibility
app.use('/king-shopify-platform/public', express.static(path.join(__dirname, 'public')));

// Serve admin files
app.use('/admin', express.static(path.join(__dirname, 'public/admin')));

// Serve uploaded files
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));

// Redirect /admin to dashboard
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public/admin/dashboard.html'));
});

// Redirect root to index
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public/index.html'));
});

// ============ MULTER CONFIGURATION FOR FILE UPLOADS ============
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = path.join(__dirname, 'public/uploads/products');
        // Create directory if it doesn't exist
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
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
    limits: { fileSize: 50 * 1024 * 1024 }, // 50MB for videos
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
            cb(null, true);
        } else {
            cb(new Error('Only image and video files are allowed'));
        }
    }
});

// Database connection (callback style – works with all existing routes)
const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'king_shopify_db'
});

db.connect((err) => {
    if (err) {
        console.error('❌ Database connection error:', err);
    } else {
        console.log('✅ Connected to MySQL database');

        // Create shared_wishlists table if it doesn't exist
        const createTableQuery = `
            CREATE TABLE IF NOT EXISTS shared_wishlists (
                id INT AUTO_INCREMENT PRIMARY KEY,
                token VARCHAR(64) NOT NULL UNIQUE,
                user_id INT NULL,
                items JSON NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                expires_at TIMESTAMP DEFAULT (DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 7 DAY))
            )
        `;
        db.query(createTableQuery, (err) => {
            if (err) console.error('Error creating shared_wishlists table:', err);
            else console.log('✅ Shared wishlists table ready');
        });
    }
});
// ============ CUSTOMER LOGIN - FIXED ============
app.post('/api/customers/login', (req, res) => {
    console.log('✅ CUSTOMER LOGIN HIT');
    
    const { email, password } = req.body;
    
    if (!email || !password) {
        return res.status(400).json({ 
            success: false, 
            error: 'Email and password are required' 
        });
    }
    
    db.query(
        'SELECT id, email, password, first_name, last_name, phone FROM customers WHERE email = ?',
        [email],
        (err, results) => {
            if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ 
                    success: false, 
                    error: 'Database error: ' + err.message 
                });
            }
            
            if (!results || results.length === 0) {
                return res.status(401).json({ 
                    success: false, 
                    error: 'Invalid email or password' 
                });
            }
            
            const customer = results[0];
            
            // Check password (supports both plain text and bcrypt)
            const isMatch = password === customer.password || bcrypt.compareSync(password, customer.password);
            
            if (!isMatch) {
                return res.status(401).json({ 
                    success: false, 
                    error: 'Invalid email or password' 
                });
            }
            
            // Generate JWT token
            const token = jwt.sign(
                { 
                    id: customer.id, 
                    email: customer.email, 
                    type: 'customer',
                    name: customer.first_name + ' ' + customer.last_name 
                },
                process.env.JWT_SECRET || 'your-secret-key',
                { expiresIn: '7d' }
            );
            
            // Update last login
            db.query(
                'UPDATE customers SET last_login = NOW() WHERE id = ?',
                [customer.id],
                (updateErr) => {
                    if (updateErr) {
                        console.log('⚠️ Could not update last_login:', updateErr.message);
                    }
                }
            );
            
            res.json({
                success: true,
                message: 'Login successful',
                token: token,
                user: {
                    id: customer.id,
                    email: customer.email,
                    first_name: customer.first_name,
                    last_name: customer.last_name,
                    phone: customer.phone,
                    type: 'customer'
                }
            });
        }
    );
});

// ============ SELLER LOGIN ============
app.post('/api/seller/login', (req, res) => {
    console.log('✅ SELLER LOGIN HIT');
    
    const { email, password } = req.body;
    
    if (!email || !password) {
        return res.status(400).json({ 
            success: false, 
            error: 'Email and password are required' 
        });
    }
    
    db.query(
        'SELECT * FROM stores WHERE store_email = ?',
        [email],
        (err, results) => {
            if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (results.length === 0) {
                return res.status(401).json({ 
                    success: false, 
                    error: 'Invalid email or password' 
                });
            }
            
            const seller = results[0];
            
            // Check password
            const isMatch = seller.password === password || bcrypt.compareSync(password, seller.password);
            
            if (!isMatch) {
                return res.status(401).json({ 
                    success: false, 
                    error: 'Invalid email or password' 
                });
            }
            
            // Generate JWT token
            const token = jwt.sign(
                { id: seller.id, email: seller.store_email, type: 'seller' },
                process.env.JWT_SECRET || 'your-secret-key',
                { expiresIn: '7d' }
            );
            
            res.json({
                success: true,
                message: 'Login successful',
                token: token,
                seller: {
                    id: seller.id,
                    store_name: seller.store_name,
                    store_email: seller.store_email,
                    owner_name: seller.owner_name,
                    store_currency: seller.store_currency,
                    type: 'seller'
                }
            });
        }
    );
});

// ============ SELLER AUTHENTICATION MIDDLEWARE ============
function verifySellerToken(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.status(401).json({ 
            success: false, 
            message: 'No token provided',
            redirect: '/login.html'
        });
    }
    
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        
        // Check if user type is seller
        if (decoded.type !== 'seller') {
            return res.status(403).json({ 
                success: false, 
                message: 'Access denied. Seller only.',
                redirect: '/login.html'
            });
        }
        
        req.user = decoded;
        next();
    } catch (err) {
        return res.status(401).json({ 
            success: false, 
            message: 'Invalid token',
            redirect: '/login.html'
        });
    }
}

// ============ CUSTOMER REGISTRATION ============
app.post('/api/customers/register', (req, res) => {
    console.log('✅ CUSTOMER REGISTRATION HIT');
    
    const { first_name, last_name, email, phone, password } = req.body;
    
    if (!first_name || !last_name || !email || !password) {
        return res.status(400).json({ 
            success: false, 
            error: 'Missing required fields' 
        });
    }
    
    // Check if email exists
    db.query('SELECT id FROM customers WHERE email = ?', [email], (err, results) => {
        if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length > 0) {
            return res.status(400).json({ 
                success: false, 
                error: 'Email already registered' 
            });
        }
        
        // Hash password
        bcrypt.hash(password, 10, (err, hashedPassword) => {
            if (err) {
                console.error('Error hashing password:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            db.query(
                'INSERT INTO customers (store_id, first_name, last_name, email, phone, password) VALUES (1, ?, ?, ?, ?, ?)',
                [first_name, last_name, email, phone || null, hashedPassword],
                (err, result) => {
                    if (err) {
                        console.error('Error registering customer:', err);
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    
                    res.json({
                        success: true,
                        message: 'Registration successful',
                        user: {
                            id: result.insertId,
                            first_name,
                            last_name,
                            email
                        }
                    });
                }
            );
        });
    });
});

// ============ SELLER REGISTRATION ============
app.post('/api/seller/register', (req, res) => {
    console.log('✅ SELLER REGISTRATION HIT');
    
    const { store_name, store_email, owner_name, owner_phone, password, store_description, store_currency } = req.body;
    
    if (!store_name || !store_email || !owner_name || !password) {
        return res.status(400).json({ 
            success: false, 
            error: 'Missing required fields' 
        });
    }
    
    const store_url = store_name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now();
    
    bcrypt.hash(password, 10, (err, hashedPassword) => {
        if (err) {
            console.error('Error hashing password:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        db.query(
            'INSERT INTO stores (store_name, store_email, store_url, owner_name, owner_phone, password, store_description, store_currency) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [store_name, store_email, store_url, owner_name, owner_phone || null, hashedPassword, store_description || null, store_currency || 'USD'],
            (err, result) => {
                if (err) {
                    console.error('Error registering seller:', err);
                    
                    if (err.code === 'ER_DUP_ENTRY') {
                        return res.status(400).json({ 
                            success: false, 
                            error: 'Store email already exists' 
                        });
                    }
                    
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                const storeId = result.insertId;
                
                db.query(
                    'INSERT INTO seller_balances (store_id, total_earnings, available_balance, pending_balance, withdrawn_total) VALUES (?, 0, 0, 0, 0)',
                    [storeId],
                    (balanceErr) => {
                        if (balanceErr) {
                            console.error('Error creating seller balance:', balanceErr);
                        }
                    }
                );
                
                const token = jwt.sign(
                    { id: storeId, email: store_email, type: 'seller' },
                    process.env.JWT_SECRET || 'your-secret-key',
                    { expiresIn: '7d' }
                );
                
                res.json({
                    success: true,
                    message: 'Store registered successfully',
                    token: token,
                    store: {
                        id: storeId,
                        store_name: store_name,
                        store_email: store_email,
                        store_url: store_url,
                        owner_name: owner_name
                    }
                });
            }
        );
    });
});

// ============ TEST ROUTE ============
app.get('/api/test', (req, res) => {
    console.log('✅ TEST ROUTE HIT');
    res.json({ 
        success: true, 
        message: 'Test route is working!',
        timestamp: new Date().toISOString()
    });
});

// ============ SELLER ROUTES ============

// Get seller settings (NO AUTH REQUIRED - returns defaults if not found)
app.get('/api/seller/settings/:storeId', (req, res) => {
    console.log('✅ SELLER SETTINGS GET HIT - Store ID:', req.params.storeId);
    const storeId = req.params.storeId;
    
    db.query(
        'SELECT id, store_name, store_email, owner_phone as store_phone, store_address, store_currency FROM stores WHERE id = ?',
        [storeId],
        (err, results) => {
            if (err) {
                console.error('Database error:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (results.length === 0) {
                // Return default settings instead of error (SILENT FIX)
                return res.json({
                    success: true,
                    settings: {
                        store_name: 'My Store',
                        store_email: 'store@example.com',
                        store_phone: '',
                        store_address: '',
                        store_currency: 'USD'
                    }
                });
            }
            
            const store = results[0];
            
            res.json({
                success: true,
                settings: {
                    store_name: store.store_name || '',
                    store_email: store.store_email || '',
                    store_phone: store.store_phone || '',
                    store_address: store.store_address || '',
                    store_currency: store.store_currency || 'USD'
                }
            });
        }
    );
});

// Save seller settings
app.post('/api/seller/settings/:storeId', (req, res) => {
    console.log('✅ SELLER SETTINGS POST HIT - Store ID:', req.params.storeId);
    const storeId = req.params.storeId;
    const { store_name, store_email, store_phone, store_address, store_currency } = req.body;
    
    db.query(
        'UPDATE stores SET store_name = ?, store_email = ?, owner_phone = ?, store_address = ?, store_currency = ? WHERE id = ?',
        [store_name, store_email, store_phone, store_address, store_currency, storeId],
        (err, result) => {
            if (err) {
                console.error('Error updating stores table:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            console.log(`Settings saved successfully for store ${storeId}`);
            res.json({ 
                success: true, 
                message: 'Settings saved successfully' 
            });
        }
    );
});

// Get seller balance
app.get('/api/seller/balance/:sellerId', (req, res) => {
    console.log('✅ SELLER BALANCE GET HIT - Seller ID:', req.params.sellerId);
    const sellerId = req.params.sellerId;
    
    db.query('SELECT * FROM seller_balances WHERE store_id = ?', [sellerId], (err, results) => {
        if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            db.query(
                'INSERT INTO seller_balances (store_id, total_earnings, available_balance, pending_balance, withdrawn_total) VALUES (?, 0, 0, 0, 0)',
                [sellerId],
                (err) => {
                    if (err) {
                        console.error('Error creating balance:', err);
                        return res.json({
                            success: true,
                            balance: {
                                total_earnings: 0,
                                available_balance: 0,
                                pending_balance: 0,
                                withdrawn_total: 0
                            }
                        });
                    }
                    
                    res.json({
                        success: true,
                        balance: {
                            total_earnings: 0,
                            available_balance: 0,
                            pending_balance: 0,
                            withdrawn_total: 0
                        }
                    });
                }
            );
        } else {
            res.json({
                success: true,
                balance: results[0]
            });
        }
    });
});

// Get seller products
app.get('/api/seller/products/:storeId', (req, res) => {
    console.log('✅ SELLER PRODUCTS GET HIT - Store ID:', req.params.storeId);
    const storeId = req.params.storeId;
    
    db.query(
        'SELECT * FROM products WHERE store_id = ? ORDER BY created_at DESC',
        [storeId],
        (err, results) => {
            if (err) {
                console.error('Error fetching products:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                products: results || [] 
            });
        }
    );
});

// Delete product
app.delete('/api/seller/product/:productId', (req, res) => {
    console.log('✅ SELLER PRODUCT DELETE HIT - Product ID:', req.params.productId);
    const productId = req.params.productId;
    
    db.query('DELETE FROM products WHERE id = ?', [productId], (err, result) => {
        if (err) {
            console.error('Error deleting product:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            message: 'Product deleted successfully' 
        });
    });
});

// Update product
app.put('/api/seller/product/:productId', (req, res) => {
    console.log('✅ SELLER PRODUCT UPDATE HIT - Product ID:', req.params.productId);
    const productId = req.params.productId;
    
    // Extract all fields including coupon & shipping
    const { 
    name, price, stock, description, video_url,
    allow_coupon, coupon_type, coupon_value,
    shipping_standard, shipping_express, shipping_overnight, shipping_currency,
    tax_rate   // <-- add this
} = req.body;

    // Build the UPDATE query with all 12 columns
    const query = `
    UPDATE products SET 
        name = ?, price = ?, stock = ?, description = ?, video_url = ?,
        allow_coupon = ?, coupon_type = ?, coupon_value = ?,
        shipping_standard = ?, shipping_express = ?, shipping_overnight = ?, shipping_currency = ?,
        tax_rate = ?
    WHERE id = ?
`;
const values = [
    name, price, stock, description, video_url || null,
    allow_coupon !== undefined ? allow_coupon : 0,
    coupon_type || null,
    coupon_value ? parseFloat(coupon_value) : null,
    shipping_standard ? parseFloat(shipping_standard) : null,
    shipping_express ? parseFloat(shipping_express) : null,
    shipping_overnight ? parseFloat(shipping_overnight) : null,
    shipping_currency || null,
    tax_rate ? parseFloat(tax_rate) : 0,   // <-- new
    productId
];

    db.query(query, values, (err, result) => {
        if (err) {
            console.error('Error updating product:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Product updated successfully' });
    });
});

// Add new product with image upload (includes coupon & shipping)
const cpUpload = upload.fields([
    { name: 'images', maxCount: 10 },
    { name: 'video_file', maxCount: 1 }
]);

app.post('/api/seller/product', upload.fields([
    { name: 'images', maxCount: 10 },
    { name: 'video_file', maxCount: 1 }
]), (req, res) => {
    console.log('✅ SELLER PRODUCT ADD HIT');

    if (!req.body) {
        return res.status(400).json({ success: false, error: 'No form data received' });
    }

    const store_id = req.body.store_id;
    const name = req.body.name;
    const price = req.body.price;
    const stock = req.body.stock;
    const description = req.body.description || '';
    const category_id = req.body.category_id;
    const video_url = req.body.video_url || null;
    let tax_rate = 0;
    if (req.body.tax_rate && req.body.tax_rate !== '') {
        tax_rate = parseFloat(req.body.tax_rate);
        if (isNaN(tax_rate)) tax_rate = 0;
    }

    // Coupon & shipping fields
    const allow_coupon = req.body.allow_coupon ? 1 : 0;
    const coupon_type = req.body.coupon_type || null;
    let coupon_value = null;
    if (req.body.coupon_value && req.body.coupon_value !== '') {
        coupon_value = parseFloat(req.body.coupon_value);
        if (isNaN(coupon_value)) coupon_value = null;
    }
    let shipping_standard = null;
    if (req.body.shipping_standard && req.body.shipping_standard !== '') {
        shipping_standard = parseFloat(req.body.shipping_standard);
        if (isNaN(shipping_standard)) shipping_standard = null;
    }
    let shipping_express = null;
    if (req.body.shipping_express && req.body.shipping_express !== '') {
        shipping_express = parseFloat(req.body.shipping_express);
        if (isNaN(shipping_express)) shipping_express = null;
    }
    let shipping_overnight = null;
    if (req.body.shipping_overnight && req.body.shipping_overnight !== '') {
        shipping_overnight = parseFloat(req.body.shipping_overnight);
        if (isNaN(shipping_overnight)) shipping_overnight = null;
    }
    let shipping_currency = null;
    if (req.body.shipping_currency && req.body.shipping_currency !== '' && req.body.shipping_currency !== 'null') {
        shipping_currency = req.body.shipping_currency;
    }

    if (!store_id || !name || !price || !category_id) {
        console.error('Missing required fields:', { store_id, name, price, category_id });
        return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now();

    // Handle uploaded images (now inside req.files object)
    let mainImage = 'default-product.jpg';
    let additionalImages = [];
    
    if (req.files && req.files['images'] && req.files['images'].length > 0) {
        const imageFiles = req.files['images'];
        mainImage = imageFiles[0].filename;
        for (let i = 1; i < imageFiles.length; i++) {
            additionalImages.push(imageFiles[i].filename);
        }
    }

    // Handle uploaded video
    let videoFileName = null;
    if (req.files && req.files['video_file'] && req.files['video_file'].length > 0) {
        videoFileName = req.files['video_file'][0].filename;
    }

    // Get main image description from form
    const mainImageDesc = req.body.main_image_description || null;

    // Insert product (including video_file)
    db.query(
        `INSERT INTO products 
        (store_id, name, slug, price, stock, description, category_id, image, video_url, video_file,
         allow_coupon, coupon_type, coupon_value,
         shipping_standard, shipping_express, shipping_overnight, shipping_currency,
         tax_rate, main_image_description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            store_id, name, slug, price, stock || 0, description, category_id || null,
            mainImage, video_url, videoFileName,
            allow_coupon, coupon_type, coupon_value,
            shipping_standard, shipping_express, shipping_overnight, shipping_currency,
            tax_rate, mainImageDesc
        ],
        (err, result) => {
            if (err) {
                console.error('Error adding product:', err);
                return res.status(500).json({ success: false, error: err.message });
            }

            const productId = result.insertId;

            // Insert additional images with their descriptions
            if (additionalImages.length > 0) {
                let inserted = 0;
                additionalImages.forEach((img, idx) => {
                    const descKey = `image_description_${idx + 1}`;
                    const imgDesc = req.body[descKey] || null;
                    db.query(
                        `INSERT INTO product_images (product_id, image_url, sort_order, image_description) VALUES (?, ?, ?, ?)`,
                        [productId, img, idx + 1, imgDesc],
                        (imgErr) => {
                            if (imgErr) console.error('Error inserting additional image:', imgErr);
                            inserted++;
                            if (inserted === additionalImages.length) {
                                res.json({
                                    success: true,
                                    message: 'Product added successfully',
                                    productId: productId,
                                    images: [mainImage, ...additionalImages],
                                    video: videoFileName
                                });
                            }
                        }
                    );
                });
            } else {
                res.json({
                    success: true,
                    message: 'Product added successfully',
                    productId: productId,
                    image: mainImage,
                    video: videoFileName
                });
            }
        }
    );
});

// Get seller orders
app.get('/api/seller/orders/:sellerId', (req, res) => {
    console.log('✅ SELLER ORDERS GET HIT - Seller ID:', req.params.sellerId);
    const sellerId = req.params.sellerId;
    
    db.query(
        `SELECT DISTINCT o.* FROM orders o
         JOIN order_items oi ON o.id = oi.order_id
         JOIN products p ON oi.product_id = p.id
         WHERE p.store_id = ?
         ORDER BY o.created_at DESC`,
        [sellerId],
        (err, results) => {
            if (err) {
                console.error('Error fetching orders:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                orders: results || [] 
            });
        }
    );
});

// Get seller payment accounts
app.get('/api/seller/payment-accounts/:sellerId', (req, res) => {
    console.log('✅ SELLER PAYMENT ACCOUNTS GET HIT - Seller ID:', req.params.sellerId);
    const sellerId = req.params.sellerId;
    
    db.query(
        'SELECT * FROM seller_payment_accounts WHERE seller_id = ?',
        [sellerId],
        (err, results) => {
            if (err) {
                console.error('Error fetching payment accounts:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                accounts: results || [] 
            });
        }
    );
});

// Add seller payment account
app.post('/api/seller/payment-accounts', (req, res) => {
    console.log('✅ SELLER PAYMENT ACCOUNT ADD HIT');
    const { seller_id, account_type, account_details, is_default } = req.body;
    
    if (!seller_id || !account_type || !account_details) {
        return res.status(400).json({ 
            success: false, 
            error: 'Missing required fields' 
        });
    }
    
    if (is_default) {
        db.query(
            'UPDATE seller_payment_accounts SET is_default = 0 WHERE seller_id = ?',
            [seller_id],
            (err) => {
                if (err) console.error('Error updating default status:', err);
            }
        );
    }
    
    db.query(
        'INSERT INTO seller_payment_accounts (seller_id, account_type, account_details, is_default) VALUES (?, ?, ?, ?)',
        [seller_id, account_type, JSON.stringify(account_details), is_default ? 1 : 0],
        (err, result) => {
            if (err) {
                console.error('Error adding payment account:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                message: 'Payment account added successfully',
                accountId: result.insertId
            });
        }
    );
});

// ============ GET WITHDRAWALS (FIXED - SILENT ERROR HANDLING) ============
app.get('/api/seller/withdrawals/:sellerId', (req, res) => {
    console.log('✅ SELLER WITHDRAWALS GET HIT - Seller ID:', req.params.sellerId);
    const sellerId = req.params.sellerId;
    
    db.query(
        `SELECT w.*, pa.account_type, pa.account_details 
         FROM seller_withdrawals w
         LEFT JOIN seller_payment_accounts pa ON w.payment_account_id = pa.id
         WHERE w.seller_id = ? 
         ORDER BY w.created_at DESC`,
        [sellerId],
        (err, results) => {
            if (err) {
                console.error('Error fetching withdrawals:', err);
                // Return empty array instead of error (SILENT FIX)
                return res.json({ 
                    success: true, 
                    withdrawals: [] 
                });
            }
            
            res.json({ 
                success: true, 
                withdrawals: results || [] 
            });
        }
    );
});

// ============ CREATE WITHDRAWAL ============
app.post('/api/seller/withdrawals', (req, res) => {
    console.log('✅ SELLER WITHDRAWAL POST HIT');
    const { seller_id, amount, payment_account_id, account_type, account_details } = req.body;
    
    if (!seller_id || !amount) {
        return res.status(400).json({ 
            success: false, 
            error: 'Missing required fields' 
        });
    }
    
    // Check balance
    db.query(
        'SELECT available_balance FROM seller_balances WHERE store_id = ?',
        [seller_id],
        (err, balanceResults) => {
            if (err) {
                console.error('Error checking balance:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            const availableBalance = balanceResults.length > 0 ? balanceResults[0].available_balance : 0;
            
            if (availableBalance < amount) {
                return res.status(400).json({ 
                    success: false, 
                    error: 'Insufficient balance' 
                });
            }
            
            db.beginTransaction(err => {
                if (err) {
                    console.error('Transaction error:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }
                
                // Create withdrawal
                db.query(
                    'INSERT INTO seller_withdrawals (seller_id, amount, payment_account_id, withdrawal_status, account_type, account_details) VALUES (?, ?, ?, ?, ?, ?)',
                    [seller_id, amount, payment_account_id || null, 'pending', account_type || 'bank', JSON.stringify(account_details || {})],
                    (err, result) => {
                        if (err) {
                            console.error('Error creating withdrawal:', err);
                            return db.rollback(() => {
                                res.status(500).json({ success: false, error: err.message });
                            });
                        }
                        
                        // Update balance
                        db.query(
                            'UPDATE seller_balances SET available_balance = available_balance - ?, withdrawn_total = withdrawn_total + ? WHERE store_id = ?',
                            [amount, amount, seller_id],
                            (err) => {
                                if (err) {
                                    console.error('Error updating balance:', err);
                                    return db.rollback(() => {
                                        res.status(500).json({ success: false, error: err.message });
                                    });
                                }
                                
                                db.commit(err => {
                                    if (err) {
                                        console.error('Commit error:', err);
                                        return db.rollback(() => {
                                            res.status(500).json({ success: false, error: err.message });
                                        });
                                    }
                                    
                                    res.json({ 
                                        success: true, 
                                        message: 'Withdrawal request submitted successfully',
                                        withdrawalId: result.insertId
                                    });
                                });
                            }
                        );
                    }
                );
            });
        }
    );
});

// Get seller analytics
app.get('/api/seller/analytics/:storeId', (req, res) => {
    console.log('✅ SELLER ANALYTICS GET HIT - Store ID:', req.params.storeId);
    const storeId = req.params.storeId;
    
    const query = `
        SELECT 
            (SELECT COUNT(*) FROM products WHERE store_id = ?) as total_products,
            (SELECT COUNT(DISTINCT o.id) FROM orders o
             JOIN order_items oi ON o.id = oi.order_id
             JOIN products p ON oi.product_id = p.id
             WHERE p.store_id = ?) as total_orders,
            (SELECT COALESCE(SUM(o.total_amount), 0) FROM orders o
             JOIN order_items oi ON o.id = oi.order_id
             JOIN products p ON oi.product_id = p.id
             WHERE p.store_id = ?) as total_revenue,
            (SELECT available_balance FROM seller_balances WHERE store_id = ?) as available_balance,
            (SELECT AVG(rating) FROM product_reviews pr 
             JOIN products p ON pr.product_id = p.id 
             WHERE p.store_id = ?) as avg_rating
    `;
    
    db.query(query, [storeId, storeId, storeId, storeId, storeId], (err, results) => {
        if (err) {
            console.error('Analytics error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            analytics: results[0] || {
                total_products: 0,
                total_orders: 0,
                total_revenue: 0,
                available_balance: 0,
                avg_rating: 0
            }
        });
    });
});

// Get sales chart data
app.get('/api/seller/sales-chart/:storeId', (req, res) => {
    console.log('✅ SELLER SALES CHART GET HIT - Store ID:', req.params.storeId);
    const storeId = req.params.storeId;
    const days = parseInt(req.query.days) || 7;
    
    const query = `
        SELECT 
            DATE(o.created_at) as date,
            COUNT(DISTINCT o.id) as orders,
            COALESCE(SUM(oi.total), 0) as revenue
        FROM orders o
        JOIN order_items oi ON o.id = oi.order_id
        JOIN products p ON oi.product_id = p.id
        WHERE p.store_id = ? 
        AND o.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
        GROUP BY DATE(o.created_at)
        ORDER BY date ASC
    `;
    
    db.query(query, [storeId, days], (err, results) => {
        if (err) {
            console.error('Sales chart error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            chartData: results || [] 
        });
    });
});

// ============ PUBLIC PRODUCTS API ============

// Get all products (public)
app.get('/api/products', (req, res) => {
    console.log('✅ PUBLIC PRODUCTS GET HIT');
    
    const query = `
        SELECT p.*, s.store_name 
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        WHERE p.is_published = 1
        ORDER BY p.created_at DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching products:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            products: results || [] 
        });
    });
});

// Get single product by ID
app.get('/api/products/:id', (req, res) => {
    console.log('✅ PUBLIC PRODUCT GET HIT - ID:', req.params.id);
    const productId = req.params.id;
    
    const query = `
        SELECT p.*, s.store_name, s.store_email, s.owner_name
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        WHERE p.id = ?
    `;
    
    db.query(query, [productId], (err, results) => {
        if (err) {
            console.error('Error fetching product:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }
        
        res.json({ 
            success: true, 
            product: results[0] 
        });
    });
});

// Get products by category
app.get('/api/products/category/:categoryId', (req, res) => {
    console.log('✅ PRODUCTS BY CATEGORY GET HIT - Category ID:', req.params.categoryId);
    const categoryId = req.params.categoryId;
    
    const query = `
        SELECT p.*, s.store_name 
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        WHERE p.category_id = ? AND p.is_published = 1
        ORDER BY p.created_at DESC
    `;
    
    db.query(query, [categoryId], (err, results) => {
        if (err) {
            console.error('Error fetching products by category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            products: results || [] 
        });
    });
});

// Get featured products
app.get('/api/products/featured', (req, res) => {
    console.log('✅ FEATURED PRODUCTS GET HIT');
    
    const query = `
        SELECT p.*, s.store_name 
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        WHERE p.is_featured = 1 AND p.is_published = 1
        ORDER BY p.created_at DESC
        LIMIT 8
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching featured products:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            products: results || [] 
        });
    });
});

// Search products
app.get('/api/products/search', (req, res) => {
    console.log('✅ PRODUCT SEARCH HIT - Query:', req.query.q);
    const searchTerm = req.query.q || '';
    
    const query = `
        SELECT p.*, s.store_name 
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        WHERE p.is_published = 1 
        AND (p.name LIKE ? OR p.description LIKE ? OR p.brand LIKE ?)
        ORDER BY 
            CASE 
                WHEN p.name LIKE ? THEN 1
                WHEN p.description LIKE ? THEN 2
                ELSE 3
            END,
            p.created_at DESC
    `;
    
    const searchPattern = `%${searchTerm}%`;
    db.query(query, [searchPattern, searchPattern, searchPattern, searchPattern, searchPattern], (err, results) => {
        if (err) {
            console.error('Error searching products:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            products: results || [],
            search_term: searchTerm,
            count: results.length
        });
    });
});

// ============ UPDATE ORDER STATUS (DO NOT AUTO-RELEASE FUNDS) ============
app.put('/api/orders/:orderNumber/status', (req, res) => {
    const { order_status, payment_status } = req.body;
    const orderNumber = req.params.orderNumber;
    
    // Fetch order details first
    db.query('SELECT * FROM orders WHERE order_number = ?', [orderNumber], (err, orders) => {
        if (err || orders.length === 0) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        const order = orders[0];

        // Determine final statuses
        let finalOrderStatus = order_status;
        let finalPaymentStatus = payment_status;

        // If order is delivered, automatically set payment to paid (if not already)
        if (finalOrderStatus === 'delivered' && finalPaymentStatus !== 'paid') {
            finalPaymentStatus = 'paid';
        }

        // Build update query
        let updates = [];
        let params = [];
        if (finalOrderStatus) {
            updates.push('order_status = ?');
            params.push(finalOrderStatus);
        }
        if (finalPaymentStatus) {
            updates.push('payment_status = ?');
            params.push(finalPaymentStatus);
        }

        if (updates.length === 0) {
            return res.status(400).json({ success: false, message: 'No status to update' });
        }

        // If order is being marked as delivered, also set delivered_at timestamp (use updated_at)
        if (finalOrderStatus === 'delivered') {
            updates.push('updated_at = NOW()');
        }

        const sql = `UPDATE orders SET ${updates.join(', ')} WHERE order_number = ?`;
        params.push(orderNumber);

        db.query(sql, params, (err) => {
            if (err) {
                console.error('Error updating order:', err);
                return res.status(500).json({ success: false, error: err.message });
            }

            // 🚫 IMPORTANT: Commission and seller balance update are REMOVED from this step.
            // Funds will be released later when customer confirms receipt (Step 3).

            res.json({ success: true, message: 'Order status updated. Funds will be released after customer confirmation.' });
        });
    });
});
// ============ REVIEWS API ============
app.get('/api/reviews/product/:productId', (req, res) => {
    console.log('✅ REVIEWS GET HIT - Product ID:', req.params.productId);
    const productId = req.params.productId;
    
    const query = `
        SELECT * FROM product_reviews 
        WHERE product_id = ? AND is_approved = 1
        ORDER BY created_at DESC
    `;
    
    db.query(query, [productId], (err, results) => {
        if (err) {
            console.error('Error fetching reviews:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            reviews: results || [] 
        });
    });
});

app.post('/api/reviews', (req, res) => {
    console.log('✅ REVIEW ADD HIT');
    const { product_id, customer_id, customer_name, customer_email, rating, title, review } = req.body;
    
    if (!product_id || !rating || !review) {
        return res.status(400).json({ 
            success: false, 
            error: 'Missing required fields' 
        });
    }
    
    db.query(
        `INSERT INTO product_reviews 
        (product_id, customer_id, customer_name, customer_email, rating, title, review, is_approved) 
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
        [product_id, customer_id || null, customer_name || 'Guest', customer_email || '', rating, title || '', review],
        (err, result) => {
            if (err) {
                console.error('Error adding review:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                message: 'Review submitted successfully',
                reviewId: result.insertId
            });
        }
    );
});

// ============ COUNTRIES API ============
app.get('/api/countries', (req, res) => {
    console.log('✅ COUNTRIES GET HIT');
    
    db.query('SELECT id, country_code, country_name, currency_code, currency_symbol, tax_rate, is_active FROM countries WHERE is_active = 1 ORDER BY country_name', (err, results) => {
        if (err) {
            console.error('Error fetching countries:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (!results || results.length === 0) {
            // Return fallback countries if none in database
            const fallbackCountries = [
                { id: 1, country_code: 'us', country_name: 'United States', currency_code: 'USD', currency_symbol: '$', tax_rate: 0.00, is_active: 1 },
                { id: 2, country_code: 'gb', country_name: 'United Kingdom', currency_code: 'GBP', currency_symbol: '£', tax_rate: 20.00, is_active: 1 },
                { id: 3, country_code: 'ca', country_name: 'Canada', currency_code: 'CAD', currency_symbol: 'C$', tax_rate: 13.00, is_active: 1 },
                { id: 4, country_code: 'au', country_name: 'Australia', currency_code: 'AUD', currency_symbol: 'A$', tax_rate: 10.00, is_active: 1 },
                { id: 5, country_code: 'pk', country_name: 'Pakistan', currency_code: 'PKR', currency_symbol: '₨', tax_rate: 17.00, is_active: 1 },
                { id: 6, country_code: 'in', country_name: 'India', currency_code: 'INR', currency_symbol: '₹', tax_rate: 18.00, is_active: 1 },
                { id: 7, country_code: 'de', country_name: 'Germany', currency_code: 'EUR', currency_symbol: '€', tax_rate: 19.00, is_active: 1 },
                { id: 8, country_code: 'fr', country_name: 'France', currency_code: 'EUR', currency_symbol: '€', tax_rate: 20.00, is_active: 1 },
                { id: 9, country_code: 'jp', country_name: 'Japan', currency_code: 'JPY', currency_symbol: '¥', tax_rate: 10.00, is_active: 1 },
                { id: 10, country_code: 'cn', country_name: 'China', currency_code: 'CNY', currency_symbol: '¥', tax_rate: 13.00, is_active: 1 }
            ];
            return res.json({ success: true, countries: fallbackCountries });
        }
        
        res.json({ 
            success: true, 
            countries: results 
        });
    });
});

// Get single country by ID
app.get('/api/countries/:id', (req, res) => {
    console.log('✅ COUNTRY GET HIT - ID:', req.params.id);
    const countryId = req.params.id;
    
    db.query('SELECT * FROM countries WHERE id = ? AND is_active = 1', [countryId], (err, results) => {
        if (err) {
            console.error('Error fetching country:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Country not found' });
        }
        
        res.json({ 
            success: true, 
            country: results[0] 
        });
    });
});

// ============ CUSTOMER API ============
app.get('/api/customers/:id', (req, res) => {
    console.log('✅ CUSTOMER GET HIT - ID:', req.params.id);
    const customerId = req.params.id;
    
    const customerQuery = `
        SELECT id, email, first_name, last_name, phone, 
               total_orders, total_spent, last_order_date, created_at
        FROM customers 
        WHERE id = ?
    `;
    
    db.query(customerQuery, [customerId], (err, customerResults) => {
        if (err) {
            console.error('Error fetching customer:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (customerResults.length === 0) {
            return res.status(404).json({ success: false, message: 'Customer not found' });
        }
        
        const customer = customerResults[0];
        
        // Get customer addresses
        const addressesQuery = `
            SELECT ca.*, c.country_name 
            FROM customer_addresses ca
            LEFT JOIN countries c ON ca.country_id = c.id
            WHERE ca.customer_id = ?
            ORDER BY ca.is_default DESC
        `;
        
        db.query(addressesQuery, [customerId], (err, addressResults) => {
            if (err) {
                console.error('Error fetching addresses:', err);
                // Still return customer data even if addresses fail
                return res.json({ 
                    success: true, 
                    customer: customer,
                    addresses: []
                });
            }
            
            res.json({ 
                success: true, 
                customer: {
                    ...customer,
                    addresses: addressResults || []
                }
            });
        });
    });
});



// Get customer addresses
app.get('/api/customers/:customerId/addresses', (req, res) => {
    console.log('✅ CUSTOMER ADDRESSES GET HIT - Customer ID:', req.params.customerId);
    const customerId = req.params.customerId;
    
    const query = `
        SELECT ca.*, c.country_name 
        FROM customer_addresses ca
        LEFT JOIN countries c ON ca.country_id = c.id
        WHERE ca.customer_id = ?
        ORDER BY ca.is_default DESC, ca.id ASC
    `;
    
    db.query(query, [customerId], (err, results) => {
        if (err) {
            console.error('Error fetching addresses:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            addresses: results || [] 
        });
    });
});

// Add customer address
app.post('/api/customers/addresses', (req, res) => {
    console.log('✅ CUSTOMER ADDRESS ADD HIT');
    const { 
        customer_id, address_type, first_name, last_name, company,
        address_line1, address_line2, city, state, postal_code, 
        country_id, phone, is_default 
    } = req.body;
    
    if (!customer_id || !first_name || !last_name || !address_line1 || !city || !state || !postal_code || !country_id || !phone) {
        return res.status(400).json({ 
            success: false, 
            error: 'Missing required fields' 
        });
    }
    
    db.beginTransaction(err => {
        if (err) {
            console.error('Transaction error:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (is_default) {
            db.query(
                'UPDATE customer_addresses SET is_default = 0 WHERE customer_id = ?',
                [customer_id],
                (err) => {
                    if (err) {
                        return db.rollback(() => {
                            res.status(500).json({ success: false, error: err.message });
                        });
                    }
                    insertAddress();
                }
            );
        } else {
            insertAddress();
        }
        
        function insertAddress() {
            db.query(
                `INSERT INTO customer_addresses 
                (customer_id, address_type, first_name, last_name, company, 
                 address_line1, address_line2, city, state, postal_code, 
                 country_id, phone, is_default) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [customer_id, address_type, first_name, last_name, company || null,
                 address_line1, address_line2 || null, city, state, postal_code,
                 country_id, phone, is_default ? 1 : 0],
                (err, result) => {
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
                            message: 'Address added successfully',
                            addressId: result.insertId
                        });
                    });
                }
            );
        }
    });
});

// Get customer orders
app.get('/api/customers/:id/orders', (req, res) => {
    console.log('✅ CUSTOMER ORDERS GET HIT - Customer ID:', req.params.id);
    const customerId = req.params.id;
    
    db.query(
        'SELECT * FROM orders WHERE customer_id = ? ORDER BY created_at DESC',
        [customerId],
        (err, results) => {
            if (err) {
                console.error('Error fetching customer orders:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            res.json({ 
                success: true, 
                orders: results || [] 
            });
        }
    );
});


// Get order by number with items
app.get('/api/orders/:orderNumber', (req, res) => {
    console.log('✅ ORDER GET HIT - Order Number:', req.params.orderNumber);
    const orderNumber = req.params.orderNumber;
    
    db.query(
        'SELECT * FROM orders WHERE order_number = ?',
        [orderNumber],
        (err, orderResults) => {
            if (err) {
                console.error('Error fetching order:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            if (orderResults.length === 0) {
                return res.status(404).json({ success: false, message: 'Order not found' });
            }
            const order = orderResults[0];
            
            db.query(
                'SELECT * FROM order_items WHERE order_id = ?',
                [order.id],
                (err, itemResults) => {
                    if (err) {
                        console.error('Error fetching order items:', err);
                        return res.json({ success: true, order: { ...order, items: [] } });
                    }
                    order.items = itemResults || [];
                    res.json({ success: true, order });
                }
            );
        }
    );
});

// ============ CREATE ORDER (MULTI-SELLER SUPPORT WITH FULL TOTALS) ============
app.post('/api/create-order', (req, res) => {
    console.log('✅ CREATE ORDER HIT');
    console.log('Request body:', req.body);

    const {
        customer_id, customer_name, customer_email, customer_phone,
        shipping_address, items, payment_method,
        subtotal, discount, shipping_total, tax_total, total_amount,
        shipping_method
    } = req.body;

    if (!items || items.length === 0) {
        return res.status(400).json({ success: false, error: 'Cart is empty' });
    }

    // Group items by store_id – fetch store_id for each product
    let itemsByStore = {};
    let missingProducts = [];
    let pending = items.length;
    let hasError = false;

    for (const item of items) {
        db.query('SELECT store_id FROM products WHERE id = ?', [item.product_id], (err, rows) => {
            if (err || rows.length === 0) {
                console.error(`Product ID ${item.product_id} not found:`, err);
                missingProducts.push({ product_id: item.product_id, name: item.name });
                hasError = true;
                pending--;
                if (pending === 0) finish();
                return;
            }
            const storeId = rows[0].store_id;
            if (!itemsByStore[storeId]) itemsByStore[storeId] = [];
            itemsByStore[storeId].push(item);
            pending--;
            if (pending === 0) finish();
        });
    }

    function finish() {
        if (Object.keys(itemsByStore).length === 0) {
            return res.status(400).json({
                success: false,
                error: 'None of the products in your cart exist anymore. Please refresh your cart.',
                missing: missingProducts
            });
        }

        const orders = [];
        let completed = 0;
        const storeIds = Object.keys(itemsByStore);

        for (const storeId of storeIds) {
            const storeItems = itemsByStore[storeId];
            // Calculate store subtotal from items (used for consistency)
            let storeSubtotal = 0;
            for (const item of storeItems) {
                storeSubtotal += parseFloat(item.price) * parseInt(item.quantity);
            }

            // Split the global totals proportionally by subtotal
            let storeDiscount = 0;
            let storeShipping = 0;
            let storeTax = 0;
            if (subtotal && subtotal > 0) {
                const ratio = storeSubtotal / subtotal;
                storeDiscount = (discount || 0) * ratio;
                storeShipping = (shipping_total || 0) * ratio;
                storeTax = (tax_total || 0) * ratio;
            }
            const storeTotal = storeSubtotal - storeDiscount + storeShipping + storeTax;

            const orderNumber = `ORD-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
            const billing_address = shipping_address;

            db.query(
                `INSERT INTO orders 
                (store_id, customer_id, order_number, customer_name, customer_email, customer_phone,
                 shipping_address, billing_address, subtotal, discount, shipping_cost, tax, total_amount,
                 payment_method, shipping_method, payment_status, order_status, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', NOW())`,
                [
                    storeId, customer_id, orderNumber, customer_name, customer_email, customer_phone,
                    shipping_address, billing_address, storeSubtotal, storeDiscount, storeShipping, storeTax, storeTotal,
                    payment_method, shipping_method || 'standard'
                ],
                (err, result) => {
                    if (err) {
                        console.error('Error inserting order:', err);
                        hasError = true;
                        completed++;
                        if (completed === storeIds.length) finalResponse();
                        return;
                    }
                    const orderId = result.insertId;

                    // Insert order items (no changes needed – keep original)
                    let itemPending = storeItems.length;
                    let itemError = false;
                    for (const item of storeItems) {
                        db.query(
                            `INSERT INTO order_items (order_id, product_id, product_name, quantity, price, total)
                             VALUES (?, ?, ?, ?, ?, ?)`,
                            [orderId, item.product_id, item.name, item.quantity, item.price, item.price * item.quantity],
                            (err2) => {
                                if (err2) {
                                    console.error('Error inserting order item:', err2);
                                    itemError = true;
                                }
                                itemPending--;
                                if (itemPending === 0) {
                                    if (!itemError) {
                                        orders.push({ orderId, orderNumber, storeId, total: storeTotal });
                                    } else {
                                        hasError = true;
                                    }
                                    completed++;
                                    if (completed === storeIds.length) finalResponse();
                                }
                            }
                        );
                    }
                }
            );
        }

        function finalResponse() {
            if (hasError) {
                res.status(500).json({
                    success: false,
                    error: 'Failed to create one or more orders. Some products may be invalid.',
                    missing_products: missingProducts
                });
            } else {
                res.json({
                    success: true,
                    message: `${orders.length} order(s) created successfully`,
                    orders,
                    missing_products: missingProducts.length ? missingProducts : null
                });
            }
        }
    }
});

// ============ WISHLIST API (ALREADY CORRECT - NO CHANGES NEEDED) ============
app.get('/api/wishlist/:customerId', (req, res) => {
    // Ignore the passed customerId – use shared customer_id = 1
    const sharedCustomerId = 1;
    db.query('SELECT * FROM wishlist WHERE customer_id = ?', [sharedCustomerId], (err, results) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        res.json({ success: true, wishlist: results || [] });
    });
});

app.post('/api/wishlist', (req, res) => {
    const { product_id, store_id } = req.body;
    const sharedCustomerId = 1; // All items go to shared customer

    if (!product_id || !store_id) {
        return res.status(400).json({ success: false, message: 'Missing product_id or store_id' });
    }

    db.query(
        'SELECT id FROM wishlist WHERE customer_id = ? AND product_id = ? AND store_id = ?',
        [sharedCustomerId, product_id, store_id],
        (err, rows) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            if (rows.length > 0) {
                return res.status(400).json({ success: false, message: 'Item already in wishlist' });
            }
            db.query(
                'INSERT INTO wishlist (customer_id, product_id, store_id) VALUES (?, ?, ?)',
                [sharedCustomerId, product_id, store_id],
                (err, result) => {
                    if (err) return res.status(500).json({ success: false, error: err.message });
                    res.json({ success: true, message: 'Added to wishlist', id: result.insertId });
                }
            );
        }
    );
});

app.delete('/api/wishlist/:id', (req, res) => {
    const wishlistId = req.params.id;
    db.query('DELETE FROM wishlist WHERE id = ?', [wishlistId], (err, result) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        res.json({ success: true, message: 'Removed from wishlist' });
    });
});

// ============ CATEGORIES ROUTES ============
app.get('/api/categories', (req, res) => {
    console.log('✅ CATEGORIES GET HIT');
    
    const query = `
        SELECT c1.* 
        FROM categories c1
        INNER JOIN (
            SELECT MIN(id) as id
            FROM categories
            WHERE is_active = 1
            GROUP BY name
        ) c2 ON c1.id = c2.id
        ORDER BY 
            CASE 
                WHEN name IN ('Electronics', 'Online Courses', 'Real Estate', 'Fashion', 'Home & Garden', 'Sports', 'Books', 'Beauty', 'Automotive') THEN 1
                ELSE 2
            END,
            name
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching categories:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            categories: results || [] 
        });
    });
});

// Get single category by ID
app.get('/api/categories/:id', (req, res) => {
    console.log('✅ CATEGORY GET HIT - ID:', req.params.id);
    const categoryId = req.params.id;
    
    const query = 'SELECT * FROM categories WHERE id = ? AND is_active = 1';
    
    db.query(query, [categoryId], (err, results) => {
        if (err) {
            console.error('Error fetching category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Category not found' });
        }
        
        res.json({ 
            success: true, 
            category: results[0] 
        });
    });
});

// ============ ADMIN LOGIN API ============
app.post('/api/admin/login', (req, res) => {
    console.log('✅ ADMIN LOGIN HIT');
    
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.status(400).json({ 
            success: false, 
            message: 'Username and password are required' 
        });
    }
    
    const createTableQuery = `
        CREATE TABLE IF NOT EXISTS admins (
            id INT PRIMARY KEY AUTO_INCREMENT,
            username VARCHAR(100) UNIQUE NOT NULL,
            email VARCHAR(255) UNIQUE NOT NULL,
            password VARCHAR(255) NOT NULL,
            full_name VARCHAR(255),
            role VARCHAR(50) DEFAULT 'admin',
            last_login DATETIME,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    `;
    
    db.query(createTableQuery, (tableErr) => {
        if (tableErr) {
            console.error('Error creating admins table:', tableErr);
        }
        
        db.query(
            'SELECT * FROM admins WHERE username = ? OR email = ?',
            [username, username],
            (err, results) => {
                if (err) {
                    console.error('Database error:', err);
                    return res.status(500).json({ 
                        success: false, 
                        message: 'Database error' 
                    });
                }
                
                if (results.length === 0) {
                    console.log('No admin found, creating default admin...');
                    
                    const defaultHash = '$2b$10$NzeytJiU0ZWPk0pGKuUmpuwGkFqqAzS0R/6kddFz0xlnaU.cKFPnO';
                    
                    db.query(
                        'INSERT INTO admins (username, email, password, full_name, role) VALUES (?, ?, ?, ?, ?)',
                        ['admin', 'admin@kingshopify.com', defaultHash, 'Super Admin', 'super_admin'],
                        (insertErr, insertResult) => {
                            if (insertErr) {
                                console.error('Error creating default admin:', insertErr);
                                return res.status(500).json({ 
                                    success: false, 
                                    message: 'Error creating admin account' 
                                });
                            }
                            
                            console.log('✅ Default admin created with ID:', insertResult.insertId);
                            
                            if (username === 'admin' && password === 'admin123') {
                                const token = jwt.sign(
                                    { 
                                        id: insertResult.insertId, 
                                        username: 'admin',
                                        email: 'admin@kingshopify.com',
                                        role: 'super_admin' 
                                    },
                                    process.env.JWT_SECRET || 'your-secret-key',
                                    { expiresIn: '1d' }
                                );
                                
                                return res.json({
                                    success: true,
                                    message: 'Login successful',
                                    token: token,
                                    admin: {
                                        id: insertResult.insertId,
                                        username: 'admin',
                                        email: 'admin@kingshopify.com',
                                        full_name: 'Super Admin',
                                        role: 'super_admin'
                                    }
                                });
                            } else {
                                return res.status(401).json({ 
                                    success: false, 
                                    message: 'Invalid username or password. Default: admin/admin123' 
                                });
                            }
                        }
                    );
                } else {
                    const admin = results[0];
                    
                    bcrypt.compare(password, admin.password, (err, isMatch) => {
                        if (err || !isMatch) {
                            return res.status(401).json({ 
                                success: false, 
                                message: 'Invalid username or password' 
                            });
                        }
                        
                        db.query(
                            'UPDATE admins SET last_login = NOW() WHERE id = ?',
                            [admin.id]
                        );
                        
                        const token = jwt.sign(
                            { 
                                id: admin.id, 
                                username: admin.username,
                                email: admin.email,
                                role: admin.role || 'admin' 
                            },
                            process.env.JWT_SECRET || 'your-secret-key',
                            { expiresIn: '1d' }
                        );
                        
                        const { password, ...adminData } = admin;
                        
                        res.json({
                            success: true,
                            message: 'Login successful',
                            token: token,
                            admin: adminData
                        });
                    });
                }
            }
        );
    });
});

// Verify admin token
app.post('/api/admin/verify', (req, res) => {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
        return res.json({ success: false, message: 'No token provided' });
    }
    
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        res.json({ success: true, admin: decoded });
    } catch (err) {
        res.json({ success: false, message: 'Invalid token' });
    }
});

// Get admin dashboard stats
app.get('/api/admin/stats', (req, res) => {
    console.log('✅ ADMIN STATS HIT');
    
    const queries = {
        total_sellers: 'SELECT COUNT(*) as count FROM stores',
        total_products: 'SELECT COUNT(*) as count FROM products',
        total_orders: 'SELECT COUNT(*) as count FROM orders',
        total_customers: 'SELECT COUNT(*) as count FROM customers',
        total_revenue: 'SELECT COALESCE(SUM(total_amount), 0) as total FROM orders WHERE payment_status = "completed"',
        pending_withdrawals: 'SELECT COALESCE(SUM(amount), 0) as total FROM seller_withdrawals WHERE withdrawal_status = "pending"',
        total_commission: 'SELECT COALESCE(SUM(commission_amount), 0) as total FROM commissions'
    };
    
    let results = {};
    let completed = 0;
    const totalQueries = Object.keys(queries).length;
    
    Object.entries(queries).forEach(([key, query]) => {
        db.query(query, (err, result) => {
            if (!err && result && result[0]) {
                results[key] = result[0].count || result[0].total;
            } else {
                results[key] = 0;
            }
            
            completed++;
            if (completed === totalQueries) {
                res.json({
                    success: true,
                    stats: {
                        total_sellers: results.total_sellers || 0,
                        total_products: results.total_products || 0,
                        total_orders: results.total_orders || 0,
                        total_customers: results.total_customers || 0,
                        total_earnings: results.total_revenue || 0,
                        total_commission: results.total_commission || 0,
                        pending_withdrawals: results.pending_withdrawals || 0
                    }
                });
            }
        });
    });
});

// Get admin settings
app.get('/api/admin/settings', (req, res) => {
    console.log('✅ ADMIN SETTINGS HIT');
    
    db.query('CREATE TABLE IF NOT EXISTS admin_settings (id INT PRIMARY KEY DEFAULT 1, platform_name VARCHAR(255) DEFAULT "King Shopify", support_email VARCHAR(255) DEFAULT "support@kingshopify.com", support_phone VARCHAR(50) DEFAULT "", address TEXT, default_currency VARCHAR(10) DEFAULT "USD", system_date DATE, timezone VARCHAR(100) DEFAULT "Asia/Karachi", items_per_page INT DEFAULT 12, bank_name VARCHAR(255), account_holder VARCHAR(255), account_number VARCHAR(100), routing_number VARCHAR(100), swift_code VARCHAR(50), default_commission DECIMAL(5,2) DEFAULT 10.00, featured_commission DECIMAL(5,2) DEFAULT 12.00, premium_commission DECIMAL(5,2) DEFAULT 8.00, real_estate_fee DECIMAL(10,2) DEFAULT 10.00, real_estate_fee_currency VARCHAR(10) DEFAULT "USD", card_enabled BOOLEAN DEFAULT true, bank_enabled BOOLEAN DEFAULT true, jazzcash_enabled BOOLEAN DEFAULT true, easypaisa_enabled BOOLEAN DEFAULT true, cod_enabled BOOLEAN DEFAULT true, stripe_public VARCHAR(255), stripe_secret VARCHAR(255), jazzcash_key VARCHAR(255), easypaisa_key VARCHAR(255), jwt_secret VARCHAR(255), updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)', (err) => {
        if (err) console.error('Error creating settings table:', err);
        
        db.query('SELECT * FROM admin_settings WHERE id = 1', (err, results) => {
            if (err) {
                return res.json({ success: false, message: 'Database error' });
            }
            
            if (results.length === 0) {
                const defaultSettings = {
                    platform_name: 'King Shopify',
                    support_email: 'support@kingshopify.com',
                    default_currency: 'USD',
                    system_date: new Date().toISOString().split('T')[0],
                    timezone: 'Asia/Karachi',
                    items_per_page: 12,
                    default_commission: 10.00,
                    featured_commission: 12.00,
                    premium_commission: 8.00,
                    real_estate_fee: 10.00,
                    real_estate_fee_currency: 'USD'
                };
                
                db.query(
                    'INSERT INTO admin_settings (id, platform_name, support_email, default_currency, system_date, timezone, items_per_page, default_commission, featured_commission, premium_commission, real_estate_fee, real_estate_fee_currency) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [defaultSettings.platform_name, defaultSettings.support_email, defaultSettings.default_currency, defaultSettings.system_date, defaultSettings.timezone, defaultSettings.items_per_page, defaultSettings.default_commission, defaultSettings.featured_commission, defaultSettings.premium_commission, defaultSettings.real_estate_fee, defaultSettings.real_estate_fee_currency],
                    (insertErr) => {
                        if (insertErr) console.error('Error inserting settings:', insertErr);
                        res.json({ success: true, settings: defaultSettings });
                    }
                );
            } else {
                res.json({ success: true, settings: results[0] });
            }
        });
    });
});

// Save platform info
app.post('/api/admin/settings/platform', (req, res) => {
    const { platform_name, support_email, support_phone, address } = req.body;
    
    db.query(
        'UPDATE admin_settings SET platform_name = ?, support_email = ?, support_phone = ?, address = ? WHERE id = 1',
        [platform_name, support_email, support_phone, address],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save general settings
app.post('/api/admin/settings/general', (req, res) => {
    const { default_currency, system_date, timezone, items_per_page } = req.body;
    
    db.query(
        'UPDATE admin_settings SET default_currency = ?, system_date = ?, timezone = ?, items_per_page = ? WHERE id = 1',
        [default_currency, system_date, timezone, items_per_page],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save bank account
app.post('/api/admin/settings/bank', (req, res) => {
    const { bank_name, account_holder, account_number, routing_number, swift_code } = req.body;
    
    db.query(
        'UPDATE admin_settings SET bank_name = ?, account_holder = ?, account_number = ?, routing_number = ?, swift_code = ? WHERE id = 1',
        [bank_name, account_holder, account_number, routing_number, swift_code],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save commission rates
app.post('/api/admin/settings/commissions', (req, res) => {
    const { default_commission, featured_commission, premium_commission } = req.body;
    
    db.query(
        'UPDATE admin_settings SET default_commission = ?, featured_commission = ?, premium_commission = ? WHERE id = 1',
        [default_commission, featured_commission, premium_commission],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save real estate fee
app.post('/api/admin/settings/real-estate-fee', (req, res) => {
    const { real_estate_fee, real_estate_fee_currency } = req.body;
    
    db.query(
        'UPDATE admin_settings SET real_estate_fee = ?, real_estate_fee_currency = ? WHERE id = 1',
        [real_estate_fee, real_estate_fee_currency],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save payment methods
app.post('/api/admin/settings/payment-methods', (req, res) => {
    const { card_enabled, bank_enabled, jazzcash_enabled, easypaisa_enabled, cod_enabled } = req.body;
    
    db.query(
        'UPDATE admin_settings SET card_enabled = ?, bank_enabled = ?, jazzcash_enabled = ?, easypaisa_enabled = ?, cod_enabled = ? WHERE id = 1',
        [card_enabled, bank_enabled, jazzcash_enabled, easypaisa_enabled, cod_enabled],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save API keys
app.post('/api/admin/settings/api-keys', (req, res) => {
    const { stripe_public, stripe_secret, jazzcash_key, easypaisa_key, jwt_secret } = req.body;
    
    db.query(
        'UPDATE admin_settings SET stripe_public = ?, stripe_secret = ?, jazzcash_key = ?, easypaisa_key = ?, jwt_secret = ? WHERE id = 1',
        [stripe_public, stripe_secret, jazzcash_key, easypaisa_key, jwt_secret],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true });
        }
    );
});

// Save tax rates
app.post('/api/admin/settings/tax-rates', (req, res) => {
    const { countries } = req.body;
    
    if (!Array.isArray(countries)) {
        return res.json({ success: false, message: 'Invalid data' });
    }
    
    let completed = 0;
    let hasError = false;
    
    countries.forEach(item => {
        db.query(
            'UPDATE countries SET tax_rate = ? WHERE id = ?',
            [item.tax_rate, item.id],
            (err) => {
                if (err) hasError = true;
                completed++;
                if (completed === countries.length) {
                    if (hasError) {
                        res.json({ success: false, message: 'Some updates failed' });
                    } else {
                        res.json({ success: true });
                    }
                }
            }
        );
    });
});

// Regenerate API key
app.post('/api/admin/settings/regenerate-key', (req, res) => {
    const { key_type } = req.body;
    const newKey = 'key_' + Math.random().toString(36).substr(2, 16) + '_' + Date.now();
    
    const fieldMap = {
        stripe_public: 'stripe_public',
        stripe_secret: 'stripe_secret',
        jazzcash: 'jazzcash_key',
        easypaisa: 'easypaisa_key',
        jwt: 'jwt_secret'
    };
    
    const field = fieldMap[key_type];
    if (!field) {
        return res.json({ success: false, message: 'Invalid key type' });
    }
    
    db.query(
        'UPDATE admin_settings SET ?? = ? WHERE id = 1',
        [field, newKey],
        (err) => {
            if (err) {
                return res.json({ success: false, message: err.message });
            }
            res.json({ success: true, key: newKey });
        }
    );
});

// ============ JOBS API ROUTES ============

// Get all jobs (admin)
app.get('/api/admin/jobs', (req, res) => {
    console.log('✅ ADMIN JOBS GET HIT');
    
    const query = `
        SELECT j.*, COUNT(ja.id) as applications_count 
        FROM jobs j
        LEFT JOIN job_applications ja ON j.id = ja.job_id
        GROUP BY j.id
        ORDER BY j.created_at DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching jobs:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ success: true, jobs: results || [] });
    });
});

// Get single job (admin)
app.get('/api/admin/jobs/:id', (req, res) => {
    console.log('✅ ADMIN JOB GET HIT - ID:', req.params.id);
    
    db.query('SELECT * FROM jobs WHERE id = ?', [req.params.id], (err, results) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Job not found' });
        }
        res.json({ success: true, job: results[0] });
    });
});

// Create new job
app.post('/api/admin/jobs', (req, res) => {
    console.log('✅ ADMIN JOB CREATE HIT');
    
    const { title, department, location, type, experience, salary_range, 
            description, requirements, application_email, deadline, is_active } = req.body;
    
    const query = `
        INSERT INTO jobs 
        (title, department, location, type, experience, salary_range, 
         description, requirements, application_email, deadline, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    db.query(query, [
        title, department, location, type, experience, salary_range,
        description, requirements, application_email, deadline, is_active ? 1 : 0
    ], (err, result) => {
        if (err) {
            console.error('Error creating job:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ success: true, message: 'Job created successfully', id: result.insertId });
    });
});

// Update job
app.put('/api/admin/jobs/:id', (req, res) => {
    console.log('✅ ADMIN JOB UPDATE HIT - ID:', req.params.id);
    
    const { title, department, location, type, experience, salary_range,
            description, requirements, application_email, deadline, is_active } = req.body;
    
    const query = `
        UPDATE jobs SET
        title = ?, department = ?, location = ?, type = ?, experience = ?,
        salary_range = ?, description = ?, requirements = ?, application_email = ?,
        deadline = ?, is_active = ?
        WHERE id = ?
    `;
    
    db.query(query, [
        title, department, location, type, experience, salary_range,
        description, requirements, application_email, deadline, is_active ? 1 : 0,
        req.params.id
    ], (err, result) => {
        if (err) {
            console.error('Error updating job:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ success: true, message: 'Job updated successfully' });
    });
});

// Toggle job status
app.post('/api/admin/jobs/:id/toggle', (req, res) => {
    console.log('✅ ADMIN JOB TOGGLE HIT - ID:', req.params.id);
    
    db.query(
        'UPDATE jobs SET is_active = NOT is_active WHERE id = ?',
        [req.params.id],
        (err, result) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, message: 'Job status toggled' });
        }
    );
});

// Delete job
app.delete('/api/admin/jobs/:id', (req, res) => {
    console.log('✅ ADMIN JOB DELETE HIT - ID:', req.params.id);
    
    db.beginTransaction(err => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        
        // Delete applications first
        db.query('DELETE FROM job_applications WHERE job_id = ?', [req.params.id], (err) => {
            if (err) {
                return db.rollback(() => {
                    res.status(500).json({ success: false, error: err.message });
                });
            }
            
            // Delete job
            db.query('DELETE FROM jobs WHERE id = ?', [req.params.id], (err) => {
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
                    
                    res.json({ success: true, message: 'Job deleted successfully' });
                });
            });
        });
    });
});

// Get active jobs for public
app.get('/api/jobs/active', (req, res) => {
    console.log('✅ PUBLIC JOBS GET HIT');
    
    db.query(
        'SELECT * FROM jobs WHERE is_active = 1 ORDER BY created_at DESC',
        (err, results) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, jobs: results || [] });
        }
    );
});

// Get applications for a job
app.get('/api/admin/jobs/:jobId/applications', (req, res) => {
    console.log('✅ ADMIN APPLICATIONS GET HIT - Job ID:', req.params.jobId);
    
    db.query(
        'SELECT * FROM job_applications WHERE job_id = ? ORDER BY applied_at DESC',
        [req.params.jobId],
        (err, results) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, applications: results || [] });
        }
    );
});

// Update application status
app.put('/api/admin/applications/:id/status', (req, res) => {
    console.log('✅ APPLICATION STATUS UPDATE HIT - ID:', req.params.id);
    
    const { status } = req.body;
    
    db.query(
        'UPDATE job_applications SET status = ? WHERE id = ?',
        [status, req.params.id],
        (err) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, message: 'Application status updated' });
        }
    );
});

// Resume upload configuration
const resumeStorage = multer.diskStorage({
    destination: function (req, file, cb) {
        const uploadDir = path.join(__dirname, 'public/uploads/resumes');
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, 'resume-' + uniqueSuffix + ext);
    }
});

const uploadResume = multer({ 
    storage: resumeStorage,
    limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
    fileFilter: (req, file, cb) => {
        const allowedTypes = ['.pdf', '.doc', '.docx'];
        const ext = path.extname(file.originalname).toLowerCase();
        if (allowedTypes.includes(ext)) {
            cb(null, true);
        } else {
            cb(new Error('Only PDF and DOC files are allowed'));
        }
    }
});

// Submit job application (public)
app.post('/api/jobs/apply', uploadResume.single('resume'), (req, res) => {
    console.log('✅ JOB APPLICATION SUBMIT HIT');
    
    const { job_id, full_name, email, phone, location, experience, cover_letter, linkedin_url, portfolio_url } = req.body;
    
    let resume_path = null;
    if (req.file) {
        resume_path = '/uploads/resumes/' + req.file.filename;
    }
    
    const query = `
        INSERT INTO job_applications 
        (job_id, full_name, email, phone, location, experience, cover_letter, resume_path, linkedin_url, portfolio_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    
    db.query(query, [
        job_id, full_name, email, phone, location, experience, cover_letter,
        resume_path, linkedin_url, portfolio_url
    ], (err, result) => {
        if (err) {
            console.error('Error submitting application:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        console.log(`New application received from ${full_name} for job ID: ${job_id}`);
        res.json({ success: true, message: 'Application submitted successfully' });
    });
});

// Delete application
app.delete('/api/admin/applications/:id', (req, res) => {
    console.log('✅ DELETE APPLICATION HIT - ID:', req.params.id);
    
    db.query('DELETE FROM job_applications WHERE id = ?', [req.params.id], (err) => {
        if (err) {
            console.error('Error deleting application:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Application deleted' });
    });
});

// Get all applications (admin)
app.get('/api/admin/applications', (req, res) => {
    console.log('✅ ADMIN APPLICATIONS GET HIT');
    
    const query = `
        SELECT ja.*, j.title as job_title 
        FROM job_applications ja
        LEFT JOIN jobs j ON ja.job_id = j.id
        ORDER BY ja.applied_at DESC
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching applications:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, applications: results || [] });
    });
});

// Get single application
app.get('/api/admin/applications/:id', (req, res) => {
    console.log('✅ ADMIN APPLICATION GET HIT - ID:', req.params.id);
    
    const query = `
        SELECT ja.*, j.title as job_title 
        FROM job_applications ja
        LEFT JOIN jobs j ON ja.job_id = j.id
        WHERE ja.id = ?
    `;
    
    db.query(query, [req.params.id], (err, results) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Application not found' });
        }
        res.json({ success: true, application: results[0] });
    });
});

// Review application
app.put('/api/admin/applications/:id/review', (req, res) => {
    console.log('✅ APPLICATION REVIEW HIT - ID:', req.params.id);
    
    const { status, notes } = req.body;
    
    db.query(
        'UPDATE job_applications SET status = ?, admin_notes = ?, reviewed_at = NOW() WHERE id = ?',
        [status, notes, req.params.id],
        (err) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, message: 'Application reviewed' });
        }
    );
});

// Notify admin of new application
app.post('/api/admin/notify-job-application', (req, res) => {
    console.log('✅ ADMIN NOTIFICATION HIT');
    
    const { jobId, applicantName, applicantEmail } = req.body;
    
    console.log(`📧 EMAIL TO ADMIN: New application from ${applicantName} (${applicantEmail}) for job ID: ${jobId}`);
    
    res.json({ success: true });
});

// Send email to candidate (simulated)
app.post('/api/admin/send-email', (req, res) => {
    console.log('✅ SEND EMAIL HIT');
    
    const { applicationId, status, notes } = req.body;
    
    console.log(`📧 EMAIL TO CANDIDATE: Application ${applicationId} status updated to ${status}`);
    console.log(`Notes: ${notes}`);
    
    res.json({ success: true });
});

// ============ ADMIN SELLERS API ============
app.get('/api/admin/sellers', (req, res) => {
    console.log('✅ ADMIN SELLERS GET HIT');

    const query = `
        SELECT s.*, 
               COUNT(DISTINCT p.id) as total_products,
               COUNT(DISTINCT o.id) as total_orders,
               COALESCE(SUM(o.total_amount), 0) as total_sales,
               sb.available_balance,
               sb.pending_balance,
               (SELECT c.name 
                FROM categories c 
                JOIN products p2 ON p2.category_id = c.id 
                WHERE p2.store_id = s.id 
                GROUP BY c.id 
                ORDER BY COUNT(*) DESC 
                LIMIT 1) as category
        FROM stores s
        LEFT JOIN products p ON s.id = p.store_id
        LEFT JOIN orders o ON s.id = o.store_id
        LEFT JOIN seller_balances sb ON s.id = sb.store_id
        GROUP BY s.id
        ORDER BY s.created_at DESC
    `;

    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching sellers:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, sellers: results });
    });
});
// Get single seller
app.get('/api/admin/sellers/:id', (req, res) => {
    console.log('✅ ADMIN SELLER GET HIT - ID:', req.params.id);
    
    const query = `
        SELECT s.*, 
               COUNT(DISTINCT p.id) as total_products,
               COUNT(DISTINCT o.id) as total_orders,
               COALESCE(SUM(o.total_amount), 0) as total_sales,
               sb.available_balance,
               sb.pending_balance
        FROM stores s
        LEFT JOIN products p ON s.id = p.store_id
        LEFT JOIN orders o ON s.id = o.store_id
        LEFT JOIN seller_balances sb ON s.id = sb.store_id
        WHERE s.id = ?
        GROUP BY s.id
    `;
    
    db.query(query, [req.params.id], (err, results) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Seller not found' });
        }
        res.json({ success: true, seller: results[0] });
    });
});

// Update seller status
app.put('/api/admin/sellers/:id/status', (req, res) => {
    console.log('✅ ADMIN SELLER STATUS UPDATE HIT - ID:', req.params.id);
    
    const { status } = req.body;
    
    db.query("SHOW COLUMNS FROM stores LIKE 'status'", (err, result) => {
        if (err) {
            console.error('Error checking columns:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        if (result.length === 0) {
            const isActive = status === 'active' ? 1 : 0;
            db.query(
                'UPDATE stores SET is_active = ? WHERE id = ?',
                [isActive, req.params.id],
                (err) => {
                    if (err) {
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    res.json({ success: true, message: 'Seller status updated' });
                }
            );
        } else {
            db.query(
                'UPDATE stores SET status = ? WHERE id = ?',
                [status, req.params.id],
                (err) => {
                    if (err) {
                        return res.status(500).json({ success: false, error: err.message });
                    }
                    res.json({ success: true, message: 'Seller status updated' });
                }
            );
        }
    });
});

// Delete seller
app.delete('/api/admin/sellers/:id', (req, res) => {
    console.log('✅ ADMIN SELLER DELETE HIT - ID:', req.params.id);
    
    db.beginTransaction(err => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        
        db.query('DELETE FROM products WHERE store_id = ?', [req.params.id], (err) => {
            if (err) {
                return db.rollback(() => {
                    res.status(500).json({ success: false, error: err.message });
                });
            }
            
            db.query('DELETE FROM seller_balances WHERE store_id = ?', [req.params.id], (err) => {
                if (err) {
                    return db.rollback(() => {
                        res.status(500).json({ success: false, error: err.message });
                    });
                }
                
                db.query('DELETE FROM stores WHERE id = ?', [req.params.id], (err) => {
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
                        
                        res.json({ success: true, message: 'Seller deleted successfully' });
                    });
                });
            });
        });
    });
});

// ============ ADMIN PRODUCTS API ============
app.get('/api/admin/products', (req, res) => {
    console.log('✅ ADMIN PRODUCTS GET HIT');
    
    let { categoryId, search } = req.query;
    let sql = `
        SELECT p.*, s.store_name, s.store_email,
               c.name as category_name
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE 1=1
    `;
    const params = [];

    if (categoryId) {
        sql += ' AND p.category_id = ?';
        params.push(categoryId);
    }
    if (search) {
        sql += ' AND (p.name LIKE ? OR p.description LIKE ?)';
        params.push(`%${search}%`, `%${search}%`);
    }

    sql += ' ORDER BY p.created_at DESC';

    db.query(sql, params, (err, results) => {
        if (err) {
            console.error('Error fetching products:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        
        res.json({ 
            success: true, 
            products: results || [] 
        });
    });
});

// Get single product
app.get('/api/admin/products/:id', (req, res) => {
    console.log('✅ ADMIN PRODUCT GET HIT - ID:', req.params.id);
    
    const query = `
        SELECT p.*, s.store_name, s.store_email,
               c.name as category_name
        FROM products p
        LEFT JOIN stores s ON p.store_id = s.id
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE p.id = ?
    `;
    
    db.query(query, [req.params.id], (err, results) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Product not found' });
        }
        res.json({ success: true, product: results[0] });
    });
});

// Update product
app.put('/api/admin/products/:id', (req, res) => {
    console.log('✅ ADMIN PRODUCT UPDATE HIT - ID:', req.params.id);
    
    const { name, price, stock, description, is_published, category_id } = req.body;
    
    db.query(
        `UPDATE products SET 
         name = ?, price = ?, stock = ?, 
         description = ?, is_published = ?, category_id = ?
         WHERE id = ?`,
        [name, price, stock, description, is_published, category_id, req.params.id],
        (err) => {
            if (err) {
                return res.status(500).json({ success: false, error: err.message });
            }
            res.json({ success: true, message: 'Product updated successfully' });
        }
    );
});

// Delete product
app.delete('/api/admin/products/:id', (req, res) => {
    console.log('✅ ADMIN PRODUCT DELETE HIT - ID:', req.params.id);
    
    db.query('DELETE FROM products WHERE id = ?', [req.params.id], (err) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Product deleted successfully' });
    });
});

// ============ ADMIN ORDERS API ============

// Get all orders
app.get('/api/admin/orders', (req, res) => {
    console.log('✅ ADMIN ORDERS GET HIT');

    const query = `
        SELECT DISTINCT o.*, s.store_name,
               (SELECT COUNT(*) FROM order_items WHERE order_id = o.id) as total_items
        FROM orders o
        LEFT JOIN stores s ON o.store_id = s.id
        ORDER BY o.created_at DESC
    `;

    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching orders:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ 
            success: true, 
            orders: results || [] 
        });
    });
});

// Get single order
app.get('/api/admin/orders/:id', (req, res) => {
    console.log('✅ ADMIN ORDER GET HIT - ID:', req.params.id);
    
    const query = `
        SELECT o.*, s.store_name
        FROM orders o
        LEFT JOIN stores s ON o.store_id = s.id
        WHERE o.id = ?
    `;
    
    db.query(query, [req.params.id], (err, results) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        
        db.query(
            'SELECT * FROM order_items WHERE order_id = ?',
            [req.params.id],
            (err2, items) => {
                if (err2) {
                    return res.status(500).json({ success: false, error: err2.message });
                }
                
                res.json({ 
                    success: true, 
                    order: {
                        ...results[0],
                        items: items || []
                    }
                });
            }
        );
    });
});

// Update order status
app.put('/api/admin/orders/:id/status', (req, res) => {
    console.log('✅ ADMIN ORDER STATUS UPDATE HIT - ID:', req.params.id);
    
    const { order_status, payment_status } = req.body;
    
    let query = 'UPDATE orders SET ';
    const updates = [];
    const values = [];
    
    if (order_status) {
        updates.push('order_status = ?');
        values.push(order_status);
    }
    if (payment_status) {
        updates.push('payment_status = ?');
        values.push(payment_status);
    }
    
    if (updates.length === 0) {
        return res.status(400).json({ success: false, message: 'No status to update' });
    }
    
    query += updates.join(', ') + ' WHERE id = ?';
    values.push(req.params.id);
    
    db.query(query, values, (err) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Order status updated' });
    });
});

// Delete order
app.delete('/api/admin/orders/:id', (req, res) => {
    console.log('✅ ADMIN ORDER DELETE HIT - ID:', req.params.id);
    
    db.beginTransaction(err => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        
        db.query('DELETE FROM order_items WHERE order_id = ?', [req.params.id], (err) => {
            if (err) {
                return db.rollback(() => {
                    res.status(500).json({ success: false, error: err.message });
                });
            }
            
            db.query('DELETE FROM orders WHERE id = ?', [req.params.id], (err) => {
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
                    
                    res.json({ success: true, message: 'Order deleted successfully' });
                });
            });
        });
    });
});

// Get orders stats
app.get('/api/admin/orders/stats', (req, res) => {
    console.log('✅ ADMIN ORDERS STATS HIT');
    
    const query = `
        SELECT 
            COUNT(*) as total_orders,
            SUM(CASE WHEN order_status = 'pending' THEN 1 ELSE 0 END) as pending,
            SUM(CASE WHEN order_status = 'processing' THEN 1 ELSE 0 END) as processing,
            SUM(CASE WHEN order_status = 'shipped' THEN 1 ELSE 0 END) as shipped,
            SUM(CASE WHEN order_status = 'delivered' THEN 1 ELSE 0 END) as delivered,
            SUM(CASE WHEN order_status = 'cancelled' THEN 1 ELSE 0 END) as cancelled,
            COALESCE(SUM(total_amount), 0) as total_revenue
        FROM orders
    `;
    
    db.query(query, (err, results) => {
        if (err) {
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, stats: results[0] || {} });
    });
});
// ============ ADMIN CREATE PRODUCT ============
app.post('/api/admin/products', upload.single('image'), (req, res) => {
    console.log('✅ ADMIN CREATE PRODUCT HIT');

    const { store_id, name, price, stock, description, category_id, is_published } = req.body;
    if (!store_id || !name || !price || !category_id) {
        return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now();
    let imageName = 'default-product.jpg';
    if (req.file) {
        imageName = req.file.filename;
    }

    const query = `
        INSERT INTO products 
        (store_id, name, slug, price, stock, description, category_id, image, is_published)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    db.query(query, [store_id, name, slug, price, stock || 0, description || '', category_id, imageName, is_published ? 1 : 0], (err, result) => {
        if (err) {
            console.error('Error creating product:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Product created', productId: result.insertId });
    });
});
// ============ ADMIN CATEGORIES API ============

// Get all categories
app.get('/api/admin/categories', (req, res) => {
    console.log('✅ ADMIN CATEGORIES GET HIT');
    const query = 'SELECT * FROM categories ORDER BY parent_id, sort_order, name';
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching categories:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, categories: results });
    });
});

// Create new category
app.post('/api/admin/categories', (req, res) => {
    console.log('✅ ADMIN CATEGORY CREATE HIT');
    const { store_id, name, slug, parent_id, description, sort_order, is_active } = req.body;
    if (!name || !slug) {
        return res.status(400).json({ success: false, error: 'Name and slug are required' });
    }
    const query = `
        INSERT INTO categories (store_id, name, slug, parent_id, description, sort_order, is_active)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `;
    db.query(query, [store_id || null, name, slug, parent_id || null, description || null, sort_order || 0, is_active ? 1 : 0], (err, result) => {
        if (err) {
            console.error('Error creating category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Category created', id: result.insertId });
    });
});

// Update category
app.put('/api/admin/categories/:id', (req, res) => {
    console.log('✅ ADMIN CATEGORY UPDATE HIT - ID:', req.params.id);
    const { store_id, name, slug, parent_id, description, sort_order, is_active } = req.body;
    const query = `
        UPDATE categories SET
            store_id = ?,
            name = ?,
            slug = ?,
            parent_id = ?,
            description = ?,
            sort_order = ?,
            is_active = ?
        WHERE id = ?
    `;
    db.query(query, [store_id || null, name, slug, parent_id || null, description || null, sort_order || 0, is_active ? 1 : 0, req.params.id], (err, result) => {
        if (err) {
            console.error('Error updating category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Category updated' });
    });
});

// Delete category
app.delete('/api/admin/categories/:id', (req, res) => {
    console.log('✅ ADMIN CATEGORY DELETE HIT - ID:', req.params.id);
    db.query('DELETE FROM categories WHERE id = ?', [req.params.id], (err, result) => {
        if (err) {
            console.error('Error deleting category:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Category deleted' });
    });
});
// ============ GET SINGLE WITHDRAWAL (ADMIN) ============
 app.get('/api/admin/withdrawals/:id', (req, res) => {
    const withdrawalId = req.params.id;
    const query = `
        SELECT w.*, s.store_name, s.owner_name, pa.account_type, pa.account_details
        FROM seller_withdrawals w
        LEFT JOIN stores s ON w.seller_id = s.id
        LEFT JOIN seller_payment_accounts pa ON w.payment_account_id = pa.id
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
        res.json({ success: true, withdrawal: results[0] });
    });
});
// ============ ADMIN WITHDRAWAL STATUS UPDATE (with auto-mark commissions) ============
app.put('/api/admin/withdrawals/:id/status', (req, res) => {
    console.log('✅ Admin withdrawal status update hit - ID:', req.params.id);
    const { status, transaction_id, admin_notes } = req.body;
    const id = req.params.id;

    // If not completing, just update status
    if (status !== 'completed') {
        let updates = ['status = ?'];
        let params = [status];
        if (transaction_id) { updates.push('transaction_id = ?'); params.push(transaction_id); }
        if (admin_notes) { updates.push('admin_notes = ?'); params.push(admin_notes); }
        params.push(id);
        db.query(`UPDATE admin_withdrawals SET ${updates.join(', ')} WHERE id = ?`, params, (err) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, message: 'Admin withdrawal status updated' });
        });
        return;
    }

    // For 'completed' – mark pending commissions as paid
    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        db.query('SELECT amount FROM admin_withdrawals WHERE id = ?', [id], (err, withdrawal) => {
            if (err || withdrawal.length === 0) {
                return db.rollback(() => res.status(500).json({ success: false, error: err ? err.message : 'Withdrawal not found' }));
            }
            const withdrawAmount = parseFloat(withdrawal[0].amount);

            db.query(
                `SELECT id, commission_amount FROM commissions WHERE status = 'pending' ORDER BY created_at ASC`,
                (err, commissions) => {
                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                    let remaining = withdrawAmount;
                    const toUpdate = [];
                    for (const comm of commissions) {
                        const commAmount = parseFloat(comm.commission_amount);
                        if (remaining <= 0) break;
                        if (commAmount <= remaining) {
                            toUpdate.push(comm.id);
                            remaining -= commAmount;
                        } else {
                            break; // partial not supported in this simple version
                        }
                    }

                    if (toUpdate.length === 0) {
                        db.query('UPDATE admin_withdrawals SET status = "completed", processed_at = NOW() WHERE id = ?', [id], (err) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                            db.commit(err => {
                                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                res.json({ success: true, message: 'Withdrawal completed (no pending commissions to mark)' });
                            });
                        });
                        return;
                    }

                    const placeholders = toUpdate.map(() => '?').join(',');
                    db.query(
                        `UPDATE commissions SET status = 'paid', paid_date = NOW() WHERE id IN (${placeholders})`,
                        toUpdate,
                        (err) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                            db.query('UPDATE admin_withdrawals SET status = "completed", processed_at = NOW() WHERE id = ?', [id], (err) => {
                                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                db.commit(err => {
                                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                    res.json({ success: true, message: `Withdrawal completed. ${toUpdate.length} commission(s) marked paid.` });
                                });
                            });
                        }
                    );
                }
            );
        });
    });
});

// ============ SELLER WITHDRAWAL STATUS UPDATE (for seller withdrawals) ============
// RENAMED to avoid conflict – now uses /api/admin/seller-withdrawals/:id/status
app.put('/api/admin/seller-withdrawals/:id/status', (req, res) => {
    console.log('✅ Seller withdrawal status update hit - ID:', req.params.id);
    const { status, transaction_id, admin_notes } = req.body;
    const id = req.params.id;

    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        db.query('SELECT seller_id, amount FROM seller_withdrawals WHERE id = ?', [id], (err, withdrawal) => {
            if (err || withdrawal.length === 0) {
                return db.rollback(() => res.status(500).json({ success: false, error: err ? err.message : 'Withdrawal not found' }));
            }

            const sellerId = withdrawal[0].seller_id;
            const withdrawAmount = parseFloat(withdrawal[0].amount);

            let updateQuery = 'UPDATE seller_withdrawals SET withdrawal_status = ?';
            const params = [status];
            if (transaction_id) {
                updateQuery += ', transaction_id = ?';
                params.push(transaction_id);
            }
            if (admin_notes) {
                updateQuery += ', admin_notes = ?';
                params.push(admin_notes);
            }
            if (status === 'completed') {
                updateQuery += ', processed_at = NOW()';
            }
            updateQuery += ' WHERE id = ?';
            params.push(id);

            db.query(updateQuery, params, (err) => {
                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                if (status === 'completed') {
                    db.query(
                        `SELECT id, commission_amount FROM commissions 
                         WHERE store_id = ? AND status = 'pending'
                         ORDER BY created_at ASC`,
                        [sellerId],
                        (err, commissions) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                            let remaining = withdrawAmount;
                            const toUpdate = [];
                            for (const comm of commissions) {
                                const commAmount = parseFloat(comm.commission_amount);
                                if (remaining <= 0) break;
                                if (commAmount <= remaining) {
                                    toUpdate.push(comm.id);
                                    remaining -= commAmount;
                                } else {
                                    break;
                                }
                            }

                            if (toUpdate.length > 0) {
                                const placeholders = toUpdate.map(() => '?').join(',');
                                db.query(
                                    `UPDATE commissions SET status = 'paid', paid_date = NOW() WHERE id IN (${placeholders})`,
                                    toUpdate,
                                    (err) => {
                                        if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                        db.commit(err => {
                                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                            res.json({ success: true, message: 'Seller withdrawal completed, commissions marked paid' });
                                        });
                                    }
                                );
                            } else {
                                db.commit(err => {
                                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                    res.json({ success: true, message: 'Seller withdrawal completed, no pending commissions' });
                                });
                            }
                        }
                    );
                } else {
                    db.commit(err => {
                        if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                        res.json({ success: true, message: 'Seller withdrawal status updated' });
                    });
                }
            });
        });
    });
});
// Get all withdrawals with seller info
app.get('/api/admin/withdrawals', (req, res) => {
    console.log('✅ ADMIN WITHDRAWALS GET HIT');
    const query = `
        SELECT w.*, 
               s.store_name, s.owner_name,
               pa.account_type, pa.account_details
        FROM seller_withdrawals w
        LEFT JOIN stores s ON w.seller_id = s.id
        LEFT JOIN seller_payment_accounts pa ON w.payment_account_id = pa.id
        ORDER BY w.created_at DESC
    `;
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching withdrawals:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, withdrawals: results });
    });
});
// ============ ADMIN COMMISSIONS API ============

// Get all commissions (with optional category filter)
app.get('/api/admin/commissions', (req, res) => {
    console.log('✅ ADMIN COMMISSIONS GET HIT', req.query);
    const { categoryId, status } = req.query;
    let sql = `
        SELECT c.*, s.store_name, p.name as product_name, p.category_id
        FROM commissions c
        LEFT JOIN stores s ON c.store_id = s.id
        LEFT JOIN products p ON c.product_id = p.id
        WHERE 1=1
    `;
    const params = [];

    if (categoryId) {
        sql += ' AND p.category_id = ?';
        params.push(categoryId);
    }
    if (status) {
        sql += ' AND c.status = ?';
        params.push(status);
    }

    sql += ' ORDER BY c.created_at DESC';
    db.query(sql, params, (err, results) => {
        if (err) {
            console.error('Error fetching commissions:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        console.log(`Found ${results.length} commissions`); // Debug
        res.json({ success: true, commissions: results });
    });
});

// Get commission statistics
app.get('/api/admin/commissions/stats', (req, res) => {
    console.log('✅ ADMIN COMMISSIONS STATS HIT');
    const query = `
        SELECT 
            COUNT(*) as total_commissions,
            COALESCE(SUM(commission_amount), 0) as total_commission,
            COALESCE(SUM(CASE WHEN status = 'pending' THEN commission_amount ELSE 0 END), 0) as pending_commission,
            COALESCE(SUM(CASE WHEN status = 'paid' THEN commission_amount ELSE 0 END), 0) as paid_commission
        FROM commissions
    `;
    db.query(query, (err, results) => {
        if (err) {
            console.error('Error fetching commission stats:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        const stats = results[0] || {};
        res.json({
            success: true,
            stats: {
                total_commissions: stats.total_commissions || 0,
                total_commission: stats.total_commission || 0,
                pending_commission: stats.pending_commission || 0,
                paid_commission: stats.paid_commission || 0
            }
        });
    });
});

// Get single commission by ID
app.get('/api/admin/commissions/:id', (req, res) => {
    console.log('✅ ADMIN COMMISSION GET HIT - ID:', req.params.id);
    const query = `
        SELECT c.*, s.store_name, p.name as product_name
        FROM commissions c
        LEFT JOIN stores s ON c.store_id = s.id
        LEFT JOIN products p ON c.product_id = p.id
        WHERE c.id = ?
    `;
    db.query(query, [req.params.id], (err, results) => {
        if (err) {
            console.error('Error fetching commission:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        if (results.length === 0) {
            return res.status(404).json({ success: false, message: 'Commission not found' });
        }
        res.json({ success: true, commission: results[0] });
    });
});


// ============ ADMIN WITHDRAWAL STATUS UPDATE (with auto‑mark commissions) ============
app.put('/api/admin/withdrawals/:id/status', (req, res) => {
    console.log('✅ Admin withdrawal status update hit - ID:', req.params.id);
    const { status, transaction_id, admin_notes } = req.body;
    const id = req.params.id;

    // If status is not 'completed', just update the admin_withdrawal record
    if (status !== 'completed') {
        let updates = ['status = ?'];
        let params = [status];
        if (transaction_id) { updates.push('transaction_id = ?'); params.push(transaction_id); }
        if (admin_notes) { updates.push('admin_notes = ?'); params.push(admin_notes); }
        params.push(id);
        db.query(`UPDATE admin_withdrawals SET ${updates.join(', ')} WHERE id = ?`, params, (err) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, message: 'Admin withdrawal status updated' });
        });
        return;
    }

    // For 'completed' status – mark pending commissions as paid up to the withdrawal amount
    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        db.query('SELECT amount FROM admin_withdrawals WHERE id = ?', [id], (err, withdrawal) => {
            if (err || withdrawal.length === 0) {
                return db.rollback(() => res.status(500).json({ success: false, error: err ? err.message : 'Withdrawal not found' }));
            }
            const withdrawAmount = parseFloat(withdrawal[0].amount);

            db.query(
                `SELECT id, commission_amount FROM commissions WHERE status = 'pending' ORDER BY created_at ASC`,
                (err, commissions) => {
                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                    let remaining = withdrawAmount;
                    const toUpdate = [];
                    for (const comm of commissions) {
                        const commAmount = parseFloat(comm.commission_amount);
                        if (remaining <= 0) break;
                        if (commAmount <= remaining) {
                            toUpdate.push(comm.id);
                            remaining -= commAmount;
                        } else {
                            break;
                        }
                    }

                    if (toUpdate.length === 0) {
                        db.query('UPDATE admin_withdrawals SET status = "completed", processed_at = NOW() WHERE id = ?', [id], (err) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                            db.commit(err => {
                                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                res.json({ success: true, message: 'Withdrawal completed (no pending commissions to mark)' });
                            });
                        });
                        return;
                    }

                    const placeholders = toUpdate.map(() => '?').join(',');
                    db.query(
                        `UPDATE commissions SET status = 'paid', paid_date = NOW() WHERE id IN (${placeholders})`,
                        toUpdate,
                        (err) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                            db.query('UPDATE admin_withdrawals SET status = "completed", processed_at = NOW() WHERE id = ?', [id], (err) => {
                                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                db.commit(err => {
                                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                    res.json({ success: true, message: `Withdrawal completed. ${toUpdate.length} commission(s) marked paid.` });
                                });
                            });
                        }
                    );
                }
            );
        });
    });
});
// ============ ADMIN TOKEN VERIFICATION (FIXED) ============
function verifyAdminToken(req, res, next) {
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) {
        return res.status(401).json({ success: false, message: 'No token provided' });
    }
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        // Check role instead of type
        if (!decoded.role || (decoded.role !== 'super_admin' && decoded.role !== 'admin')) {
            return res.status(403).json({ success: false, message: 'Access denied. Admin only.' });
        }
        req.admin = decoded;
        next();
    } catch (err) {
        return res.status(401).json({ success: false, message: 'Invalid token' });
    }
}
app.post('/api/seller/register-request', async (req, res) => {
    const { 
        store_name, store_email, owner_name, owner_phone, password, 
        store_description, store_currency, payment_method, payment_details,
        exchange_rate   // new field
    } = req.body;

    if (!store_name || !store_email || !owner_name || !password || !payment_method) {
        return res.status(400).json({ success: false, error: 'Missing required fields' });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Fee amount (fixed $10 USD)
    const fee_amount = 10.00;
    const fee_currency = store_currency || 'USD';

    const sql = `INSERT INTO seller_registration_requests 
        (store_name, store_email, owner_name, owner_phone, password, store_description, store_currency, 
         fee_amount, fee_currency, payment_method, payment_details, exchange_rate) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    const values = [
        store_name, store_email, owner_name, owner_phone || null,
        hashedPassword, store_description || null, store_currency,
        fee_amount, fee_currency, payment_method,
        JSON.stringify(payment_details),
        exchange_rate || null   // store the entered rate
    ];

    db.query(sql, values, (err, result) => {
        if (err) {
            console.error('Error inserting registration request:', err);
            return res.status(500).json({ success: false, error: err.message });
        }
        res.json({ success: true, message: 'Registration request submitted successfully. Admin will review and approve.' });
    });
});
// Get all requests (admin)
app.get('/api/admin/seller-requests', verifyAdminToken, (req, res) => {
    const status = req.query.status || 'pending';
    let sql = 'SELECT * FROM seller_registration_requests WHERE status = ? ORDER BY created_at DESC';
    const params = [status];
    if (status === 'all') {
        sql = 'SELECT * FROM seller_registration_requests ORDER BY created_at DESC';
        params.pop();
    }
    db.query(sql, params, (err, results) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        res.json({ success: true, requests: results });
    });
});

// Get single request (admin)
app.get('/api/admin/seller-requests/:id', verifyAdminToken, (req, res) => {
    const sql = 'SELECT * FROM seller_registration_requests WHERE id = ?';
    db.query(sql, [req.params.id], (err, results) => {
        if (err) return res.status(500).json({ success: false, error: err.message });
        if (results.length === 0) return res.status(404).json({ success: false, message: 'Request not found' });
        // Parse payment_details JSON
        if (results[0].payment_details) {
            try {
                results[0].payment_details = JSON.parse(results[0].payment_details);
            } catch(e) {}
        }
        res.json({ success: true, request: results[0] });
    });
});

// Approve request (admin)
app.put('/api/admin/seller-requests/:id/approve', verifyAdminToken, (req, res) => {
    const requestId = req.params.id;
    const { admin_notes } = req.body;

    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        db.query('SELECT * FROM seller_registration_requests WHERE id = ? AND status = "pending"', [requestId], (err, results) => {
            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
            if (results.length === 0) return db.rollback(() => res.status(404).json({ success: false, message: 'Request not found or already processed' }));

            const request = results[0];
            const store_url = request.store_name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now();

            // Insert into stores
            const insertStore = `INSERT INTO stores 
                (store_name, store_email, store_url, owner_name, owner_phone, password, store_description, store_currency, is_active, subscription_plan) 
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'free')`;
            const storeValues = [
                request.store_name, request.store_email, store_url, request.owner_name,
                request.owner_phone, request.password, request.store_description, request.store_currency
            ];

            db.query(insertStore, storeValues, (err, storeResult) => {
                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                const storeId = storeResult.insertId;

                // Create seller balance
                db.query('INSERT INTO seller_balances (store_id, total_earnings, available_balance, pending_balance, withdrawn_total) VALUES (?, 0, 0, 0, 0)', [storeId], (err) => {
                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                    // Update request as approved
                    db.query('UPDATE seller_registration_requests SET status = "approved", admin_notes = ?, approved_at = NOW(), store_id = ? WHERE id = ?',
                        [admin_notes || null, storeId, requestId], (err) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                            db.commit(err => {
                                if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                res.json({ success: true, message: 'Seller approved and store created', storeId });
                            });
                        });
                });
            });
        });
    });
});

// Reject request (admin)
app.put('/api/admin/seller-requests/:id/reject', verifyAdminToken, (req, res) => {
    const requestId = req.params.id;
    const { admin_notes } = req.body;

    db.query('UPDATE seller_registration_requests SET status = "rejected", admin_notes = ?, rejected_at = NOW() WHERE id = ? AND status = "pending"',
        [admin_notes || null, requestId], (err, result) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            if (result.affectedRows === 0) return res.status(404).json({ success: false, message: 'Request not found or already processed' });
            res.json({ success: true, message: 'Request rejected' });
        });
});
// Import wishlist routes (pass the db connection)
const wishlistRoutes = require('./routes/wishlist')(db);
app.use('/api/wishlist', wishlistRoutes);
// ============ CHANGE ADMIN PASSWORD (logged-in admin) ============
app.put('/api/admin/change-password', verifyAdminToken, (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const adminId = req.admin.id; // from token

    if (!currentPassword || !newPassword) {
        return res.status(400).json({ success: false, message: 'Current and new password are required' });
    }
    if (newPassword.length < 6) {
        return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
    }

    db.query('SELECT password FROM admins WHERE id = ?', [adminId], (err, results) => {
        if (err || results.length === 0) {
            return res.status(500).json({ success: false, message: 'Admin not found' });
        }

        const admin = results[0];
        // Compare plain text or bcrypt
        const isMatch = (currentPassword === admin.password) || bcrypt.compareSync(currentPassword, admin.password);
        if (!isMatch) {
            return res.status(401).json({ success: false, message: 'Current password is incorrect' });
        }

        const hashedPassword = bcrypt.hashSync(newPassword, 10);
        db.query('UPDATE admins SET password = ? WHERE id = ?', [hashedPassword, adminId], (err) => {
            if (err) {
                return res.status(500).json({ success: false, message: 'Failed to update password' });
            }
            res.json({ success: true, message: 'Password changed successfully' });
        });
    });
});


// ============ CHANGE PASSWORD (specific route – MUST COME FIRST) ============
app.put('/api/customers/change-password', (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        const customerId = decoded.id;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Current and new password are required' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
        }

        db.query('SELECT password FROM customers WHERE id = ?', [customerId], (err, results) => {
            if (err || results.length === 0) {
                return res.status(500).json({ success: false, message: 'Customer not found' });
            }
            const customer = results[0];
            const isMatch = (currentPassword === customer.password) || bcrypt.compareSync(currentPassword, customer.password);
            if (!isMatch) {
                return res.status(401).json({ success: false, message: 'Current password is incorrect' });
            }
            const hashedPassword = bcrypt.hashSync(newPassword, 10);
            db.query('UPDATE customers SET password = ? WHERE id = ?', [hashedPassword, customerId], (err) => {
                if (err) {
                    return res.status(500).json({ success: false, message: 'Failed to update password' });
                }
                res.json({ success: true, message: 'Password changed successfully' });
            });
        });
    } catch (err) {
        return res.status(401).json({ success: false, message: 'Invalid token' });
    }
});

// ============ UPDATE CUSTOMER PROFILE (generic route – comes AFTER) ============
app.put('/api/customers/:id', (req, res) => {
    console.log('✅ CUSTOMER UPDATE HIT - ID:', req.params.id);
    const customerId = req.params.id;
    const { first_name, last_name, email, phone } = req.body;

    if (!first_name || !last_name || !email || !phone) {
        return res.status(400).json({ 
            success: false, 
            error: 'All fields are required' 
        });
    }

    db.query(
        'UPDATE customers SET first_name = ?, last_name = ?, email = ?, phone = ? WHERE id = ?',
        [first_name, last_name, email, phone, customerId],
        (err, result) => {
            if (err) {
                console.error('Error updating customer:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            console.log('✅ Customer updated successfully');
            res.json({ 
                success: true, 
                message: 'Customer updated successfully' 
            });
        }
    );
});
// ============ CHANGE SELLER PASSWORD (logged-in seller) ============
app.put('/api/seller/change-password', (req, res) => {
    const { currentPassword, newPassword } = req.body;
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        const sellerId = decoded.id;

        if (!currentPassword || !newPassword) {
            return res.status(400).json({ success: false, message: 'Current and new password are required' });
        }
        if (newPassword.length < 6) {
            return res.status(400).json({ success: false, message: 'New password must be at least 6 characters' });
        }

        db.query('SELECT password FROM stores WHERE id = ?', [sellerId], (err, results) => {
            if (err || results.length === 0) {
                return res.status(500).json({ success: false, message: 'Seller not found' });
            }
            const seller = results[0];
            const isMatch = (currentPassword === seller.password) || bcrypt.compareSync(currentPassword, seller.password);
            if (!isMatch) {
                return res.status(401).json({ success: false, message: 'Current password is incorrect' });
            }
            const hashedPassword = bcrypt.hashSync(newPassword, 10);
            db.query('UPDATE stores SET password = ? WHERE id = ?', [hashedPassword, sellerId], (err) => {
                if (err) {
                    return res.status(500).json({ success: false, message: 'Failed to update password' });
                }
                res.json({ success: true, message: 'Password changed successfully' });
            });
        });
    } catch (err) {
        return res.status(401).json({ success: false, message: 'Invalid token' });
    }
});
// ============ CUSTOMER CONFIRMATION (RELEASE FUNDS) ============
app.post('/api/orders/:orderNumber/confirm', (req, res) => {
    const orderNumber = req.params.orderNumber;
    const authHeader = req.headers.authorization;
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    let customerId;
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key');
        customerId = decoded.id;
    } catch (err) {
        return res.status(401).json({ success: false, message: 'Invalid token' });
    }

    // Fetch order details
    db.query('SELECT * FROM orders WHERE order_number = ?', [orderNumber], (err, orders) => {
        if (err || orders.length === 0) {
            return res.status(404).json({ success: false, message: 'Order not found' });
        }
        const order = orders[0];

        // Verify the order belongs to this customer
        if (order.customer_id !== customerId) {
            return res.status(403).json({ success: false, message: 'You are not authorized to confirm this order' });
        }

        // Check if order is already confirmed
        if (order.customer_confirmed === 1) {
            return res.status(400).json({ success: false, message: 'Order already confirmed' });
        }

        // Check if order is delivered
        if (order.order_status !== 'delivered') {
            return res.status(400).json({ success: false, message: 'Order has not been delivered yet' });
        }

        // Update order: customer_confirmed = 1, funds_released_at = NOW()
        db.query(
            'UPDATE orders SET customer_confirmed = 1, funds_released_at = NOW() WHERE order_number = ?',
            [orderNumber],
            (err) => {
                if (err) {
                    console.error('Error confirming order:', err);
                    return res.status(500).json({ success: false, error: err.message });
                }

                // Check if commission already exists (in case of double confirmation)
                db.query('SELECT id FROM commissions WHERE order_number = ?', [orderNumber], (err, existing) => {
                    if (err) {
                        console.error('Error checking commission:', err);
                        return res.json({ success: true, message: 'Order confirmed, but commission check failed' });
                    }
                    if (existing.length === 0) {
                        // Create commission and update seller balance (re‑use logic from Step 2)
                        db.query('SELECT default_commission FROM admin_settings LIMIT 1', (err, rateRows) => {
                            const commissionRate = (rateRows && rateRows[0]) ? rateRows[0].default_commission : 10.00;
                            const commissionAmount = order.total_amount * (commissionRate / 100);
                            const sellerEarnings = order.total_amount - commissionAmount;

                            db.query(`
                                INSERT INTO commissions 
                                (store_id, order_number, customer_name, product_name, quantity, sale_price, subtotal, 
                                 commission_rate, commission_amount, seller_earnings, platform_fees, currency, status,
                                 tax_rate, tax_amount, created_at)
                                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())
                            `, [
                                order.store_id,
                                orderNumber,
                                order.customer_name,
                                'Order total',
                                1,
                                order.total_amount,
                                order.total_amount,
                                commissionRate,
                                commissionAmount,
                                sellerEarnings,
                                commissionAmount,
                                order.currency || 'USD',
                                'pending',
                                0, 0
                            ], (err) => {
                                if (err) {
                                    console.error('Error creating commission:', err);
                                    return res.json({ success: true, message: 'Order confirmed, but commission creation failed' });
                                }
                                db.query(
                                    `UPDATE seller_balances 
                                     SET total_earnings = total_earnings + ?,
                                         available_balance = available_balance + ?
                                     WHERE store_id = ?`,
                                    [sellerEarnings, sellerEarnings, order.store_id],
                                    (err) => {
                                        if (err) console.error('Error updating seller balance:', err);
                                        res.json({ success: true, message: 'Order confirmed! Funds have been released to the seller.' });
                                    }
                                );
                            });
                        });
                    } else {
                        res.json({ success: true, message: 'Order already confirmed (commission exists).' });
                    }
                });
            }
        );
    });
});
// Get orders that are being paid out in a withdrawal request
app.get('/api/admin/withdrawals/:id/orders', (req, res) => {
    const withdrawalId = req.params.id;

    db.query('SELECT seller_id, amount FROM seller_withdrawals WHERE id = ?', [withdrawalId], (err, withdrawal) => {
        if (err || withdrawal.length === 0) {
            return res.status(404).json({ success: false, message: 'Withdrawal not found' });
        }

        const sellerId = withdrawal[0].seller_id;
        const withdrawalAmount = parseFloat(withdrawal[0].amount);

        // Get pending commissions for this seller, oldest first
        db.query(
            `SELECT c.*, o.order_number, o.customer_name, o.customer_email, o.customer_phone, o.shipping_address, o.order_status, o.customer_confirmed
             FROM commissions c
             LEFT JOIN orders o ON c.order_number = o.order_number
             WHERE c.store_id = ? AND c.status = 'pending'
             ORDER BY c.created_at ASC`,
            [sellerId],
            (err, commissions) => {
                if (err) return res.status(500).json({ success: false, error: err.message });

                let remaining = withdrawalAmount;
                const includedCommissions = [];
                for (const comm of commissions) {
                    const commAmount = parseFloat(comm.commission_amount);
                    if (remaining <= 0) break;
                    if (commAmount <= remaining) {
                        includedCommissions.push(comm);
                        remaining -= commAmount;
                    } else break;
                }

                res.json({
                    success: true,
                    withdrawal: withdrawal[0],
                    orders: includedCommissions.map(c => ({
                        order_number: c.order_number,
                        customer_name: c.customer_name,
                        customer_email: c.customer_email,
                        customer_phone: c.customer_phone,
                        shipping_address: c.shipping_address,
                        order_status: c.order_status,
                        customer_confirmed: c.customer_confirmed === 1,
                        seller_earnings: c.seller_earnings
                    }))
                });
            }
        );
    });
});

// Get all images for a product (from product_images table)
app.get('/api/product-images/:productId', (req, res) => {
    const productId = req.params.productId;
    db.query(
        'SELECT image_url, image_description, sort_order FROM product_images WHERE product_id = ? ORDER BY sort_order ASC',
        [productId],
        (err, results) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, images: results });
        }
    );
});
// Update description for a specific image (by product_id and sort_order)
app.put('/api/product-image-description', (req, res) => {
    const { product_id, sort_order, image_description } = req.body;
    if (!product_id || !sort_order) {
        return res.status(400).json({ success: false, error: 'Missing product_id or sort_order' });
    }
    db.query(
        'UPDATE product_images SET image_description = ? WHERE product_id = ? AND sort_order = ?',
        [image_description || null, product_id, sort_order],
        (err, result) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, message: 'Description updated' });
        }
    );
});
// ============ REFUND SYSTEM ============

// Customer requests a refund
app.post('/api/orders/:orderNumber/request-refund', (req, res) => {
    const { orderNumber } = req.params;
    const { reason } = req.body;

    if (!reason || reason.trim() === '') {
        return res.status(400).json({ success: false, error: 'Reason is required' });
    }

    // Check if order exists, is delivered, not yet confirmed, and no refund request already
    db.query(
        `SELECT id, order_status, customer_confirmed, refund_requested, refund_status 
         FROM orders WHERE order_number = ?`,
        [orderNumber],
        (err, results) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            if (results.length === 0) return res.status(404).json({ success: false, error: 'Order not found' });

            const order = results[0];
            if (order.order_status !== 'delivered') {
                return res.status(400).json({ success: false, error: 'Refund can only be requested for delivered orders' });
            }
            if (order.customer_confirmed) {
                return res.status(400).json({ success: false, error: 'Order already confirmed. Contact support.' });
            }
            if (order.refund_requested || order.refund_status !== 'none') {
                return res.status(400).json({ success: false, error: 'Refund already requested for this order' });
            }

            // Create refund request
            db.query(
                `UPDATE orders SET 
                 refund_requested = TRUE, 
                 refund_status = 'pending',
                 refund_request_date = NOW(),
                 admin_refund_note = ? 
                 WHERE order_number = ?`,
                [reason, orderNumber],
                (updateErr) => {
                    if (updateErr) return res.status(500).json({ success: false, error: updateErr.message });
                    res.json({ success: true, message: 'Refund request submitted. Admin will review it shortly.' });
                }
            );
        }
    );
});

// Admin: get all refund requests (pending)
app.get('/api/admin/refund-requests', (req, res) => {
    db.query(
        `SELECT o.id, o.order_number, o.customer_name, o.customer_email, o.total_amount, 
                o.admin_refund_note AS reason, o.refund_request_date, o.refund_status,
                o.created_at AS order_date, o.delivered_date
         FROM orders o
         WHERE o.refund_status = 'pending'
         ORDER BY o.refund_request_date ASC`,
        (err, results) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, requests: results });
        }
    );
});

// Admin: approve or reject a refund request
app.put('/api/admin/refund-requests/:orderId', (req, res) => {
    const { orderId } = req.params;
    const { action, admin_note } = req.body; // action: 'approve' or 'reject'

    if (!['approve', 'reject'].includes(action)) {
        return res.status(400).json({ success: false, error: 'Invalid action' });
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    const orderStatus = action === 'approve' ? 'refunded' : 'delivered'; // if rejected, keep delivered

    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        // Update the order
        db.query(
            `UPDATE orders SET 
             refund_status = ?, 
             order_status = ?,
             admin_refund_note = CONCAT(IFNULL(admin_refund_note, ''), ' | Admin: ', ?)
             WHERE id = ? AND refund_status = 'pending'`,
            [newStatus, orderStatus, admin_note || '', orderId],
            (err, result) => {
                if (err || result.affectedRows === 0) {
                    return db.rollback(() => {
                        res.status(500).json({ success: false, error: err ? err.message : 'Order not found or not pending' });
                    });
                }

                // If approved, we must ensure no commission was created and seller balance is not touched.
                // In our flow, commission is only created after customer confirms, so nothing to revert.
                // However, we also need to delete any pending commission record if it accidentally exists.
                if (action === 'approve') {
                    db.query(`DELETE FROM commissions WHERE order_id = ?`, [orderId], (delErr) => {
                        if (delErr) console.error('Could not delete commission:', delErr);
                        // Optionally deduct from seller_balances if any was added (should not happen)
                        db.commit(commitErr => {
                            if (commitErr) return db.rollback(() => res.status(500).json({ success: false, error: commitErr.message }));
                            res.json({ success: true, message: 'Refund approved. Order marked as refunded.' });
                        });
                    });
                } else {
                    db.commit(commitErr => {
                        if (commitErr) return db.rollback(() => res.status(500).json({ success: false, error: commitErr.message }));
                        res.json({ success: true, message: 'Refund request rejected.' });
                    });
                }
            }
        );
    });
});

// Auto‑refund cron job (call this endpoint daily via a CRON job on Railway)
app.post('/api/cron/auto-refund', (req, res) => {
    // This should be protected with a secret key in production
    db.query(
        `UPDATE orders 
         SET refund_status = 'auto_refunded', 
             order_status = 'refunded',
             refund_requested = TRUE,
             refund_request_date = NOW(),
             admin_refund_note = CONCAT(IFNULL(admin_refund_note, ''), ' | Auto‑refunded after 14 days')
         WHERE order_status = 'delivered' 
           AND customer_confirmed = FALSE 
           AND refund_status = 'none'
           AND auto_refund_eligible_date <= NOW()`,
        (err, result) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, affected: result.affectedRows });
        }
    );
});
// ============ ORDER STATUS UPDATE (CUSTOMER CONFIRMATION NOT INCLUDED) ============
app.put('/api/orders/:orderNumber/status', (req, res) => {
    console.log('✅ ORDER STATUS UPDATE HIT - Order:', req.params.orderNumber);
    
    const orderNumber = req.params.orderNumber;
    const { order_status } = req.body;
    
    if (!order_status) {
        return res.status(400).json({ 
            success: false, 
            error: 'Order status is required' 
        });
    }
    
    // Update status and set delivered_date + auto_refund_eligible_date if status becomes 'delivered'
    db.query(
        `UPDATE orders SET 
         order_status = ?, 
         delivered_date = IF(? = 'delivered', NOW(), delivered_date),
         auto_refund_eligible_date = IF(? = 'delivered', DATE_ADD(NOW(), INTERVAL 14 DAY), auto_refund_eligible_date)
         WHERE order_number = ?`,
        [order_status, order_status, order_status, orderNumber],
        (err, result) => {
            if (err) {
                console.error('Error updating order status:', err);
                return res.status(500).json({ success: false, error: err.message });
            }
            
            if (result.affectedRows === 0) {
                return res.status(404).json({ 
                    success: false, 
                    error: 'Order not found' 
                });
            }
            
            // Do NOT create commission or release funds here
            res.json({ 
                success: true, 
                message: `Order status updated to ${order_status}. Funds will be released after customer confirms receipt.` 
            });
        }
    );
});
// ============ REFUND SYSTEM ENDPOINTS ============

// 1. Customer requests a refund
app.post('/api/orders/:orderNumber/request-refund', (req, res) => {
    console.log('✅ REFUND REQUEST HIT - Order:', req.params.orderNumber);
    
    const { orderNumber } = req.params;
    const { reason } = req.body;

    if (!reason || reason.trim() === '') {
        return res.status(400).json({ success: false, error: 'Reason is required' });
    }

    db.query(
        `SELECT id, order_status, customer_confirmed, refund_status 
         FROM orders WHERE order_number = ?`,
        [orderNumber],
        (err, results) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            if (results.length === 0) return res.status(404).json({ success: false, error: 'Order not found' });

            const order = results[0];
            if (order.order_status !== 'delivered') {
                return res.status(400).json({ success: false, error: 'Refund can only be requested for delivered orders' });
            }
            if (order.customer_confirmed) {
                return res.status(400).json({ success: false, error: 'Order already confirmed. Contact support.' });
            }
            if (order.refund_status !== 'none') {
                return res.status(400).json({ success: false, error: 'Refund already requested or processed' });
            }

            db.query(
                `UPDATE orders SET 
                 refund_requested = TRUE, 
                 refund_status = 'pending',
                 refund_request_date = NOW(),
                 admin_refund_note = ?
                 WHERE order_number = ?`,
                [reason, orderNumber],
                (updateErr) => {
                    if (updateErr) return res.status(500).json({ success: false, error: updateErr.message });
                    res.json({ success: true, message: 'Refund request submitted. Admin will review it.' });
                }
            );
        }
    );
});

// 2. Customer confirms receipt (releases payment to seller)
app.post('/api/orders/:orderNumber/confirm', (req, res) => {
    console.log('✅ CONFIRM RECEIPT HIT - Order:', req.params.orderNumber);
    
    const { orderNumber } = req.params;

    db.query(
        `SELECT id, store_id, total_amount, refund_status, customer_confirmed 
         FROM orders WHERE order_number = ?`,
        [orderNumber],
        (err, results) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            if (results.length === 0) return res.status(404).json({ success: false, error: 'Order not found' });

            const order = results[0];
            if (order.customer_confirmed) {
                return res.status(400).json({ success: false, error: 'Order already confirmed' });
            }
            if (order.refund_status !== 'none') {
                return res.status(400).json({ success: false, error: 'Refund request pending or approved. Cannot confirm.' });
            }

            db.beginTransaction(err => {
                if (err) return res.status(500).json({ success: false, error: err.message });

                db.query(`UPDATE orders SET customer_confirmed = TRUE, funds_released_at = NOW() WHERE id = ?`, [order.id], (err) => {
                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                    const commissionRate = 0.10;
                    const commissionAmount = order.total_amount * commissionRate;
                    const sellerEarnings = order.total_amount - commissionAmount;

                    db.query(
                        `INSERT INTO commissions (store_id, order_id, order_number, commission_amount, seller_earnings, status)
                         VALUES (?, ?, ?, ?, ?, 'paid')`,
                        [order.store_id, order.id, orderNumber, commissionAmount, sellerEarnings],
                        (err) => {
                            if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                            db.query(
                                `UPDATE seller_balances 
                                 SET total_earnings = total_earnings + ?, available_balance = available_balance + ?
                                 WHERE store_id = ?`,
                                [sellerEarnings, sellerEarnings, order.store_id],
                                (err) => {
                                    if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));

                                    db.commit(err => {
                                        if (err) return db.rollback(() => res.status(500).json({ success: false, error: err.message }));
                                        res.json({ success: true, message: 'Order confirmed, payment released to seller.' });
                                    });
                                }
                            );
                        }
                    );
                });
            });
        }
    );
});

// 3. Admin: get all pending refund requests
app.get('/api/admin/refund-requests', (req, res) => {
    console.log('✅ ADMIN REFUND REQUESTS GET HIT');
    
    db.query(
        `SELECT o.id, o.order_number, o.customer_name, o.customer_email, o.total_amount, 
                o.admin_refund_note AS reason, o.refund_request_date, o.refund_status,
                o.created_at AS order_date, o.delivered_date
         FROM orders o
         WHERE o.refund_status = 'pending'
         ORDER BY o.refund_request_date ASC`,
        (err, results) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, requests: results });
        }
    );
});

// 4. Admin: approve or reject refund request
app.put('/api/admin/refund-requests/:orderId', (req, res) => {
    console.log('✅ ADMIN REFUND PROCESS HIT - Order ID:', req.params.orderId);
    
    const { orderId } = req.params;
    const { action, admin_note } = req.body; // action: 'approve' or 'reject'

    if (!['approve', 'reject'].includes(action)) {
        return res.status(400).json({ success: false, error: 'Invalid action' });
    }

    const newStatus = action === 'approve' ? 'approved' : 'rejected';
    const orderStatus = action === 'approve' ? 'refunded' : 'delivered';

    db.beginTransaction(err => {
        if (err) return res.status(500).json({ success: false, error: err.message });

        db.query(
            `UPDATE orders SET 
             refund_status = ?, 
             order_status = ?,
             admin_refund_note = CONCAT(IFNULL(admin_refund_note, ''), ' | Admin: ', ?)
             WHERE id = ? AND refund_status = 'pending'`,
            [newStatus, orderStatus, admin_note || '', orderId],
            (err, result) => {
                if (err || result.affectedRows === 0) {
                    return db.rollback(() => {
                        res.status(500).json({ success: false, error: err ? err.message : 'Order not found or not pending' });
                    });
                }

                if (action === 'approve') {
                    // Delete any existing commission (should not exist, but safe)
                    db.query(`DELETE FROM commissions WHERE order_id = ?`, [orderId], (delErr) => {
                        if (delErr) console.error('Could not delete commission:', delErr);
                        db.commit(commitErr => {
                            if (commitErr) return db.rollback(() => res.status(500).json({ success: false, error: commitErr.message }));
                            res.json({ success: true, message: 'Refund approved. Order marked as refunded.' });
                        });
                    });
                } else {
                    db.commit(commitErr => {
                        if (commitErr) return db.rollback(() => res.status(500).json({ success: false, error: commitErr.message }));
                        res.json({ success: true, message: 'Refund request rejected.' });
                    });
                }
            }
        );
    });
});

// 5. Auto-refund cron job (protected with secret)
const CRON_SECRET = process.env.CRON_SECRET || 'your-super-secret-cron-key';
app.post('/api/cron/auto-refund', (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || authHeader !== `Bearer ${CRON_SECRET}`) {
        return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    db.query(
        `UPDATE orders 
         SET refund_status = 'auto_refunded', 
             order_status = 'refunded',
             refund_requested = TRUE,
             refund_request_date = NOW(),
             admin_refund_note = CONCAT(IFNULL(admin_refund_note, ''), ' | Auto‑refunded after 14 days')
         WHERE order_status = 'delivered' 
           AND customer_confirmed = FALSE 
           AND refund_status = 'none'
           AND auto_refund_eligible_date <= NOW()`,
        (err, result) => {
            if (err) return res.status(500).json({ success: false, error: err.message });
            res.json({ success: true, affected: result.affectedRows });
        }
    );
});
// ============ 404 HANDLER ============
app.use((req, res) => {
    console.log('❌ 404 Not Found:', req.method, req.path);
    res.status(404).json({
        success: false,
        message: 'Route not found',
        path: req.path,
        method: req.method,
        timestamp: new Date().toISOString()
    });
});

// ============ ERROR HANDLER ============
app.use((err, req, res, next) => {
    console.error('❌ Server error:', err);
    res.status(500).json({
        success: false,
        message: 'Internal server error',
        error: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
});

// ============ START SERVER ============
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log('\n' + '='.repeat(50));
    console.log(`✅ SERVER STARTED SUCCESSFULLY`);
    console.log('='.repeat(50));
    console.log(`📌 Port: ${PORT}`);
    console.log(`📍 URL: http://localhost:${PORT}`);
    console.log('='.repeat(50));
    console.log(`\n📋 AVAILABLE ENDPOINTS:`);
    console.log('='.repeat(50));
    console.log(`🧪 Test:          http://localhost:${PORT}/api/test`);
    console.log(`⚙️ Settings:       http://localhost:${PORT}/api/seller/settings/1`);
    console.log(`💰 Balance:        http://localhost:${PORT}/api/seller/balance/1`);
    console.log(`📦 Seller Products: http://localhost:${PORT}/api/seller/products/1`);
    console.log(`📋 Seller Orders:   http://localhost:${PORT}/api/seller/orders/1`);
    console.log(`💳 Payment Acc:     http://localhost:${PORT}/api/seller/payment-accounts/1`);
    console.log(`📤 Withdrawals:     http://localhost:${PORT}/api/seller/withdrawals/1`);
    console.log(`📦 Public Products: http://localhost:${PORT}/api/products`);
    console.log(`🔍 Single Product:  http://localhost:${PORT}/api/products/1`);
    console.log(`🏷️ Categories:      http://localhost:${PORT}/api/categories`);
    console.log(`🏷️ Single Category: http://localhost:${PORT}/api/categories/21`);
    console.log('='.repeat(50) + '\n');
});
