# Production Deployment Guide

This guide covers building, configuring, migrating, and operating the **Red Sea Riviera & Upper Egypt B2B2C Mobility Platform** in production using `docker-compose.prod.yml`, PostgreSQL + PostGIS, Redis, encrypted cloud permit storage, and TLS reverse proxying.

---

## 1. Prerequisites & Secrets Checklist

Before starting containers in production, ensure `.env` (see [`.env.example`](../.env.example)) is populated with live values:

1. **Strict Currency Policy:** Only `USD` and `EUR` are supported across pricing, bidding, wallets, Stripe charges, and environment settings (`EGP` is rejected at runtime and in `scripts/preflight-check.mjs`).
2. **Database & Cache:**
   - `DATABASE_URL` pointing to PostgreSQL 16 + PostGIS (`postgis/postgis:16-3.4-alpine`)
   - `REDIS_URL` pointing to Redis 7+ (`redis://redis:6379`)
3. **Authentication & Payment Secrets:**
   - `JWT_SECRET`: Unique random secret of **32+ characters** (`openssl rand -hex 32`)
   - `STRIPE_SECRET_KEY`: Live key (`sk_live_...`) or test key (`sk_test_...`)
   - `STRIPE_WEBHOOK_SECRET`: Webhook signing secret (`whsec_...`)
   - `NEXT_PUBLIC_API_URL`: Public HTTPS origin of the API (baked into the Next.js build via Docker build arg)
4. **Encrypted Checkpoint Permit Vault (AES-256-GCM + Envelope Encryption):**
   - `PERMIT_VAULT_MASTER_KEY`: Valid 64-hex-character (32-byte) AES-256 master key (`openssl rand -hex 32`)
   - Optional HashiCorp Vault Transit KMS: `KMS_HTTP_ENDPOINT`, `KMS_HTTP_TOKEN`, `KMS_KEY_NAME`
   - Storage backend: set `PERMIT_STORAGE_DRIVER="s3"` with `PERMIT_S3_ENDPOINT`, `PERMIT_S3_BUCKET`, `PERMIT_S3_REGION`, `PERMIT_S3_ACCESS_KEY_ID`, `PERMIT_S3_SECRET_ACCESS_KEY` (supports AWS S3, Cloudflare R2, MinIO, or GCS S3-interop). Defaults to `local` mounted volume `/app/.vault_permits`.
5. **OTP Delivery Providers (Optional until live SMS/Email):**
   - Email: `RESEND_API_KEY`, `RESEND_FROM_EMAIL`
   - WhatsApp: `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_OTP_TEMPLATE_NAME`
   - Fallback when unset: logs OTP codes in `DEV_CONSOLE` mode.
6. **Live FX Sync:**
   - `ExchangeRateService.fetchAndSyncFromUpstream()` periodically syncs `USD <-> EUR` from `api.frankfurter.app` (ECB) with a 4-second timeout and falls back to `FX_SYNC_USD_EUR` (default `0.92`) plus admin-defined spread (`150` bps).

Run the automated preflight validator before deploying:

```bash
npm run preflight
```

---

## 2. Build & Start the Production Stack

Build multi-stage Alpine images (`apps/api/Dockerfile` and `apps/web/Dockerfile`) and start Postgres/PostGIS, Redis, API, and Web PWA:

```bash
docker compose -f docker-compose.prod.yml up --build -d
```

Check container health:

```bash
docker compose -f docker-compose.prod.yml ps
```

---

## 3. Database Migrations & Corridor Seeding

Run Prisma production migrations once `redsea_postgres_prod` is healthy, then optionally run the idempotent seed script for Hurghada/Marsa Alam/Luxor/Aswan geofence zones, tariffs, add-ons, partner hotel, concierge staff, driver, and shuttles:

```bash
docker exec redsea_api_prod npx prisma migrate deploy
docker exec redsea_api_prod npx tsx prisma/seed.ts
```

---

## 4. Stripe Webhooks Configuration

### Live Production Endpoint

In the Stripe Dashboard, create a webhook endpoint pointing to:

```text
https://api.your-domain.com/v1/webhooks/stripe
```

Subscribe to `payment_intent.succeeded` and `payment_intent.payment_failed`, and store the resulting signing secret in `STRIPE_WEBHOOK_SECRET`.

### Local / Staging Verification with Stripe CLI

```bash
stripe listen --forward-to localhost:4000/v1/webhooks/stripe
```

---

## 5. Reverse Proxy & TLS (Nginx / Caddy)

Terminate HTTPS at your edge proxy so both REST calls (`/v1/*`) and Socket.io WebSocket upgrades (`/socket.io/*`) are forwarded cleanly.

### Caddy Example (`Caddyfile`)

```caddy
api.your-domain.com {
  reverse_proxy 127.0.0.1:4000
}

app.your-domain.com {
  reverse_proxy 127.0.0.1:3000
}
```

### Nginx Example

```nginx
server {
    listen 443 ssl http2;
    server_name api.your-domain.com;

    # ssl_certificate /etc/letsencrypt/live/api.your-domain.com/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/api.your-domain.com/privkey.pem;

    location /socket.io/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

> Ensure `NEXT_PUBLIC_API_URL=https://api.your-domain.com` is passed at build time (`docker-compose.prod.yml` passes it via `build.args`) so the Next.js standalone bundle targets the HTTPS API endpoint.

---

## 6. Health Probes, Workers & Graceful Shutdown

- **Liveness probe:** `GET /health` — returns `{ status: "ok", currencies: ["USD", "EUR"], vaultMode }`.
- **Readiness probe:** `GET /ready` — verifies PostgreSQL (`SELECT 1`) and Redis (`PING`) connectivity and reports latency; returns HTTP `503` if degraded.
- **Background workers:** Started automatically inside `createAppServer()` (`startBackgroundWorkers`) to purge expired checkpoint passport files after 24 hours and refresh `USD <-> EUR` exchange rates.
- **Graceful shutdown:** Handling `SIGTERM` and `SIGINT`, the API stops background intervals, closes Socket.io and HTTP servers to drain active requests, and cleanly disconnects Prisma and Redis.

---

## 7. CI/CD Verification Pipeline

GitHub Actions (`.github/workflows/ci.yml`) automatically runs on pushes and pull requests to `main`/`master`:
1. Workspace install (`apps/api` and `apps/web`)
2. `npx prisma validate` & `npx prisma generate`
3. `npm run build:api` & `npm run test:api`
4. `npx --workspace=apps/web tsc --noEmit` & `npm run build:web`
