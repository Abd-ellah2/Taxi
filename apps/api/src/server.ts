// ============================================================================
// Red Sea Riviera & Upper Egypt Mobility Platform - Production Express + Socket.io
// ============================================================================

import http from 'http';
import express, { type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { Server as SocketIoServer } from 'socket.io';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import type { z } from 'zod';

import { AuthService } from './services/auth.service';
import { OtpDeliveryService } from './services/otp-delivery.service';
import {
  type AuthenticatedRequest,
  createRequireAuth,
  createSocketAuthMiddleware,
  requireRoles,
} from './middleware/auth.middleware';
import { ExchangeRateService } from './services/fx.service';
import { GeofencePricingService } from './services/geofence-pricing.service';
import { BiddingEngineService } from './services/bidding.service';
import { ShuttleService } from './services/shuttle.service';
import { FlightAndSosService } from './services/flight-sos.service';
import { ConciergeService } from './services/concierge.service';
import { ChatTranslationService } from './services/chat-translation.service';
import { StripePaymentService } from './services/stripe-payment.service';
import { RideLifecycleService } from './services/ride.service';
import { BookingService } from './services/booking.service';
import { ChatService } from './services/chat.service';
import { BiddingRealtimeGateway } from './realtime/bidding.gateway';
import { OfflineTelemetrySyncService } from './workers/offline-sync.service';
import { CheckpointPermitVaultService } from './workers/passport-purge.worker';
import { startBackgroundWorkers } from './workers/local-vault-adapters';
import { createPermitVaultAdapters } from './workers/cloud-vault-adapters';
import { assertSupportedCurrency } from './types/domain';
import {
  AdvanceQuoteRequestSchema,
  AssignDriverSchema,
  CancelBookingSchema,
  ConfirmDepositSchema,
  ConciergeDispatchSchema,
  CreateAdvanceBookingSchema,
  CreateRideSchema,
  FlightWebhookSchema,
  OtpRequestSchema,
  OtpVerifySchema,
  QrSessionRequestSchema,
  QuoteRequestSchema,
  ReserveShuttleSchema,
  SendChatMessageSchema,
  SettleRemainderSchema,
  SosTriggerSchema,
  TelemetrySyncSchema,
} from './validation/schemas';

const PORT = Number(process.env.PORT ?? 4000);
const DATABASE_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const JWT_SECRET =
  process.env.JWT_SECRET ?? 'dev_only_local_jwt_secret_change_in_production_2026';
const STRIPE_SECRET_KEY =
  process.env.STRIPE_SECRET_KEY ?? 'sk_test_dev_placeholder';
const STRIPE_WEBHOOK_SECRET =
  process.env.STRIPE_WEBHOOK_SECRET ?? 'whsec_dev_placeholder';
const PERMIT_MASTER_KEY =
  process.env.PERMIT_VAULT_MASTER_KEY ??
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new Error(`Validation failed: ${details}`);
  }
  return parsed.data;
}

