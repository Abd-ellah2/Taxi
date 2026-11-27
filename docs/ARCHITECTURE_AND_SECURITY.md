# System Architecture & Security Checklist
**Red Sea Riviera & Upper Egypt B2B2C Hotel Limousine & Tourist Taxi Platform**

---

## 1. Offline-First Driver Telemetry & Desert Highway Resilience

Intercity tourism highways (**Qena–Safaga**, **Marsa Alam–Edfu**, **Aswan–Abu Simbel**) cross extended cellular dead zones (up to 90–140 km without reliable LTE). The Driver Mobile App (React Native Expo with `expo-sqlite` or Flutter with `drift`/SQLite) operates on an **offline-first event log**:

### Local SQLite Outbox Schema
```sql
CREATE TABLE telemetry_outbox (
  client_event_id TEXT PRIMARY KEY,      -- UUIDv4 generated on device
  ride_id TEXT,                          -- Nullable when idle/patrol
  seq_number INTEGER NOT NULL,           -- Strictly monotonic device counter
  event_type TEXT NOT NULL,              -- GPS_BREADCRUMB | STATUS_TRANSITION | WAITING_TICK
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  speed_kmh REAL,
  heading_deg INTEGER,
  payload_json TEXT,                     -- e.g. {"newStatus": "IN_PROGRESS"}
  recorded_at_iso TEXT NOT NULL,         -- UTC timestamp captured from GPS/monotonic clock
  synced INTEGER NOT NULL DEFAULT 0      -- 0 = queued, 1 = acknowledged by API
);
```

### Sync & Reconciliation Flow
1. **Local State Machine First:** Tapping *Arrived at Checkpoint*, *Start Trip*, or *Complete Trip* inside a dead zone updates the driver's local UI immediately and writes an immutable `STATUS_TRANSITION` event to `telemetry_outbox` with `offline_queued = true` and `recorded_at_iso`.
2. **Background Connectivity Watcher:** When `NetInfo` / OS reachability detects LTE/4G restoration, a background worker drains `telemetry_outbox` in batches of 50 ordered by `seq_number ASC` to `POST /v1/driver/telemetry/sync`.
3. **Idempotent Replay & Anti-Tampering:**
   - The backend (`OfflineTelemetrySyncService`) deduplicates via `UNIQUE(client_event_id)` in PostgreSQL so flaky handoffs never double-count waiting fees or duplicate breadcrumbs.
   - Server validates `recorded_at_iso` against device monotonic drift and PostGIS route progression before finalizing `waitingFeeCents`.

---

## 2. Checkpoint Permit Vault: Passport Encryption & 24h Auto-Purge

Egyptian Tourism Police require passenger manifests for desert convoy checkpoints. Storing unencrypted tourist passport scans creates severe GDPR and data-breach liability.

### Cryptographic Envelope Flow
1. **Direct Encrypted Ingestion:** Guest uploads passport photo over TLS 1.3 (`POST /v1/rides/:id/permits`). The API server buffers the image **in memory only** (never writes plaintext to `/tmp`).
2. **Per-Record AES-256-GCM Envelope Encryption:**
   - Generates a fresh 256-bit Data Encryption Key (`DEK`) + 96-bit random IV.
   - Encrypts the passport image with `aes-256-gcm`, producing ciphertext + 128-bit authentication tag.
   - Wraps the `DEK` using Cloud KMS (`KmsKeyWrapper.wrapDataKey`) and immediately zeroes the plaintext `DEK` buffer (`dek.fill(0)`).
   - Stores ciphertext in a private, versionless object-storage bucket (`permits/{rideId}/{rand}.bin`) with **zero public ACLs**.
3. **24-Hour Post-Ride Auto-Purge Worker (`CheckpointPermitVaultService.runAutoPurgeBatch`):**
   - When a ride transitions to `COMPLETED`, `purge_scheduled_at` is anchored to `completedAt + 24 hours`.
   - A scheduled worker runs every 15 minutes querying `status != 'PURGED' AND purge_scheduled_at <= NOW()`.
   - Deletes the object blob from S3/GCS, overwrites `encrypted_data_key`, `encryption_iv`, `encryption_auth_tag`, and `passenger_full_name` with `[PURGED]`/`SHREDDED`, and sets `status = 'PURGED'` + `purged_at = NOW()`.

