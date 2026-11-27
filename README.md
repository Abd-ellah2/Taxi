# Red Sea Riviera & Upper Egypt B2B2C Mobility Platform

Enterprise B2B2C Hotel Limousine, Airport Fixed-Rate Transfer, Intercity Fare Bidding, and Shared Resort Shuttle platform operating strictly in **USD ($)** and **EUR (€)** across Hurghada, El Gouna, Sahl Hasheesh, Makadi Bay, Soma Bay, Safaga, El Quseir, Marsa Alam, Wadi El Gemal, Qena/Dendera, Luxor, Edfu, Kom Ombo, Aswan, and Abu Simbel.

## Workspace Structure

- `prisma/` — PostgreSQL + PostGIS schema, GIST spatial indexes, financial integrity constraints, and corridor seed script (`seed.ts`).
- `apps/api/` — Express + Socket.io + TypeScript backend (`src/server.ts`) with QR/OTP authentication (`OtpDeliveryService`: Resend Email, WhatsApp Cloud API, `DEV_CONSOLE` fallback), Stripe PaymentIntents + Webhooks, PostGIS Geofence & Hybrid Pricing, Atomic Real-Time Bidding, Concierge 3-Click Dispatch, Mode C Shuttles, Flight Delay & SOS Dispatch, Offline Desert Telemetry Sync, AES-256-GCM Checkpoint Permit Vault (local or S3/R2 SigV4 + HTTP KMS), ECB/Frankfurter FX Sync, `/health` & `/ready` probes, and graceful `SIGTERM`/`SIGINT` shutdown.
- `apps/web/` — Next.js 14+ App Router calm mobile-first PWA (`/`, `/ride`, `/shuttle`, `/concierge`, `/driver`) configured with `output: 'standalone'` for containerized production deployments.
- `apps/mobile-driver/` — Standalone React Native (Expo) chauffeur cockpit scaffold (not part of root npm workspaces to keep Expo dependencies isolated) featuring `expo-sqlite` offline telemetry outbox, `expo-location` 15s/100m desert background tracking, `NetInfo` auto-flush, and Socket.io bidding.
- `scripts/preflight-check.mjs` — Production environment, secret strength, currency guardrail (`USD`/`EUR` only), and build artifact validator.
- `docs/` — Architecture, Security, Offline Sync, Mobile Specification, and [Deployment Guide](docs/DEPLOYMENT.md).

## Quick Start (Local Development)

1. Copy environment variables and review defaults:
   ```bash
   cp .env.example .env
   ```
2. Start PostgreSQL (`postgis/postgis:16-3.4-alpine`) and Redis (`redis:7-alpine`) via Docker Compose:
   ```bash
   docker compose up -d
   ```
3. Install dependencies & generate Prisma Client:
   ```bash
   npm install
   npm run prisma:validate
   npm run prisma:generate
   ```
4. Run migrations & seed Red Sea / Upper Egypt zones, hotels, staff, driver, and shuttles:
   ```bash
   npm run prisma:migrate
   npm run prisma:seed
   ```
5. Verify builds, automated tests, and preflight checks:
   ```bash
   npm run build:api
   npm run test:api
   npm run build:web
   npm run preflight
   ```
6. Start development servers:
   ```bash
   npm run dev:api
   npm run dev:web
   ```

## Seeded Demo Routes & Credentials

After running `npm run prisma:seed`:

- **Guest QR Onboarding (`Oberoi Sahl Hasheesh`, Room `402`):** `http://localhost:3000/ride?hotel_token=OBEROI_SAHL_01&room=402`
- **Shared Resort Shuttles (Mode C):** `http://localhost:3000/shuttle`
- **Hotel Concierge Portal:** `http://localhost:3000/concierge` — OTP login with `concierge@oberoi.example.com`
- **Chauffeur Console:** `http://localhost:3000/driver` — OTP login with `driver@redseamobility.example.com`

> When `RESEND_API_KEY` and `WHATSAPP_CLOUD_TOKEN` are unset in local dev, `OtpDeliveryService` logs the 6-digit verification code to the API console (`[OtpDeliveryService:DEV_CONSOLE]`).

## Production Deployment

Full container, TLS reverse proxy, Stripe webhook, S3/R2 permit vault, and CI/CD instructions are documented in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

Quick containerized launch:

```bash
npm run preflight
docker compose -f docker-compose.prod.yml up --build -d
docker exec redsea_api_prod npx prisma migrate deploy
docker exec redsea_api_prod npx tsx prisma/seed.ts
```

## Mobile Driver App (`apps/mobile-driver`)

`apps/mobile-driver` is intentionally excluded from root `package.json` workspaces so React Native / Expo packages never conflict with Next.js or Node.js tooling:

```bash
cd apps/mobile-driver
npm install
npm run typecheck
npm start
```
