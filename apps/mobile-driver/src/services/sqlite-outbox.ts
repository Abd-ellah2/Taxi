// ============================================================================
// SQLite Offline Telemetry Outbox (Safaga-Qena, Marsa Alam-Edfu, Abu Simbel)
// ============================================================================

import * as SQLite from 'expo-sqlite';

export type TelemetryEventType =
  | 'GPS_BREADCRUMB'
  | 'STATUS_TRANSITION'
  | 'WAITING_TICK';

export interface DriverTelemetryOutboxRow {
  clientEventId: string;
  rideId?: string;
  seqNumber: number;
  eventType: TelemetryEventType;
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  offlineQueued: boolean;
  recordedAtIso: string;
  payload?: {
    newStatus?: 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED';
    waitingSecondsDelta?: number;
  };
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('redsea_driver_telemetry.db');
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS telemetry_outbox (
          client_event_id TEXT PRIMARY KEY NOT NULL,
          ride_id TEXT,
          seq_number INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          lat REAL NOT NULL,
          lng REAL NOT NULL,
          speed_kmh REAL,
          heading_deg INTEGER,
          offline_queued INTEGER NOT NULL DEFAULT 1,
          recorded_at_iso TEXT NOT NULL,
          payload_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_outbox_seq ON telemetry_outbox(seq_number);
      `);
      return db;
    })();
  }
  return dbPromise;
}

export async function enqueueTelemetrySqlite(
  event: DriverTelemetryOutboxRow
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO telemetry_outbox (
      client_event_id, ride_id, seq_number, event_type,
      lat, lng, speed_kmh, heading_deg, offline_queued,
      recorded_at_iso, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    event.clientEventId,
    event.rideId ?? null,
    event.seqNumber,
    event.eventType,
    event.lat,
    event.lng,
    event.speedKmh ?? null,
    event.headingDeg ?? null,
    event.offlineQueued ? 1 : 0,
    event.recordedAtIso,
    event.payload ? JSON.stringify(event.payload) : null
  );
}

export async function listPendingTelemetrySqlite(
  limit = 200
): Promise<DriverTelemetryOutboxRow[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<{
    client_event_id: string;
    ride_id: string | null;
    seq_number: number;
    event_type: TelemetryEventType;
    lat: number;
    lng: number;
    speed_kmh: number | null;
    heading_deg: number | null;
    offline_queued: number;
    recorded_at_iso: string;
    payload_json: string | null;
  }>(
    'SELECT * FROM telemetry_outbox ORDER BY seq_number ASC LIMIT ?',
    limit
  );

  return rows.map((r) => ({
    clientEventId: r.client_event_id,
    rideId: r.ride_id ?? undefined,
    seqNumber: r.seq_number,
    eventType: r.event_type,
    lat: r.lat,
    lng: r.lng,
    speedKmh: r.speed_kmh ?? undefined,
    headingDeg: r.heading_deg ?? undefined,
    offlineQueued: r.offline_queued === 1,
    recordedAtIso: r.recorded_at_iso,
    payload: r.payload_json
      ? (JSON.parse(r.payload_json) as DriverTelemetryOutboxRow['payload'])
      : undefined,
  }));
}

export async function purgeSyncedTelemetrySqlite(
  clientEventIds: string[]
): Promise<void> {
  if (clientEventIds.length === 0) return;
  const db = await getDb();
  const placeholders = clientEventIds.map(() => '?').join(', ');
  await db.runAsync(
    `DELETE FROM telemetry_outbox WHERE client_event_id IN (${placeholders})`,
    ...clientEventIds
  );
}
