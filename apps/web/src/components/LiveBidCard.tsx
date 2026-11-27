'use client';

import React from 'react';
import {
  formatMoney,
  type LiveBidCardData,
  type SupportedCurrency,
  convertUsdCentsToCurrency,
} from '../types/booking';

interface LiveBidCardProps {
  bid: LiveBidCardData;
  activeCurrency: SupportedCurrency;
  isAccepting: boolean;
  isAccepted: boolean;
  disabled: boolean;
  onAccept: (bidId: string) => void;
}

const LANGUAGE_LABELS: Record<string, string> = {
  EN: 'EN',
  DE: 'DE',
  RU: 'RU',
  IT: 'IT',
  FR: 'FR',
  AR: 'AR',
};

export function LiveBidCard({
  bid,
  activeCurrency,
  isAccepting,
  isAccepted,
  disabled,
  onAccept,
}: LiveBidCardProps) {
  const displayOfferCents =
    bid.currency === activeCurrency
      ? bid.offerAmountCents
      : activeCurrency === 'EUR'
      ? convertUsdCentsToCurrency(bid.offerAmountCents, 'EUR')
      : Math.round(bid.offerAmountCents / 0.92);

  return (
    <article
      className={`rounded-3xl border bg-white p-4 transition-all ${
        isAccepted
          ? 'border-[#146C53] ring-2 ring-[#146C53]/15'
          : 'border-[#E6E2D8] shadow-[0_2px_12px_rgba(15,41,54,0.04)]'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className="relative h-16 w-20 shrink-0 overflow-hidden rounded-2xl bg-[#F2EFE9]">
          {bid.vehiclePhotos[0] ? (
            <img
              src={bid.vehiclePhotos[0]}
              alt={bid.vehicleModel}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[11px] text-[#6B7A83]">
              Vehicle
            </div>
          )}
          <span className="absolute bottom-1 left-1 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-[#0F2936] shadow-sm">
            {bid.etaMinutes} min
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h4 className="truncate text-sm font-semibold text-[#13222B]">
              {bid.driverName}
            </h4>
            <span className="shrink-0 rounded-full bg-[#EDF7F3] px-2 py-0.5 text-[11px] font-semibold text-[#146C53]">
              ★ {bid.driverRating.toFixed(2)}
            </span>
          </div>

          <p className="mt-0.5 truncate text-xs text-[#5A6B75]">
            {bid.vehicleModel} · {bid.completedTrips} trips
          </p>

          <div className="mt-2 flex flex-wrap gap-1">
            <span className="rounded-full bg-[#F4F2EC] px-2 py-0.5 text-[10px] font-medium text-[#4A5A63]">
              Police Cleared
            </span>
            {bid.spokenLanguages.map((lang) => (
              <span
                key={lang}
                className="rounded-full border border-[#E6E2D8] px-2 py-0.5 text-[10px] font-medium text-[#4A5A63]"
              >
                {LANGUAGE_LABELS[lang] ?? lang}
              </span>
            ))}
          </div>
        </div>
      </div>

      {bid.driverNote && (
        <p className="mt-3 rounded-2xl bg-[#F8F7F4] px-3 py-2 text-xs text-[#51626C]">
          “{bid.driverNote}”
        </p>
      )}

      <div className="mt-3.5 flex items-center justify-between border-t border-[#F0EDE6] pt-3">
        <div>
          <span className="text-[11px] text-[#6E7D86]">All-inclusive offer</span>
          <div className="text-xl font-bold tracking-tight text-[#0F2936]">
            {formatMoney(displayOfferCents, activeCurrency)}
          </div>
        </div>

        <button
          type="button"
          disabled={disabled || isAccepting || isAccepted}
          onClick={() => onAccept(bid.bidId)}
          className={`rounded-2xl px-5 py-2.5 text-xs font-semibold transition active:scale-[0.98] ${
            isAccepted
              ? 'bg-[#146C53] text-white'
              : 'bg-[#0F2936] text-white hover:bg-[#173B4D] disabled:cursor-not-allowed disabled:opacity-45'
          }`}
        >
          {isAccepted
            ? 'Confirmed'
            : isAccepting
            ? 'Locking...'
            : 'Accept Ride'}
        </button>
      </div>
    </article>
  );
}
