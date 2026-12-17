// ============================================================================
// Typed REST API Client for Red Sea & Upper Egypt Mobility Platform
// ============================================================================

import type {
  AdminOverviewStats,
  AdvanceBookingQuote,
  BookingMode,
  BookingRecord,
  ChatChannel,
  ChatMessage,
  GeoCoords,
  PaymentMethod,
  SupportedCurrency,
  VehicleClass,
} from '../types/booking';

import {
  type AuthUserSession,
  getStoredAuthToken,
} from './auth-storage';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';

export interface QrSessionResponse {
  accessToken: string;
  userId: string;
  hotel: {
    id: string;
    name: string;
    corridor: string;
    billingCurrency: SupportedCurrency;
    allowRoomFolioCharge: boolean;
  };
  roomNumber: string;
  currency: SupportedCurrency;
}

export interface QuoteApiResponse {
  currency: SupportedCurrency;
  mode: string;
  pricingSource: string;
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  baseFareCents: number;
  addonsTotalCents: number;
  totalEstimatedCents: number;
  recommendedMinCents: number | null;
  recommendedMaxCents: number | null;
  requiresCheckpointPermit: boolean;
}

export interface CreateRideResponse {
  rideId: string;
  bookingRef: string;
  status: 'QUOTED' | 'BIDDING_OPEN';
  quote: QuoteApiResponse;
  biddingExpiresAt: string | null;
}

export interface ShuttleScheduleApiItem {
  id: string;
  routeName: string;
  originCorridor: string;
  destinationCorridor: string;
  departureAt: string;
  totalSeats: number;
  availableSeats: number;
  currency: SupportedCurrency;
  seatPriceCents: number;
  vehicle: {
    make: string;
    model: string;
    vehicleClass: VehicleClass;
    hasDivingRack: boolean;
  };
}

export interface GateMonitorRideApiItem {
  id: string;
  bookingRef: string;
  roomNumber: string | null;
  status: string;
  currency: SupportedCurrency;
  dropoffAddress: string;
  flightNumber: string | null;
  flightDelayMinutes: number | null;
  agreedFareCents: number | null;
  baseFareCents: number;
  paymentMethod: PaymentMethod;
  guest?: { fullName: string } | null;
  driver?: {
    id: string;
    ratingAvg: number;
    spokenLanguages: string[];
    user?: { fullName: string } | null;
  } | null;
  vehicle?: {
    make: string;
    model: string;
    plateNumber: string;
    color: string | null;
  } | null;
}

let storedToken: string | null = null;

