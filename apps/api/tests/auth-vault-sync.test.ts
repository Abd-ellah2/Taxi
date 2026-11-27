import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import path from 'path';
import fs from 'fs/promises';
import { AuthService, AuthenticationError } from '../src/services/auth.service';
import { CheckpointPermitVaultService } from '../src/workers/passport-purge.worker';
import {
  EnvMasterKmsWrapper,
  LocalEncryptedObjectStorage,
} from '../src/workers/local-vault-adapters';
import { OfflineTelemetrySyncService } from '../src/workers/offline-sync.service';
import { StripePaymentService } from '../src/services/stripe-payment.service';

function createMemoryRedis() {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async set(key: string, val: string, ...args: Array<string | number>) {
      if (args.includes('NX') && store.has(key)) return null;
      store.set(key, val);
      return 'OK';
    },
    async del(key: string) {
      return store.delete(key) ? 1 : 0;
    },
  };
}

test('AuthService creates QR guest JWT session and verifies Email/WhatsApp OTP', async () => {
  const redis = createMemoryRedis() as never;
  const mockPrisma = {
    hotel: {
      async findUnique(args: { where: { qrAccessToken: string } }) {
        if (args.where.qrAccessToken !== 'OBEROI_SAHL_01') return null;
        return {
          id: 'hotel-uuid-1',
          name: 'The Oberoi Sahl Hasheesh',
          corridor: 'SAHL_HASHEESH',
          billingCurrency: 'EUR',
          allowRoomFolioCharge: true,
          isActive: true,
        };
      },
    },
    user: {
      async create() {
        return {
          id: 'guest-uuid-1',
          role: 'GUEST',
          preferredCurrency: 'EUR',
          boundHotelId: 'hotel-uuid-1',
          boundRoomNumber: '402',
          driverProfile: null,
          hotelStaffProfile: null,
        };
      },
      async findUnique() {
        return null;
      },
      async findFirst() {
        return null;
      },
    },
  };

  const auth = new AuthService(
    mockPrisma as never,
    redis,
    'unit_test_jwt_secret_key_32_bytes'
  );

  const session = await auth.createQrGuestSession({
    hotelToken: 'OBEROI_SAHL_01',
    roomNumber: '402',
  });
  assert.equal(session.currency, 'EUR');
  assert.equal(session.roomNumber, '402');

  const claims = auth.verifyToken(session.accessToken);
  assert.equal(claims.sub, 'guest-uuid-1');
  assert.equal(claims.hotelId, 'hotel-uuid-1');
  assert.equal(claims.role, 'GUEST');

  // OTP issue + verify
  const otp = await auth.issueOtp({
    channel: 'WHATSAPP',
    destination: '+491701234567',
  });
  assert.ok(otp.devPreviewCode);

  await assert.rejects(
    () =>
      auth.verifyOtp({
        channel: 'WHATSAPP',
        destination: '+491701234567',
        code: '000000',
      }),
    AuthenticationError
  );

  const verified = await auth.verifyOtp({
    channel: 'WHATSAPP',
    destination: '+491701234567',
    code: otp.devPreviewCode!,
  });
  assert.ok(verified.accessToken);
});

test('CheckpointPermitVault encrypts passport with AES-256-GCM and shreds it after 24h purge', async () => {
  const tempVaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'redsea-vault-'));
  const storage = new LocalEncryptedObjectStorage(tempVaultDir);
  const kms = new EnvMasterKmsWrapper(
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  );

  const storedPermits: Array<Record<string, unknown>> = [];
  const mockPrisma = {
    checkpointPermit: {
      async create(args: { data: Record<string, unknown> }) {
        const record = { id: 'permit-1', ...args.data };
        storedPermits.push(record);
        return { id: 'permit-1' };
      },
      async updateMany() {
        return { count: 1 };
      },
      async findMany() {
        return storedPermits;
      },
      async update(args: {
        where: { id: string };
        data: Record<string, unknown>;
      }) {
        const target = storedPermits.find((p) => p.id === args.where.id);
        if (target) Object.assign(target, args.data);
        return target;
      },
    },
  };

  const vault = new CheckpointPermitVaultService(
    mockPrisma as never,
    storage,
    kms
  );

  const originalPassportBytes = Buffer.from('PASSPORT_JPEG_SAMPLE_BYTES_2026');
  await vault.storeEncryptedPassport({
    rideId: 'ride-desert-1',
    highwayCorridor: 'QENA_SAFAGA',
    passengerFullName: 'Lukas Weber',
    nationality: 'DE',
    passportNumber: 'C01X00T47',
    imageBuffer: originalPassportBytes,
    estimatedCompletionAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
  });

  const saved = storedPermits[0];
  const cipherPath = path.join(tempVaultDir, String(saved.encryptedStorageKey));
  const cipherBytes = await fs.readFile(cipherPath);

  // Stored file must not contain plaintext
  assert.equal(cipherBytes.includes(originalPassportBytes), false);

  // Decrypt round-trip for tourism police manifest
  const decrypted = await vault.decryptForManifest(
    cipherBytes,
    String(saved.encryptedDataKey),
    String(saved.encryptionIv),
    String(saved.encryptionAuthTag)
  );
  assert.deepEqual(decrypted, originalPassportBytes);

  // Auto-purge shreds blob and PII
  const purgeSummary = await vault.runAutoPurgeBatch(10);
  assert.equal(purgeSummary.purgedCount, 1);
  assert.equal(saved.status, 'PURGED');
  assert.equal(saved.passengerFullName, '[PURGED]');
  assert.equal(saved.encryptedDataKey, 'SHREDDED');
  await assert.rejects(() => fs.stat(cipherPath));

  await fs.rm(tempVaultDir, { recursive: true, force: true });
});

