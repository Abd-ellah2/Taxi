# Strategic Option Evaluation, Platform Expansion & Mobile Architecture

## 1. Architectural Options Evaluated & Decisions Taken

| Domain | Option A | Option B | Selected Best Option & Why |
| :--- | :--- | :--- | :--- |
| **Guest Onboarding** | Standard Phone SMS OTP | QR Room Token + Email / WhatsApp OTP | **Option B:** European & GCC tourists in Hurghada/Marsa Alam rarely have roaming SMS enabled upon landing. Room QR (`?hotel_token=...&room=...`) gives zero-friction onboarding while binding B2B hotel attribution. |
| **Dual-Currency Pricing** | Single USD DB column + live FX multiply | Explicit `USD` & `EUR` tariff matrix + `ExchangeRateConfig` spread fallback | **Option B:** Resorts prefer clean round tariffs (e.g., `$32` / `€30`) on fixed airport routes, while distance fallback and intercity settlements convert cleanly via `ExchangeRateConfig` with a 1.5% spread buffer. |
| **Bidding Concurrency** | Optimistic UI only | Redis `SET NX PX` Lock + PostgreSQL Conditional `UPDATE` + Partial Unique Index | **Option B:** Prevents double-driver assignment if a guest and hotel concierge tap "Accept Offer" simultaneously. |
| **Maps & Routing (Egypt)** | Google Maps Platform | Mapbox GL JS + Self-hosted OSRM / PostGIS | **Hybrid (Mapbox GL JS + PostGIS):** Mapbox provides offline vector tile caching for desert highways + lower per-load cost; PostGIS `ST_Covers` guarantees deterministic zero-API-cost zone pricing. |
| **Mobile Apps (Guest & Driver)** | Flutter (Dart) | React Native (Expo) + TypeScript | **React Native (Expo):** Shares TypeScript domain contracts (`SupportedCurrency`, `OfflineTelemetryEvent`, `LiveBidEvent`) directly with `apps/api` and `apps/web`, with mature `expo-sqlite` + `expo-location` background geofencing. |

---

## 2. Mobile App Specifications (Driver & Guest - React Native Expo)

### Driver App (`apps/mobile-driver` Blueprint)
- **Background Location & Dead-Zone Queue:**
  - Uses `expo-location` (`Location.startLocationUpdatesAsync`) + `expo-task-manager` to record GPS coordinates every 15 seconds / 100 meters even when screen-locked.
  - Writes every point and trip state transition (`DRIVER_ARRIVED`, `IN_PROGRESS`, `COMPLETED`) into `expo-sqlite` (`telemetry_outbox`), flushed to `POST /v1/driver/:driverId/telemetry/sync` whenever `@react-native-community/netinfo` detects connectivity.
- **Offline Vector Map Packs:** Pre-downloads Mapbox offline regions covering *Hurghada–Safaga–Qena–Luxor*, *Marsa Alam–Edfu*, and *Aswan–Abu Simbel*.
- **Dual-Currency Cash Wallet Guard:** Displays live `USD` & `EUR` wallet balances, alerts driver when collateral drops below `$50`, and supports instant top-up via Fawry/Card or Hotel Partner Payout offset.

### Guest App / PWA (`apps/mobile-guest` + Next.js PWA)
- **Zero-Install QR PWA First:** Launches instantly from room tent-card QR codes at `/ride?hotel_token=...&room=...`.
- **Apple Pay / Google Pay + Room Folio:** `@stripe/stripe-react-native` / Stripe Payment Request Button for native 1-tap USD/EUR checkout, alongside zero-card Room Folio charging.

---

## 3. High-ROI Commercial Expansions Implemented

1. **Hotel Concierge 3-Click Dispatch & Gate Radar (`/concierge`):** Empowers resort front-desk teams to dispatch vehicles in 3 clicks, monitor approaching cars at the main security gate, track auto-adjusted flight delays, and audit their 12% monthly commission in real time.
2. **Mode C: Shared Resort Shuttles (`/shuttle` & `ShuttleService`):** Monetizes empty return legs and scheduled resort-to-airport/marina loops at per-seat `USD`/`EUR` pricing with atomic PostgreSQL seat decrements (`available_seats >= seats_booked`).
3. **Bilingual Auto-Translated Chat (`ChatTranslationService`):** Bridges Arabic-speaking chauffeurs and European/Russian guests (`AR ↔ EN/DE/RU/IT/FR`) with an offline-safe hospitality phrasebook.
4. **Flight Delay Auto-Adjustment (`FlightAndSosService`):** Automatically shifts `scheduledPickupAt` (+25 min baggage buffer) when charter flights into `HRG`, `RMF`, `LXR`, or `ASW` are delayed.
5. **High-Margin Partner Verticals (Phase 3 Roadmap):**
   - **Liveaboard & Dive Center Transfers:** Dedicated `DIVING_GEAR_RACK` add-ons & Port Ghalib / Hurghada Marina pier pickups.
   - **Nile Cruise Embarkation Sync:** Automated Luxor ↔ Aswan luggage + VIP transfer synchronization for Dahabiya and 5-star Nile cruisers.
