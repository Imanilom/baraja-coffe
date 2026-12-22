# Alur Pembayaran BTN QRIS

Dokumen ini menjelaskan implementasi BTN SNAP QRIS dinamis (QR MPM) di Baraja:
request pembuatan QR, pembayaran oleh pelanggan, callback status, query,
pembatalan, pengembalian dana, serta key/konfigurasi yang terlibat.

> Semua nilai kredensial di bawah adalah nama environment variable, bukan nilai
> yang boleh ditulis ke source code atau dokumen yang dibagikan. Isi secret
> melalui environment server dan kirim kredensial ke BTN hanya melalui kanal
> aman.

## Flowchart pembayaran

```mermaid
flowchart TD
    A["Order dibuat di Baraja<br/>order_id dan jumlah pembayaran tersedia"] --> B["Aplikasi meminta charge QRIS BTN<br/>POST /api/charge"]
    B --> C{"orderId dan amount<br/>dikirim?"}
    C -- Tidak --> C1["Baraja membalas HTTP 400"]
    C -- Ya --> D["Service BTN meminta access token"]
    D --> E["Tanda tangan token request<br/>RSA-SHA256: BTN_OAUTH_ID|timestamp"]
    E --> F["BTN menerbitkan accessToken"]
    F --> G["Service membentuk QR MPM dinamis<br/>partnerReferenceNo = payment_code Baraja"]
    G --> H["Tanda tangan request QR<br/>HMAC-SHA512 atas method, path,<br/>token, hash body, timestamp"]
    H --> I["BTN mengembalikan qrContent<br/>dan referenceNo"]
    I --> J{"responseCode diawali 200?"}
    J -- Tidak --> J1["Baraja membalas gagal<br/>dan meneruskan pesan BTN"]
    J -- Ya --> K["Baraja menyimpan Payment status pending"]
    K --> L["Payment pending dikaitkan ke order<br/>payment_code = partnerReferenceNo"]
    L --> M["QR ditampilkan kepada pelanggan"]
    M --> N["Pelanggan scan dan membayar<br/>di aplikasi bank/e-wallet QRIS"]
    N --> O["BTN mengirim callback ke Baraja"]
    O --> P{"Header, Partner ID,<br/>timestamp, signature valid?"}
    P -- Tidak --> P1["Callback ditolak<br/>HTTP 400/401/500"]
    P -- Ya --> Q["Webhook mencari Payment berdasarkan<br/>originalPartnerReferenceNo"]
    Q --> R{"Payment dan Order ditemukan?"}
    R -- Tidak --> R1["Webhook gagal diproses<br/>HTTP 500"]
    R -- Ya --> S{"latestTransactionStatus"}
    S -- "00" --> T["Payment settlement; Order Settlement<br/>Socket payment-success dikirim"]
    S -- "04" --> U["Payment refund; Order Failed/Canceled"]
    S -- "05 atau 06" --> V["Payment cancel; Order Failed/Canceled"]
    S -- "status lain" --> W["Payment tetap pending;<br/>Order Pending"]
    T --> X["Callback sukses: responseCode 2005200"]
    U --> X
    V --> X
    W --> X
```

### Urutan proses

1. Aplikasi/POS mengirim business `order_id`, nominal, `payment_type: "qris"`,
   dan `method_type: "BTN"` ke `POST /api/charge`. Endpoint memvalidasi order,
   lalu membuat payment code yang dipakai sebagai `partnerReferenceNo` BTN.
2. Service meminta access token ke BTN. Request ditandatangani dengan private
   key Baraja (RSA-SHA256).
3. Dengan access token tersebut, service mengirim request QR MPM dinamis ke
   BTN. Body request ditandatangani dengan HMAC-SHA512.
4. Jika BTN mengembalikan `responseCode` berawalan `200`, Baraja membuat
   record `Payment` berstatus `pending`, menyimpan response BTN, dan
   mengaitkannya dengan order menggunakan business `order_id` serta
   `payment_code`.
