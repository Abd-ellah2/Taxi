'use client';

import React, { useEffect, useRef, useState } from 'react';
import { apiClient } from '../../lib/api-client';
import {
  getStoredAuthToken,
  getStoredAuthUser,
  saveAuthSession,
} from '../../lib/auth-storage';
import {
  clearOfflineOutbox,
  enqueueOfflineEvent,
  readOfflineOutbox,
  type OfflineQueueEvent,
} from '../../lib/driver-offline-queue';
import {
  connectDriverSocket,
  type IncomingDriverBidRequest,
} from '../../lib/socket-client';
import { formatMoney, type SupportedCurrency } from '../../types/booking';

interface DriverOfferCard extends IncomingDriverBidRequest {
  submittedOfferCents?: number;
  accepted?: boolean;
}

const INITIAL_REQUESTS: DriverOfferCard[] = [
  {
    rideId: 'rd_luxor_01',
    bookingRef: 'RS-991042',
    pickupAddress: 'The Oberoi Sahl Hasheesh (Room 402)',
    dropoffAddress: 'Sahl Hasheesh → Luxor East Bank (12h)',
    currency: 'EUR',
    vehicleClass: 'VIP_LUXURY',
    proposedFareCents: 24500,
    recommendedMinCents: 22000,
    recommendedMaxCents: 34000,
    requiresCheckpointPermit: true,
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  },
  {
    rideId: 'rd_aswan_02',
    bookingRef: 'RS-991088',
    pickupAddress: 'Sofitel Winter Palace Luxor (Room 214)',
    dropoffAddress: 'Luxor → Aswan via Edfu & Kom Ombo',
    currency: 'USD',
    vehicleClass: 'FAMILY_VAN',
    proposedFareCents: 19000,
    recommendedMinCents: 16500,
    recommendedMaxCents: 26000,
    requiresCheckpointPermit: true,
    expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
  },
];

function extractDriverIdFromJwt(token: string): string | null {
  try {
    const [, payloadB64] = token.split('.');
    if (!payloadB64) return null;
    const decoded = JSON.parse(
      atob(payloadB64.replace(/-/g, '+').replace(/_/g, '/'))
    ) as { driverId?: string };
    return decoded.driverId ?? null;
  } catch {
    return null;
  }
}

