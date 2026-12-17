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
  private readonly stripeSecretKey: string;

  constructor(
    private readonly prisma: PrismaClient,
    stripeSecretKey: string,
    private readonly webhookSecret: string
  ) {
    this.stripeSecretKey = stripeSecretKey;
    this.stripe = new Stripe(stripeSecretKey);
  }

  isConfigured(): boolean {
    return Boolean(
      this.stripeSecretKey &&
        !this.stripeSecretKey.includes('placeholder') &&
        !this.stripeSecretKey.includes('replace_me')
    );
  }

  /**
   * Verifies directly with Stripe that a PaymentIntent has succeeded for at least minAmountCents.
   */
  async verifyPaymentIntentSucceeded(
    paymentIntentId: string,
    minAmountCents: number
  ): Promise<{ verified: boolean; amountReceived: number; currency: SupportedCurrency }> {
    if (!this.isConfigured()) {
      if (process.env.NODE_ENV === 'production') {
        throw new PaymentError('Stripe payment verification is not configured.');
      }
      return {
        verified: true,
        amountReceived: minAmountCents,
        currency: 'USD',
      };
    }

    const pi = await this.stripe.paymentIntents.retrieve(paymentIntentId);
    const currencyUpper = pi.currency.toUpperCase();
    assertSupportedCurrency(currencyUpper);

    if (pi.status !== 'succeeded' && pi.status !== 'requires_capture') {
      throw new PaymentError(
        `PaymentIntent ${paymentIntentId} has status "${pi.status}" and is not paid.`
      );
    }

    const paidAmount = pi.amount_received > 0 ? pi.amount_received : pi.amount;
    if (paidAmount < minAmountCents) {
      throw new PaymentError(
        `Paid amount (${paidAmount}) is less than required (${minAmountCents}).`
      );
    }

    return {
      verified: true,
      amountReceived: paidAmount,
      currency: currencyUpper,
    };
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
    paymentStage?: 'DEPOSIT' | 'REMAINDER' | 'FULL';
  }): Promise<{
    paymentIntentId: string;
    clientSecret: string | null;
    currency: SupportedCurrency;
    amountCents: number;
    isDevSimulated?: boolean;
  }> {
    assertSupportedCurrency(params.currency);

    if (!Number.isInteger(params.amountCents) || params.amountCents < 100) {
      throw new PaymentError(
        'Payment amount must be at least 100 minor units ($1.00 / €1.00).'
      );
    }

    if (!this.isConfigured()) {
      if (process.env.NODE_ENV === 'production') {
        throw new PaymentError('Stripe secret key is not configured.');
      }
      const devPiId = `pi_dev_${params.rideId.slice(0, 8)}_${params.amountCents}`;
      await this.prisma.transaction.upsert({
        where: { idempotencyKey: params.idempotencyKey },
        update: {
          externalProviderRef: devPiId,
          status: 'AUTHORIZED',
        },
        create: {
          rideId: params.rideId,
          userId: params.userId,
          type: 'RIDE_CHARGE',
          paymentMethod: 'STRIPE_CARD',
          currency: params.currency,
          amountCents: params.amountCents,
          externalProviderRef: devPiId,
          idempotencyKey: params.idempotencyKey,
          status: 'AUTHORIZED',
        },
      });
      return {
        paymentIntentId: devPiId,
        clientSecret: null,
        currency: params.currency,
        amountCents: params.amountCents,
        isDevSimulated: true,
      };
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
          paymentStage: params.paymentStage ?? 'FULL',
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
   * Issues a Stripe refund (or dev simulated refund outside production) and logs a REFUND ledger row.
   */
  async refundPaymentIntent(params: {
    paymentIntentId: string;
    rideId: string;
    userId: string;
    amountCents: number;
    currency: SupportedCurrency;
    reason?: string;
  }): Promise<{ refundId: string; amountCents: number; simulated: boolean }> {
    assertSupportedCurrency(params.currency);
    if (!Number.isInteger(params.amountCents) || params.amountCents <= 0) {
      throw new PaymentError('Refund amount must be a positive integer.');
    }

    let refundId = `re_dev_${params.rideId.slice(0, 8)}_${params.amountCents}`;
    let simulated = true;

    if (this.isConfigured() && !params.paymentIntentId.startsWith('pi_dev_')) {
      const refund = await this.stripe.refunds.create(
        {
          payment_intent: params.paymentIntentId,
          amount: params.amountCents,
          metadata: {
            rideId: params.rideId,
            reason: params.reason ?? 'booking_cancellation',
          },
        },
        { idempotencyKey: `refund_${params.rideId}_${params.paymentIntentId}` }
      );
      refundId = refund.id;
      simulated = false;
    }

    await this.prisma.transaction.upsert({
      where: {
        idempotencyKey: `refund_${params.rideId}_${params.paymentIntentId}`,
      },
      update: {
        externalProviderRef: refundId,
        amountCents: params.amountCents,
        status: 'REFUNDED',
      },
      create: {
        rideId: params.rideId,
        userId: params.userId,
        type: 'REFUND',
        paymentMethod: 'STRIPE_CARD',
        currency: params.currency,
        amountCents: params.amountCents,
        externalProviderRef: refundId,
        idempotencyKey: `refund_${params.rideId}_${params.paymentIntentId}`,
        status: 'REFUNDED',
      },
    });

    return { refundId, amountCents: params.amountCents, simulated };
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
      const paymentStage = pi.metadata?.paymentStage;
      const currencyUpper = pi.currency.toUpperCase();
      assertSupportedCurrency(currencyUpper);

      await this.prisma.$transaction(async (tx) => {
        await tx.transaction.updateMany({
          where: { externalProviderRef: pi.id },
          data: { status: 'CAPTURED' },
        });
        if (rideId) {
          if (paymentStage === 'DEPOSIT') {
            await tx.ride.updateMany({
              where: { id: rideId, status: 'PENDING_DEPOSIT' },
              data: {
                status: 'DEPOSIT_PAID',
                paymentStatus: 'AUTHORIZED',
                depositPaidAt: new Date(),
                depositStripeIntentId: pi.id,
              },
            });
          } else if (paymentStage === 'REMAINDER') {
            await tx.ride.updateMany({
              where: { id: rideId },
              data: {
                paymentStatus: 'CAPTURED',
                remainderPaidAt: new Date(),
                remainderStripeIntentId: pi.id,
              },
            });
          } else {
            await tx.ride.updateMany({
              where: { id: rideId },
              data: { paymentStatus: 'CAPTURED' },
            });
          }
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
