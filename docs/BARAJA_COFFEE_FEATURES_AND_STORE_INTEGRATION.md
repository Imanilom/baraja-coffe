# Baraja Coffee: Fitur, Modul, dan Integrasi Baraja Store

Dokumen ini memberikan peta fitur Baraja Coffee berdasarkan route API, halaman admin, layanan, dan aplikasi mobile yang ada di repository. Untuk katalog Baraja Store dan alur lintas sistem dari sisi Store, lihat [dokumentasi Baraja Store](../../baraja-storee/docs/BARAJA_STORE_FEATURES_AND_COFFEE_INTEGRATION.md). Untuk detail payload receiving dan recovery event, lihat [panduan receiving integration](./receiving-integration/integration-api.md).

## 1. Arsitektur aplikasi

| Lapisan | Teknologi / tanggung jawab |
|---|---|
| API | Node.js, Express ES modules, MongoDB/Mongoose |
| Admin Web | React, React Router, Redux; manajemen POS, inventori, menu, laporan, dan administrasi |
| Mobile | Flutter; alur pelanggan seperti katalog, pesanan, checkout, pembayaran, histori, voucher, dan profil |
| Pekerja latar | Queue/worker, cron, dan job untuk notifikasi, pembayaran, stok, dan operasi terjadwal |
| Integrasi | REST, shared secret untuk Store, OAuth berscope untuk laporan POS, dan event/outbox untuk receiving |

`api/index.js` memasang API dengan prefix `/api` (dan callback pembayaran tertentu pada `/snap`). Peran dan izin berbeda menurut route; daftar di bawah adalah ringkasan domain, bukan pengganti pemeriksaan RBAC pada endpoint.

## 2. Modul fitur

### POS, pesanan, dan pembayaran

- **Pesanan dan checkout:** order lifecycle, cart, workstation, status transaksi, dan order edit/revision.
- **POS/kasir dan perangkat:** autentikasi kasir, staff POS, perangkat utama/tambahan, menu di perangkat, serta pengaturan outlet.
- **Pembayaran:** metode pembayaran, status pembayaran, callback BTN QRIS, expiry/monitoring pembayaran, dan refund.
- **Cetak dan bukti:** konfigurasi struk, layout/design struk, print, dan public receipt.
- **Tabel dan reservasi:** manajemen meja/layout, QR meja, reservasi reguler dan reservasi grup.

### Menu, resep, bahan, dan inventori

- **Menu dan kategori:** CRUD item/kategori, assign kategori, varian, topping, addon, harga massal, dan resep campuran.
- **Bahan baku dan stok:** master produk/bahan, kategori, gudang, stok gudang, stock card, stok masuk/keluar, transfer, dan stock opname.
- **Produksi:** production list, stok produksi, dan pengurangan bahan dari resep.
- **Resep menu:** resep menyimpan bahan utama/pendukung, opsi menu, dan bumbu campuran. Hasil batch campuran diekspansi proporsional ke bahan mentah untuk kalkulasi HPP, stok menu, dan pemakaian.
- **Receiving terintegrasi:** penerimaan barang dari Store, verifikasi, approval, posting stok, dan ledger movement.
- **Waste:** penerimaan/waste stok, mapping item dan gudang, serta pergerakan stok.
- **Rekonsiliasi penjualan:** pembandingan konsumsi bahan resep dengan stock movement penjualan; item atau opsi yang tidak terpetakan perlu ditinjau.

### Prep batch dan unit stock scanner

