// ============================================================================
// Offline-First Desert Highway Telemetry Batch Sync Service
// Handles cellular dead zones (Qena-Safaga, Marsa Alam-Edfu, Aswan-Abu Simbel)
// ============================================================================

import { PrismaClient } from '@prisma/client';

export interface OfflineTelemetryEvent {
  clientEventId: string; // Client UUIDv4 for strict idempotency
  rideId?: string;
  seqNumber: number;     // Monotonic per-driver sequence counter
  eventType: 'GPS_BREADCRUMB' | 'STATUS_TRANSITION' | 'WAITING_TICK';
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
  offlineQueued: boolean;
  recordedAtIso: string; // Device UTC timestamp when event occurred
  payload?: {
    newStatus?: 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED';
    waitingSecondsDelta?: number;
  };
}

export class OfflineTelemetrySyncService {
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Ingests a batch of locally queued SQLite/IndexedDB telemetry events once
   * the Driver App regains LTE/4G connectivity. Ordering is preserved via
   * `seqNumber` + `recordedAt`, and duplicate retries are safely ignored.
   */
  async syncBatch(
    driverId: string,
    events: OfflineTelemetryEvent[]
  ): Promise<{ acceptedIds: string[]; skippedDuplicateIds: string[] }> {
    const sorted = [...events].sort((a, b) => a.seqNumber - b.seqNumber);
    const acceptedIds: string[] = [];
    const skippedDuplicateIds: string[] = [];

    for (const evt of sorted) {
      const existing = await this.prisma.driverTelemetryLog.findUnique({
        where: { clientEventId: evt.clientEventId },
        select: { id: true },
      });

      if (existing) {
        skippedDuplicateIds.push(evt.clientEventId);
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        // Insert PostGIS Point row safely via parameterized raw query
        await tx.$executeRaw`
          INSERT INTO driver_telemetry_logs (
            id,
            client_event_id,
            driver_id,
            ride_id,
            seq_number,
            event_type,
            point,
            speed_kmh,
            heading_deg,
            offline_queued,
            recorded_at,
            synced_at,
            payload
          ) VALUES (
            gen_random_uuid(),
            ${evt.clientEventId},
            ${driverId}::uuid,
            ${evt.rideId ?? null}::uuid,
            ${evt.seqNumber},
            ${evt.eventType},
            ST_SetSRID(ST_MakePoint(${evt.lng}, ${evt.lat}), 4326),
            ${evt.speedKmh ?? null},
            ${evt.headingDeg ?? null},
            ${evt.offlineQueued},
            ${new Date(evt.recordedAtIso)},
            NOW(),
            ${evt.payload ? JSON.stringify(evt.payload) : null}::jsonb
          );
        `;

        // Replay offline trip state transitions deterministically using device timestamp
        if (evt.eventType === 'STATUS_TRANSITION' && evt.rideId && evt.payload?.newStatus) {
          const recordedAt = new Date(evt.recordedAtIso);
          if (evt.payload.newStatus === 'DRIVER_ARRIVED') {
            await tx.ride.updateMany({
              where: { id: evt.rideId, driverId, status: 'DRIVER_EN_ROUTE' },
              data: { status: 'DRIVER_ARRIVED', driverArrivedAt: recordedAt },
            });
          } else if (evt.payload.newStatus === 'IN_PROGRESS') {
            await tx.ride.updateMany({
              where: {
                id: evt.rideId,
                driverId,
                status: { in: ['DRIVER_ASSIGNED', 'DRIVER_ARRIVED'] },
              },
              data: { status: 'IN_PROGRESS', startedAt: recordedAt },
            });
          } else if (evt.payload.newStatus === 'COMPLETED') {
            await tx.ride.updateMany({
              where: { id: evt.rideId, driverId, status: 'IN_PROGRESS' },
              data: { status: 'COMPLETED', completedAt: recordedAt },
            });
          }
        }
      });

      acceptedIds.push(evt.clientEventId);
    }

    // Update driver's latest known PostGIS coordinate from newest breadcrumb
    const newest = sorted[sorted.length - 1];
    if (newest) {
      await this.prisma.$executeRaw`
        UPDATE drivers
        SET
          current_location = ST_SetSRID(ST_MakePoint(${newest.lng}, ${newest.lat}), 4326),
          location_updated_at = ${new Date(newest.recordedAtIso)}
        WHERE id = ${driverId}::uuid;
      `;
    }

    return { acceptedIds, skippedDuplicateIds };
  }
}
