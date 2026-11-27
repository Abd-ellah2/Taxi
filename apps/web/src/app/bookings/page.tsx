'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiClient } from '../../lib/api-client';
import { useTranslation } from '../../lib/i18n';
import type { BookingRecord, ChatChannel, ChatMessage } from '../../types/booking';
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

  useEffect(() => {
    const savedToken =
      localStorage.getItem('redsea_guest_token') ||
      localStorage.getItem('redsea_jwt_token');
    if (savedToken) {
      setToken(savedToken);
      loadBookings(savedToken);
    } else {
      setLoading(false);
    }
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
      setToken(res.accessToken);
      localStorage.setItem('redsea_guest_token', res.accessToken);
      loadBookings(res.accessToken);
    } catch (err) {
      setStatusText((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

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
                  <span>30% Deposit (Paid):</span>
                  <strong>{formatMoney(b.depositAmountCents, b.currency)}</strong>
                </div>
                <div className="flex justify-between text-[#5A6B75]">
                  <span>70% Remainder (on ride):</span>
                  <strong>{formatMoney(b.remainderAmountCents, b.currency)}</strong>
                </div>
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
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleOpenChat(b)}
                  className="flex-1 rounded-2xl bg-[#0F2936] py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#1a3847] transition"
                >
                  💬 {t('chat_with_concierge')}
                </button>
                {b.status !== 'CANCELLED' && b.status !== 'COMPLETED' && (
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
