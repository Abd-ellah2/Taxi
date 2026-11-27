import React, { useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { StatusBar } from 'expo-status-bar';
import {
  flushTelemetryOutbox,
  startDesertBackgroundTracking,
} from './src/services/background-location';
import {
  enqueueTelemetrySqlite,
  listPendingTelemetrySqlite,
} from './src/services/sqlite-outbox';
import type { SupportedCurrency } from './src/services/driver-socket';

function formatMoney(cents: number, currency: SupportedCurrency): string {
  const symbol = currency === 'EUR' ? '€' : '$';
  return `${symbol}${(cents / 100).toFixed(0)}`;
}

export default function App() {
  const [isConnected, setIsConnected] = useState<boolean>(true);
  const [queuedCount, setQueuedCount] = useState<number>(0);
  const [trackingActive, setTrackingActive] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Ready · Safaga & Hurghada Corridor'
  );

  useEffect(() => {
    listPendingTelemetrySqlite().then((rows) => setQueuedCount(rows.length));
    const unsubscribe = NetInfo.addEventListener((state) => {
      const online = Boolean(state.isConnected && state.isInternetReachable !== false);
      setIsConnected(online);
      if (online) {
        flushTelemetryOutbox()
          .then((res) => setQueuedCount(res.remaining))
          .catch(() => undefined);
      }
    });
    return () => unsubscribe();
  }, []);

  const handleToggleTracking = async () => {
    try {
      await startDesertBackgroundTracking();
      setTrackingActive(true);
      setStatusMessage('Background 15s / 100m GPS telemetry active');
    } catch (err) {
      setStatusMessage((err as Error).message);
    }
  };

  const handleRecordCheckpoint = async () => {
    const seq = Math.floor(Date.now() / 1000);
    await enqueueTelemetrySqlite({
      clientEventId: `chk_${seq}`,
      seqNumber: seq,
      eventType: 'STATUS_TRANSITION',
      lat: 26.74,
      lng: 33.93,
      offlineQueued: !isConnected,
      recordedAtIso: new Date().toISOString(),
      payload: { newStatus: 'IN_PROGRESS' },
    });
    const pending = await listPendingTelemetrySqlite();
    setQueuedCount(pending.length);
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.header}>
          <View>
            <Text style={styles.verifiedBadge}>● Tourism Police Cleared</Text>
            <Text style={styles.title}>Red Sea Chauffeur</Text>
          </View>
          <View style={styles.wallets}>
            <Text style={styles.walletPillUsd}>{formatMoney(18500, 'USD')}</Text>
            <Text style={styles.walletPillEur}>{formatMoney(14200, 'EUR')}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <View style={styles.rowBetween}>
            <Text style={styles.sectionLabel}>DESERT HIGHWAY TELEMETRY</Text>
            <Text
              style={[
                styles.netPill,
                isConnected ? styles.netOnline : styles.netOffline,
              ]}
            >
              {isConnected ? 'LTE Online' : 'Dead Zone (SQLite)'}
            </Text>
          </View>

          <Text style={styles.statusText}>{statusMessage}</Text>
          <Text style={styles.metaText}>
            SQLite Pending Queue: {queuedCount} events
          </Text>

          <View style={styles.buttonRow}>
            <TouchableOpacity
              style={styles.primaryButton}
              onPress={handleToggleTracking}
            >
              <Text style={styles.primaryButtonText}>
                {trackingActive ? 'GPS Guard On' : 'Start GPS Guard'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.secondaryButton}
              onPress={handleRecordCheckpoint}
            >
              <Text style={styles.secondaryButtonText}>+ Checkpoint Stamp</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F6F2' },
  scroll: { padding: 16, gap: 14 },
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
  verifiedBadge: { fontSize: 11, fontWeight: '700', color: '#146C53' },
  title: { fontSize: 18, fontWeight: '700', color: '#13222B', marginTop: 2 },
  wallets: { flexDirection: 'row', gap: 6 },
  walletPillUsd: {
    backgroundColor: '#EDF7F3',
    color: '#146C53',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    fontSize: 12,
    fontWeight: '700',
  },
  walletPillEur: {
    backgroundColor: '#F2EFE9',
    color: '#0F2936',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
    fontSize: 12,
    fontWeight: '700',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E6E2D8',
    gap: 10,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  sectionLabel: { fontSize: 11, fontWeight: '700', color: '#6E7D86' },
  netPill: {
    fontSize: 11,
    fontWeight: '700',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  netOnline: { backgroundColor: '#EDF7F3', color: '#146C53' },
  netOffline: { backgroundColor: '#FEF3C7', color: '#92400E' },
  statusText: { fontSize: 13, fontWeight: '600', color: '#13222B' },
  metaText: { fontSize: 12, color: '#5A6B75' },
  buttonRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
  primaryButton: {
    flex: 1,
    backgroundColor: '#0F2936',
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: 'center',
  },
  primaryButtonText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  secondaryButton: {
    flex: 1,
    backgroundColor: '#FAF9F6',
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E6E2D8',
  },
  secondaryButtonText: { color: '#13222B', fontSize: 12, fontWeight: '600' },
});
