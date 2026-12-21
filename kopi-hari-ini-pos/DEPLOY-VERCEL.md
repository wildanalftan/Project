# Hosting Kopi Hari Ini POS di Vercel

Aplikasi berjalan sebagai **satu container** di Vercel (Container Runtime, FrankenPHP + PHP 8.4):

- `/api/*` → API Laravel
- semua path lain → tampilan React (dibangun otomatis di dalam container)

Database **tidak** disediakan Vercel. Siapkan MySQL sendiri (mis. TiDB Cloud, Aiven, Railway, atau MySQL dari penyedia hosting). Versi MySQL 8 / MariaDB 10.6 ke atas.

## File yang dipakai

| File | Fungsi |
| --- | --- |
| `Dockerfile.vercel` | Build React → install Composer (tanpa paket dev) → image FrankenPHP |
| `deploy/Caddyfile` | Web server: menyajikan `public/`, sisanya ke Laravel |
| `deploy/php.ini` | Pengaturan PHP produksi (opcache, zona waktu, batas memori) |
| `vercel.json` | Memakai container, region Singapura (`sin1`) |
| `.dockerignore`, `.vercelignore` | Mencegah `.env`, `vendor`, `node_modules`, data uji ikut terunggah |
| `deploy/vercel-env.example` | Daftar Environment Variables untuk dashboard Vercel |

## 1. Siapkan database MySQL

1. Buat database `kopihariini_pos` (charset `utf8mb4`) di penyedia pilihan Anda.
2. Catat host, port, nama database, username, dan password.
3. Cek apakah koneksi wajib SSL. Hampir semua MySQL cloud mewajibkan SSL; container sudah membawa sertifikat CA standar sehingga tidak perlu pengaturan tambahan. Bila MySQL Anda **tanpa** SSL, tambahkan variabel `MYSQL_ATTR_SSL_CA` dengan nilai kosong di Vercel.
4. Izinkan koneksi dari luar (Vercel tidak memiliki IP tetap pada paket biasa, jadi akses biasanya dibuka untuk `0.0.0.0/0` dengan password kuat).

## 2. Isi struktur tabel dari komputer Anda (sekali saja)

Migrasi **tidak** dijalankan otomatis saat container menyala. Jalankan dari folder `backend` di komputer Anda:

1. Buat file `backend/.env.cloud` (sudah masuk `.gitignore`, jangan diunggah) berisi salinan `.env` lokal dengan bagian database diganti:

   ```
   APP_ENV=production
   APP_TIMEZONE=Asia/Jakarta
   DB_CONNECTION=mysql
   DB_HOST=<host MySQL cloud>
   DB_PORT=<port>
   DB_DATABASE=kopihariini_pos
   DB_USERNAME=<user>
   DB_PASSWORD=<password>
   DB_TIMEZONE=+07:00
   # Bila wajib SSL: path file sertifikat CA di komputer Anda,
   # mis. C:\xampp\apache\bin\curl-ca-bundle.crt atau file CA dari penyedia
   MYSQL_ATTR_SSL_CA=
   ```

2. Pilih salah satu:
   - **Toko baru (database kosong):**

     ```
     php artisan migrate --env=cloud --force
     php artisan db:seed --class=ProductionSeeder --env=cloud --force
     ```

     Akun bawaan: `admin`. Password awal ada di `database/seeders/ProductionSeeder.php`; **ganti segera** setelah login pertama.
   - **Memindahkan data lama:** backup dulu, ekspor database lokal (`mysqldump kopihariini_pos > backup.sql`), impor ke MySQL cloud, lalu jalankan `php artisan migrate --env=cloud --force`. Migrasi `2026_12_19_100000` otomatis mengubah produk lama menjadi bahan baku + menu dengan resep 1 : 1; transaksi lama tidak berubah.

3. Buat APP_KEY untuk produksi dan simpan untuk langkah 3:

   ```
   php artisan key:generate --show
   ```

## 3. Buat proyek di Vercel

**Lewat GitHub (disarankan):** unggah folder `kopi-hari-ini-pos` ke repositori GitHub → Vercel → *Add New → Project* → pilih repositori. *Root Directory* = folder yang berisi `Dockerfile.vercel` dan `vercel.json`. Pada repositori `Project` saat ini isi **`kopi-hari-ini-pos`** (klik *Edit* di samping Root Directory), karena root repositori berisi file PDF dan dokumen lain. *Framework Preset* biarkan terdeteksi otomatis (`vercel.json` sudah memaksa `container`); *Build Command* dan *Output Directory* dikosongkan. Vercel membangun container dari `Dockerfile.vercel`.

**Lewat Vercel CLI:** dari folder `kopi-hari-ini-pos` jalankan `npx vercel` (pertama kali), lalu `npx vercel deploy --prod`.

Di *Project → Settings → Environment Variables*, isi variabel dari `deploy/vercel-env.example`:

| Variabel | Isi |
| --- | --- |
| `APP_KEY` | hasil `key:generate --show` |
| `APP_URL` | alamat Vercel Anda, mis. `https://kopi-hari-ini.vercel.app` |
| `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD` | dari penyedia MySQL |

Variabel lain (`DB_CONNECTION=mysql`, `APP_ENV`, `APP_DEBUG=false`, `LOG_CHANNEL=stderr`, `SESSION_DRIVER=cookie`, `CACHE_STORE=database`, `QUEUE_CONNECTION=sync`, `DB_TIMEZONE=+07:00`, `MYSQL_ATTR_SSL_CA`) sudah diset di image dan hanya perlu diisi bila ingin diubah. Setelah mengubah variabel, lakukan *Redeploy*.

## 4. Cek setelah deploy

1. Buka `https://<domain>/api/health` → `{"status":"ok", ...}` dengan jam WIB.
2. Login sebagai admin, **ganti password**, isi Pengaturan Toko.
3. Buat bahan, menu + resep, lakukan satu transaksi uji, cek struk dan Dashboard.
4. Log aplikasi: Vercel → *Project → Logs*.

## Batasan di Vercel yang perlu diketahui

- **Paket:** Paket gratis Vercel (Hobby) hanya untuk penggunaan pribadi non-komersial. POS untuk usaha termasuk penggunaan komersial, jadi gunakan paket **Pro** untuk produksi.
- **Container Runtime masih beta** (tersedia di semua paket).
- **Tidak ada penyimpanan file permanen.** Aplikasi ini tidak menyimpan unggahan, tetapi perintah `php artisan backup:db` (mysqldump ke `storage/backups`) **tidak dapat dipakai** di Vercel. Gunakan backup otomatis dari penyedia MySQL, atau jalankan `mysqldump` berkala dari komputer Anda.
- **Cold start:** setelah lama tidak dipakai, permintaan pertama bisa lebih lambat beberapa detik. Kasir tetap bisa bertransaksi karena mode offline aplikasi.
- **Koneksi database:** setiap instance membuka koneksi sendiri; pastikan batas koneksi paket MySQL Anda cukup (≥ 20 untuk toko kecil).
- **Mode pemeliharaan** (`php artisan down`) tidak berlaku lintas instance; untuk menutup sementara, gunakan fitur *Pause* atau *Instant Rollback* di Vercel.

## Menjalankan lokal (tidak berubah)

Pengembangan tetap seperti biasa: `php artisan serve` di `backend` dan `npm run dev` di `frontend`. File Vercel di atas tidak memengaruhi XAMPP/localhost.