5. Aplikasi menampilkan `qrContent` sebagai QR untuk dipindai pelanggan.
6. Setelah transaksi, BTN mengirim Payment Notify ke endpoint callback Baraja.
   Middleware memeriksa autentikasi dan signature sebelum controller webhook
   mengubah record pembayaran/order.
7. Setelah callback berhasil diproses, Baraja mengirim respons
   `2005200`. Untuk status sukses (`00`), notifikasi Socket.IO
   `payment-success` dan `payment_success` juga dikirim.
8. Aplikasi dapat memanggil endpoint query sebagai pemeriksaan status
   tambahan. Query bukan pengganti callback otomatis.

## Endpoint Baraja

Semua endpoint berikut dipasang pada prefix `/api` oleh server.

| Method dan path | Fungsi | Input penting |
| --- | --- | --- |
| `POST /api/btn-qris/generate` | Membuat QR pembayaran | `orderId`, `amount` |
| `POST /api/charge` | Memulai pembayaran order melalui BTN QRIS | `payment_type: "qris"`, `method_type: "BTN"`, `transaction_details.order_id`, `transaction_details.gross_amount` |
| `POST /api/btn-qris/query` | Menanyakan status ke BTN | `orderId`, opsional `referenceNo` |
| `POST /api/btn-qris/cancel` | Meminta pembatalan ke BTN | `originalPartnerReferenceNo`, `amount`, `reason`, `generateTime`, opsional `terminalId`, `originalReferenceNo` |
| `POST /api/btn-qris/refund` | Meminta refund ke BTN | `originalPartnerReferenceNo`, `partnerRefundNo`, `refundAmount`, `reason`, `generateTime`, opsional `terminalId`, `originalReferenceNo` |
| `POST /api/snap/v1/qr/qr-mpm-notify` | Callback Payment Notify BTN | Body notifikasi BTN dan header callback |
| `POST /api/snap/btn-qris/oauth/token` | OAuth untuk BTN mengambil token callback Baraja | Basic Auth dan `grant_type=client_credentials` |
| `GET /api/btn-qris/callback-partner-id` | Memberikan Partner ID callback ke BTN | Bearer token dengan scope callback |
| `POST /api/btn-qris/callback-partner-id/generate` | Membuat Partner ID callback | Memerlukan akun admin/superadmin Baraja |

### Endpoint generate tingkat rendah

`POST /api/btn-qris/generate` adalah endpoint integrasi tingkat rendah, bukan
jalur checkout order yang direkomendasikan. Untuk pembayaran order, gunakan
`POST /api/charge` seperti contoh berikut.

### Pembayaran order Baraja melalui BTN QRIS

Untuk checkout order yang sudah ada, gunakan `POST /api/charge` (bukan
`/api/btn-qris/generate`, yang merupakan endpoint integrasi tingkat rendah).
Kirim business `order_id` Baraja dan nominal yang masih harus dibayar:

```http
POST /api/charge
Content-Type: application/json

{
  "payment_type": "qris",
  "method_type": "BTN",
  "transaction_details": {
    "order_id": "ORDER-BARAJA",
    "gross_amount": 25000
  }
}
```

Order harus sudah ada dan nominal harus sesuai tagihan. Endpoint ini meminta QR
BTN memakai payment code yang dibuat Baraja, lalu menyimpan record `Payment`
berstatus `pending` dan mengaitkannya dengan order. Respons memuat `qr_string`,
`transaction_id` (referensi transaksi BTN), serta `partnerReferenceNo` yang
dipakai untuk query status. Jangan mengirim ulang charge setelah timeout atau
error BTN sebelum memeriksa status transaksi, karena BTN mungkin telah menerima
request pertama.

### Masa tampil QR dan masa berlaku pembayaran

