# Panduan Deployment — Kopi Hari Ini POS

Dokumen ini berisi langkah deployment untuk **cPanel Shared Hosting**, **VPS Ubuntu + Nginx**, serta pengaturan **Docker Compose** dan **backup otomatis**.

---

## 1. Persiapan Build Produksi (Monolith Satu Domain)

Frontend di-build menjadi aset statis lalu disalin ke `backend/public/` agar satu domain melayani API (`/api/*`) sekaligus SPA React Router.

```bash
cd frontend
npm ci
npm run build
cp -r dist/* ../backend/public/
```

Atau jalankan script otomatis dari root repositori:

```bash
bash deploy.sh
```

---

## 2. Deployment ke cPanel Shared Hosting

Banyak paket shared hosting mengarahkan domain ke folder `public_html/`. Pisahkan core Laravel di luar `public_html/` demi keamanan `.env`.

### Langkah 1: Unggah Kode
1. Buat folder `kopihariini-app/` di direktori home (`/home/<user>/kopihariini-app/`).
2. Unggah seluruh isi `backend/` ke `/home/<user>/kopihariini-app/`.
3. Salin isi `frontend/dist/` dan `backend/public/` (kecuali `index.php` yang disesuaikan) ke `/home/<user>/public_html/`.

### Langkah 2: Sesuaikan `public_html/index.php`
Ubah path autoloader dan bootstrap di `/home/<user>/public_html/index.php` agar menunjuk ke folder aplikasi di luar `public_html`:

```php
<?php

use Illuminate\Http\Request;

define('LARAVEL_START', microtime(true));

if (file_exists($maintenance = __DIR__.'/../kopihariini-app/storage/framework/maintenance.php')) {
    require $maintenance;
}

require __DIR__.'/../kopihariini-app/vendor/autoload.php';

(require_once __DIR__.'/../kopihariini-app/bootstrap/app.php')
    ->handleRequest(Request::capture());
```

### Langkah 3: Konfigurasi `.htaccess` di `public_html/.htaccess`
Pastikan HTTPS aktif dan semua route SPA diteruskan ke `index.php`:

```apache
<IfModule mod_rewrite.c>
    RewriteEngine On

    # Paksa HTTPS
    RewriteCond %{HTTPS} !=on
    RewriteRule ^ https://%{HTTP_HOST}%{REQUEST_URI} [L,R=301]

    # Teruskan header Authorization untuk Sanctum Bearer token
    RewriteCond %{HTTP:Authorization} .
    RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]

    # Aset statis langsung dilayani, selain itu arahkan ke Laravel (API + SPA fallback)
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteRule ^ index.php [L]
</IfModule>
```

### Langkah 4: Konfigurasi `.env` & Inisialisasi Database
Di `/home/<user>/kopihariini-app/.env`:

```env
APP_ENV=production
APP_DEBUG=false
APP_URL=https://kopihariini.com
APP_TIMEZONE=Asia/Jakarta
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE=kopihariini_pos
DB_USERNAME=<db_user>
DB_PASSWORD=<db_password>
SESSION_SECURE_COOKIE=true
SANCTUM_STATEFUL_DOMAINS=kopihariini.com
CACHE_STORE=file
QUEUE_CONNECTION=database
```

Jalankan perintah berikut melalui Terminal cPanel / SSH:

```bash
cd ~/kopihariini-app
composer install --no-dev --optimize-autoloader
php artisan key:generate --force
php artisan migrate --force
php artisan db:seed --class=ProductionSeeder
php artisan config:cache
php artisan route:cache
php artisan view:cache
```

---

## 3. Deployment ke VPS Ubuntu + Nginx

```bash
# 1. Install dependencies sistem
sudo apt update && sudo apt install -y nginx mysql-server php8.3-fpm php8.3-mysql php8.3-mbstring php8.3-xml php8.3-curl php8.3-zip php8.3-bcmath composer nodejs npm

# 2. Siapkan database MySQL
sudo mysql -e "CREATE DATABASE kopihariini_pos CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
sudo mysql -e "CREATE USER 'kopihariini'@'127.0.0.1' IDENTIFIED BY 'GANTI_PASSWORD_KUAT';"
sudo mysql -e "GRANT ALL PRIVILEGES ON kopihariini_pos.* TO 'kopihariini'@'127.0.0.1'; FLUSH PRIVILEGES;"

# 3. Clone & build aplikasi
cd /var/www/kopi-hari-ini-pos
cp .env.example backend/.env
# Edit backend/.env untuk produksi
bash deploy.sh
cd backend && php artisan db:seed --class=ProductionSeeder
sudo chown -R www-data:www-data /var/www/kopi-hari-ini-pos/backend/storage /var/www/kopi-hari-ini-pos/backend/bootstrap/cache
```

Contoh server block `/etc/nginx/sites-available/kopihariini.conf`:

```nginx
server {
    listen 80;
    server_name kopihariini.com www.kopihariini.com;
    root /var/www/kopi-hari-ini-pos/backend/public;

    index index.php index.html;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location ~ \.php$ {
        fastcgi_pass unix:/run/php/php8.3-fpm.sock;
        fastcgi_param SCRIPT_FILENAME $realpath_root$fastcgi_script_name;
        include fastcgi_params;
    }

    location ~ /\.(?!well-known).* {
        deny all;
    }
}
```

Aktifkan site dan pasang SSL Certbot:

```bash
sudo ln -s /etc/nginx/sites-available/kopihariini.conf /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d kopihariini.com -d www.kopihariini.com
```

---

## 4. Backup Harian Otomatis

Perintah `php artisan backup:db` mengekspor database ke `storage/backups/` dan otomatis menyimpan 7 salinan terbaru.

Tambahkan cron job harian (pukul 02:00 WIB) lewat `crontab -e`:

```cron
0 2 * * * cd /var/www/kopi-hari-ini-pos/backend && php artisan backup:db >> /var/www/kopi-hari-ini-pos/backend/storage/logs/backup.log 2>&1
```

---

## 5. Checklist Verifikasi Akhir Pasca-Deploy

1. HTTPS aktif (`https://kopihariini.com`) dan `APP_DEBUG=false`.
2. Login akun admin (`admin`) berhasil lalu password default segera diganti.
3. Checkout di `/kasir` -> `/kasir/bayar` -> `/kasir/struk/:id` tersimpan dan stok berkurang.
4. Dashboard `/dashboard` menampilkan omzet, laba kotor, dan nilai aset persediaan.
5. Refresh browser langsung pada URL `/stok/produk` tidak mengembalikan 404 (ditangani fallback SPA).
