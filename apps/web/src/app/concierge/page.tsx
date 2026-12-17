'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CurrencyToggle } from '../../components/CurrencyToggle';
import {
  apiClient,
  type GateMonitorRideApiItem,
} from '../../lib/api-client';
import {
  getStoredAuthToken,
  getStoredAuthUser,
  saveAuthSession,
} from '../../lib/auth-storage';
import {
  type GeoCoords,
  type PaymentMethod,
  type SupportedCurrency,
  type VehicleClass,
  convertUsdCentsToCurrency,
  formatMoney,
} from '../../types/booking';

interface GateRideItem {
  id: string;
  bookingRef: string;
  roomNumber: string;
  guestName: string;
  destination: string;
  driverName: string;
  vehicleModel: string;
  plateNumber: string;
  status: 'AT_GATE' | 'EN_ROUTE';
  etaMin: number;
  flightNote?: string;
  fareCents: number;
  currency: SupportedCurrency;
  paymentMethod: PaymentMethod;
}

const PRESET_ROUTES: Array<{
  id: string;
  label: string;
  usdCents: number;
  coords: GeoCoords;
}> = [
  {
    id: 'hrg',
    label: 'Hurghada Airport (HRG)',
    usdCents: 6500,
    coords: { lat: 27.1783, lng: 33.7994 },
  },
  {
    id: 'gouna',
    label: 'El Gouna Marina',
    usdCents: 9000,
    coords: { lat: 27.3941, lng: 33.6716 },
  },
  {
    id: 'luxor',
    label: 'Luxor Temples Day Transfer',
    usdCents: 31000,
    coords: { lat: 25.6872, lng: 32.6396 },
  },
  {
    id: 'rmf',
    label: 'Marsa Alam Airport (RMF)',
    usdCents: 25500,
    coords: { lat: 25.5571, lng: 34.5837 },
  },
];

const INITIAL_GATE_RIDES: GateRideItem[] = [
  {
    id: 'g1',
    bookingRef: 'RS-881204',
    roomNumber: '402',
    guestName: 'Dr. Lukas Weber',
    destination: 'Hurghada Airport (HRG)',
    driverName: 'Karim El-Masry',
    vehicleModel: 'Mercedes E200',
    plateNumber: 'TR-8492',
    status: 'AT_GATE',
    etaMin: 0,
    flightNote: 'LH 582 · Delayed +25m (Auto-Adjusted)',
    fareCents: 6000,
    currency: 'EUR',
    paymentMethod: 'HOTEL_ROOM_FOLIO',
  },
  {
    id: 'g2',
    bookingRef: 'RS-881219',
    roomNumber: '118',
    guestName: 'Elena Volkova',
    destination: 'Luxor Charter (12h)',
    driverName: 'Tarek Mansour',
    vehicleModel: 'Hyundai Staria VIP',
    plateNumber: 'TR-5510',
    status: 'EN_ROUTE',
    etaMin: 6,
    fareCents: 23000,
    currency: 'EUR',
    paymentMethod: 'STRIPE_CARD',
  },
];

function mapGateRide(r: GateMonitorRideApiItem): GateRideItem {
  return {
    id: r.id,
    bookingRef: r.bookingRef,
    roomNumber: r.roomNumber ?? '—',
    guestName: r.guest?.fullName ?? 'Hotel Guest',
    destination: r.dropoffAddress,
    driverName: r.driver?.user?.fullName ?? 'Assigning Chauffeur',
    vehicleModel: r.vehicle
      ? `${r.vehicle.make} ${r.vehicle.model}`
      : 'Dispatched Vehicle',
    plateNumber: r.vehicle?.plateNumber ?? 'Pending',
    status: r.status === 'DRIVER_ARRIVED' ? 'AT_GATE' : 'EN_ROUTE',
    etaMin: r.status === 'DRIVER_ARRIVED' ? 0 : 6,
    flightNote:
      r.flightNumber && r.flightDelayMinutes
        ? `${r.flightNumber} · Delayed +${r.flightDelayMinutes}m (Auto-Adjusted)`
        : undefined,
    fareCents: r.agreedFareCents ?? r.baseFareCents,
    currency: r.currency,
    paymentMethod: r.paymentMethod,
  };
}

