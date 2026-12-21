# Kopi Hari Ini - Sistem POS & HPP Otomatis

Sistem Point of Sales (POS) dan penghitungan Harga Pokok Penjualan (HPP / COGS) otomatis untuk UMKM kedai kopi **Kopi Hari Ini**.

## Fitur Utama

- **Otentikasi & RBAC Berlapis**: Login berbasis token Sanctum dengan pemisahan hak akses di server (`CheckRole` middleware + Laravel Policies) untuk 3 peran: **Admin**, **Kasir**, dan **Manajer Keuangan**.
- **Layar Kasir Cepat & Barcode Scanner**: Pencarian produk lokal (< 1 detik dengan debounce 150 ms) dari cache IndexedDB, deteksi input barcode scanner (< 30 ms antar karakter), dan tampilan terpisah antara kasir (tanpa info HPP/margin), pembayaran, dan struk thermal 58 mm (termasuk berbagi via WhatsApp).
- **Mode Offline & Sinkronisasi**: Cek kesehatan server (`/api/health` tiap 15 detik), penyimpanan transaksi offline di IndexedDB (Dexie.js) dengan `client_uuid` idempoten dan nomor sementara `OFF-XXXXX`, serta sinkronisasi batch berurutan saat online kembali (waktu kejadian dipertahankan dalam WIB).
- **Bahan Baku, Menu & Resep Berversi**: Stok disimpan pada **bahan baku** (gram/ml/pcs, HPP 4 desimal). **Menu** dan **add-on** memiliki resep (bahan × takaran per porsi); setiap penjualan memotong stok bahan sesuai versi resep yang berlaku, dan perubahan resep selalu membuat versi baru sehingga HPP transaksi lama tidak berubah. Barang yang dibeli jadi (pastry, kue) dicatat sebagai bahan + menu dengan resep 1 : 1.
- **Aturan Stok Bahan di Kasir**: stok bahan tidak pernah minus. Kartu menu menampilkan sisa porsi; keranjang tidak bisa melebihi stok bahan (dihitung untuk seluruh isi keranjang termasuk add-on), dan server menolak transaksi online maupun sinkron offline yang membutuhkan bahan melebihi stok.
- **HPP Dinamis (Rata-rata Tertimbang & FIFO)**: Pilihan metode dari pengaturan toko, restock per kemasan (mis. 2 pack × 1.000 ml @ Rp20.000 → Rp20/ml), pratinjau HPP saat restock, perhitungan laba kotor otomatis per baris & transaksi di server, serta valuasi aset persediaan bahan.
- **Inventori & Buku Besar Append-Only**: Bahan baku, impor CSV (bahan/menu/add-on/barang jadi), restock (dibuka dari halaman Bahan Baku), sesi stock opname bahan (`draft` -> `locked`), serta `stock_movements` permanen yang tidak dapat diubah atau dihapus.
- **Dashboard & Laporan Laba Rugi**: Omzet, laba kotor, margin, nilai aset persediaan, grafik 7 hari & tren margin 6 bulan, beban operasional bulanan, serta ekspor **PDF** dan **CSV**.

## Arsitektur Repositori

```
kopi-hari-ini-pos/
├── backend/              # Laravel API + Sanctum + Services (HppService, StockService, RecipeService, SaleService, ReportService)
├── frontend/             # React + Vite + Tailwind CSS + TanStack Query + Zustand + Dexie.js
├── docker/               # Konfigurasi PHP & MySQL untuk development lokal
├── docker-compose.yml    # Layanan MySQL 8, PHP 8.2, Node 20
├── deploy.sh             # Script build & deploy otomatis
├── DEPLOYMENT.md         # Panduan deploy cPanel shared hosting & VPS Ubuntu + Nginx
└── .env.example          # Contoh konfigurasi environment backend
```

## Prasyarat

- PHP >= 8.2 (ekstensi `pdo_mysql`, `mbstring`, `openssl`, `curl`, `fileinfo`, `zip`, `bcmath`)
- Composer 2.x
- MySQL 8.0+ / MariaDB 10.4+ (engine InnoDB, `utf8mb4_unicode_ci`)
- Node.js >= 20 & npm

