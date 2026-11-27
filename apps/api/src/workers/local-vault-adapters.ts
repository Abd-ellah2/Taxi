// ============================================================================
// Local / Self-Hosted Encrypted Vault Adapters & Periodic Background Workers
// ============================================================================

import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import type {
  KmsKeyWrapper,
  ObjectStorageClient,
} from './passport-purge.worker';
import { CheckpointPermitVaultService } from './passport-purge.worker';
import { ExchangeRateService } from '../services/fx.service';

/**
 * AES-256-GCM Master-Key DEK Wrapper (drop-in replacement for AWS/GCP KMS in
 * single-node or staging environments).
 */
export class EnvMasterKmsWrapper implements KmsKeyWrapper {
  private readonly masterKey: Buffer;

  constructor(masterKeyHex: string) {
    const keyBuf = Buffer.from(masterKeyHex, 'hex');
    if (keyBuf.length !== 32) {
      throw new Error(
        'PERMIT_VAULT_MASTER_KEY must be a 64-character hex string (32 bytes).'
      );
    }
    this.masterKey = keyBuf;
  }

  async wrapDataKey(plainDek: Buffer): Promise<string> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.masterKey, iv);
    const wrapped = Buffer.concat([cipher.update(plainDek), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${tag.toString('base64')}.${wrapped.toString(
      'base64'
    )}`;
  }

  async unwrapDataKey(wrappedDek: string): Promise<Buffer> {
    const [ivB64, tagB64, dataB64] = wrappedDek.split('.');
    if (!ivB64 || !tagB64 || !dataB64) {
      throw new Error('Malformed wrapped DEK payload.');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.masterKey,
      Buffer.from(ivB64, 'base64')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
  }
}

/**
 * Isolated filesystem object-storage adapter storing encrypted `.bin` blobs.
 * In production, swap with S3 / GCS private bucket adapter implementing ObjectStorageClient.
 */
export class LocalEncryptedObjectStorage implements ObjectStorageClient {
  constructor(private readonly rootDir: string) {}

  async putEncryptedObject(key: string, body: Buffer): Promise<void> {
    const fullPath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, body, { mode: 0o600 });
  }

  async deleteObject(key: string): Promise<void> {
    const fullPath = this.resolveSafePath(key);
    await fs.rm(fullPath, { force: true });
  }

  private resolveSafePath(key: string): string {
    const resolved = path.resolve(this.rootDir, key);
    const base = path.resolve(this.rootDir);
    if (!resolved.startsWith(base + path.sep)) {
      throw new Error('Invalid object storage path traversal.');
    }
    return resolved;
  }
}

/**
 * Starts background intervals for:
 *  1) 15-minute Passport 24h Auto-Purge batch
 *  2) 6-hour Automated USD/EUR FX Sync
 */
export function startBackgroundWorkers(params: {
  permitVault: CheckpointPermitVaultService;
  fxService: ExchangeRateService;
}): () => void {
  const purgeTimer = setInterval(() => {
    params.permitVault.runAutoPurgeBatch(100).catch((err) => {
      console.error('[PermitPurgeWorker] Batch error:', err);
    });
  }, 15 * 60 * 1000);

  const fxTimer = setInterval(() => {
    const fallbackUsdToEur = Number(process.env.FX_SYNC_USD_EUR ?? 0.92);
    params.fxService.fetchAndSyncFromUpstream(fallbackUsdToEur).catch((err) => {
      console.error('[FxSyncWorker] Sync error:', err);
    });
  }, 6 * 60 * 60 * 1000);

  purgeTimer.unref();
  fxTimer.unref();

  return () => {
    clearInterval(purgeTimer);
    clearInterval(fxTimer);
  };
}