- `Product.trackingMode` mendukung `NONE`, `BATCH`, dan `UNIT`; produk lama dimigrasikan ke `NONE`.
- Outlet memiliki `prepTracking.enabled`, default `false`; aktifkan per outlet dari halaman admin **Prep Batch & Stock QR** setelah konfigurasi produk siap.
- Prep definition menentukan bahan input, output tracked `UNIT`, kuantitas per unit, toleransi yield, dan shelf life. Batch mengikuti alur `DRAFT` → `PENDING_APPROVAL` → `APPROVED` → `POSTED` (atau `REJECTED`).
- Admin membuka `/admin/inventory/prep-tracking`; API berada di `/api/product/prep` untuk definisi, batch, label, daftar order yang bisa discan, dan status scan.
- Store menyediakan halaman `/prep-stock` untuk memilih outlet, gudang, definisi prep, dan jumlah porsi. Aksi approval, posting, dan label QR memanggil API integrasi Coffee; stok tetap dimiliki dan diposting oleh Coffee.
- Posting berjalan melalui BullMQ worker inventory yang sudah ada (`orderQueue`) dengan job type `prep_inventory`. Worker mengurangi bahan input, menambah stok output, menulis `StockMovement` idempotent, dan membuat unit/label QR dalam satu MongoDB transaction. Worker penjualan yang lama melewati debit resep untuk produk `UNIT` pada outlet prep-enabled agar scan tidak mendebit stok dua kali.
- Admin web Coffee menerima scanner USB/Bluetooth mode keyboard melalui kolom scan pada halaman prep; scanner mengirim token saat tombol Enter terbaca. Aplikasi mobile staf tetap menyediakan **Prep Stock Scanner** berbasis kamera. Keduanya mengirim attempt idempotent ke worker; worker memeriksa label, expiry, order/item, resep UNIT, dan stok, lalu mengurangi stok dan menandai unit sebagai `CONSUMED`.
- Label QR dari Store dicetak melalui browser print dialog dengan layout default 50 × 30 mm. Printer harus sudah terpasang pada komputer dan ukuran label yang sesuai dipilih/dikonfigurasi melalui driver.
- Role mengandalkan permission `prep.create`, `prep.approve`, `prep.print`, `prep.consume`, dan `prep.report`. Set `PREP_QR_SECRET` dengan secret acak minimal 32 karakter di backend untuk mengaktifkan penerbitan dan verifikasi label.
- Scan online diantrikan di worker dan statusnya dapat dipolling; mobile belum menyimpan scan untuk sinkronisasi offline. `InventoryLot` juga belum diisi dari receiving, sehingga posting batch masih menggunakan `ProductStock` sebagai sumber saldo. Aktifkan lot lintas receiving/pengeluaran secara terpisah agar saldo tidak menyimpang.
- Migrasi fondasi: `npm run migrate:prep-tracking-foundation`. Tes: `npm run test:prep-tracking-foundation` dan `npm run test:prep-tracking-workflow`.

### Penjualan, pelanggan, dan pemasaran

- **Laporan sales:** transaksi, produk, kategori, outlet, perangkat, metode pembayaran, digital payment, rentang harian/bulanan/jam, tipe transaksi, pelanggan, event, dan ringkasan.
- **Promosi:** promo khusus/otomatis, diskon produk, bundling, voucher, poin, loyalty program, dan loyalty level.
- **Pelanggan:** profil/customer management, rating, favorites, customer display, dan public receipt.
- **Event dan tiket:** pengelolaan event, penjualan/laporan event, dan ticketing.
- **Konten/notifikasi:** content management, FCM, notifikasi, dan pengaturan tampilan/sidebar.

### Keuangan dan operasional

- Laporan operasional dan laba, tax/service, pemasukan pajak, revenue, komisi, expenditure, installment, dan rekonsiliasi.
- Pengelolaan outlet, lokasi/area, gudang, aset, target penjualan, dan konfigurasi aplikasi.
- HR: karyawan, departemen, jadwal, absensi, fingerprint, payroll/gaji, dan laporan HR.
- Akuntansi, histori, activity logs, analytics, chatbot, serta administrasi role dan akses.

### Peta route frontend admin

Route utama menggunakan `/admin/*`; modul yang ditampilkan meliputi dashboard/restaurant analytics, menu/kategori/resep, purchase order/shopping list/expenditure/supplier, laporan sales/operasional/profit, inventori, receiving, reservasi/meja, pajak/service, outlet, event, promosi/voucher/loyalty, customer, device/billing, HR, storage, settings/integration, user/role/sidebar, dan logs. Aplikasi mobile pelanggan memiliki login/register/OTP, katalog/store, order/checkout, pembayaran/status, histori, voucher, dan profil.

## 3. Peta API

Route berikut dipasang oleh `api/index.js`; sejumlah route menggunakan handler bersama dan sebagian akses hanya tersedia untuk peran tertentu.

| Domain | Prefix |
|---|---|
| Pesanan/POS | `/api`, `/api/orders`, `/api/staff`, `/api/workstation`, `/api/revision`, `/api/dewaadmin/orders` |
| Integrasi & receiving | `/api/integration` |
| Identitas & akses | `/api/auth`, `/api/cashierauth`, `/api/user`, `/api/roles`, `/api/sidebar`, `/api/app-config`, `/api/devices` |
| Menu & katalog | `/api/menu`, `/api/product`, `/api/storage`, `/api/marketlist`, `/api/gro`, `/api/warehouses`, `/api/location` |
| Pembayaran | `/api/paymentlist`, `/api/snap`, `/snap`, `/api/refunds`, `/api/tax-service` |
| Penjualan & laporan | `/api/report`, `/api/analytics`, `/api/history`, `/api/accounting`, `/api/attendance`, `/api/hr` |
| Pelanggan & promosi | `/api/customer-profiles`, `/api/customer-display`, `/api/favorites`, `/api/rating`, `/api/promotion`, `/api/vouchers`, `/api/notifications`, `/api/fcm` |
| Outlet & pengalaman | `/api/areas`, `/api/outlet`, `/api/tables`, `/api/reservations`, `/api/reservations-gro`, `/api/event`, `/api/ticket`, `/api/content` |
| Operasi/administrasi lainnya | `/api/assets`, `/api/commission`, `/api/receipt-setting`, `/api/logs`, `/api/dev`, `/api/chatbot`, `/api` (webhook/config dan route tambahan) |

