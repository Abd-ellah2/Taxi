'use client';

import React, { useEffect, useState } from 'react';
import { CurrencyToggle } from '../../components/CurrencyToggle';
import { apiClient, type ShuttleScheduleApiItem } from '../../lib/api-client';
import {
  type PaymentMethod,
  type SupportedCurrency,
  convertUsdCentsToCurrency,
  formatMoney,
} from '../../types/booking';

interface ShuttleSlot {
  id: string;
  routeName: string;
  departureTime: string;
  vehicleLabel: string;
  hasDivingRack: boolean;
  availableSeats: number;
  totalSeats: number;
  seatPriceCents: number;
  isLivePrice: boolean;
}

const FALLBACK_SCHEDULES: Array<{
  id: string;
  routeName: string;
  departureTime: string;
  vehicleLabel: string;
  hasDivingRack: boolean;
  availableSeats: number;
  totalSeats: number;
  seatPriceUsdCents: number;
}> = [
  {
    id: 'sh_1',
    routeName: 'Sahl Hasheesh → Hurghada Airport (HRG)',
    departureTime: '09:30 · Daily',
    vehicleLabel: 'Mercedes Sprinter VIP',
    hasDivingRack: true,
    availableSeats: 6,
    totalSeats: 14,
    seatPriceUsdCents: 1400,
  },
  {
    id: 'sh_2',
    routeName: 'El Gouna ↔ Hurghada Marina Loop',
    departureTime: '17:00 · Daily',
    vehicleLabel: 'Hyundai Staria Executive',
    hasDivingRack: false,
    availableSeats: 4,
    totalSeats: 8,
    seatPriceUsdCents: 1200,
  },
  {
    id: 'sh_3',
    routeName: 'Soma Bay & Safaga → Marsa Alam Airport (RMF)',
    departureTime: '11:15 · Tue / Thu / Sat',
    vehicleLabel: 'Dive-Equipped Sprinter',
    hasDivingRack: true,
    availableSeats: 9,
    totalSeats: 14,
    seatPriceUsdCents: 2900,
  },
  {
    id: 'sh_4',
    routeName: 'Hurghada → Luxor East Bank Sunrise',
    departureTime: '05:30 · Mon / Wed / Fri',
    vehicleLabel: 'Executive Mini-Coach',
    hasDivingRack: false,
    availableSeats: 7,
    totalSeats: 16,
    seatPriceUsdCents: 4500,
  },
];

