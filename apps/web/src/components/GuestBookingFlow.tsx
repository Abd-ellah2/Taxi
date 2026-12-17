'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { apiClient, type QuoteApiResponse } from '../lib/api-client';
import { connectRideSocket } from '../lib/socket-client';
import { CorridorMapPreview } from './CorridorMapPreview';
import { CurrencyToggle } from './CurrencyToggle';
import { LiveBidCard } from './LiveBidCard';
import { PassportVaultSheet } from './PassportVaultSheet';
import { StripeCheckoutPanel } from './StripeCheckoutPanel';
import {
  type AddonOption,
  type BookingMode,
  type CorridorDestination,
  type HotelSessionContext,
  type LiveBidCardData,
  type PaymentMethod,
  type SupportedCurrency,
  type VehicleClass,
  convertUsdCentsToCurrency,
  formatMoney,
} from '../types/booking';

const HOTEL_TOKEN_REGISTRY: Record<
  string,
  Omit<HotelSessionContext, 'roomNumber' | 'hotelToken'>
> = {
  OBEROI_SAHL_01: {
    hotelId: 'htl_oberoi_sahl',
    hotelName: 'The Oberoi Sahl Hasheesh',
    corridorLabel: 'Sahl Hasheesh · Red Sea',
    allowRoomFolioCharge: true,
    defaultCurrency: 'EUR',
    pickupCoords: { lat: 27.0406, lng: 33.8889 },
  },
  GOUNA_CHEDI_02: {
    hotelId: 'htl_chedi_gouna',
    hotelName: 'The Chedi El Gouna',
    corridorLabel: 'El Gouna · Red Sea',
    allowRoomFolioCharge: true,
    defaultCurrency: 'EUR',
    pickupCoords: { lat: 27.3941, lng: 33.6716 },
  },
  MARSA_ALAM_03: {
    hotelId: 'htl_jaz_marsa',
    hotelName: 'Jaz Lamaya Marsa Alam',
    corridorLabel: 'Marsa Alam · Red Sea',
    allowRoomFolioCharge: true,
    defaultCurrency: 'USD',
    pickupCoords: { lat: 25.5571, lng: 34.5837 },
  },
  LUXOR_WINTER_04: {
    hotelId: 'htl_winter_palace',
    hotelName: 'Sofitel Winter Palace Luxor',
    corridorLabel: 'Luxor · Upper Egypt',
    allowRoomFolioCharge: true,
    defaultCurrency: 'USD',
    pickupCoords: { lat: 25.6872, lng: 32.6396 },
  },
};

const CORRIDOR_DESTINATIONS: CorridorDestination[] = [
  {
    id: 'hrg_apt',
    label: 'Hurghada Airport (HRG)',
    zoneCode: 'HRG_APT',
    corridor: 'HURGHADA',
    isAirport: true,
    iataCode: 'HRG',
    coords: { lat: 27.1783, lng: 33.7994 },
    distanceKm: 28,
    durationMin: 32,
    requiresPermit: false,
    fixedUsdCents: {
      COMFORT_SEDAN: 3200,
      VIP_LUXURY: 6500,
      FAMILY_VAN: 4800,
      ACCESSIBLE_VAN: 5200,
    },
  },
  {
    id: 'el_gouna',
    label: 'El Gouna Marina',
    zoneCode: 'EL_GOUNA',
    corridor: 'EL_GOUNA',
    coords: { lat: 27.3941, lng: 33.6716 },
    distanceKm: 48,
    durationMin: 45,
    requiresPermit: false,
    fixedUsdCents: {
      COMFORT_SEDAN: 4500,
      VIP_LUXURY: 9000,
      FAMILY_VAN: 6800,
      ACCESSIBLE_VAN: 7200,
    },
  },
  {
    id: 'rmf_apt',
    label: 'Marsa Alam Airport (RMF)',
    zoneCode: 'RMF_APT',
    corridor: 'MARSA_ALAM',
    isAirport: true,
    iataCode: 'RMF',
    coords: { lat: 25.5571, lng: 34.5837 },
    distanceKm: 215,
    durationMin: 165,
    requiresPermit: true,
    fixedUsdCents: {
      COMFORT_SEDAN: 14500,
      VIP_LUXURY: 25500,
      FAMILY_VAN: 19500,
      ACCESSIBLE_VAN: 21000,
    },
  },
  {
    id: 'luxor_east',
    label: 'Luxor Temples & East Bank',
    zoneCode: 'LXR_EAST',
    corridor: 'LUXOR',
    coords: { lat: 25.6872, lng: 32.6396 },
    distanceKm: 305,
    durationMin: 240,
    requiresPermit: true,
    fixedUsdCents: {
      COMFORT_SEDAN: 17500,
      VIP_LUXURY: 31000,
      FAMILY_VAN: 23500,
      ACCESSIBLE_VAN: 25000,
    },
  },
  {
    id: 'aswan_corniche',
    label: 'Aswan Corniche (ASW)',
    zoneCode: 'ASW_HUB',
    corridor: 'ASWAN',
    coords: { lat: 24.0889, lng: 32.8998 },
    distanceKm: 510,
    durationMin: 390,
    requiresPermit: true,
    fixedUsdCents: {
      COMFORT_SEDAN: 28000,
      VIP_LUXURY: 46000,
      FAMILY_VAN: 36000,
      ACCESSIBLE_VAN: 38000,
    },
  },
  {
    id: 'abu_simbel',
    label: 'Abu Simbel Temples',
    zoneCode: 'ABU_SIMBEL',
    corridor: 'ABU_SIMBEL',
    coords: { lat: 22.3372, lng: 31.6258 },
    distanceKm: 790,
    durationMin: 560,
    requiresPermit: true,
    fixedUsdCents: {
      COMFORT_SEDAN: 41000,
      VIP_LUXURY: 64000,
      FAMILY_VAN: 52000,
      ACCESSIBLE_VAN: 54000,
    },
  },
];

