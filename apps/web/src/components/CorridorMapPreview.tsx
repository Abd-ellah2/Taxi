'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import type { GeoCoords } from '../types/booking';

const InteractiveCorridorMap = dynamic(
  () => import('./InteractiveCorridorMap'),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-[#EEF4F6] text-[11px] font-medium text-[#5A6B75]">
        Loading live corridor map...
      </div>
    ),
  }
);

interface CorridorMapPreviewProps {
  pickupLabel: string;
  dropoffLabel: string;
  dropoffZoneCode: string;
  distanceKm: number;
  durationMin: number;
  requiresPermit: boolean;
  driverApproaching?: boolean;
  pickupCoords?: GeoCoords;
  dropoffCoords?: GeoCoords;
  driverCoords?: GeoCoords | null;
}

const DEFAULT_ZONE_COORDS: Record<string, GeoCoords> = {
  SAHL_HASHEESH: { lat: 27.0406, lng: 33.8889 },
  HRG_APT: { lat: 27.1783, lng: 33.7994 },
  EL_GOUNA: { lat: 27.3941, lng: 33.6716 },
  RMF_APT: { lat: 25.5571, lng: 34.5837 },
  LXR_EAST: { lat: 25.6872, lng: 32.6396 },
  ASW_HUB: { lat: 24.0889, lng: 32.8998 },
  ABU_SIMBEL: { lat: 22.3372, lng: 31.6258 },
};

export function CorridorMapPreview({
  pickupLabel,
  dropoffLabel,
  dropoffZoneCode,
  distanceKm,
  durationMin,
  requiresPermit,
  driverApproaching = false,
  pickupCoords,
  dropoffCoords,
  driverCoords,
}: CorridorMapPreviewProps) {
  const effectivePickup =
    pickupCoords ?? DEFAULT_ZONE_COORDS.SAHL_HASHEESH;
  const effectiveDropoff =
    dropoffCoords ??
    DEFAULT_ZONE_COORDS[dropoffZoneCode] ??
    DEFAULT_ZONE_COORDS.HRG_APT;

  return (
    <div className="overflow-hidden rounded-3xl border border-[#E6E2D8] bg-white shadow-[0_2px_12px_rgba(15,41,54,0.03)]">
      <div className="relative h-52 w-full bg-[#EEF4F6]">
        <InteractiveCorridorMap
          pickupCoords={effectivePickup}
          dropoffCoords={effectiveDropoff}
          pickupLabel={pickupLabel}
          dropoffLabel={dropoffLabel}
          driverCoords={driverCoords}
          requiresPermit={requiresPermit}
        />

        {/* Top Map Overlay Pills */}
        <div className="pointer-events-none absolute left-3 right-3 top-3 z-[400] flex items-center justify-between gap-2">
          <span className="rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-[#0F2936] shadow-sm backdrop-blur">
            {distanceKm} km · ~{durationMin} min
          </span>
          <div className="flex items-center gap-1.5">
            {(driverCoords || driverApproaching) && (
              <span className="rounded-full bg-[#146C53] px-2.5 py-1 text-[10px] font-semibold text-white shadow-sm">
                ● Live GPS
              </span>
            )}
            {requiresPermit && (
              <span className="rounded-full bg-[#0F2936] px-2.5 py-1 text-[10px] font-semibold text-white shadow-sm">
                Desert Convoy Route
              </span>
            )}
          </div>
        </div>

        {/* Bottom Route Caption */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 right-3 z-[400] flex items-center justify-between rounded-2xl bg-white/92 px-3 py-1.5 text-[11px] shadow-sm backdrop-blur">
          <span className="truncate font-medium text-[#146C53]">
            {pickupLabel}
          </span>
          <span className="mx-1.5 text-[#8A979F]">→</span>
          <span className="truncate font-semibold text-[#0F2936]">
            {dropoffLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