## Instalasi Lokal

### 1. Backend (Laravel)

```bash
cd backend
cp .env.example .env
# Pastikan DB_HOST, DB_DATABASE, DB_USERNAME, dan DB_PASSWORD sesuai dengan MySQL lokal
composer install
php artisan key:generate
php artisan migrate:fresh --seed
php artisan serve --port=8000
```

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
# Buka http://localhost:5173
```

### 3. Docker Compose (Opsional)

```bash
docker compose up -d
```

Backend di Docker Compose terhubung ke layanan MySQL `mysql` dan menggunakan kredensial development yang didefinisikan di `docker-compose.yml`.

## Akun Demo Ter-seed

Semua akun demo memakai password: `password123`

| Nama | Username | Peran | Status | Beranda |
| --- | --- | --- | --- | --- |
| Achmad Fandanish | `achmad.f` | `admin` | Aktif | `/menu` |
| Dewi Lestari | `kasir01` | `kasir` | Aktif | `/kasir` |
| Bagas Saputra | `kasir02` | `kasir` | Nonaktif | - |
| Sri Wulandari | `sri.manajer` | `manajer` | Aktif | `/dashboard` |

## Bahan, Menu & Resep

| Konsep | Penjelasan |
| --- | --- |
| Bahan baku (`type=bahan`) | Satu-satunya yang memiliki stok, HPP, batch FIFO, restock, dan opname. Gunakan satuan dasar (g, ml, pcs). |
| Menu (`type=menu`) | Dijual di kasir. Stok/ketersediaan dihitung dari bahan resepnya (porsi tersedia = min(stok bahan ÷ takaran)); tidak bisa dijual melebihi porsi tersebut. |
| Add-on (`type=addon`) | Dipilih kasir per baris pesanan (mis. Extra Shot); punya resep sendiri dan memotong bahannya sendiri. |
| Resep berversi | `POST /api/products/{id}/recipes` selalu membuat versi baru; `GET` menampilkan riwayat. Baris transaksi menyimpan `recipe_version_id`. |
| Migrasi data lama | Migrasi `2026_12_19_100000` mengubah setiap produk lama menjadi bahan (stok & riwayat pindah) + menu dengan resep 1 : 1. Transaksi lama tidak berubah. |

Format impor CSV: `tipe,sku,nama,kategori,satuan,harga_jual,stok_awal,hpp_awal` dengan `tipe` = `bahan` | `barang_jadi` | `menu` | `addon` (template dapat diunduh di halaman Bahan Baku). File format lama 7 kolom tetap diterima dan diperlakukan sebagai barang jadi.

## Perintah Seeder & Reset Produksi

- Seed data demo lengkap (46 menu + bahan, 6 bulan transaksi historis, beban operasional, riwayat restock, contoh resep racikan versi 2 untuk Americano/Latte/Cappuccino/Kopi Susu Gula Aren, dan add-on Extra Shot & Extra Gula Aren):
  ```bash
  php artisan migrate:fresh --seed
  ```
- Kosongkan data demo sebelum serah terima ke klien:
  ```bash
  php artisan db:seed --class=DemoResetSeeder
  ```
- Isi data awal produksi (1 akun admin, 4 kategori dasar, pengaturan toko tanpa data demo):
  ```bash
  php artisan db:seed --class=ProductionSeeder
  ```
- Backup database MySQL (menyimpan 7 salinan terakhir di `storage/backups/`):
  ```bash
  php artisan backup:db
  ```

## Pengujian Otomatis & Build

```bash
# Backend PHPUnit (49 tests, 284 assertions)
cd backend
php artisan test

# Frontend Vitest (11 tests) & Production Build
cd frontend
npm test
npm run build
```

Lihat [DEPLOYMENT.md](DEPLOYMENT.md) untuk panduan lengkap deploy ke cPanel shared hosting maupun VPS Ubuntu + Nginx.

## Hosting di Vercel

Aplikasi (React + API Laravel) dapat di-hosting sebagai satu container di Vercel dengan database MySQL milik sendiri. Langkah lengkap, daftar Environment Variables, dan batasannya ada di [DEPLOY-VERCEL.md](DEPLOY-VERCEL.md).
