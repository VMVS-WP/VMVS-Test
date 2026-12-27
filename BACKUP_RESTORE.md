# Database Backup & Restoration Guide

Vocal Mastery Voice Studio stores its studio database in a single JSON file (`studio-db.json`, mounted at `/var/data/studio-db.json` on Render). **No video files are stored on the server** — students paste shareable links from YouTube (Unlisted/Public), Vimeo, or Google Drive.

## How Backups Work

1. **Atomic Disk Writes + Rolling Local Backup**
   - Every save writes to a temporary file, flushes it to disk (`fsync`), and atomically replaces `studio-db.json`.
   - On startup (and during daily backup runs), a validated copy is written to `/var/data/studio-db.last-good.json`.
   - If `studio-db.json` is ever corrupted or unreadable, the server **never** overwrites it with an empty database. It saves the unreadable file aside as `studio-db.json.corrupted-<timestamp>` and attempts recovery from `studio-db.last-good.json`.

2. **Automatic Daily Encrypted Offsite Backups (Cloudflare R2)**
   - Runs automatically in the background once every 24 hours without interrupting bookings or payments.
   - Before uploading, the server validates JSON integrity, required collections, and checks that user/booking counts did not drop sharply.
   - The snapshot is encrypted with **AES-256-GCM** using `BACKUP_ENCRYPTION_KEY` (format: `.vmvsbak`).
   - After uploading to Cloudflare R2 under `vmvs-backups/`, the server re-reads the uploaded file to verify its size matches.
   - Backups older than **30 days** are automatically removed, while **the newest valid backup is always preserved**.

3. **Manual Administrator Download**
   - Sign in as Master Administrator → **Teacher Workspace → Master Admin Console → Readiness Checklist & Alerts → Database Backups & Recovery**.
   - Click **Download Backup (JSON)** (for immediate inspection or emergency offline copy) or **Download Encrypted** (when `BACKUP_ENCRYPTION_KEY` is configured).

## Critical Keys to Save Safely

Save a private copy of these environment variables from Render Dashboard in your password manager (never commit them to GitHub or send them by email):

- `BACKUP_ENCRYPTION_KEY` — required to decrypt `.vmvsbak` offsite backups.
- `GOOGLE_TOKEN_ENCRYPTION_KEY` — required to decrypt saved Google Calendar refresh tokens after a restore. *(If lost, restoring still works; teachers simply click "Reconnect Google Calendar" once.)*
- `SESSION_SECRET` — signs active login sessions.

---

## Step-by-Step Restore Procedure (Render)

### Option A: Restore from a Manual JSON Download
1. Open the **Render Dashboard** → select `vocal-mastery-api` → open **Shell**.
2. Back up the current file before changing anything:
   ```bash
   cp /var/data/studio-db.json /var/data/studio-db.before-restore-$(date +%Y%m%d-%H%M%S).json
   ```
3. Copy your verified backup file to `/var/data/studio-db.restore.json` (or upload via temporary secure transfer / base64 paste).
4. Validate that it parses cleanly as JSON before replacing:
   ```bash
   node -e "const d = JSON.parse(require('fs').readFileSync('/var/data/studio-db.restore.json','utf8')); console.log('Users:', d.users.length, 'Bookings:', d.bookings.length, 'Teachers:', d.teachers.length);"
   ```
5. Atomically swap it into place and refresh the local last-good copy:
   ```bash
   mv /var/data/studio-db.restore.json /var/data/studio-db.json
   cp /var/data/studio-db.json /var/data/studio-db.last-good.json
   ```
6. Click **Manual Deploy / Restart Service** in Render Dashboard.
7. Check `https://<your-render-url>/api/health` and confirm `"ok": true` and `"dbStatus": "ok"`.

### Option B: Decrypt & Restore an Encrypted `.vmvsbak` Backup from Cloudflare R2
1. Download the desired `.vmvsbak` file from your Cloudflare R2 bucket (`vmvs-backups/vmvs-studio-db-....vmvsbak`).
2. On your computer (with Node.js installed), decrypt it into `restored-studio-db.json`:
   ```bash
   BACKUP_ENCRYPTION_KEY="YOUR_SAVED_KEY" node -e "
   const fs = require('fs'), crypto = require('crypto');
   const env = fs.readFileSync(process.argv[1], 'utf8').trim();
   if (!env.startsWith('VMVSBAK1:')) throw new Error('Invalid backup prefix');
   const [ivB64, tagB64, dataB64] = env.slice(9).split(':');
   const key = crypto.createHash('sha256').update(process.env.BACKUP_ENCRYPTION_KEY.trim()).digest();
   const dec = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
   dec.setAuthTag(Buffer.from(tagB64, 'base64'));
   const plain = Buffer.concat([dec.update(Buffer.from(dataB64, 'base64')), dec.final()]).toString('utf8');
   const parsed = JSON.parse(plain);
   fs.writeFileSync('restored-studio-db.json', JSON.stringify(parsed, null, 2));
   console.log('Decrypted OK -> Users:', parsed.users.length, 'Bookings:', parsed.bookings.length);
   " path/to/vmvs-studio-db-YYYY-MM-DDTHH-MM-SSZ.vmvsbak
   ```
3. Follow **Option A (steps 1–7)** using `restored-studio-db.json`.
4. Delete the plaintext `restored-studio-db.json` from your computer once recovery is verified.

---

## What To Do If `studio-db.json.corrupted-*` Appears

1. Do **not** delete the `.corrupted-*` file until support has reviewed it.
2. Check `/api/health` and the **Database Backups & Recovery** panel in the Admin Console.
3. If `"dbStatus"` says `"recovered_from_local_backup"`, immediately download a fresh backup, inspect the preserved `.corrupted-*` file if needed, and restore/confirm the latest valid data onto `/var/data/studio-db.json` before restarting.
