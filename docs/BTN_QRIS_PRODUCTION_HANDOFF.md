ti# Persiapan Production BTN QRIS

Lembar ini merangkum data integrasi yang perlu disiapkan untuk aktivasi BTN
QRIS production. Jangan mengisi atau mengirim secret melalui dokumen/repository
ini. Nilai bertanda **Perlu diisi/konfirmasi** belum dapat dipastikan dari
konfigurasi lokal.

## Data untuk BTN

| No. | Data | Nilai / tindakan |
| --- | --- | --- |
| 5 | Public key Baraja untuk verifikasi request token B2B | Ambil public key pasangan dari `BTN_PRIVATE_KEY` **production**, lalu daftarkan/kirim ke BTN melalui kanal resmi. Jangan pernah mengirim private key. |
| 6a | URL token BTN untuk request keluar Baraja | `https://<HOST_BTN_PRODUCTION>/snap/v1/access-token/b2b` — minta host production resmi dan aktivasi credential ke BTN. |
| 6b | URL token OAuth callback Baraja (jika BTN memerlukannya) | `https://<DOMAIN_API_PRODUCTION>/api/snap/btn-qris/oauth/token` — domain production perlu diisi; digunakan BTN untuk mengambil access token guna membaca Partner ID callback. |
| 6c | URL callback pembayaran | `https://<DOMAIN_API_PRODUCTION>/api/snap/v1/qr/qr-mpm-notify` — domain production perlu diisi dan akses HTTPS dari BTN harus diuji. |
| 7a | `X-PARTNER-ID` callback | Buat/konfirmasi Partner ID khusus **production** dan daftarkan dengan BTN. Jangan memakai `BTN_API_KEY`; keduanya untuk arah komunikasi yang berbeda. |
| 7b | `X-CLIENT-KEY` callback (jika diwajibkan BTN) | **Perlu konfirmasi BTN.** `BTN_OAUTH_ID` adalah client key untuk Baraja meminta token ke BTN, bukan otomatis credential callback. |
| 7c | Secret key callback (jika diwajibkan BTN) | **Perlu konfirmasi metode signature BTN.** Jika callback memakai HMAC, sepakati shared secret melalui kanal aman dan set `BTN_CALLBACK_SIGNATURE_MODE=HMAC` serta `BTN_CALLBACK_SECRET_KEY`. Jangan kirim secret jika callback memakai RSA. |
| 8 | IP sumber Baraja saat mengakses API BTN | **Perlu dari pemilik infrastruktur production:** daftar seluruh static public egress/NAT IP yang digunakan backend production. BTN perlu memasukkan IP tersebut ke allowlist jika diwajibkan. Jangan gunakan IP laptop/developer atau IP yang berubah-ubah. |

## Konfirmasi kunci callback

Istilah “public key” perlu dibedakan menurut arah koneksi:

- **Baraja → BTN:** BTN mendaftarkan public key Baraja yang cocok dengan
  `BTN_PRIVATE_KEY` production untuk verifikasi signature permintaan access
  token B2B.
- **BTN → Baraja (callback):** jika BTN menandatangani callback dengan RSA,
  BTN memberikan public key mereka kepada Baraja. Pasang sebagai
  `BTN_CALLBACK_PUBLIC_KEY` di environment production; jangan menaruhnya di
  dokumen handoff sebagai pengganti public key Baraja.
- Jika BTN memakai HMAC untuk callback, gunakan shared secret khusus callback,
  bukan `BTN_SECRET_KEY` yang dipakai Baraja untuk request QR/query/cancel/refund.

Konfirmasi ke BTN: metode signature callback (RSA atau HMAC), format
`X-SIGNATURE`/string-to-sign, apakah callback mengirim `X-CLIENT-KEY` atau
`Authorization`, dan daftar IP sumber callback BTN bila jaringan Baraja juga
menerapkan inbound allowlist.

## Informasi implementasi yang sudah diketahui

- Callback pembayaran: `POST /api/snap/v1/qr/qr-mpm-notify`.
- OAuth token callback Baraja: `POST /api/snap/btn-qris/oauth/token`.
- Partner ID callback dapat dibaca BTN di `GET
  /api/btn-qris/callback-partner-id` setelah BTN memperoleh Bearer token.
- Token BTN untuk request keluar Baraja memakai path
  `/snap/v1/access-token/b2b`; host production belum tercatat.
- Konfigurasi lokal yang diperiksa memakai host BTN development dan
  `BASE_URL` localhost. Keduanya **bukan** nilai production.

## Sebelum dikirim/diaktifkan

1. Isi domain API production yang dapat dijangkau BTN melalui HTTPS.
2. Pastikan pasangan key production yang dipakai; daftarkan hanya public key
   Baraja kepada BTN dan simpan private key di secret store production.
3. Generate/konfirmasi Partner ID production dan set environment callback
   production. Jangan menyalin Partner ID dari sandbox tanpa persetujuan BTN.
4. Minta BTN mengonfirmasi host API/token production, skema signature callback,
   header wajib, serta kebutuhan IP allowlist.
5. Minta tim infrastruktur memastikan static egress IP dari runtime backend
   production, termasuk semua alamat NAT/load balancer yang mungkin dipakai.
6. Uji pembuatan QR dan callback melalui prosedur uji production yang disetujui
   BTN sebelum transaksi pelanggan diaktifkan.

Referensi teknis: [Alur Pembayaran BTN QRIS](./BTN_QRIS_PAYMENT_FLOW.md) dan
[Integrasi Callback BTN QRIS - Partner ID Baraja](./BTN_QRIS_CALLBACK_PARTNER_ID.md).
