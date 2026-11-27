// ============================================================================
// Real-Time Bidding Engine & Commission Split Settlement Service
// ============================================================================

import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import {
  BidSubmissionInput,
  CommissionSplit,
  LiveBidEvent,
  PaymentMethod,
  SpokenLanguage,
  SupportedCurrency,
  VehicleClass,
  applyBasisPoints,
  assertSupportedCurrency,
} from '../types/domain';
import { ExchangeRateService } from './fx.service';

export interface BiddingRoomConfig {
  rideId: string;
  bookingRef: string;
  currency: SupportedCurrency;
  vehicleClass: VehicleClass;
  pickupLat: number;
  pickupLng: number;
  pickupAddress: string;
  dropoffAddress: string;
  proposedFareCents: number;
  recommendedMinCents: number;
  recommendedMaxCents: number;
  paymentMethod: PaymentMethod;
  expiresAt: Date;
}

export interface AcceptBidResult {
  rideId: string;
  acceptedBidId: string;
  driverId: string;
  vehicleId: string;
  agreedFareCents: number;
  currency: SupportedCurrency;
  commissionSplit: CommissionSplit;
  rejectedBidIds: string[];
}

export class BiddingConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BiddingConflictError';
  }
}

export class BidValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BidValidationError';
  }
}

const RELEASE_LOCK_LUA = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

const VEHICLE_TIER_RANK: Record<VehicleClass, number> = {
  COMFORT_SEDAN: 1,
  FAMILY_VAN: 2,
  ACCESSIBLE_VAN: 2,
  VIP_LUXURY: 3,
};