Endpoint developer/test yang masih dipasang tetap perlu dibatasi di deployment sesuai kebijakan operasional; jangan menganggap semua route cocok untuk akses publik.

## 4. Integrasi Baraja Store

### 4.1 Prinsip data dan pemetaan

- Store mengelola produk pembelian, pemasok, marketlist, pembelian, invoice, dan pengajuan receiving.
- Coffee mengelola ingredient, gudang Coffee, stok, resep, menu, dan pergerakan stok POS.
- ID Store adalah `externalId`; ID Coffee adalah `internalId`. Mapping produk Coffee menghubungkan satu produk Store ke satu bahan Coffee aktif.
- `sourceUnit` adalah satuan pembelian Store; `inventoryUnit` adalah satuan stok Coffee. `conversionFactor` adalah jumlah unit Coffee untuk satu unit Store.
- Contoh: `1 pack Store = 250 gram Coffee`; receiving `4 pack` menambah `1.000 gram`. Faktor harus positif. Untuk konversi khusus, administrator mengisi faktor eksplisit.
- Produk Store yang belum memiliki bahan Coffee dibuat melalui halaman konversi Store dengan memilih satuan stok/resep Coffee dan faktor pembelian-ke-stok. Contoh: `1 ikat pisang = 1.000 gram`; resep Coffee memakai bahan yang sama dalam gram, misalnya 250 gram per porsi.
- Produk Store dan bahan Coffee yang sudah ada dapat dipetakan dari halaman konversi atau editor produk Store. Produk yang belum dipetakan tidak dibuat otomatis saat disimpan atau dipakai di resep, agar satuan inventori tidak ditentukan tanpa konfirmasi.

Model mapping tersimpan di Coffee `IntegrationMapping` dengan `sourceSystem: BARAJA_STORE`, `entityType: PRODUCT`, Store product ID, Coffee product ID, source/inventory unit, dan conversion factor.

### 4.2 Receiving dan callback

1. Store menerbitkan outbox event receiving yang dapat dicoba ulang.
2. Coffee menerima event secara idempotent pada `/api/integration/receivings`.
3. Inventory/operational memeriksa item, pemasok, gudang, jumlah, satuan, dan waste.
4. Receipt diverifikasi, diajukan approval, disetujui role yang berwenang, lalu diposting.
5. Coffee memperbarui stok bahan, movement ledger, dan stok menu dalam transaction-capable MongoDB.
6. Coffee mengirim status receiving dan referensi movement ke Store. Callback yang gagal dicoba lagi.

Penerimaan yang di-approve memesan kuantitas pembelian tersisa; posting mengonsumsi reservation dengan perlindungan idempotent. Pemasok/produk/unit tidak terpetakan, pembelian ambigu, atau jumlah melebihi saldo harus diperbaiki sebelum proses dapat dilanjutkan.

### 4.3 Endpoint server-to-server dari Store

Endpoint Coffee di bawah `/api/integration` menggunakan shared-secret middleware:

| Method dan path | Tujuan |
|---|---|
| `POST /receivings` | Terima event receiving Store |
| `POST /wastes` | Terima waste Store dan debit stok terkait |
| `GET /store/inventory` | Ekspor bahan, gudang, stok, serta stok menu |
| `GET /store/recipes` | Ekspor resep, menu, dan bahan |
| `POST /store/recipe-mixes`, `PUT/DELETE /store/recipe-mixes/:mixId` | Kelola bumbu campuran beserta hasil batch dan bahan |
| `PUT /store/product-mappings` | Simpan/nonaktifkan mapping produk Store ↔ Coffee |
| `POST /store/ingredients/sync-store-product` | Membuat atau menghubungkan ingredient dari produk Store |
| `POST /store/ingredients`, `PUT/DELETE /store/ingredients/:productId` | Kelola ingredient melalui integrasi |
| `PUT /store/ingredients/:productId/stock` | Penyesuaian stok dari proses berizin |
| `GET /store/prep/workspace`, `/store/prep/definitions`, `/store/prep/batches` | Data outlet/gudang, definisi prep, dan batch untuk Store |
| `POST /store/prep/batches`, `/store/prep/batches/:batchId/submit` | Membuat dan mengajukan batch dari Store |
| `POST /store/prep/batches/:batchId/decision`, `/store/prep/batches/:batchId/post` | Approval dan posting stok prep |
| `GET /store/prep/batches/:batchId/labels` | Mengambil QR unit setelah posting sukses |
| `POST /store/recipes`, `PUT /store/recipes/:recipeId` | Kelola resep terintegrasi |

