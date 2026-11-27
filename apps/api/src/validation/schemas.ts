// ============================================================================
// Zod Request Validation Schemas (Strict Dual-Currency: USD & EUR Only)
// ============================================================================

import { z } from 'zod';

export const CurrencySchema = z.enum(['USD', 'EUR'], {
  errorMap: () => ({
    message: 'Currency must strictly be USD or EUR. EGP is not supported.',
  }),
});

export const VehicleClassSchema = z.enum([
  'COMFORT_SEDAN',
  'VIP_LUXURY',
  'FAMILY_VAN',
  'ACCESSIBLE_VAN',
]);

export const PaymentMethodSchema = z.enum([
  'STRIPE_CARD',
  'HOTEL_ROOM_FOLIO',
  'CASH_DRIVER',
]);

export const CoordinatesSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const QrSessionRequestSchema = z.object({
  hotelToken: z.string().min(4).max(128),
  roomNumber: z.string().min(1).max(24),
  preferredCurrency: CurrencySchema.optional(),
  guestName: z.string().min(2).max(160).optional(),
  email: z.string().email().optional(),
  whatsappPhone: z.string().min(7).max(32).optional(),
});

export const OtpRequestSchema = z.object({
  channel: z.enum(['EMAIL', 'WHATSAPP']),
  destination: z.string().min(5).max(255),
});

export const OtpVerifySchema = z.object({
  channel: z.enum(['EMAIL', 'WHATSAPP']),
  destination: z.string().min(5).max(255),
  code: z.string().regex(/^\d{6}$/, 'OTP must be 6 digits'),
});

export const QuoteRequestSchema = z.object({
  currency: CurrencySchema,
  mode: z.enum([
    'FIXED_TRANSFER',
    'BIDDING_INTERCITY',
    'CHAUFFEUR_CHARTER',
    'SHARED_SHUTTLE',
  ]),
  vehicleClass: VehicleClassSchema,
  pickup: CoordinatesSchema,
  dropoff: CoordinatesSchema,
  addons: z
    .array(
      z.object({
        code: z.string().min(2).max(48),
        quantity: z.number().int().min(1).max(5),
      })
    )
    .optional(),
  charterHours: z.union([z.literal(8), z.literal(12)]).optional(),
  flightNumber: z.string().max(16).optional(),
  hotelId: z.string().uuid().optional(),
});

export const CreateRideSchema = z.object({
  currency: CurrencySchema,
  mode: z.enum(['FIXED_TRANSFER', 'BIDDING_INTERCITY', 'CHAUFFEUR_CHARTER']),
  vehicleClass: VehicleClassSchema,
  pickupAddress: z.string().min(3).max(300),
  pickup: CoordinatesSchema,
  dropoffAddress: z.string().min(3).max(300),
  dropoff: CoordinatesSchema,
  paymentMethod: PaymentMethodSchema,
  proposedFareCents: z.number().int().positive().optional(),
  charterHours: z.union([z.literal(8), z.literal(12)]).optional(),
  flightNumber: z.string().max(16).optional(),
  meetAndGreetSign: z.string().max(120).optional(),
  passengerCount: z.number().int().min(1).max(16).optional(),
  luggageCount: z.number().int().min(0).max(20).optional(),
  addons: z
    .array(
      z.object({
        code: z.string().min(2).max(48),
        quantity: z.number().int().min(1).max(5),
      })
    )
    .optional(),
});

export const ConciergeDispatchSchema = z.object({
  hotelId: z.string().uuid(),
  roomNumber: z.string().min(1).max(24),
  guestName: z.string().min(2).max(160),
  guestEmailOrWhatsApp: z.string().max(255).optional(),
  currency: CurrencySchema,
  mode: z.enum(['FIXED_TRANSFER', 'BIDDING_INTERCITY', 'CHAUFFEUR_CHARTER']),
  vehicleClass: VehicleClassSchema,
  dropoffAddress: z.string().min(3).max(300),
  dropoffCoords: CoordinatesSchema,
  paymentMethod: PaymentMethodSchema,
  flightNumber: z.string().max(16).optional(),
  charterHours: z.union([z.literal(8), z.literal(12)]).optional(),
  addonCodes: z.array(z.string()).optional(),
});

