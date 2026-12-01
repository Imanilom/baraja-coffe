# OAuth API Baraja Store

Baraja Store dapat membaca ringkasan revenue dan pemasukan penjualan melalui
OAuth 2.0 Client Credentials. Akses token hanya berlaku 15 menit dan tidak
memberikan akses ke API internal lain.

## Konfigurasi server

Tambahkan variabel berikut ke environment server. Buat client ID dan kedua
secret secara terpisah; masing-masing secret minimal 32 karakter. Jangan
gunakan `JWT_SECRET` atau kredensial OAuth BTN.

```env
BARAJA_STORE_OAUTH_CLIENT_ID=<client-id>
BARAJA_STORE_OAUTH_CLIENT_SECRET=<random-secret-minimum-32-characters>
BARAJA_STORE_OAUTH_TOKEN_SECRET=<different-random-secret-minimum-32-characters>
```

Jangan simpan kredensial production ke repository atau kirim selain melalui
kanal aman.

## Meminta access token

Kirim client ID dan client secret sebagai HTTP Basic Auth:

```http
POST /api/store/oauth/token
Authorization: Basic <base64(client_id:client_secret)>
Content-Type: application/x-www-form-urlencoded

grant_type=client_credentials&scope=store%3Arevenue%3Aread%20store%3Asales-income%3Aread%20store%3Aproduct-sales%3Aread
```

Parameter `scope` bersifat opsional. Jika tidak dikirim, token mendapat ketiga
scope berikut. Untuk akses minimum, minta hanya scope route yang diperlukan.

- `store:revenue:read`
- `store:sales-income:read`
- `store:product-sales:read`

Respons berisi `access_token`, tipe `Bearer`, masa berlaku 900 detik, dan
scope yang diberikan. Gunakan token di header `Authorization: Bearer ...`.

## Endpoint laporan

### Revenue

```http
GET /api/store/revenue?startDate=2026-11-01&endDate=2026-11-05
Authorization: Bearer <access_token>
```

Scope: `store:revenue:read`. Mengembalikan total revenue dan jumlah order
selesai per hari, dihitung dari `grandTotal` order berstatus `Completed`.

### Pemasukan penjualan

```http
GET /api/store/sales-income?startDate=2026-11-01&endDate=2026-11-05
Authorization: Bearer <access_token>
```

Scope: `store:sales-income:read`. Mengembalikan pemasukan pembayaran berstatus
`paid`, `settlement`, atau `partial`, dikelompokkan berdasarkan metode
pembayaran. Pembayaran adjustment dan refund tidak disertakan.

### Produk terjual

```http
GET /api/store/product-sales?startDate=2026-11-01&endDate=2026-11-05
Authorization: Bearer <access_token>
```

Scope: `store:product-sales:read`. Mengembalikan kuantitas dan subtotal
penjualan per produk, termasuk ID menu Amphitheater, serta pilihan topping
dan addon per varian. Baris produk custom dikembalikan dengan
`recipeCostAvailable: false`; produk yang dibatalkan tidak dihitung.

Kedua endpoint menerima `startDate` dan `endDate` dengan format `YYYY-MM-DD`.
Jika tanggal tidak dikirim, laporan hanya mencakup hari ini. Jika hanya satu
tanggal dikirim, laporan mencakup tanggal tersebut. Perhitungan tanggal
menggunakan WIB dan rentang maksimal 366 hari.
