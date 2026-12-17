// ============================================================================
// Typed REST API Client & SQLite Session Store for Red Sea Chauffeur App
// ============================================================================

import * as SQLite from 'expo-sqlite';
import type { SupportedCurrency } from './driver-socket';

export interface DriverSessionData {
  accessToken: string;
  driverId: string;
  userId: string;
  fullName: string;
  apiBaseUrl: string;
}

export interface DriverProfileResponse {
  driver: {
    id: string;
    verificationStatus: string;
    tourismLicenseNumber: string;
    walletUsdCents: number;
    walletEurCents: number;
    ratingAvg: number;
    totalTrips: number;
    user: { fullName: string; email: string | null; whatsappPhone: string | null };
    vehicles: Array<{
      id: string;
      make: string;
      model: string;
      plateNumber: string;
      color: string;
      vehicleClass: string;
    }>;
  };
  ledger: Array<{
    id: string;
    currency: SupportedCurrency;
    direction: 'CREDIT' | 'DEBIT';
    amountCents: number;
    description: string;
    createdAt: string;
  }>;
  activeRides: Array<{
    id: string;
    bookingRef: string;
    status: string;
    currency: SupportedCurrency;
    pickupAddress: string;
    dropoffAddress: string;
    scheduledPickupAt: string | null;
    agreedFareCents: number | null;
    baseFareCents: number;
    guest?: { fullName: string } | null;
    chatChannels?: Array<{ id: string; channelType: string }>;
  }>;
}

let sessionDbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getSessionDb(): Promise<SQLite.SQLiteDatabase> {
  if (!sessionDbPromise) {
    sessionDbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('redsea_driver_session.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS kv_store (
          k TEXT PRIMARY KEY NOT NULL,
          v TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return sessionDbPromise;
}

export async function saveDriverSession(
  session: DriverSessionData
): Promise<void> {
  const db = await getSessionDb();
  await db.runAsync(
    'INSERT OR REPLACE INTO kv_store (k, v) VALUES (?, ?)',
    'driver_session',
    JSON.stringify(session)
  );
}

export async function loadDriverSession(): Promise<DriverSessionData | null> {
  const db = await getSessionDb();
  const row = await db.getFirstAsync<{ v: string }>(
    'SELECT v FROM kv_store WHERE k = ?',
    'driver_session'
  );
  if (!row) return null;
  try {
    return JSON.parse(row.v) as DriverSessionData;
  } catch {
    return null;
  }
}

export async function clearDriverSession(): Promise<void> {
  const db = await getSessionDb();
  await db.runAsync('DELETE FROM kv_store WHERE k = ?', 'driver_session');
}

async function apiJson<T>(
  baseUrl: string,
  path: string,
  options: RequestInit & { token?: string } = {}
): Promise<T> {
  const res = await fetch(`${baseUrl.replace(/\/$/, '')}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers as Record<string, string>),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error ?? `API Error ${res.status}`);
  }
  return data as T;
}

export const mobileDriverApi = {
  requestOtp(
    baseUrl: string,
    payload: { channel: 'EMAIL' | 'WHATSAPP'; destination: string }
  ) {
    return apiJson<{ expiresInSec: number; devPreviewCode?: string }>(
      baseUrl,
      '/v1/auth/otp/request',
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },

  verifyOtp(
    baseUrl: string,
    payload: { channel: 'EMAIL' | 'WHATSAPP'; destination: string; code: string }
  ) {
    return apiJson<{
      accessToken: string;
      userId: string;
      user?: {
        id: string;
        role: string;
        fullName: string;
        driverId?: string;
      };
    }>(baseUrl, '/v1/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProfile(baseUrl: string, token: string) {
    return apiJson<DriverProfileResponse>(baseUrl, '/v1/driver/me', { token });
  },

  updateRideStatus(
    baseUrl: string,
    token: string,
    rideId: string,
    status: 'DRIVER_EN_ROUTE' | 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED'
  ) {
    return apiJson<Record<string, unknown>>(
      baseUrl,
      `/v1/driver/rides/${rideId}/status`,
      {
        method: 'POST',
        token,
        body: JSON.stringify({ status }),
      }
    );
  },

  triggerSos(
    baseUrl: string,
    token: string,
    rideId: string,
    location: { lat: number; lng: number }
  ) {
    return apiJson<{ incidentId: string; hotelSecurityHotline: string | null }>(
      baseUrl,
      `/v1/rides/${rideId}/sos`,
      {
        method: 'POST',
        token,
        body: JSON.stringify({ location }),
      }
    );
  },

  getChannelMessages(baseUrl: string, token: string, channelId: string) {
    return apiJson<{
      messages: Array<{
        id: string;
        senderRole: string;
        messageText: string;
        sentAt: string;
      }>;
    }>(baseUrl, `/v1/chat/channels/${channelId}/messages`, { token });
  },

  sendChannelMessage(
    baseUrl: string,
    token: string,
    channelId: string,
    messageText: string
  ) {
    return apiJson<{
      id: string;
      senderRole: string;
      messageText: string;
      sentAt: string;
    }>(baseUrl, `/v1/chat/channels/${channelId}/messages`, {
      method: 'POST',
      token,
      body: JSON.stringify({ messageText }),
    });
  },
};
