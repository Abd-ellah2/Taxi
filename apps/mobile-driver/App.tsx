import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { StatusBar } from 'expo-status-bar';
import {
  configureBackgroundTelemetry,
  flushTelemetryOutbox,
  startDesertBackgroundTracking,
} from './src/services/background-location';
import {
  createMobileDriverSocket,
  type MobileBidRequest,
  type SupportedCurrency,
} from './src/services/driver-socket';
import {
  enqueueTelemetrySqlite,
  listPendingTelemetrySqlite,
} from './src/services/sqlite-outbox';
import {
  clearDriverSession,
  type DriverProfileResponse,
  type DriverSessionData,
  loadDriverSession,
  mobileDriverApi,
  saveDriverSession,
} from './src/services/driver-api';

type DriverTab = 'radar' | 'trip' | 'chat' | 'wallet';

const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:4000';

function formatMoney(cents: number, currency: SupportedCurrency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  return `${symbol}${(cents / 100).toFixed(2)}`;
}

export default function App() {
  const [session, setSession] = useState<DriverSessionData | null>(null);
  const [profile, setProfile] = useState<DriverProfileResponse | null>(null);
  const [activeTab, setActiveTab] = useState<DriverTab>('radar');

  // Auth form state
  const [apiBaseUrl, setApiBaseUrl] = useState<string>(DEFAULT_API_URL);
  const [destination, setDestination] = useState<string>(
    'driver@redseamobility.example.com'
  );
  const [otpCode, setOtpCode] = useState<string>('');
  const [otpSent, setOtpSent] = useState<boolean>(false);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  // Live Radar & Telemetry state
  const [isConnected, setIsConnected] = useState<boolean>(true);
  const [queuedCount, setQueuedCount] = useState<number>(0);
  const [trackingActive, setTrackingActive] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Ready · Red Sea & Upper Egypt Corridor'
  );
  const [incomingBids, setIncomingBids] = useState<MobileBidRequest[]>([]);
  const [offerInputs, setOfferInputs] = useState<Record<string, string>>({});
  const [sosAlertBanner, setSosAlertBanner] = useState<string | null>(null);

  // Chat state
  const [chatInput, setChatInput] = useState<string>('');
  const [chatMessages, setChatMessages] = useState<
    Array<{ id: string; senderRole: string; messageText: string; sentAt: string }>
  >([]);

  const socketRef = useRef<ReturnType<typeof createMobileDriverSocket> | null>(
    null
  );

  const refreshProfile = useCallback(async (sess: DriverSessionData) => {
    try {
      const data = await mobileDriverApi.getProfile(
        sess.apiBaseUrl,
        sess.accessToken
      );
      setProfile(data);
      configureBackgroundTelemetry({
        apiBaseUrl: sess.apiBaseUrl,
        driverId: sess.driverId,
        authToken: sess.accessToken,
        activeRideId: data.activeRides[0]?.id,
      });
    } catch (err) {
      setStatusMessage((err as Error).message);
    }
  }, []);

  // Restore saved SQLite session on boot
  useEffect(() => {
    loadDriverSession().then((saved) => {
      if (saved) {
        setSession(saved);
        setApiBaseUrl(saved.apiBaseUrl);
        refreshProfile(saved);
      }
    });
    listPendingTelemetrySqlite().then((rows) => setQueuedCount(rows.length));
  }, [refreshProfile]);

  // Monitor LTE vs Desert Highway Dead Zone
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = Boolean(
        state.isConnected && state.isInternetReachable !== false
      );
      setIsConnected(online);
      if (online && session) {
        flushTelemetryOutbox()
          .then((res) => {
            setQueuedCount(res.remaining);
            if (res.accepted > 0) {
              setStatusMessage(
                `Auto-synced ${res.accepted} offline highway events`
              );
            }
          })
          .catch(() => undefined);
      }
    });
    return () => unsubscribe();
  }, [session]);

  // Connect Driver Socket.io when signed in & online
  useEffect(() => {
    if (!session || !isConnected) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      return;
    }

    const client = createMobileDriverSocket(
      session.apiBaseUrl,
      session.accessToken,
      {
        onNewRequest: (req) => {
          setIncomingBids((prev) =>
            prev.some((b) => b.rideId === req.rideId) ? prev : [req, ...prev]
          );
          setOfferInputs((prev) => ({
            ...prev,
            [req.rideId]: String(Math.round(req.proposedFareCents / 100)),
          }));
        },
        onBidAccepted: (won) => {
          setStatusMessage(
            `Bid Accepted! Locked at ${formatMoney(won.agreedFareCents, won.currency)}`
          );
          setIncomingBids((prev) => prev.filter((b) => b.rideId !== won.rideId));
          refreshProfile(session);
          setActiveTab('trip');
        },
        onSosAlert: (sos) => {
          setSosAlertBanner(
            `SOS RESCUE ALERT: ${sos.bookingRef} (${sos.lat.toFixed(3)}, ${sos.lng.toFixed(3)})`
          );
        },
      }
    );
    socketRef.current = client;

    return () => {
      client.disconnect();
    };
  }, [session, isConnected, refreshProfile]);

  const activeRide = profile?.activeRides[0] ?? null;
  const activeChannelId = activeRide?.chatChannels?.[0]?.id ?? null;

  useEffect(() => {
    if (!session || !activeChannelId) return;
    mobileDriverApi
      .getChannelMessages(session.apiBaseUrl, session.accessToken, activeChannelId)
      .then((res) => setChatMessages(res.messages))
      .catch(() => undefined);
  }, [session, activeChannelId, activeTab]);

  const handleRequestOtp = async () => {
    if (!destination.trim()) return;
    setAuthBusy(true);
    try {
      const res = await mobileDriverApi.requestOtp(apiBaseUrl, {
        channel: destination.includes('@') ? 'EMAIL' : 'WHATSAPP',
        destination: destination.trim(),
      });
      setOtpSent(true);
      if (res.devPreviewCode) setOtpCode(res.devPreviewCode);
      setStatusMessage('OTP sent. Enter the 6-digit code.');
    } catch (err) {
      setStatusMessage((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpCode.trim()) return;
    setAuthBusy(true);
    try {
      const res = await mobileDriverApi.verifyOtp(apiBaseUrl, {
        channel: destination.includes('@') ? 'EMAIL' : 'WHATSAPP',
        destination: destination.trim(),
        code: otpCode.trim(),
      });
      if (!res.user?.driverId) {
        setStatusMessage('This account is not linked to a verified Driver profile.');
        return;
      }
      const newSession: DriverSessionData = {
        accessToken: res.accessToken,
        driverId: res.user.driverId,
        userId: res.userId,
        fullName: res.user.fullName,
        apiBaseUrl,
      };
      await saveDriverSession(newSession);
      setSession(newSession);
      await refreshProfile(newSession);
    } catch (err) {
      setStatusMessage((err as Error).message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    socketRef.current?.disconnect();
    await clearDriverSession();
    setSession(null);
    setProfile(null);
    setOtpSent(false);
    setOtpCode('');
  };

  const handleToggleTracking = async () => {
    try {
      await startDesertBackgroundTracking();
      setTrackingActive(true);
      setStatusMessage('Background 15s / 100m GPS telemetry active');
    } catch (err) {
      setStatusMessage((err as Error).message);
    }
  };

  const handleSubmitBid = async (req: MobileBidRequest) => {
    if (!socketRef.current) {
      setStatusMessage('Socket offline — reconnect LTE to submit bid.');
      return;
    }
    const rawMajor = Number(offerInputs[req.rideId] ?? req.proposedFareCents / 100);
    const offerCents = Math.round(rawMajor * 100);
    const ack = await socketRef.current.submitBid({
      rideId: req.rideId,
      currency: req.currency,
      offerAmountCents: offerCents,
      etaMinutes: 8,
      driverNote: 'Tourism Police cleared · Chilled water onboard',
    });
    if (!ack.ok) {
      setStatusMessage(ack.error ?? 'Failed to submit bid');
      return;
    }
    setStatusMessage(`Submitted ${formatMoney(offerCents, req.currency)} bid`);
  };

  const handleAdvanceStatus = async (
    nextStatus: 'DRIVER_EN_ROUTE' | 'DRIVER_ARRIVED' | 'IN_PROGRESS' | 'COMPLETED'
  ) => {
    if (!session || !activeRide) return;

    if (!isConnected) {
      const seq = Math.floor(Date.now() / 1000);
      if (nextStatus !== 'DRIVER_EN_ROUTE') {
        await enqueueTelemetrySqlite({
          clientEventId: `st_${seq}`,
          rideId: activeRide.id,
          seqNumber: seq,
          eventType: 'STATUS_TRANSITION',
          lat: 26.74,
          lng: 33.93,
          offlineQueued: true,
          recordedAtIso: new Date().toISOString(),
          payload: { newStatus: nextStatus },
        });
        const rows = await listPendingTelemetrySqlite();
        setQueuedCount(rows.length);
        setStatusMessage(`Queued ${nextStatus} offline in SQLite`);
      }
      return;
    }

    try {
      await mobileDriverApi.updateRideStatus(
        session.apiBaseUrl,
        session.accessToken,
        activeRide.id,
        nextStatus
      );
      setStatusMessage(`Trip transitioned to ${nextStatus}`);
      await refreshProfile(session);
    } catch (err) {
      setStatusMessage((err as Error).message);
    }
  };

  const handleTriggerSos = async () => {
    if (!session || !activeRide) return;
    Alert.alert(
      'Trigger SOS Rescue?',
      'Alerts Hotel Security, Platform Dispatch & standby drivers within 30km.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'SEND SOS',
          style: 'destructive',
          onPress: async () => {
            try {
              const res = await mobileDriverApi.triggerSos(
                session.apiBaseUrl,
                session.accessToken,
                activeRide.id,
                { lat: 26.74, lng: 33.93 }
              );
              setSosAlertBanner(`SOS Active #${res.incidentId.slice(0, 8)}`);
            } catch (err) {
              setStatusMessage((err as Error).message);
            }
          },
        },
      ]
    );
  };

  const handleSendChat = async (textOverride?: string) => {
    const text = (textOverride ?? chatInput).trim();
    if (!session || !activeChannelId || !text) return;
    try {
      const msg = await mobileDriverApi.sendChannelMessage(
        session.apiBaseUrl,
        session.accessToken,
        activeChannelId,
        text
      );
      setChatMessages((prev) => [...prev, msg]);
      if (!textOverride) setChatInput('');
    } catch (err) {
      setStatusMessage((err as Error).message);
    }
  };

  if (!session) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="dark" />
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.heroCard}>
            <Text style={styles.verifiedBadge}>● SAFAAR CHAUFFEUR PORTAL</Text>
            <Text style={styles.heroTitle}>Red Sea &amp; Nile Chauffeur</Text>
            <Text style={styles.heroSubtitle}>
              Tourism Police cleared driver cockpit with offline desert telemetry &amp; dual USD/EUR wallets.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionLabel}>API SERVER URL</Text>
            <TextInput
              style={styles.input}
              value={apiBaseUrl}
              onChangeText={setApiBaseUrl}
              autoCapitalize="none"
            />
            <Text style={styles.sectionLabel}>EMAIL OR WHATSAPP</Text>
            <TextInput
              style={styles.input}
              value={destination}
              onChangeText={setDestination}
              autoCapitalize="none"
            />
            {otpSent && (
              <>
                <Text style={styles.sectionLabel}>6-DIGIT OTP CODE</Text>
                <TextInput
                  style={styles.input}
                  value={otpCode}
                  onChangeText={setOtpCode}
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </>
            )}
            <TouchableOpacity
              style={styles.primaryButton}
              disabled={authBusy}
              onPress={otpSent ? handleVerifyOtp : handleRequestOtp}
            >
              <Text style={styles.primaryButtonText}>
                {authBusy
                  ? 'Please wait...'
                  : otpSent
                  ? 'Verify & Enter Cockpit'
                  : 'Send OTP Code'}
              </Text>
            </TouchableOpacity>
            <Text style={styles.metaText}>{statusMessage}</Text>
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.scroll}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.verifiedBadge}>
              ● {profile?.driver.verificationStatus ?? 'VERIFIED'}
            </Text>
            <Text style={styles.title}>{profile?.driver.user.fullName ?? session.fullName}</Text>
          </View>
          <View style={styles.wallets}>
            <Text style={styles.walletPillUsd}>
              {formatMoney(profile?.driver.walletUsdCents ?? 0, 'USD')}
            </Text>
            <Text style={styles.walletPillEur}>
              {formatMoney(profile?.driver.walletEurCents ?? 0, 'EUR')}
            </Text>
          </View>
        </View>

        {sosAlertBanner && (
          <View style={styles.sosBanner}>
            <Text style={styles.sosBannerText}>{sosAlertBanner}</Text>
          </View>
        )}

        {/* Navigation Tabs */}
        <View style={styles.tabBar}>
          {(
            [
              { id: 'radar', label: `Radar (${incomingBids.length})` },
              { id: 'trip', label: 'Active Trip' },
              { id: 'chat', label: 'Chat' },
              { id: 'wallet', label: 'Wallet' },
            ] as const
          ).map((t) => (
            <TouchableOpacity
              key={t.id}
              onPress={() => setActiveTab(t.id)}
              style={[styles.tabPill, activeTab === t.id && styles.tabPillActive]}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === t.id && styles.tabTextActive,
                ]}
              >
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* TAB 1: RADAR */}
        {activeTab === 'radar' && (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionLabel}>LIVE BIDDING RADAR</Text>
              <Text
                style={[
                  styles.netPill,
                  isConnected ? styles.netOnline : styles.netOffline,
                ]}
              >
                {isConnected ? 'Socket Online' : 'Dead Zone'}
              </Text>
            </View>
            {incomingBids.length === 0 ? (
              <Text style={styles.metaText}>
                Listening for incoming Hurghada / El Gouna / Marsa Alam / Luxor transfer requests...
              </Text>
            ) : (
              incomingBids.map((req) => (
                <View key={req.rideId} style={styles.subCard}>
                  <Text style={styles.statusText}>
                    {req.bookingRef} · {req.vehicleClass}
                  </Text>
                  <Text style={styles.metaText}>
                    {req.pickupAddress} → {req.dropoffAddress}
                  </Text>
                  <TextInput
                    style={styles.input}
                    value={offerInputs[req.rideId] ?? ''}
                    onChangeText={(val) =>
                      setOfferInputs((p) => ({ ...p, [req.rideId]: val }))
                    }
                    keyboardType="numeric"
                    placeholder={`Offer (${req.currency})`}
                  />
                  <TouchableOpacity
                    style={styles.primaryButton}
                    onPress={() => handleSubmitBid(req)}
                  >
                    <Text style={styles.primaryButtonText}>
                      Submit Counter-Offer ({req.currency})
                    </Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>
        )}

        {/* TAB 2: ACTIVE TRIP & OFFLINE TELEMETRY */}
        {activeTab === 'trip' && (
          <View style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={styles.sectionLabel}>ACTIVE TRANSFER &amp; GPS GUARD</Text>
              <Text style={styles.metaText}>Queue: {queuedCount}</Text>
            </View>

            {activeRide ? (
              <View style={styles.subCard}>
                <Text style={styles.statusText}>
                  {activeRide.bookingRef} · {activeRide.status}
                </Text>
                <Text style={styles.metaText}>
                  {activeRide.pickupAddress} → {activeRide.dropoffAddress}
                </Text>
                <View style={styles.buttonRow}>
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => handleAdvanceStatus('DRIVER_EN_ROUTE')}
                  >
                    <Text style={styles.secondaryButtonText}>En Route</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => handleAdvanceStatus('DRIVER_ARRIVED')}
                  >
                    <Text style={styles.secondaryButtonText}>Arrived</Text>
                  </TouchableOpacity>
                </View>
                <View style={styles.buttonRow}>
                  <TouchableOpacity
                    style={styles.primaryButton}
                    onPress={() => handleAdvanceStatus('IN_PROGRESS')}
                  >
                    <Text style={styles.primaryButtonText}>Start Trip</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.primaryButton, { backgroundColor: '#146C53' }]}
                    onPress={() => handleAdvanceStatus('COMPLETED')}
                  >
                    <Text style={styles.primaryButtonText}>Complete</Text>
                  </TouchableOpacity>
                </View>
                <TouchableOpacity
                  style={styles.sosButton}
                  onPress={handleTriggerSos}
                >
                  <Text style={styles.primaryButtonText}>SOS RESCUE ALERT</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={styles.metaText}>
                No active assigned ride right now.
              </Text>
            )}

            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={handleToggleTracking}
            >
              <Text style={styles.secondaryButtonText}>
                {trackingActive ? 'GPS Guard Active (15s/100m)' : 'Enable Background GPS Guard'}
              </Text>
            </TouchableOpacity>
            <Text style={styles.metaText}>{statusMessage}</Text>
          </View>
        )}

        {/* TAB 3: MONITORED CHAT */}
        {activeTab === 'chat' && (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>MONITORED GUEST CHAT</Text>
            {!activeChannelId ? (
              <Text style={styles.metaText}>
                Chat opens automatically once assigned to a ride.
              </Text>
            ) : (
              <>
                <View style={styles.buttonRow}>
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => handleSendChat('AT_HOTEL_GATE')}
                  >
                    <Text style={styles.secondaryButtonText}>At Main Gate</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.secondaryButton}
                    onPress={() => handleSendChat('CHECKPOINT_PASSPORTS')}
                  >
                    <Text style={styles.secondaryButtonText}>Ready Passports</Text>
                  </TouchableOpacity>
                </View>
                {chatMessages.map((m) => (
                  <View key={m.id} style={styles.subCard}>
                    <Text style={styles.sectionLabel}>{m.senderRole}</Text>
                    <Text style={styles.metaText}>{m.messageText}</Text>
                  </View>
                ))}
                <TextInput
                  style={styles.input}
                  value={chatInput}
                  onChangeText={setChatInput}
                  placeholder="Type message to guest..."
                />
                <TouchableOpacity
                  style={styles.primaryButton}
                  onPress={() => handleSendChat()}
                >
                  <Text style={styles.primaryButtonText}>Send Message</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {/* TAB 4: WALLET & PROFILE */}
        {activeTab === 'wallet' && (
          <View style={styles.card}>
            <Text style={styles.sectionLabel}>CHAUFFEUR WALLET &amp; LICENSE</Text>
            <Text style={styles.metaText}>
              Tourism License: {profile?.driver.tourismLicenseNumber ?? '—'} · Rating: ★{' '}
              {profile?.driver.ratingAvg ?? 5} · Trips: {profile?.driver.totalTrips ?? 0}
            </Text>
            {(profile?.ledger ?? []).map((entry) => (
              <View key={entry.id} style={styles.rowBetween}>
                <Text style={styles.metaText}>{entry.description}</Text>
                <Text style={styles.statusText}>
                  {entry.direction === 'CREDIT' ? '+' : '-'}
                  {formatMoney(entry.amountCents, entry.currency)}
                </Text>
              </View>
            ))}
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={handleSignOut}
            >
              <Text style={styles.secondaryButtonText}>Sign Out</Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F6F2' },
  scroll: { padding: 16, gap: 12 },
  heroCard: {
    backgroundColor: '#0F2936',
    borderRadius: 24,
    padding: 20,
    gap: 6,
  },
  heroTitle: { fontSize: 20, fontWeight: '700', color: '#FFFFFF' },
  heroSubtitle: { fontSize: 12, color: '#CBD5E1' },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#E6E2D8',
  },
  verifiedBadge: { fontSize: 10, fontWeight: '700', color: '#146C53' },
  title: { fontSize: 17, fontWeight: '700', color: '#13222B', marginTop: 2 },
  wallets: { flexDirection: 'row', gap: 6 },
  walletPillUsd: {
    backgroundColor: '#EDF7F3',
    color: '#146C53',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    fontSize: 11,
    fontWeight: '700',
  },
  walletPillEur: {
    backgroundColor: '#F2EFE9',
    color: '#0F2936',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    fontSize: 11,
    fontWeight: '700',
  },
  tabBar: { flexDirection: 'row', gap: 6 },
  tabPill: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E6E2D8',
  },
  tabPillActive: { backgroundColor: '#0F2936', borderColor: '#0F2936' },
  tabText: { fontSize: 11, fontWeight: '700', color: '#5A6B75' },
  tabTextActive: { color: '#FFFFFF' },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E6E2D8',
    gap: 10,
  },
  subCard: {
    backgroundColor: '#FAF9F6',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E6E2D8',
    gap: 8,
  },
  input: {
    backgroundColor: '#FAF9F6',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E6E2D8',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 12,
    color: '#13222B',
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionLabel: { fontSize: 10, fontWeight: '700', color: '#6E7D86' },
  netPill: {
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  netOnline: { backgroundColor: '#EDF7F3', color: '#146C53' },
  netOffline: { backgroundColor: '#FEF3C7', color: '#92400E' },
  statusText: { fontSize: 13, fontWeight: '700', color: '#13222B' },
  metaText: { fontSize: 12, color: '#5A6B75' },
  buttonRow: { flexDirection: 'row', gap: 8 },
  primaryButton: {
    flex: 1,
    backgroundColor: '#0F2936',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  secondaryButton: {
    flex: 1,
    backgroundColor: '#FAF9F6',
    borderRadius: 14,
    paddingVertical: 11,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E6E2D8',
  },
  secondaryButtonText: { color: '#0F2936', fontSize: 12, fontWeight: '700' },
  sosButton: {
    backgroundColor: '#DC2626',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  sosBanner: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FCA5A5',
    borderWidth: 1,
    borderRadius: 16,
    padding: 12,
  },
  sosBannerText: { color: '#DC2626', fontSize: 12, fontWeight: '700' },
});
