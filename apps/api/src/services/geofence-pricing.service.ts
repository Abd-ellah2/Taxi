// ============================================================================
// Geofence & Hybrid Pricing Service (PostGIS + Zone Matrix + Distance Fallback)
// ============================================================================

import { PrismaClient } from '@prisma/client';
import {
  AddonSelectionInput,
  Coordinates,
  PricedAddon,
  QuoteRequest,
  QuoteResult,
  SupportedCurrency,
  VehicleClass,
  ZoneMatch,
  assertSupportedCurrency,
} from '../types/domain';
import { ExchangeRateService } from './fx.service';

interface RawZoneRow {
  id: string;
  code: string;
  name: string;
  corridor: string;
  category: string;
  iata_code: string | null;
  requires_permit: boolean;
  priority: number;
}

interface DistanceFallbackTariff {
  baseFlagfallUsdCents: number;
  perKmUsdCents: number;
  minimumFareUsdCents: number;
  charter8hUsdCents: number;
  charter12hUsdCents: number;
}

const DISTANCE_TARIFFS_USD: Record<VehicleClass, DistanceFallbackTariff> = {
  COMFORT_SEDAN: {
    baseFlagfallUsdCents: 1200, // $12
    perKmUsdCents: 65,          // $0.65 / km
    minimumFareUsdCents: 2000,  // $20
    charter8hUsdCents: 9500,    // $95
    charter12hUsdCents: 13500,  // $135
  },
  VIP_LUXURY: {
    baseFlagfallUsdCents: 2500, // $25
    perKmUsdCents: 115,         // $1.15 / km
    minimumFareUsdCents: 4500,  // $45
    charter8hUsdCents: 18500,   // $185
    charter12hUsdCents: 25000,  // $250
  },
  FAMILY_VAN: {
    baseFlagfallUsdCents: 1800, // $18
    perKmUsdCents: 85,          // $0.85 / km
    minimumFareUsdCents: 3000,  // $30
    charter8hUsdCents: 12500,   // $125
    charter12hUsdCents: 17500,  // $175
  },
  ACCESSIBLE_VAN: {
    baseFlagfallUsdCents: 2000, // $20
    perKmUsdCents: 90,          // $0.90 / km
    minimumFareUsdCents: 3500,  // $35
    charter8hUsdCents: 13500,   // $135
    charter12hUsdCents: 18500,  // $185
  },
};

const RED_SEA_CORRIDORS = new Set([
  'HURGHADA',
  'EL_GOUNA',
  'SAHL_HASHEESH',
  'MAKADI_BAY',
  'SOMA_BAY',
  'SAFAGA',
  'EL_QUSEIR',
  'MARSA_ALAM',
  'WADI_EL_GEMAL',
]);

const NILE_CORRIDORS = new Set([
  'QENA_DENDERA',
  'LUXOR',
  'EDFU',
  'KOM_OMBO',
  'ASWAN',
  'ABU_SIMBEL',
]);

