// ============================================================================
// Guest Ride Lifecycle Service (Creation, Add-ons, Completion & Payouts)
// ============================================================================

import { PrismaClient } from '@prisma/client';
import {
  AddonSelectionInput,
  Coordinates,
  PaymentMethod,
  RideMode,
  SupportedCurrency,
  VehicleClass,
  assertSupportedCurrency,
} from '../types/domain';
import { GeofencePricingService } from './geofence-pricing.service';
import { BiddingEngineService } from './bidding.service';
import { CheckpointPermitVaultService } from '../workers/passport-purge.worker';

export interface CreateGuestRideInput {
  guestId: string;
  hotelId?: string;
  roomNumber?: string;
  currency: SupportedCurrency;
  mode: Extract<RideMode, 'FIXED_TRANSFER' | 'BIDDING_INTERCITY' | 'CHAUFFEUR_CHARTER'>;
  vehicleClass: VehicleClass;
  pickupAddress: string;
  pickup: Coordinates;
  dropoffAddress: string;
  dropoff: Coordinates;
  paymentMethod: PaymentMethod;
  proposedFareCents?: number;
  charterHours?: 8 | 12;
  flightNumber?: string;
  meetAndGreetSign?: string;
  passengerCount?: number;
  luggageCount?: number;
  addons?: AddonSelectionInput[];
}

