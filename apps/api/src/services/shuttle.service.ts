// ============================================================================
// Mode C: Shared Resort Shuttle Service (Atomic Seat Inventory in USD / EUR)
// ============================================================================

import { PrismaClient } from '@prisma/client';
import {
  PaymentMethod,
  SupportedCurrency,
  applyBasisPoints,
  assertSupportedCurrency,
} from '../types/domain';

export interface ReserveShuttleInput {
  scheduleId: string;
  guestId: string;
  seatsBooked: number;
  currency: SupportedCurrency;
  paymentMethod: PaymentMethod;
  hotelId?: string;
}

export interface ShuttleReservationResult {
  bookingId: string;
  scheduleId: string;
  routeName: string;
  seatsBooked: number;
  currency: SupportedCurrency;
  totalCents: number;
  hotelCommissionCents: number;
  remainingSeats: number;
}

export class ShuttleService {
  private static readonly DEFAULT_HOTEL_COMMISSION_BPS = 1000; // 10.00%

  constructor(private readonly prisma: PrismaClient) {}

  async listUpcomingSchedules(params: {
    originCorridor?: string;
    destinationCorridor?: string;
    currency: SupportedCurrency;
  }) {
    assertSupportedCurrency(params.currency);

    const schedules = await this.prisma.shuttleSchedule.findMany({
      where: {
        isActive: true,
        availableSeats: { gt: 0 },
        departureAt: { gte: new Date() },
        ...(params.originCorridor
          ? { originCorridor: params.originCorridor as never }
          : {}),
        ...(params.destinationCorridor
          ? { destinationCorridor: params.destinationCorridor as never }
          : {}),
      },
      include: {
        originHotel: { select: { id: true, name: true, corridor: true } },
        vehicle: {
          select: {
            make: true,
            model: true,
            vehicleClass: true,
            hasDivingRack: true,
          },
        },
      },
      orderBy: { departureAt: 'asc' },
      take: 30,
    });

    return schedules.map((s) => ({
      id: s.id,
      routeName: s.routeName,
      originCorridor: s.originCorridor,
      destinationCorridor: s.destinationCorridor,
      originHotel: s.originHotel,
      vehicle: s.vehicle,
      departureAt: s.departureAt.toISOString(),
      totalSeats: s.totalSeats,
      availableSeats: s.availableSeats,
      currency: params.currency,
      seatPriceCents:
        params.currency === 'EUR' ? s.seatPriceEurCents : s.seatPriceUsdCents,
    }));
  }

  /**
   * Atomically decrements availableSeats inside a single SQL conditional update
   * so concurrent resort guests can never overbook a shuttle van.
   */
  async reserveSeats(input: ReserveShuttleInput): Promise<ShuttleReservationResult> {
    assertSupportedCurrency(input.currency);

    if (!Number.isInteger(input.seatsBooked) || input.seatsBooked < 1 || input.seatsBooked > 8) {
      throw new Error('Seats booked must be an integer between 1 and 8.');
    }

    return this.prisma.$transaction(async (tx) => {
      const schedule = await tx.shuttleSchedule.findUnique({
        where: { id: input.scheduleId },
        include: {
          originHotel: { select: { commissionRateBps: true } },
        },
      });

      if (!schedule || !schedule.isActive) {
        throw new Error('Shuttle schedule is not available.');
      }
      if (schedule.departureAt.getTime() < Date.now()) {
        throw new Error('This shuttle departure has already left.');
      }

      // Atomic seat guard
      const updated = await tx.shuttleSchedule.updateMany({
        where: {
          id: input.scheduleId,
          isActive: true,
          availableSeats: { gte: input.seatsBooked },
        },
        data: {
          availableSeats: { decrement: input.seatsBooked },
        },
      });

      if (updated.count !== 1) {
        throw new Error('Insufficient remaining seats on this shuttle departure.');
      }

      const unitPriceCents =
        input.currency === 'EUR'
          ? schedule.seatPriceEurCents
          : schedule.seatPriceUsdCents;
      const totalCents = unitPriceCents * input.seatsBooked;

      const commissionBps = input.hotelId
        ? schedule.originHotel?.commissionRateBps ?? ShuttleService.DEFAULT_HOTEL_COMMISSION_BPS
        : 0;
      const hotelCommissionCents = applyBasisPoints(totalCents, commissionBps);

      const booking = await tx.shuttleBooking.create({
        data: {
          scheduleId: schedule.id,
          guestId: input.guestId,
          seatsBooked: input.seatsBooked,
          currency: input.currency,
          totalCents,
          paymentMethod: input.paymentMethod,
          paymentStatus:
            input.paymentMethod === 'HOTEL_ROOM_FOLIO'
              ? 'POSTED_TO_FOLIO'
              : input.paymentMethod === 'CASH_DRIVER'
              ? 'UNPAID'
              : 'AUTHORIZED',
        },
      });

      const refreshed = await tx.shuttleSchedule.findUniqueOrThrow({
        where: { id: schedule.id },
        select: { availableSeats: true },
      });

      return {
        bookingId: booking.id,
        scheduleId: schedule.id,
        routeName: schedule.routeName,
        seatsBooked: input.seatsBooked,
        currency: input.currency,
        totalCents,
        hotelCommissionCents,
        remainingSeats: refreshed.availableSeats,
      };
    });
  }
}