export class GeofencePricingService {
  // Tortuosity multiplier converting straight-line PostGIS sphere distance to
  // realistic Red Sea coastal / Eastern Desert highway road distance.
  private static readonly ROAD_DISTANCE_FACTOR = 1.24;
  private static readonly AVG_CORRIDOR_SPEED_KMH = 78;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly fxService: ExchangeRateService
  ) {}

  /**
   * PostGIS Point-in-Polygon lookup using ST_Covers (boundary includes edges).
   * Returns highest-priority active zone (e.g., Airport polygon beats City polygon).
   */
  async detectGeofenceZone(coords: Coordinates): Promise<ZoneMatch | null> {
    this.validateCoordinates(coords);

    const rows = await this.prisma.$queryRaw<RawZoneRow[]>`
      SELECT
        id::text,
        code,
        name,
        corridor::text,
        category::text,
        iata_code,
        requires_permit,
        priority
      FROM geofence_zones
      WHERE is_active = true
        AND ST_Covers(
          boundary,
          ST_SetSRID(ST_MakePoint(${coords.lng}, ${coords.lat}), 4326)
        )
      ORDER BY priority DESC
      LIMIT 1;
    `;

    if (!rows.length) {
      return null;
    }

    const row = rows[0];
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      corridor: row.corridor,
      category: row.category,
      iataCode: row.iata_code,
      requiresPermit: row.requires_permit,
      priority: row.priority,
    };
  }

  /**
   * Computes exact road-adjusted distance (km) via PostGIS ST_DistanceSphere.
   */
  async estimateRouteMetrics(
    pickup: Coordinates,
    dropoff: Coordinates
  ): Promise<{ distanceKm: number; durationMin: number }> {
    this.validateCoordinates(pickup);
    this.validateCoordinates(dropoff);

    const rows = await this.prisma.$queryRaw<Array<{ meters: number }>>`
      SELECT ST_DistanceSphere(
        ST_SetSRID(ST_MakePoint(${pickup.lng}, ${pickup.lat}), 4326),
        ST_SetSRID(ST_MakePoint(${dropoff.lng}, ${dropoff.lat}), 4326)
      ) AS meters;
    `;

    const straightMeters = Number(rows[0]?.meters ?? 0);
    const roadKm = Math.max(
      1.5,
      Number(((straightMeters / 1000) * GeofencePricingService.ROAD_DISTANCE_FACTOR).toFixed(2))
    );
    const durationMin = Math.max(
      8,
      Math.round((roadKm / GeofencePricingService.AVG_CORRIDOR_SPEED_KMH) * 60)
    );

    return { distanceKm: roadKm, durationMin };
  }

  /**
   * Main Quote Engine supporting:
   *  - Mode A (FIXED_TRANSFER): Zone Matrix lookup -> Distance fallback
   *  - Mode B (BIDDING_INTERCITY): Recommended min/max fare range
   *  - Mode B (CHAUFFEUR_CHARTER): 8h / 12h sightseeing charter packages
   *  - Dual currency (USD / EUR) + Add-ons + Checkpoint Permit detection
   */
  async calculateQuote(request: QuoteRequest): Promise<QuoteResult> {
    assertSupportedCurrency(request.currency);

    const [pickupZone, dropoffZone, metrics, pricedAddons] = await Promise.all([
      this.detectGeofenceZone(request.pickup),
      this.detectGeofenceZone(request.dropoff),
      this.estimateRouteMetrics(request.pickup, request.dropoff),
      this.priceAddons(request.addons ?? [], request.currency),
    ]);

    const addonsTotalCents = pricedAddons.reduce((sum, a) => sum + a.totalCents, 0);
    const permitInfo = this.evaluateCheckpointPermit(pickupZone, dropoffZone, metrics.distanceKm);

    // 1. Check Chauffeur Sightseeing Charter (8h / 12h)
    if (request.mode === 'CHAUFFEUR_CHARTER') {
      const hours = request.charterHours === 12 ? 12 : 8;
      const tariff = DISTANCE_TARIFFS_USD[request.vehicleClass];
      const baseUsdCents = hours === 12 ? tariff.charter12hUsdCents : tariff.charter8hUsdCents;
      const { convertedCents, effectiveRate } = await this.fxService.convertMinorUnits(
        baseUsdCents,
        'USD',
        request.currency,
        { roundToWholeUnit: true }
      );

      const recommendedMinCents = Math.round(convertedCents * 0.85);
      const recommendedMaxCents = Math.round(convertedCents * 1.35);

      return {
        currency: request.currency,
        mode: request.mode,
        pricingSource: 'CHARTER_PACKAGE',
        pickupZone,
        dropoffZone,
        estimatedDistanceKm: metrics.distanceKm,
        estimatedDurationMin: hours * 60,
        baseFareCents: convertedCents,
        addonsTotalCents,
        totalEstimatedCents: convertedCents + addonsTotalCents,
        recommendedMinCents,
        recommendedMaxCents,
        pricedAddons,
        requiresCheckpointPermit: permitInfo.required,
        permitCorridorLabel: permitInfo.corridorLabel,
        fxRateApplied: request.currency === 'USD' ? 1 : effectiveRate,
      };
    }

    // 2. Attempt Zone Pricing Matrix lookup (direct or bidirectional)
    if (pickupZone && dropoffZone) {
      const matrixEntry = await this.findZoneMatrixEntry(
        pickupZone.id,
        dropoffZone.id,
        request.vehicleClass
      );

      if (matrixEntry) {
        const baseFareCents =
          request.currency === 'EUR'
            ? matrixEntry.fixedPriceEurCents
            : matrixEntry.fixedPriceUsdCents;

        const recommendedMinCents =
          request.mode === 'BIDDING_INTERCITY'
            ? (request.currency === 'EUR'
                ? matrixEntry.minBidEurCents
                : matrixEntry.minBidUsdCents) ?? Math.round(baseFareCents * 0.82)
            : null;

        const recommendedMaxCents =
          request.mode === 'BIDDING_INTERCITY'
            ? (request.currency === 'EUR'
                ? matrixEntry.maxBidEurCents
                : matrixEntry.maxBidUsdCents) ?? Math.round(baseFareCents * 1.3)
            : null;

        return {
          currency: request.currency,
          mode: request.mode,
          pricingSource: 'ZONE_MATRIX_FIXED',
          pickupZone,
          dropoffZone,
          estimatedDistanceKm: Number(matrixEntry.estimatedDistanceKm),
          estimatedDurationMin: matrixEntry.estimatedDurationMin,
          baseFareCents,
          addonsTotalCents,
          totalEstimatedCents: baseFareCents + addonsTotalCents,
          recommendedMinCents,
          recommendedMaxCents,
          pricedAddons,
          requiresCheckpointPermit: permitInfo.required || matrixEntry.requiresPermit,
          permitCorridorLabel: permitInfo.corridorLabel,
          fxRateApplied: null, // Explicit dual-currency tariff table
        };
      }
    }

    // 3. Distance Fallback Calculation (USD baseline -> FX convert to EUR if needed)
    const tariff = DISTANCE_TARIFFS_USD[request.vehicleClass];
    const rawDistanceUsdCents = Math.max(
      tariff.minimumFareUsdCents,
      tariff.baseFlagfallUsdCents + Math.round(metrics.distanceKm * tariff.perKmUsdCents)
    );
    // Round fallback tariff cleanly to whole $1 increments
    const roundedUsdCents = Math.ceil(rawDistanceUsdCents / 100) * 100;

    const { convertedCents: baseFareCents, effectiveRate } =
      await this.fxService.convertMinorUnits(roundedUsdCents, 'USD', request.currency, {
        roundToWholeUnit: true,
      });

    const isBidding = request.mode === 'BIDDING_INTERCITY';
    const recommendedMinCents = isBidding ? Math.round(baseFareCents * 0.8) : null;
    const recommendedMaxCents = isBidding ? Math.round(baseFareCents * 1.35) : null;

    return {
      currency: request.currency,
      mode: request.mode,
      pricingSource: 'DISTANCE_FALLBACK',
      pickupZone,
      dropoffZone,
      estimatedDistanceKm: metrics.distanceKm,
      estimatedDurationMin: metrics.durationMin,
      baseFareCents,
      addonsTotalCents,
      totalEstimatedCents: baseFareCents + addonsTotalCents,
      recommendedMinCents,
      recommendedMaxCents,
      pricedAddons,
      requiresCheckpointPermit: permitInfo.required,
      permitCorridorLabel: permitInfo.corridorLabel,
      fxRateApplied: request.currency === 'USD' ? 1 : effectiveRate,
    };
  }

  /**
   * Resolves requested add-ons (e.g. BABY_SEAT, DIVING_GEAR_RACK, MEET_AND_GREET)
   * from `ride_addons` strictly in USD or EUR.
   */
  async priceAddons(
    selections: AddonSelectionInput[],
    currency: SupportedCurrency
  ): Promise<PricedAddon[]> {
    if (!selections.length) return [];

    const codes = [...new Set(selections.map((s) => s.code))];
    const addonRecords = await this.prisma.rideAddon.findMany({
      where: {
        code: { in: codes },
        isActive: true,
      },
    });

    const byCode = new Map(addonRecords.map((a) => [a.code, a]));
    const priced: PricedAddon[] = [];

    for (const sel of selections) {
      const addon = byCode.get(sel.code);
      if (!addon) {
        throw new Error(`Invalid or inactive ride add-on code: ${sel.code}`);
      }
      const quantity = Math.min(Math.max(1, Math.floor(sel.quantity)), addon.maxQuantity);
      const unitPriceCents = currency === 'EUR' ? addon.priceEurCents : addon.priceUsdCents;

      priced.push({
        addonId: addon.id,
        code: addon.code,
        name: addon.name,
        quantity,
        unitPriceCents,
        totalCents: unitPriceCents * quantity,
        currency,
      });
    }

    return priced;
  }

  private async findZoneMatrixEntry(
    originZoneId: string,
    destinationZoneId: string,
    vehicleClass: VehicleClass
  ) {
    const direct = await this.prisma.zonePricingMatrix.findFirst({
      where: {
        originZoneId,
        destinationZoneId,
        vehicleClass,
        isActive: true,
      },
    });
    if (direct) return direct;

    return this.prisma.zonePricingMatrix.findFirst({
      where: {
        originZoneId: destinationZoneId,
        destinationZoneId: originZoneId,
        vehicleClass,
        isBidirectional: true,
        isActive: true,
      },
    });
  }

  private evaluateCheckpointPermit(
    pickupZone: ZoneMatch | null,
    dropoffZone: ZoneMatch | null,
    distanceKm: number
  ): { required: boolean; corridorLabel: string | null } {
    if (pickupZone?.requiresPermit || dropoffZone?.requiresPermit) {
      return {
        required: true,
        corridorLabel: `${pickupZone?.code ?? 'ORIGIN'} ↔ ${dropoffZone?.code ?? 'DEST'}`,
      };
    }

    if (pickupZone && dropoffZone) {
      const crossesDesert =
        (RED_SEA_CORRIDORS.has(pickupZone.corridor) &&
          NILE_CORRIDORS.has(dropoffZone.corridor)) ||
        (NILE_CORRIDORS.has(pickupZone.corridor) &&
          RED_SEA_CORRIDORS.has(dropoffZone.corridor));

      const abuSimbelRun =
        pickupZone.corridor === 'ABU_SIMBEL' || dropoffZone.corridor === 'ABU_SIMBEL';

      if (crossesDesert || abuSimbelRun) {
        return {
          required: true,
          corridorLabel: `${pickupZone.corridor} ↔ ${dropoffZone.corridor}`,
        };
      }
    }

    // Long intercity desert transit threshold (> 120 km)
    if (distanceKm > 120) {
      return { required: true, corridorLabel: 'INTERCITY_TOURISM_HIGHWAY' };
    }

    return { required: false, corridorLabel: null };
  }

  private validateCoordinates(coords: Coordinates): void {
    if (
      !Number.isFinite(coords.lat) ||
      !Number.isFinite(coords.lng) ||
      coords.lat < -90 ||
      coords.lat > 90 ||
      coords.lng < -180 ||
      coords.lng > 180
    ) {
      throw new Error(`Invalid WGS84 coordinates: (${coords.lat}, ${coords.lng})`);
    }
  }
}