Customer display menyimpan dan menampilkan QR sampai 24 jam, atau sampai
pembayaran berhasil. State display saat ini berada di memori backend, sehingga
restart backend akan menghapus QR yang sedang ditampilkan. Sistem Baraja juga
menyimpan masa berlaku pembayaran BTN QRIS selama 24 jam; setelah itu monitor
lokal memproses pembayaran sebagai kedaluwarsa. Request QR MPM mengirim
`validityPeriod` sebagai waktu kedaluwarsa GMT+7, dengan durasi yang diatur oleh
`BTN_QR_VALIDITY_MINUTES` (default 1440 menit/24 jam). Atur nilai `15` atau `30`
untuk production sesuai kesepakatan dengan BTN.

### Halaman simulasi order dan callback

`test-btn-qris.html` membuat order App uji melalui
`POST /api/unified-order` dengan `source: "App"` dan
`paymentDetails: { method: "QRIS", method_type: "BTN" }`. Halaman memuat outlet
dan menu aktif dari API, lalu menampilkan `orderId` Baraja dan QR BTN dari
respons. Payment BTN disimpan dengan `payment_code` yang sama dengan
`partnerReferenceNo`, sehingga callback BTN dapat menemukan record tersebut.

Pembuatan order tetap memiliki efek operasional di database dan dapat
memengaruhi proses outlet/stok. Gunakan hanya outlet/menu yang disetujui untuk
pengujian. QR dapat dibayar sungguhan; konfirmasi dulu merchant dan jalur test
payer dengan BTN.

Halaman memisahkan query status langsung dari BTN dan status Payment yang
dibaca kembali dari Baraja. Query BTN berstatus sukses belum membuktikan bahwa
webhook diterima. Callback dinyatakan tercatat saat Payment Baraja berubah ke
`settlement` dan menyimpan `raw_response.webhook_received_at`.

Jika callback menerima HTTP `5005200` dengan pesan
`Callback authentication is not configured`, environment callback wajib belum
tersedia pada proses server yang menangani URL publik. Atur kredensial resmi
dari BTN pada environment deployment, lalu restart proses backend:

- Mode RSA (default): `BTN_CALLBACK_PARTNER_ID` harus sama dengan Partner ID
  yang BTN kirim pada `X-PARTNER-ID`; `BTN_CALLBACK_PUBLIC_KEY` harus berisi
  public key callback yang BTN berikan. Jika BTN secara eksplisit mengirim
  `BTN_CALLBACK_OAUTH_CLIENT_ID` sebagai `X-PARTNER-ID`, nilai itu juga
  diterima.
- Mode HMAC: set `BTN_CALLBACK_SIGNATURE_MODE=HMAC` dan
  `BTN_CALLBACK_SECRET_KEY` dengan shared secret callback resmi BTN.
- `BTN_CALLBACK_ENDPOINT` hanya perlu diisi bila path yang dipakai dalam
  signature berbeda dari default `/api/snap/v1/qr/qr-mpm-notify`.

Jangan gunakan `BTN_API_KEY` sebagai callback Partner ID, dan jangan
menempatkan private key atau secret di HTML. Pastikan API publik menggunakan
HTTPS dan URL callback di konfigurasi BTN menunjuk ke
`/api/snap/v1/qr/qr-mpm-notify`. Backend juga menyediakan alias
`/snap/v1/qr/qr-mpm-notify` bila portal BTN mendaftarkan path tanpa prefix
`/api`; validasi signature tetap wajib pada kedua path.

Setelah QR dibayar melalui kanal uji resmi BTN, status dapat diperiksa dengan
`POST /api/btn-qris/query` menggunakan `partnerReferenceNo` sebagai `orderId`
dan `transaction_id` sebagai `referenceNo`. Status query dari BTN dapat
memverifikasi transaksi, tetapi record order Baraja disinkronkan melalui
callback Payment Notify yang terautentikasi. Untuk uji callback, endpoint harus
dapat dijangkau BTN melalui HTTPS dan seluruh konfigurasi callback harus cocok
dengan Partner ID serta metode signature yang didaftarkan di BTN.

### Status callback yang diproses