function mapApiSchedule(item: ShuttleScheduleApiItem): ShuttleSlot {
  const dt = new Date(item.departureAt);
  const formattedTime = Number.isNaN(dt.getTime())
    ? item.departureAt
    : dt.toLocaleString(undefined, {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
  return {
    id: item.id,
    routeName: item.routeName,
    departureTime: formattedTime,
    vehicleLabel: `${item.vehicle.make} ${item.vehicle.model}`,
    hasDivingRack: item.vehicle.hasDivingRack,
    availableSeats: item.availableSeats,
    totalSeats: item.totalSeats,
    seatPriceCents: item.seatPriceCents,
    isLivePrice: true,
  };
}

export default function SharedShuttlePage() {
  const [currency, setCurrency] = useState<SupportedCurrency>('EUR');
  const [apiConnected, setApiConnected] = useState<boolean>(false);
  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<ShuttleSlot[]>(() =>
    FALLBACK_SCHEDULES.map((s) => ({
      id: s.id,
      routeName: s.routeName,
      departureTime: s.departureTime,
      vehicleLabel: s.vehicleLabel,
      hasDivingRack: s.hasDivingRack,
      availableSeats: s.availableSeats,
      totalSeats: s.totalSeats,
      seatPriceCents: convertUsdCentsToCurrency(s.seatPriceUsdCents, 'EUR'),
      isLivePrice: false,
    }))
  );
  const [seatsBySlot, setSeatsBySlot] = useState<Record<string, number>>({});
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>('HOTEL_ROOM_FOLIO');
  const [bookedToast, setBookedToast] = useState<string | null>(null);
  const [errorToast, setErrorToast] = useState<string | null>(null);
  const [reservingId, setReservingId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function loadShuttles() {
      try {
        const res = await apiClient.listShuttles(currency);
        if (cancelled) return;
        setApiConnected(true);
        if (res.schedules.length > 0) {
          setSchedules(res.schedules.map(mapApiSchedule));
        } else {
          // API is live but DB has no active future shuttle departures yet
          setSchedules(
            FALLBACK_SCHEDULES.map((s) => ({
              id: s.id,
              routeName: s.routeName,
              departureTime: s.departureTime,
              vehicleLabel: s.vehicleLabel,
              hasDivingRack: s.hasDivingRack,
              availableSeats: s.availableSeats,
              totalSeats: s.totalSeats,
              seatPriceCents: convertUsdCentsToCurrency(
                s.seatPriceUsdCents,
                currency
              ),
              isLivePrice: false,
            }))
          );
        }
      } catch {
        if (cancelled) return;
        setApiConnected(false);
        setSchedules(
          FALLBACK_SCHEDULES.map((s) => ({
            id: s.id,
            routeName: s.routeName,
            departureTime: s.departureTime,
            vehicleLabel: s.vehicleLabel,
            hasDivingRack: s.hasDivingRack,
            availableSeats: s.availableSeats,
            totalSeats: s.totalSeats,
            seatPriceCents: convertUsdCentsToCurrency(
              s.seatPriceUsdCents,
              currency
            ),
            isLivePrice: false,
          }))
        );
      }
    }

    loadShuttles();
    return () => {
      cancelled = true;
    };
  }, [currency]);

  const handleBookSeat = async (slot: ShuttleSlot) => {
    const qty = seatsBySlot[slot.id] ?? 1;
    if (qty > slot.availableSeats) return;
    setErrorToast(null);
    setReservingId(slot.id);

    try {
      if (apiConnected && slot.isLivePrice) {
        let token = guestToken;
        if (!token) {
          const session = await apiClient.createQrSession({
            hotelToken: 'OBEROI_SAHL_01',
            roomNumber: '402',
            preferredCurrency: currency,
          });
          token = session.accessToken;
          setGuestToken(token);
        }

        const res = await apiClient.reserveShuttle(token, {
          scheduleId: slot.id,
          seatsBooked: qty,
          currency,
          paymentMethod,
        });

        setSchedules((prev) =>
          prev.map((s) =>
            s.id === slot.id ? { ...s, availableSeats: res.remainingSeats } : s
          )
        );

        setBookedToast(
          `Confirmed ${res.seatsBooked} seat(s) · ${res.routeName} (${formatMoney(
            res.totalCents,
            currency
          )})`
        );
      } else {
        setSchedules((prev) =>
          prev.map((s) =>
            s.id === slot.id
              ? { ...s, availableSeats: s.availableSeats - qty }
              : s
          )
        );
        const totalCents = slot.seatPriceCents * qty;
        setBookedToast(
          `Reserved ${qty} seat(s) · ${slot.routeName} (${formatMoney(
            totalCents,
            currency
          )})`
        );
      }
    } catch (err) {
      setErrorToast((err as Error).message);
    } finally {
      setReservingId(null);
    }
  };

  return (
    <div className="min-h-full bg-[#F7F6F2]">
      <header className="sticky top-0 z-30 border-b border-[#E8E4DA] bg-white/95 px-4 py-3.5 backdrop-blur-md">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#146C53]">
              <span
                className={`h-2 w-2 rounded-full ${
                  apiConnected ? 'bg-[#146C53]' : 'bg-amber-500'
                }`}
              />
              Mode C · {apiConnected ? 'Live Inventory' : 'Preview Schedule'}
            </div>
            <h1 className="text-base font-bold text-[#13222B]">
              Scheduled Resort Shuttles
            </h1>
          </div>
          <CurrencyToggle currency={currency} onChange={setCurrency} />
        </div>
      </header>

      <main className="space-y-3.5 px-4 py-4">
        <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#ECE8DF] p-1">
          {(
            [
              { id: 'HOTEL_ROOM_FOLIO', label: 'Room Folio' },
              { id: 'STRIPE_CARD', label: 'Card / Apple Pay' },
              { id: 'CASH_DRIVER', label: `Cash ${currency}` },
            ] as const
          ).map((pm) => (
            <button
              key={pm.id}
              type="button"
              onClick={() => setPaymentMethod(pm.id)}
              className={`rounded-xl py-1.5 text-[11px] font-semibold transition ${
                paymentMethod === pm.id
                  ? 'bg-white text-[#0F2936] shadow-sm'
                  : 'text-[#5A6B75]'
              }`}
            >
              {pm.label}
            </button>
          ))}
        </div>

        {errorToast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            <span>{errorToast}</span>
            <button
              type="button"
              onClick={() => setErrorToast(null)}
              className="font-semibold underline"
            >
              OK
            </button>
          </div>
        )}

        {bookedToast && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#EDF7F3] px-3.5 py-2.5 text-xs font-medium text-[#146C53]">
            <span>✓ {bookedToast}</span>
            <button
              type="button"
              onClick={() => setBookedToast(null)}
              className="font-semibold underline"
            >
              OK
            </button>
          </div>
        )}

        {schedules.map((slot) => {
          const qty = seatsBySlot[slot.id] ?? 1;
          const soldOut = slot.availableSeats === 0;
          const isBusy = reservingId === slot.id;

          return (
            <article
              key={slot.id}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-[0_2px_12px_rgba(15,41,54,0.03)]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="rounded-full bg-[#F2EFE9] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F2936]">
                  {slot.departureTime}
                </span>
                <span className="text-[11px] font-medium text-[#146C53]">
                  {slot.availableSeats} / {slot.totalSeats} seats left
                </span>
              </div>

              <h2 className="mt-2 text-sm font-bold text-[#13222B]">
                {slot.routeName}
              </h2>
              <p className="mt-0.5 text-xs text-[#5A6B75]">
                {slot.vehicleLabel}
                {slot.hasDivingRack ? ' · Diving Gear Ready' : ''}
              </p>

              <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[#F0EDE6] pt-3">
                <div>
                  <div className="text-[10px] text-[#7A8992]">Per Seat</div>
                  <div className="text-lg font-bold text-[#0F2936]">
                    {formatMoney(slot.seatPriceCents, currency)}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    aria-label="Seat count"
                    value={qty}
                    disabled={soldOut}
                    onChange={(e) =>
                      setSeatsBySlot((prev) => ({
                        ...prev,
                        [slot.id]: Number(e.target.value),
                      }))
                    }
                    className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 py-2 text-xs font-medium text-[#13222B]"
                  >
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n} disabled={n > slot.availableSeats}>
                        {n} {n === 1 ? 'Seat' : 'Seats'}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    disabled={soldOut || isBusy}
                    onClick={() => handleBookSeat(slot)}
                    className="rounded-2xl bg-[#0F2936] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#173B4D] disabled:opacity-40"
                  >
                    {soldOut
                      ? 'Full'
                      : isBusy
                      ? 'Reserving...'
                      : `Book ${formatMoney(slot.seatPriceCents * qty, currency)}`}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </main>
    </div>
  );
}
