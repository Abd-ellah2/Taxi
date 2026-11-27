// ============================================================================
// Shared Domain Types & Financial Precision Helpers
// Strict Dual-Currency: USD ($) & EUR (€) Only
// ============================================================================

export type SupportedCurrency = 'USD' | 'EUR';

export type VehicleClass =
  | 'COMFORT_SEDAN'
  | 'VIP_LUXURY'
  | 'FAMILY_VAN'
  | 'ACCESSIBLE_VAN';

export type RideMode =
  | 'FIXED_TRANSFER'
  | 'BIDDING_INTERCITY'
  | 'CHAUFFEUR_CHARTER'
  | 'SHARED_SHUTTLE';

export type ChatChannelType =
  | 'GUEST_PLATFORM'
  | 'GUEST_DRIVER'
  | 'DRIVER_PLATFORM';

export type PaymentMethod =
  | 'STRIPE_CARD'
  | 'HOTEL_ROOM_FOLIO'
  | 'CASH_DRIVER';

export type SpokenLanguage = 'EN' | 'DE' | 'RU' | 'IT' | 'FR' | 'AR';

export interface Coordinates {
  lat: number;
  lng: number;
}

export interface AddonSelectionInput {
  code: string;
  quantity: number;
}

export interface PricedAddon {
  addonId: string;
  code: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents: number;
  currency: SupportedCurrency;
}

export interface ZoneMatch {
  id: string;
  code: string;
  name: string;
  corridor: string;
  category: string;
  iataCode: string | null;
  requiresPermit: boolean;
  priority: number;
}

export interface QuoteRequest {
  currency: SupportedCurrency;
  mode: RideMode;
  vehicleClass: VehicleClass;
  pickup: Coordinates;
  dropoff: Coordinates;
  addons?: AddonSelectionInput[];
  charterHours?: 8 | 12;
  flightNumber?: string;
  hotelId?: string;
}

export interface QuoteResult {
  currency: SupportedCurrency;
  mode: RideMode;
  pricingSource: 'ZONE_MATRIX_FIXED' | 'DISTANCE_FALLBACK' | 'CHARTER_PACKAGE';
  pickupZone: ZoneMatch | null;
  dropoffZone: ZoneMatch | null;
  estimatedDistanceKm: number;
  estimatedDurationMin: number;
  baseFareCents: number;
  addonsTotalCents: number;
  totalEstimatedCents: number;
  recommendedMinCents: number | null;
  recommendedMaxCents: number | null;
  pricedAddons: PricedAddon[];
  requiresCheckpointPermit: boolean;
  permitCorridorLabel: string | null;
  fxRateApplied: number | null;
}

export interface BidSubmissionInput {
  rideId: string;
  driverId: string;
  vehicleId: string;
  currency: SupportedCurrency;
  offerAmountCents: number;
  etaMinutes: number;
  driverNote?: string;
}

export interface LiveBidEvent {
  bidId: string;
  rideId: string;
  driverId: string;
  currency: SupportedCurrency;
  offerAmountCents: number;
  etaMinutes: number;
  driverRating: number;
  spokenLanguages: SpokenLanguage[];
  vehicleModel: string;
  vehicleClass: VehicleClass;
  vehiclePhotos: string[];
  driverNote: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface CommissionSplit {
  currency: SupportedCurrency;
  grossFareCents: number;
  driverNetCents: number;
  hotelCommissionCents: number;
  platformCommissionCents: number;
  hotelRateBps: number;
  platformRateBps: number;
}

/**
 * Pure integer-cent percentage helper using basis points (100 bps = 1.00%).
 */
export function applyBasisPoints(amountCents: number, bps: number): number {
  if (!Number.isInteger(amountCents) || amountCents < 0) {
    throw new Error(`Invalid minor-unit amount: ${amountCents}`);
  }
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000) {
    throw new Error(`Invalid basis points: ${bps}`);
  }
  return Math.round((amountCents * bps) / 10000);
}

/**
 * Assert strict USD or EUR currency at runtime boundaries.
 */
export function assertSupportedCurrency(currency: string): asserts currency is SupportedCurrency {
  if (currency !== 'USD' && currency !== 'EUR') {
    throw new Error(
      `Unsupported currency "${currency}". Platform operates strictly in USD and EUR.`
    );
  }
}

/**
 * Format minor units into clean guest-facing currency string.
 */
export function formatCurrencyCents(cents: number, currency: SupportedCurrency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  const major = (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2);
  return `${symbol}${major}`;
}
