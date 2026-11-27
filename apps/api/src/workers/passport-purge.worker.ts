// ============================================================================
// Checkpoint Permit Vault: AES-256-GCM Envelope Encryption & 24h Auto-Purge
// ============================================================================

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { PrismaClient } from '@prisma/client';

export interface ObjectStorageClient {
  putEncryptedObject(key: string, body: Buffer): Promise<void>;
  deleteObject(key: string): Promise<void>;
}

export interface KmsKeyWrapper {
  wrapDataKey(plainDek: Buffer): Promise<string>;
  unwrapDataKey(wrappedDek: string): Promise<Buffer>;
}

export class CheckpointPermitVaultService {
  private static readonly ALGORITHM = 'aes-256-gcm';

  constructor(
    private readonly prisma: PrismaClient,
    private readonly storage: ObjectStorageClient,
    private readonly kms: KmsKeyWrapper
  ) {}

  /**
   * Encrypts passport image bytes using a per-record 256-bit DEK wrapped by KMS,
   * uploads ciphertext to isolated storage, and sets 24h post-ride purge schedule.
   */
  async storeEncryptedPassport(params: {
    rideId: string;
    highwayCorridor: string;
    passengerFullName: string;
    nationality: string;
    passportNumber: string;
    imageBuffer: Buffer;
    estimatedCompletionAt: Date;
  }): Promise<{ permitId: string }> {
    const dek = randomBytes(32);
    const iv = randomBytes(12);
    const cipher = createCipheriv(CheckpointPermitVaultService.ALGORITHM, dek, iv);

    const ciphertext = Buffer.concat([
      cipher.update(params.imageBuffer),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    const wrappedDek = await this.kms.wrapDataKey(dek);
    dek.fill(0); // Zero sensitive key bytes in memory immediately

    const storageKey = `permits/${params.rideId}/${randomBytes(16).toString('hex')}.bin`;
    await this.storage.putEncryptedObject(storageKey, ciphertext);

    const passportNumberHash = createHash('sha256')
      .update(params.passportNumber.trim().toUpperCase())
      .digest('hex');

    // Initial purge timestamp: ride estimate + 24h (updated on actual ride completion)
    const purgeScheduledAt = new Date(
      params.estimatedCompletionAt.getTime() + 24 * 60 * 60 * 1000
    );

    const permit = await this.prisma.checkpointPermit.create({
      data: {
        rideId: params.rideId,
        highwayCorridor: params.highwayCorridor,
        passengerFullName: params.passengerFullName,
        nationality: params.nationality,
        passportNumberHash,
        encryptedStorageKey: storageKey,
        encryptedDataKey: wrappedDek,
        encryptionIv: iv.toString('base64'),
        encryptionAuthTag: authTag.toString('base64'),
        status: 'ENCRYPTED_STORED',
        purgeScheduledAt,
      },
      select: { id: true },
    });

    return { permitId: permit.id };
  }

  /**
   * Called when a ride transitions to COMPLETED to anchor the exact 24h TTL.
   */
  async schedulePostRidePurge(rideId: string, completedAt: Date): Promise<void> {
    const purgeAt = new Date(completedAt.getTime() + 24 * 60 * 60 * 1000);
    await this.prisma.checkpointPermit.updateMany({
      where: {
        rideId,
        status: { not: 'PURGED' },
      },
      data: { purgeScheduledAt: purgeAt },
    });
  }

  /**
   * Cron Worker (runs every 15 minutes): deletes expired passport blobs from
   * object storage and cryptographically shreds DEKs & PII metadata.
   */
  async runAutoPurgeBatch(batchSize = 100): Promise<{ purgedCount: number; failedIds: string[] }> {
    const now = new Date();
    const expiredPermits = await this.prisma.checkpointPermit.findMany({
      where: {
        status: { not: 'PURGED' },
        purgeScheduledAt: { lte: now },
        ride: {
          status: {
            in: [
              'COMPLETED',
              'CANCELLED_BY_GUEST',
              'CANCELLED_BY_DRIVER',
              'CANCELLED_NO_SHOW',
            ],
          },
        },
      },
      take: batchSize,
      orderBy: { purgeScheduledAt: 'asc' },
    });

    let purgedCount = 0;
    const failedIds: string[] = [];

    for (const permit of expiredPermits) {
      try {
        await this.storage.deleteObject(permit.encryptedStorageKey);

        await this.prisma.checkpointPermit.update({
          where: { id: permit.id },
          data: {
            status: 'PURGED',
            purgedAt: new Date(),
            encryptedDataKey: 'SHREDDED',
            encryptionIv: 'SHREDDED',
            encryptionAuthTag: 'SHREDDED',
            passengerFullName: '[PURGED]',
          },
        });
        purgedCount += 1;
      } catch {
        failedIds.push(permit.id);
      }
    }

    return { purgedCount, failedIds };
  }

  /**
   * Unwraps DEK via KMS for authorized tourism police convoy manifest export.
   */
  async decryptForManifest(
    encryptedBuffer: Buffer,
    wrappedDek: string,
    ivBase64: string,
    authTagBase64: string
  ): Promise<Buffer> {
    const dek = await this.kms.unwrapDataKey(wrappedDek);
    try {
      const decipher = createDecipheriv(
        CheckpointPermitVaultService.ALGORITHM,
        dek,
        Buffer.from(ivBase64, 'base64')
      );
      decipher.setAuthTag(Buffer.from(authTagBase64, 'base64'));
      return Buffer.concat([decipher.update(encryptedBuffer), decipher.final()]);
    } finally {
      dek.fill(0);
    }
  }
}
