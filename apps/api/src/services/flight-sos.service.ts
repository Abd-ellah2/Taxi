// ============================================================================
// Flight Delay Auto-Adjustment & SOS Rescue Dispatch Service
// ============================================================================

import { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import type { Server } from 'socket.io';
import type { Coordinates } from '../types/domain';

export interface FlightStatusUpdatePayload {
  flightNumber: string;
  iataArrivalAirport: 'HRG' | 'RMF' | 'LXR' | 'ASW';
  scheduledArrivalIso: string;
  estimatedArrivalIso: string;
  delayMinutes: number;
}

export interface SosTriggerInput {
  rideId: string;
  triggeredByUserId: string;
  driverId?: string;
  location: Coordinates;
}

export interface SosDispatchResponse {
  incidentId: string;
  rideId: string;
  hotelSecurityHotline: string | null;
  nearbyStandbyDriverIds: string[];
  triggeredAt: string;
}

export class FlightAndSosService {
  private static readonly BAGGAGE_BUFFER_MIN = 25;
  private static readonly DRIVER_GEO_KEY = 'drivers:geo:online';

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis,
    private readonly io?: Server
  ) {}

  /**
   * Processes upstream aviation feed updates (FlightAware / AviationStack) for
   * HRG, RMF, LXR, ASW arrivals and auto-shifts driver pickup windows.
   */
  async handleFlightUpdate(payload: FlightStatusUpdatePayload): Promise<{
    adjustedRideIds: string[];
  }> {
    const normalizedFlight = payload.flightNumber.replace(/\s+/g, '').toUpperCase();
    const estimatedArrival = new Date(payload.estimatedArrivalIso);
    const adjustedPickup = new Date(
      estimatedArrival.getTime() + FlightAndSosService.BAGGAGE_BUFFER_MIN * 60_000
    );

    const activeAirportRides = await this.prisma.ride.findMany({
      where: {
        flightNumber: {
          equals: normalizedFlight,
          mode: 'insensitive',
        },
        status: {
          in: ['QUOTED', 'BIDDING_OPEN', 'DRIVER_ASSIGNED', 'DRIVER_EN_ROUTE'],
        },
      },
      select: {
        id: true,
        bookingRef: true,
        driverId: true,
        hotelId: true,
      },
    });

    const adjustedRideIds: string[] = [];

    for (const ride of activeAirportRides) {
      await this.prisma.ride.update({
        where: { id: ride.id },
        data: {
          flightAdjustedArrival: estimatedArrival,
          scheduledPickupAt: adjustedPickup,
        },
      });

      adjustedRideIds.push(ride.id);

      const alert = {
        rideId: ride.id,
        bookingRef: ride.bookingRef,
        flightNumber: normalizedFlight,
        delayMinutes: payload.delayMinutes,
        newPickupAt: adjustedPickup.toISOString(),
      };

      this.io?.to(`ride:${ride.id}`).emit('flight:pickup_adjusted', alert);
      if (ride.driverId) {
        this.io?.to(`driver:${ride.driverId}`).emit('flight:pickup_adjusted', alert);
      }
      if (ride.hotelId) {
        this.io?.to(`hotel:${ride.hotelId}`).emit('flight:pickup_adjusted', alert);
      }
    }

    return { adjustedRideIds };
  }

  /**
   * Triggers emergency SOS rescue dispatch:
   *  1. Stores PostGIS SOS incident & locks ride in SOS_ACTIVE state.
   *  2. Locates nearby standby drivers within 30 km via Redis GEOSEARCH.
   *  3. Alerts Hotel Security Hotline, Platform Dispatch, and standby rescue drivers.
   */
  async triggerSos(input: SosTriggerInput): Promise<SosDispatchResponse> {
    const ride = await this.prisma.ride.findUnique({
      where: { id: input.rideId },
      include: {
        hotel: { select: { id: true, name: true, securityHotline: true } },
      },
    });

    if (!ride) {
      throw new Error('Ride not found for SOS alert.');
    }

    const nearbyDriverIds = (await this.redis.geosearch(
      FlightAndSosService.DRIVER_GEO_KEY,
      'FROMLONLAT',
      input.location.lng,
      input.location.lat,
      'BYRADIUS',
      30,
      'km',
      'ASC',
      'COUNT',
      10
    )) as string[];

    const standbyDrivers = nearbyDriverIds.filter((id) => id !== input.driverId);

    const incidentRows = await this.prisma.$queryRaw<
      Array<{ id: string; triggered_at: Date }>
    >`
      INSERT INTO sos_incidents (
        id,
        ride_id,
        driver_id,
        triggered_by_user_id,
        location,
        status,
        notified_hotel_staff,
        notified_dispatch,
        nearby_rescue_drivers,
        triggered_at
      ) VALUES (
        gen_random_uuid(),
        ${input.rideId}::uuid,
        ${input.driverId ?? ride.driverId ?? null}::uuid,
        ${input.triggeredByUserId}::uuid,
        ST_SetSRID(ST_MakePoint(${input.location.lng}, ${input.location.lat}), 4326),
        'TRIGGERED',
        ${Boolean(ride.hotel?.securityHotline)},
        true,
        ${standbyDrivers.length},
        NOW()
      )
      RETURNING id::text, triggered_at;
    `;

    await this.prisma.ride.update({
      where: { id: ride.id },
      data: { status: 'SOS_ACTIVE' },
    });

    const incident = incidentRows[0];
    const alertPayload = {
      incidentId: incident.id,
      rideId: ride.id,
      bookingRef: ride.bookingRef,
      hotelName: ride.hotel?.name ?? null,
      location: input.location,
      triggeredAt: incident.triggered_at.toISOString(),
    };

    // Broadcast to platform dispatchers, hotel security dashboard, and standby rescue drivers
    this.io?.to('dispatch:global').emit('sos:alert', alertPayload);
    if (ride.hotelId) {
      this.io?.to(`hotel:${ride.hotelId}`).emit('sos:alert', alertPayload);
    }
    for (const rescueDriverId of standbyDrivers) {
      this.io?.to(`driver:${rescueDriverId}`).emit('sos:rescue_request', alertPayload);
    }

    return {
      incidentId: incident.id,
      rideId: ride.id,
      hotelSecurityHotline: ride.hotel?.securityHotline ?? null,
      nearbyStandbyDriverIds: standbyDrivers,
      triggeredAt: incident.triggered_at.toISOString(),
    };
  }
}