export class RideLifecycleService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly pricingService: GeofencePricingService,
    private readonly biddingEngine: BiddingEngineService,
    private readonly permitVault: CheckpointPermitVaultService
  ) {}

  async createGuestRide(input: CreateGuestRideInput) {
    assertSupportedCurrency(input.currency);

    const quote = await this.pricingService.calculateQuote({
      currency: input.currency,
      mode: input.mode,
      vehicleClass: input.vehicleClass,
      pickup: input.pickup,
      dropoff: input.dropoff,
      addons: input.addons,
      charterHours: input.charterHours,
      flightNumber: input.flightNumber,
      hotelId: input.hotelId,
    });

    let hotelCommissionRateBps = 0;
    if (input.hotelId) {
      const hotel = await this.prisma.hotel.findUnique({
        where: { id: input.hotelId },
        select: {
          commissionRateBps: true,
          allowRoomFolioCharge: true,
          maxRoomFolioRideCents: true,
        },
      });
      if (!hotel) {
        throw new Error('Bound hotel not found.');
      }
      hotelCommissionRateBps = hotel.commissionRateBps;

      if (input.paymentMethod === 'HOTEL_ROOM_FOLIO') {
        if (!hotel.allowRoomFolioCharge) {
          throw new Error('Hotel Room Folio charges are not enabled.');
        }
        const checkAmount =
          input.proposedFareCents !== undefined
            ? input.proposedFareCents + quote.addonsTotalCents
            : quote.totalEstimatedCents;
        if (checkAmount > hotel.maxRoomFolioRideCents) {
          throw new Error('Ride total exceeds hotel Room Folio cap.');
        }
      }
    } else if (input.paymentMethod === 'HOTEL_ROOM_FOLIO') {
      throw new Error('Hotel Room Folio requires an active hotel room session.');
    }

    const bookingRef = `RS-${new Date().getFullYear()}-${Math.floor(
      100000 + Math.random() * 900000
    )}`;
    const isFixed = input.mode === 'FIXED_TRANSFER';
    const initialStatus = isFixed ? 'QUOTED' : 'BIDDING_OPEN';
    const biddingExpiresAt = isFixed
      ? null
      : new Date(Date.now() + 15 * 60_000);

    const fixedSplit = isFixed
      ? this.biddingEngine.calculateCommissionSplit({
          grossFareCents: quote.totalEstimatedCents,
          currency: input.currency,
          hotelCommissionRateBps,
        })
      : null;

    const rideId = await this.prisma.$transaction(async (tx) => {
      const inserted = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO rides (
          id,
          booking_ref,
          mode,
          status,
          currency,
          guest_id,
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
          meet_and_greet_sign,
          charter_hours,
          base_fare_cents,
          addons_total_cents,
          proposed_fare_cents,
          recommended_min_cents,
          recommended_max_cents,
          agreed_fare_cents,
          driver_net_cents,
          hotel_commission_cents,
          platform_commission_cents,
          fx_rate_snapshot,
          payment_method,
          payment_status,
          requires_checkpoint_permit,
          bidding_expires_at,
          passenger_count,
          luggage_count,
          created_at,
          updated_at
        ) VALUES (
          gen_random_uuid(),
          ${bookingRef},
          ${input.mode}::"RideMode",
          ${initialStatus}::"RideStatus",
          ${input.currency}::"Currency",
          ${input.guestId}::uuid,
          ${input.hotelId ?? null}::uuid,
          ${input.roomNumber ?? null},
          ${input.vehicleClass}::"VehicleClass",
          ${input.pickupAddress},
          ST_SetSRID(ST_MakePoint(${input.pickup.lng}, ${input.pickup.lat}), 4326),
          ${quote.pickupZone?.id ?? null}::uuid,
          ${input.dropoffAddress},
          ST_SetSRID(ST_MakePoint(${input.dropoff.lng}, ${input.dropoff.lat}), 4326),
          ${quote.dropoffZone?.id ?? null}::uuid,
          ${quote.estimatedDistanceKm},
          ${quote.estimatedDurationMin},
          ${input.flightNumber ?? null},
          ${input.meetAndGreetSign ?? null},
          ${input.charterHours ?? null},
          ${quote.baseFareCents},
          ${quote.addonsTotalCents},
          ${isFixed ? null : input.proposedFareCents ?? quote.baseFareCents},
          ${quote.recommendedMinCents},
          ${quote.recommendedMaxCents},
          ${isFixed ? quote.totalEstimatedCents : null},
          ${fixedSplit?.driverNetCents ?? null},
          ${fixedSplit?.hotelCommissionCents ?? null},
          ${fixedSplit?.platformCommissionCents ?? null},
          ${quote.fxRateApplied},
          ${input.paymentMethod}::"PaymentMethod",
          ${
            input.paymentMethod === 'HOTEL_ROOM_FOLIO' && isFixed
              ? 'POSTED_TO_FOLIO'
              : 'UNPAID'
          }::"PaymentStatus",
          ${quote.requiresCheckpointPermit},
          ${biddingExpiresAt},
          ${input.passengerCount ?? 1},
          ${input.luggageCount ?? 1},
          NOW(),
          NOW()
        )
        RETURNING id::text;
      `;

      const createdRideId = inserted[0].id;

      for (const addon of quote.pricedAddons) {
        await tx.rideSelectedAddon.create({
          data: {
            rideId: createdRideId,
            addonId: addon.addonId,
            quantity: addon.quantity,
            currency: addon.currency,
            unitPriceCents: addon.unitPriceCents,
            totalCents: addon.totalCents,
          },
        });
      }

      return createdRideId;
    });

    return {
      rideId,
      bookingRef,
      status: initialStatus,
      quote,
      biddingExpiresAt: biddingExpiresAt?.toISOString() ?? null,
    };
  }

  /**
   * Completes an active ride, credits driver wallet for Card/Room-Folio rides,
   * frees the driver for new bids, and schedules 24h passport auto-purge.
   */
  async completeRide(rideId: string, actorDriverId: string) {
    const completedAt = new Date();

    const updatedRide = await this.prisma.$transaction(async (tx) => {
      const ride = await tx.ride.findUnique({
        where: { id: rideId },
      });

      if (!ride || ride.driverId !== actorDriverId) {
        throw new Error('Ride not found or not assigned to this driver.');
      }
      if (ride.status !== 'IN_PROGRESS' && ride.status !== 'DRIVER_ARRIVED') {
        throw new Error(`Cannot complete ride from status ${ride.status}.`);
      }

      const totalChargedCents =
        (ride.agreedFareCents ?? ride.baseFareCents + ride.addonsTotalCents) +
        ride.waitingFeeCents;

      const updated = await tx.ride.update({
        where: { id: rideId },
        data: {
          status: 'COMPLETED',
          completedAt,
          totalChargedCents,
          paymentStatus:
            ride.paymentMethod === 'CASH_DRIVER'
              ? 'SETTLED_CASH'
              : ride.paymentMethod === 'HOTEL_ROOM_FOLIO'
              ? 'POSTED_TO_FOLIO'
              : ride.paymentStatus,
        },
      });

      // Credit driver digital wallet for non-cash rides (Card / Room Folio)
      if (
        ride.paymentMethod !== 'CASH_DRIVER' &&
        ride.driverNetCents &&
        ride.driverNetCents > 0
      ) {
        const driver = await tx.driver.findUniqueOrThrow({
          where: { id: actorDriverId },
          select: { walletUsdCents: true, walletEurCents: true },
        });
        const isEur = ride.currency === 'EUR';
        const newBalance =
          (isEur ? driver.walletEurCents : driver.walletUsdCents) +
          ride.driverNetCents;

        await tx.driver.update({
          where: { id: actorDriverId },
          data: {
            isAvailableForBidding: true,
            totalTrips: { increment: 1 },
            ...(isEur
              ? { walletEurCents: newBalance }
              : { walletUsdCents: newBalance }),
          },
        });

        await tx.walletLedger.create({
          data: {
            driverId: actorDriverId,
            rideId: ride.id,
            currency: ride.currency,
            direction: 'CREDIT',
            amountCents: ride.driverNetCents,
            balanceAfterCents: newBalance,
            reasonCode: 'CARD_PAYOUT',
            idempotencyKey: `credit:${ride.id}:${actorDriverId}:COMPLETE`,
            description: `Net driver earnings for ${ride.bookingRef}`,
          },
        });
      } else {
        await tx.driver.update({
          where: { id: actorDriverId },
          data: {
            isAvailableForBidding: true,
            totalTrips: { increment: 1 },
          },
        });
      }

      return updated;
    });

    await this.permitVault.schedulePostRidePurge(rideId, completedAt);

    return updatedRide;
  }
}