| `latestTransactionStatus` BTN | Status Payment Baraja | Status Order Baraja | Makna implementasi |
| --- | --- | --- | --- |
| `00` | `settlement` | `Settlement` | Pembayaran berhasil |
| `04` | `refund` | `Failed`, order `Canceled` | Dana dikembalikan |
| `05` | `cancel` | `Failed`, order `Canceled` | Transaksi dibatalkan |
| `06` | `cancel` | `Failed`, order `Canceled` | Transaksi gagal |
| Selain kode di atas | `pending` | `Pending` | Belum dipetakan sebagai sukses/gagal terminal |

Callback yang lolos autentikasi tetapi tidak memiliki record Payment/Order lokal
akan dicatat dengan referensi/status yang diperlukan dan dibalas sukses agar
transaksi uji BTN tidak terus di-retry. Signature tetap diwajibkan sebelum
callback mencapai handler.

## Key dan ID yang digunakan

### Kredensial untuk request keluar Baraja ke BTN

| Environment / nilai | Jenis | Dipakai untuk |
| --- | --- | --- |
| `BTN_BASE_URL` | URL base BTN | Host SNAP BTN. Default kode adalah `https://devapi.btn.co.id`; atur sesuai environment BTN. |
| `BTN_OAUTH_ID` | Client key / ID OAuth BTN | Header `X-CLIENT-KEY` pada permintaan access token dan bagian string-to-sign token: `BTN_OAUTH_ID|X-TIMESTAMP`. |
| `BTN_PRIVATE_KEY` | Private key RSA milik Baraja | Menandatangani permintaan access token dengan `RSA-SHA256`. Nilai multiline dapat disimpan dengan `\\n`; service mengubahnya menjadi newline. |
| `BTN_API_KEY` | Apikey ID / Partner ID request keluar | Header `X-PARTNER-ID` saat Baraja memanggil API BTN. **Ini bukan Partner ID callback Baraja.** |
| `BTN_SECRET_KEY` | Secret key HMAC BTN | Membuat `X-SIGNATURE` untuk request generate, query, cancel, dan refund dengan HMAC-SHA512. |
| `BTN_MERCHANT_ID` | ID merchant BTN | Field `merchantId` di body request. Default source adalah nilai placeholder `000000000000000`; jangan gunakan placeholder untuk transaksi nyata. |
| `BASE_URL` | URL asal aplikasi Baraja | Dikirim sebagai header `Origin` pada request service ke BTN; bukan key rahasia. |
| `CHANNEL-ID` | ID channel | Nilai saat ini dikodekan di service sebagai `02030`; bukan environment key. |
| `BTN_TERMINAL_ID` / `terminalId` | ID terminal merchant | Generate QR memakai `BTN_TERMINAL_ID` jika diisi; jika tidak, tetap memakai 16 digit nol untuk kompatibilitas. Cancel/refund dapat menerima `terminalId` pada request. Gunakan nilai yang BTN daftarkan untuk environment merchant tersebut. |

### Kredensial callback BTN ke Baraja

| Environment | Jenis | Dipakai untuk |
| --- | --- | --- |
| `BTN_CALLBACK_PARTNER_ID` | Partner ID callback Baraja | Nilai utama yang dicocokkan dengan header masuk `X-PARTNER-ID` BTN. Berbeda dari `BTN_API_KEY`; BTN perlu mendaftarkan nilai callback ini. |
| `BTN_CALLBACK_SIGNATURE_MODE` | Mode validasi signature (`RSA` atau `HMAC`) | Default `RSA`. |
| `BTN_CALLBACK_PUBLIC_KEY` | Public key BTN | Wajib untuk mode `RSA`; memvalidasi `X-SIGNATURE` atas string-to-sign `POST:<endpoint>:<bodyHash>:<timestamp>`. |
| `BTN_CALLBACK_SECRET_KEY` | Shared secret callback | Wajib untuk mode `HMAC`; memvalidasi signature HMAC-SHA512. Dalam mode ini header `Authorization: Bearer ...` juga menjadi bagian string-to-sign. |
| `BTN_CALLBACK_ENDPOINT` | Path callback untuk string-to-sign | Default `/api/snap/v1/qr/qr-mpm-notify`. Harus sama dengan path yang digunakan BTN untuk signature callback. |

