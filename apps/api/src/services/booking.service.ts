// ============================================================================
// Standalone Advance Booking Service: Date/Time Scheduled Transfers with 30% Deposit
// Pure Fixed-Rate Pricing (No Bidding), Monitored Chat Initialization & Cancellation Policy
// ============================================================================

import { PrismaClient } from '@prisma/client';
import {
  AddonSelectionInput,
  Coordinates,
  PaymentMethod,
  SupportedCurrency,
  VehicleClass,
  applyBasisPoints,
  assertSupportedCurrency,
} from '../types/domain';
import { GeofencePricingService } from './geofence-pricing.service';
import { StripePaymentService } from './stripe-payment.service';
import type { NotificationService } from './notification.service';

export interface CreateAdvanceBookingInput {
  guestId: string;
  hotelId?: string;
  roomNumber?: string;
  currency: SupportedCurrency;
  vehicleClass: VehicleClass;
  pickupAddress: string;
  pickup: Coordinates;
  dropoffAddress: string;
  dropoff: Coordinates;
  scheduledPickupAt: Date;
  flightNumber?: string;
  meetAndGreetSign?: string;
  passengerCount?: number;
  luggageCount?: number;
  guestNotes?: string;
  addons?: AddonSelectionInput[];
}

export interface AdvanceBookingQuote {
  totalFareCents: number;
  depositAmountCents: number;
  remainderAmountCents: number;
  depositPercent: number;
  freeCancelDeadline: Date;
  currency: SupportedCurrency;
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  pickupZoneName: string | null;
  dropoffZoneName: string | null;
}

