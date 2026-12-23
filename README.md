# Truf Online — Siap Android (Otomatis Build APK di Cloud & PWA)

Paket ini sudah dilengkapi workflow **GitHub Actions** (`.github/workflows/build-apk.yml`) agar kamu bisa mendapatkan file **`.apk` tanpa perlu install Android Studio**.

## Cara Dapat File `.apk` Otomatis (Tanpa Android Studio)
1. **Buat repository baru** di GitHub, lalu unggah **seluruh isi folder `truf-online`** (termasuk folder tersembunyi `.github/workflows/build-apk.yml`).
2. **Tunggu build otomatis**: buka tab **Actions** di repository GitHub kamu. Workflow **Build Android APK** akan otomatis berjalan (sekitar 3–5 menit).
   - Jika belum berjalan otomatis, klik **Build Android APK → Run workflow**.
3. **Unduh APK**: setelah centang hijau (selesai), klik run tersebut lalu unduh artifact **Truf-Online-APK** di bagian bawah halaman. Ekstrak ZIP-nya untuk mendapatkan `app-debug.apk` siap install di Android!

> **Penting untuk mode online:** Deploy juga folder yang sama ke **Render.com** (Build Command: `npm install`, Start Command: `npm start`). Setelah dapat URL `https://...onrender.com`, ubah baris `const socket = io();` di `public/index.html` menjadi `const socket = io("https://URL-SERVER-KAMU.onrender.com");` sebelum menjalankan build APK.

## Opsi Lebih Cepat: Install PWA (Tanpa File `.apk`)
1. Setelah live di Render.com, buka link `https://...onrender.com` di Chrome Android.
2. Ketuk menu titik tiga (⋮) → **Tambahkan ke layar utama / Install app**.