---

## 3. B2B Hotel Monthly Settlement & Commission Flow

Hotels operate in **USD** or **EUR** (`Hotel.billingCurrency`) and earn automated commissions (`Hotel.commissionRateBps`, e.g., `1200` bps = 12%) across all three payment methods:

1. **Stripe Card / Apple Pay / Google Pay (`STRIPE_CARD`):**
   - Platform captures gross fare in guest's chosen `USD` or `EUR` via Stripe PaymentIntent (avoiding dynamic currency conversion).
   - Upon ride completion, `WalletLedger` credits `driverNetCents` to the driver's `USD` or `EUR` wallet; `hotelCommissionCents` accrues as a **payable from Platform to Hotel** on the monthly statement.
2. **Post to Room Charge (`HOTEL_ROOM_FOLIO`):**
   - Validated against `Hotel.allowRoomFolioCharge` and `Hotel.maxRoomFolioRideCents`.
   - Real-time webhook pushes folio line-item (`bookingRef`, `roomNumber`, `amountCents`, `currency`) to the hotel PMS (Opera / Mews / Protel).
   - Hotel collects cash/card from guest at check-out. On the monthly statement, `grossRoomFolioCents` is a **receivable from Hotel to Platform**, offset by `hotelCommissionCents`.
3. **Cash in USD / EUR (`CASH_DRIVER`):**
   - Driver collects cash directly from the guest in `USD` or `EUR`.
   - At bid acceptance / ride lock, `BiddingEngineService` atomically debits `hotelCommissionCents + platformCommissionCents` from the driver's pre-funded digital wallet (`WalletLedger` `DEBIT`), ensuring the driver cannot accept cash rides below `minRequiredWalletUsdCents`.
4. **Monthly Netting (`HotelInvoice`):**
   - On the 1st of each month (02:00 UTC), the settlement job aggregates all completed rides for the prior month per hotel:
     $$\text{netPayableByHotel} = \sum \text{RoomFolioGross} - \sum \text{HotelCommissionEarned (All Payment Methods)}$$
   - Generates a PDF + CSV reconciliation pack with a 7-day dispute window before SEPA (EUR) / SWIFT-ACH (USD) settlement.

---

## 4. SOS & Rescue Dispatch Protocol

- Triggering **SOS** from either Guest PWA or Driver App emits an elevated priority event with current GPS coordinates:
  1. Creates a `SosIncident` record (`status = 'TRIGGERED'`).
  2. Immediately notifies the bound **Hotel Security Hotline** (`Hotel.securityHotline`) and **Platform 24/7 Dispatch Console** via WebSocket + SMS/Voice webhook.
  3. Queries Redis `GEOSEARCH` (`drivers:geo:online`) within 30 km to alert verified standby drivers for emergency passenger transfer/rescue.

---

## 5. Production Security Checklist

- [x] **Strict Dual-Currency Guardrail:** DB enum `Currency ('USD', 'EUR')` + runtime `assertSupportedCurrency()` reject any `EGP` or unapproved currency across API, DB, and UI.
- [x] **QR Session Hardening:** `hotel_token` maps to signed short-lived Guest JWTs scoped strictly to `(hotelId, roomNumber, guestId)` with rate-limited WhatsApp/Email OTP upgrade for high-value charters.
- [x] **Atomic Ride Locking:** Redis `SET NX PX` distributed lock + PostgreSQL conditional `UPDATE ... WHERE status = 'BIDDING_OPEN'` + partial unique index `uq_ride_accepted_bid` eliminate double-booking race conditions.
- [x] **Socket.io Room Isolation:** Handshake middleware authenticates JWT claims and restricts `ride:join` / `bid:accept` exclusively to the ride's `guestId` or authorized `HotelStaff` (`dispatchedByUserId`).
- [x] **Zero Float Financial Math:** All monetary columns and calculations use integer minor units (`*Cents`) and basis points (`*Bps`).