Middleware callback juga memvalidasi:

- `X-EXTERNAL-ID`: 1–36 karakter ASCII alfanumerik, underscore, atau hyphen.
- `CHANNEL-ID`: 1–5 digit.
- `X-TIMESTAMP`: format RFC 3339 dengan zona waktu, dan selisih waktu maksimal
  300 detik.
- `X-PARTNER-ID`: harus sama dengan `BTN_CALLBACK_PARTNER_ID` atau, bila BTN
  memang mengirimkannya, `BTN_CALLBACK_OAUTH_CLIENT_ID`.
- `X-SIGNATURE`: wajib dan selalu diverifikasi dengan public key/secret yang
  dikonfigurasi. Jangan menonaktifkan verifikasi signature untuk mengatasi
  kredensial yang belum tersedia.

Untuk mode RSA, body hash adalah SHA-256 hex dari JSON body yang
diserialisasi. String-to-sign yang diverifikasi:

```text
POST:<BTN_CALLBACK_ENDPOINT>:<sha256-hex-body>:<X-TIMESTAMP>
```

Untuk mode HMAC, format string-to-sign yang diverifikasi:

```text
POST:<BTN_CALLBACK_ENDPOINT>:<bearer-token>:<sha256-hex-body>:<X-TIMESTAMP>
```

### OAuth untuk pengambilan Partner ID callback

OAuth ini adalah jalur konfigurasi callback BTN ke Baraja, bukan access token
Baraja untuk memanggil API BTN.

| Environment | Jenis | Catatan |
| --- | --- | --- |
| `BTN_CALLBACK_OAUTH_CLIENT_ID` | Client ID OAuth callback | BTN mengirimkannya melalui Basic Auth pada endpoint token. Pada callback, nilai ini juga diterima sebagai `X-PARTNER-ID` jika BTN mengirimkannya di header tersebut. |
| `BTN_CALLBACK_OAUTH_CLIENT_SECRET` | Client secret OAuth callback | Minimal 32 karakter menurut middleware. Berbeda dari seluruh kredensial outbound BTN. |
| `BTN_CALLBACK_OAUTH_TOKEN_SECRET` | Secret penandatangan JWT internal Baraja | Minimal 32 karakter; menandatangani access token internal dengan HS256. Jangan gunakan `JWT_SECRET`. |

Urutan akses BTN untuk memperoleh Partner ID callback:

1. BTN meminta token ke `POST /api/snap/btn-qris/oauth/token` menggunakan Basic
   Auth (`client_id:client_secret`) dan body
   `grant_type=client_credentials`.
2. Token berlaku 900 detik dan memiliki scope
   `btn:callback-partner-id:read`.
3. BTN meminta `GET /api/btn-qris/callback-partner-id` dengan
   `Authorization: Bearer <access_token>`.
4. Baraja mengembalikan nilai `BTN_CALLBACK_PARTNER_ID` yang telah
   dikonfigurasi.

Prosedur integrasi BTN secara operasional juga dijelaskan di
[BTN_QRIS_CALLBACK_PARTNER_ID.md](./BTN_QRIS_CALLBACK_PARTNER_ID.md).

## Signature request Baraja ke BTN

### Permintaan access token

1. Timestamp dibuat dalam format ISO-8601 offset `+07:00`.
2. String-to-sign: `BTN_OAUTH_ID|X-TIMESTAMP`.
3. String tersebut ditandatangani dengan private key Baraja menggunakan
   SHA256withRSA.
4. Service mengirim `POST /snap/v1/access-token/b2b` ke BTN dengan body:

   ```json
   {
     "grantType": "client_credentials",
     "additionalInfo": {}
   }
   ```

5. Token pada `accessToken` dipakai untuk request API BTN berikutnya.

### Request generate/query/cancel/refund

Untuk setiap request, service membuat `X-EXTERNAL-ID` baru sepanjang 16
karakter hex alfanumerik, membuat timestamp baru, lalu:

