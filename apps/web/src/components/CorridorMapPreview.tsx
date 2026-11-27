'use client';

import React from 'react';

interface CorridorMapPreviewProps {
  pickupLabel: string;
  dropoffLabel: string;
  dropoffZoneCode: string;
  distanceKm: number;
  durationMin: number;
  requiresPermit: boolean;
  driverApproaching?: boolean;
}

const NODE_POSITIONS: Record<string, { x: number; y: number; short: string }> = {
  EL_GOUNA: { x: 220, y: 28, short: 'El Gouna' },
  HRG_APT: { x: 235, y: 52, short: 'HRG' },
  SAHL_HASHEESH: { x: 245, y: 74, short: 'Sahl Hasheesh' },
  RMF_APT: { x: 274, y: 120, short: 'RMF' },
  LXR_EAST: { x: 112, y: 102, short: 'Luxor' },
  ASW_HUB: { x: 122, y: 146, short: 'Aswan' },
  ABU_SIMBEL: { x: 66, y: 174, short: 'Abu Simbel' },
};

export function CorridorMapPreview({
  pickupLabel,
  dropoffLabel,
  dropoffZoneCode,
  distanceKm,
  durationMin,
  requiresPermit,
  driverApproaching = false,
}: CorridorMapPreviewProps) {
  const origin = NODE_POSITIONS.SAHL_HASHEESH;
  const dest = NODE_POSITIONS[dropoffZoneCode] ?? NODE_POSITIONS.HRG_APT;
  const midX = (origin.x + dest.x) / 2;
  const midY = Math.min(origin.y, dest.y) - 18;

  return (
    <div className="overflow-hidden rounded-3xl border border-[#E6E2D8] bg-white shadow-[0_2px_12px_rgba(15,41,54,0.03)]">
      <div className="relative h-44 w-full bg-gradient-to-br from-[#EEF4F6] via-[#F7F6F2] to-[#ECEAE2]">
        <svg
          viewBox="0 0 320 190"
          className="h-full w-full"
          aria-label="Red Sea & Upper Egypt corridor route map"
        >
          {/* Subtle Nile River path */}
          <path
            d="M 105 18 Q 124 65 112 102 T 122 146 Q 92 162 66 174"
            fill="none"
            stroke="#C4DCE6"
            strokeWidth="5"
            strokeLinecap="round"
          />

          {/* Subtle Red Sea coastline */}
          <path
            d="M 215 10 Q 248 65 278 135 L 298 185"
            fill="none"
            stroke="#CBE2E8"
            strokeWidth="10"
            strokeLinecap="round"
          />

          {/* Active Route Curve */}
          <path
            d={`M ${origin.x} ${origin.y} Q ${midX} ${midY} ${dest.x} ${dest.y}`}
            fill="none"
            stroke="#0F2936"
            strokeWidth="2.5"
            strokeDasharray={requiresPermit ? '5 4' : undefined}
            strokeLinecap="round"
          />

          {/* Corridor landmarks */}
          {Object.entries(NODE_POSITIONS).map(([code, pos]) => {
            const isActiveDest = code === dropoffZoneCode;
            const isOrigin = code === 'SAHL_HASHEESH';
            return (
              <g key={code}>
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={isActiveDest || isOrigin ? 5 : 2.5}
                  fill={
                    isOrigin
                      ? '#146C53'
                      : isActiveDest
                      ? '#0F2936'
                      : '#93A4AE'
                  }
                />
                {(isActiveDest || isOrigin || code === 'LXR_EAST' || code === 'HRG_APT') && (
                  <text
                    x={pos.x + (pos.x > 200 ? -8 : 8)}
                    y={pos.y + 3}
                    textAnchor={pos.x > 200 ? 'end' : 'start'}
                    className="fill-[#334651] text-[8px] font-semibold"
                  >
                    {pos.short}
                  </text>
                )}
              </g>
            );
          })}

          {/* Approaching driver pulse */}
          {driverApproaching && (
            <circle cx={origin.x - 10} cy={origin.y - 6} r="4.5" fill="#146C53" />
          )}
        </svg>

        {/* Top Map Overlay Pills */}
        <div className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
          <span className="rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-[#0F2936] shadow-sm backdrop-blur">
            {distanceKm} km · ~{durationMin} min
          </span>
          {requiresPermit && (
            <span className="rounded-full bg-[#0F2936] px-2.5 py-1 text-[10px] font-semibold text-white shadow-sm">
              Desert Convoy Route
            </span>
          )}
        </div>

        {/* Bottom Route Caption */}
        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between rounded-2xl bg-white/90 px-3 py-1.5 text-[11px] backdrop-blur">
          <span className="truncate font-medium text-[#146C53]">{pickupLabel}</span>
          <span className="mx-1.5 text-[#8A979F]">→</span>
          <span className="truncate font-semibold text-[#0F2936]">{dropoffLabel}</span>
        </div>
      </div>
    </div>
  );
}