test('OfflineTelemetrySyncService sorts out-of-order desert events and deduplicates retries', async () => {
  const insertedIds = new Set<string>();
  const sequenceOrder: number[] = [];

  const mockTx = {
    async $executeRaw(
      _strings: TemplateStringsArray,
      clientEventId: string,
      _driverId: string,
      _rideId: string | null,
      seqNumber: number
    ) {
      insertedIds.add(clientEventId);
      sequenceOrder.push(seqNumber);
      return 1;
    },
    ride: {
      async updateMany() {
        return { count: 1 };
      },
    },
  };

  const mockPrisma = {
    driverTelemetryLog: {
      async findUnique(args: { where: { clientEventId: string } }) {
        return insertedIds.has(args.where.clientEventId)
          ? { id: 'existing' }
          : null;
      },
    },
    async $transaction<T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> {
      return fn(mockTx);
    },
    async $executeRaw() {
      return 1;
    },
  };

  const syncService = new OfflineTelemetrySyncService(mockPrisma as never);

  const firstPass = await syncService.syncBatch('driver-1', [
    {
      clientEventId: 'evt-seq-12',
      rideId: 'ride-1',
      seqNumber: 12,
      eventType: 'STATUS_TRANSITION',
      lat: 26.31,
      lng: 33.42,
      offlineQueued: true,
      recordedAtIso: '2026-11-26T10:12:00.000Z',
      payload: { newStatus: 'IN_PROGRESS' },
    },
    {
      clientEventId: 'evt-seq-10',
      rideId: 'ride-1',
      seqNumber: 10,
      eventType: 'GPS_BREADCRUMB',
      lat: 26.3,
      lng: 33.4,
      offlineQueued: true,
      recordedAtIso: '2026-11-26T10:10:00.000Z',
    },
  ]);

  assert.deepEqual(sequenceOrder, [10, 12]);
  assert.deepEqual(firstPass.acceptedIds, ['evt-seq-10', 'evt-seq-12']);

  // Retry with duplicate evt-seq-10 must be skipped
  const secondPass = await syncService.syncBatch('driver-1', [
    {
      clientEventId: 'evt-seq-10',
      rideId: 'ride-1',
      seqNumber: 10,
      eventType: 'GPS_BREADCRUMB',
      lat: 26.3,
      lng: 33.4,
      offlineQueued: true,
      recordedAtIso: '2026-11-26T10:10:00.000Z',
    },
  ]);
  assert.deepEqual(secondPass.skippedDuplicateIds, ['evt-seq-10']);
  assert.deepEqual(secondPass.acceptedIds, []);
});

test('StripePaymentService enforces USD/EUR only and processes payment_intent.succeeded', async () => {
  let ridePaymentStatus = 'UNPAID';
  let txStatus = 'AUTHORIZED';

  const mockTx = {
    transaction: {
      async updateMany() {
        txStatus = 'CAPTURED';
        return { count: 1 };
      },
    },
    ride: {
      async updateMany() {
        ridePaymentStatus = 'CAPTURED';
        return { count: 1 };
      },
    },
  };

  const mockPrisma = {
    async $transaction<T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> {
      return fn(mockTx);
    },
  };

  const stripeSvc = new StripePaymentService(
    mockPrisma as never,
    'sk_test_mock',
    'whsec_mock'
  );

  await assert.rejects(
    () =>
      stripeSvc.createRidePaymentIntent({
        rideId: 'ride-1',
        userId: 'user-1',
        amountCents: 5000,
        currency: 'EGP' as never,
        idempotencyKey: 'idem-egp',
        bookingRef: 'RS-1',
      }),
    /Unsupported currency/
  );

  const res = await stripeSvc.processConstructedEvent({
    id: 'evt_1',
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: 'pi_123',
        currency: 'eur',
        metadata: { rideId: 'ride-1' },
      } as never,
    },
  });

  assert.equal(res.handled, true);
  assert.equal(txStatus, 'CAPTURED');
  assert.equal(ridePaymentStatus, 'CAPTURED');
});