1. Mengubah body menjadi JSON minified.
2. Menghitung SHA-256 body dalam format hex lowercase.
3. Membentuk string-to-sign:

   ```text
   <HTTP_METHOD>:<PATH>:<accessToken>:<sha256-hex-body>:<X-TIMESTAMP>
   ```

4. Menandatangani string dengan HMAC-SHA512 memakai `BTN_SECRET_KEY`, hasil
   Base64 dikirim sebagai `X-SIGNATURE`.
5. Mengirim header `Authorization: Bearer <accessToken>`,
   `X-PARTNER-ID: BTN_API_KEY`, `X-TIMESTAMP`, `X-SIGNATURE`,
   `X-EXTERNAL-ID`, `CHANNEL-ID: 02030`, serta `Content-Type:
   application/json`.

Path BTN yang dipakai service:

| Operasi | Path BTN |
| --- | --- |
| Access token | `/snap/v1/access-token/b2b` |
| Generate QR MPM | `/snap/v1/qr/qr-mpm-generate` |
| Query QR MPM | `/snap/v1/qr/qr-mpm-query` |
| Cancel QR MPM | `/snap/v1.0/qr/qr-mpm-cancel` |
| Refund QR MPM | `/snap/v1.0/qr/qr-mpm-refund` |

## Referensi transaksi: bukan secret/key

| Nama | Asal dan fungsi |
| --- | --- |
| `orderId` / `partnerReferenceNo` | Referensi order Baraja yang dikirim ke BTN; service mengirimkannya dalam huruf kapital untuk memenuhi format BTN. Bukan secret. |
| `referenceNo` / `originalReferenceNo` | Referensi transaksi yang dikembalikan BTN dan dapat dipakai untuk query/cancel/refund sesuai request. Bukan secret. |
| `partnerRefundNo` | Referensi refund yang dibuat oleh partner untuk request refund; harus menjadi identitas refund yang sesuai aturan BTN. Bukan secret. |
| `X-EXTERNAL-ID` | ID unik per request SNAP, 16 karakter alfanumerik. Berbeda dari referensi order. |
| `qrContent` | Payload QR yang diberikan BTN dan ditampilkan kepada pelanggan. Bukan credential. |

## Catatan implementasi yang perlu diperhatikan

- Handler generate saat ini hanya memeriksa bahwa `orderId` dan `amount`
  tersedia; amount harus tetap divalidasi oleh pemanggil terhadap total order
  yang benar.
- `isWebOrder` diterima oleh handler generate, tetapi saat ini tidak mengubah
  pemilihan model order: handler menggunakan model `Order`.
- Route generate/query/cancel/refund saat ini tidak memasang middleware
  autentikasi pada deklarasi route. Pastikan aksesnya dibatasi di lapisan
  jaringan/gateway atau tambahkan autentikasi aplikasi sebelum digunakan
  sebagai endpoint publik.
- Handler callback mencari Payment menggunakan
  `originalPartnerReferenceNo`, lalu mencari Order menggunakan `order_id`
  dari record Payment. Karena itu referensi order yang dikirim saat generate
  harus konsisten dengan record order Baraja.
- Hasil query mengembalikan `latestTransactionStatus` BTN; mapping perubahan
  Order/Payment di kode dilakukan oleh callback handler.
- Hindari fallback `BTN_MERCHANT_ID` placeholder dan terminal default untuk
  transaksi production. Set konfigurasi merchant/terminal yang diberikan BTN
  dan pastikan panjang serta format sesuai kontrak BTN.
- Jika aplikasi payer menyatakan merchant tidak ditemukan, periksa provisioning
  dan status aktif Merchant ID/Terminal ID pada environment BTN yang sama serta
  gunakan kanal test payer yang disediakan BTN. Status query `4045101
  Transaction Not Found` hanya menyatakan transaksi tidak ditemukan untuk
  referensi yang ditanyakan; itu bukan bukti pembayaran berhasil dan bukan
  perbaikan atas konfigurasi merchant.
