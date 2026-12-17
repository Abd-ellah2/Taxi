'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiClient } from '../../lib/api-client';
import {
  clearAuthSession,
  getStoredAuthToken,
  getStoredAuthUser,
  saveAuthSession,
} from '../../lib/auth-storage';
import { useTranslation } from '../../lib/i18n';
import { StripeCheckoutPanel } from '../../components/StripeCheckoutPanel';
import { CorridorMapPreview } from '../../components/CorridorMapPreview';
import { connectRideSocket } from '../../lib/socket-client';
import type { BookingRecord, ChatChannel, ChatMessage, GeoCoords, SupportedCurrency } from '../../types/booking';
import { formatMoney } from '../../types/booking';

export default function MyBookingsPage() {
  const { t } = useTranslation();
  const [token, setToken] = useState<string>('');
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedRide, setSelectedRide] = useState<BookingRecord | null>(null);
  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string | null>(null);
  const [channelMessages, setChannelMessages] = useState<ChatMessage[]>([]);
  const [messageInput, setMessageInput] = useState<string>('');
  const [emailInput, setEmailInput] = useState<string>('');
  const [otpSent, setOtpSent] = useState<boolean>(false);
  const [devOtp, setDevOtp] = useState<string>('');
  const [otpCode, setOtpCode] = useState<string>('');
  const [statusText, setStatusText] = useState<string>('');
  const [activeCheckout, setActiveCheckout] = useState<{
    rideId: string;
    bookingRef: string;
    stage: 'DEPOSIT' | 'REMAINDER';
    amountCents: number;
    currency: SupportedCurrency;
    paymentIntentId: string;
    clientSecret: string | null;
  } | null>(null);
  const [trackingRide, setTrackingRide] = useState<{
    ride: BookingRecord;
    pickupCoords: GeoCoords;
    dropoffCoords: GeoCoords;
    driverCoords: GeoCoords | null;
    updatedAt: string | null;
    manifest: {
      driverName: string | null;
      tourismLicenseNumber: string | null;
      vehiclePlate: string | null;
      permits: Array<{
        id: string;
        highwayCorridor: string;
        passengerFullName: string;
        nationality: string;
        passportHashPrefix: string;
        status: string;
      }>;
    } | null;
  } | null>(null);

  useEffect(() => {
    const syncAuth = () => {
      const savedToken = getStoredAuthToken();
      if (savedToken) {
        setToken(savedToken);
        loadBookings(savedToken);
      } else {
        setToken('');
        setBookings([]);
        setLoading(false);
      }
    };

    syncAuth();
    window.addEventListener('safaar:auth_changed', syncAuth);
    return () => window.removeEventListener('safaar:auth_changed', syncAuth);
  }, []);

  const loadBookings = async (authToken: string) => {
    try {
      setLoading(true);
      const res = await apiClient.getMyBookings(authToken);
      setBookings(res.bookings);
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    if (!emailInput.trim()) return;
    try {
      setLoading(true);
      const res = await apiClient.requestOtp({ channel: 'EMAIL', destination: emailInput.trim() });
      setOtpSent(true);
      if (res.devPreviewCode) setDevOtp(res.devPreviewCode);
      setStatusText('OTP sent to your email.');
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    const code = otpCode || devOtp;
    if (!code) return;
    try {
      setLoading(true);
      const res = await apiClient.verifyOtp({ channel: 'EMAIL', destination: emailInput.trim(), code });
      apiClient.setToken(res.accessToken);
      saveAuthSession(res.accessToken, {
        ...res.user,
        userId: res.userId,
        email: res.user?.email ?? emailInput.trim(),
      });
      setToken(res.accessToken);
      loadBookings(res.accessToken);
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenLiveTracking = async (ride: BookingRecord) => {
    try {
      setStatusText('');
      const [locRes, manifestRes] = await Promise.allSettled([
        apiClient.getRideLocation(ride.id, token),
        apiClient.getRidePermitManifest(ride.id, token),
      ]);
      const loc =
        locRes.status === 'fulfilled'
          ? locRes.value
          : {
              pickupCoords: { lat: 27.0406, lng: 33.8889 },
              dropoffCoords: { lat: 27.1783, lng: 33.7994 },
              driverLocation: null,
            };
      setTrackingRide({
        ride,
        pickupCoords: loc.pickupCoords,
        dropoffCoords: loc.dropoffCoords,
        driverCoords: loc.driverLocation
          ? { lat: loc.driverLocation.lat, lng: loc.driverLocation.lng }
          : null,
        updatedAt: loc.driverLocation?.updatedAt ?? null,
        manifest:
          manifestRes.status === 'fulfilled' ? manifestRes.value : null,
      });
    } catch (err) {
      setStatusText((err as Error).message);
    }
  };

  useEffect(() => {
    if (!trackingRide || !token) return;
    const handle = connectRideSocket(token, trackingRide.ride.id, {
      onDriverLocation: (loc) => {
        setTrackingRide((prev) =>
          prev && prev.ride.id === loc.rideId
            ? {
                ...prev,
                driverCoords: { lat: loc.lat, lng: loc.lng },
                updatedAt: loc.recordedAtIso,
              }
            : prev
        );
      },
    });
    return () => handle.disconnect();
  }, [trackingRide?.ride.id, token]);

  const handleOpenChat = async (ride: BookingRecord) => {
    setSelectedRide(ride);
    try {
      const chRes = await apiClient.getRideChannels(ride.id, token);
      setChannels(chRes.channels);
      if (chRes.channels.length > 0) {
        const firstChan = chRes.channels[0];
        setActiveChannelId(firstChan.id);
        const msgRes = await apiClient.getChannelMessages(firstChan.id, token);
        setChannelMessages(msgRes.messages);
      }
    } catch (err) {
      setStatusText((err as Error).message);
    }
  };

  const handleSelectChannel = async (channelId: string) => {
    setActiveChannelId(channelId);
    try {
      const msgRes = await apiClient.getChannelMessages(channelId, token);
      setChannelMessages(msgRes.messages);
    } catch (err) {
      setStatusText((err as Error).message);
    }
  };

  const handleSendMessage = async () => {
    if (!activeChannelId || !messageInput.trim()) return;
    try {
      const newMsg = await apiClient.sendChatMessage(activeChannelId, token, {
        messageText: messageInput.trim(),
      });
      setChannelMessages((prev) => [...prev, newMsg]);
      setMessageInput('');
    } catch (err) {
      setStatusText((err as Error).message);
    }
  };

  const handleStartCheckout = async (
    b: BookingRecord,
    stage: 'DEPOSIT' | 'REMAINDER'
  ) => {
    try {
      setLoading(true);
      setStatusText('');
      if (stage === 'DEPOSIT') {
        const intent = await apiClient.createDepositIntent(b.id, token);
        setActiveCheckout({
          rideId: b.id,
          bookingRef: b.bookingRef,
          stage: 'DEPOSIT',
          amountCents: intent.depositAmountCents,
          currency: intent.currency,
          paymentIntentId: intent.paymentIntentId,
          clientSecret: intent.clientSecret,
        });
      } else {
        const intent = await apiClient.createRemainderIntent(b.id, token);
        setActiveCheckout({
          rideId: b.id,
          bookingRef: b.bookingRef,
          stage: 'REMAINDER',
          amountCents: intent.remainderAmountCents,
          currency: intent.currency,
          paymentIntentId: intent.paymentIntentId,
          clientSecret: intent.clientSecret,
        });
      }
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleCheckoutSuccess = async (paymentIntentId: string) => {
    if (!activeCheckout) return;
    if (activeCheckout.stage === 'DEPOSIT') {
      await apiClient.confirmDeposit(activeCheckout.rideId, token, {
        stripePaymentIntentId: paymentIntentId,
        amountCents: activeCheckout.amountCents,
      });
      setStatusText(
        `30% Deposit confirmed for ${activeCheckout.bookingRef}. Free cancellation available until 24h before pickup.`
      );
    } else {
      await apiClient.settleRemainder(activeCheckout.rideId, token, {
        paymentMethod: 'STRIPE_CARD',
        remainderStripeIntentId: paymentIntentId,
      });
      setStatusText(
        `70% Remainder paid and settled for ${activeCheckout.bookingRef}.`
      );
    }
    setActiveCheckout(null);
    await loadBookings(token);
  };

  const handleCancelBooking = async (rideId: string) => {
    if (!confirm('Are you sure you want to cancel this booking?')) return;
    try {
      setLoading(true);
      const res = await apiClient.cancelBooking(rideId, token, 'Guest requested cancellation');
      setStatusText(
        `Booking cancelled. Refund amount: ${formatMoney(res.refundAmountCents, 'USD')} (${res.refundPercent}%)`
      );
      loadBookings(token);
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <main className="space-y-4 px-4 py-5">
        <div className="rounded-3xl bg-[#0F2936] p-6 text-white shadow-sm">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8]">
            Traveller Portal
          </span>
          <h1 className="mt-2 text-xl font-bold">{t('my_bookings')}</h1>
          <p className="mt-1 text-xs text-slate-300">
            Sign in with your email to view your booked transfers, chauffeur details, and live support chat.
          </p>
        </div>

        <div className="rounded-3xl border border-[#E6E2D8] bg-white p-5 shadow-sm space-y-3">
          <div>
            <label className="text-[11px] font-semibold text-[#5A6B75]">
              Email Address
            </label>
            <input
              type="email"
              placeholder="e.g. traveler@example.com"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              className="mt-1 w-full rounded-2xl border border-[#E6E2D8] bg-[#FAF9F6] px-3.5 py-2.5 text-xs text-[#13222B] outline-none focus:border-[#0F2936]"
            />
          </div>

          {!otpSent ? (
            <button
              type="button"
              onClick={handleRequestOtp}
              disabled={loading}
              className="w-full rounded-2xl bg-[#0F2936] py-3 text-xs font-bold text-white hover:bg-[#1a3847] transition"
            >
              {loading ? 'Sending code...' : 'Access My Bookings'}
            </button>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-[#5A6B75]">
                  Verification Code
                </label>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="6-digit code"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  className="mt-1 w-full rounded-2xl border border-[#E6E2D8] bg-[#FAF9F6] px-3.5 py-2.5 text-center text-sm font-bold tracking-widest text-[#13222B] outline-none focus:border-[#0F2936]"
                />
                {devOtp && (
                  <p className="mt-1 text-[11px] text-[#146C53]">
                    Dev Code: <strong>{devOtp}</strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleVerifyOtp}
                disabled={loading}
                className="w-full rounded-2xl bg-[#146C53] py-3 text-xs font-bold text-white hover:bg-[#0f5440] transition"
              >
                {loading ? 'Verifying...' : 'Verify & View Bookings'}
              </button>
            </div>
          )}

          {statusText && (
            <p className="text-center text-xs font-medium text-slate-600">{statusText}</p>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="space-y-4 px-4 py-4">
      {/* Header Card */}
      <div className="flex items-center justify-between rounded-3xl bg-[#0F2936] px-5 py-4 text-white shadow-sm">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8]">
            Traveler Dashboard
          </span>
          <h1 className="text-base font-bold">{t('my_bookings')}</h1>
        </div>
        <Link
          href="/ride"
          className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-[#0F2936] hover:bg-[#F3F1EB]"
        >
          + {t('book_transfer')}
        </Link>
      </div>

      {statusText && (
        <div className="rounded-2xl bg-[#FEF3C7] p-3 text-xs text-[#92400E]">
          {statusText}
        </div>
      )}

      {activeCheckout && (
        <StripeCheckoutPanel
          title={`${
            activeCheckout.stage === 'DEPOSIT'
              ? 'Pay 30% Booking Deposit'
              : 'Pay 70% Remaining Balance'
          } · ${activeCheckout.bookingRef}`}
          amountCents={activeCheckout.amountCents}
          currency={activeCheckout.currency}
          paymentIntentId={activeCheckout.paymentIntentId}
          clientSecret={activeCheckout.clientSecret}
          onSuccess={handleCheckoutSuccess}
          onCancel={() => setActiveCheckout(null)}
        />
      )}

      {trackingRide && (
        <div className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-bold text-[#0F2936]">
                Live GPS &amp; Permit Manifest · {trackingRide.ride.bookingRef}
              </p>
              <p className="text-[10px] text-[#5A6B75]">
                {trackingRide.updatedAt
                  ? `Last chauffeur telemetry: ${new Date(trackingRide.updatedAt).toLocaleTimeString()}`
                  : 'Awaiting chauffeur GPS telemetry'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTrackingRide(null)}
              className="rounded-full bg-[#F2EFE9] px-2.5 py-1 text-xs font-bold text-slate-600"
            >
              ✕ Close
            </button>
          </div>

          <CorridorMapPreview
            pickupLabel={trackingRide.ride.pickupAddress}
            dropoffLabel={trackingRide.ride.dropoffAddress}
            dropoffZoneCode="HRG_APT"
            distanceKm={0}
            durationMin={0}
            requiresPermit={Boolean(trackingRide.manifest?.permits.length)}
            pickupCoords={trackingRide.pickupCoords}
            dropoffCoords={trackingRide.dropoffCoords}
            driverCoords={trackingRide.driverCoords}
          />

          {trackingRide.manifest && trackingRide.manifest.permits.length > 0 && (
            <div className="rounded-2xl bg-[#FAF9F6] p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-between font-bold text-[#0F2936]">
                <span>Tourism Police Permit Manifest ({trackingRide.manifest.permits.length})</span>
                <span className="text-[10px] text-[#146C53]">AES-256 Encrypted</span>
              </div>
              {trackingRide.manifest.permits.map((p) => (
                <div key={p.id} className="flex justify-between text-[11px] text-[#5A6B75]">
                  <span>
                    {p.passengerFullName} ({p.nationality}) · #{p.passportHashPrefix}
                  </span>
                  <span className="font-semibold text-[#146C53]">{p.status}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* CHAT MODAL / PANE IF OPEN */}
      {selectedRide && (
        <div className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-2">
            <div>
              <p className="text-xs font-bold text-[#0F2936]">
                Chat for Booking: {selectedRide.bookingRef}
              </p>
              <p className="text-[10px] text-[#5A6B75]">
                {t('monitored_chat_notice')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRide(null)}
              className="rounded-full bg-[#F2EFE9] px-2.5 py-1 text-xs font-bold text-slate-600"
            >
              ✕ Close
            </button>
          </div>

          {/* Channel Tabs */}
          <div className="flex gap-2">
            {channels.map((chan) => (
              <button
                key={chan.id}
                type="button"
                onClick={() => handleSelectChannel(chan.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                  activeChannelId === chan.id
                    ? 'bg-[#0F2936] text-white shadow-sm'
                    : 'bg-[#F2EFE9] text-[#5A6B75] hover:bg-[#E6E2D8]'
                }`}
              >
                {chan.channelType === 'GUEST_PLATFORM'
                  ? '🛎 24/7 Concierge'
                  : '🚘 Private Chauffeur'}
              </button>
            ))}
          </div>

          {/* Messages Feed */}
          <div className="h-56 overflow-y-auto space-y-2 p-1">
            {channelMessages.map((m) => (
              <div
                key={m.id}
                className={`rounded-2xl p-2.5 text-xs max-w-[85%] ${
                  m.senderRole === 'GUEST'
                    ? 'bg-[#0F2936] text-white ml-auto'
                    : 'bg-[#EDF7F3] text-[#13222B] mr-auto border border-[#D1E7DD]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[9px] opacity-75">
                  <span>{m.senderRole}</span>
                  <span>{new Date(m.sentAt).toLocaleTimeString()}</span>
                </div>
                <p className="mt-1">{m.messageText}</p>
              </div>
            ))}
          </div>

          {/* Message input */}
          <div className="flex gap-2 border-t border-[#F2EFE9] pt-2">
            <input
              type="text"
              placeholder={t('type_message_placeholder')}
              value={messageInput}
              onChange={(e) => setMessageInput(e.target.value)}
              className="flex-1 rounded-2xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-xs outline-none focus:border-[#0F2936]"
            />
            <button
              type="button"
              onClick={handleSendMessage}
              className="rounded-2xl bg-[#0F2936] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a3847]"
            >
              {t('send')}
            </button>
          </div>
        </div>
      )}

      {/* Bookings List */}
      {bookings.length === 0 && !loading ? (
        <div className="rounded-3xl border border-[#E6E2D8] bg-white p-8 text-center space-y-3">
          <p className="text-xs text-slate-500">You have no scheduled bookings yet.</p>
          <Link
            href="/ride"
            className="inline-block rounded-2xl bg-[#0F2936] px-5 py-2.5 text-xs font-bold text-white shadow-sm"
          >
            {t('book_transfer')} →
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {bookings.map((b) => (
            <div
              key={b.id}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-[#0F2936] px-2.5 py-0.5 text-[10px] font-bold text-white">
                  {b.bookingRef}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    b.status === 'DEPOSIT_PAID' || b.status === 'DRIVER_ASSIGNED'
                      ? 'bg-[#EDF7F3] text-[#146C53]'
                      : b.status === 'COMPLETED'
                      ? 'bg-[#F2EFE9] text-[#0F2936]'
                      : 'bg-[#FEF3C7] text-[#92400E]'
                  }`}
                >
                  {b.status}
                </span>
              </div>

              <div>
                <p className="text-xs font-bold text-[#13222B]">
                  {b.pickupAddress} → {b.dropoffAddress}
                </p>
                <p className="text-[11px] text-[#5A6B75]">
                  📅 {new Date(b.scheduledPickupAt).toLocaleString()}
                </p>
                {b.flightNumber && (
                  <p className="text-[10px] text-slate-400">
                    ✈ Flight: {b.flightNumber}
                  </p>
                )}
              </div>

              {/* Price & Deposit Breakdown */}
              <div className="rounded-2xl bg-[#FAF9F6] p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Fixed Fare:</span>
                  <strong>{formatMoney(b.baseFareCents, b.currency)}</strong>
                </div>
                <div className="flex justify-between text-[#146C53]">
                  <span>
                    30% Deposit {b.depositPaidAt ? '(Paid ✓)' : '(Pending)'}:
                  </span>
                  <strong>{formatMoney(b.depositAmountCents, b.currency)}</strong>
                </div>
                <div className="flex justify-between text-[#5A6B75]">
                  <span>
                    70% Remainder {b.remainderPaidAt ? '(Settled ✓)' : '(on ride)'}:
                  </span>
                  <strong>{formatMoney(b.remainderAmountCents, b.currency)}</strong>
                </div>
                {typeof b.refundAmountCents === 'number' && b.refundAmountCents > 0 && (
                  <div className="flex justify-between text-[#0F2936]">
                    <span>Refunded Amount:</span>
                    <strong>{formatMoney(b.refundAmountCents, b.currency)}</strong>
                  </div>
                )}
              </div>

              {/* Assigned Chauffeur Info */}
              {b.driver && (
                <div className="rounded-2xl bg-[#EDF7F3] p-3 text-xs text-[#146C53] space-y-1">
                  <div className="flex items-center justify-between">
                    <strong>Chauffeur: {b.driver.user.fullName}</strong>
                    <span>★ {b.driver.ratingAvg}</span>
                  </div>
                  {b.vehicle && (
                    <p className="text-[11px] text-slate-600">
                      Vehicle: {b.vehicle.color} {b.vehicle.make} {b.vehicle.model} (Plate: {b.vehicle.plateNumber})
                    </p>
                  )}
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 pt-1">
                {b.status === 'PENDING_DEPOSIT' && (
                  <button
                    type="button"
                    onClick={() => handleStartCheckout(b, 'DEPOSIT')}
                    className="w-full rounded-2xl bg-[#146C53] py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#0f5440] transition"
                  >
                    💳 Pay 30% Deposit ({formatMoney(b.depositAmountCents, b.currency)})
                  </button>
                )}
                {!b.remainderPaidAt &&
                  [
                    'DEPOSIT_PAID',
                    'DRIVER_ASSIGNED',
                    'DRIVER_EN_ROUTE',
                    'DRIVER_ARRIVED',
                    'IN_PROGRESS',
                  ].includes(b.status) && (
                    <button
                      type="button"
                      onClick={() => handleStartCheckout(b, 'REMAINDER')}
                      className="w-full rounded-2xl bg-[#146C53] py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#0f5440] transition"
                    >
                      💳 Pay 70% Balance ({formatMoney(b.remainderAmountCents, b.currency)})
                    </button>
                  )}
                <button
                  type="button"
                  onClick={() => handleOpenLiveTracking(b)}
                  className="rounded-2xl border border-[#D4DFE5] bg-[#F1F6F9] px-3.5 py-2.5 text-xs font-bold text-[#0F2936] hover:bg-[#E2EDF3] transition"
                >
                  🗺 Track
                </button>
                <button
                  type="button"
                  onClick={() => handleOpenChat(b)}
                  className="flex-1 rounded-2xl bg-[#0F2936] py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#1a3847] transition"
                >
                  💬 {t('chat_with_concierge')}
                </button>
                {!b.status.startsWith('CANCELLED') && b.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    onClick={() => handleCancelBooking(b.id)}
                    className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-bold text-[#DC2626] hover:bg-[#FEE2E2] transition"
                  >
                    {t('cancel_booking')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
