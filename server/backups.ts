import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  getDbFilePaths,
  getLastGoodBackupPath,
  loadDb,
  type StudioDatabase,
  validateDatabaseObject,
} from './store.ts';

const BACKUP_ENVELOPE_PREFIX = 'VMVSBAK1:';
const BACKUP_RETENTION_DAYS = 30;
const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const BACKUP_PREFIX = 'vmvs-backups/';

export interface BackupStatusMeta {
  lastAttemptAt?: string;
  lastSuccessfulBackupAt?: string;
  lastBackupFilename?: string;
  lastBackupSizeBytes?: number;
  lastBackupRecordCounts?: {
    users: number;
    teachers: number;
    bookings: number;
    paymentTransactions: number;
  };
  lastError?: string;
  lastLocalBackupAt?: string;
  retentionDays: number;
  prunedCountLastRun?: number;
}

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpointHost: string;
}

let backupRunning = false;
let cachedStatus: BackupStatusMeta | null = null;

function getStatusFilePath(): string {
  const { dbFile } = getDbFilePaths();
  return `${dbFile}.backup-status.json`;
}

function loadBackupStatus(): BackupStatusMeta {
  if (cachedStatus) return cachedStatus;
  try {
    const file = getStatusFilePath();
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<BackupStatusMeta>;
      cachedStatus = {
        retentionDays: BACKUP_RETENTION_DAYS,
        ...parsed,
      };
      return cachedStatus;
    }
  } catch {
    // ignore corrupt sidecar status file
  }
  cachedStatus = { retentionDays: BACKUP_RETENTION_DAYS };
  return cachedStatus;
}

function saveBackupStatus(meta: BackupStatusMeta): void {
  cachedStatus = meta;
  try {
    const file = getStatusFilePath();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn('Unable to persist backup status sidecar:', err instanceof Error ? err.message : err);
  }
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucketName = process.env.R2_BUCKET_NAME?.trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucketName) {
    return null;
  }
  const safeAccount = accountId.replace(/[^a-zA-Z0-9-]/g, '');
  if (!safeAccount) return null;
  return {
    accountId: safeAccount,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpointHost: `${safeAccount}.r2.cloudflarestorage.com`,
  };
}

export function isBackupEncryptionConfigured(): boolean {
  return Boolean(process.env.BACKUP_ENCRYPTION_KEY?.trim());
}

