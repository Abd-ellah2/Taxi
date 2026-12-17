// ============================================================================
// Socket.io Real-Time Bidding, Live Tracking & Auto-Translation Chat Gateway
// ============================================================================

import type { Server, Socket } from 'socket.io';
import {
  BiddingConflictError,
  BiddingEngineService,
  BidValidationError,
} from '../services/bidding.service';
import type { BidSubmissionInput } from '../types/domain';

export interface AuthenticatedSocketData {
  userId: string;
  role:
    | 'GUEST'
    | 'DRIVER'
    | 'HOTEL_CONCIERGE'
    | 'HOTEL_FINANCE'
    | 'PLATFORM_ADMIN'
    | 'DISPATCHER';
  driverId?: string;
  hotelId?: string;
}

export class BiddingRealtimeGateway {
  constructor(
    private readonly io: Server,
    private readonly biddingEngine: BiddingEngineService,
    private readonly authorizeRideAccess?: (
      rideId: string,
      auth: AuthenticatedSocketData
    ) => Promise<boolean>
  ) {}

  registerHandlers(): void {
    this.io.on('connection', (socket: Socket) => {
      const auth = socket.data as AuthenticatedSocketData;

      if (auth.role === 'DRIVER' && auth.driverId) {
        socket.join(`driver:${auth.driverId}`);
      }
      if (auth.role === 'HOTEL_CONCIERGE' && auth.hotelId) {
        socket.join(`hotel:${auth.hotelId}`);
      }
      if (auth.role === 'PLATFORM_ADMIN' || auth.role === 'DISPATCHER') {
        socket.join('dispatch:global');
      }

      // Guest or Concierge joins ride bidding room (authorized)
      socket.on('ride:join', async (payload: { rideId: string }) => {
        if (!payload?.rideId) return;
        if (this.authorizeRideAccess) {
          const allowed = await this.authorizeRideAccess(payload.rideId, auth);
          if (!allowed) {
            socket.emit('ride:error', {
              rideId: payload.rideId,
              error: 'Forbidden: Not authorized for this ride.',
            });
            return;
          }
        }
        await socket.join(`ride:${payload.rideId}`);
        socket.emit('ride:joined', { rideId: payload.rideId });
      });

      // Driver submits a counter-offer inside a live bidding room
      socket.on(
        'bid:submit',
        async (
          payload: Omit<BidSubmissionInput, 'driverId'>,
          ack?: (res: { ok: boolean; error?: string; bidId?: string }) => void
        ) => {
          try {
            if (auth.role !== 'DRIVER' || !auth.driverId) {
              ack?.({ ok: false, error: 'Unauthorized: Driver identity required.' });
              return;
            }

            const liveBid = await this.biddingEngine.submitBid({
              ...payload,
              driverId: auth.driverId,
            });

            // Broadcast new bid card to guest & hotel concierge monitoring ride
            this.io.to(`ride:${payload.rideId}`).emit('bid:received', liveBid);
            ack?.({ ok: true, bidId: liveBid.bidId });
          } catch (err) {
            const message =
              err instanceof BidValidationError
                ? err.message
                : 'Failed to submit bid.';
            ack?.({ ok: false, error: message });
          }
        }
      );

      // Guest or Concierge accepts a winning bid atomically
      socket.on(
        'bid:accept',
        async (
          payload: { rideId: string; bidId: string },
          ack?: (res: { ok: boolean; error?: string; data?: unknown }) => void
        ) => {
          try {
            if (
              !['GUEST', 'HOTEL_CONCIERGE', 'PLATFORM_ADMIN', 'DISPATCHER'].includes(
                auth.role
              )
            ) {
              ack?.({ ok: false, error: 'Forbidden: Role cannot accept bids.' });
              return;
            }

            if (this.authorizeRideAccess) {
              const allowed = await this.authorizeRideAccess(payload.rideId, auth);
              if (!allowed) {
                ack?.({ ok: false, error: 'Forbidden: Not authorized for this ride.' });
                return;
              }
            }

            const result = await this.biddingEngine.acceptBidAtomically(
              payload.rideId,
              payload.bidId,
              auth.userId
            );

            // Lock room UI for guest & concierge
            this.io.to(`ride:${payload.rideId}`).emit('ride:locked', {
              rideId: result.rideId,
              acceptedBidId: result.acceptedBidId,
              driverId: result.driverId,
              vehicleId: result.vehicleId,
              agreedFareCents: result.agreedFareCents,
              currency: result.currency,
            });

            // Notify winning driver directly
            this.io.to(`driver:${result.driverId}`).emit('bid:accepted', {
              rideId: result.rideId,
              bidId: result.acceptedBidId,
              agreedFareCents: result.agreedFareCents,
              currency: result.currency,
            });

            ack?.({ ok: true, data: result });
          } catch (err) {
            const message =
              err instanceof BiddingConflictError || err instanceof BidValidationError
                ? err.message
                : 'Unable to accept offer.';
            ack?.({ ok: false, error: message });
          }
        }
      );
    });
  }

  /**
   * Fans out a newly created Mode B bidding ride to nearby Redis-indexed drivers.
   */
  dispatchNewBiddingRequest(
    nearbyDriverIds: string[],
    summary: {
      rideId: string;
      bookingRef: string;
      currency: 'USD' | 'EUR';
      proposedFareCents: number;
      recommendedMinCents: number;
      recommendedMaxCents: number;
      pickupAddress: string;
      dropoffAddress: string;
      vehicleClass: string;
      requiresCheckpointPermit: boolean;
      expiresAt: string;
    }
  ): void {
    for (const driverId of nearbyDriverIds) {
      this.io.to(`driver:${driverId}`).emit('bidding:new_request', summary);
    }
  }
}