export const ReserveShuttleSchema = z.object({
  scheduleId: z.string().uuid(),
  seatsBooked: z.number().int().min(1).max(8),
  currency: CurrencySchema,
  paymentMethod: PaymentMethodSchema,
  hotelId: z.string().uuid().optional(),
});

export const TelemetrySyncSchema = z.object({
  events: z
    .array(
      z.object({
        clientEventId: z.string().min(8).max(64),
        rideId: z.string().uuid().optional(),
        seqNumber: z.number().int().nonnegative(),
        eventType: z.enum(['GPS_BREADCRUMB', 'STATUS_TRANSITION', 'WAITING_TICK']),
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        speedKmh: z.number().nonnegative().optional(),
        headingDeg: z.number().int().min(0).max(360).optional(),
        offlineQueued: z.boolean(),
        recordedAtIso: z.string().datetime(),
        payload: z
          .object({
            newStatus: z
              .enum(['DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED'])
              .optional(),
            waitingSecondsDelta: z.number().int().nonnegative().optional(),
          })
          .optional(),
      })
    )
    .max(250),
});

export const SosTriggerSchema = z.object({
  location: CoordinatesSchema,
});

export const FlightWebhookSchema = z.object({
  flightNumber: z.string().min(2).max(16),
  iataArrivalAirport: z.enum(['HRG', 'RMF', 'LXR', 'ASW']),
  scheduledArrivalIso: z.string().datetime(),
  estimatedArrivalIso: z.string().datetime(),
  delayMinutes: z.number().int(),
});


// ============================================================================
// Advance Bookings & Monitored Chat Schemas
// ============================================================================

export const AdvanceQuoteRequestSchema = z.object({
  currency: CurrencySchema,
  vehicleClass: VehicleClassSchema,
  pickup: CoordinatesSchema,
  dropoff: CoordinatesSchema,
  scheduledPickupAt: z.string().datetime(),
  addons: z
    .array(
      z.object({
        code: z.string().min(2).max(48),
        quantity: z.number().int().min(1).max(5),
      })
    )
    .optional(),
  hotelId: z.string().uuid().optional(),
});

export const CreateAdvanceBookingSchema = z.object({
  currency: CurrencySchema,
  vehicleClass: VehicleClassSchema,
  pickupAddress: z.string().min(3).max(300),
  pickup: CoordinatesSchema,
  dropoffAddress: z.string().min(3).max(300),
  dropoff: CoordinatesSchema,
  scheduledPickupAt: z.string().datetime(),
  flightNumber: z.string().max(16).optional(),
  meetAndGreetSign: z.string().max(120).optional(),
  passengerCount: z.number().int().min(1).max(16).optional(),
  luggageCount: z.number().int().min(0).max(20).optional(),
  guestNotes: z.string().max(1000).optional(),
  hotelId: z.string().uuid().optional(),
  roomNumber: z.string().max(24).optional(),
  addons: z
    .array(
      z.object({
        code: z.string().min(2).max(48),
        quantity: z.number().int().min(1).max(5),
      })
    )
    .optional(),
});

export const ConfirmDepositSchema = z.object({
  stripePaymentIntentId: z.string().min(4).max(128),
  amountCents: z.number().int().positive(),
});

export const AssignDriverSchema = z.object({
  driverId: z.string().uuid(),
  vehicleId: z.string().uuid().optional(),
});

export const CancelBookingSchema = z.object({
  reason: z.string().max(500).optional(),
});

export const SettleRemainderSchema = z.object({
  paymentMethod: z.enum(['STRIPE_CARD', 'CASH_DRIVER']),
  remainderStripeIntentId: z.string().max(128).optional(),
});

export const SendChatMessageSchema = z.object({
  messageText: z.string().min(1).max(2000),
  attachmentUrl: z.string().url().max(512).optional(),
  targetLanguage: z.enum(['EN', 'DE', 'RU', 'IT', 'FR', 'AR']).optional(),
});
