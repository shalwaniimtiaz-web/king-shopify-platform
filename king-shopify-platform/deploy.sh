#!/bin/bash

# ----------------------------------------
# King Shopify One-Click Deploy Script
# For Ubuntu 22.04 LTS
# ----------------------------------------

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo -e "${GREEN}========================================${NC}"
echo -e "${GREEN}King Shopify Deployment Script${NC}"
echo -e "${GREEN}========================================${NC}"

# --- Get user inputs ---
read -p "Enter your domain name (e.g., example.com) or leave blank for IP: " DOMAIN
read -sp "Set a strong MySQL root password: " MYSQL_ROOT_PASS
echo
read -p "Create a MySQL database name (default: king_shopify_db): " DB_NAME
DB_NAME=${DB_NAME:-king_shopify_db}
read -p "Create a MySQL username (default: shopify_user): " DB_USER
DB_USER=${DB_USER:-shopify_user}
read -sp "Set a password for MySQL user ${DB_USER}: " DB_PASS
echo
read -p "Path to your project code (default: /var/www/king-shopify-platform): " PROJECT_PATH
PROJECT_PATH=${PROJECT_PATH:-/var/www/king-shopify-platform}
read -p "Path to your database .sql dump file (default: ${PROJECT_PATH}/king_shopify_db.sql): " SQL_DUMP
SQL_DUMP=${SQL_DUMP:-${PROJECT_PATH}/king_shopify_db.sql}
read -p "Your JWT secret (random long string, press Enter to generate): " JWT_SECRET
if [ -z "$JWT_SECRET" ]; then
    JWT_SECRET=$(openssl rand -base64 32)
    echo -e "${YELLOW}Generated JWT secret: ${JWT_SECRET}${NC}"
fi

echo -e "\n${YELLOW}Starting deployment...${NC}\n"

# --- Update system ---
apt update && apt upgrade -y

# --- Install Node.js 18 ---
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt install -y nodejs

# --- Install MySQL, Nginx, PM2, Git, Certbot ---
apt install -y mysql-server nginx git certbot python3-certbot-nginx

# --- Secure MySQL installation (auto) ---
mysql <<EOF
ALTER USER 'root'@'localhost' IDENTIFIED WITH mysql_native_password BY '${MYSQL_ROOT_PASS}';
DELETE FROM mysql.user WHERE User='';
DELETE FROM mysql.user WHERE User='root' AND Host NOT IN ('localhost', '127.0.0.1', '::1');
DROP DATABASE IF EXISTS test;
DELETE FROM mysql.db WHERE Db='test' OR Db='test\\_%';
FLUSH PRIVILEGES;
EOF

# --- Create application database and user ---
mysql -u root -p${MYSQL_ROOT_PASS} <<EOF
CREATE DATABASE IF NOT EXISTS ${DB_NAME};
CREATE USER IF NOT EXISTS '${DB_USER}'@'localhost' IDENTIFIED BY '${DB_PASS}';
GRANT ALL PRIVILEGES ON ${DB_NAME}.* TO '${DB_USER}'@'localhost';
FLUSH PRIVILEGES;
EOF

# --- Import database dump ---
if [ -f "$SQL_DUMP" ]; then
    mysql -u ${DB_USER} -p${DB_PASS} ${DB_NAME} < "$SQL_DUMP"
    echo -e "${GREEN}Database imported successfully.${NC}"
else
    echo -e "${RED}SQL dump not found at ${SQL_DUMP}. Please place it and re-run.${NC}"
    exit 1
fi

# --- Set up project directory ---
mkdir -p ${PROJECT_PATH}
cd ${PROJECT_PATH}

# --- If the directory is empty, you can clone from Git (modify URL) ---
# Uncomment the next line if you use Git and have your repo ready
# git clone https://github.com/yourusername/king-shopify.git .

# --- Create .env file ---
cat > .env <<EOF
DB_HOST=localhost
DB_USER=${DB_USER}
DB_PASSWORD=${DB_PASS}
DB_NAME=${DB_NAME}
JWT_SECRET=${JWT_SECRET}
PORT=3000
EOF

# --- Install Node dependencies ---
npm install

# --- Install PM2 and start the app ---
npm install -g pm2
pm2 start server.js --name king-shopify
pm2 save
pm2 startup | tail -n 1 | bash

# --- Configure Nginx ---
if [ -z "$DOMAIN" ]; then
    # Use server IP
    IP_ADDR=$(curl -s ifconfig.me)
    cat > /etc/nginx/sites-available/king-shopify <<EOF
server {
    listen 80;
    server_name ${IP_ADDR};

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF
    DOMAIN=$IP_ADDR
else
    cat > /etc/nginx/sites-available/king-shopify <<EOF
server {
    listen 80;
    server_name ${DOMAIN};

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
    }
}
EOF
fi

ln -sf /etc/nginx/sites-available/king-shopify /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl restart nginx

# --- Optional: Install SSL certificate ---
if [ ! -z "$DOMAIN" ] && [ "$DOMAIN" != "$IP_ADDR" ]; then
    echo -e "${YELLOW}Do you want to install a free SSL certificate (Let's Encrypt)? (y/n)${NC}"
    read -r INSTALL_SSL
    if [[ "$INSTALL_SSL" =~ ^[Yy]$ ]]; then
        certbot --nginx -d ${DOMAIN} --non-interactive --agree-tos --email admin@${DOMAIN}
        echo -e "${GREEN}SSL installed. Your site will now use HTTPS.${NC}"
    fi
fi

# --- Final message ---
echo -e "\n${GREEN}========================================${NC}"
echo -e "${GREEN}Deployment completed successfully!${NC}"
echo -e "${GREEN}========================================${NC}"
echo -e "Your site is live at: http://${DOMAIN}"
if [ ! -z "$DOMAIN" ] && [ "$DOMAIN" != "$IP_ADDR" ] && [[ "$INSTALL_SSL" =~ ^[Yy]$ ]]; then
    echo -e "HTTPS available at: https://${DOMAIN}"
fi
echo -e "Check PM2 status: ${YELLOW}pm2 status${NC}"
echo -e "View logs: ${YELLOW}pm2 logs king-shopify${NC}"