export async function createAppServer() {
  const prisma = new PrismaClient({
    datasources: DATABASE_URL ? { db: { url: DATABASE_URL } } : undefined,
  });
  const redis = new Redis(REDIS_URL);

  const app = express();
  app.use(helmet());
  app.use(cors());

  const httpServer = http.createServer(app);
  const io = new SocketIoServer(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  });

  // Wire domain services
  const otpDelivery = new OtpDeliveryService({
    resendApiKey: process.env.RESEND_API_KEY,
    resendFromEmail: process.env.RESEND_FROM_EMAIL,
    whatsappToken: process.env.WHATSAPP_CLOUD_TOKEN,
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    whatsappTemplateName: process.env.WHATSAPP_OTP_TEMPLATE_NAME,
  });
  const authService = new AuthService(prisma, redis, JWT_SECRET, otpDelivery);
  const fxService = new ExchangeRateService(prisma, redis);
  const pricingService = new GeofencePricingService(prisma, fxService);
  const biddingEngine = new BiddingEngineService(prisma, redis, fxService);
  const shuttleService = new ShuttleService(prisma);
  const flightSosService = new FlightAndSosService(prisma, redis, io);
  const conciergeService = new ConciergeService(prisma, pricingService);
  const chatService = new ChatTranslationService();
  const stripeService = new StripePaymentService(
    prisma,
    STRIPE_SECRET_KEY,
    STRIPE_WEBHOOK_SECRET
  );
  const offlineSyncService = new OfflineTelemetrySyncService(prisma);

  const vaultAdapters = createPermitVaultAdapters({
    ...process.env,
    PERMIT_VAULT_MASTER_KEY: PERMIT_MASTER_KEY,
  });
  const permitVault = new CheckpointPermitVaultService(
    prisma,
    vaultAdapters.storage,
    vaultAdapters.kms
  );
  const rideService = new RideLifecycleService(
    prisma,
    pricingService,
    biddingEngine,
    permitVault
  );
  const chatMonitoredService = new ChatService(prisma, io, chatService);
  const bookingService = new BookingService(
    prisma,
    pricingService,
    stripeService
  );

  const requireAuth = createRequireAuth(authService);

  // Stripe Webhook MUST receive raw Buffer before express.json() parses body
  app.post(
    '/v1/webhooks/stripe',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      try {
        const sig = req.headers['stripe-signature'];
        if (!sig || Array.isArray(sig)) {
          res.status(400).json({ error: 'Missing stripe-signature header.' });
          return;
        }
        const result = await stripeService.handleWebhook(req.body as Buffer, sig);
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.use(express.json({ limit: '6mb' }));

  // Socket.io JWT authentication + Bidding + Bilingual Chat
  io.use(createSocketAuthMiddleware(authService));
  const biddingGateway = new BiddingRealtimeGateway(io, biddingEngine);
  biddingGateway.registerHandlers();

  io.on('connection', (socket) => {
    socket.on('chat:join', (channelId: string) => {
      socket.join(`chat:${channelId}`);
    });

    socket.on('admin:join_monitor', () => {
      socket.join('admin:chat_monitor');
    });

    socket.on(
      'ride:chat',
      async (payload: {
        id: string;
        rideId: string;
        senderRole: 'GUEST' | 'DRIVER' | 'CONCIERGE';
        sourceLanguage: 'EN' | 'DE' | 'RU' | 'IT' | 'FR' | 'AR';
        targetLanguage: 'EN' | 'DE' | 'RU' | 'IT' | 'FR' | 'AR';
        textOrPhraseKey: string;
      }) => {
        const translated = await chatService.translateMessage(payload);
        io.to(`ride:${payload.rideId}`).emit('ride:chat_message', translated);
      }
    );
  });

  // --------------------------------------------------------------------------
  // Public Health, Auth & FX Routes
  // --------------------------------------------------------------------------
  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      currencies: ['USD', 'EUR'],
      vaultMode: vaultAdapters.mode,
    });
  });

  app.get('/ready', async (_req: Request, res: Response) => {
    const start = Date.now();
    try {
      await prisma.$queryRaw`SELECT 1`;
      const pong = await redis.ping();
      res.json({
        status: 'ready',
        postgres: 'ok',
        redis: pong === 'PONG' ? 'ok' : pong,
        latencyMs: Date.now() - start,
      });
    } catch (err) {
      res.status(503).json({
        status: 'degraded',
        error: (err as Error).message,
      });
    }
  });

  app.post('/v1/auth/qr-session', async (req: Request, res: Response) => {
    try {
      const payload = parseBody(QrSessionRequestSchema, req.body);
      const session = await authService.createQrGuestSession(payload);
      res.status(201).json(session);
    } catch (err) {
      res.status(401).json({ error: (err as Error).message });
    }
  });

  app.post('/v1/auth/otp/request', async (req: Request, res: Response) => {
    try {
      const payload = parseBody(OtpRequestSchema, req.body);
      const result = await authService.issueOtp(payload);
      res.json(result);
    } catch (err) {
      res.status(429).json({ error: (err as Error).message });
    }
  });

  app.post('/v1/auth/otp/verify', async (req: Request, res: Response) => {
    try {
      const payload = parseBody(OtpVerifySchema, req.body);
      const result = await authService.verifyOtp(payload);
      res.json(result);
    } catch (err) {
      res.status(401).json({ error: (err as Error).message });
    }
  });

  app.get('/v1/fx/:from/:to', async (req: Request, res: Response) => {
    try {
      const from = String(req.params.from).toUpperCase();
      const to = String(req.params.to).toUpperCase();
      assertSupportedCurrency(from);
      assertSupportedCurrency(to);
      const rate = await fxService.getEffectiveRate(from, to);
      res.json({ from, to, ...rate });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/v1/hotels/resolve/:qrToken', async (req: Request, res: Response) => {
    try {
      const rows = await prisma.$queryRaw<
        Array<{
          id: string;
          name: string;
          corridor: string;
          billing_currency: string;
          allow_room_folio_charge: boolean;
          lat: number;
          lng: number;
        }>
      >`
        SELECT
          id::text,
          name,
          corridor::text,
          billing_currency::text,
          allow_room_folio_charge,
          ST_Y(COALESCE(gate_pickup_point, location)) AS lat,
          ST_X(COALESCE(gate_pickup_point, location)) AS lng
        FROM hotels
        WHERE qr_access_token = ${String(req.params.qrToken)}
          AND is_active = true
        LIMIT 1;
      `;
      if (!rows.length) {
        res.status(404).json({ error: 'Hotel QR token not found.' });
        return;
      }
      const h = rows[0];
      res.json({
        hotelId: h.id,
        hotelName: h.name,
        corridor: h.corridor,
        billingCurrency: h.billing_currency,
        allowRoomFolioCharge: h.allow_room_folio_charge,
        pickupCoords: { lat: h.lat, lng: h.lng },
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --------------------------------------------------------------------------
  // Quotes & Guest Ride Lifecycle
  // --------------------------------------------------------------------------
  app.post('/v1/quotes', async (req: Request, res: Response) => {
    try {
      const payload = parseBody(QuoteRequestSchema, req.body);
      const quote = await pricingService.calculateQuote(payload);
      res.json(quote);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get(
    '/v1/rides/:rideId',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const ride = await prisma.ride.findUnique({
          where: { id: String(req.params.rideId) },
          include: {
            bids: {
              where: { status: { in: ['PENDING', 'ACCEPTED'] } },
              include: {
                driver: {
                  select: {
                    user: { select: { fullName: true } },
                    totalTrips: true,
                  },
                },
              },
              orderBy: { createdAt: 'desc' },
            },
            driver: {
              select: {
                id: true,
                ratingAvg: true,
                spokenLanguages: true,
                user: { select: { fullName: true } },
              },
            },
            vehicle: {
              select: { make: true, model: true, plateNumber: true, color: true },
            },
          },
        });
        if (!ride) {
          res.status(404).json({ error: 'Ride not found.' });
          return;
        }
        const canAccess =
          ride.guestId === req.auth!.sub ||
          ride.driverId === req.auth!.driverId ||
          (ride.hotelId && ride.hotelId === req.auth!.hotelId) ||
          req.auth!.role === 'PLATFORM_ADMIN';
        if (!canAccess) {
          res.status(403).json({ error: 'Forbidden.' });
          return;
        }
        res.json(ride);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/rides',
    requireAuth,
    requireRoles('GUEST', 'HOTEL_CONCIERGE', 'PLATFORM_ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(CreateRideSchema, req.body);
        const created = await rideService.createGuestRide({
          ...payload,
          guestId: req.auth!.sub,
          hotelId: req.auth!.hotelId,
          roomNumber: req.auth!.roomNumber,
        });

        if (created.status === 'BIDDING_OPEN') {
          const { nearbyDriverIds } = await biddingEngine.createBiddingRoom({
            rideId: created.rideId,
            bookingRef: created.bookingRef,
            currency: payload.currency,
            vehicleClass: payload.vehicleClass,
            pickupLat: payload.pickup.lat,
            pickupLng: payload.pickup.lng,
            pickupAddress: payload.pickupAddress,
            dropoffAddress: payload.dropoffAddress,
            proposedFareCents:
              payload.proposedFareCents ?? created.quote.baseFareCents,
            recommendedMinCents:
              created.quote.recommendedMinCents ?? created.quote.baseFareCents,
            recommendedMaxCents:
              created.quote.recommendedMaxCents ?? created.quote.baseFareCents,
            paymentMethod: payload.paymentMethod,
            expiresAt: new Date(created.biddingExpiresAt!),
          });

          biddingGateway.dispatchNewBiddingRequest(nearbyDriverIds, {
            rideId: created.rideId,
            bookingRef: created.bookingRef,
            currency: payload.currency,
            proposedFareCents:
              payload.proposedFareCents ?? created.quote.baseFareCents,
            recommendedMinCents:
              created.quote.recommendedMinCents ?? created.quote.baseFareCents,
            recommendedMaxCents:
              created.quote.recommendedMaxCents ?? created.quote.baseFareCents,
            pickupAddress: payload.pickupAddress,
            dropoffAddress: payload.dropoffAddress,
            vehicleClass: payload.vehicleClass,
            requiresCheckpointPermit: created.quote.requiresCheckpointPermit,
            expiresAt: created.biddingExpiresAt!,
          });
        }

        res.status(201).json(created);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/rides/:rideId/payment-intent',
    requireAuth,
    requireRoles('GUEST', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const ride = await prisma.ride.findUnique({
          where: { id: String(req.params.rideId) },
        });
        if (!ride || ride.guestId !== req.auth!.sub) {
          res.status(404).json({ error: 'Ride not found.' });
          return;
        }
        const amountCents =
          ride.agreedFareCents ?? ride.baseFareCents + ride.addonsTotalCents;
        const intent = await stripeService.createRidePaymentIntent({
          rideId: ride.id,
          userId: req.auth!.sub,
          amountCents,
          currency: ride.currency as 'USD' | 'EUR',
          idempotencyKey: `pi:${ride.id}:${amountCents}`,
          bookingRef: ride.bookingRef,
        });
        res.json(intent);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/rides/:rideId/complete',
    requireAuth,
    requireRoles('DRIVER'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        if (!req.auth!.driverId) {
          res.status(403).json({ error: 'Driver profile required.' });
          return;
        }
        const updated = await rideService.completeRide(
          String(req.params.rideId),
          req.auth!.driverId
        );
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/rides/:rideId/permits',
    requireAuth,
    requireRoles('GUEST', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const {
          highwayCorridor,
          passengerFullName,
          nationality,
          passportNumber,
          imageBase64,
        } = req.body as {
          highwayCorridor: string;
          passengerFullName: string;
          nationality: string;
          passportNumber: string;
          imageBase64: string;
        };

        const ride = await prisma.ride.findUnique({
          where: { id: String(req.params.rideId) },
          select: { id: true, estimatedDurationMin: true, createdAt: true },
        });
        if (!ride) {
          res.status(404).json({ error: 'Ride not found.' });
          return;
        }

        const estimatedCompletion = new Date(
          ride.createdAt.getTime() + ride.estimatedDurationMin * 60_000
        );
        const result = await permitVault.storeEncryptedPassport({
          rideId: ride.id,
          highwayCorridor,
          passengerFullName,
          nationality,
          passportNumber,
          imageBuffer: Buffer.from(imageBase64, 'base64'),
          estimatedCompletionAt: estimatedCompletion,
        });
        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Hotel Concierge 3-Click Dispatch, Gate Monitor & Monthly Settlement
  // --------------------------------------------------------------------------
  app.post(
    '/v1/concierge/dispatch',
    requireAuth,
    requireRoles('HOTEL_CONCIERGE', 'PLATFORM_ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(ConciergeDispatchSchema, req.body);
        const result = await conciergeService.dispatchForGuest({
          ...payload,
          staffUserId: req.auth!.sub,
        });

        if (result.status === 'BIDDING_OPEN') {
          const { nearbyDriverIds } = await biddingEngine.createBiddingRoom({
            rideId: result.rideId,
            bookingRef: result.bookingRef,
            currency: payload.currency,
            vehicleClass: payload.vehicleClass,
            pickupLat: 27.04,
            pickupLng: 33.89,
            pickupAddress: 'Hotel Main Gate',
            dropoffAddress: payload.dropoffAddress,
            proposedFareCents: result.quote.baseFareCents,
            recommendedMinCents:
              result.quote.recommendedMinCents ?? result.quote.baseFareCents,
            recommendedMaxCents:
              result.quote.recommendedMaxCents ?? result.quote.baseFareCents,
            paymentMethod: payload.paymentMethod,
            expiresAt: new Date(Date.now() + 15 * 60_000),
          });

          biddingGateway.dispatchNewBiddingRequest(nearbyDriverIds, {
            rideId: result.rideId,
            bookingRef: result.bookingRef,
            currency: payload.currency,
            proposedFareCents: result.quote.baseFareCents,
            recommendedMinCents:
              result.quote.recommendedMinCents ?? result.quote.baseFareCents,
            recommendedMaxCents:
              result.quote.recommendedMaxCents ?? result.quote.baseFareCents,
            pickupAddress: 'Hotel Main Gate',
            dropoffAddress: payload.dropoffAddress,
            vehicleClass: payload.vehicleClass,
            requiresCheckpointPermit: result.quote.requiresCheckpointPermit,
            expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(),
          });
        }
        res.status(201).json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/concierge/hotels/:hotelId/gate-monitor',
    requireAuth,
    requireRoles('HOTEL_CONCIERGE', 'HOTEL_FINANCE', 'PLATFORM_ADMIN'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const hotelId = String(req.params.hotelId);
        if (
          req.auth!.role !== 'PLATFORM_ADMIN' &&
          req.auth!.hotelId !== hotelId
        ) {
          res.status(403).json({ error: 'Forbidden for another hotel.' });
          return;
        }
        const rides = await conciergeService.getLiveGateMonitor(hotelId);
        res.json({ rides });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/concierge/hotels/:hotelId/invoices',
    requireAuth,
    requireRoles('HOTEL_FINANCE', 'PLATFORM_ADMIN'),
    async (req: Request, res: Response) => {
      try {
        const { year, monthZeroIndexed } = req.body as {
          year: number;
          monthZeroIndexed: number;
        };
        const invoice = await conciergeService.generateMonthlyInvoice(
          String(req.params.hotelId),
          year,
          monthZeroIndexed
        );
        res.json(invoice);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Mode C: Shared Resort Shuttles
  // --------------------------------------------------------------------------
  app.get('/v1/shuttles', async (req: Request, res: Response) => {
    try {
      const currency = String(req.query.currency ?? 'USD').toUpperCase();
      assertSupportedCurrency(currency);
      const schedules = await shuttleService.listUpcomingSchedules({
        originCorridor: req.query.origin ? String(req.query.origin) : undefined,
        destinationCorridor: req.query.destination
          ? String(req.query.destination)
          : undefined,
        currency,
      });
      res.json({ schedules });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/v1/shuttles/reserve',
    requireAuth,
    requireRoles('GUEST', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(ReserveShuttleSchema, req.body);
        const reservation = await shuttleService.reserveSeats({
          ...payload,
          guestId: req.auth!.sub,
          hotelId: payload.hotelId ?? req.auth!.hotelId,
        });
        res.status(201).json(reservation);
      } catch (err) {
        res.status(409).json({ error: (err as Error).message });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Offline Desert Highway Telemetry Sync & SOS / Flight Webhooks
  // --------------------------------------------------------------------------
  app.post(
    '/v1/driver/:driverId/telemetry/sync',
    requireAuth,
    requireRoles('DRIVER'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const driverId = String(req.params.driverId);
        if (req.auth!.driverId !== driverId) {
          res.status(403).json({ error: 'Cannot sync another driver telemetry.' });
          return;
        }
        const payload = parseBody(TelemetrySyncSchema, req.body);
        const result = await offlineSyncService.syncBatch(
          driverId,
          payload.events
        );
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/rides/:rideId/sos',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(SosTriggerSchema, req.body);
        const sos = await flightSosService.triggerSos({
          rideId: String(req.params.rideId),
          triggeredByUserId: req.auth!.sub,
          driverId: req.auth!.driverId,
          location: payload.location,
        });
        res.status(201).json(sos);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post('/v1/flights/webhook', async (req: Request, res: Response) => {
    try {
      const payload = parseBody(FlightWebhookSchema, req.body);
      const updated = await flightSosService.handleFlightUpdate(payload);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // --------------------------------------------------------------------------
  // Standalone Advance Bookings & 30% Deposit (Pure Fixed Rates)
  // --------------------------------------------------------------------------
  app.post('/v1/bookings/quote', async (req: Request, res: Response) => {
    try {
      const payload = parseBody(AdvanceQuoteRequestSchema, req.body);
      const quote = await bookingService.calculateAdvanceQuote({
        ...payload,
        scheduledPickupAt: new Date(payload.scheduledPickupAt),
      });
      res.json(quote);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/v1/bookings', async (req: Request, res: Response) => {
    try {
      let guestId: string;
      let guestToken: string | null = null;

      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.split(' ')[1];
        const claims = authService.verifyToken(token);
        guestId = claims.sub;
      } else {
        const contactEmail =
          typeof req.body?.guestEmail === 'string' ? req.body.guestEmail : undefined;
        const contactPhone =
          typeof req.body?.guestPhone === 'string' ? req.body.guestPhone : undefined;
        const guestName =
          typeof req.body?.guestName === 'string' ? req.body.guestName : 'Travel Guest';
        const currency = req.body?.currency === 'EUR' ? 'EUR' : 'USD';

        let user = null;
        if (contactEmail) {
          user = await prisma.user.findUnique({
            where: { email: contactEmail.toLowerCase().trim() },
          });
        }
        if (!user) {
          user = await prisma.user.create({
            data: {
              fullName: guestName,
              email: contactEmail?.toLowerCase().trim() ?? null,
              whatsappPhone: contactPhone ?? null,
              role: 'GUEST',
              authMethod: 'QR_GUEST_TOKEN',
              preferredCurrency: currency,
              isVerified: true,
            },
          });
        }
        guestId = user.id;
        guestToken = authService.signToken({
          sub: user.id,
          role: 'GUEST',
          currency,
        });
      }

      const payload = parseBody(CreateAdvanceBookingSchema, req.body);
      const created = await bookingService.createAdvanceBooking({
        ...payload,
        guestId,
        scheduledPickupAt: new Date(payload.scheduledPickupAt),
      });

      res.status(201).json({
        ...created,
        accessToken: guestToken,
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/v1/bookings/:rideId/deposit/intent',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const ride = await prisma.ride.findUnique({
          where: { id: String(req.params.rideId) },
        });
        if (!ride) {
          res.status(404).json({ error: 'Booking not found.' });
          return;
        }
        const depositAmountCents =
          ride.depositAmountCents ?? Math.round(ride.baseFareCents * 0.3);
        const idempotencyKey = `dep_${ride.id}_${depositAmountCents}`;

        const intent = await stripeService.createRidePaymentIntent({
          rideId: ride.id,
          userId: req.auth!.sub,
          amountCents: depositAmountCents,
          currency: ride.currency as 'USD' | 'EUR',
          idempotencyKey,
          bookingRef: `${ride.bookingRef}-DEP`,
        });

        res.json({
          ...intent,
          depositAmountCents,
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/bookings/:rideId/deposit/confirm',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(ConfirmDepositSchema, req.body);
        const updated = await bookingService.confirmDeposit({
          rideId: String(req.params.rideId),
          stripePaymentIntentId: payload.stripePaymentIntentId,
          amountCents: payload.amountCents,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/bookings/:rideId/cancel',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(CancelBookingSchema, req.body);
        const cancelled = await bookingService.cancelBooking({
          rideId: String(req.params.rideId),
          cancelledBy: req.auth!.role === 'DRIVER' ? 'DRIVER' : 'GUEST',
          reason: payload.reason,
        });
        res.json(cancelled);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/bookings/my',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const rides = await prisma.ride.findMany({
          where: {
            OR: [
              { guestId: req.auth!.sub },
              { driverId: req.auth!.driverId },
            ],
          },
          include: {
            chatChannels: { select: { id: true, channelType: true, isActive: true } },
            driver: {
              select: {
                id: true,
                ratingAvg: true,
                user: { select: { fullName: true } },
              },
            },
            vehicle: {
              select: { make: true, model: true, plateNumber: true, color: true },
            },
          },
          orderBy: { scheduledPickupAt: 'asc' },
        });
        res.json({ bookings: rides });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Monitored 3-Way Chat System
  // --------------------------------------------------------------------------
  app.get(
    '/v1/rides/:rideId/channels',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const channels = await chatMonitoredService.listRideChannels(
          String(req.params.rideId)
        );
        res.json({ channels });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/chat/channels/:channelId/messages',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const limit = Number(req.query.limit ?? 50);
        const messages = await chatMonitoredService.listMessages(
          String(req.params.channelId),
          limit
        );
        res.json({ messages });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/chat/channels/:channelId/messages',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(SendChatMessageSchema, req.body);
        const message = await chatMonitoredService.sendMessage({
          channelId: String(req.params.channelId),
          senderId: req.auth!.sub,
          senderRole: req.auth!.role as any,
          messageText: payload.messageText,
          attachmentUrl: payload.attachmentUrl,
          targetLanguage: payload.targetLanguage,
        });
        res.status(201).json(message);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/chat/channels/:channelId/read',
    requireAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        await chatMonitoredService.markRead(
          String(req.params.channelId),
          req.auth!.sub
        );
        res.json({ ok: true });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  // --------------------------------------------------------------------------
  // Admin Operations & Monitored Chat Room (/v1/admin/*)
  // --------------------------------------------------------------------------
  app.get(
    '/v1/admin/overview',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const [
          totalBookings,
          activeBookings,
          completedBookings,
          totalDrivers,
          verifiedDrivers,
          flaggedMessages,
          activeChannels,
        ] = await Promise.all([
          prisma.ride.count(),
          prisma.ride.count({
            where: {
              status: {
                in: [
                  'DEPOSIT_PAID',
                  'DRIVER_ASSIGNED',
                  'DRIVER_EN_ROUTE',
                  'IN_PROGRESS',
                ],
              },
            },
          }),
          prisma.ride.count({ where: { status: 'COMPLETED' } }),
          prisma.driver.count(),
          prisma.driver.count({
            where: { verificationStatus: 'TOURISM_POLICE_CLEARED' },
          }),
          prisma.chatMessage.count({ where: { flaggedByModeration: true } }),
          prisma.chatChannel.count({ where: { isActive: true } }),
        ]);

        res.json({
          totalBookings,
          activeBookings,
          completedBookings,
          totalDrivers,
          verifiedDrivers,
          flaggedMessages,
          activeChannels,
        });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/admin/bookings',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const limit = Number(req.query.limit ?? 50);
        const offset = Number(req.query.offset ?? 0);
        const status = req.query.status ? String(req.query.status) : undefined;

        const [total, bookings] = await Promise.all([
          prisma.ride.count({
            where: status ? { status: status as any } : undefined,
          }),
          prisma.ride.findMany({
            where: status ? { status: status as any } : undefined,
            skip: offset,
            take: limit,
            include: {
              guest: {
                select: {
                  id: true,
                  fullName: true,
                  email: true,
                  whatsappPhone: true,
                },
              },
              driver: {
                select: {
                  id: true,
                  user: { select: { fullName: true } },
                  tourismLicenseNumber: true,
                },
              },
              vehicle: { select: { make: true, model: true, plateNumber: true } },
              hotel: { select: { name: true } },
              chatChannels: { select: { id: true, channelType: true } },
            },
            orderBy: { createdAt: 'desc' },
          }),
        ]);

        res.json({ total, bookings, limit, offset });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/admin/bookings/:rideId/assign',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(AssignDriverSchema, req.body);
        const updated = await bookingService.assignDriver({
          rideId: String(req.params.rideId),
          driverId: payload.driverId,
          vehicleId: payload.vehicleId,
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/admin/chats',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const limit = Number(req.query.limit ?? 50);
        const offset = Number(req.query.offset ?? 0);
        const result = await chatMonitoredService.listAllChannelsForAdmin({
          limit,
          offset,
        });
        res.json(result);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/admin/chats/flagged',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const limit = Number(req.query.limit ?? 50);
        const flagged = await chatMonitoredService.listFlaggedMessages({ limit });
        res.json({ flagged });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/admin/chats/messages/:messageId/dismiss',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const updated = await chatMonitoredService.dismissFlag(
          String(req.params.messageId)
        );
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/admin/chats/:channelId/send',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const payload = parseBody(SendChatMessageSchema, req.body);
        const msg = await chatMonitoredService.sendMessage({
          channelId: String(req.params.channelId),
          senderId: req.auth!.sub,
          senderRole: 'PLATFORM_ADMIN',
          messageText: payload.messageText,
          attachmentUrl: payload.attachmentUrl,
          targetLanguage: payload.targetLanguage,
        });
        res.status(201).json(msg);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.get(
    '/v1/admin/drivers',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const drivers = await prisma.driver.findMany({
          include: {
            user: { select: { fullName: true, email: true, whatsappPhone: true } },
            vehicles: true,
          },
          orderBy: { ratingAvg: 'desc' },
        });
        res.json({ drivers });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post(
    '/v1/admin/drivers/:driverId/verify',
    requireAuth,
    requireRoles('PLATFORM_ADMIN', 'HOTEL_CONCIERGE'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const { status } = req.body as { status: string };
        const updated = await prisma.driver.update({
          where: { id: String(req.params.driverId) },
          data: { verificationStatus: status as any },
        });
        res.json(updated);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  const stopWorkers = startBackgroundWorkers({ permitVault, fxService });

  return {
    app,
    httpServer,
    io,
    prisma,
    redis,
    authService,
    permitVault,
    stripeService,
    stopWorkers,
  };
}

if (require.main === module) {
  createAppServer()
    .then(({ httpServer, io, prisma, redis, stopWorkers }) => {
      httpServer.listen(PORT, () => {
        console.log(`Red Sea Mobility API listening on port ${PORT}`);
      });

      const shutdown = async (signal: string) => {
        console.log(`[${signal}] Draining connections gracefully...`);
        stopWorkers();
        io.close();
        httpServer.close(async () => {
          await Promise.allSettled([prisma.$disconnect(), redis.quit()]);
          process.exit(0);
        });
      };

      process.on('SIGTERM', () => void shutdown('SIGTERM'));
      process.on('SIGINT', () => void shutdown('SIGINT'));
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