export class BookingService {
  public static readonly DEFAULT_DEPOSIT_BPS = 3000; // 30.00%
  public static readonly FREE_CANCEL_HOURS_BEFORE = 24;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly pricingService: GeofencePricingService,
    private readonly stripeService?: StripePaymentService,
    private readonly notificationService?: NotificationService
  ) {}

  /**
   * Pre-calculates pure fixed-rate advance booking quotes with exact 30% deposit
   * and cancellation deadline calculation.
   */
  async calculateAdvanceQuote(params: {
    currency: SupportedCurrency;
    vehicleClass: VehicleClass;
    pickup: Coordinates;
    dropoff: Coordinates;
    scheduledPickupAt: Date;
    addons?: AddonSelectionInput[];
    hotelId?: string;
  }): Promise<AdvanceBookingQuote> {
    assertSupportedCurrency(params.currency);

    const quote = await this.pricingService.calculateQuote({
      currency: params.currency,
      mode: 'FIXED_TRANSFER',
      vehicleClass: params.vehicleClass,
      pickup: params.pickup,
      dropoff: params.dropoff,
      addons: params.addons,
      hotelId: params.hotelId,
    });

    const totalFareCents = quote.totalEstimatedCents;
    const depositAmountCents = applyBasisPoints(
      totalFareCents,
      BookingService.DEFAULT_DEPOSIT_BPS
    );
    const remainderAmountCents = totalFareCents - depositAmountCents;

    const freeCancelDeadline = new Date(
      params.scheduledPickupAt.getTime() -
        BookingService.FREE_CANCEL_HOURS_BEFORE * 3600 * 1000
    );

    return {
      totalFareCents,
      depositAmountCents,
      remainderAmountCents,
      depositPercent: 30,
      freeCancelDeadline,
      currency: params.currency,
      estimatedDistanceKm: quote.estimatedDistanceKm,
      estimatedDurationMin: quote.estimatedDurationMin,
      pickupZoneName: quote.pickupZone?.name ?? null,
      dropoffZoneName: quote.dropoffZone?.name ?? null,
    };
  }

  /**
   * Creates an advance scheduled booking with PENDING_DEPOSIT status.
   * Immediately provisions the GUEST_PLATFORM monitored chat channel.
   */
  async createAdvanceBooking(input: CreateAdvanceBookingInput) {
    assertSupportedCurrency(input.currency);

    const now = new Date();
    if (input.scheduledPickupAt.getTime() < now.getTime() + 15 * 60 * 1000) {
      throw new Error(
        'Advance booking pickup must be at least 15 minutes in the future.'
      );
    }

    const quote = await this.calculateAdvanceQuote({
      currency: input.currency,
      vehicleClass: input.vehicleClass,
      pickup: input.pickup,
      dropoff: input.dropoff,
      scheduledPickupAt: input.scheduledPickupAt,
      addons: input.addons,
      hotelId: input.hotelId,
    });

    const bookingRef = `RS-ADV-${now.getFullYear()}-${Math.floor(
      100000 + Math.random() * 900000
    )}`;

    const rideRows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO rides (
        id, booking_ref, mode, status, currency,
        guest_id, hotel_id, room_number, vehicle_class,
        pickup_address, pickup_point,
        dropoff_address, dropoff_point,
        estimated_distance_km, estimated_duration_min,
        scheduled_pickup_at, flight_number, meet_and_greet_sign,
        passenger_count, luggage_count, notes,
        base_fare_cents, addons_total_cents, agreed_fare_cents,
        deposit_amount_cents, remainder_amount_cents, free_cancel_deadline,
        payment_method, payment_status,
        created_at, updated_at
      ) VALUES (
        gen_random_uuid(),
        ${bookingRef},
        'FIXED_TRANSFER'::"RideMode",
        'PENDING_DEPOSIT'::"RideStatus",
        ${input.currency}::"Currency",
        ${input.guestId}::uuid,
        ${input.hotelId ? input.hotelId : null}::uuid,
        ${input.roomNumber ?? null},
        ${input.vehicleClass}::"VehicleClass",
        ${input.pickupAddress},
        ST_SetSRID(ST_MakePoint(${input.pickup.lng}, ${input.pickup.lat}), 4326),
        ${input.dropoffAddress},
        ST_SetSRID(ST_MakePoint(${input.dropoff.lng}, ${input.dropoff.lat}), 4326),
        ${quote.estimatedDistanceKm},
        ${quote.estimatedDurationMin},
        ${input.scheduledPickupAt},
        ${input.flightNumber ?? null},
        ${input.meetAndGreetSign ?? null},
        ${input.passengerCount ?? 1},
        ${input.luggageCount ?? 1},
        ${input.guestNotes ?? null},
        ${quote.totalFareCents},
        0,
        ${quote.totalFareCents},
        ${quote.depositAmountCents},
        ${quote.remainderAmountCents},
        ${quote.freeCancelDeadline},
        'STRIPE_CARD'::"PaymentMethod",
        'UNPAID'::"PaymentStatus",
        NOW(),
        NOW()
      )
      RETURNING id::text;
    `;

    const rideId = rideRows[0].id;

    // Persist priced addons if provided
    if (input.addons && input.addons.length > 0) {
      for (const addonInput of input.addons) {
        const addon = await this.prisma.rideAddon.findUnique({
          where: { code: addonInput.code },
        });
        if (addon && addon.isActive) {
          const unitPriceCents =
            input.currency === 'EUR' ? addon.priceEurCents : addon.priceUsdCents;
          await this.prisma.rideSelectedAddon.create({
            data: {
              rideId,
              addonId: addon.id,
              quantity: addonInput.quantity,
              currency: input.currency,
              unitPriceCents,
              totalCents: unitPriceCents * addonInput.quantity,
            },
          });
        }
      }
    }

    // Automatically provision the GUEST_PLATFORM monitored chat channel
    const platformChannel = await this.prisma.chatChannel.create({
      data: {
        rideId,
        channelType: 'GUEST_PLATFORM',
        guestId: input.guestId,
      },
    });

    // Send initial automated welcome & support message
    await this.prisma.chatMessage.create({
      data: {
        channelId: platformChannel.id,
        senderId: input.guestId, // System representation
        senderRole: 'PLATFORM_ADMIN',
        messageText:
          'Welcome to Red Sea Riviera Transfers! Your booking has been initiated. Complete the 30% deposit to confirm your reservation. Our 24/7 concierge team is here to assist with any questions.',
      },
    });

    return {
      rideId,
      bookingRef,
      status: 'PENDING_DEPOSIT' as const,
      quote,
      platformChannelId: platformChannel.id,
    };
  }

  /**
   * Confirms payment of the 30% deposit.
   * Transitions ride to DEPOSIT_PAID and notifies the guest via chat.
   */
  async confirmDeposit(params: {
    rideId: string;
    stripePaymentIntentId: string;
    amountCents: number;
  }) {
    const ride = await this.prisma.ride.findUnique({
      where: { id: params.rideId },
      include: { guest: true },
    });

    if (!ride) throw new Error('Ride booking not found.');
    if (ride.status !== 'PENDING_DEPOSIT') {
      throw new Error(
        `Cannot confirm deposit for ride with status "${ride.status}".`
      );
    }

    const requiredDepositCents =
      ride.depositAmountCents ??
      applyBasisPoints(ride.baseFareCents, BookingService.DEFAULT_DEPOSIT_BPS);

    if (params.amountCents < requiredDepositCents) {
      throw new Error(
        `Deposit amount (${params.amountCents}) is less than required 30% deposit (${requiredDepositCents}).`
      );
    }

    if (this.stripeService) {
      await this.stripeService.verifyPaymentIntentSucceeded(
        params.stripePaymentIntentId,
        requiredDepositCents
      );
    }

    const updatedRide = await this.prisma.ride.update({
      where: { id: params.rideId },
      data: {
        status: 'DEPOSIT_PAID',
        paymentStatus: 'AUTHORIZED',
        depositPaidAt: new Date(),
        depositStripeIntentId: params.stripePaymentIntentId,
      },
    });

    // Notify guest in GUEST_PLATFORM channel
    const channel = await this.prisma.chatChannel.findUnique({
      where: {
        rideId_channelType: {
          rideId: params.rideId,
          channelType: 'GUEST_PLATFORM',
        },
      },
    });

    if (channel) {
      const deadlineStr = ride.freeCancelDeadline
        ? ride.freeCancelDeadline.toUTCString()
        : '24 hours prior to pickup';

      await this.prisma.chatMessage.create({
        data: {
          channelId: channel.id,
          senderId: ride.guestId,
          senderRole: 'PLATFORM_ADMIN',
          messageText: `✅ 30% Deposit confirmed! Your private transfer is secured. Free cancellation is available until ${deadlineStr}. Your chauffeur will be assigned prior to pickup.`,
        },
      });
    }

    if (this.notificationService && ride.guest) {
      const symbol = ride.currency === 'EUR' ? '€' : '$';
      await this.notificationService.notifyDepositConfirmed({
        email: ride.guest.email,
        whatsappPhone: ride.guest.whatsappPhone,
        bookingRef: ride.bookingRef,
        depositFormatted: `${symbol}${(requiredDepositCents / 100).toFixed(2)}`,
        pickupAddress: ride.pickupAddress,
        dropoffAddress: ride.dropoffAddress,
      });
    }

    return updatedRide;
  }

  /**
   * Assigns a verified tourism-police cleared chauffeur to the booking.
   * Automatically initializes GUEST_DRIVER and DRIVER_PLATFORM monitored chat channels.
   */
  async assignDriver(params: {
    rideId: string;
    driverId: string;
    vehicleId?: string;
  }) {
    const ride = await this.prisma.ride.findUnique({
      where: { id: params.rideId },
      include: { guest: true },
    });

    if (!ride) throw new Error('Ride booking not found.');
    if (ride.status !== 'DEPOSIT_PAID' && ride.status !== 'QUOTED') {
      throw new Error(
        `Cannot assign driver to ride in status "${ride.status}".`
      );
    }

    const driver = await this.prisma.driver.findUnique({
      where: { id: params.driverId },
      include: {
        user: true,
        vehicles: { where: { isActive: true } },
      },
    });

    if (!driver) throw new Error('Driver not found.');
    if (driver.verificationStatus !== 'TOURISM_POLICE_CLEARED') {
      throw new Error('Driver must be cleared by Tourism Police.');
    }

    const selectedVehicle = params.vehicleId
      ? driver.vehicles.find((v) => v.id === params.vehicleId)
      : driver.vehicles.find((v) => v.vehicleClass === ride.vehicleClass) ??
        driver.vehicles[0];

    if (!selectedVehicle) {
      throw new Error('No active vehicle available for this driver.');
    }

    const updatedRide = await this.prisma.ride.update({
      where: { id: params.rideId },
      data: {
        driverId: driver.id,
        vehicleId: selectedVehicle.id,
        status: 'DRIVER_ASSIGNED',
        driverAssignedAt: new Date(),
      },
    });

    // 1. Ensure GUEST_DRIVER channel exists
    const guestDriverChannel = await this.prisma.chatChannel.upsert({
      where: {
        rideId_channelType: {
          rideId: params.rideId,
          channelType: 'GUEST_DRIVER',
        },
      },
      update: { driverId: driver.id, isActive: true },
      create: {
        rideId: params.rideId,
        channelType: 'GUEST_DRIVER',
        guestId: ride.guestId,
        driverId: driver.id,
      },
    });

    // 2. Ensure DRIVER_PLATFORM channel exists
    await this.prisma.chatChannel.upsert({
      where: {
        rideId_channelType: {
          rideId: params.rideId,
          channelType: 'DRIVER_PLATFORM',
        },
      },
      update: { driverId: driver.id, isActive: true },
      create: {
        rideId: params.rideId,
        channelType: 'DRIVER_PLATFORM',
        guestId: ride.guestId,
        driverId: driver.id,
      },
    });

    // Post introductory system message in GUEST_DRIVER channel
    await this.prisma.chatMessage.create({
      data: {
        channelId: guestDriverChannel.id,
        senderId: driver.userId,
        senderRole: 'DRIVER',
        messageText: `Hello! I am your verified private chauffeur, ${driver.user.fullName}. I will be driving a ${selectedVehicle.color} ${selectedVehicle.make} ${selectedVehicle.model} (Plate: ${selectedVehicle.plateNumber}). You can chat with me here anytime before and during your ride.`,
      },
    });

    if (this.notificationService && ride.guest) {
      await this.notificationService.notifyDriverAssigned({
        email: ride.guest.email,
        whatsappPhone: ride.guest.whatsappPhone,
        bookingRef: ride.bookingRef,
        driverName: driver.user.fullName,
        vehicleLabel: `${selectedVehicle.color} ${selectedVehicle.make} ${selectedVehicle.model}`,
        plateNumber: selectedVehicle.plateNumber,
      });
    }

    return updatedRide;
  }

  /**
   * Handles cancellation with policy tiers:
   * - Before freeCancelDeadline: 100% refund of deposit
   * - Between deadline and scheduledPickupAt: 50% refund
   * - After scheduledPickupAt: 0% refund
   */
  async cancelBooking(params: {
    rideId: string;
    cancelledBy: 'GUEST' | 'DRIVER' | 'PLATFORM';
    reason?: string;
  }) {
    const ride = await this.prisma.ride.findUnique({
      where: { id: params.rideId },
    });

    if (!ride) throw new Error('Ride booking not found.');
    if (
      ride.status === 'COMPLETED' ||
      ride.status === 'CANCELLED_BY_GUEST' ||
      ride.status === 'CANCELLED_BY_DRIVER'
    ) {
      throw new Error(`Ride is already ${ride.status}.`);
    }

    const now = new Date();
    const depositCents = ride.depositAmountCents ?? 0;
    let refundAmountCents = 0;

    if (depositCents > 0) {
      if (ride.freeCancelDeadline && now <= ride.freeCancelDeadline) {
        refundAmountCents = depositCents; // 100% refund
      } else if (ride.scheduledPickupAt && now < ride.scheduledPickupAt) {
        refundAmountCents = Math.round(depositCents * 0.5); // 50% refund
      } else {
        refundAmountCents = 0; // 0% refund
      }
    }

    const newStatus =
      params.cancelledBy === 'GUEST'
        ? 'CANCELLED_BY_GUEST'
        : 'CANCELLED_BY_DRIVER';

    let stripeRefundId: string | null = null;
    if (
      refundAmountCents > 0 &&
      ride.depositStripeIntentId &&
      this.stripeService
    ) {
      const refundRes = await this.stripeService.refundPaymentIntent({
        paymentIntentId: ride.depositStripeIntentId,
        rideId: ride.id,
        userId: ride.guestId,
        amountCents: refundAmountCents,
        currency: ride.currency as SupportedCurrency,
        reason: params.reason,
      });
      stripeRefundId = refundRes.refundId;
    }

    const updatedRide = await this.prisma.ride.update({
      where: { id: params.rideId },
      data: {
        status: newStatus,
        cancelledAt: now,
        refundAmountCents,
        ...(stripeRefundId ? { paymentStatus: 'REFUNDED' } : {}),
        notes: params.reason
          ? `${ride.notes ?? ''}\nCancellation Reason: ${params.reason}`.trim()
          : ride.notes,
      },
    });

    // Notify in all active channels
    const channels = await this.prisma.chatChannel.findMany({
      where: { rideId: params.rideId },
    });

    for (const channel of channels) {
      await this.prisma.chatMessage.create({
        data: {
          channelId: channel.id,
          senderId: ride.guestId,
          senderRole: 'PLATFORM_ADMIN',
          messageText: `Booking cancelled. Refund amount: ${refundAmountCents > 0 ? (refundAmountCents / 100).toFixed(2) : '0.00'} ${ride.currency}.`,
        },
      });
    }

    if (this.notificationService) {
      const guest = await this.prisma.user
        .findUnique({
          where: { id: ride.guestId },
          select: { email: true, whatsappPhone: true },
        })
        .catch(() => null);
      if (guest) {
        const symbol = ride.currency === 'EUR' ? '€' : '$';
        await this.notificationService.notifyBookingCancelled({
          email: guest.email,
          whatsappPhone: guest.whatsappPhone,
          bookingRef: ride.bookingRef,
          refundFormatted: `${symbol}${(refundAmountCents / 100).toFixed(2)}`,
        });
      }
    }

    return {
      ride: updatedRide,
      refundAmountCents,
      refundPercent: depositCents > 0 ? (refundAmountCents / depositCents) * 100 : 0,
      stripeRefundId,
    };
  }

  /**
   * Settles the 70% remainder upon trip completion.
   */
  async settleRemainder(params: {
    rideId: string;
    paymentMethod: 'STRIPE_CARD' | 'CASH_DRIVER';
    remainderStripeIntentId?: string;
  }) {
    const ride = await this.prisma.ride.findUnique({
      where: { id: params.rideId },
      include: { driver: true, hotel: true },
    });

    if (!ride) throw new Error('Ride not found.');
    if (ride.remainderPaidAt) {
      throw new Error('Remainder for this booking has already been settled.');
    }

    const remainderCents =
      ride.remainderAmountCents ??
      (ride.agreedFareCents ? Math.round(ride.agreedFareCents * 0.7) : 0);

    if (params.paymentMethod === 'STRIPE_CARD') {
      if (!params.remainderStripeIntentId) {
        throw new Error('remainderStripeIntentId is required for STRIPE_CARD settlement.');
      }
      if (this.stripeService) {
        await this.stripeService.verifyPaymentIntentSucceeded(
          params.remainderStripeIntentId,
          remainderCents
        );
      }
    }

    const updatedRide = await this.prisma.ride.update({
      where: { id: params.rideId },
      data: {
        remainderAmountCents: remainderCents,
        remainderPaidAt: new Date(),
        remainderStripeIntentId: params.remainderStripeIntentId ?? null,
        paymentStatus:
          params.paymentMethod === 'STRIPE_CARD' ? 'CAPTURED' : 'SETTLED_CASH',
        status: 'COMPLETED',
        completedAt: ride.completedAt ?? new Date(),
        totalChargedCents: (ride.depositAmountCents ?? 0) + remainderCents,
      },
    });

    return updatedRide;
  }
}
