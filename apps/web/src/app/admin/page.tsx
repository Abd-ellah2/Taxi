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
import type {
  AdminOverviewStats,
  ChatChannel,
  ChatMessage,
  SupportedCurrency,
} from '../../types/booking';
import { formatMoney } from '../../types/booking';

type AdminTab =
  | 'overview'
  | 'bookings'
  | 'chats'
  | 'moderation'
  | 'drivers'
  | 'sos'
  | 'hotels'
  | 'ledger';

export default function AdminPortalPage() {
  const { t, isRtl } = useTranslation();
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [adminToken, setAdminToken] = useState<string>('');
  const [roleBlocked, setRoleBlocked] = useState<string | null>(null);
  const [emailInput, setEmailInput] = useState<string>('admin@redseamobility.example.com');
  const [otpInput, setOtpInput] = useState<string>('');
  const [otpSent, setOtpSent] = useState<boolean>(false);
  const [devCode, setDevCode] = useState<string>('');
  const [stats, setStats] = useState<AdminOverviewStats | null>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [channels, setChannels] = useState<ChatChannel[]>([]);
  const [flaggedMessages, setFlaggedMessages] = useState<any[]>([]);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [sosIncidents, setSosIncidents] = useState<any[]>([]);
  const [hotels, setHotels] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [selectedChannel, setSelectedChannel] = useState<ChatChannel | null>(null);
  const [channelMessages, setChannelMessages] = useState<ChatMessage[]>([]);
  const [adminReplyText, setAdminReplyText] = useState<string>('');
  const [assigningRideId, setAssigningRideId] = useState<string | null>(null);
  const [selectedDriverId, setSelectedDriverId] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [message, setMessage] = useState<string>('');

  useEffect(() => {
    const syncAdminAuth = () => {
      const saved = getStoredAuthToken();
      const user = getStoredAuthUser();
      const allowed =
        user &&
        ['PLATFORM_ADMIN', 'DISPATCHER', 'HOTEL_CONCIERGE'].includes(user.role);

      if (saved && allowed) {
        setRoleBlocked(null);
        setAdminToken(saved);
        loadAdminData(saved);
      } else if (saved && user && !allowed) {
        setAdminToken('');
        setRoleBlocked(
          `Signed in as ${user.role}. Admin or Concierge authorization is required.`
        );
      } else {
        setRoleBlocked(null);
        setAdminToken('');
      }
    };

    syncAdminAuth();
    window.addEventListener('safaar:auth_changed', syncAdminAuth);
    return () => window.removeEventListener('safaar:auth_changed', syncAdminAuth);
  }, []);

  const loadAdminData = async (token: string) => {
    setLoading(true);
    try {
      const [ov, bk, ch, fl, dr, sos, htl, tx] = await Promise.allSettled([
        apiClient.getAdminOverview(token),
        apiClient.getAdminBookings(token),
        apiClient.getAdminChats(token),
        apiClient.getAdminFlaggedMessages(token),
        apiClient.getAdminDrivers(token),
        apiClient.getAdminSosIncidents(token),
        apiClient.getAdminHotels(token),
        apiClient.getAdminTransactions(token),
      ]);

      if (ov.status === 'fulfilled') setStats(ov.value);
      if (bk.status === 'fulfilled') setBookings(bk.value.bookings);
      if (ch.status === 'fulfilled') setChannels(ch.value.channels);
      if (fl.status === 'fulfilled') setFlaggedMessages(fl.value.flagged);
      if (dr.status === 'fulfilled') setDrivers(dr.value.drivers);
      if (sos.status === 'fulfilled') setSosIncidents(sos.value.incidents);
      if (htl.status === 'fulfilled') setHotels(htl.value.hotels);
      if (tx.status === 'fulfilled') setTransactions(tx.value.transactions);
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async () => {
    try {
      setLoading(true);
      const res = await apiClient.requestOtp({ channel: 'EMAIL', destination: emailInput });
      setOtpSent(true);
      if (res.devPreviewCode) setDevCode(res.devPreviewCode);
      setMessage('Verification code sent.');
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    try {
      setLoading(true);
      const code = otpInput || devCode;
      const res = await apiClient.verifyOtp({ channel: 'EMAIL', destination: emailInput, code });
      apiClient.setToken(res.accessToken);
      const savedUser = saveAuthSession(res.accessToken, {
        ...res.user,
        userId: res.userId,
        email: res.user?.email ?? emailInput,
      });
      if (!['PLATFORM_ADMIN', 'DISPATCHER', 'HOTEL_CONCIERGE'].includes(savedUser.role)) {
        setRoleBlocked(
          `Account ${emailInput} has role ${savedUser.role}. Admin or Concierge role is required.`
        );
        setAdminToken('');
        return;
      }
      setRoleBlocked(null);
      setAdminToken(res.accessToken);
      setMessage('Authenticated as Administrator.');
      loadAdminData(res.accessToken);
    } catch (err) {
      setMessage((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSelectChannel = async (channel: ChatChannel) => {
    setSelectedChannel(channel);
    try {
      const res = await apiClient.getChannelMessages(channel.id, adminToken);
      setChannelMessages(res.messages);
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const handleSendAdminReply = async () => {
    if (!selectedChannel || !adminReplyText.trim()) return;
    try {
      const newMsg = await apiClient.sendAdminChatMessage(selectedChannel.id, adminToken, {
        messageText: adminReplyText.trim(),
      });
      setChannelMessages((prev) => [...prev, newMsg]);
      setAdminReplyText('');
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const handleAssignDriver = async (rideId: string) => {
    if (!selectedDriverId) return;
    try {
      await apiClient.assignDriverToBooking(rideId, adminToken, {
        driverId: selectedDriverId,
      });
      setAssigningRideId(null);
      setMessage('Chauffeur assigned successfully!');
      loadAdminData(adminToken);
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const handleDismissFlag = async (messageId: string) => {
    try {
      await apiClient.dismissMessageFlag(messageId, adminToken);
      setFlaggedMessages((prev) => prev.filter((m) => m.id !== messageId));
      setMessage('Moderation flag dismissed.');
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const handleVerifyDriver = async (driverId: string, status: string) => {
    try {
      await apiClient.verifyAdminDriver(driverId, adminToken, status);
      setMessage(`Driver status updated to ${status}.`);
      loadAdminData(adminToken);
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const handleUpdateSosStatus = async (
    incidentId: string,
    status: 'ACKNOWLEDGED_DISPATCH' | 'RESCUE_EN_ROUTE' | 'RESOLVED'
  ) => {
    try {
      await apiClient.updateAdminSosStatus(incidentId, adminToken, status);
      setMessage(`SOS incident updated to ${status}.`);
      loadAdminData(adminToken);
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  const handleToggleHotelFolio = async (hotel: any) => {
    try {
      await apiClient.updateAdminHotel(hotel.id, adminToken, {
        allowRoomFolioCharge: !hotel.allowRoomFolioCharge,
      });
      setMessage(`Updated Room Folio setting for ${hotel.name}.`);
      loadAdminData(adminToken);
    } catch (err) {
      setMessage((err as Error).message);
    }
  };

  // If not logged in as Admin, show calm OTP login
  if (!adminToken) {
    return (
      <main className="space-y-4 px-4 py-5">
        <div className="rounded-3xl bg-[#0F2936] p-6 text-white shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-medium text-[#D8E7EE]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]" />
            Platform Control Room
          </div>
          <h1 className="mt-3 text-xl font-bold">{t('admin_portal')}</h1>
          <p className="mt-1 text-xs text-slate-300">
            Monitor 3-way guest/driver communications, review flagged safety alerts, and assign verified chauffeurs.
          </p>
        </div>

        <div className="rounded-3xl border border-[#E6E2D8] bg-white p-5 shadow-sm space-y-3">
          {roleBlocked && (
            <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
              <p className="font-semibold">{roleBlocked}</p>
              <Link
                href="/login"
                className="inline-block rounded-xl bg-[#0F2936] px-3 py-1.5 text-[11px] font-bold text-white"
              >
                Switch Account
              </Link>
            </div>
          )}

          <h2 className="text-xs font-bold uppercase tracking-wider text-[#6E7D86]">
            Staff &amp; Operations Sign-In
          </h2>

          <div>
            <label className="text-[11px] font-semibold text-[#5A6B75]">
              Operations Email
            </label>
            <input
              type="email"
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
              className="w-full rounded-2xl bg-[#0F2936] py-3 text-xs font-bold text-white transition hover:bg-[#1a3847]"
            >
              {loading ? 'Sending code...' : 'Send Verification OTP'}
            </button>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="text-[11px] font-semibold text-[#5A6B75]">
                  6-Digit OTP Code
                </label>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="e.g. 582375"
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  className="mt-1 w-full rounded-2xl border border-[#E6E2D8] bg-[#FAF9F6] px-3.5 py-2.5 text-center text-sm font-bold tracking-widest text-[#13222B] outline-none focus:border-[#0F2936]"
                />
                {devCode && (
                  <p className="mt-1 text-[11px] text-[#146C53]">
                    Dev Preview Code: <strong>{devCode}</strong>
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={handleVerifyOtp}
                disabled={loading}
                className="w-full rounded-2xl bg-[#146C53] py-3 text-xs font-bold text-white transition hover:bg-[#0f5440]"
              >
                {loading ? 'Verifying...' : 'Authenticate & Open Control Room'}
              </button>
            </div>
          )}

          {message && (
            <p className="text-center text-xs font-medium text-slate-600">{message}</p>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="space-y-4 px-4 py-4">
      {/* Top Header Card */}
      <div className="flex items-center justify-between rounded-3xl bg-[#0F2936] px-5 py-4 text-white shadow-sm">
        <div>
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#38BDF8]">
            Operations Room
          </span>
          <h1 className="text-base font-bold text-white">{t('admin_overview')}</h1>
        </div>
        <button
          type="button"
          onClick={() => {
            apiClient.setToken(null);
            clearAuthSession();
            setAdminToken('');
          }}
          className="rounded-full bg-white/10 px-3 py-1 text-[11px] font-medium text-slate-300 hover:bg-white/20"
        >
          Sign Out
        </button>
      </div>

      {/* Tabs */}
      <div className="flex overflow-x-auto gap-1.5 rounded-2xl border border-[#E6E2D8] bg-white p-1 text-xs">
        <button
          type="button"
          onClick={() => setActiveTab('overview')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'overview'
              ? 'bg-[#0F2936] text-white shadow-sm'
              : 'text-[#5A6B75] hover:bg-[#F3F1EB]'
          }`}
        >
          Metrics
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('bookings')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'bookings'
              ? 'bg-[#0F2936] text-white shadow-sm'
              : 'text-[#5A6B75] hover:bg-[#F3F1EB]'
          }`}
        >
          Bookings ({bookings.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('chats')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'chats'
              ? 'bg-[#0F2936] text-white shadow-sm'
              : 'text-[#5A6B75] hover:bg-[#F3F1EB]'
          }`}
        >
          Chats ({channels.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('moderation')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'moderation'
              ? 'bg-[#DC2626] text-white shadow-sm'
              : 'text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2]'
          }`}
        >
          Flags ({flaggedMessages.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('drivers')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'drivers'
              ? 'bg-[#0F2936] text-white shadow-sm'
              : 'text-[#5A6B75] hover:bg-[#F3F1EB]'
          }`}
        >
          Drivers ({drivers.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('sos')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'sos'
              ? 'bg-[#DC2626] text-white shadow-sm'
              : 'text-[#DC2626] bg-[#FEF2F2] hover:bg-[#FEE2E2]'
          }`}
        >
          SOS ({sosIncidents.filter((s) => s.status !== 'RESOLVED' && s.status !== 'FALSE_ALARM').length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('hotels')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'hotels'
              ? 'bg-[#0F2936] text-white shadow-sm'
              : 'text-[#5A6B75] hover:bg-[#F3F1EB]'
          }`}
        >
          Hotels ({hotels.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ledger')}
          className={`flex-1 rounded-xl py-2 px-2.5 font-bold transition whitespace-nowrap ${
            activeTab === 'ledger'
              ? 'bg-[#0F2936] text-white shadow-sm'
              : 'text-[#5A6B75] hover:bg-[#F3F1EB]'
          }`}
        >
          Ledger ({transactions.length})
        </button>
      </div>

      {/* TAB 1: OVERVIEW METRICS */}
      {activeTab === 'overview' && stats && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-sm">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6E7D86]">
                {t('admin_total_bookings')}
              </span>
              <p className="mt-1 text-2xl font-black text-[#0F2936]">
                {stats.totalBookings}
              </p>
              <span className="text-[11px] text-[#146C53]">
                {stats.activeBookings} in progress / confirmed
              </span>
            </div>
            <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-sm">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6E7D86]">
                Active Drivers
              </span>
              <p className="mt-1 text-2xl font-black text-[#0F2936]">
                {stats.totalDrivers}
              </p>
              <span className="text-[11px] text-[#146C53]">
                ✓ {stats.verifiedDrivers} Police Cleared
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-sm">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#6E7D86]">
                Active Chat Channels
              </span>
              <p className="mt-1 text-2xl font-black text-[#0F2936]">
                {stats.activeChannels}
              </p>
              <span className="text-[11px] text-slate-500">
                Monitored 3-Way Streams
              </span>
            </div>
            <div className="rounded-2xl border border-[#FCA5A5] bg-[#FEF2F2] p-3.5 shadow-sm">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#DC2626]">
                {t('admin_flagged_chats')}
              </span>
              <p className="mt-1 text-2xl font-black text-[#DC2626]">
                {stats.flaggedMessages}
              </p>
              <span className="text-[11px] text-[#DC2626]">
                Auto-detected for review
              </span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BOOKINGS LIST */}
      {activeTab === 'bookings' && (
        <div className="space-y-3">
          {bookings.map((b) => (
            <div
              key={b.id}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-[#0F2936] px-2.5 py-0.5 text-[10px] font-bold text-white">
                  {b.bookingRef}
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                    b.status === 'DEPOSIT_PAID'
                      ? 'bg-[#EDF7F3] text-[#146C53]'
                      : b.status === 'PENDING_DEPOSIT'
                      ? 'bg-[#FEF3C7] text-[#92400E]'
                      : 'bg-[#F2EFE9] text-[#0F2936]'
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
              </div>

              <div className="flex items-center justify-between border-t border-[#F2EFE9] pt-2 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400">Total: </span>
                  <strong className="text-[#0F2936]">
                    {formatMoney(b.baseFareCents, b.currency)}
                  </strong>
                  {b.depositAmountCents && (
                    <span className="ml-2 text-[10px] text-[#146C53]">
                      (30% Dep: {formatMoney(b.depositAmountCents, b.currency)})
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  Pax: {b.passengerCount} | {b.vehicleClass}
                </div>
              </div>

              {b.driver ? (
                <div className="rounded-2xl bg-[#EDF7F3] p-2.5 text-xs text-[#146C53]">
                  <strong>Chauffeur:</strong> {b.driver.user.fullName} (
                  {b.vehicle?.make} {b.vehicle?.model} - {b.vehicle?.plateNumber})
                </div>
              ) : (
                <div>
                  {assigningRideId === b.id ? (
                    <div className="space-y-2 rounded-2xl bg-[#F7F6F2] p-2.5">
                      <select
                        value={selectedDriverId}
                        onChange={(e) => setSelectedDriverId(e.target.value)}
                        className="w-full rounded-xl border border-[#E6E2D8] bg-white p-2 text-xs text-[#13222B]"
                      >
                        <option value="">-- Choose verified driver --</option>
                        {drivers.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.user.fullName} ({d.vehicles?.[0]?.make} {d.vehicles?.[0]?.model})
                          </option>
                        ))}
                      </select>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleAssignDriver(b.id)}
                          className="flex-1 rounded-xl bg-[#146C53] py-1.5 text-xs font-bold text-white"
                        >
                          Confirm Assignment
                        </button>
                        <button
                          type="button"
                          onClick={() => setAssigningRideId(null)}
                          className="rounded-xl border border-[#E6E2D8] bg-white px-3 py-1.5 text-xs font-medium text-slate-600"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setAssigningRideId(b.id)}
                      className="w-full rounded-2xl border border-[#0F2936] py-2 text-xs font-bold text-[#0F2936] hover:bg-[#0F2936] hover:text-white transition"
                    >
                      + {t('admin_assign_driver')}
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* TAB 3: MONITORED CHAT CONTROL ROOM */}
      {activeTab === 'chats' && (
        <div className="space-y-3">
          {selectedChannel ? (
            <div className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-2">
                <div>
                  <span className="text-[10px] font-bold uppercase text-[#146C53]">
                    {selectedChannel.channelType}
                  </span>
                  <p className="text-xs font-bold text-[#0F2936]">
                    Ref: {selectedChannel.ride?.bookingRef}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedChannel(null)}
                  className="rounded-full bg-[#F2EFE9] px-2.5 py-1 text-xs font-medium text-slate-600"
                >
                  ✕ Close Stream
                </button>
              </div>

              {/* Messages list */}
              <div className="h-64 overflow-y-auto space-y-2 p-1">
                {channelMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-2xl p-2.5 text-xs max-w-[85%] ${
                      m.senderRole === 'PLATFORM_ADMIN'
                        ? 'bg-[#0F2936] text-white ml-auto'
                        : m.senderRole === 'DRIVER'
                        ? 'bg-[#EDF7F3] text-[#146C53] mr-auto'
                        : 'bg-[#F2EFE9] text-[#13222B] mr-auto'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[9px] opacity-75">
                      <span>{m.senderRole}</span>
                      <span>{new Date(m.sentAt).toLocaleTimeString()}</span>
                    </div>
                    <p className="mt-1">{m.messageText}</p>
                    {m.flaggedByModeration && (
                      <span className="mt-1 inline-block rounded bg-[#DC2626] px-1.5 py-0.5 text-[9px] text-white">
                        ⚠ Flagged: {m.flagReason}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {/* Admin reply input */}
              <div className="flex gap-2 border-t border-[#F2EFE9] pt-2">
                <input
                  type="text"
                  placeholder="Reply as Platform Operations..."
                  value={adminReplyText}
                  onChange={(e) => setAdminReplyText(e.target.value)}
                  className="flex-1 rounded-2xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-2 text-xs outline-none focus:border-[#0F2936]"
                />
                <button
                  type="button"
                  onClick={handleSendAdminReply}
                  className="rounded-2xl bg-[#0F2936] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a3847]"
                >
                  Send
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-xs text-[#5A6B75]">
                {t('monitored_chat_notice')} Select any channel to inspect or reply.
              </p>
              {channels.map((c) => (
                <div
                  key={c.id}
                  onClick={() => handleSelectChannel(c)}
                  className="cursor-pointer rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-sm hover:border-[#0F2936] transition space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-[#EDF7F3] px-2 py-0.5 text-[10px] font-bold text-[#146C53]">
                      {c.channelType}
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400">
                      Ref: {c.ride?.bookingRef}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 truncate">
                    {c.messages?.[0]?.messageText ?? 'No messages yet.'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: MODERATION FLAGS */}
      {activeTab === 'moderation' && (
        <div className="space-y-3">
          {flaggedMessages.length === 0 ? (
            <div className="rounded-3xl border border-[#E6E2D8] bg-white p-6 text-center text-xs text-slate-500">
              ✓ No flagged messages. Safety filters active.
            </div>
          ) : (
            flaggedMessages.map((fm) => (
              <div
                key={fm.id}
                className="rounded-3xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 shadow-sm space-y-2"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="rounded-full bg-[#DC2626] px-2 py-0.5 font-bold text-white text-[9px]">
                    {fm.flagReason}
                  </span>
                  <span className="text-slate-500">
                    {new Date(fm.sentAt).toLocaleString()}
                  </span>
                </div>
                <div className="rounded-2xl bg-white p-3 text-xs text-slate-800 border border-[#FECACA]">
                  &ldquo;{fm.messageText}&rdquo;
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>Role: {fm.senderRole}</span>
                  <button
                    type="button"
                    onClick={() => handleDismissFlag(fm.id)}
                    className="rounded-xl bg-white border border-[#E6E2D8] px-3 py-1 font-semibold text-[#0F2936] hover:bg-slate-50"
                  >
                    {t('admin_dismiss')}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 5: DRIVERS FLEET */}
      {activeTab === 'drivers' && (
        <div className="space-y-3">
          {drivers.map((d) => (
            <div
              key={d.id}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#13222B]">
                  {d.user.fullName}
                </span>
                <span className="rounded-full bg-[#EDF7F3] px-2 py-0.5 text-[10px] font-bold text-[#146C53]">
                  {d.verificationStatus}
                </span>
              </div>
              <p className="text-[11px] text-[#5A6B75]">
                License: {d.tourismLicenseNumber} | Rating: ★ {d.ratingAvg} ({d.totalTrips} trips)
              </p>
              {d.vehicles?.[0] && (
                <div className="rounded-2xl bg-[#F7F6F2] p-2 text-xs text-[#0F2936]">
                  🚗 {d.vehicles[0].color} {d.vehicles[0].make} {d.vehicles[0].model} (Plate: {d.vehicles[0].plateNumber})
                </div>
              )}
              <div className="flex gap-2 pt-1">
                {d.verificationStatus !== 'TOURISM_POLICE_CLEARED' && (
                  <button
                    type="button"
                    onClick={() => handleVerifyDriver(d.id, 'TOURISM_POLICE_CLEARED')}
                    className="flex-1 rounded-xl bg-[#146C53] py-1.5 text-[11px] font-bold text-white"
                  >
                    ✓ Approve Police Clearance
                  </button>
                )}
                {d.verificationStatus !== 'SUSPENDED' && (
                  <button
                    type="button"
                    onClick={() => handleVerifyDriver(d.id, 'SUSPENDED')}
                    className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] font-bold text-rose-700"
                  >
                    Suspend
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 6: SOS RESCUE DISPATCH */}
      {activeTab === 'sos' && (
        <div className="space-y-3">
          {sosIncidents.length === 0 ? (
            <div className="rounded-3xl border border-[#E6E2D8] bg-white p-6 text-center text-xs text-slate-500">
              ✓ No SOS rescue incidents logged.
            </div>
          ) : (
            sosIncidents.map((inc) => (
              <div
                key={inc.id}
                className="rounded-3xl border border-[#FCA5A5] bg-[#FEF2F2] p-4 shadow-sm space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-[#DC2626] px-2.5 py-0.5 text-[10px] font-bold text-white">
                    {inc.booking_ref} · {inc.status}
                  </span>
                  <span className="text-[10px] text-slate-600">
                    {new Date(inc.triggered_at).toLocaleString()}
                  </span>
                </div>
                <p className="text-xs font-semibold text-[#13222B]">
                  GPS: {Number(inc.lat).toFixed(4)}, {Number(inc.lng).toFixed(4)} ·{' '}
                  {inc.nearby_rescue_drivers} standby rescue drivers
                </p>
                {inc.hotel_name && (
                  <p className="text-[11px] text-[#5A6B75]">
                    Partner Hotel: {inc.hotel_name} ({inc.security_hotline})
                  </p>
                )}
                {inc.status !== 'RESOLVED' && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => handleUpdateSosStatus(inc.id, 'ACKNOWLEDGED_DISPATCH')}
                      className="rounded-xl bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#0F2936] border border-[#E6E2D8]"
                    >
                      Acknowledge
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateSosStatus(inc.id, 'RESCUE_EN_ROUTE')}
                      className="rounded-xl bg-[#0F2936] px-2.5 py-1.5 text-[11px] font-bold text-white"
                    >
                      Rescue En Route
                    </button>
                    <button
                      type="button"
                      onClick={() => handleUpdateSosStatus(inc.id, 'RESOLVED')}
                      className="rounded-xl bg-[#146C53] px-2.5 py-1.5 text-[11px] font-bold text-white"
                    >
                      Mark Resolved
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 7: HOTELS & B2B COMMISSIONS */}
      {activeTab === 'hotels' && (
        <div className="space-y-3">
          {hotels.map((h) => (
            <div
              key={h.id}
              className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-sm space-y-2"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#13222B]">
                  {h.name} ({h.code})
                </span>
                <span className="rounded-full bg-[#EDF7F3] px-2 py-0.5 text-[10px] font-bold text-[#146C53]">
                  {h.corridor} · {h.billingCurrency}
                </span>
              </div>
              <p className="text-[11px] text-[#5A6B75]">
                QR Token: <strong>{h.qrAccessToken}</strong> · Commission:{' '}
                {(h.commissionRateBps / 100).toFixed(2)}% · Security: {h.securityHotline}
              </p>
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] font-medium text-[#0F2936]">
                  Room Folio Charging: {h.allowRoomFolioCharge ? 'Enabled' : 'Disabled'}
                </span>
                <button
                  type="button"
                  onClick={() => handleToggleHotelFolio(h)}
                  className="rounded-xl border border-[#E6E2D8] bg-[#FAF9F6] px-3 py-1 text-[11px] font-bold text-[#0F2936]"
                >
                  Toggle Room Folio
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 8: FINANCIAL LEDGER */}
      {activeTab === 'ledger' && (
        <div className="space-y-2.5">
          {transactions.length === 0 ? (
            <div className="rounded-3xl border border-[#E6E2D8] bg-white p-6 text-center text-xs text-slate-500">
              No financial transactions recorded yet.
            </div>
          ) : (
            transactions.map((tx) => (
              <div
                key={tx.id}
                className="flex items-center justify-between rounded-2xl border border-[#E6E2D8] bg-white p-3.5 text-xs shadow-sm"
              >
                <div>
                  <p className="font-bold text-[#13222B]">
                    {tx.ride?.bookingRef ?? 'Platform'} · {tx.type}
                  </p>
                  <p className="text-[10px] text-[#5A6B75]">
                    {tx.paymentMethod} · {tx.status} ·{' '}
                    {new Date(tx.createdAt).toLocaleDateString()}
                  </p>
                </div>
                <span className="font-bold text-[#0F2936]">
                  {formatMoney(tx.amountCents, tx.currency)}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </main>
  );
}