const VEHICLE_CLASSES: Array<{
  id: VehicleClass;
  title: string;
  subtitle: string;
  capacity: string;
}> = [
  {
    id: 'COMFORT_SEDAN',
    title: 'Comfort Sedan',
    subtitle: 'Corolla / Elantra',
    capacity: '3 guests · 3 bags',
  },
  {
    id: 'VIP_LUXURY',
    title: 'Executive VIP',
    subtitle: 'Mercedes E-Class',
    capacity: '3 guests · Chauffeur',
  },
  {
    id: 'FAMILY_VAN',
    title: 'Family & Dive Van',
    subtitle: 'Mercedes Vito / Staria',
    capacity: '7 guests · Gear space',
  },
  {
    id: 'ACCESSIBLE_VAN',
    title: 'Accessible Van',
    subtitle: 'Hydraulic ramp',
    capacity: '4 guests + wheelchair',
  },
];

const ADDON_OPTIONS: AddonOption[] = [
  {
    code: 'BABY_SEAT',
    name: 'Child Seat',
    description: 'ISOFIX EU certified',
    priceUsdCents: 1000,
    priceEurCents: 900,
  },
  {
    code: 'DIVING_GEAR_RACK',
    name: 'Diving Gear',
    description: 'Waterproof carrier',
    priceUsdCents: 1500,
    priceEurCents: 1400,
  },
  {
    code: 'MEET_AND_GREET',
    name: 'Meet & Greet',
    description: 'Arrivals name sign',
    priceUsdCents: 1200,
    priceEurCents: 1100,
  },
  {
    code: 'WIFI_HOTSPOT',
    name: '4G Wi-Fi & Water',
    description: 'Unlimited + chilled water',
    priceUsdCents: 800,
    priceEurCents: 700,
  },
];

