// ============================================================================
// Background Desert Highway GPS Tracking & Auto-Sync Connectivity Flush
// ============================================================================

import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import NetInfo from '@react-native-community/netinfo';
import {
  enqueueTelemetrySqlite,
  listPendingTelemetrySqlite,
  purgeSyncedTelemetrySqlite,
} from './sqlite-outbox';

export const DESERT_GPS_TASK = 'REDSEA_DESERT_GPS_TASK';

let seqCounter = Math.floor(Date.now() / 1000);
let activeConfig: {
  apiBaseUrl: string;
  driverId: string;
  authToken: string;
  activeRideId?: string;
} | null = null;

TaskManager.defineTask(DESERT_GPS_TASK, async ({ data, error }) => {
  if (error || !data) return;
  const { locations } = data as { locations: Location.LocationObject[] };
  if (!locations?.length) return;

  const netState = await NetInfo.fetch();
  const isOffline = !(netState.isConnected && netState.isInternetReachable !== false);

  for (const loc of locations) {
    seqCounter += 1;
    await enqueueTelemetrySqlite({
      clientEventId: `rn_${Date.now()}_${seqCounter}`,
      rideId: activeConfig?.activeRideId,
      seqNumber: seqCounter,
      eventType: 'GPS_BREADCRUMB',
      lat: loc.coords.latitude,
      lng: loc.coords.longitude,
      speedKmh:
        loc.coords.speed && loc.coords.speed > 0
          ? Number((loc.coords.speed * 3.6).toFixed(2))
          : 0,
      headingDeg:
        loc.coords.heading && loc.coords.heading >= 0
          ? Math.round(loc.coords.heading)
          : undefined,
      offlineQueued: isOffline,
      recordedAtIso: new Date(loc.timestamp).toISOString(),
    });
  }

  if (!isOffline) {
    await flushTelemetryOutbox().catch(() => {
      // Retain in SQLite outbox for next cellular tower window
    });
  }
});

export function configureBackgroundTelemetry(params: {
  apiBaseUrl: string;
  driverId: string;
  authToken: string;
  activeRideId?: string;
}): void {
  activeConfig = params;
}

export async function startDesertBackgroundTracking(): Promise<void> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    throw new Error('Foreground location permission is required.');
  }
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') {
    throw new Error('Background location permission is required for desert corridors.');
  }

  const started = await Location.hasStartedLocationUpdatesAsync(DESERT_GPS_TASK);
  if (!started) {
    await Location.startLocationUpdatesAsync(DESERT_GPS_TASK, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 15_000,
      distanceInterval: 100,
      foregroundService: {
        notificationTitle: 'Red Sea Chauffeur Active',
        notificationBody: 'Recording corridor telemetry (offline-safe)',
      },
    });
  }
}

export async function flushTelemetryOutbox(): Promise<{
  accepted: number;
  deduped: number;
  remaining: number;
}> {
  if (!activeConfig) {
    const pending = await listPendingTelemetrySqlite();
    return { accepted: 0, deduped: 0, remaining: pending.length };
  }

  const batch = await listPendingTelemetrySqlite(200);
  if (batch.length === 0) {
    return { accepted: 0, deduped: 0, remaining: 0 };
  }

  const res = await fetch(
    `${activeConfig.apiBaseUrl}/v1/driver/${activeConfig.driverId}/telemetry/sync`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${activeConfig.authToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ events: batch }),
    }
  );

  if (!res.ok) {
    throw new Error(`Telemetry sync failed (${res.status})`);
  }

  const data = (await res.json()) as {
    acceptedIds: string[];
    skippedDuplicateIds: string[];
  };
  await purgeSyncedTelemetrySqlite([
    ...data.acceptedIds,
    ...data.skippedDuplicateIds,
  ]);
  const remaining = (await listPendingTelemetrySqlite()).length;

  return {
    accepted: data.acceptedIds.length,
    deduped: data.skippedDuplicateIds.length,
    remaining,
  };
}
