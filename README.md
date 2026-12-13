# All-In-One Downloader

Web downloader multi-platform dengan tampilan seperti aplikasi. Dibuat dengan HTML, CSS, dan JavaScript tanpa framework, serta Vercel Functions untuk proxy API dan unduhan.

## Platform
YouTube, Apple Music, Instagram, CapCut, TikTok, Spotify, MediaFire, Facebook, dan Pinterest.

| Platform | Sumber API |
|---|---|
| TikTok | `tikwm.com` |
| Facebook | `api.ikyyxd.my.id` |
| Platform lainnya | `api.nexadev.my.id` |

Ketersediaan unduhan bergantung pada API pihak ketiga tersebut.

## Fitur
- **Profil**: tab Profil di samping Info berisi foto profil (bisa diganti/dihapus), nama, bio, label peran **DEV** atau **USER**, email, tanggal bergabung, dan jumlah riwayat
- **Akun**: daftar dengan nama, email, dan kata sandi, lalu verifikasi **kode OTP 6 digit lewat Gmail**. Unduhan hanya bisa dipakai setelah masuk
- Tampilan aplikasi dengan menu **Beranda**, **Riwayat**, dan **Info**
- Bagian **Riwayat terbaru** (3 item) di Beranda; hasil tampil tepat di bawah kolom link
- Pilih layanan lewat ikon, atau terdeteksi otomatis dari link
- Tombol Paste dan hapus input
- Mode terang dan gelap
- Riwayat hingga 20 item, tersimpan di browser (**Hapus Semua** langsung menghapus tanpa konfirmasi)
- Unduh file lewat `api/download.js`
- Lonceng notifikasi berisi daftar update (angka merah muncul kalau ada yang belum dibaca). Tambahkan update baru di array `UPDATES` pada `index.html`
- Hasil dengan 2 foto atau lebih bisa digeser seperti slide
- Pemutar video di hasil untuk semua layanan yang menyediakan link video
- Animasi loading, tombol **Bagikan link** dan **Unduh link lain**
- Pasang aplikasi dari tab Info
- Notifikasi saat offline
- Bisa ditambahkan ke layar utama HP (halaman bisa dibuka ulang saat offline, tapi mengunduh tetap butuh internet; bukan APK)

## Struktur Proyek
```text
├── api/
│   ├── _auth.js           # Sesi, hash kata sandi, OTP
│   ├── _limit.js          # Batas request (Upstash Redis)
│   ├── _redis.js          # Klien Upstash Redis
│   ├── auth.js            # Daftar, OTP, masuk, keluar
│   ├── download.js        # Mengalirkan file untuk diunduh
│   └── proxy.js           # Proxy CORS untuk API
├── index.html             # Tampilan dan logika web
├── sw.js                  # Cache halaman untuk offline
├── manifest.webmanifest   # Pengaturan pemasangan di HP
├── package.json           # Dependensi (nodemailer)
├── .env.example           # Daftar environment variable
├── icon-192.png
├── icon-512.png
├── vercel.json
└── README.md
```

## Deploy ke Vercel
1. Upload semua file ke repository GitHub dengan struktur di atas.
2. Di Vercel, pilih **Add New > Project**, lalu impor repository.
3. Biarkan pengaturan build bawaan, lalu klik **Deploy**.

Membuka `index.html` langsung dari file tidak menjalankan folder `api/`. Untuk mencoba di komputer, gunakan `vercel dev`.

## Pasang di HP
- **Android (Chrome):** menu ⋮ > **Tambahkan ke layar utama** atau **Instal aplikasi**.
- **iPhone (Safari):** tombol Bagikan > **Tambah ke Layar Utama**.

## Upstash Redis (batas request)
Batas per IP: 30 request/menit untuk `api/proxy.js` dan 60 request/menit untuk `api/download.js`.

1. Buat database Redis di Upstash.
2. Di Vercel, buka **Settings > Environment Variables**, lalu isi `UPSTASH_REDIS_REST_URL` dan `UPSTASH_REDIS_REST_TOKEN`.
3. Deploy ulang.

Tanpa variabel ini, atau saat Redis gangguan, batas request dilewati (web tetap jalan) dan fitur akun nonaktif. Jangan simpan token di kode atau repository.

## Akun & verifikasi OTP
Tiga environment variable baru (selain Upstash di atas) di **Settings > Environment Variables**:

| Nama | Isi |
|---|---|
| `AUTH_SECRET` | Teks acak minimal 32 karakter untuk menandatangani sesi. Buat dengan `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `GMAIL_USER` | Alamat Gmail pengirim kode OTP |
| `GMAIL_APP_PASSWORD` | **Sandi aplikasi** Gmail (bukan sandi Gmail biasa) |

Cara membuat sandi aplikasi: aktifkan Verifikasi 2 Langkah di akun Google, buka <https://myaccount.google.com/apppasswords>, buat sandi, lalu salin 16 karakternya.

Setelah mengisi, **deploy ulang**. Akun aktif kalau `AUTH_SECRET` dan Upstash terisi. Kalau belum, situs berjalan seperti sebelumnya tanpa login.

**Alur daftar**: isi nama, email, kata sandi → kode 6 digit dikirim ke email → akun baru dibuat setelah kode benar. Akun tidak tersimpan sebelum email terverifikasi.

**Perlindungan dari bot dan akun massal**
- Kode OTP berlaku 10 menit, sekali pakai, maksimal 5 kali salah, dan kirim ulang diberi jeda 60 detik
- Batas daftar per IP (6 per jam, 15 per hari), batas 3 kode per email per jam, dan batas global 400 email per hari agar akun Gmail pengirim tidak diblokir
- Alias email dianggap satu akun: `nama+apa@...` dan, untuk Gmail, titik di nama (`n.a.m.a@gmail.com`)
- Email sekali pakai ditolak (daftar domain ada di `BLOCKED_DOMAINS` pada `api/auth.js`)
- Kolom jebakan tersembunyi untuk bot pengisi formulir
- `api/proxy.js` dan `api/download.js` menolak permintaan tanpa login (401)
- Kata sandi disimpan sebagai hash PBKDF2-SHA256 dengan salt, sesi memakai cookie `HttpOnly` + `Secure` + `SameSite=Lax` selama 30 hari
- Batas request akun gagal tertutup: kalau Redis bermasalah, daftar dan masuk ditolak (tidak dilewatkan)

**Profil & peran**
- Peran `dev` diberikan otomatis ke akun yang emailnya sama dengan `DEV_EMAIL` (bawaan: `muhammadfajarr1p@gmail.com`, bisa diganti lewat environment variable `DEV_EMAIL`). Karena email diverifikasi OTP, peran ini tidak bisa dipalsukan. Akun lain berperan `user`.
- Foto profil dipotong persegi dan dikecilkan ke 256 px (JPEG) di browser, lalu disimpan di Redis (maks. 150 KB). Foto hanya bisa dilihat pemiliknya sendiri.
- Nama (2-40 karakter) dan bio (maks. 80 karakter) bisa diedit di tab Profil.

Data akun disimpan di Upstash Redis: nama, bio, email, foto profil, dan hash kata sandi.

## Menambah Domain API
Setiap domain API baru harus dimasukkan ke `allowedHosts` di `api/proxy.js`. Jika tidak, request ditolak dengan pesan "Domain tidak diizinkan".

## Catatan
- Pinterest: link streaming `.m3u8` tidak bisa diunduh sebagai satu file video.
- Unduh hanya konten milikmu atau yang kamu punya izin untuk menyimpannya, dan patuhi ketentuan tiap platform.

## Build Android dengan Capacitor (APK + AAB)

Project ini sudah disiapkan dengan konfigurasi Capacitor. Frontend dan backend Vercel tetap dipisahkan: APK membuka URL production Vercel agar endpoint `/api/auth`, `/api/proxy`, dan `/api/download` tetap satu-origin. Ini penting agar cookie sesi login/OTP tetap berfungsi tanpa mengubah sistem autentikasi.

### 1. URL production sudah dikonfigurasi

Aplikasi sudah diarahkan ke `https://onyxdl.vercel.app`. URL ini dipakai sebagai origin frontend sekaligus API agar login, OTP, cookie sesi, dan download tetap menggunakan backend Vercel yang sama. Jika domain production berubah, perbarui `server.url` dan `allowNavigation` di `capacitor.config.ts`.

### 2. Persyaratan build

- Node.js 20 atau lebih baru
- Android Studio versi stabil
- Android SDK dan platform-tools
- JDK 17 (umumnya disediakan/diatur oleh Android Studio)

### 3. Buat platform Android dan sinkronkan

```bash
npm install
npx cap add android
npx cap sync android
```

Jika folder `android/` sudah ada, jangan jalankan `cap add` lagi; cukup jalankan `npx cap sync android`.

### 4. Build APK debug

```bash
cd android
./gradlew assembleDebug
```

APK debug berada di:
`android/app/build/outputs/apk/debug/app-debug.apk`

### 5. Build AAB release

Buat keystore release sendiri terlebih dahulu melalui Android Studio atau `keytool`, lalu atur signing config release di `android/app/build.gradle`. Setelah itu:

```bash
cd android
./gradlew bundleRelease
```

AAB berada di:
`android/app/build/outputs/bundle/release/app-release.aab`

Jangan membagikan file keystore atau password signing. APK debug bukan pengganti APK release yang ditandatangani untuk distribusi.

### Catatan penting

- `api/` tetap dipakai oleh Vercel dan tidak disalin ke APK.
- `server.url` saat ini menunjuk ke `https://onyxdl.vercel.app`; aplikasi membutuhkan koneksi internet untuk memuat website dan backend tersebut.
- Perubahan website yang sudah dideploy ke Vercel otomatis terlihat di aplikasi karena aplikasi memuat URL production tersebut.
- Pastikan environment variables Vercel (Upstash, AUTH_SECRET, Gmail) tetap terpasang.