async function requestJson<T>(
  path: string,
  options: RequestInit & { token?: string; timeoutMs?: number } = {}
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 4500
  );

  try {
    const effectiveToken =
      options.token ?? storedToken ?? getStoredAuthToken();

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}),
    };

    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: { ...headers, ...(options.headers as Record<string, string>) },
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        (data as { error?: string }).error ?? `API error ${res.status}`
      );
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export const apiClient = {
  baseUrl: API_BASE,

  setToken(token: string | null) {
    storedToken = token;
  },

  getToken(): string | null {
    if (storedToken) return storedToken;
    return getStoredAuthToken();
  },

  checkHealth() {
    return requestJson<{ status: string; currencies: string[] }>('/health', {
      timeoutMs: 1800,
    });
  },

  resolveHotelQr(qrToken: string) {
    return requestJson<{
      hotelId: string;
      hotelName: string;
      corridor: string;
      billingCurrency: SupportedCurrency;
      allowRoomFolioCharge: boolean;
      pickupCoords: GeoCoords;
    }>(`/v1/hotels/resolve/${encodeURIComponent(qrToken)}`, {
      timeoutMs: 2500,
    });
  },

  createQrSession(payload: {
    hotelToken: string;
    roomNumber: string;
    preferredCurrency?: SupportedCurrency;
    guestName?: string;
  }) {
    return requestJson<QrSessionResponse>('/v1/auth/qr-session', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  requestOtp(payload: { channel: 'EMAIL' | 'WHATSAPP'; destination: string }) {
    return requestJson<{ expiresInSec: number; devPreviewCode?: string }>(
      '/v1/auth/otp/request',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  verifyOtp(payload: {
    channel: 'EMAIL' | 'WHATSAPP';
    destination: string;
    code: string;
  }) {
    return requestJson<{
      accessToken: string;
      userId: string;
      user?: AuthUserSession;
    }>('/v1/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getMe(token?: string) {
    return requestJson<{ user: AuthUserSession }>('/v1/auth/me', {
      token,
    });
  },

  getFxRate(from: SupportedCurrency, to: SupportedCurrency) {
    return requestJson<{
      from: SupportedCurrency;
      to: SupportedCurrency;
      effectiveRate: number;
      midMarketRate: number;
      spreadBufferBps: number;
    }>(`/v1/fx/${from}/${to}`, { timeoutMs: 2500 });
  },

  getQuote(payload: {
    currency: SupportedCurrency;
    mode: BookingMode;
    vehicleClass: VehicleClass;
    pickup: GeoCoords;
    dropoff: GeoCoords;
    addons?: Array<{ code: string; quantity: number }>;
    charterHours?: 8 | 12;
    flightNumber?: string;
    hotelId?: string;
  }) {
    return requestJson<QuoteApiResponse>('/v1/quotes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createRide(
    token: string,
    payload: {
      currency: SupportedCurrency;
      mode: BookingMode;
      vehicleClass: VehicleClass;
      pickupAddress: string;
      pickup: GeoCoords;
      dropoffAddress: string;
      dropoff: GeoCoords;
      paymentMethod: PaymentMethod;
      proposedFareCents?: number;
      charterHours?: 8 | 12;
      flightNumber?: string;
      addons?: Array<{ code: string; quantity: number }>;
    }
  ) {
    return requestJson<CreateRideResponse>('/v1/rides', {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  getRide(token: string, rideId: string) {
    return requestJson<Record<string, unknown>>(`/v1/rides/${rideId}`, {
      token,
    });
  },

  getRideLocation(rideId: string, token: string) {
    return requestJson<{
      pickupCoords: GeoCoords;
      dropoffCoords: GeoCoords;
      driverLocation: { lat: number; lng: number; updatedAt: string | null } | null;
    }>(`/v1/rides/${rideId}/location`, { token });
  },

  getRidePermitManifest(rideId: string, token: string) {
    return requestJson<{
      bookingRef: string;
      pickupAddress: string;
      dropoffAddress: string;
      scheduledPickupAt: string | null;
      driverName: string | null;
      tourismLicenseNumber: string | null;
      vehiclePlate: string | null;
      permits: Array<{
        id: string;
        highwayCorridor: string;
        passengerFullName: string;
        nationality: string;
        passportHashPrefix: string;
        status: string;
        purgeScheduledAt: string;
      }>;
    }>(`/v1/rides/${rideId}/permits/manifest`, { token });
  },

  createPaymentIntent(token: string, rideId: string) {
    return requestJson<{
      paymentIntentId: string;
      clientSecret: string | null;
      amountCents: number;
      currency: SupportedCurrency;
    }>(`/v1/rides/${rideId}/payment-intent`, {
      method: 'POST',
      token,
    });
  },

  completeRide(token: string, rideId: string) {
    return requestJson<Record<string, unknown>>(
      `/v1/rides/${rideId}/complete`,
      {
        method: 'POST',
        token,
      }
    );
  },

  uploadCheckpointPermit(
    token: string,
    rideId: string,
    payload: {
      highwayCorridor: string;
      passengerFullName: string;
      nationality: string;
      passportNumber: string;
      imageBase64: string;
    }
  ) {
    return requestJson<{ permitId: string }>(`/v1/rides/${rideId}/permits`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  triggerSos(token: string, rideId: string, location: GeoCoords) {
    return requestJson<{
      incidentId: string;
      hotelSecurityHotline: string | null;
      nearbyStandbyDriverIds: string[];
    }>(`/v1/rides/${rideId}/sos`, {
      method: 'POST',
      token,
      body: JSON.stringify({ location }),
    });
  },

  conciergeDispatch(
    token: string,
    payload: {
      hotelId: string;
      roomNumber: string;
      guestName: string;
      guestEmailOrWhatsApp?: string;
      currency: SupportedCurrency;
      mode: BookingMode;
      vehicleClass: VehicleClass;
      dropoffAddress: string;
      dropoffCoords: GeoCoords;
      paymentMethod: PaymentMethod;
      flightNumber?: string;
      charterHours?: 8 | 12;
      addonCodes?: string[];
    }
  ) {
    return requestJson<CreateRideResponse>('/v1/concierge/dispatch', {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  getGateMonitor(token: string, hotelId: string) {
    return requestJson<{ rides: GateMonitorRideApiItem[] }>(
      `/v1/concierge/hotels/${hotelId}/gate-monitor`,
      { token }
    );
  },

  listHotelInvoices(token: string, hotelId: string) {
    return requestJson<{
      invoices: Array<{
        id: string;
        invoiceNumber: string;
        billingPeriodStart: string;
        billingPeriodEnd: string;
        currency: SupportedCurrency;
        grossRoomFolioCents: number;
        hotelCommissionCents: number;
        netPayableByHotelCents: number;
        status: string;
      }>;
    }>(`/v1/concierge/hotels/${hotelId}/invoices`, { token });
  },

  generateMonthlyInvoice(
    token: string,
    hotelId: string,
    year: number,
    monthZeroIndexed: number
  ) {
    return requestJson<{
      id: string;
      invoiceNumber: string;
      currency: SupportedCurrency;
      grossRoomFolioCents: number;
      hotelCommissionCents: number;
      netPayableByHotelCents: number;
      status: string;
    }>(`/v1/concierge/hotels/${hotelId}/invoices`, {
      method: 'POST',
      token,
      body: JSON.stringify({ year, monthZeroIndexed }),
    });
  },

  listShuttles(currency: SupportedCurrency) {
    return requestJson<{
      schedules: ShuttleScheduleApiItem[];
    }>(`/v1/shuttles?currency=${currency}`, { timeoutMs: 2500 });
  },

  reserveShuttle(
    token: string,
    payload: {
      scheduleId: string;
      seatsBooked: number;
      currency: SupportedCurrency;
      paymentMethod: PaymentMethod;
      hotelId?: string;
    }
  ) {
    return requestJson<{
      bookingId: string;
      scheduleId: string;
      routeName: string;
      seatsBooked: number;
      currency: SupportedCurrency;
      totalCents: number;
      hotelCommissionCents: number;
      remainingSeats: number;
    }>('/v1/shuttles/reserve', {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  syncDriverTelemetry(
    token: string,
    driverId: string,
    events: Array<{
      clientEventId: string;
      rideId?: string;
      seqNumber: number;
      eventType: 'GPS_BREADCRUMB' | 'STATUS_TRANSITION' | 'WAITING_TICK';
      lat: number;
      lng: number;
      offlineQueued: boolean;
      recordedAtIso: string;
      payload?: {
        newStatus?: 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED';
        waitingSecondsDelta?: number;
      };
    }>
  ) {
    return requestJson<{
      acceptedIds: string[];
      skippedDuplicateIds: string[];
    }>(`/v1/driver/${driverId}/telemetry/sync`, {
      method: 'POST',
      token,
      body: JSON.stringify({ events }),
    });
  },

  // --------------------------------------------------------------------------
  // Standalone Advance Bookings & 30% Deposit
  // --------------------------------------------------------------------------
  getAdvanceQuote(payload: {
    currency: SupportedCurrency;
    vehicleClass: VehicleClass;
    pickup: GeoCoords;
    dropoff: GeoCoords;
    scheduledPickupAt: string;
    addons?: Array<{ code: string; quantity: number }>;
    hotelId?: string;
  }) {
    return requestJson<AdvanceBookingQuote>('/v1/bookings/quote', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createAdvanceBooking(
    payload: {
      currency: SupportedCurrency;
      vehicleClass: VehicleClass;
      pickupAddress: string;
      pickup: GeoCoords;
      dropoffAddress: string;
      dropoff: GeoCoords;
      scheduledPickupAt: string;
      guestName?: string;
      guestEmail?: string;
      guestPhone?: string;
      flightNumber?: string;
      meetAndGreetSign?: string;
      passengerCount?: number;
      luggageCount?: number;
      guestNotes?: string;
      addons?: Array<{ code: string; quantity: number }>;
      hotelId?: string;
      roomNumber?: string;
    },
    token?: string
  ) {
    return requestJson<{
      rideId: string;
      bookingRef: string;
      status: string;
      quote: AdvanceBookingQuote;
      platformChannelId: string;
      accessToken?: string;
    }>('/v1/bookings', {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  createDepositIntent(rideId: string, token: string) {
    return requestJson<{
      paymentIntentId: string;
      clientSecret: string | null;
      currency: SupportedCurrency;
      amountCents: number;
      depositAmountCents: number;
    }>(`/v1/bookings/${rideId}/deposit/intent`, {
      method: 'POST',
      token,
    });
  },

  confirmDeposit(
    rideId: string,
    token: string,
    payload: { stripePaymentIntentId: string; amountCents: number }
  ) {
    return requestJson<any>(`/v1/bookings/${rideId}/deposit/confirm`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  createRemainderIntent(rideId: string, token: string) {
    return requestJson<{
      paymentIntentId: string;
      clientSecret: string | null;
      currency: SupportedCurrency;
      amountCents: number;
      remainderAmountCents: number;
    }>(`/v1/bookings/${rideId}/remainder/intent`, {
      method: 'POST',
      token,
    });
  },

  settleRemainder(
    rideId: string,
    token: string,
    payload: {
      paymentMethod: 'STRIPE_CARD' | 'CASH_DRIVER';
      remainderStripeIntentId?: string;
    }
  ) {
    return requestJson<any>(`/v1/bookings/${rideId}/remainder/settle`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  cancelBooking(rideId: string, token: string, reason?: string) {
    return requestJson<{
      ride: any;
      refundAmountCents: number;
      refundPercent: number;
    }>(`/v1/bookings/${rideId}/cancel`, {
      method: 'POST',
      token,
      body: JSON.stringify({ reason }),
    });
  },

  getMyBookings(token: string) {
    return requestJson<{ bookings: BookingRecord[] }>('/v1/bookings/my', {
      token,
    });
  },

  // --------------------------------------------------------------------------
  // Monitored 3-Way Chat System
  // --------------------------------------------------------------------------
  getRideChannels(rideId: string, token: string) {
    return requestJson<{ channels: ChatChannel[] }>(
      `/v1/rides/${rideId}/channels`,
      { token }
    );
  },

  getChannelMessages(channelId: string, token: string, limit = 50) {
    return requestJson<{ messages: ChatMessage[] }>(
      `/v1/chat/channels/${channelId}/messages?limit=${limit}`,
      { token }
    );
  },

  sendChatMessage(
    channelId: string,
    token: string,
    payload: {
      messageText: string;
      attachmentUrl?: string;
      targetLanguage?: string;
    }
  ) {
    return requestJson<ChatMessage>(
      `/v1/chat/channels/${channelId}/messages`,
      {
        method: 'POST',
        token,
        body: JSON.stringify(payload),
      }
    );
  },

  markChannelRead(channelId: string, token: string) {
    return requestJson<{ ok: boolean }>(`/v1/chat/channels/${channelId}/read`, {
      method: 'POST',
      token,
    });
  },

  // --------------------------------------------------------------------------
  // Admin Operations & Monitored Chat Room (/v1/admin/*)
  // --------------------------------------------------------------------------
  getAdminOverview(token: string) {
    return requestJson<AdminOverviewStats>('/v1/admin/overview', { token });
  },

  getAdminBookings(token: string, status?: string) {
    const query = status ? `?status=${status}` : '';
    return requestJson<{ total: number; bookings: any[] }>(
      `/v1/admin/bookings${query}`,
      { token }
    );
  },

  assignDriverToBooking(
    rideId: string,
    token: string,
    payload: { driverId: string; vehicleId?: string }
  ) {
    return requestJson<any>(`/v1/admin/bookings/${rideId}/assign`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  getAdminChats(token: string) {
    return requestJson<{ total: number; channels: ChatChannel[] }>(
      '/v1/admin/chats',
      { token }
    );
  },

  getAdminFlaggedMessages(token: string) {
    return requestJson<{ flagged: any[] }>('/v1/admin/chats/flagged', {
      token,
    });
  },

  dismissMessageFlag(messageId: string, token: string) {
    return requestJson<any>(`/v1/admin/chats/messages/${messageId}/dismiss`, {
      method: 'POST',
      token,
    });
  },

  sendAdminChatMessage(
    channelId: string,
    token: string,
    payload: {
      messageText: string;
      attachmentUrl?: string;
      targetLanguage?: string;
    }
  ) {
    return requestJson<ChatMessage>(`/v1/admin/chats/${channelId}/send`, {
      method: 'POST',
      token,
      body: JSON.stringify(payload),
    });
  },

  getAdminDrivers(token: string) {
    return requestJson<{ drivers: any[] }>('/v1/admin/drivers', { token });
  },

  verifyAdminDriver(driverId: string, token: string, status: string) {
    return requestJson<any>(`/v1/admin/drivers/${driverId}/verify`, {
      method: 'POST',
      token,
      body: JSON.stringify({ status }),
    });
  },

  getAdminSosIncidents(token: string) {
    return requestJson<{
      incidents: Array<{
        id: string;
        ride_id: string;
        booking_ref: string;
        status: string;
        hotel_name: string | null;
        security_hotline: string | null;
        lat: number;
        lng: number;
        nearby_rescue_drivers: number;
        resolution_notes: string | null;
        triggered_at: string;
        resolved_at: string | null;
      }>;
    }>('/v1/admin/sos', { token });
  },

  updateAdminSosStatus(
    incidentId: string,
    token: string,
    status: 'ACKNOWLEDGED_DISPATCH' | 'RESCUE_EN_ROUTE' | 'RESOLVED' | 'FALSE_ALARM',
    resolutionNotes?: string
  ) {
    return requestJson<any>(`/v1/admin/sos/${incidentId}/status`, {
      method: 'POST',
      token,
      body: JSON.stringify({ status, resolutionNotes }),
    });
  },

  getAdminHotels(token: string) {
    return requestJson<{
      hotels: Array<{
        id: string;
        code: string;
        name: string;
        corridor: string;
        billingCurrency: SupportedCurrency;
        commissionRateBps: number;
        allowRoomFolioCharge: boolean;
        maxRoomFolioRideCents: number;
        qrAccessToken: string;
        securityHotline: string;
        isActive: boolean;
      }>;
    }>('/v1/admin/hotels', { token });
  },

  updateAdminHotel(
    hotelId: string,
    token: string,
    payload: {
      commissionRateBps?: number;
      allowRoomFolioCharge?: boolean;
      maxRoomFolioRideCents?: number;
      isActive?: boolean;
    }
  ) {
    return requestJson<any>(`/v1/admin/hotels/${hotelId}`, {
      method: 'PATCH',
      token,
      body: JSON.stringify(payload),
    });
  },

  getAdminTransactions(token: string) {
    return requestJson<{
      transactions: Array<{
        id: string;
        type: string;
        paymentMethod: PaymentMethod;
        currency: SupportedCurrency;
        amountCents: number;
        status: string;
        createdAt: string;
        ride?: { bookingRef: string } | null;
        user?: { fullName: string; email: string | null } | null;
      }>;
    }>('/v1/admin/transactions', { token });
  },

  getDriverMe(token: string) {
    return requestJson<{
      driver: {
        id: string;
        verificationStatus: string;
        tourismLicenseNumber: string;
        walletUsdCents: number;
        walletEurCents: number;
        ratingAvg: number;
        totalTrips: number;
        user: { fullName: string };
      };
      activeRides: any[];
    }>('/v1/driver/me', { token });
  },
};
