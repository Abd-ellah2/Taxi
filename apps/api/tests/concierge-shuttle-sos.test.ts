import test from 'node:test';
import assert from 'node:assert/strict';
import { ShuttleService } from '../src/services/shuttle.service';
import { ConciergeService } from '../src/services/concierge.service';
import { FlightAndSosService } from '../src/services/flight-sos.service';

test('ShuttleService atomically decrements seats and blocks overbooking', async () => {
  let availableSeats = 3;

  const mockTx = {
    shuttleSchedule: {
      async findUnique() {
        return {
          id: 'sched-1',
          routeName: 'Sahl Hasheesh → HRG Airport',
          isActive: true,
          departureAt: new Date(Date.now() + 3600_000),
          seatPriceUsdCents: 1400,
          seatPriceEurCents: 1300,
          originHotel: { commissionRateBps: 1000 },
        };
      },
      async updateMany(args: {
        where: { availableSeats: { gte: number } };
        data: { availableSeats: { decrement: number } };
      }) {
        if (availableSeats < args.where.availableSeats.gte) {
          return { count: 0 };
        }
        availableSeats -= args.data.availableSeats.decrement;
        return { count: 1 };
      },
      async findUniqueOrThrow() {
        return { availableSeats };
      },
    },
    shuttleBooking: {
      async create() {
        return { id: 'sb-1' };
      },
    },
  };

  const mockPrisma = {
    async $transaction<T>(fn: (tx: typeof mockTx) => Promise<T>): Promise<T> {
      return fn(mockTx);
    },
  };

  const shuttleSvc = new ShuttleService(mockPrisma as never);

  const first = await shuttleSvc.reserveSeats({
    scheduleId: 'sched-1',
    guestId: 'guest-1',
    seatsBooked: 2,
    currency: 'EUR',
    paymentMethod: 'HOTEL_ROOM_FOLIO',
    hotelId: 'hotel-1',
  });

  assert.equal(first.totalCents, 2600);
  assert.equal(first.hotelCommissionCents, 260);
  assert.equal(first.remainingSeats, 1);

  await assert.rejects(
    () =>
      shuttleSvc.reserveSeats({
        scheduleId: 'sched-1',
        guestId: 'guest-2',
        seatsBooked: 2,
        currency: 'EUR',
        paymentMethod: 'STRIPE_CARD',
      }),
    /Insufficient remaining seats/
  );
});

test('ConciergeService.generateMonthlyInvoice nets Room Folio gross against 12% hotel commissions', async () => {
  const mockPrisma = {
    hotel: {
      async findUniqueOrThrow() {
        return {
          id: 'hotel-1',
          code: 'OBEROI_SAHL',
          billingCurrency: 'EUR',
        };
      },
    },
    ride: {
      async findMany() {
        return [
          {
            currency: 'EUR',
            agreedFareCents: 10000,
            hotelCommissionCents: 1200,
            paymentMethod: 'HOTEL_ROOM_FOLIO',
          },
          {
            currency: 'EUR',
            agreedFareCents: 20000,
            hotelCommissionCents: 2400,
            paymentMethod: 'STRIPE_CARD', // Not folio, but hotel still earns 12% commission!
          },
        ];
      },
    },
    hotelInvoice: {
      async upsert(args: { create: Record<string, unknown> }) {
        return args.create;
      },
    },
  };

  const concierge = new ConciergeService(mockPrisma as never, {} as never);
  const inv = (await concierge.generateMonthlyInvoice(
    'hotel-1',
    2026,
    10
  )) as Record<string, unknown>;

  assert.equal(inv.grossRoomFolioCents, 10000);
  assert.equal(inv.hotelCommissionCents, 3600);
  assert.equal(inv.netPayableByHotelCents, 6400);
  assert.equal(inv.invoiceNumber, 'INV-OBEROI_SAHL-202611');
});

test('FlightAndSosService adjusts pickup on flight delay and broadcasts SOS to 30km standby drivers', async () => {
  const emitted: Array<{ room: string; event: string }> = [];
  let updatedPickup: Date | null = null;
  let rideStatus = 'DRIVER_ASSIGNED';

  const mockIo = {
    to(room: string) {
      return {
        emit(event: string) {
          emitted.push({ room, event });
        },
      };
    },
  };

  const mockRedis = {
    async geosearch() {
      return ['drv-active', 'drv-standby-1', 'drv-standby-2'];
    },
  };

  const mockPrisma = {
    ride: {
      async findMany() {
        return [
          {
            id: 'ride-hrg-1',
            bookingRef: 'RS-2026-5001',
            driverId: 'drv-active',
            hotelId: 'hotel-1',
          },
        ];
      },
      async findUnique() {
        return {
          id: 'ride-hrg-1',
          bookingRef: 'RS-2026-5001',
          driverId: 'drv-active',
          hotelId: 'hotel-1',
          hotel: {
            id: 'hotel-1',
            name: 'The Oberoi Sahl Hasheesh',
            securityHotline: '+20-65-555-0199',
          },
        };
      },
      async update(args: {
        data: { scheduledPickupAt?: Date; status?: string };
      }) {
        if (args.data.scheduledPickupAt) {
          updatedPickup = args.data.scheduledPickupAt;
        }
        if (args.data.status) {
          rideStatus = args.data.status;
        }
        return {};
      },
    },
    async $queryRaw() {
      return [{ id: 'sos-1', triggered_at: new Date('2026-11-26T20:00:00Z') }];
    },
  };

  const svc = new FlightAndSosService(
    mockPrisma as never,
    mockRedis as never,
    mockIo as never
  );

  const flightRes = await svc.handleFlightUpdate({
    flightNumber: 'LH 582',
    iataArrivalAirport: 'HRG',
    scheduledArrivalIso: '2026-11-26T18:00:00.000Z',
    estimatedArrivalIso: '2026-11-26T18:30:00.000Z',
    delayMinutes: 30,
  });

  assert.deepEqual(flightRes.adjustedRideIds, ['ride-hrg-1']);
  assert.equal(
    (updatedPickup as Date | null)?.toISOString(),
    '2026-11-26T18:55:00.000Z' // +25m baggage buffer
  );

  const sosRes = await svc.triggerSos({
    rideId: 'ride-hrg-1',
    triggeredByUserId: 'guest-1',
    driverId: 'drv-active',
    location: { lat: 26.8, lng: 33.9 },
  });

  assert.equal(rideStatus, 'SOS_ACTIVE');
  assert.deepEqual(sosRes.nearbyStandbyDriverIds, [
    'drv-standby-1',
    'drv-standby-2',
  ]);
  assert.ok(emitted.some((e) => e.room === 'hotel:hotel-1' && e.event === 'sos:alert'));
  assert.ok(
    emitted.some(
      (e) => e.room === 'driver:drv-standby-1' && e.event === 'sos:rescue_request'
    )
  );
});