export class BiddingEngineService {
  private static readonly DRIVER_GEO_KEY = 'drivers:geo:online';
  private static readonly ROOM_KEY_PREFIX = 'bidding:room:';
  private static readonly COOLDOWN_SEC = 15;
  private static readonly MAX_BIDS_PER_DRIVER = 3;
  private static readonly BID_TTL_MINUTES = 12;
  private static readonly DEFAULT_PLATFORM_DIRECT_BPS = 1500; // 15.00% direct B2C
  private static readonly DEFAULT_PLATFORM_B2B_BPS = 800;     // 8.00% platform share on hotel rides

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    private readonly fxService: ExchangeRateService
  ) {}

  /**
   * Opens a Redis-backed bidding room for a ride and finds nearby eligible drivers
   * via Redis GEOSEARCH within the corridor dispatch radius.
   */
  async createBiddingRoom(
    config: BiddingRoomConfig,
    searchRadiusKm = 45
  ): Promise<{ roomChannel: string; nearbyDriverIds: string[] }> {
    assertSupportedCurrency(config.currency);

    const ttlSeconds = Math.max(
      60,
      Math.ceil((config.expiresAt.getTime() - Date.now()) / 1000)
    );

    const roomKey = `${BiddingEngineService.ROOM_KEY_PREFIX}${config.rideId}`;
    await this.redis.set(
      roomKey,
      JSON.stringify({
        rideId: config.rideId,
        bookingRef: config.bookingRef,
        currency: config.currency,
        vehicleClass: config.vehicleClass,
        paymentMethod: config.paymentMethod,
        recommendedMinCents: config.recommendedMinCents,
        recommendedMaxCents: config.recommendedMaxCents,
        expiresAt: config.expiresAt.toISOString(),
      }),
      'EX',
      ttlSeconds
    );

    // Query Redis geospatial index for online drivers within radius
    const geoResults = (await this.redis.geosearch(
      BiddingEngineService.DRIVER_GEO_KEY,
      'FROMLONLAT',
      config.pickupLng,
      config.pickupLat,
      'BYRADIUS',
      searchRadiusKm,
      'km',
      'ASC',
      'COUNT',
      50
    )) as string[];

    return {
      roomChannel: `ride:${config.rideId}`,
      nearbyDriverIds: geoResults,
    };
  }

  /**
   * Validates & persists a driver counter-offer with anti-spam rate limiting,
   * vehicle class eligibility, wallet collateral checks (for cash rides),
   * and dual-currency consistency.
   */
  async submitBid(input: BidSubmissionInput): Promise<LiveBidEvent> {
    assertSupportedCurrency(input.currency);

    if (!Number.isInteger(input.offerAmountCents) || input.offerAmountCents <= 0) {
      throw new BidValidationError('Offer amount must be a positive integer in minor units.');
    }
    if (!Number.isInteger(input.etaMinutes) || input.etaMinutes < 1 || input.etaMinutes > 180) {
      throw new BidValidationError('ETA must be between 1 and 180 minutes.');
    }

    // 1. Anti-spam cooldown check in Redis
    const cooldownKey = `bid:cooldown:${input.rideId}:${input.driverId}`;
    const cooldownSet = await this.redis.set(
      cooldownKey,
      '1',
      'EX',
      BiddingEngineService.COOLDOWN_SEC,
      'NX'
    );
    if (!cooldownSet) {
      throw new BidValidationError(
        `Please wait ${BiddingEngineService.COOLDOWN_SEC} seconds before submitting another offer.`
      );
    }

    // 2. Load ride & verify bidding window is open
    const ride = await this.prisma.ride.findUnique({
      where: { id: input.rideId },
      select: {
        id: true,
        status: true,
        currency: true,
        vehicleClass: true,
        paymentMethod: true,
        recommendedMinCents: true,
        recommendedMaxCents: true,
        biddingExpiresAt: true,
      },
    });

    if (!ride || ride.status !== 'BIDDING_OPEN') {
      throw new BidValidationError('This ride is no longer accepting offers.');
    }
    if (ride.biddingExpiresAt && ride.biddingExpiresAt.getTime() < Date.now()) {
      throw new BidValidationError('The bidding window for this ride has expired.');
    }
    if (ride.currency !== input.currency) {
      throw new BidValidationError(
        `Offer must be denominated in the guest's session currency (${ride.currency}).`
      );
    }

    // 3. Enforce price corridor bounds to block spam / abusive offers
    const minAllowed = ride.recommendedMinCents
      ? Math.round(ride.recommendedMinCents * 0.65)
      : 1000;
    const maxAllowed = ride.recommendedMaxCents
      ? Math.round(ride.recommendedMaxCents * 1.5)
      : 250000;

    if (input.offerAmountCents < minAllowed || input.offerAmountCents > maxAllowed) {
      throw new BidValidationError(
        `Offer out of permitted range (${minAllowed} - ${maxAllowed} minor units).`
      );
    }

    // 4. Verify driver & vehicle eligibility + anti-spam bid count
    const [driver, vehicle, priorDriverBids] = await Promise.all([
      this.prisma.driver.findUnique({
        where: { id: input.driverId },
        select: {
          id: true,
          verificationStatus: true,
          isOnline: true,
          isAvailableForBidding: true,
          ratingAvg: true,
          spokenLanguages: true,
          walletUsdCents: true,
          walletEurCents: true,
          minRequiredWalletUsdCents: true,
        },
      }),
      this.prisma.vehicle.findUnique({
        where: { id: input.vehicleId },
        select: {
          id: true,
          driverId: true,
          vehicleClass: true,
          make: true,
          model: true,
          year: true,
          photoUrls: true,
          isActive: true,
        },
      }),
      this.prisma.rideBid.count({
        where: {
          rideId: input.rideId,
          driverId: input.driverId,
        },
      }),
    ]);

    if (!driver || driver.verificationStatus !== 'TOURISM_POLICE_CLEARED') {
      throw new BidValidationError('Driver is not cleared for tourism corridor bidding.');
    }
    if (!driver.isOnline || !driver.isAvailableForBidding) {
      throw new BidValidationError('Driver is currently unavailable.');
    }
    if (!vehicle || vehicle.driverId !== driver.id || !vehicle.isActive) {
      throw new BidValidationError('Selected vehicle is invalid or inactive.');
    }

    // Allow exact vehicle class or complimentary upgrade (e.g. VIP_LUXURY bidding on COMFORT_SEDAN),
    // except ACCESSIBLE_VAN requests strictly require ACCESSIBLE_VAN.
    if (ride.vehicleClass === 'ACCESSIBLE_VAN' && vehicle.vehicleClass !== 'ACCESSIBLE_VAN') {
      throw new BidValidationError('Wheelchair-accessible van is strictly required for this ride.');
    }
    if (VEHICLE_TIER_RANK[vehicle.vehicleClass] < VEHICLE_TIER_RANK[ride.vehicleClass]) {
      throw new BidValidationError(
        `Vehicle class ${vehicle.vehicleClass} does not meet requested ${ride.vehicleClass}.`
      );
    }

    if (priorDriverBids >= BiddingEngineService.MAX_BIDS_PER_DRIVER) {
      throw new BidValidationError(
        `Maximum of ${BiddingEngineService.MAX_BIDS_PER_DRIVER} offers reached for this ride.`
      );
    }

    // 5. Cash-ride wallet collateral check (ensures platform/hotel commission can be debited)
    if (ride.paymentMethod === 'CASH_DRIVER') {
      const totalWalletUsdEquivalent = await this.computeWalletUsdEquivalent(
        driver.walletUsdCents,
        driver.walletEurCents
      );
      if (totalWalletUsdEquivalent < driver.minRequiredWalletUsdCents) {
        throw new BidValidationError(
          'Insufficient digital wallet collateral for cash-in-hand USD/EUR rides.'
        );
      }
    }

    // 6. Supersede any previous PENDING bid by the same driver on this ride & persist new bid
    const bidExpiresAt = new Date(
      Date.now() + BiddingEngineService.BID_TTL_MINUTES * 60 * 1000
    );

    const createdBid = await this.prisma.$transaction(async (tx) => {
      await tx.rideBid.updateMany({
        where: {
          rideId: input.rideId,
          driverId: input.driverId,
          status: 'PENDING',
        },
        data: { status: 'WITHDRAWN' },
      });

      return tx.rideBid.create({
        data: {
          rideId: input.rideId,
          driverId: input.driverId,
          vehicleId: input.vehicleId,
          currency: input.currency,
          offerAmountCents: input.offerAmountCents,
          etaMinutes: input.etaMinutes,
          driverRatingSnap: driver.ratingAvg,
          spokenLanguagesSnap: driver.spokenLanguages,
          vehicleModelSnap: `${vehicle.year} ${vehicle.make} ${vehicle.model}`,
          vehiclePhotosSnap: vehicle.photoUrls,
          driverNote: input.driverNote?.slice(0, 240) ?? null,
          status: 'PENDING',
          expiresAt: bidExpiresAt,
        },
      });
    });

    return {
      bidId: createdBid.id,
      rideId: createdBid.rideId,
      driverId: createdBid.driverId,
      currency: createdBid.currency as SupportedCurrency,
      offerAmountCents: createdBid.offerAmountCents,
      etaMinutes: createdBid.etaMinutes,
      driverRating: Number(createdBid.driverRatingSnap),
      spokenLanguages: createdBid.spokenLanguagesSnap as SpokenLanguage[],
      vehicleModel: createdBid.vehicleModelSnap,
      vehicleClass: vehicle.vehicleClass as VehicleClass,
      vehiclePhotos: createdBid.vehiclePhotosSnap,
      driverNote: createdBid.driverNote,
      expiresAt: createdBid.expiresAt.toISOString(),
      createdAt: createdBid.createdAt.toISOString(),
    };
  }

  /**
   * Atomically locks the ride to a single winning driver & bid using a Redis
   * distributed lock + PostgreSQL conditional state transition + partial unique index.
   */
  async acceptBidAtomically(
    rideId: string,
    bidId: string,
    actorUserId: string
  ): Promise<AcceptBidResult> {
    const lockKey = `lock:ride:accept:${rideId}`;
    const lockToken = randomUUID();

    const acquired = await this.redis.set(lockKey, lockToken, 'PX', 8000, 'NX');
    if (!acquired) {
      throw new BiddingConflictError(
        'Another acceptance operation is currently in progress for this ride.'
      );
    }

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const ride = await tx.ride.findUnique({
          where: { id: rideId },
          include: {
            hotel: {
              select: {
                id: true,
                commissionRateBps: true,
                allowRoomFolioCharge: true,
                maxRoomFolioRideCents: true,
              },
            },
          },
        });

        if (!ride) {
          throw new BidValidationError('Ride not found.');
        }

        const isAuthorized =
          ride.guestId === actorUserId || ride.dispatchedByUserId === actorUserId;
        if (!isAuthorized) {
          throw new BidValidationError('Only the booking guest or hotel concierge can accept a bid.');
        }

        if (ride.status !== 'BIDDING_OPEN') {
          throw new BiddingConflictError(`Ride cannot be locked from state ${ride.status}.`);
        }

        const bid = await tx.rideBid.findUnique({
          where: { id: bidId },
        });

        if (!bid || bid.rideId !== rideId || bid.status !== 'PENDING') {
          throw new BidValidationError('Selected offer is no longer available.');
        }
        if (bid.expiresAt.getTime() < Date.now()) {
          throw new BidValidationError('Selected offer has expired.');
        }

        const agreedFareCents = bid.offerAmountCents + ride.addonsTotalCents;

        // Validate Hotel Room Folio ceiling if paying via Room Charge
        if (ride.paymentMethod === 'HOTEL_ROOM_FOLIO') {
          if (!ride.hotel?.allowRoomFolioCharge) {
            throw new BidValidationError('This hotel does not permit Room Folio charges.');
          }
          if (agreedFareCents > ride.hotel.maxRoomFolioRideCents) {
            throw new BidValidationError('Agreed fare exceeds the hotel Room Folio limit.');
          }
        }

        const split = this.calculateCommissionSplit({
          grossFareCents: agreedFareCents,
          currency: ride.currency as SupportedCurrency,
          hotelCommissionRateBps: ride.hotel ? ride.hotel.commissionRateBps : 0,
        });

        // Atomic optimistic state transition: guarantees 1 winner even without Redis
        const rideLockResult = await tx.ride.updateMany({
          where: {
            id: rideId,
            status: 'BIDDING_OPEN',
          },
          data: {
            status: 'DRIVER_ASSIGNED',
            driverId: bid.driverId,
            vehicleId: bid.vehicleId,
            acceptedBidId: bid.id,
            agreedFareCents,
            driverNetCents: split.driverNetCents,
            hotelCommissionCents: split.hotelCommissionCents,
            platformCommissionCents: split.platformCommissionCents,
            driverAssignedAt: new Date(),
          },
        });

        if (rideLockResult.count !== 1) {
          throw new BiddingConflictError('Ride was already locked by another acceptance.');
        }

        await tx.rideBid.update({
          where: { id: bid.id },
          data: { status: 'ACCEPTED' },
        });

        const competingBids = await tx.rideBid.findMany({
          where: {
            rideId,
            id: { not: bid.id },
            status: 'PENDING',
          },
          select: { id: true },
        });

        await tx.rideBid.updateMany({
          where: {
            rideId,
            id: { not: bid.id },
            status: 'PENDING',
          },
          data: { status: 'REJECTED' },
        });

        // Mark driver busy from concurrent bidding
        await tx.driver.update({
          where: { id: bid.driverId },
          data: { isAvailableForBidding: false },
        });

        // If Cash-to-Driver, immediately record commission debit on driver's digital wallet
        if (ride.paymentMethod === 'CASH_DRIVER') {
          const totalCommissionCents =
            split.hotelCommissionCents + split.platformCommissionCents;

          await this.debitDriverWalletInTx(
            tx,
            bid.driverId,
            ride.id,
            ride.currency as SupportedCurrency,
            totalCommissionCents,
            'CASH_COMMISSION_DEDUCTION',
            `Platform + Hotel commission for ${ride.bookingRef}`
          );
        }

        return {
          rideId: ride.id,
          acceptedBidId: bid.id,
          driverId: bid.driverId,
          vehicleId: bid.vehicleId,
          agreedFareCents,
          currency: ride.currency as SupportedCurrency,
          commissionSplit: split,
          rejectedBidIds: competingBids.map((b) => b.id),
        };
      });

      // Clean up active Redis bidding room cache
      await this.redis.del(`${BiddingEngineService.ROOM_KEY_PREFIX}${rideId}`);

      return result;
    } finally {
      await this.redis.eval(RELEASE_LOCK_LUA, 1, lockKey, lockToken);
    }
  }

  /**
   * Deterministic integer-cent commission split:
   * - B2B2C Hotel Ride: Hotel gets configured bps (e.g. 12%), Platform gets 8%, Driver gets 80%.
   * - Direct B2C Ride: Platform gets 15%, Hotel gets 0%, Driver gets 85%.
   * Remainder cents always stay exact so sum === grossFareCents.
   */
  calculateCommissionSplit(params: {
    grossFareCents: number;
    currency: SupportedCurrency;
    hotelCommissionRateBps: number;
  }): CommissionSplit {
    assertSupportedCurrency(params.currency);

    const hasHotel = params.hotelCommissionRateBps > 0;
    const hotelRateBps = hasHotel ? params.hotelCommissionRateBps : 0;
    const platformRateBps = hasHotel
      ? BiddingEngineService.DEFAULT_PLATFORM_B2B_BPS
      : BiddingEngineService.DEFAULT_PLATFORM_DIRECT_BPS;

    const hotelCommissionCents = applyBasisPoints(params.grossFareCents, hotelRateBps);
    const platformCommissionCents = applyBasisPoints(params.grossFareCents, platformRateBps);
    const driverNetCents =
      params.grossFareCents - hotelCommissionCents - platformCommissionCents;

    if (driverNetCents < 0) {
      throw new Error('Commission split configuration exceeds 100% of gross fare.');
    }

    return {
      currency: params.currency,
      grossFareCents: params.grossFareCents,
      driverNetCents,
      hotelCommissionCents,
      platformCommissionCents,
      hotelRateBps,
      platformRateBps,
    };
  }

  private async computeWalletUsdEquivalent(
    walletUsdCents: number,
    walletEurCents: number
  ): Promise<number> {
    if (walletEurCents <= 0) {
      return walletUsdCents + walletEurCents; // Conservative if negative
    }
    const { convertedCents } = await this.fxService.convertMinorUnits(
      walletEurCents,
      'EUR',
      'USD'
    );
    return walletUsdCents + convertedCents;
  }

  private async debitDriverWalletInTx(
    tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0],
    driverId: string,
    rideId: string,
    currency: SupportedCurrency,
    amountCents: number,
    reasonCode: string,
    description: string
  ): Promise<void> {
    const driver = await tx.driver.findUniqueOrThrow({
      where: { id: driverId },
      select: { walletUsdCents: true, walletEurCents: true },
    });

    const currentBalance =
      currency === 'EUR' ? driver.walletEurCents : driver.walletUsdCents;
    const newBalance = currentBalance - amountCents;

    await tx.driver.update({
      where: { id: driverId },
      data:
        currency === 'EUR'
          ? { walletEurCents: newBalance }
          : { walletUsdCents: newBalance },
    });

    await tx.walletLedger.create({
      data: {
        driverId,
        rideId,
        currency,
        direction: 'DEBIT',
        amountCents,
        balanceAfterCents: newBalance,
        reasonCode,
        idempotencyKey: `debit:${rideId}:${driverId}:${reasonCode}`,
        description,
      },
    });
  }
}
