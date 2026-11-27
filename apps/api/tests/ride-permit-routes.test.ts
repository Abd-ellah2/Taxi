import test from 'node:test';
import assert from 'node:assert/strict';
import { RideLifecycleService } from '../src/services/ride.service';
import { BiddingEngineService } from '../src/services/bidding.service';
import { ExchangeRateService } from '../src/services/fx.service';

test('RideLifecycleService creates fixed ride, enforces Room Folio cap, and settles driver wallet on completion', async () => {
  let scheduledPurgeRideId: string | null = null;
  let scheduledPurgeAt: Date | null = null;
  let walletEurCents = 5000;
  const ledgerRows: Array<Record<string, unknown>> = [];
  const selectedAddonsRows: Array<Record<string, unknown>> = [];

  const mockPricing = {
    async calculateQuote() {
      return {
        currency: 'EUR',
        mode: 'FIXED_TRANSFER',
        pricingSource: 'ZONE_MATRIX_FIXED',
        pickupZone: { id: 'zone-sahl', code: 'SAHL_HASHEESH' },
        dropoffZone: { id: 'zone-hrg', code: 'HRG_APT' },
        estimatedDistanceKm: 28,
        estimatedDurationMin: 32,
        baseFareCents: 6000,
        addonsTotalCents: 1100,
        totalEstimatedCents: 7100,
        recommendedMinCents: null,
        recommendedMaxCents: null,
        pricedAddons: [
          {
            addonId: 'addon-1',
            code: 'MEET_AND_GREET',
            name: 'VIP Meet & Greet',
            quantity: 1,
            unitPriceCents: 1100,
            totalCents: 1100,
            currency: 'EUR',
          },
        ],
        requiresCheckpointPermit: true,
        permitCorridorLabel: 'SAHL_HASHEESH ↔ HRG_APT',
        fxRateApplied: null,
      };
    },
  };

  const mockPermitVault = {
    async schedulePostRidePurge(rideId: string, completedAt: Date) {
      scheduledPurgeRideId = rideId;
      scheduledPurgeAt = new Date(completedAt.getTime() + 24 * 60 * 60 * 1000);
    },
  };

  const mockTx = {
    async $queryRaw() {
      return [{ id: 'ride-created-1' }];
    },
    rideSelectedAddon: {
      async create(args: { data: Record<string, unknown> }) {
        selectedAddonsRows.push(args.data);
        return args.data;
      },
    },
    ride: {
      async findUnique() {
        return {
          id: 'ride-created-1',
          bookingRef: 'RS-2026-777001',
          driverId: 'driver-1',
          status: 'IN_PROGRESS',
          currency: 'EUR',
          paymentMethod: 'HOTEL_ROOM_FOLIO',
          paymentStatus: 'POSTED_TO_FOLIO',
          baseFareCents: 6000,
          addonsTotalCents: 1100,
          agreedFareCents: 7100,
          waitingFeeCents: 0,
          driverNetCents: 5680,
        };
      },
      async update(args: { data: Record<string, unknown> }) {
        return { id: 'ride-created-1', ...args.data };
      },
    },
    driver: {
      async findUniqueOrThrow() {
        return { walletUsdCents: 0, walletEurCents };
      },
      async update(args: { data: { walletEurCents?: number } }) {
        if (args.data.walletEurCents !== undefined) {
          walletEurCents = args.data.walletEurCents;
        }
        return {};
      },
    },
    walletLedger: {
      async create(args: { data: Record<string, unknown> }) {
        ledgerRows.push(args.data);
        return args.data;
      },
    },
  };

  const mockPrisma = {
    hotel: {
      async findUnique() {
        return {
          commissionRateBps: 1200,
          allowRoomFolioCharge: true,
          maxRoomFolioRideCents: 150000,
        };
      },
    },
    async $transaction<T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> {
      return fn(mockTx);
    },
  };

  const fx = new ExchangeRateService(mockPrisma as never, {} as never);
  const bidding = new BiddingEngineService(mockPrisma as never, {} as never, fx);
  const rideSvc = new RideLifecycleService(
    mockPrisma as never,
    mockPricing as never,
    bidding,
    mockPermitVault as never
  );

  const created = await rideSvc.createGuestRide({
    guestId: 'guest-1',
    hotelId: 'hotel-1',
    roomNumber: '402',
    currency: 'EUR',
    mode: 'FIXED_TRANSFER',
    vehicleClass: 'VIP_LUXURY',
    pickupAddress: 'The Oberoi Sahl Hasheesh',
    pickup: { lat: 27.0411, lng: 33.8902 },
    dropoffAddress: 'Hurghada Airport (HRG)',
    dropoff: { lat: 27.1783, lng: 33.7994 },
    paymentMethod: 'HOTEL_ROOM_FOLIO',
    addons: [{ code: 'MEET_AND_GREET', quantity: 1 }],
  });

  assert.equal(created.rideId, 'ride-created-1');
  assert.equal(created.status, 'QUOTED');
  assert.equal(selectedAddonsRows.length, 1);

  const completed = await rideSvc.completeRide('ride-created-1', 'driver-1');
  assert.equal(completed.status, 'COMPLETED');
  assert.equal(completed.totalChargedCents, 7100);
  assert.equal(walletEurCents, 5000 + 5680);
  assert.equal(ledgerRows.length, 1);
  assert.equal(scheduledPurgeRideId, 'ride-created-1');
  assert.ok(scheduledPurgeAt !== null);
});
