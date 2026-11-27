// ============================================================================
// Stripe PaymentIntent & Idempotent Webhook Settlement Service (USD / EUR Only)
// ============================================================================

import Stripe from 'stripe';
import { PrismaClient } from '@prisma/client';
import { SupportedCurrency, assertSupportedCurrency } from '../types/domain';

export class PaymentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentError';
  }
}

export class StripePaymentService {
  private readonly stripe: Stripe;

  constructor(
    private readonly prisma: PrismaClient,
    stripeSecretKey: string,
    private readonly webhookSecret: string
  ) {
    this.stripe = new Stripe(stripeSecretKey);
  }

  /**
   * Creates an idempotent Stripe PaymentIntent strictly in USD or EUR (never EGP).
   * Supports Cards, Apple Pay, and Google Pay via automatic_payment_methods.
   */
  async createRidePaymentIntent(params: {
    rideId: string;
    userId: string;
    amountCents: number;
    currency: SupportedCurrency;
    idempotencyKey: string;
    bookingRef: string;
  }): Promise<{
    paymentIntentId: string;
    clientSecret: string | null;
    currency: SupportedCurrency;
    amountCents: number;
  }> {
    assertSupportedCurrency(params.currency);

    if (!Number.isInteger(params.amountCents) || params.amountCents < 100) {
      throw new PaymentError(
        'Payment amount must be at least 100 minor units ($1.00 / €1.00).'
      );
    }

    const intent = await this.stripe.paymentIntents.create(
      {
        amount: params.amountCents,
        currency: params.currency.toLowerCase() as 'usd' | 'eur',
        automatic_payment_methods: { enabled: true },
        metadata: {
          rideId: params.rideId,
          userId: params.userId,
          bookingRef: params.bookingRef,
        },
        description: `Red Sea & Nile Transfer (${params.bookingRef})`,
      },
      { idempotencyKey: params.idempotencyKey }
    );

    await this.prisma.transaction.upsert({
      where: { idempotencyKey: params.idempotencyKey },
      update: {
        externalProviderRef: intent.id,
        status: 'AUTHORIZED',
      },
      create: {
        rideId: params.rideId,
        userId: params.userId,
        type: 'RIDE_CHARGE',
        paymentMethod: 'STRIPE_CARD',
        currency: params.currency,
        amountCents: params.amountCents,
        externalProviderRef: intent.id,
        idempotencyKey: params.idempotencyKey,
        status: 'AUTHORIZED',
      },
    });

    return {
      paymentIntentId: intent.id,
      clientSecret: intent.client_secret,
      currency: params.currency,
      amountCents: params.amountCents,
    };
  }

  /**
   * Verifies Stripe webhook signature and idempotently reconciles payment state.
   */
  async handleWebhook(
    rawBody: Buffer,
    signatureHeader: string
  ): Promise<{ received: boolean; eventType: string; handled: boolean }> {
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(
        rawBody,
        signatureHeader,
        this.webhookSecret
      );
    } catch (err) {
      throw new PaymentError(
        `Invalid Stripe webhook signature: ${(err as Error).message}`
      );
    }

    return this.processConstructedEvent(event);
  }

  /**
   * Pure event processor (separated so unit tests can verify webhook state transitions).
   */
  async processConstructedEvent(
    event: Pick<Stripe.Event, 'id' | 'type' | 'data'>
  ): Promise<{ received: boolean; eventType: string; handled: boolean }> {
    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data.object as Stripe.PaymentIntent;
      const rideId = pi.metadata?.rideId;
      const currencyUpper = pi.currency.toUpperCase();
      assertSupportedCurrency(currencyUpper);

      await this.prisma.$transaction(async (tx) => {
        await tx.transaction.updateMany({
          where: { externalProviderRef: pi.id },
          data: { status: 'CAPTURED' },
        });
        if (rideId) {
          await tx.ride.updateMany({
            where: { id: rideId },
            data: { paymentStatus: 'CAPTURED' },
          });
        }
      });

      return { received: true, eventType: event.type, handled: true };
    }

    if (event.type === 'payment_intent.payment_failed') {
      const pi = event.data.object as Stripe.PaymentIntent;
      const rideId = pi.metadata?.rideId;

      await this.prisma.$transaction(async (tx) => {
        await tx.transaction.updateMany({
          where: { externalProviderRef: pi.id },
          data: { status: 'FAILED' },
        });
        if (rideId) {
          await tx.ride.updateMany({
            where: { id: rideId },
            data: { paymentStatus: 'FAILED' },
          });
        }
      });

      return { received: true, eventType: event.type, handled: true };
    }

    if (event.type === 'charge.refunded') {
      const charge = event.data.object as Stripe.Charge;
      const piId =
        typeof charge.payment_intent === 'string' ? charge.payment_intent : null;

      if (piId) {
        await this.prisma.$transaction(async (tx) => {
          const orig = await tx.transaction.findFirst({
            where: { externalProviderRef: piId },
          });
          if (orig) {
            await tx.transaction.update({
              where: { id: orig.id },
              data: { status: 'REFUNDED' },
            });
            if (orig.rideId) {
              await tx.ride.updateMany({
                where: { id: orig.rideId },
                data: { paymentStatus: 'REFUNDED' },
              });
            }
          }
        });
      }
      return { received: true, eventType: event.type, handled: true };
    }

    return { received: true, eventType: event.type, handled: false };
  }
}