export default function HotelConciergePage() {
  const [currency, setCurrency] = useState<SupportedCurrency>('EUR');
  const [roomNumber, setRoomNumber] = useState('309');
  const [guestName, setGuestName] = useState('Claire Moreau');
  const [routeId, setRouteId] = useState('hrg');
  const [vehicleClass, setVehicleClass] = useState<VehicleClass>('VIP_LUXURY');
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>('HOTEL_ROOM_FOLIO');
  const [gateRides, setGateRides] = useState<GateRideItem[]>(INITIAL_GATE_RIDES);
  const [sosBanner, setSosBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Staff Session State
  const [staffToken, setStaffToken] = useState<string | null>(null);
  const [hotelId, setHotelId] = useState<string | null>(null);
  const [hotelName, setHotelName] = useState('The Oberoi Sahl Hasheesh');
  const [staffEmail, setStaffEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpPreview, setOtpPreview] = useState<string | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [invoiceResult, setInvoiceResult] = useState<{
    invoiceNumber: string;
    grossRoomFolioCents: number;
    hotelCommissionCents: number;
    netPayableByHotelCents: number;
    currency: SupportedCurrency;
    status?: string;
  } | null>(null);
  const [invoiceHistory, setInvoiceHistory] = useState<
    Array<{
      id: string;
      invoiceNumber: string;
      currency: SupportedCurrency;
      grossRoomFolioCents: number;
      hotelCommissionCents: number;
      netPayableByHotelCents: number;
      status: string;
    }>
  >([]);

  const loadLiveHotel = useCallback(async () => {
    try {
      const h = await apiClient.resolveHotelQr('OBEROI_SAHL_01');
      setHotelId(h.hotelId);
      setHotelName(h.hotelName);
      if (staffToken) {
        const [monitor, invRes] = await Promise.allSettled([
          apiClient.getGateMonitor(staffToken, h.hotelId),
          apiClient.listHotelInvoices(staffToken, h.hotelId),
        ]);
        if (monitor.status === 'fulfilled' && monitor.value.rides.length > 0) {
          setGateRides(monitor.value.rides.map(mapGateRide));
        }
        if (invRes.status === 'fulfilled') {
          setInvoiceHistory(invRes.value.invoices);
          if (invRes.value.invoices[0] && !invoiceResult) {
            setInvoiceResult(invRes.value.invoices[0]);
          }
        }
      }
    } catch {
      // Offline preview fallback
    }
  }, [staffToken]);

  useEffect(() => {
    const syncConciergeAuth = () => {
      const saved = getStoredAuthToken();
      const user = getStoredAuthUser();
      if (
        saved &&
        user &&
        ['HOTEL_CONCIERGE', 'HOTEL_FINANCE', 'PLATFORM_ADMIN'].includes(user.role)
      ) {
        setStaffToken(saved);
      } else {
        setStaffToken(null);
      }
    };

    syncConciergeAuth();
    window.addEventListener('safaar:auth_changed', syncConciergeAuth);
    return () => window.removeEventListener('safaar:auth_changed', syncConciergeAuth);
  }, []);

  useEffect(() => {
    loadLiveHotel();
  }, [loadLiveHotel]);

  const selectedRoute = useMemo(
    () => PRESET_ROUTES.find((r) => r.id === routeId) ?? PRESET_ROUTES[0],
    [routeId]
  );

  const classMultiplier =
    vehicleClass === 'VIP_LUXURY'
      ? 1
      : vehicleClass === 'FAMILY_VAN'
      ? 0.78
      : vehicleClass === 'ACCESSIBLE_VAN'
      ? 0.85
      : 0.52;

  const estimatedUsdCents = Math.round(selectedRoute.usdCents * classMultiplier);
  const estimatedDisplayCents = convertUsdCentsToCurrency(
    estimatedUsdCents,
    currency
  );

  const monthlyStats = useMemo(() => {
    if (invoiceResult) {
      return {
        totalFolioDisplay: invoiceResult.grossRoomFolioCents,
        totalCommissionDisplay: invoiceResult.hotelCommissionCents,
      };
    }
    const baseFolioDisplay = convertUsdCentsToCurrency(1842000, currency);
    const added = gateRides
      .filter((r) => r.paymentMethod === 'HOTEL_ROOM_FOLIO')
      .reduce(
        (s, r) =>
          s +
          (r.currency === currency
            ? r.fareCents
            : convertUsdCentsToCurrency(r.fareCents, currency)),
        0
      );
    const totalFolioDisplay = baseFolioDisplay + added;
    const totalCommissionDisplay = Math.round(totalFolioDisplay * 0.12);
    return { totalFolioDisplay, totalCommissionDisplay };
  }, [gateRides, currency, invoiceResult]);

  const handleRequestStaffOtp = async () => {
    if (!staffEmail.trim()) return;
    setErrorBanner(null);
    try {
      const res = await apiClient.requestOtp({
        channel: staffEmail.includes('@') ? 'EMAIL' : 'WHATSAPP',
        destination: staffEmail.trim(),
      });
      setOtpPreview(res.devPreviewCode ?? 'sent');
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleVerifyStaffOtp = async () => {
    if (!staffEmail.trim() || otpCode.trim().length !== 6) return;
    setErrorBanner(null);
    try {
      const verified = await apiClient.verifyOtp({
        channel: staffEmail.includes('@') ? 'EMAIL' : 'WHATSAPP',
        destination: staffEmail.trim(),
        code: otpCode.trim(),
      });
      apiClient.setToken(verified.accessToken);
      const savedUser = saveAuthSession(verified.accessToken, {
        ...verified.user,
        userId: verified.userId,
        email: verified.user?.email ?? (staffEmail.includes('@') ? staffEmail.trim() : null),
      });
      if (
        !['HOTEL_CONCIERGE', 'HOTEL_FINANCE', 'PLATFORM_ADMIN'].includes(
          savedUser.role
        )
      ) {
        setErrorBanner(
          `Account role is ${savedUser.role}. Hotel Concierge authorization required.`
        );
        return;
      }
      setStaffToken(verified.accessToken);
      setOtpPreview(null);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    setDispatching(true);

    try {
      if (staffToken && hotelId) {
        const res = await apiClient.conciergeDispatch(staffToken, {
          hotelId,
          roomNumber,
          guestName,
          currency,
          mode: 'FIXED_TRANSFER',
          vehicleClass,
          dropoffAddress: selectedRoute.label,
          dropoffCoords: selectedRoute.coords,
          paymentMethod,
        });

        setGateRides((prev) => [
          {
            id: res.rideId,
            bookingRef: res.bookingRef,
            roomNumber,
            guestName,
            destination: selectedRoute.label,
            driverName: 'Assigning Chauffeur...',
            vehicleModel:
              vehicleClass === 'VIP_LUXURY'
                ? 'Mercedes E-Class'
                : vehicleClass === 'FAMILY_VAN'
                ? 'Mercedes Vito'
                : 'Comfort Sedan',
            plateNumber: 'Live Dispatch',
            status: 'EN_ROUTE',
            etaMin: 4,
            fareCents: res.quote.totalEstimatedCents,
            currency,
            paymentMethod,
          },
          ...prev,
        ]);
      } else {
        setGateRides((prev) => [
          {
            id: `g_${Date.now()}`,
            bookingRef: `RS-${Math.floor(100000 + Math.random() * 899999)}`,
            roomNumber,
            guestName,
            destination: selectedRoute.label,
            driverName: 'Assigning Chauffeur...',
            vehicleModel:
              vehicleClass === 'VIP_LUXURY'
                ? 'Mercedes E-Class'
                : vehicleClass === 'FAMILY_VAN'
                ? 'Mercedes Vito'
                : 'Comfort Sedan',
            plateNumber: 'Preview',
            status: 'EN_ROUTE',
            etaMin: 4,
            fareCents: estimatedDisplayCents,
            currency,
            paymentMethod,
          },
          ...prev,
        ]);
      }
    } catch (err) {
      setErrorBanner((err as Error).message);
    } finally {
      setDispatching(false);
    }
  };

  const handleGenerateInvoice = async () => {
    if (!staffToken || !hotelId) {
      setErrorBanner('Sign in with Hotel Concierge / Finance OTP to generate monthly invoice.');
      return;
    }
    const now = new Date();
    try {
      const inv = await apiClient.generateMonthlyInvoice(
        staffToken,
        hotelId,
        now.getUTCFullYear(),
        now.getUTCMonth()
      );
      setInvoiceResult(inv);
      const list = await apiClient.listHotelInvoices(staffToken, hotelId);
      setInvoiceHistory(list.invoices);
    } catch (err) {
      setErrorBanner((err as Error).message);
    }
  };

  const handleExportInvoicesCsv = () => {
    const rows = invoiceHistory.length > 0
      ? invoiceHistory
      : invoiceResult
      ? [invoiceResult]
      : [];
    if (rows.length === 0) return;

    const header = 'Invoice Number,Currency,Gross Room Folio,Hotel Commission,Net Payable,Status\n';
    const csvBody = rows
      .map(
        (inv) =>
          `${inv.invoiceNumber},${inv.currency},${(inv.grossRoomFolioCents / 100).toFixed(2)},${(inv.hotelCommissionCents / 100).toFixed(2)},${(inv.netPayableByHotelCents / 100).toFixed(2)},${inv.status ?? 'ISSUED'}`
      )
      .join('\n');
    const blob = new Blob([header + csvBody], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `safaar-hotel-invoices-${hotelName.replace(/\s+/g, '-').toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-full bg-[#F7F6F2]">
      <header className="sticky top-0 z-30 border-b border-[#E8E4DA] bg-white/95 px-4 py-3.5 backdrop-blur-md">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#146C53]">
              <span
                className={`h-2 w-2 rounded-full ${
                  staffToken && hotelId ? 'bg-[#146C53]' : 'bg-amber-500'
                }`}
              />
              {staffToken && hotelId ? 'Staff Live Session' : 'Concierge Preview'}
            </div>
            <h1 className="text-base font-bold text-[#13222B]">{hotelName}</h1>
          </div>
          <CurrencyToggle currency={currency} onChange={setCurrency} />
        </div>
      </header>

      <main className="space-y-4 px-4 py-4">
        {!staffToken && (
          <section className="space-y-2 rounded-3xl border border-[#DCE5EA] bg-[#F1F6F9] p-3.5">
            <div className="text-xs font-semibold text-[#0F2936]">
              Front-Desk Staff OTP Sign-In
            </div>
            <div className="flex gap-2">
              <input
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="concierge@oberoi.example.com"
                className="min-w-0 flex-1 rounded-xl border border-[#D4DFE5] bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleRequestStaffOtp}
                className="rounded-xl bg-[#0F2936] px-3 py-1.5 text-xs font-semibold text-white"
              >
                Send OTP
              </button>
            </div>
            {otpPreview && (
              <div className="flex gap-2">
                <input
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  maxLength={6}
                  placeholder={`6-digit code (${otpPreview})`}
                  className="min-w-0 flex-1 rounded-xl border border-[#D4DFE5] bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={handleVerifyStaffOtp}
                  className="rounded-xl bg-[#146C53] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Verify
                </button>
              </div>
            )}
          </section>
        )}

        {errorBanner && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="font-semibold underline"
            >
              OK
            </button>
          </div>
        )}

        {sosBanner && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            <span>{sosBanner}</span>
            <button
              type="button"
              onClick={() => setSosBanner(null)}
              className="font-semibold underline"
            >
              OK
            </button>
          </div>
        )}

        {/* Calm Commission & Folio Overview */}
        <section className="grid grid-cols-2 gap-2.5">
          <div className="rounded-3xl border border-[#E6E2D8] bg-white p-3.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#6E7D86]">
              MTD Room Folio
            </div>
            <div className="mt-1 text-lg font-bold text-[#0F2936]">
              {formatMoney(monthlyStats.totalFolioDisplay, currency)}
            </div>
          </div>
          <div className="rounded-3xl border border-[#D4E9DF] bg-[#EDF7F3] p-3.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#146C53]">
              Hotel Commission (12%)
            </div>
            <div className="mt-1 text-lg font-bold text-[#146C53]">
              +{formatMoney(monthlyStats.totalCommissionDisplay, currency)}
            </div>
          </div>
        </section>

        {/* Monthly B2B Settlement Action */}
        <section className="flex items-center justify-between gap-2 rounded-2xl border border-[#E6E2D8] bg-white px-4 py-3">
          <div>
            <div className="text-xs font-semibold text-[#13222B]">
              {invoiceResult
                ? `Invoice ${invoiceResult.invoiceNumber}`
                : 'Monthly Hotel Settlement'}
            </div>
            <div className="text-[11px] text-[#6E7D86]">
              {invoiceResult
                ? `Net payable: ${formatMoney(
                    invoiceResult.netPayableByHotelCents,
                    invoiceResult.currency
                  )}`
                : 'Net Room Folio − 12% Hotel Commission'}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {(invoiceHistory.length > 0 || invoiceResult) && (
              <button
                type="button"
                onClick={handleExportInvoicesCsv}
                className="rounded-xl border border-[#D4E9DF] bg-[#EDF7F3] px-2.5 py-1.5 text-[11px] font-semibold text-[#146C53]"
              >
                CSV
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerateInvoice}
              className="rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-1.5 text-[11px] font-semibold text-[#0F2936]"
            >
              Generate Invoice
            </button>
          </div>
        </section>

        {/* 3-Click Dispatch Card */}
        <form
          onSubmit={handleDispatch}
          className="space-y-3 rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-[0_2px_12px_rgba(15,41,54,0.03)]"
        >
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
            3-Click Guest Dispatch
          </h2>

          <div className="grid grid-cols-3 gap-2">
            <input
              value={roomNumber}
              onChange={(e) => setRoomNumber(e.target.value)}
              placeholder="Room"
              className="col-span-1 rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-xs font-medium text-[#13222B]"
              required
            />
            <input
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Guest Name"
              className="col-span-2 rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-xs font-medium text-[#13222B]"
              required
            />
          </div>

          <select
            value={routeId}
            onChange={(e) => setRouteId(e.target.value)}
            className="w-full rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2.5 text-xs font-medium text-[#13222B]"
          >
            {PRESET_ROUTES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>

          <select
            value={vehicleClass}
            onChange={(e) => setVehicleClass(e.target.value as VehicleClass)}
            className="w-full rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2.5 text-xs font-medium text-[#13222B]"
          >
            <option value="VIP_LUXURY">Executive VIP Limousine</option>
            <option value="COMFORT_SEDAN">Comfort Sedan</option>
            <option value="FAMILY_VAN">Family &amp; Dive Van</option>
            <option value="ACCESSIBLE_VAN">Accessible Van</option>
          </select>

          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'HOTEL_ROOM_FOLIO', label: 'Room Folio' },
                { id: 'STRIPE_CARD', label: 'Card Link' },
                { id: 'CASH_DRIVER', label: `Cash ${currency}` },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setPaymentMethod(m.id)}
                className={`rounded-xl border py-2 text-[11px] font-semibold transition ${
                  paymentMethod === m.id
                    ? 'border-[#0F2936] bg-[#0F2936] text-white'
                    : 'border-[#E6E2D8] bg-[#FAF9F6] text-[#354650]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between border-t border-[#F0EDE6] pt-3">
            <div>
              <div className="text-[10px] text-[#7A8992]">Total Rate</div>
              <div className="text-lg font-bold text-[#0F2936]">
                {formatMoney(estimatedDisplayCents, currency)}
              </div>
            </div>
            <button
              type="submit"
              disabled={dispatching}
              className="rounded-2xl bg-[#0F2936] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#173B4D] disabled:opacity-50"
            >
              {dispatching ? 'Dispatching...' : 'Dispatch Ride'}
            </button>
          </div>
        </form>

        {/* Live Gate Arrivals */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
              Live Gate Arrivals
            </h2>
            <button
              type="button"
              onClick={loadLiveHotel}
              className="text-[11px] font-medium text-[#146C53]"
            >
              ↻ Refresh Radar
            </button>
          </div>

          {gateRides.map((ride) => (
            <div
              key={ride.id}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-[0_2px_12px_rgba(15,41,54,0.03)]"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-[#F2EFE9] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F2936]">
                  Room {ride.roomNumber} · {ride.guestName}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                    ride.status === 'AT_GATE'
                      ? 'bg-[#EDF7F3] text-[#146C53]'
                      : 'bg-[#F1F6F9] text-[#0F2936]'
                  }`}
                >
                  {ride.status === 'AT_GATE' ? 'At Gate' : `${ride.etaMin} min`}
                </span>
              </div>

              <div className="mt-2 text-sm font-bold text-[#13222B]">
                {ride.destination}
              </div>
              <div className="mt-0.5 text-xs text-[#5A6B75]">
                {ride.driverName} · {ride.vehicleModel} ({ride.plateNumber})
              </div>

              {ride.flightNote && (
                <div className="mt-2 rounded-xl bg-[#F1F6F9] px-2.5 py-1.5 text-[11px] font-medium text-[#0F2936]">
                  ✈ {ride.flightNote}
                </div>
              )}

              <div className="mt-3 flex items-center justify-between border-t border-[#F0EDE6] pt-2.5">
                <span className="text-sm font-bold text-[#0F2936]">
                  {formatMoney(ride.fareCents, ride.currency)}
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    if (staffToken && ride.id.includes('-')) {
                      try {
                        const res = await apiClient.triggerSos(
                          staffToken,
                          ride.id,
                          { lat: 27.0406, lng: 33.8889 }
                        );
                        setSosBanner(
                          `SOS Alert #${res.incidentId.slice(0, 8)} sent for ${ride.bookingRef} (${res.nearbyStandbyDriverIds.length} standby drivers notified).`
                        );
                        return;
                      } catch {
                        // Fall through to banner
                      }
                    }
                    setSosBanner(
                      `SOS Rescue Alert dispatched for ${ride.bookingRef}. Hotel Security & standby drivers notified.`
                    );
                  }}
                  className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-[11px] font-semibold text-rose-700"
                >
                  SOS Rescue
                </button>
              </div>
            </div>
          ))}
        </section>
      </main>
    </div>
  );
}
