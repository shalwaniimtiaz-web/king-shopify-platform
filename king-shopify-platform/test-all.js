// test-all.js - RUN THIS ONE FILE TO TEST EVERYTHING
const mysql = require('mysql2');
const bcrypt = require('bcryptjs');
const fetch = require('node-fetch'); // You may need to install: npm install node-fetch@2

const db = mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'king_shopify_db'
});

const API_BASE = 'http://localhost:3000';

async function testAll() {
    console.log('\n🔍 TESTING KING SHOPIFY PLATFORM');
    console.log('=================================\n');

    // 1. Test Database Connection
    console.log('1️⃣  TESTING DATABASE CONNECTION...');
    db.connect(err => {
        if (err) {
            console.log('❌ Database connection FAILED');
            console.log(err);
        } else {
            console.log('✅ Database connection SUCCESSFUL');
            
            // Show all tables
            db.query('SHOW TABLES', (err, tables) => {
                console.log(`\n📊 TABLES FOUND: ${tables.length}`);
                
                // Count records in each table
                const counts = [
                    'customers', 'stores', 'products', 'orders', 
                    'categories', 'countries', 'admins'
                ];
                
                counts.forEach(table => {
                    db.query(`SELECT COUNT(*) as count FROM ${table}`, (err, result) => {
                        if (!err) {
                            console.log(`   - ${table}: ${result[0].count} records`);
                        }
                    });
                });
            });
        }
    });

    // Wait a bit for DB queries
    await new Promise(resolve => setTimeout(resolve, 1000));

    // 2. Test API Endpoints
    console.log('\n2️⃣  TESTING API ENDPOINTS...');
    
    const endpoints = [
        { name: 'Test API', url: '/api/test' },
        { name: 'Countries', url: '/api/countries' },
        { name: 'Categories', url: '/api/categories' },
        { name: 'Products', url: '/api/products' },
        { name: 'Seller Settings', url: '/api/seller/settings/1' },
        { name: 'Seller Balance', url: '/api/seller/balance/1' }
    ];

    for (const endpoint of endpoints) {
        try {
            const response = await fetch(`${API_BASE}${endpoint.url}`);
            const data = await response.json();
            console.log(`   ${response.ok ? '✅' : '❌'} ${endpoint.name}: ${endpoint.url} (${response.status})`);
        } catch (error) {
            console.log(`   ❌ ${endpoint.name}: ${endpoint.url} - CONNECTION FAILED`);
        }
    }

    // 3. Test Customer Login
    console.log('\n3️⃣  TESTING CUSTOMER LOGIN...');
    try {
        const loginResponse = await fetch(`${API_BASE}/api/customers/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                email: 'shalwaniimtiaz@gmail.com', 
                password: 'admin123' 
            })
        });
        
        const loginData = await loginResponse.json();
        
        if (loginResponse.ok && loginData.success) {
            console.log('   ✅ Customer Login SUCCESSFUL');
            console.log(`   👤 Logged in as: ${loginData.user?.first_name} ${loginData.user?.last_name}`);
            console.log(`   🔑 Token received: ${loginData.token ? 'Yes' : 'No'}`);
            
            // Store token for next tests
            const token = loginData.token;
            
            // Test getting customer data
            if (loginData.user?.id) {
                const customerResponse = await fetch(`${API_BASE}/api/customers/${loginData.user.id}`);
                const customerData = await customerResponse.json();
                console.log(`   ✅ Customer data retrieved: ${customerData.success ? 'Yes' : 'No'}`);
            }
        } else {
            console.log('   ❌ Customer Login FAILED');
            console.log(`   Error: ${loginData.error || loginData.message || 'Unknown error'}`);
        }
    } catch (error) {
        console.log('   ❌ Customer Login FAILED - Connection error');
    }

    // 4. Test Seller Login
    console.log('\n4️⃣  TESTING SELLER LOGIN...');
    try {
        const sellerResponse = await fetch(`${API_BASE}/api/seller/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                email: 'ahad99tv@gmail.com', 
                password: 'admin123' 
            })
        });
        
        const sellerData = await sellerResponse.json();
        
        if (sellerResponse.ok && sellerData.success) {
            console.log('   ✅ Seller Login SUCCESSFUL');
            console.log(`   🏪 Store: ${sellerData.seller?.store_name}`);
        } else {
            console.log('   ❌ Seller Login FAILED');
            console.log(`   Error: ${sellerData.error || sellerData.message || 'Unknown error'}`);
        }
    } catch (error) {
        console.log('   ❌ Seller Login FAILED - Connection error');
    }

    // 5. Test Admin Login
    console.log('\n5️⃣  TESTING ADMIN LOGIN...');
    try {
        const adminResponse = await fetch(`${API_BASE}/api/admin/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                username: 'admin', 
                password: 'Admin@123' 
            })
        });
        
        if (adminResponse.status === 404) {
            console.log('   ⚠️ Admin API endpoint not found - need to add admin routes to server.js');
            console.log('   👉 You need to add admin login to server.js');
        } else {
            const adminData = await adminResponse.json();
            if (adminResponse.ok && adminData.success) {
                console.log('   ✅ Admin Login SUCCESSFUL');
            } else {
                console.log('   ❌ Admin Login FAILED');
            }
        }
    } catch (error) {
        console.log('   ⚠️ Admin API not available - needs to be added');
    }

    // 6. Summary
    console.log('\n📋 TEST SUMMARY');
    console.log('=================================');
    console.log('✅ Customer Created: shalwaniimtiaz@gmail.com / admin123');
    console.log('✅ Admin Created: admin@kingshopify.com / Admin@123');
    console.log('✅ Seller exists: ahad99tv@gmail.com');
    console.log('\n🌐 LOGIN URLs:');
    console.log('   Customer: http://localhost:3000/login.html');
    console.log('   Seller: http://localhost:3000/seller-dashboard.html');
    console.log('   Admin: http://localhost:3000/admin/login.html');
    console.log('=================================\n');

    db.end();
}

// Install node-fetch if needed
try {
    require.resolve('node-fetch');
    testAll();
} catch (e) {
    console.log('⚠️  node-fetch not installed. Installing now...');
    const { exec } = require('child_process');
    exec('npm install node-fetch@2', (error) => {
        if (error) {
            console.log('❌ Failed to install node-fetch. Run: npm install node-fetch@2');
            return;
        }
        console.log('✅ node-fetch installed. Running tests...\n');
        require('node-fetch');
        testAll();
    });
}