// ============================================================================
// Driver Real-Time Bidding & SOS Rescue Socket Client (React Native)
// ============================================================================

import { io, type Socket } from 'socket.io-client';

export type SupportedCurrency = 'USD' | 'EUR';

export interface MobileBidRequest {
  rideId: string;
  bookingRef: string;
  currency: SupportedCurrency;
  proposedFareCents: number;
  recommendedMinCents: number;
  recommendedMaxCents: number;
  pickupAddress: string;
  dropoffAddress: string;
  vehicleClass: string;
  requiresCheckpointPermit: boolean;
  expiresAt: string;
}

export function createMobileDriverSocket(
  apiBaseUrl: string,
  token: string,
  callbacks: {
    onNewRequest: (req: MobileBidRequest) => void;
    onBidAccepted: (payload: {
      rideId: string;
      bidId: string;
      agreedFareCents: number;
      currency: SupportedCurrency;
    }) => void;
    onSosAlert: (payload: {
      incidentId: string;
      bookingRef: string;
      lat: number;
      lng: number;
    }) => void;
  }
): {
  socket: Socket;
  submitBid: (input: {
    rideId: string;
    currency: SupportedCurrency;
    offerAmountCents: number;
    etaMinutes: number;
    driverNote?: string;
  }) => Promise<{ ok: boolean; error?: string; bidId?: string }>;
  disconnect: () => void;
} {
  const socket = io(apiBaseUrl, {
    auth: { token },
    transports: ['websocket'],
  });

  socket.on('bidding:new_request', callbacks.onNewRequest);
  socket.on('bid:accepted', callbacks.onBidAccepted);
  socket.on('sos:alert', callbacks.onSosAlert);

  return {
    socket,
    submitBid(input) {
      return new Promise((resolve) => {
        socket.emit(
          'bid:submit',
          input,
          (ack: { ok: boolean; error?: string; bidId?: string }) => {
            resolve(ack ?? { ok: false, error: 'Timeout waiting for server.' });
          }
        );
      });
    },
    disconnect() {
      socket.disconnect();
    },
  };
}
