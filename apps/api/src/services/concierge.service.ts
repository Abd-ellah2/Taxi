// ============================================================================
// B2B Hotel Concierge Dispatch, Live Gate Radar & Monthly Settlement Service
// ============================================================================

import { PrismaClient } from '@prisma/client';
import {
  Coordinates,
  PaymentMethod,
  RideMode,
  SupportedCurrency,
  VehicleClass,
  assertSupportedCurrency,
} from '../types/domain';
import { GeofencePricingService } from './geofence-pricing.service';

export interface ConciergeDispatchInput {
  hotelId: string;
  staffUserId: string;
  roomNumber: string;
  guestName: string;
  guestEmailOrWhatsApp?: string;
  currency: SupportedCurrency;
  mode: Extract<RideMode, 'FIXED_TRANSFER' | 'BIDDING_INTERCITY' | 'CHAUFFEUR_CHARTER'>;
  vehicleClass: VehicleClass;
  dropoffAddress: string;
  dropoffCoords: Coordinates;
  paymentMethod: PaymentMethod;
  flightNumber?: string;
  charterHours?: 8 | 12;
  addonCodes?: string[];
}

export class ConciergeService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly pricingService: GeofencePricingService
  ) {}

  /**
   * 3-Click Front-Desk Dispatch:
   * Resolves hotel gate GPS coordinates, computes instant USD/EUR quote,
   * provisions guest session record, and inserts the ride atomically.
   */
  async dispatchForGuest(input: ConciergeDispatchInput) {
    assertSupportedCurrency(input.currency);

    const staff = await this.prisma.hotelStaff.findUnique({
      where: { userId: input.staffUserId },
      select: { hotelId: true, canDispatch: true, isActive: true },
    });

    if (!staff || !staff.isActive || !staff.canDispatch || staff.hotelId !== input.hotelId) {
      throw new Error('Concierge staff member is not authorized to dispatch for this hotel.');
    }

    const hotelCoordsRows = await this.prisma.$queryRaw<
      Array<{
        name: string;
        address: string;
        lat: number;
        lng: number;
        allow_room_folio_charge: boolean;
        max_room_folio_ride_cents: number;
      }>
    >`
      SELECT
        name,
        address,
        ST_Y(COALESCE(gate_pickup_point, location)) AS lat,
        ST_X(COALESCE(gate_pickup_point, location)) AS lng,
        allow_room_folio_charge,
        max_room_folio_ride_cents
      FROM hotels
      WHERE id = ${input.hotelId}::uuid AND is_active = true
      LIMIT 1;
    `;

    if (!hotelCoordsRows.length) {
      throw new Error('Hotel not found or inactive.');
    }
    const hotel = hotelCoordsRows[0];

    const pickupCoords: Coordinates = { lat: hotel.lat, lng: hotel.lng };
    const quote = await this.pricingService.calculateQuote({
      currency: input.currency,
      mode: input.mode,
      vehicleClass: input.vehicleClass,
      pickup: pickupCoords,
      dropoff: input.dropoffCoords,
      addons: (input.addonCodes ?? []).map((code) => ({ code, quantity: 1 })),
      charterHours: input.charterHours,
      flightNumber: input.flightNumber,
      hotelId: input.hotelId,
    });

    if (input.paymentMethod === 'HOTEL_ROOM_FOLIO') {
      if (!hotel.allow_room_folio_charge) {
        throw new Error('Room Folio posting is disabled for this hotel.');
      }
      if (quote.totalEstimatedCents > hotel.max_room_folio_ride_cents) {
        throw new Error('Estimated ride total exceeds hotel Room Folio ceiling.');
      }
    }

    // Create or bind lightweight guest user without local SMS requirement
    const guest = await this.prisma.user.create({
      data: {
        role: 'GUEST',
        fullName: input.guestName,
        email: input.guestEmailOrWhatsApp?.includes('@')
          ? input.guestEmailOrWhatsApp
          : null,
        whatsappPhone: input.guestEmailOrWhatsApp?.includes('@')
          ? null
          : input.guestEmailOrWhatsApp ?? null,
        authMethod: 'CONCIERGE_DISPATCH',
        preferredCurrency: input.currency,
        boundHotelId: input.hotelId,
        boundRoomNumber: input.roomNumber,
        isVerified: true,
      },
      select: { id: true },
    });

    const bookingRef = `RS-${new Date().getFullYear()}-${Math.floor(
      100000 + Math.random() * 900000
    )}`;
    const initialStatus = input.mode === 'FIXED_TRANSFER' ? 'QUOTED' : 'BIDDING_OPEN';
    const biddingExpiresAt =
      initialStatus === 'BIDDING_OPEN' ? new Date(Date.now() + 15 * 60_000) : null;

    const inserted = await this.prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO rides (
        id,
        booking_ref,
        mode,
        status,
        currency,
        guest_id,
        dispatched_by_user_id,
        hotel_id,
        room_number,
        vehicle_class,
        pickup_address,
        pickup_point,
        pickup_zone_id,
        dropoff_address,
        dropoff_point,
        dropoff_zone_id,
        estimated_distance_km,
        estimated_duration_min,
        flight_number,
        charter_hours,
        base_fare_cents,
        addons_total_cents,
        proposed_fare_cents,
        recommended_min_cents,
        recommended_max_cents,
        agreed_fare_cents,
        payment_method,
        requires_checkpoint_permit,
        bidding_expires_at,
        created_at,
        updated_at
      ) VALUES (
        gen_random_uuid(),
        ${bookingRef},
        ${input.mode}::"RideMode",
        ${initialStatus}::"RideStatus",
        ${input.currency}::"Currency",
        ${guest.id}::uuid,
        ${input.staffUserId}::uuid,
        ${input.hotelId}::uuid,
        ${input.roomNumber},
        ${input.vehicleClass}::"VehicleClass",
        ${`${hotel.name} (Main Gate)`},
        ST_SetSRID(ST_MakePoint(${pickupCoords.lng}, ${pickupCoords.lat}), 4326),
        ${quote.pickupZone?.id ?? null}::uuid,
        ${input.dropoffAddress},
        ST_SetSRID(ST_MakePoint(${input.dropoffCoords.lng}, ${input.dropoffCoords.lat}), 4326),
        ${quote.dropoffZone?.id ?? null}::uuid,
        ${quote.estimatedDistanceKm},
        ${quote.estimatedDurationMin},
        ${input.flightNumber ?? null},
        ${input.charterHours ?? null},
        ${quote.baseFareCents},
        ${quote.addonsTotalCents},
        ${initialStatus === 'BIDDING_OPEN' ? quote.baseFareCents : null},
        ${quote.recommendedMinCents},
        ${quote.recommendedMaxCents},
        ${initialStatus === 'QUOTED' ? quote.totalEstimatedCents : null},
        ${input.paymentMethod}::"PaymentMethod",
        ${quote.requiresCheckpointPermit},
        ${biddingExpiresAt},
        NOW(),
        NOW()
      )
      RETURNING id::text;
    `;

    return {
      rideId: inserted[0].id,
      bookingRef,
      status: initialStatus,
      quote,
    };
  }

  /**
   * Lists active incoming & gate-waiting rides for the hotel's Live Gate Radar.
   */
  async getLiveGateMonitor(hotelId: string) {
    return this.prisma.ride.findMany({
      where: {
        hotelId,
        status: {
          in: [
            'BIDDING_OPEN',
            'DRIVER_ASSIGNED',
            'DRIVER_EN_ROUTE',
            'DRIVER_ARRIVED',
            'IN_PROGRESS',
            'SOS_ACTIVE',
          ],
        },
      },
      include: {
        guest: { select: { fullName: true } },
        driver: {
          select: {
            id: true,
            ratingAvg: true,
            spokenLanguages: true,
            user: { select: { fullName: true } },
          },
        },
        vehicle: {
          select: { make: true, model: true, plateNumber: true, color: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
  }

  /**
   * Aggregates completed rides for a billing month into a HotelInvoice
   * netting Room Folio receivables against total Hotel Commission earned.
   */
  async generateMonthlyInvoice(
    hotelId: string,
    year: number,
    monthZeroIndexed: number
  ) {
    const hotel = await this.prisma.hotel.findUniqueOrThrow({
      where: { id: hotelId },
      select: { id: true, code: true, billingCurrency: true },
    });

    const periodStart = new Date(Date.UTC(year, monthZeroIndexed, 1, 0, 0, 0));
    const periodEnd = new Date(Date.UTC(year, monthZeroIndexed + 1, 1, 0, 0, 0));

    const completedRides = await this.prisma.ride.findMany({
      where: {
        hotelId,
        status: 'COMPLETED',
        completedAt: {
          gte: periodStart,
          lt: periodEnd,
        },
      },
      select: {
        currency: true,
        agreedFareCents: true,
        hotelCommissionCents: true,
        paymentMethod: true,
      },
    });

    let grossRoomFolioCents = 0;
    let hotelCommissionCents = 0;

    for (const r of completedRides) {
      if (r.paymentMethod === 'HOTEL_ROOM_FOLIO') {
        grossRoomFolioCents += r.agreedFareCents ?? 0;
      }
      hotelCommissionCents += r.hotelCommissionCents ?? 0;
    }

    const netPayableByHotelCents = grossRoomFolioCents - hotelCommissionCents;
    const invoiceNumber = `INV-${hotel.code}-${year}${String(
      monthZeroIndexed + 1
    ).padStart(2, '0')}`;

    return this.prisma.hotelInvoice.upsert({
      where: { invoiceNumber },
      update: {
        grossRoomFolioCents,
        hotelCommissionCents,
        netPayableByHotelCents,
      },
      create: {
        hotelId,
        invoiceNumber,
        billingPeriodStart: periodStart,
        billingPeriodEnd: periodEnd,
        currency: hotel.billingCurrency,
        grossRoomFolioCents,
        hotelCommissionCents,
        netPayableByHotelCents,
        status: 'ISSUED',
        dueAt: new Date(periodEnd.getTime() + 14 * 24 * 60 * 60 * 1000),
      },
    });
  }
}
