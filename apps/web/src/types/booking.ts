export type SupportedCurrency = 'USD' | 'EUR';

export type BookingMode = 'FIXED_TRANSFER' | 'BIDDING_INTERCITY' | 'CHAUFFEUR_CHARTER';

export type VehicleClass =
  | 'COMFORT_SEDAN'
  | 'VIP_LUXURY'
  | 'FAMILY_VAN'
  | 'ACCESSIBLE_VAN';

export type PaymentMethod =
  | 'STRIPE_CARD'
  | 'HOTEL_ROOM_FOLIO'
  | 'CASH_DRIVER';

export type SpokenLanguage = 'EN' | 'DE' | 'RU' | 'IT' | 'FR' | 'AR';

export interface GeoCoords {
  lat: number;
  lng: number;
}

export interface HotelSessionContext {
  hotelId: string;
  hotelName: string;
  corridorLabel: string;
  roomNumber: string;
  hotelToken: string;
  allowRoomFolioCharge: boolean;
  defaultCurrency: SupportedCurrency;
  pickupCoords: GeoCoords;
}

export interface CorridorDestination {
  id: string;
  label: string;
  zoneCode: string;
  corridor: string;
  isAirport?: boolean;
  iataCode?: string;
  coords: GeoCoords;
  distanceKm: number;
  durationMin: number;
  fixedUsdCents: Record<VehicleClass, number>;
  requiresPermit: boolean;
}

export interface AddonOption {
  code: string;
  name: string;
  description: string;
  priceUsdCents: number;
  priceEurCents: number;
}

export interface LiveBidCardData {
  bidId: string;
  driverId: string;
  driverName: string;
  currency: SupportedCurrency;
  offerAmountCents: number;
  etaMinutes: number;
  driverRating: number;
  completedTrips: number;
  spokenLanguages: SpokenLanguage[];
  vehicleModel: string;
  vehicleClass: VehicleClass;
  vehiclePhotos: string[];
  driverNote: string | null;
  expiresAt: string;
}

export const EUR_DISPLAY_RATE = 0.92; // Fallback when FX API is offline

export function formatMoney(cents: number, currency: SupportedCurrency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  const amount = cents / 100;
  return `${symbol}${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

export type ChatChannelType = 'GUEST_PLATFORM' | 'GUEST_DRIVER' | 'DRIVER_PLATFORM';

export interface ChatMessage {
  id: string;
  channelId: string;
  senderId: string;
  senderRole: 'GUEST' | 'DRIVER' | 'PLATFORM_ADMIN' | 'HOTEL_CONCIERGE';
  messageText: string;
  attachmentUrl?: string | null;
  translatedText?: string | null;
  targetLanguage?: SpokenLanguage | null;
  readAt?: string | null;
  flaggedByModeration?: boolean;
  flagReason?: string | null;
  sentAt: string;
}

export interface ChatChannel {
  id: string;
  rideId: string;
  channelType: ChatChannelType;
  guestId: string;
  driverId?: string | null;
  isActive: boolean;
  messages?: ChatMessage[];
  updatedAt?: string;
  ride?: {
    id: string;
    bookingRef: string;
    status: string;
    currency: SupportedCurrency;
    pickupAddress: string;
    dropoffAddress: string;
    guest?: { id: string; fullName: string; email?: string | null };
    driver?: { id: string; user: { fullName: string } };
  };
}

export interface AdvanceBookingQuote {
  totalFareCents: number;
  depositAmountCents: number;
  remainderAmountCents: number;
  depositPercent: number;
  freeCancelDeadline: string;
  currency: SupportedCurrency;
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  pickupZoneName: string | null;
  dropoffZoneName: string | null;
}

export interface BookingRecord {
  id: string;
  bookingRef: string;
  status: string;
  currency: SupportedCurrency;
  vehicleClass: VehicleClass;
  pickupAddress: string;
  dropoffAddress: string;
  scheduledPickupAt: string;
  flightNumber?: string | null;
  meetAndGreetSign?: string | null;
  passengerCount: number;
  luggageCount: number;
  baseFareCents: number;
  depositAmountCents: number;
  remainderAmountCents: number;
  refundAmountCents?: number | null;
  freeCancelDeadline: string;
  depositPaidAt?: string | null;
  remainderPaidAt?: string | null;
  paymentStatus: string;
  chatChannels?: Array<{ id: string; channelType: ChatChannelType; isActive: boolean }>;
  driver?: {
    id: string;
    ratingAvg: number;
    user: { fullName: string };
  } | null;
  vehicle?: {
    make: string;
    model: string;
    plateNumber: string;
    color: string;
  } | null;
}

export interface AdminOverviewStats {
  totalBookings: number;
  activeBookings: number;
  completedBookings: number;
  totalDrivers: number;
  verifiedDrivers: number;
  flaggedMessages: number;
  activeChannels: number;
}


export function convertUsdCentsToCurrency(
  usdCents: number,
  currency: SupportedCurrency,
  usdToEurRate = EUR_DISPLAY_RATE
): number {
  if (currency === 'USD') return usdCents;
  return Math.ceil((usdCents * usdToEurRate) / 100) * 100;
}
