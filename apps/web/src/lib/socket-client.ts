// ============================================================================
// Socket.io Real-Time Client for Live Bidding, Tracking & Translated Chat
// ============================================================================

import { io, type Socket } from 'socket.io-client';
import type {
  LiveBidCardData,
  SpokenLanguage,
  SupportedCurrency,
} from '../types/booking';

const SOCKET_URL =
  process.env.NEXT_PUBLIC_API_URL?.trim() ||
  (typeof window !== 'undefined' && window.location.hostname === 'localhost'
    ? 'http://localhost:4000'
    : '');

export interface RideSocketCallbacks {
  onBidReceived?: (bid: LiveBidCardData) => void;
  onRideLocked?: (payload: {
    rideId: string;
    acceptedBidId: string;
    driverId: string;
    vehicleId: string;
    agreedFareCents: number;
    currency: SupportedCurrency;
  }) => void;
  onFlightAdjusted?: (payload: {
    rideId: string;
    flightNumber: string;
    delayMinutes: number;
    newPickupAt: string;
  }) => void;
  onChatMessage?: (payload: {
    id: string;
    senderRole: string;
    translatedText: string;
    sentAt: string;
  }) => void;
  onDriverLocation?: (payload: {
    rideId: string;
    driverId: string;
    lat: number;
    lng: number;
    speedKmh: number | null;
    headingDeg: number | null;
    recordedAtIso: string;
  }) => void;
}

export function connectRideSocket(
  token: string,
  rideId: string,
  callbacks: RideSocketCallbacks
): {
  socket: Socket;
  acceptBid: (
    bidId: string
  ) => Promise<{ ok: boolean; error?: string; data?: unknown }>;
  sendChatPhrase: (payload: {
    senderRole: 'GUEST' | 'DRIVER' | 'CONCIERGE';
    sourceLanguage: SpokenLanguage;
    targetLanguage: SpokenLanguage;
    textOrPhraseKey: string;
  }) => void;
  disconnect: () => void;
} {
  const socket = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });

  socket.on('connect', () => {
    socket.emit('ride:join', { rideId });
  });

  if (callbacks.onBidReceived) {
    socket.on('bid:received', callbacks.onBidReceived);
  }
  if (callbacks.onRideLocked) {
    socket.on('ride:locked', callbacks.onRideLocked);
  }
  if (callbacks.onFlightAdjusted) {
    socket.on('flight:pickup_adjusted', callbacks.onFlightAdjusted);
  }
  if (callbacks.onChatMessage) {
    socket.on('ride:chat_message', callbacks.onChatMessage);
  }
  if (callbacks.onDriverLocation) {
    socket.on('driver:location_updated', callbacks.onDriverLocation);
  }

  return {
    socket,
    acceptBid(bidId: string) {
      return new Promise((resolve) => {
        socket.emit(
          'bid:accept',
          { rideId, bidId },
          (ack: { ok: boolean; error?: string; data?: unknown }) => {
            resolve(ack ?? { ok: false, error: 'No response from server' });
          }
        );
      });
    },
    sendChatPhrase(payload) {
      socket.emit('ride:chat', {
        id: `msg_${Date.now()}`,
        rideId,
        ...payload,
      });
    },
    disconnect() {
      socket.disconnect();
    },
  };
}

export interface IncomingDriverBidRequest {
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

export function connectDriverSocket(
  token: string,
  callbacks: {
    onNewRequest?: (request: IncomingDriverBidRequest) => void;
    onBidAccepted?: (payload: {
      rideId: string;
      bidId: string;
      agreedFareCents: number;
      currency: SupportedCurrency;
    }) => void;
    onSosAlert?: (payload: {
      incidentId: string;
      rideId: string;
      bookingRef: string;
      lat: number;
      lng: number;
    }) => void;
  }
): {
  socket: Socket;
  submitBid: (payload: {
    rideId: string;
    currency: SupportedCurrency;
    offerAmountCents: number;
    etaMinutes: number;
    driverNote?: string;
  }) => Promise<{ ok: boolean; error?: string; bidId?: string }>;
  sendChatPhrase: (payload: {
    rideId: string;
    sourceLanguage: SpokenLanguage;
    targetLanguage: SpokenLanguage;
    textOrPhraseKey: string;
  }) => void;
  disconnect: () => void;
} {
  const socket = io(SOCKET_URL, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });

  if (callbacks.onNewRequest) {
    socket.on('bidding:new_request', callbacks.onNewRequest);
  }
  if (callbacks.onBidAccepted) {
    socket.on('bid:accepted', callbacks.onBidAccepted);
  }
  if (callbacks.onSosAlert) {
    socket.on('sos:alert', callbacks.onSosAlert);
  }

  return {
    socket,
    submitBid(payload) {
      return new Promise((resolve) => {
        socket.emit(
          'bid:submit',
          payload,
          (ack: { ok: boolean; error?: string; bidId?: string }) => {
            resolve(ack ?? { ok: false, error: 'No response from server' });
          }
        );
      });
    },
    sendChatPhrase(payload) {
      socket.emit('ride:chat', {
        id: `msg_${Date.now()}`,
        senderRole: 'DRIVER',
        ...payload,
      });
    },
    disconnect() {
      socket.disconnect();
    },
  };
}