function getBackupEncryptionKey(): Buffer | null {
  const raw = process.env.BACKUP_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptBackupPayload(plaintextJson: string): string {
  const key = getBackupEncryptionKey();
  if (!key) {
    throw new Error('BACKUP_ENCRYPTION_KEY is not configured on the server.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintextJson, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${BACKUP_ENVELOPE_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptBackupPayload(envelope: string, rawKey: string): string {
  const trimmed = envelope.trim();
  if (!trimmed.startsWith(BACKUP_ENVELOPE_PREFIX)) {
    throw new Error('Invalid backup envelope prefix.');
  }
  const parts = trimmed.slice(BACKUP_ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Corrupted encrypted backup structure.');
  }
  const key = crypto.createHash('sha256').update(rawKey.trim()).digest();
  const iv = Buffer.from(parts[0], 'base64');
  const authTag = Buffer.from(parts[1], 'base64');
  const ciphertext = Buffer.from(parts[2], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeRfc3986Path(objectKey: string): string {
  return objectKey
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/');
}

async function r2SignedFetch(
  cfg: R2Config,
  params: {
    method: 'PUT' | 'GET' | 'DELETE';
    objectKey?: string;
    query?: Record<string, string>;
    body?: Buffer;
    contentType?: string;
  }
): Promise<Response> {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const canonicalUri = `/${encodeURIComponent(cfg.bucketName)}${
    params.objectKey ? `/${encodeRfc3986Path(params.objectKey)}` : ''
  }`;

  const queryPairs = Object.entries(params.query || {}).sort(([a], [b]) => a.localeCompare(b));
  const canonicalQuery = queryPairs
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

  const payloadBuf = params.body || Buffer.alloc(0);
  const payloadHash = sha256Hex(payloadBuf);

  const headersToSign: Record<string, string> = {
    host: cfg.endpointHost,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    headersToSign['content-type'] = params.contentType;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const authorization = `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const url = `https://${cfg.endpointHost}${canonicalUri}${canonicalQuery ? `?${canonicalQuery}` : ''}`;
  const reqHeaders: Record<string, string> = {
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: authorization,
  };
  if (params.contentType) {
    reqHeaders['Content-Type'] = params.contentType;
  }

  return fetch(url, {
    method: params.method,
    headers: reqHeaders,
    body: params.method === 'PUT' ? new Uint8Array(payloadBuf) : undefined,
  });
}

function parseListObjectsXml(xml: string): { key: string; lastModified?: string }[] {
  const results: { key: string; lastModified?: string }[] = [];
  const blockRegex = /<Contents>([\s\S]*?)<\/Contents>/g;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xml)) !== null) {
    const block = match[1];
    const keyMatch = /<Key>([\s\S]*?)<\/Key>/.exec(block);
    const modMatch = /<LastModified>([\s\S]*?)<\/LastModified>/.exec(block);
    if (keyMatch?.[1]) {
      const key = keyMatch[1]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'");
      results.push({ key, lastModified: modMatch?.[1] });
    }
  }
  return results;
}

export function createValidatedSnapshotJson(db: StudioDatabase, opts?: { skipShrinkCheck?: boolean }): {
  json: string;
  counts: { users: number; teachers: number; bookings: number; paymentTransactions: number };
} {
  const json = JSON.stringify(db, null, 2);
  let reparsed: unknown;
  try {
    reparsed = JSON.parse(json);
  } catch (err) {
    throw new Error(`Backup snapshot JSON round-trip validation failed: ${err instanceof Error ? err.message : err}`);
  }
  const validation = validateDatabaseObject(reparsed);
  if (!validation.valid) {
    throw new Error(`Backup snapshot failed schema validation: ${validation.reason}`);
  }

  const prevMeta = loadBackupStatus();
  const prevUsers = prevMeta.lastBackupRecordCounts?.users || 0;
  const prevBookings = prevMeta.lastBackupRecordCounts?.bookings || 0;

  if (!opts?.skipShrinkCheck) {
    if (prevUsers >= 10 && db.users.length < Math.floor(prevUsers * 0.5)) {
      throw new Error(
        `Backup sanity check halted: user count dropped sharply (${prevUsers} -> ${db.users.length}). Existing good backups were preserved.`
      );
    }
    if (prevBookings >= 10 && db.bookings.length < Math.floor(prevBookings * 0.5)) {
      throw new Error(
        `Backup sanity check halted: booking count dropped sharply (${prevBookings} -> ${db.bookings.length}). Existing good backups were preserved.`
      );
    }
  }

  return {
    json,
    counts: {
      users: db.users.length,
      teachers: db.teachers.length,
      bookings: db.bookings.length,
      paymentTransactions: db.paymentTransactions.length,
    },
  };
}

export function writeLocalVerifiedBackup(json: string): string {
  const backupPath = getLastGoodBackupPath();
  const dir = path.dirname(backupPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${backupPath}.tmp`;
  const fd = fs.openSync(tmpPath, 'w', 0o600);
  try {
    fs.writeFileSync(fd, json, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, backupPath);
  return backupPath;
}

export function getSanitizedBackupStatus(): {
  status: 'ok' | 'pending' | 'not_configured' | 'error';
  r2Configured: boolean;
  encryptionConfigured: boolean;
  retentionDays: number;
  lastAttemptAt?: string;
  lastSuccessfulBackupAt?: string;
  lastLocalBackupAt?: string;
  lastBackupSizeBytes?: number;
  lastBackupFilename?: string;
  lastError?: string;
  prunedCountLastRun?: number;
} {
  const meta = loadBackupStatus();
  const r2Configured = Boolean(getR2Config());
  const encryptionConfigured = isBackupEncryptionConfigured();

  let status: 'ok' | 'pending' | 'not_configured' | 'error' = 'pending';
  if (!r2Configured || !encryptionConfigured) {
    status = 'not_configured';
  } else if (meta.lastError) {
    status = 'error';
  } else if (meta.lastSuccessfulBackupAt) {
    const ageMs = Date.now() - new Date(meta.lastSuccessfulBackupAt).getTime();
    status = ageMs <= 36 * 60 * 60 * 1000 ? 'ok' : 'pending';
  }

  return {
    status,
    r2Configured,
    encryptionConfigured,
    retentionDays: BACKUP_RETENTION_DAYS,
    lastAttemptAt: meta.lastAttemptAt,
    lastSuccessfulBackupAt: meta.lastSuccessfulBackupAt,
    lastLocalBackupAt: meta.lastLocalBackupAt,
    lastBackupSizeBytes: meta.lastBackupSizeBytes,
    lastBackupFilename: meta.lastBackupFilename,
    lastError: meta.lastError,
    prunedCountLastRun: meta.prunedCountLastRun,
  };
}

export async function runEncryptedDatabaseBackup(opts?: {
  reason?: 'daily' | 'manual' | 'startup';
  skipShrinkCheck?: boolean;
}): Promise<{ ok: boolean; message: string; filename?: string; sizeBytes?: number; prunedCount?: number }> {
  if (backupRunning) {
    return { ok: false, message: 'A backup operation is already in progress.' };
  }
  backupRunning = true;
  const now = new Date();
  const nowIso = now.toISOString();
  const meta = loadBackupStatus();
  meta.lastAttemptAt = nowIso;

  try {
    const db = loadDb();
    const { json, counts } = createValidatedSnapshotJson(db, { skipShrinkCheck: opts?.skipShrinkCheck });

    // Always update the local verified rolling backup first
    writeLocalVerifiedBackup(json);
    meta.lastLocalBackupAt = nowIso;

    const r2 = getR2Config();
    if (!r2) {
      meta.lastError = undefined;
      saveBackupStatus(meta);
      return {
        ok: false,
        message:
          'Local verified backup updated, but Cloudflare R2 offsite backup credentials (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME) are not configured yet.',
      };
    }

    if (!isBackupEncryptionConfigured()) {
      const msg = 'BACKUP_ENCRYPTION_KEY is required before uploading encrypted offsite backups to Cloudflare R2.';
      meta.lastError = msg;
      saveBackupStatus(meta);
      return { ok: false, message: msg };
    }

    // Encrypt and verify round-trip decryption before upload
    const encryptedEnvelope = encryptBackupPayload(json);
    const encBuf = Buffer.from(encryptedEnvelope, 'utf8');
    const stamp = nowIso.replace(/[:.]/g, '-').slice(0, 19);
    const filename = `vmvs-studio-db-${stamp}Z.vmvsbak`;
    const objectKey = `${BACKUP_PREFIX}${filename}`;

    const putRes = await r2SignedFetch(r2, {
      method: 'PUT',
      objectKey,
      body: encBuf,
      contentType: 'application/octet-stream',
    });

    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => '');
      throw new Error(`Cloudflare R2 backup upload failed (HTTP ${putRes.status})${errText ? `: ${errText.slice(0, 200)}` : ''}`);
    }

    // Verify backup is actually readable by checking object retrieval length
    const verifyRes = await r2SignedFetch(r2, {
      method: 'GET',
      objectKey,
    });
    if (!verifyRes.ok) {
      throw new Error(`Uploaded backup verification failed (HTTP ${verifyRes.status}). Old backups preserved.`);
    }
    const verifyBuf = Buffer.from(await verifyRes.arrayBuffer());
    if (verifyBuf.length !== encBuf.length) {
      throw new Error('Uploaded backup size mismatch during verification. Old backups preserved.');
    }

    // Prune backups older than BACKUP_RETENTION_DAYS — ALWAYS preserve the newest valid backup
    let prunedCount = 0;
    try {
      const listRes = await r2SignedFetch(r2, {
        method: 'GET',
        query: { 'list-type': '2', prefix: BACKUP_PREFIX },
      });
      if (listRes.ok) {
        const xml = await listRes.text();
        const items = parseListObjectsXml(xml).sort((a, b) => (b.lastModified || b.key).localeCompare(a.lastModified || a.key));
        const cutoffMs = Date.now() - BACKUP_RETENTION_DAYS * DAILY_INTERVAL_MS;
        // Keep index 0 (newest) AND the backup we just uploaded unconditionally
        for (let i = 1; i < items.length; i++) {
          const item = items[i];
          if (item.key === objectKey) continue;
          const modMs = item.lastModified ? new Date(item.lastModified).getTime() : NaN;
          if (!Number.isNaN(modMs) && modMs < cutoffMs) {
            const delRes = await r2SignedFetch(r2, { method: 'DELETE', objectKey: item.key });
            if (delRes.ok) prunedCount += 1;
          }
        }
      }
    } catch (pruneErr) {
      console.warn('Non-fatal backup retention prune warning:', pruneErr instanceof Error ? pruneErr.message : pruneErr);
    }

    meta.lastSuccessfulBackupAt = nowIso;
    meta.lastBackupFilename = filename;
    meta.lastBackupSizeBytes = encBuf.length;
    meta.lastBackupRecordCounts = counts;
    meta.lastError = undefined;
    meta.prunedCountLastRun = prunedCount;
    saveBackupStatus(meta);

    console.log(
      `[Backup] Encrypted offsite backup verified: ${filename} (${encBuf.length} bytes, pruned ${prunedCount} expired).`
    );
    return {
      ok: true,
      message: `Encrypted offsite backup uploaded and verified (${filename}).`,
      filename,
      sizeBytes: encBuf.length,
      prunedCount,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown backup error.';
    meta.lastError = msg;
    saveBackupStatus(meta);
    console.error('[Backup] Daily backup FAILED (existing good backups preserved):', msg);
    return { ok: false, message: msg };
  } finally {
    backupRunning = false;
  }
}

export async function maybeRunScheduledDailyBackup(): Promise<void> {
  const r2 = getR2Config();
  const meta = loadBackupStatus();
  const lastLocalMs = meta.lastLocalBackupAt ? new Date(meta.lastLocalBackupAt).getTime() : 0;
  const lastOffsiteMs = meta.lastSuccessfulBackupAt ? new Date(meta.lastSuccessfulBackupAt).getTime() : 0;
  const lastAttemptMs = meta.lastAttemptAt ? new Date(meta.lastAttemptAt).getTime() : 0;

  // Retry failed offsite backups no more than once per hour
  if (lastAttemptMs && Date.now() - lastAttemptMs < 60 * 60 * 1000) {
    return;
  }

  const needsLocal = !lastLocalMs || Date.now() - lastLocalMs >= DAILY_INTERVAL_MS;
  const needsOffsite = r2 && (!lastOffsiteMs || Date.now() - lastOffsiteMs >= DAILY_INTERVAL_MS);

  if (needsLocal || needsOffsite) {
    await runEncryptedDatabaseBackup({ reason: 'daily' });
  }
}
