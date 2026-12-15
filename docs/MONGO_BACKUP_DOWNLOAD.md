# Unduh Backup MongoDB dari VPS ke Komputer

Dokumen ini menjelaskan cara mengunduh backup MongoDB produksi dari VPS `43.134.70.28` ke komputer lokal.

Backup dibuat otomatis oleh VPS setiap hari pukul 02:00 dan disimpan di:

```text
/home/ubuntu/baraja-coffe/backups/
```

Backup tidak disimpan langsung ke GitHub. File backup berisi data produksi dan tidak boleh dikomit ke repository.

## 1. Persyaratan

Pada komputer lokal, pastikan tersedia:

- Bash (`Git Bash` pada Windows)
- `ssh`
- `scp`
- `sha256sum` atau `shasum`
- SSH private key untuk user `ubuntu`

Contoh private key:

```text
C:/Users/NAMA_USER/.ssh/id_ed25519
```

Jika private key belum ada, gunakan password SSH secara interaktif dengan menghapus variabel `SSH_KEY`.

## 2. Unduh Backup Terbaru

Masuk ke folder repository, lalu jalankan:

```bash
bash scripts/download-mongo-backup.sh
```

Default skrip:

- Host: `43.134.70.28`
- User: `ubuntu`
- Port SSH: `22`
- Folder remote: `/home/ubuntu/baraja-coffe/backups`
- Folder lokal: `mongo-backups/`
- Database: `prod`

Jika menggunakan SSH key:

```bash
SSH_KEY="C:/Users/NAMA_USER/.ssh/id_ed25519" \
bash scripts/download-mongo-backup.sh
```

File backup terbaru akan tersimpan di:

```text
mongo-backups/baraja-prod-TANGGAL-WAKTU.archive.gz
```

Skrip akan:

1. Mencari backup terbaru di VPS.
2. Mengunduh file melalui SCP.
3. Menghitung SHA-256 lokal dan remote.
4. Menolak file jika checksum tidak sama.

## 3. Unduh File Backup Tertentu

Gunakan nama file yang ingin diunduh:

```bash
SSH_KEY="C:/Users/NAMA_USER/.ssh/id_ed25519" \
bash scripts/download-mongo-backup.sh \
  baraja-prod-20261215-132218.archive.gz
```

Atau:

```bash
BACKUP_FILE="baraja-prod-20261215-132218.archive.gz" \
SSH_KEY="C:/Users/NAMA_USER/.ssh/id_ed25519" \
bash scripts/download-mongo-backup.sh
```

## 4. Mengubah Lokasi atau VPS

Contoh menggunakan folder lokal lain:

```bash
LOCAL_BACKUP_DIR="/d/backup-mongo" \
SSH_KEY="C:/Users/NAMA_USER/.ssh/id_ed25519" \
bash scripts/download-mongo-backup.sh
```

Contoh menggunakan VPS atau user SSH lain:

```bash
SSH_HOST="IP_VPS_BARU" \
SSH_USER="ubuntu" \
SSH_PORT="22" \
SSH_KEY="C:/Users/NAMA_USER/.ssh/id_ed25519" \
bash scripts/download-mongo-backup.sh
```

Jika file lokal sudah ada, skrip akan berhenti agar tidak menimpa file. Untuk mengganti file yang sudah ada:

```bash
OVERWRITE=1 bash scripts/download-mongo-backup.sh
```

## 5. Memeriksa Backup

Setelah unduh, periksa ukuran dan checksum:

```bash
ls -lh mongo-backups
sha256sum mongo-backups/baraja-prod-*.archive.gz
```

Untuk dry-run restore menggunakan Docker:

```bash
docker run --rm \
  --network host \
  -v "$(pwd)/mongo-backups:/backup" \
  mongo:7 \
  mongorestore \
  --uri "$MONGO_URI" \
  --archive="/backup/baraja-prod-20261215-132218.archive.gz" \
  --gzip \
  --dryRun
```

Ganti nama file dan `MONGO_URI` sesuai kebutuhan. Jangan menaruh password MongoDB di command history atau repository.

## 6. Keamanan

- Simpan private key SSH dengan permission aman.
- Jangan komit folder `mongo-backups/`.
- Jangan upload backup produksi ke GitHub.
- Simpan backup lokal di storage terenkripsi.
- Sebelum restore produksi, ujikan restore pada database terpisah terlebih dahulu.
