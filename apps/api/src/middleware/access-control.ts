// ============================================================================
// Centralized Ownership, RBAC & Webhook Verification Helpers
// ============================================================================

import { timingSafeEqual } from 'crypto';
import type { AuthTokenClaims, JwtRole } from '../services/auth.service';

export interface RideAccessSubject {
  guestId: string;
  driverId: string | null;
  hotelId: string | null;
}

export interface ChatChannelAccessSubject {
  guestId: string;
  driverId: string | null;
  ride?: { hotelId: string | null } | null;
}

export function isPrivilegedOpsRole(role: JwtRole): boolean {
  return role === 'PLATFORM_ADMIN' || role === 'DISPATCHER';
}

export function canAccessRide(
  ride: RideAccessSubject,
  auth: AuthTokenClaims
): boolean {
  if (isPrivilegedOpsRole(auth.role)) return true;
  if (ride.guestId === auth.sub) return true;
  if (auth.driverId && ride.driverId === auth.driverId) return true;
  if (
    auth.hotelId &&
    ride.hotelId === auth.hotelId &&
    (auth.role === 'HOTEL_CONCIERGE' || auth.role === 'HOTEL_FINANCE')
  ) {
    return true;
  }
  return false;
}

export function canManageDepositOrBooking(
  ride: RideAccessSubject,
  auth: AuthTokenClaims
): boolean {
  if (isPrivilegedOpsRole(auth.role)) return true;
  if (ride.guestId === auth.sub) return true;
  if (
    auth.hotelId &&
    ride.hotelId === auth.hotelId &&
    auth.role === 'HOTEL_CONCIERGE'
  ) {
    return true;
  }
  return false;
}

export function canCancelRide(
  ride: RideAccessSubject,
  auth: AuthTokenClaims
): boolean {
  if (canManageDepositOrBooking(ride, auth)) return true;
  return Boolean(auth.driverId && ride.driverId === auth.driverId);
}

export function canAccessChatChannel(
  channel: ChatChannelAccessSubject,
  auth: AuthTokenClaims
): boolean {
  if (isPrivilegedOpsRole(auth.role)) return true;
  if (channel.guestId === auth.sub) return true;
  if (auth.driverId && channel.driverId === auth.driverId) return true;
  if (
    auth.hotelId &&
    channel.ride?.hotelId === auth.hotelId &&
    (auth.role === 'HOTEL_CONCIERGE' || auth.role === 'HOTEL_FINANCE')
  ) {
    return true;
  }
  return false;
}

export function verifyWebhookSecret(
  providedHeader: string | string[] | undefined,
  expectedSecret: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
  if (!expectedSecret) {
    return nodeEnv !== 'production';
  }
  const raw = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;
  if (!raw) return false;
  const a = Buffer.from(raw);
  const b = Buffer.from(expectedSecret);
  return a.length === b.length && timingSafeEqual(a, b);
}