export default function ChauffeurCockpitPage() {
  const [driverToken, setDriverToken] = useState<string | null>(null);
  const [driverId, setDriverId] = useState<string | null>(null);
  const [driverPhoneOrEmail, setDriverPhoneOrEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpPreview, setOtpPreview] = useState<string | null>(null);

  const [requests, setRequests] = useState<DriverOfferCard[]>(INITIAL_REQUESTS);
  const [counterOfferInput, setCounterOfferInput] = useState<
    Record<string, number>
  >({
    rd_luxor_01: 26000,
    rd_aswan_02: 20500,
  });

  const [isDeadZoneOffline, setIsDeadZoneOffline] = useState(false);
  const [seqCounter, setSeqCounter] = useState(104);
  const [outbox, setOutbox] = useState<OfflineQueueEvent[]>([]);
  const [syncedCount, setSyncedCount] = useState(103);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const [guestLang, setGuestLang] = useState<'DE' | 'EN' | 'RU'>('DE');
  const [lastTranslatedMsg, setLastTranslatedMsg] = useState<string | null>(
    null
  );
  const [driverWallet, setDriverWallet] = useState<{
    name: string;
    usdCents: number;
    eurCents: number;
  }>({ name: 'Karim El-Masry', usdCents: 18500, eurCents: 14200 });

  const socketRef = useRef<ReturnType<typeof connectDriverSocket> | null>(null);

  // Restore persisted IndexedDB offline outbox + unified driver JWT on mount
  useEffect(() => {
    readOfflineOutbox().then((rows) => {
      if (rows.length > 0) {
        setOutbox(rows);
        const maxSeq = Math.max(...rows.map((r) => r.seqNumber));
        setSeqCounter(Math.max(104, maxSeq));
      }
    });

    const syncDriverAuth = () => {
      const saved = getStoredAuthToken();
      const user = getStoredAuthUser();
      if (saved && user && (user.role === 'DRIVER' || user.role === 'PLATFORM_ADMIN')) {
        setDriverToken(saved);
        setDriverId(user.driverId ?? extractDriverIdFromJwt(saved));
      } else {
        setDriverToken(null);
        setDriverId(null);
      }
    };

    syncDriverAuth();
    window.addEventListener('safaar:auth_changed', syncDriverAuth);
    return () => window.removeEventListener('safaar:auth_changed', syncDriverAuth);
  }, []);

  // Connect Driver Socket.io when authenticated & LTE is online
  useEffect(() => {
    if (!driverToken) return;
    apiClient
      .getDriverMe(driverToken)
      .then((res) => {
        setDriverWallet({
          name: res.driver.user.fullName,
          usdCents: res.driver.walletUsdCents,
          eurCents: res.driver.walletEurCents,
        });
      })
      .catch(() => undefined);

    if (isDeadZoneOffline) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      return;
    }

    const client = connectDriverSocket(driverToken, {
      onNewRequest: (req) => {
        setRequests((prev) =>
          prev.some((r) => r.rideId === req.rideId) ? prev : [req, ...prev]
        );
        setCounterOfferInput((p) => ({
          ...p,
          [req.rideId]: req.proposedFareCents,
        }));
      },
      onBidAccepted: (won) => {
        setRequests((prev) =>
          prev.map((r) =>
            r.rideId === won.rideId
              ? { ...r, accepted: true, submittedOfferCents: won.agreedFareCents }
              : r
          )
        );
        setSyncNotice(
          `Ride locked at ${formatMoney(won.agreedFareCents, won.currency)}!`
        );
      },
      onSosAlert: (sos) => {
        setSyncNotice(
          `SOS Rescue Alert near ${sos.bookingRef} (${sos.lat.toFixed(3)}, ${sos.lng.toFixed(3)})`
        );
      },
    });
    socketRef.current = client;

    return () => {
      client.disconnect();
    };
  }, [driverToken, isDeadZoneOffline]);

  const handleRequestDriverOtp = async () => {
    if (!driverPhoneOrEmail.trim()) return;
    try {
      const res = await apiClient.requestOtp({
        channel: driverPhoneOrEmail.includes('@') ? 'EMAIL' : 'WHATSAPP',
        destination: driverPhoneOrEmail.trim(),
      });
      setOtpPreview(res.devPreviewCode ?? 'sent');
    } catch (err) {
      setSyncNotice((err as Error).message);
    }
  };

  const handleVerifyDriverOtp = async () => {
    if (!driverPhoneOrEmail.trim() || otpCode.trim().length !== 6) return;
    try {
      const res = await apiClient.verifyOtp({
        channel: driverPhoneOrEmail.includes('@') ? 'EMAIL' : 'WHATSAPP',
        destination: driverPhoneOrEmail.trim(),
        code: otpCode.trim(),
      });
      apiClient.setToken(res.accessToken);
      const savedUser = saveAuthSession(res.accessToken, {
        ...res.user,
        userId: res.userId,
        email: res.user?.email ?? (driverPhoneOrEmail.includes('@') ? driverPhoneOrEmail.trim() : null),
      });
      if (savedUser.role !== 'DRIVER' && savedUser.role !== 'PLATFORM_ADMIN') {
        setSyncNotice(`Account role is ${savedUser.role}. Driver profile required.`);
        return;
      }
      setDriverToken(res.accessToken);
      setDriverId(savedUser.driverId ?? extractDriverIdFromJwt(res.accessToken));
      setOtpPreview(null);
    } catch (err) {
      setSyncNotice((err as Error).message);
    }
  };

  const handleSubmitCounterOffer = async (req: DriverOfferCard) => {
    const offer = counterOfferInput[req.rideId] ?? req.proposedFareCents;

    if (socketRef.current && req.rideId.includes('-')) {
      const ack = await socketRef.current.submitBid({
        rideId: req.rideId,
        currency: req.currency,
        offerAmountCents: offer,
        etaMinutes: 8,
        driverNote: 'Tourism Police cleared · Chilled water onboard',
      });
      if (!ack.ok) {
        setSyncNotice(ack.error ?? 'Failed to send offer.');
        return;
      }
    }

    setRequests((prev) =>
      prev.map((r) =>
        r.rideId === req.rideId ? { ...r, submittedOfferCents: offer } : r
      )
    );
  };

  const recordTelemetryEvent = async (
    eventType: 'GPS_BREADCRUMB' | 'STATUS_TRANSITION'
  ) => {
    const nextSeq = seqCounter + 1;
    setSeqCounter(nextSeq);

    const event: OfflineQueueEvent = {
      clientEventId: `drv_${Date.now()}_${nextSeq}`,
      seqNumber: nextSeq,
      eventType,
      lat: 26.21 + (nextSeq % 25) * 0.004,
      lng: 33.42 - (nextSeq % 25) * 0.005,
      corridorLabel: 'Safaga–Qena Desert Highway',
      offlineQueued: isDeadZoneOffline,
      recordedAtIso: new Date().toISOString(),
      ...(eventType === 'STATUS_TRANSITION'
        ? { payload: { newStatus: 'IN_PROGRESS' as const } }
        : {}),
    };

    if (isDeadZoneOffline || !driverToken || !driverId) {
      await enqueueOfflineEvent(event);
      setOutbox((prev) => [...prev, event]);
      return;
    }

    try {
      await apiClient.syncDriverTelemetry(driverToken, driverId, [event]);
      setSyncedCount((c) => c + 1);
    } catch {
      await enqueueOfflineEvent({ ...event, offlineQueued: true });
      setOutbox((prev) => [...prev, { ...event, offlineQueued: true }]);
    }
  };

  const handleSyncOutbox = async () => {
    setIsDeadZoneOffline(false);
    if (outbox.length === 0) return;

    if (driverToken && driverId) {
      try {
        const res = await apiClient.syncDriverTelemetry(
          driverToken,
          driverId,
          outbox
        );
        const syncedIds = [...res.acceptedIds, ...res.skippedDuplicateIds];
        await clearOfflineOutbox(syncedIds);
        setSyncedCount((c) => c + res.acceptedIds.length);
        setOutbox((prev) =>
          prev.filter((ev) => !syncedIds.includes(ev.clientEventId))
        );
        setSyncNotice(
          `Synced ${res.acceptedIds.length} desert highway events (${res.skippedDuplicateIds.length} deduped).`
        );
        return;
      } catch (err) {
        setSyncNotice((err as Error).message);
        return;
      }
    }

    const ids = outbox.map((e) => e.clientEventId);
    await clearOfflineOutbox(ids);
    setSyncedCount((c) => c + outbox.length);
    setOutbox([]);
  };

  const sendPhrase = (key: 'AT_GATE' | 'CHECKPOINT') => {
    const map = {
      AT_GATE: {
        DE: 'AR → DE: "Ich warte am Haupteingang des Hotels."',
        EN: 'AR → EN: "I am waiting at the hotel main security gate."',
        RU: 'AR → RU: "Я ожидаю у главного входа в отель."',
      },
      CHECKPOINT: {
        DE: 'AR → DE: "Bitte halten Sie Ihre Reisepässe bereit."',
        EN: 'AR → EN: "Please keep your passports ready for the checkpoint."',
        RU: 'AR → RU: "Пожалуйста, подготовьте паспорта для КПП."',
      },
    };
    setLastTranslatedMsg(map[key][guestLang]);
  };

  return (
    <div className="min-h-full bg-[#F7F6F2]">
      <header className="sticky top-0 z-30 border-b border-[#E8E4DA] bg-white/95 px-4 py-3.5 backdrop-blur-md">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[11px] font-semibold text-[#146C53]">
              ● {driverToken && driverId ? 'Live Socket Connected' : 'Police Cleared Chauffeur'}
            </div>
            <h1 className="text-base font-bold text-[#13222B]">
              {driverWallet.name}
            </h1>
          </div>
          <div className="flex gap-1.5 text-xs font-bold">
            <span className="rounded-full bg-[#EDF7F3] px-2.5 py-1 text-[#146C53]">
              {formatMoney(driverWallet.usdCents, 'USD')}
            </span>
            <span className="rounded-full bg-[#F2EFE9] px-2.5 py-1 text-[#0F2936]">
              {formatMoney(driverWallet.eurCents, 'EUR')}
            </span>
          </div>
        </div>
      </header>

      <main className="space-y-4 px-4 py-4">
        {!driverToken && (
          <section className="space-y-2 rounded-3xl border border-[#DCE5EA] bg-[#F1F6F9] p-3.5">
            <div className="text-xs font-semibold text-[#0F2936]">
              Driver Live Dispatch OTP Sign-In
            </div>
            <div className="flex gap-2">
              <input
                value={driverPhoneOrEmail}
                onChange={(e) => setDriverPhoneOrEmail(e.target.value)}
                placeholder="driver@redseamobility.example.com"
                className="min-w-0 flex-1 rounded-xl border border-[#D4DFE5] bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={handleRequestDriverOtp}
                className="rounded-xl bg-[#0F2936] px-3 py-1.5 text-xs font-semibold text-white"
              >
                OTP
              </button>
            </div>
            {otpPreview && (
              <div className="flex gap-2">
                <input
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  maxLength={6}
                  placeholder={`Code (${otpPreview})`}
                  className="min-w-0 flex-1 rounded-xl border border-[#D4DFE5] bg-white px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={handleVerifyDriverOtp}
                  className="rounded-xl bg-[#146C53] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Connect
                </button>
              </div>
            )}
          </section>
        )}

        {syncNotice && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-[#EDF7F3] px-3.5 py-2.5 text-xs font-medium text-[#146C53]">
            <span>{syncNotice}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="font-semibold underline"
            >
              OK
            </button>
          </div>
        )}

        {/* Desert Highway IndexedDB Offline Outbox */}
        <section className="space-y-3 rounded-3xl border border-[#E6E2D8] bg-white p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
              Desert Highway Sync
            </h2>
            <button
              type="button"
              onClick={() => setIsDeadZoneOffline((v) => !v)}
              className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                isDeadZoneOffline
                  ? 'bg-amber-100 text-amber-900'
                  : 'bg-[#EDF7F3] text-[#146C53]'
              }`}
            >
              {isDeadZoneOffline ? 'Offline (Dead Zone)' : 'LTE Online'}
            </button>
          </div>

          <p className="text-xs text-[#5A6B75]">
            Synced: <strong className="text-[#13222B]">{syncedCount}</strong> ·
            IndexedDB Queue:{' '}
            <strong className="text-[#0F2936]">{outbox.length}</strong>
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => recordTelemetryEvent('GPS_BREADCRUMB')}
              className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] py-2 text-xs font-medium text-[#13222B]"
            >
              + GPS Point
            </button>
            <button
              type="button"
              onClick={() => recordTelemetryEvent('STATUS_TRANSITION')}
              className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] py-2 text-xs font-medium text-[#13222B]"
            >
              + Checkpoint
            </button>
          </div>

          {outbox.length > 0 && (
            <button
              type="button"
              onClick={handleSyncOutbox}
              className="w-full rounded-2xl bg-[#146C53] py-2.5 text-xs font-semibold text-white"
            >
              Restore LTE &amp; Sync ({outbox.length} persisted events)
            </button>
          )}
        </section>

        {/* Incoming Mode B Requests */}
        <section className="space-y-3">
          <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
            Nearby Intercity Requests
          </h2>
          {requests.map((req) => {
            const offerVal =
              counterOfferInput[req.rideId] ?? req.proposedFareCents;
            return (
              <div
                key={req.rideId}
                className="space-y-3 rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-[0_2px_12px_rgba(15,41,54,0.03)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold text-[#146C53]">
                      {req.bookingRef} ·{' '}
                      {req.requiresCheckpointPermit ? 'Permit Required' : 'Local'}
                    </span>
                    <h3 className="mt-0.5 text-sm font-bold text-[#13222B]">
                      {req.dropoffAddress}
                    </h3>
                    <p className="text-xs text-[#5A6B75]">
                      {req.pickupAddress}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-[#7A8992]">Guest Bid</div>
                    <div className="text-base font-bold text-[#0F2936]">
                      {formatMoney(req.proposedFareCents, req.currency)}
                    </div>
                  </div>
                </div>

                {req.accepted ? (
                  <div className="rounded-2xl bg-[#146C53] px-3 py-2 text-xs font-semibold text-white">
                    ✓ Guest Accepted · Dispatch Confirmed ({formatMoney(offerVal, req.currency)})
                  </div>
                ) : req.submittedOfferCents ? (
                  <div className="rounded-2xl bg-[#EDF7F3] px-3 py-2 text-xs font-medium text-[#146C53]">
                    ✓ Offer of{' '}
                    {formatMoney(req.submittedOfferCents, req.currency)} sent to
                    guest
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 border-t border-[#F0EDE6] pt-3">
                    <div className="flex items-center gap-2 rounded-xl bg-[#F6F5F0] p-1">
                      <button
                        type="button"
                        onClick={() =>
                          setCounterOfferInput((p) => ({
                            ...p,
                            [req.rideId]: Math.max(
                              req.recommendedMinCents,
                              offerVal - 500
                            ),
                          }))
                        }
                        className="h-8 w-8 rounded-lg bg-white text-sm font-bold text-[#0F2936]"
                      >
                        −
                      </button>
                      <span className="min-w-[64px] text-center text-sm font-bold text-[#0F2936]">
                        {formatMoney(offerVal, req.currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setCounterOfferInput((p) => ({
                            ...p,
                            [req.rideId]: Math.min(
                              req.recommendedMaxCents,
                              offerVal + 500
                            ),
                          }))
                        }
                        className="h-8 w-8 rounded-lg bg-white text-sm font-bold text-[#0F2936]"
                      >
                        +
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSubmitCounterOffer(req)}
                      className="rounded-2xl bg-[#0F2936] px-4 py-2.5 text-xs font-semibold text-white"
                    >
                      Send Offer
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </section>

        {/* Auto-Translated Chat */}
        <section className="space-y-2.5 rounded-3xl border border-[#E6E2D8] bg-white p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6E7D86]">
              Quick Auto-Translate
            </h2>
            <select
              aria-label="Guest language"
              value={guestLang}
              onChange={(e) => setGuestLang(e.target.value as 'DE' | 'EN' | 'RU')}
              className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium"
            >
              <option value="DE">German (DE)</option>
              <option value="EN">English (EN)</option>
              <option value="RU">Russian (RU)</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => sendPhrase('AT_GATE')}
              className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] py-2 text-xs font-medium text-[#13222B]"
            >
              أنا عند البوابة
            </button>
            <button
              type="button"
              onClick={() => sendPhrase('CHECKPOINT')}
              className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] py-2 text-xs font-medium text-[#13222B]"
            >
              تجهيز الجوازات
            </button>
          </div>
          {lastTranslatedMsg && (
            <div className="rounded-2xl bg-[#EDF7F3] px-3 py-2 text-xs font-medium text-[#146C53]">
              {lastTranslatedMsg}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
