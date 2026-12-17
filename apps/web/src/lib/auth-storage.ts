// ============================================================================
// Canonical Frontend Auth Session Store (Unified across all Portals)
// ============================================================================

export type WebUserRole =
  | 'GUEST'
  | 'DRIVER'
  | 'HOTEL_CONCIERGE'
  | 'HOTEL_FINANCE'
  | 'PLATFORM_ADMIN'
  | 'DISPATCHER';

export interface AuthUserSession {
  id: string;
  role: WebUserRole;
  fullName: string;
  email: string | null;
  whatsappPhone: string | null;
  preferredCurrency: 'USD' | 'EUR';
  hotelId?: string;
  roomNumber?: string;
  driverId?: string;
}

const CANONICAL_TOKEN_KEY = 'safaar_auth_token';
const CANONICAL_USER_KEY = 'safaar_auth_user';
const CANONICAL_ROLE_KEY = 'safaar_auth_role';

const LEGACY_TOKEN_KEYS = [
  'redsea_guest_token',
  'redsea_jwt_token',
  'redsea_admin_token',
  'redsea_driver_token',
  'redsea_concierge_token',
] as const;

export function decodeJwtClaims(token: string): {
  sub?: string;
  role?: WebUserRole;
  hotelId?: string;
  roomNumber?: string;
  driverId?: string;
  currency?: 'USD' | 'EUR';
} | null {
  try {
    const [, payloadB64] = token.split('.');
    if (!payloadB64) return null;
    return JSON.parse(
      atob(payloadB64.replace(/-/g, '+').replace(/_/g, '/'))
    );
  } catch {
    return null;
  }
}

export function getStoredAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  const canonical = window.localStorage.getItem(CANONICAL_TOKEN_KEY);
  if (canonical) return canonical;

  for (const legacyKey of LEGACY_TOKEN_KEYS) {
    const legacy = window.localStorage.getItem(legacyKey);
    if (legacy) {
      window.localStorage.setItem(CANONICAL_TOKEN_KEY, legacy);
      window.localStorage.removeItem(legacyKey);
      return legacy;
    }
  }
  return null;
}

export function getStoredAuthUser(): AuthUserSession | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem(CANONICAL_USER_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<AuthUserSession> & {
        userId?: string;
      };
      const id = parsed.id ?? parsed.userId;
      if (id && parsed.role) {
        return {
          id,
          role: parsed.role,
          fullName: parsed.fullName ?? parsed.email ?? 'User',
          email: parsed.email ?? null,
          whatsappPhone: parsed.whatsappPhone ?? null,
          preferredCurrency: parsed.preferredCurrency ?? 'USD',
          hotelId: parsed.hotelId,
          roomNumber: parsed.roomNumber,
          driverId: parsed.driverId,
        };
      }
    } catch {
      // Fall through to JWT claim decoding
    }
  }

  const token = getStoredAuthToken();
  if (!token) return null;
  const claims = decodeJwtClaims(token);
  if (!claims?.sub || !claims.role) return null;

  return {
    id: claims.sub,
    role: claims.role,
    fullName: claims.role,
    email: null,
    whatsappPhone: null,
    preferredCurrency: claims.currency ?? 'USD',
    hotelId: claims.hotelId,
    roomNumber: claims.roomNumber,
    driverId: claims.driverId,
  };
}

export function saveAuthSession(
  token: string,
  user?: Partial<AuthUserSession> & { userId?: string }
): AuthUserSession {
  const claims = decodeJwtClaims(token);
  const normalized: AuthUserSession = {
    id: user?.id ?? user?.userId ?? claims?.sub ?? 'unknown',
    role: (user?.role ?? claims?.role ?? 'GUEST') as WebUserRole,
    fullName:
      user?.fullName ?? user?.email ?? user?.whatsappPhone ?? 'Safaar Member',
    email: user?.email ?? null,
    whatsappPhone: user?.whatsappPhone ?? null,
    preferredCurrency: user?.preferredCurrency ?? claims?.currency ?? 'USD',
    hotelId: user?.hotelId ?? claims?.hotelId,
    roomNumber: user?.roomNumber ?? claims?.roomNumber,
    driverId: user?.driverId ?? claims?.driverId,
  };

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(CANONICAL_TOKEN_KEY, token);
    window.localStorage.setItem(CANONICAL_USER_KEY, JSON.stringify(normalized));
    window.localStorage.setItem(CANONICAL_ROLE_KEY, normalized.role);
    for (const legacyKey of LEGACY_TOKEN_KEYS) {
      window.localStorage.removeItem(legacyKey);
    }
    window.dispatchEvent(
      new CustomEvent('safaar:auth_changed', { detail: normalized })
    );
  }

  return normalized;
}

export function clearAuthSession(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem(CANONICAL_TOKEN_KEY);
    window.localStorage.removeItem(CANONICAL_USER_KEY);
    window.localStorage.removeItem(CANONICAL_ROLE_KEY);
    for (const legacyKey of LEGACY_TOKEN_KEYS) {
      window.localStorage.removeItem(legacyKey);
    }
    window.dispatchEvent(
      new CustomEvent('safaar:auth_changed', { detail: null })
    );
  }
}

export function getDefaultRouteForRole(role?: WebUserRole | string): string {
  switch (role) {
    case 'PLATFORM_ADMIN':
    case 'DISPATCHER':
      return '/admin';
    case 'HOTEL_CONCIERGE':
    case 'HOTEL_FINANCE':
      return '/concierge';
    case 'DRIVER':
      return '/driver';
    default:
      return '/bookings';
  }
}
