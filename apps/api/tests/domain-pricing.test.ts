import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBasisPoints,
  assertSupportedCurrency,
  formatCurrencyCents,
} from '../src/types/domain';
import { CurrencySchema } from '../src/validation/schemas';
import {
  BiddingConflictError,
  BiddingEngineService,
} from '../src/services/bidding.service';
import { ExchangeRateService } from '../src/services/fx.service';

// Lightweight in-memory Redis mock supporting NX/EX/PX/GEOSEARCH/EVAL
function createMemoryRedis() {
  const store = new Map<string, string>();
  return {
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async set(key: string, val: string, ...args: Array<string | number>) {
      const hasNx = args.includes('NX');
      if (hasNx && store.has(key)) return null;
      store.set(key, val);
      return 'OK';
    },
    async del(key: string) {
      return store.delete(key) ? 1 : 0;
    },
    async eval(_script: string, _numKeys: number, key: string, token: string) {
      if (store.get(key) === token) {
        store.delete(key);
        return 1;
      }
      return 0;
    },
    async geosearch() {
      return [];
    },
  };
}

test('Strict Dual-Currency Guardrails reject EGP and allow USD/EUR only', () => {
  assert.doesNotThrow(() => assertSupportedCurrency('USD'));
  assert.doesNotThrow(() => assertSupportedCurrency('EUR'));
  assert.throws(() => assertSupportedCurrency('EGP'), /Unsupported currency/);
  assert.throws(() => assertSupportedCurrency('GBP'), /Unsupported currency/);

  assert.equal(CurrencySchema.safeParse('USD').success, true);
  assert.equal(CurrencySchema.safeParse('EUR').success, true);
  assert.equal(CurrencySchema.safeParse('EGP').success, false);

  assert.equal(formatCurrencyCents(6500, 'USD'), '$65');
  assert.equal(formatCurrencyCents(6050, 'EUR'), '€60.50');
});

test('Commission Split & Basis Points preserve exact integer-cent sum', () => {
  assert.equal(applyBasisPoints(10000, 1200), 1200);
  assert.equal(applyBasisPoints(25550, 1200), 3066);

  const redis = createMemoryRedis() as never;
  const fx = new ExchangeRateService({} as never, redis);
  const engine = new BiddingEngineService({} as never, redis, fx);

  // B2B2C Hotel Ride: 12% Hotel + 8% Platform + 80% Driver
  const hotelSplit = engine.calculateCommissionSplit({
    grossFareCents: 24575,
    currency: 'EUR',
    hotelCommissionRateBps: 1200,
  });

  assert.equal(
    hotelSplit.driverNetCents +
      hotelSplit.hotelCommissionCents +
      hotelSplit.platformCommissionCents,
    24575
  );
  assert.equal(hotelSplit.hotelCommissionCents, 2949);
  assert.equal(hotelSplit.platformCommissionCents, 1966);
  assert.equal(hotelSplit.driverNetCents, 19660);

  // Direct B2C Ride: 0% Hotel + 15% Platform + 85% Driver
  const directSplit = engine.calculateCommissionSplit({
    grossFareCents: 10000,
    currency: 'USD',
    hotelCommissionRateBps: 0,
  });
  assert.equal(directSplit.hotelCommissionCents, 0);
  assert.equal(directSplit.platformCommissionCents, 1500);
  assert.equal(directSplit.driverNetCents, 8500);
});

test('Atomic Bid Acceptance locks ride to single winner & blocks concurrent double-accept', async () => {
  const redis = createMemoryRedis() as never;
  let rideStatus: 'BIDDING_OPEN' | 'DRIVER_ASSIGNED' = 'BIDDING_OPEN';
  let walletUsdCents = 20000;
  const ledgerEntries: Array<Record<string, unknown>> = [];

  const mockTx = {
    ride: {
      async findUnique() {
        return {
          id: 'ride-1',
          bookingRef: 'RS-2026-100001',
          guestId: 'guest-1',
          dispatchedByUserId: null,
          status: rideStatus,
          currency: 'USD',
          addonsTotalCents: 1000,
          paymentMethod: 'CASH_DRIVER',
          hotel: {
            id: 'hotel-1',
            commissionRateBps: 1200,
            allowRoomFolioCharge: true,
            maxRoomFolioRideCents: 150000,
          },
        };
      },
      async updateMany(args: { where: { status: string } }) {
        if (rideStatus !== args.where.status) {
          return { count: 0 };
        }
        rideStatus = 'DRIVER_ASSIGNED';
        return { count: 1 };
      },
    },
    rideBid: {
      async findUnique(args: { where: { id: string } }) {
        return {
          id: args.where.id,
          rideId: 'ride-1',
          driverId: 'driver-1',
          vehicleId: 'vehicle-1',
          offerAmountCents: 19000,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 60_000),
        };
      },
      async update() {
        return {};
      },
      async findMany() {
        return [{ id: 'bid-2' }];
      },
      async updateMany() {
        return { count: 1 };
      },
    },
    driver: {
      async findUniqueOrThrow() {
        return { walletUsdCents, walletEurCents: 0 };
      },
      async update(args: { data: { walletUsdCents?: number } }) {
        if (args.data.walletUsdCents !== undefined) {
          walletUsdCents = args.data.walletUsdCents;
        }
        return {};
      },
    },
    walletLedger: {
      async create(args: { data: Record<string, unknown> }) {
        ledgerEntries.push(args.data);
        return args.data;
      },
    },
  };

  const mockPrisma = {
    async $transaction<T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> {
      return fn(mockTx);
    },
  };

  const fx = new ExchangeRateService(mockPrisma as never, redis);
  const engine = new BiddingEngineService(mockPrisma as never, redis, fx);

  // First accept succeeds and deducts 20% total commission (12% hotel + 8% platform) from $200 gross = $40 (4000 cents)
  const accepted = await engine.acceptBidAtomically('ride-1', 'bid-1', 'guest-1');
  assert.equal(accepted.agreedFareCents, 20000);
  assert.equal(accepted.commissionSplit.hotelCommissionCents, 2400);
  assert.equal(accepted.commissionSplit.platformCommissionCents, 1600);
  assert.equal(accepted.commissionSplit.driverNetCents, 16000);
  assert.equal(walletUsdCents, 16000);
  assert.equal(ledgerEntries.length, 1);

  // Second accept attempt must fail with BiddingConflictError
  await assert.rejects(
    () => engine.acceptBidAtomically('ride-1', 'bid-2', 'guest-1'),
    BiddingConflictError
  );
});