Coffee mengambil detail receipt dan mengirim callback ke Store:

- Store `GET /api/v1/integration/goods-receipts/:id` — export data penerimaan untuk Coffee.
- Store `POST /api/v1/integration/receiving-status` — simpan status dan referensi movement Coffee.
- Store `POST /api/v1/integration/receipts/:id/sync` — antrekan ulang sinkronisasi dengan otorisasi pengguna yang sesuai.

### 4.4 Waste, resep, dan reconciliation

- Waste dari receiving dikirim bersama receipt; waste sesudah receiving dikirim sebagai event terpisah.
- Coffee adalah sumber ledger stok dan menghitung stok menu dari resep. Store tidak membuat saldo stok Coffee kedua.
- Store dapat mengelola RecipeMix Coffee dan memakai mix siap-pakai dalam resep menu. Kuantitas resep memakai satuan hasil batch; mix draft atau unit yang tidak cocok ditolak. Perubahan mix memperbarui HPP serta kalibrasi stok menu terkait, dan mix yang masih dipakai tidak dapat dihapus.
- Resep dengan bahan utama menentukan portion/ketersediaan menu; bahan pendukung dan opsi menu tetap dicatat untuk pemakaian dan biaya.
- Endpoint rekonsiliasi sales di Coffee membandingkan konsumsi resep yang diharapkan dengan movement POS; unit/menu yang tidak cocok ditandai untuk pemeriksaan.
- Stock opname Store mengimpor workbook multi-sheet dan dapat membuat Store product serta menghubungkannya ke Coffee. Konversi yang diketahui digunakan saat penyesuaian; unit yang tidak cocok ditolak dengan pesan untuk mengatur mapping.

### 4.5 Konfigurasi dan pemulihan

Konfigurasi backend:

- Coffee: `BARAJA_STORE_API_URL`, `BARAJA_STORE_INTEGRATION_SECRET`.
- Store: `BARAJA_AMPHITHEATER_API_URL`, `BARAJA_STORE_INTEGRATION_SECRET`.

URL adalah base URL layanan. Gunakan shared secret berentropi tinggi melalui secret manager dan jangan pernah commit/publish nilainya. Workers membutuhkan URL/secret; bila konfigurasi tidak ada, integrasi terkait tidak aktif.

Event Store dan Coffee memakai retry/outbox untuk kegagalan sementara. Perbaiki mapping atau data sumber lalu lakukan retry melalui jalur aplikasi. Jangan menghapus event, receipt yang sudah diposting, atau movement ledger untuk “memperbaiki” stok. Untuk detail status, payload, batas kuantitas, waste, rollback/reversal, dan monitoring, ikuti [panduan receiving integration](./receiving-integration/integration-api.md).

## 5. OAuth laporan penjualan Coffee

Coffee mengekspos API OAuth tersendiri pada `/api/store`:

| Endpoint | Scope | Data |
|---|---|---|
| `POST /api/store/oauth/token` | Client credentials | Bearer token dengan masa berlaku terbatas |
| `GET /api/store/revenue` | `store:revenue:read` | Revenue harian dan jumlah order selesai |
| `GET /api/store/sales-income` | `store:sales-income:read` | Pemasukan per metode pembayaran |
| `GET /api/store/product-sales` | `store:product-sales:read` | Kuantitas/subtotal produk terjual dan opsi item |

Laporan tersebut dihitung dari koleksi transaksi Coffee. API berbeda dari shared-secret receiving dan tidak berarti Store adalah sumber order yang ditarik oleh endpoint ini. Kontrak dan parameter tanggal/scopes tercatat di [dokumentasi OAuth yang tersedia](./BARAJA_STORE_OAUTH.md); pastikan implementasi deployment dan route yang aktif sudah diverifikasi sebelum dipakai sebagai sumber laporan produksi.

## 6. Dokumen terkait dan validasi

- [Receiving integration API dan workflow](./receiving-integration/integration-api.md)
- [Panduan OAuth laporan](./BARAJA_STORE_OAUTH.md)
- Tes integrasi Store inventory: `api/test/store-inventory-integration.test.js`
- Tes receiving: `api/test/receiving-integration.test.js`

Dokumen ini adalah katalog modul pada source saat ini; fitur, role, dan endpoint dapat berbeda antar-environment karena konfigurasi deployment.
