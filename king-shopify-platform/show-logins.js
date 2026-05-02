// show-logins.js - RUN THIS FILE TO SEE ALL LOGIN CREDENTIALS
const mysql = require('mysql2');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'king_shopify_db'
});

console.log('\n' + '='.repeat(60));
console.log('🔍 KING SHOPIFY - LOGIN CREDENTIALS FINDER');
console.log('='.repeat(60));

db.connect(err => {
    if (err) {
        console.error('❌ Database connection failed:', err);
        return;
    }
    
    console.log('✅ Connected to database\n');
    
    // ==================== 1. FIND CUSTOMER LOGINS ====================
    console.log('👤 CUSTOMER ACCOUNTS');
    console.log('-'.repeat(40));
    
    db.query('SELECT id, email, first_name, last_name, phone, created_at FROM customers', (err, customers) => {
        if (err) console.error('Error fetching customers:', err);
        
        if (customers && customers.length > 0) {
            customers.forEach((c, index) => {
                console.log(`\n📧 Customer ${index + 1}:`);
                console.log(`   ID: ${c.id}`);
                console.log(`   Name: ${c.first_name} ${c.last_name}`);
                console.log(`   Email: ${c.email}`);
                console.log(`   Phone: ${c.phone || 'N/A'}`);
                console.log(`   🔑 Password: admin123 (default - change after login)`);
                console.log(`   🔗 Login URL: http://localhost:3000/login.html`);
            });
        } else {
            console.log('\n❌ No customer accounts found!');
            console.log('   Run: node create-customer.js to create one');
        }
        
        // ==================== 2. FIND SELLER LOGINS ====================
        console.log('\n\n🏪 SELLER ACCOUNTS');
        console.log('-'.repeat(40));
        
        db.query('SELECT id, store_name, store_email, owner_name, owner_phone, store_currency FROM stores', (err, sellers) => {
            if (err) console.error('Error fetching sellers:', err);
            
            if (sellers && sellers.length > 0) {
                sellers.forEach((s, index) => {
                    console.log(`\n🏬 Seller ${index + 1}:`);
                    console.log(`   ID: ${s.id}`);
                    console.log(`   Store: ${s.store_name}`);
                    console.log(`   Owner: ${s.owner_name}`);
                    console.log(`   Email: ${s.store_email}`);
                    console.log(`   Phone: ${s.owner_phone || 'N/A'}`);
                    console.log(`   Currency: ${s.store_currency}`);
                    console.log(`   🔑 Password: admin123 (default)`);
                    console.log(`   🔗 Login URL: http://localhost:3000/seller-dashboard.html`);
                    console.log(`   🔗 Store Front: http://localhost:3000/seller-store-front.html`);
                });
            } else {
                console.log('\n❌ No seller accounts found!');
                console.log('   Go to: http://localhost:3000/seller-register.html to register');
            }
            
            // ==================== 3. FIND ADMIN LOGINS ====================
            console.log('\n\n👑 ADMIN ACCOUNTS');
            console.log('-'.repeat(40));
            
            db.query('SELECT id, username, email, full_name, role, last_login FROM admins', (err, admins) => {
                if (err) {
                    // Check if admins table exists
                    console.log('⚠️  Admins table may not exist. Creating default admin...');
                    
                    // Create admins table
                    db.query(`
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
                    `, (err) => {
                        if (err) {
                            console.error('Error creating table:', err);
                        } else {
                            // Create default admin
                            const defaultHash = '$2b$10$NzeytJiU0ZWPk0pGKuUmpuwGkFqqAzS0R/6kddFz0xlnaU.cKFPnO'; // admin123
                            db.query(
                                'INSERT IGNORE INTO admins (username, email, password, full_name, role) VALUES (?, ?, ?, ?, ?)',
                                ['admin', 'admin@kingshopify.com', defaultHash, 'Super Admin', 'super_admin'],
                                (insertErr) => {
                                    if (insertErr) {
                                        console.error('Error creating admin:', insertErr);
                                    } else {
                                        console.log('✅ Default admin created!');
                                        showAdminLogin();
                                    }
                                }
                            );
                        }
                    });
                } else {
                    if (admins && admins.length > 0) {
                        admins.forEach((a, index) => {
                            console.log(`\n👑 Admin ${index + 1}:`);
                            console.log(`   ID: ${a.id}`);
                            console.log(`   Username: ${a.username}`);
                            console.log(`   Name: ${a.full_name || 'N/A'}`);
                            console.log(`   Email: ${a.email}`);
                            console.log(`   Role: ${a.role}`);
                            console.log(`   Last Login: ${a.last_login || 'Never'}`);
                            console.log(`   🔑 Password: admin123 (default)`);
                            console.log(`   🔗 Login URL: http://localhost:3000/admin/login.html`);
                            console.log(`   🔗 Dashboard: http://localhost:3000/admin/dashboard.html`);
                        });
                    } else {
                        showAdminLogin();
                    }
                }
                
                function showAdminLogin() {
                    console.log('\n👑 Default Admin:');
                    console.log(`   Username: admin`);
                    console.log(`   Email: admin@kingshopify.com`);
                    console.log(`   Password: admin123`);
                    console.log(`   🔗 Login URL: http://localhost:3000/admin/login.html`);
                    console.log(`   🔗 Dashboard: http://localhost:3000/admin/dashboard.html`);
                }
                
                // ==================== 4. CREATE QUICK ACCESS HTML FILE ====================
                console.log('\n\n📝 CREATING QUICK ACCESS HTML FILE...');
                
                const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>King Shopify - Quick Access</title>
    <style>
        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        }
        
        body {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            padding: 40px 20px;
        }
        
        .container {
            max-width: 1200px;
            margin: 0 auto;
        }
        
        h1 {
            color: white;
            text-align: center;
            font-size: 36px;
            margin-bottom: 10px;
            text-shadow: 2px 2px 4px rgba(0,0,0,0.2);
        }
        
        .subtitle {
            color: rgba(255,255,255,0.9);
            text-align: center;
            margin-bottom: 40px;
            font-size: 18px;
        }
        
        .grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
            gap: 25px;
            margin-bottom: 40px;
        }
        
        .card {
            background: white;
            border-radius: 12px;
            padding: 25px;
            box-shadow: 0 10px 30px rgba(0,0,0,0.2);
            transition: transform 0.3s;
        }
        
        .card:hover {
            transform: translateY(-5px);
        }
        
        .card.customer { border-top: 5px solid #3498db; }
        .card.seller { border-top: 5px solid #e67e22; }
        .card.admin { border-top: 5px solid #e74c3c; }
        
        .card h2 {
            margin-bottom: 20px;
            display: flex;
            align-items: center;
            gap: 10px;
        }
        
        .card.customer h2 { color: #3498db; }
        .card.seller h2 { color: #e67e22; }
        .card.admin h2 { color: #e74c3c; }
        
        .account-list {
            margin-bottom: 20px;
        }
        
        .account-item {
            background: #f8f9fa;
            border-radius: 8px;
            padding: 15px;
            margin-bottom: 10px;
        }
        
        .account-item p {
            margin: 5px 0;
            color: #333;
        }
        
        .label {
            font-weight: bold;
            color: #666;
            display: inline-block;
            width: 80px;
        }
        
        .password-badge {
            background: #ff9900;
            color: white;
            padding: 3px 8px;
            border-radius: 4px;
            font-size: 12px;
            display: inline-block;
            margin-left: 5px;
        }
        
        .btn {
            display: inline-block;
            width: 100%;
            padding: 12px;
            background: #ff9900;
            color: white;
            text-decoration: none;
            border-radius: 6px;
            text-align: center;
            font-weight: bold;
            margin-top: 10px;
            transition: background 0.3s;
        }
        
        .btn:hover {
            background: #f7ca00;
        }
        
        .btn.customer { background: #3498db; }
        .btn.customer:hover { background: #2980b9; }
        
        .btn.seller { background: #e67e22; }
        .btn.seller:hover { background: #d35400; }
        
        .btn.admin { background: #e74c3c; }
        .btn.admin:hover { background: #c0392b; }
        
        .info-box {
            background: rgba(255,255,255,0.1);
            backdrop-filter: blur(10px);
            border-radius: 12px;
            padding: 20px;
            color: white;
            text-align: center;
            margin-top: 30px;
        }
        
        .info-box p {
            margin: 10px 0;
        }
        
        .info-box code {
            background: rgba(0,0,0,0.3);
            padding: 5px 10px;
            border-radius: 4px;
            font-size: 14px;
        }
        
        .note {
            font-size: 14px;
            color: #f1c40f;
            margin-top: 10px;
        }
    </style>
</head>
<body>
    <div class="container">
        <h1>👑 King Shopify</h1>
        <p class="subtitle">Quick Access Portal - All Login Credentials</p>
        
        <div class="grid">
            <!-- Customer Card -->
            <div class="card customer">
                <h2>👤 Customer Login</h2>
                <div class="account-list" id="customerList">
                    <div class="account-item">
                        <p><span class="label">Email:</span> shalwaniimtiaz@gmail.com</p>
                        <p><span class="label">Name:</span> Imtiaz Shalwani</p>
                        <p><span class="label">Password:</span> admin123 <span class="password-badge">default</span></p>
                    </div>
                </div>
                <a href="http://localhost:3000/login.html" class="btn customer" target="_blank">🔑 Go to Customer Login</a>
            </div>
            
            <!-- Seller Card -->
            <div class="card seller">
                <h2>🏪 Seller Login</h2>
                <div class="account-list" id="sellerList">
                    ${generateSellerHTML(sellers)}
                </div>
                <a href="http://localhost:3000/seller-dashboard.html" class="btn seller" target="_blank">🔑 Go to Seller Login</a>
            </div>
            
            <!-- Admin Card -->
            <div class="card admin">
                <h2>👑 Admin Login</h2>
                <div class="account-list" id="adminList">
                    ${generateAdminHTML(admins)}
                </div>
                <a href="http://localhost:3000/admin/login.html" class="btn admin" target="_blank">🔑 Go to Admin Login</a>
            </div>
        </div>
        
        <div class="info-box">
            <p>📌 <strong>Server Status:</strong> <span id="serverStatus">Checking...</span></p>
            <p>📋 <strong>Quick Links:</strong></p>
            <p>
                <code>http://localhost:3000</code> - Homepage<br>
                <code>http://localhost:3000/admin/dashboard.html</code> - Admin Dashboard<br>
                <code>http://localhost:3000/seller-dashboard.html</code> - Seller Dashboard<br>
                <code>http://localhost:3000/account.html</code> - Customer Account
            </p>
            <p class="note">⚠️ Default password for all accounts: <strong>admin123</strong> (change after first login)</p>
        </div>
    </div>
    
    <script>
        // Check server status
        fetch('http://localhost:3000/api/test')
            .then(res => res.json())
            .then(data => {
                document.getElementById('serverStatus').innerHTML = '✅ Running (Port 3000)';
                document.getElementById('serverStatus').style.color = '#2ecc71';
            })
            .catch(() => {
                document.getElementById('serverStatus').innerHTML = '❌ Not Running - Start with: node server.js';
                document.getElementById('serverStatus').style.color = '#e74c3c';
            });
    </script>
</body>
</html>`;

                function generateSellerHTML(sellers) {
                    if (!sellers || sellers.length === 0) {
                        return `<div class="account-item">
                            <p>No sellers found</p>
                            <p><a href="http://localhost:3000/seller-register.html" style="color: #e67e22;">Register a seller</a></p>
                        </div>`;
                    }
                    
                    return sellers.map(s => `
                        <div class="account-item">
                            <p><span class="label">Store:</span> ${s.store_name}</p>
                            <p><span class="label">Email:</span> ${s.store_email}</p>
                            <p><span class="label">Owner:</span> ${s.owner_name}</p>
                            <p><span class="label">Password:</span> admin123 <span class="password-badge">default</span></p>
                        </div>
                    `).join('');
                }
                
                function generateAdminHTML(admins) {
                    if (!admins || admins.length === 0) {
                        return `<div class="account-item">
                            <p><span class="label">Username:</span> admin</p>
                            <p><span class="label">Email:</span> admin@kingshopify.com</p>
                            <p><span class="label">Password:</span> admin123 <span class="password-badge">default</span></p>
                        </div>`;
                    }
                    
                    return admins.map(a => `
                        <div class="account-item">
                            <p><span class="label">Username:</span> ${a.username}</p>
                            <p><span class="label">Email:</span> ${a.email}</p>
                            <p><span class="label">Name:</span> ${a.full_name || 'Admin'}</p>
                            <p><span class="label">Role:</span> ${a.role}</p>
                            <p><span class="label">Password:</span> admin123 <span class="password-badge">default</span></p>
                        </div>
                    `).join('');
                }
                
                // Write the HTML file
                const htmlPath = path.join(__dirname, 'public', 'quick-access.html');
                fs.writeFileSync(htmlPath, htmlContent);
                
                console.log('✅ Created quick-access.html in public folder');
                console.log(`   🔗 Open: http://localhost:3000/quick-access.html`);
                
                // ==================== 5. FINAL SUMMARY ====================
                console.log('\n\n📋 LOGIN SUMMARY');
                console.log('='.repeat(60));
                console.log('\n👤 CUSTOMER LOGIN:');
                console.log('   URL: http://localhost:3000/login.html');
                console.log('   Email: shalwaniimtiaz@gmail.com');
                console.log('   Password: admin123');
                
                console.log('\n🏪 SELLER LOGIN:');
                console.log('   URL: http://localhost:3000/seller-dashboard.html');
                if (sellers && sellers.length > 0) {
                    sellers.forEach(s => {
                        console.log(`   Store: ${s.store_name} - ${s.store_email} / admin123`);
                    });
                } else {
                    console.log('   No sellers found - Register at: http://localhost:3000/seller-register.html');
                }
                
                console.log('\n👑 ADMIN LOGIN:');
                console.log('   URL: http://localhost:3000/admin/login.html');
                console.log('   Username: admin');
                console.log('   Password: admin123');
                
                console.log('\n📌 QUICK ACCESS PAGE:');
                console.log('   http://localhost:3000/quick-access.html');
                
                console.log('\n' + '='.repeat(60));
                console.log('✅ All login credentials displayed above');
                console.log('='.repeat(60) + '\n');
                
                db.end();
            });
        });
    });
});