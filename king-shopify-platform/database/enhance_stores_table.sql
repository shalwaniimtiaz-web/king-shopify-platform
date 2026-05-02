-- Add profit sharing columns to stores table
ALTER TABLE stores 
ADD COLUMN commission_rate DECIMAL(5,2) DEFAULT 10.00 AFTER store_currency,
ADD COLUMN country_id INT AFTER store_currency,
ADD COLUMN stripe_account_id VARCHAR(255) AFTER commission_rate,
ADD COLUMN total_earnings DECIMAL(10,2) DEFAULT 0.00 AFTER stripe_account_id,
ADD COLUMN available_balance DECIMAL(10,2) DEFAULT 0.00 AFTER total_earnings,
ADD COLUMN withdrawal_method ENUM('bank', 'paypal', 'stripe') DEFAULT 'stripe' AFTER available_balance,
ADD COLUMN bank_details TEXT AFTER withdrawal_method,
ADD COLUMN status ENUM('pending', 'active', 'suspended') DEFAULT 'pending' AFTER is_active,
ADD FOREIGN KEY (country_id) REFERENCES countries(id) ON DELETE SET NULL;