export function GuestBookingFlow() {
  const searchParams = useSearchParams();
  const hotelToken = searchParams.get('hotel_token') || 'OBEROI_SAHL_01';
  const roomNumber = searchParams.get('room') || '402';

  const fallbackHotel: HotelSessionContext = useMemo(() => {
    const matched =
      HOTEL_TOKEN_REGISTRY[hotelToken] ?? HOTEL_TOKEN_REGISTRY.OBEROI_SAHL_01;
    return {
      ...matched,
      hotelToken,
      roomNumber,
    };
  }, [hotelToken, roomNumber]);

  const [hotelSession, setHotelSession] =
    useState<HotelSessionContext>(fallbackHotel);
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [apiConnected, setApiConnected] = useState<boolean>(false);

  const [currency, setCurrency] = useState<SupportedCurrency>(
    fallbackHotel.defaultCurrency
  );
  const [mode, setMode] = useState<BookingMode>('FIXED_TRANSFER');
  const [selectedDestId, setSelectedDestId] = useState<string>('hrg_apt');
  const [vehicleClass, setVehicleClass] = useState<VehicleClass>('VIP_LUXURY');
  const [selectedAddons, setSelectedAddons] = useState<Record<string, boolean>>({
    MEET_AND_GREET: true,
  });
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>('HOTEL_ROOM_FOLIO');
  const [flightNumber, setFlightNumber] = useState<string>('LH 582');
  const [charterHours, setCharterHours] = useState<8 | 12>(8);
  const [guestContact, setGuestContact] = useState<string>('');
  const [otpSentCode, setOtpSentCode] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState<string>('');
  const [otpVerified, setOtpVerified] = useState<boolean>(false);

  const [liveQuote, setLiveQuote] = useState<QuoteApiResponse | null>(null);
  const [proposedBidCents, setProposedBidCents] = useState<number>(16500);
  const [activeRideId, setActiveRideId] = useState<string | null>(null);
  const [biddingActive, setBiddingActive] = useState<boolean>(false);
  const [liveBids, setLiveBids] = useState<LiveBidCardData[]>([]);
  const [acceptingBidId, setAcceptingBidId] = useState<string | null>(null);
  const [submittingRide, setSubmittingRide] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [flightNotice, setFlightNotice] = useState<string | null>(null);
  const [sosNotice, setSosNotice] = useState<string | null>(null);
  const [permitId, setPermitId] = useState<string | null>(null);
  const [liveDriverCoords, setLiveDriverCoords] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  const [confirmedBooking, setConfirmedBooking] = useState<{
    rideId: string;
    ref: string;
    totalCents: number;
    driverName?: string;
    vehicleModel?: string;
    paymentIntentId?: string | null;
    stripeClientSecret?: string | null;
    cardPaid?: boolean;
  } | null>(null);

  const socketHandleRef = useRef<ReturnType<typeof connectRideSocket> | null>(
    null
  );

  // 1. Bootstrap QR Guest Session against Live API (graceful fallback to preview)
  useEffect(() => {
    let cancelled = false;

    async function initQrSession() {
      try {
        const resolved = await apiClient.resolveHotelQr(hotelToken);
        const session = await apiClient.createQrSession({
          hotelToken,
          roomNumber,
          preferredCurrency: resolved.billingCurrency,
        });
        if (cancelled) return;
        setAuthToken(session.accessToken);
        setApiConnected(true);
        setCurrency(session.currency);
        setHotelSession({
          hotelId: session.hotel.id,
          hotelName: session.hotel.name,
          corridorLabel: session.hotel.corridor,
          roomNumber: session.roomNumber,
          hotelToken,
          allowRoomFolioCharge: session.hotel.allowRoomFolioCharge,
          defaultCurrency: session.hotel.billingCurrency,
          pickupCoords: resolved.pickupCoords,
        });
        if (!session.hotel.allowRoomFolioCharge && paymentMethod === 'HOTEL_ROOM_FOLIO') {
          setPaymentMethod('STRIPE_CARD');
        }
      } catch {
        if (cancelled) return;
        setApiConnected(false);
        setHotelSession(fallbackHotel);
      }
    }

    initQrSession();
    return () => {
      cancelled = true;
    };
  }, [hotelToken, roomNumber, fallbackHotel]);

  const destination = useMemo(
    () =>
      CORRIDOR_DESTINATIONS.find((d) => d.id === selectedDestId) ??
      CORRIDOR_DESTINATIONS[0],
    [selectedDestId]
  );

  const activeAddonsPayload = useMemo(
    () =>
      Object.entries(selectedAddons)
        .filter(([, checked]) => checked)
        .map(([code]) => ({ code, quantity: 1 })),
    [selectedAddons]
  );

  // 2. Refresh live quote whenever route/mode/vehicle/currency/addons change
  useEffect(() => {
    let cancelled = false;
    setLiveQuote(null);

    if (!apiConnected) return;

    const timer = setTimeout(async () => {
      try {
        const q = await apiClient.getQuote({
          currency,
          mode,
          vehicleClass,
          pickup: hotelSession.pickupCoords,
          dropoff: destination.coords,
          addons: activeAddonsPayload,
          charterHours: mode === 'CHAUFFEUR_CHARTER' ? charterHours : undefined,
          flightNumber:
            destination.isAirport && flightNumber.trim()
              ? flightNumber.trim()
              : undefined,
          hotelId: hotelSession.hotelId.includes('-')
            ? hotelSession.hotelId
            : undefined,
        });
        if (!cancelled) {
          setLiveQuote(q);
        }
      } catch {
        // Keep local quote values as fallback
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    apiConnected,
    currency,
    mode,
    vehicleClass,
    hotelSession.pickupCoords,
    hotelSession.hotelId,
    destination.coords,
    destination.isAirport,
    activeAddonsPayload,
    charterHours,
    flightNumber,
  ]);

  // Cleanup socket on unmount
  useEffect(() => {
    return () => {
      socketHandleRef.current?.disconnect();
    };
  }, []);

  const fallbackBaseFareCents = useMemo(() => {
    if (mode === 'CHAUFFEUR_CHARTER') {
      const charterBaseUsd: Record<VehicleClass, { h8: number; h12: number }> = {
        COMFORT_SEDAN: { h8: 9500, h12: 13500 },
        VIP_LUXURY: { h8: 18500, h12: 25000 },
        FAMILY_VAN: { h8: 12500, h12: 17500 },
        ACCESSIBLE_VAN: { h8: 13500, h12: 18500 },
      };
      const usd =
        charterHours === 12
          ? charterBaseUsd[vehicleClass].h12
          : charterBaseUsd[vehicleClass].h8;
      return convertUsdCentsToCurrency(usd, currency);
    }
    return convertUsdCentsToCurrency(
      destination.fixedUsdCents[vehicleClass],
      currency
    );
  }, [mode, charterHours, vehicleClass, destination, currency]);

  const fallbackAddonsTotalCents = useMemo(() => {
    return ADDON_OPTIONS.reduce((sum, addon) => {
      if (!selectedAddons[addon.code]) return sum;
      return (
        sum + (currency === 'EUR' ? addon.priceEurCents : addon.priceUsdCents)
      );
    }, 0);
  }, [selectedAddons, currency]);

  const baseFareCents = liveQuote?.baseFareCents ?? fallbackBaseFareCents;
  const addonsTotalCents =
    liveQuote?.addonsTotalCents ?? fallbackAddonsTotalCents;
  const requiresCheckpointPermit =
    liveQuote?.requiresCheckpointPermit ?? destination.requiresPermit;
  const distanceKm = liveQuote?.estimatedDistanceKm ?? destination.distanceKm;
  const durationMin = liveQuote?.estimatedDurationMin ?? destination.durationMin;

  const recommendedMinCents =
    liveQuote?.recommendedMinCents ?? Math.round(baseFareCents * 0.8);
  const recommendedMaxCents =
    liveQuote?.recommendedMaxCents ?? Math.round(baseFareCents * 1.3);

  useEffect(() => {
    setProposedBidCents(Math.round((baseFareCents * 0.92) / 100) * 100);
  }, [baseFareCents]);

  // Offline preview simulation ONLY when live API/Socket is not connected
  useEffect(() => {
    if (apiConnected || !biddingActive || confirmedBooking) return;

    const timer1 = setTimeout(() => {
      setLiveBids((prev) => {
        if (prev.some((b) => b.bidId === 'bid_karim_01')) return prev;
        return [
          {
            bidId: 'bid_karim_01',
            driverId: 'drv_karim',
            driverName: 'Karim El-Masry',
            currency,
            offerAmountCents: proposedBidCents + 1000,
            etaMinutes: 7,
            driverRating: 4.96,
            completedTrips: 412,
            spokenLanguages: ['EN', 'DE', 'AR'],
            vehicleModel:
              vehicleClass === 'VIP_LUXURY'
                ? '2025 Mercedes-Benz E200'
                : '2024 Mercedes Vito Tourer',
            vehicleClass,
            vehiclePhotos: [
              'https://images.unsplash.com/photo-1617531653332-bd46c24f2068?auto=format&fit=crop&w=480&q=80',
            ],
            driverNote: 'Tourism Police cleared · Chilled water onboard',
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
          ...prev,
        ];
      });
    }, 850);

    const timer2 = setTimeout(() => {
      setLiveBids((prev) => {
        if (prev.some((b) => b.bidId === 'bid_tarek_02')) return prev;
        return [
          ...prev,
          {
            bidId: 'bid_tarek_02',
            driverId: 'drv_tarek',
            driverName: 'Tarek Mansour',
            currency,
            offerAmountCents: proposedBidCents,
            etaMinutes: 11,
            driverRating: 4.92,
            completedTrips: 289,
            spokenLanguages: ['EN', 'RU', 'IT', 'AR'],
            vehicleModel:
              vehicleClass === 'VIP_LUXURY'
                ? '2024 BMW 520i Luxury'
                : '2025 Hyundai Staria VIP',
            vehicleClass,
            vehiclePhotos: [
              'https://images.unsplash.com/photo-1555215695-3004980ad54e?auto=format&fit=crop&w=480&q=80',
            ],
            driverNote: 'Waiting near resort gate · Matches your fare',
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          },
        ];
      });
    }, 2000);

    return () => {
      clearTimeout(timer1);
      clearTimeout(timer2);
    };
  }, [
    apiConnected,
    biddingActive,
    confirmedBooking,
    currency,
    proposedBidCents,
    vehicleClass,
  ]);

  const toggleAddon = (code: string) => {
    setSelectedAddons((prev) => ({ ...prev, [code]: !prev[code] }));
  };

  const handleRequestOtp = async () => {
    if (!guestContact.trim()) return;
    setActionError(null);
    const channel = guestContact.includes('@') ? 'EMAIL' : 'WHATSAPP';
    try {
      const res = await apiClient.requestOtp({
        channel,
        destination: guestContact.trim(),
      });
      setOtpSentCode(res.devPreviewCode ?? 'sent');
    } catch (err) {
      setActionError((err as Error).message);
    }
  };

  const handleVerifyOtp = async () => {
    if (!guestContact.trim() || otpInput.trim().length !== 6) return;
    setActionError(null);
    const channel = guestContact.includes('@') ? 'EMAIL' : 'WHATSAPP';
    try {
      const verified = await apiClient.verifyOtp({
        channel,
        destination: guestContact.trim(),
        code: otpInput.trim(),
      });
      setAuthToken(verified.accessToken);
      setOtpVerified(true);
    } catch (err) {
      setActionError((err as Error).message);
    }
  };

  const handleConfirmFixedRide = async () => {
    setActionError(null);
    setSubmittingRide(true);

    try {
      if (apiConnected && authToken) {
        const created = await apiClient.createRide(authToken, {
          currency,
          mode: 'FIXED_TRANSFER',
          vehicleClass,
          pickupAddress: `${hotelSession.hotelName} · Main Gate`,
          pickup: hotelSession.pickupCoords,
          dropoffAddress: destination.label,
          dropoff: destination.coords,
          paymentMethod,
          flightNumber:
            destination.isAirport && flightNumber.trim()
              ? flightNumber.trim()
              : undefined,
          addons: activeAddonsPayload,
        });

        let stripeClientSecret: string | null = null;
        let paymentIntentId: string | null = null;
        if (paymentMethod === 'STRIPE_CARD') {
          const pi = await apiClient.createPaymentIntent(
            authToken,
            created.rideId
          );
          stripeClientSecret = pi.clientSecret;
          paymentIntentId = pi.paymentIntentId;
        }

        setActiveRideId(created.rideId);
        setConfirmedBooking({
          rideId: created.rideId,
          ref: created.bookingRef,
          totalCents: created.quote.totalEstimatedCents,
          paymentIntentId,
          stripeClientSecret,
          cardPaid: false,
        });
      } else {
        const previewRideId = `preview_${Date.now()}`;
        setActiveRideId(previewRideId);
        setConfirmedBooking({
          rideId: previewRideId,
          ref: `RS-${Math.floor(100000 + Math.random() * 900000)}`,
          totalCents: baseFareCents + addonsTotalCents,
        });
      }
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSubmittingRide(false);
    }
  };

  const handleStartBidding = async () => {
    setActionError(null);
    setLiveBids([]);
    setSubmittingRide(true);

    try {
      if (apiConnected && authToken) {
        const created = await apiClient.createRide(authToken, {
          currency,
          mode,
          vehicleClass,
          pickupAddress: `${hotelSession.hotelName} · Main Gate`,
          pickup: hotelSession.pickupCoords,
          dropoffAddress:
            mode === 'CHAUFFEUR_CHARTER'
              ? `${destination.label} (${charterHours}h Charter)`
              : destination.label,
          dropoff: destination.coords,
          paymentMethod,
          proposedFareCents: proposedBidCents,
          charterHours: mode === 'CHAUFFEUR_CHARTER' ? charterHours : undefined,
          addons: activeAddonsPayload,
        });

        setActiveRideId(created.rideId);
        setBiddingActive(true);

        socketHandleRef.current?.disconnect();
        socketHandleRef.current = connectRideSocket(
          authToken,
          created.rideId,
          {
            onBidReceived: (bid) => {
              setLiveBids((prev) =>
                prev.some((existing) => existing.bidId === bid.bidId)
                  ? prev
                  : [bid, ...prev]
              );
            },
            onRideLocked: (locked) => {
              setAcceptingBidId(null);
              setConfirmedBooking((prev) => ({
                rideId: locked.rideId,
                ref: created.bookingRef,
                totalCents: locked.agreedFareCents + addonsTotalCents,
                driverName: prev?.driverName ?? 'Assigned Chauffeur',
                vehicleModel: prev?.vehicleModel ?? vehicleClass,
              }));
            },
            onFlightAdjusted: (adj) => {
              setFlightNotice(
                `Flight ${adj.flightNumber} delayed +${adj.delayMinutes}m · Pickup updated automatically`
              );
            },
            onDriverLocation: (loc) => {
              setLiveDriverCoords({ lat: loc.lat, lng: loc.lng });
            },
          }
        );
      } else {
        setActiveRideId(`preview_bid_${Date.now()}`);
        setBiddingActive(true);
      }
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setSubmittingRide(false);
    }
  };

  const handleAcceptBid = async (bidId: string) => {
    setAcceptingBidId(bidId);
    setActionError(null);
    const winningBid = liveBids.find((b) => b.bidId === bidId);

    if (apiConnected && socketHandleRef.current) {
      const ack = await socketHandleRef.current.acceptBid(bidId);
      setAcceptingBidId(null);
      if (!ack.ok) {
        setActionError(ack.error ?? 'Could not lock driver bid.');
        return;
      }
      if (winningBid) {
        let stripeClientSecret: string | null = null;
        let paymentIntentId: string | null = null;
        if (paymentMethod === 'STRIPE_CARD' && authToken && activeRideId) {
          try {
            const pi = await apiClient.createPaymentIntent(
              authToken,
              activeRideId
            );
            stripeClientSecret = pi.clientSecret;
            paymentIntentId = pi.paymentIntentId;
          } catch {
            // Optional if Stripe secret not configured
          }
        }
        setConfirmedBooking({
          rideId: activeRideId ?? `ride_${bidId}`,
          ref: `RS-${Math.floor(100000 + Math.random() * 900000)}`,
          totalCents: winningBid.offerAmountCents + addonsTotalCents,
          driverName: winningBid.driverName,
          vehicleModel: winningBid.vehicleModel,
          paymentIntentId,
          stripeClientSecret,
          cardPaid: false,
        });
      }
      return;
    }

    setTimeout(() => {
      setAcceptingBidId(null);
      if (winningBid) {
        setConfirmedBooking({
          rideId: activeRideId ?? `preview_${bidId}`,
          ref: `RS-${Math.floor(100000 + Math.random() * 900000)}`,
          totalCents: winningBid.offerAmountCents + addonsTotalCents,
          driverName: winningBid.driverName,
          vehicleModel: winningBid.vehicleModel,
        });
      }
    }, 350);
  };

  const handleSosTrigger = async () => {
    if (!confirmedBooking) return;
    if (apiConnected && authToken && activeRideId) {
      try {
        const res = await apiClient.triggerSos(
          authToken,
          activeRideId,
          hotelSession.pickupCoords
        );
        setSosNotice(
          `SOS Alert #${res.incidentId.slice(0, 8)} sent to Hotel Security${
            res.hotelSecurityHotline ? ` (${res.hotelSecurityHotline})` : ''
          } & ${res.nearbyStandbyDriverIds.length} standby drivers.`
        );
        return;
      } catch (err) {
        setActionError((err as Error).message);
        return;
      }
    }
    setSosNotice(
      `Emergency alert dispatched to ${hotelSession.hotelName} security desk & corridor dispatchers.`
    );
  };

  const totalFixedCents = baseFareCents + addonsTotalCents;

  return (
    <div className="min-h-full bg-[#F7F6F2]">
      {/* Calm Mobile App Header */}
      <header className="sticky top-0 z-30 border-b border-[#E8E4DA] bg-white/95 px-4 py-3.5 backdrop-blur-md">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span
                className={`h-2 w-2 rounded-full ${
                  apiConnected ? 'bg-[#146C53]' : 'bg-amber-500'
                }`}
              />
              <span className="text-[11px] font-semibold text-[#146C53]">
                Room {hotelSession.roomNumber} ·{' '}
                {apiConnected ? 'Live API' : 'Offline Preview'}
              </span>
            </div>
            <h1 className="truncate text-sm font-bold text-[#13222B]">
              {hotelSession.hotelName}
            </h1>
          </div>

          <CurrencyToggle
            currency={currency}
            onChange={setCurrency}
            disabled={biddingActive || Boolean(confirmedBooking)}
          />
        </div>
      </header>

      <main className="space-y-4 px-4 py-4">
        {/* Trust Signal Pill */}
        <div className="flex items-center justify-between rounded-2xl bg-[#EDF7F3] px-3.5 py-2.5 text-[11px] font-medium text-[#146C53]">
          <span>✓ Official Hotel Partner · No Local SIM Needed</span>
          <span className="font-semibold">{currency} Only</span>
        </div>

        {actionError && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="font-semibold underline"
            >
              OK
            </button>
          </div>
        )}

        {flightNotice && (
          <div className="rounded-2xl border border-[#D4DFE5] bg-[#F1F6F9] px-3.5 py-2.5 text-xs font-medium text-[#0F2936]">
            ✈ {flightNotice}
          </div>
        )}

        {sosNotice && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900">
            {sosNotice}
          </div>
        )}

        {/* Confirmed Trip Sheet */}
        {confirmedBooking && (
          <section className="rounded-3xl border border-[#146C53]/30 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="rounded-full bg-[#EDF7F3] px-3 py-1 text-[11px] font-semibold text-[#146C53]">
                Confirmed · {confirmedBooking.ref}
              </span>
              <span className="text-lg font-bold text-[#0F2936]">
                {formatMoney(confirmedBooking.totalCents, currency)}
              </span>
            </div>
            <h2 className="mt-3 text-lg font-bold text-[#13222B]">
              {confirmedBooking.driverName
                ? `${confirmedBooking.driverName} is on the way`
                : 'Your private chauffeur is assigned'}
            </h2>
            <p className="mt-1 text-xs text-[#5A6B75]">
              {confirmedBooking.vehicleModel ?? vehicleClass.replace('_', ' ')} ·
              Pickup at {hotelSession.hotelName} Main Gate
            </p>
            {confirmedBooking.paymentIntentId && !confirmedBooking.cardPaid && (
              <div className="mt-3">
                <StripeCheckoutPanel
                  title="Complete Transfer Payment"
                  amountCents={confirmedBooking.totalCents}
                  currency={currency}
                  paymentIntentId={confirmedBooking.paymentIntentId}
                  clientSecret={confirmedBooking.stripeClientSecret ?? null}
                  onSuccess={() => {
                    setConfirmedBooking((prev) =>
                      prev ? { ...prev, cardPaid: true } : prev
                    );
                  }}
                />
              </div>
            )}
            {confirmedBooking.cardPaid && (
              <p className="mt-2 rounded-xl bg-[#EDF7F3] px-3 py-1.5 text-[11px] font-semibold text-[#146C53]">
                ✓ Card Payment Confirmed ({currency})
              </p>
            )}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleSosTrigger}
                className="rounded-2xl border border-rose-200 bg-rose-50 py-2.5 text-xs font-semibold text-rose-700"
              >
                SOS Rescue Alert
              </button>
              <button
                type="button"
                onClick={() => {
                  socketHandleRef.current?.disconnect();
                  setConfirmedBooking(null);
                  setBiddingActive(false);
                  setLiveBids([]);
                  setActiveRideId(null);
                  setSosNotice(null);
                }}
                className="rounded-2xl border border-[#E2DDD2] py-2.5 text-xs font-semibold text-[#0F2936] hover:bg-[#F7F6F2]"
              >
                Book another ride
              </button>
            </div>
          </section>
        )}

        {/* Mode Segmented Control */}
        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-[#ECE8DF] p-1">
          {[
            { id: 'FIXED_TRANSFER' as const, label: 'Fixed Rate' },
            { id: 'BIDDING_INTERCITY' as const, label: 'Make Offer' },
            { id: 'CHAUFFEUR_CHARTER' as const, label: 'Day Charter' },
          ].map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setBiddingActive(false);
                }}
                className={`rounded-xl py-2 text-xs font-semibold transition ${
                  active
                    ? 'bg-white text-[#0F2936] shadow-sm'
                    : 'text-[#5A6B75] hover:text-[#13222B]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Route Card */}
        <section className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-[0_2px_14px_rgba(15,41,54,0.03)]">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#146C53]" />
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7A8992]">
                  Pickup (Bound via Room QR)
                </div>
                <div className="truncate text-sm font-semibold text-[#13222B]">
                  {hotelSession.hotelName} · Main Gate
                </div>
              </div>
            </div>

            <div className="ml-1 h-3 border-l border-dashed border-[#D3CDC0]" />

            <div className="flex items-start gap-3">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm bg-[#0F2936]" />
              <div className="min-w-0 flex-1">
                {mode !== 'CHAUFFEUR_CHARTER' ? (
                  <>
                    <label
                      htmlFor="destination-select"
                      className="block text-[10px] font-semibold uppercase tracking-wider text-[#7A8992]"
                    >
                      Destination
                    </label>
                    <select
                      id="destination-select"
                      value={selectedDestId}
                      onChange={(e) => {
                        setSelectedDestId(e.target.value);
                        setBiddingActive(false);
                      }}
                      className="mt-0.5 w-full rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2.5 text-sm font-medium text-[#13222B] focus:border-[#0F2936] focus:outline-none"
                    >
                      {CORRIDOR_DESTINATIONS.map((dest) => (
                        <option key={dest.id} value={dest.id}>
                          {dest.label} · {dest.distanceKm} km (~{dest.durationMin}m)
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-[#7A8992]">
                      Private Sightseeing Charter
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      {([8, 12] as const).map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() => setCharterHours(hrs)}
                          className={`rounded-xl border px-3 py-2 text-left text-xs transition ${
                            charterHours === hrs
                              ? 'border-[#0F2936] bg-[#0F2936] text-white'
                              : 'border-[#E6E2D8] bg-[#FAF9F6] text-[#13222B]'
                          }`}
                        >
                          <div className="font-semibold">{hrs} Hours</div>
                          <div className="text-[10px] opacity-80">
                            {hrs === 8 ? 'Half/Full Tour' : 'Luxor / Aswan'}
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {destination.isAirport && mode === 'FIXED_TRANSFER' && (
              <div className="pt-1">
                <label
                  htmlFor="flight-number"
                  className="block text-[10px] font-semibold uppercase tracking-wider text-[#7A8992]"
                >
                  Flight Number (Auto-adjusts on delays)
                </label>
                <input
                  id="flight-number"
                  type="text"
                  value={flightNumber}
                  onChange={(e) => setFlightNumber(e.target.value)}
                  placeholder="e.g. LH 582"
                  className="mt-1 w-full rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-sm text-[#13222B] focus:border-[#0F2936] focus:outline-none"
                />
              </div>
            )}
          </div>
        </section>

        {/* Live Interactive Corridor Map */}
        <CorridorMapPreview
          pickupLabel={hotelSession.hotelName}
          dropoffLabel={destination.label}
          dropoffZoneCode={destination.zoneCode}
          distanceKm={distanceKm}
          durationMin={durationMin}
          requiresPermit={requiresCheckpointPermit}
          driverApproaching={Boolean(confirmedBooking)}
          pickupCoords={hotelSession.pickupCoords}
          dropoffCoords={destination.coords}
          driverCoords={liveDriverCoords}
        />

        {/* Horizontal Mobile Vehicle Selector */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
              Choose Vehicle
            </h2>
            <span className="text-[11px] text-[#6E7D86]">Swipe →</span>
          </div>

          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {VEHICLE_CLASSES.map((vc) => {
              const selected = vehicleClass === vc.id;
              const classPrice = convertUsdCentsToCurrency(
                mode === 'CHAUFFEUR_CHARTER'
                  ? vc.id === 'VIP_LUXURY'
                    ? charterHours === 12
                      ? 25000
                      : 18500
                    : vc.id === 'FAMILY_VAN'
                    ? charterHours === 12
                      ? 17500
                      : 12500
                    : vc.id === 'ACCESSIBLE_VAN'
                    ? charterHours === 12
                      ? 18500
                      : 13500
                    : charterHours === 12
                    ? 13500
                    : 9500
                  : destination.fixedUsdCents[vc.id],
                currency
              );

              return (
                <button
                  key={vc.id}
                  type="button"
                  onClick={() => {
                    setVehicleClass(vc.id);
                    setBiddingActive(false);
                  }}
                  className={`w-40 shrink-0 rounded-2xl border p-3 text-left transition ${
                    selected
                      ? 'border-[#0F2936] bg-[#0F2936] text-white shadow-sm'
                      : 'border-[#E6E2D8] bg-white text-[#13222B]'
                  }`}
                >
                  <div className="text-xs font-bold">{vc.title}</div>
                  <div
                    className={`mt-0.5 text-[11px] ${
                      selected ? 'text-slate-200' : 'text-[#6E7D86]'
                    }`}
                  >
                    {vc.subtitle}
                  </div>
                  <div className="mt-3 text-base font-bold">
                    {formatMoney(classPrice, currency)}
                  </div>
                  <div
                    className={`mt-0.5 text-[10px] ${
                      selected ? 'text-slate-300' : 'text-[#7A8992]'
                    }`}
                  >
                    {vc.capacity}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Compact Add-On Chips */}
        <section className="rounded-3xl border border-[#E6E2D8] bg-white p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
            Optional Comfort Add-Ons
          </h2>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {ADDON_OPTIONS.map((addon) => {
              const active = Boolean(selectedAddons[addon.code]);
              const priceCents =
                currency === 'EUR' ? addon.priceEurCents : addon.priceUsdCents;
              return (
                <button
                  key={addon.code}
                  type="button"
                  onClick={() => toggleAddon(addon.code)}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-[#0F2936] bg-[#0F2936] text-white'
                      : 'border-[#E2DDD2] bg-[#FAF9F6] text-[#354650]'
                  }`}
                >
                  {active ? '✓ ' : '+ '}
                  {addon.name} ({formatMoney(priceCents, currency)})
                </button>
              );
            })}
          </div>
        </section>

        {/* Encrypted Desert Checkpoint Permit Vault */}
        {requiresCheckpointPermit && (
          <PassportVaultSheet
            rideId={activeRideId}
            authToken={apiConnected ? authToken : null}
            highwayCorridor={destination.corridor}
            onUploaded={(id) => setPermitId(id)}
          />
        )}
        {permitId && (
          <div className="rounded-2xl bg-[#EDF7F3] px-3.5 py-2 text-[11px] font-medium text-[#146C53]">
            ✓ Permit Reference Ready: {permitId.slice(0, 12)} (Auto-purged 24h post-ride)
          </div>
        )}

        {/* Payment Method & Optional Email/WhatsApp OTP */}
        <section className="space-y-3 rounded-3xl border border-[#E6E2D8] bg-white p-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
            Payment Method
          </h2>
          <div className="grid grid-cols-3 gap-2">
            {[
              ...(hotelSession.allowRoomFolioCharge
                ? [
                    {
                      id: 'HOTEL_ROOM_FOLIO' as const,
                      label: `Room ${hotelSession.roomNumber}`,
                    },
                  ]
                : []),
              { id: 'STRIPE_CARD' as const, label: 'Apple Pay / Card' },
              { id: 'CASH_DRIVER' as const, label: `Cash ${currency}` },
            ].map((pm) => {
              const active = paymentMethod === pm.id;
              return (
                <button
                  key={pm.id}
                  type="button"
                  onClick={() => setPaymentMethod(pm.id)}
                  className={`rounded-2xl border py-2.5 text-center text-xs font-semibold transition ${
                    active
                      ? 'border-[#0F2936] bg-[#0F2936] text-white'
                      : 'border-[#E6E2D8] bg-[#FAF9F6] text-[#354650]'
                  }`}
                >
                  {pm.label}
                </button>
              );
            })}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={guestContact}
              onChange={(e) => {
                setGuestContact(e.target.value);
                setOtpVerified(false);
              }}
              placeholder="Receipt Email or WhatsApp (no local SIM needed)"
              className="min-w-0 flex-1 rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-xs text-[#13222B] placeholder:text-[#8A979F] focus:border-[#0F2936] focus:outline-none"
            />
            {apiConnected && guestContact.trim().length >= 5 && !otpVerified && (
              <button
                type="button"
                onClick={handleRequestOtp}
                className="shrink-0 rounded-xl border border-[#E6E2D8] bg-white px-3 py-2 text-[11px] font-semibold text-[#0F2936]"
              >
                Verify
              </button>
            )}
          </div>

          {otpSentCode && !otpVerified && (
            <div className="flex items-center gap-2 rounded-2xl bg-[#F6F5F0] p-2.5">
              <input
                type="text"
                maxLength={6}
                value={otpInput}
                onChange={(e) => setOtpInput(e.target.value)}
                placeholder={
                  otpSentCode !== 'sent'
                    ? `6-digit OTP (dev: ${otpSentCode})`
                    : 'Enter 6-digit OTP'
                }
                className="min-w-0 flex-1 rounded-xl border border-[#E6E2D8] bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleVerifyOtp}
                className="rounded-xl bg-[#146C53] px-3 py-1.5 text-xs font-semibold text-white"
              >
                Confirm
              </button>
            </div>
          )}

          {otpVerified && (
            <div className="text-[11px] font-medium text-[#146C53]">
              ✓ Guest receipt contact verified
            </div>
          )}
        </section>

        {/* Action Card: Fixed Checkout or Make an Offer */}
        <section className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm">
          {mode === 'FIXED_TRANSFER' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs text-[#6E7D86]">Guaranteed Fixed Fare</div>
                  <div className="text-2xl font-bold text-[#0F2936]">
                    {formatMoney(totalFixedCents, currency)}
                  </div>
                </div>
                <span className="rounded-full bg-[#EDF7F3] px-2.5 py-1 text-[11px] font-semibold text-[#146C53]">
                  All Taxes Included
                </span>
              </div>

              <button
                type="button"
                disabled={submittingRide}
                onClick={handleConfirmFixedRide}
                className="w-full rounded-2xl bg-[#0F2936] py-3.5 text-sm font-semibold text-white transition hover:bg-[#173B4D] active:scale-[0.99] disabled:opacity-50"
              >
                {submittingRide ? 'Booking...' : 'Confirm Private Transfer'}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#13222B]">Your Proposed Fare</span>
                <span className="text-[#6E7D86]">
                  Guide: {formatMoney(recommendedMinCents, currency)} –{' '}
                  {formatMoney(recommendedMaxCents, currency)}
                </span>
              </div>

              <div className="flex items-center justify-between rounded-2xl bg-[#F6F5F0] p-2.5">
                <button
                  type="button"
                  onClick={() =>
                    setProposedBidCents((v) =>
                      Math.max(recommendedMinCents, v - 500)
                    )
                  }
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-lg font-bold text-[#0F2936] shadow-sm"
                >
                  −
                </button>
                <div className="text-center">
                  <div className="text-2xl font-bold text-[#0F2936]">
                    {formatMoney(proposedBidCents, currency)}
                  </div>
                  <div className="text-[11px] text-[#6E7D86]">
                    +{formatMoney(addonsTotalCents, currency)} add-ons
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setProposedBidCents((v) =>
                      Math.min(recommendedMaxCents, v + 500)
                    )
                  }
                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-lg font-bold text-[#0F2936] shadow-sm"
                >
                  +
                </button>
              </div>

              <button
                type="button"
                disabled={submittingRide}
                onClick={handleStartBidding}
                className="w-full rounded-2xl bg-[#0F2936] py-3.5 text-sm font-semibold text-white transition hover:bg-[#173B4D] disabled:opacity-50"
              >
                {submittingRide
                  ? 'Opening Room...'
                  : biddingActive
                  ? 'Receiving Live Driver Offers...'
                  : 'Request Verified Chauffeur Offers'}
              </button>
            </div>
          )}
        </section>

        {/* Live Driver Offers */}
        {mode !== 'FIXED_TRANSFER' && biddingActive && (
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="flex items-center gap-2 text-xs font-semibold text-[#0F2936]">
                <span className="h-2 w-2 animate-pulse rounded-full bg-[#146C53]" />
                Verified Driver Offers ({liveBids.length})
              </span>
              <span className="text-[11px] text-[#6E7D86]">Tap to lock ride</span>
            </div>

            {liveBids.length === 0 ? (
              <div className="rounded-3xl border border-dashed border-[#D6D0C4] bg-white p-6 text-center text-xs text-[#6E7D86]">
                Notifying Tourism-Police-cleared chauffeurs nearby...
              </div>
            ) : (
              liveBids.map((bid) => (
                <LiveBidCard
                  key={bid.bidId}
                  bid={bid}
                  activeCurrency={currency}
                  isAccepting={acceptingBidId === bid.bidId}
                  isAccepted={Boolean(
                    confirmedBooking?.driverName === bid.driverName
                  )}
                  disabled={Boolean(confirmedBooking)}
                  onAccept={handleAcceptBid}
                />
              ))
            )}
          </section>
        )}
      </main>
    </div>
  );
}
