// ============================================================================
// Unit Tests: Standalone Advance Booking (30% Deposit) & Monitored Chat System
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { BookingService } from '../src/services/booking.service';
import { ChatService } from '../src/services/chat.service';
import { StripePaymentService } from '../src/services/stripe-payment.service';
import { applyBasisPoints } from '../src/types/domain';

test('BookingService calculates exact 30% deposit and 24h free cancellation deadline', () => {
  const totalFareCents = 12000; // $120.00
  const depositCents = applyBasisPoints(totalFareCents, BookingService.DEFAULT_DEPOSIT_BPS);
  const remainderCents = totalFareCents - depositCents;

  assert.equal(depositCents, 3600); // exactly $36.00 (30%)
  assert.equal(remainderCents, 8400); // exactly $84.00 (70%)
  assert.equal(depositCents + remainderCents, totalFareCents);

  const pickupTime = new Date('2026-12-15T14:00:00Z');
  const deadline = new Date(
    pickupTime.getTime() - BookingService.FREE_CANCEL_HOURS_BEFORE * 3600 * 1000
  );
  assert.equal(deadline.toISOString(), '2026-12-14T14:00:00.000Z');
});

test('ChatService auto-moderation flags contact sharing and payment bypass', () => {
  const chatService = new ChatService(null as any);

  // Normal messages should NOT be flagged
  const clean1 = chatService.moderateText('Hello, I have landed at Hurghada Airport.');
  assert.equal(clean1.flagged, false);
  assert.equal(clean1.reason, null);

  const clean2 = chatService.moderateText('أنا في صالة الوصول ومعي لافتة باسمك.');
  assert.equal(clean2.flagged, false);

  // Phone numbers should be flagged
  const flagPhone1 = chatService.moderateText('Call me on 01012345678');
  assert.equal(flagPhone1.flagged, true);
  assert.equal(flagPhone1.reason, 'EGYPTIAN_MOBILE_NUMBER_SHARED');

  const flagPhone2 = chatService.moderateText('My cell is +49 170 1234567');
  assert.equal(flagPhone2.flagged, true);
  assert.equal(flagPhone2.reason, 'INTERNATIONAL_PHONE_NUMBER_SHARED');

  // Email should be flagged
  const flagEmail = chatService.moderateText('Send details to traveler@gmail.com');
  assert.equal(flagEmail.flagged, true);
  assert.equal(flagEmail.reason, 'DIRECT_EMAIL_SHARED');

  // External payment bypass should be flagged
  const flagBypassEn = chatService.moderateText('Cancel the app and pay me direct cash');
  assert.equal(flagBypassEn.flagged, true);
  assert.equal(flagBypassEn.reason, 'PLATFORM_PAYMENT_BYPASS_ATTEMPT_EN');

  const flagBypassAr = chatService.moderateText('ممكن نكنسل الابلكيشن وادفع بره كاش');
  assert.equal(flagBypassAr.flagged, true);
  assert.equal(flagBypassAr.reason, 'PLATFORM_PAYMENT_BYPASS_ATTEMPT_AR');
});

test('BookingService.cancelBooking refunds deposit and settleRemainder captures 70% balance', async () => {
  const txUpserts: Array<Record<string, unknown>> = [];
  let updatedStatus = '';
  let settledTotal = 0;

  const mockPrisma = {
    ride: {
      async findUnique() {
        return {
          id: 'ride-dep-1',
          guestId: 'guest-1',
          status: 'DEPOSIT_PAID',
          currency: 'EUR',
          baseFareCents: 10000,
          agreedFareCents: 10000,
          depositAmountCents: 3000,
          remainderAmountCents: 7000,
          depositStripeIntentId: 'pi_dev_ride_3000',
          freeCancelDeadline: new Date(Date.now() + 48 * 3600 * 1000),
          scheduledPickupAt: new Date(Date.now() + 72 * 3600 * 1000),
          remainderPaidAt: null,
          notes: '',
        };
      },
      async update(args: { data: Record<string, unknown> }) {
        updatedStatus = String(args.data.status ?? '');
        settledTotal = Number(args.data.totalChargedCents ?? 0);
        return { id: 'ride-dep-1', ...args.data };
      },
    },
    chatChannel: {
      async findMany() {
        return [];
      },
    },
    transaction: {
      async upsert(args: { create: Record<string, unknown> }) {
        txUpserts.push(args.create);
        return args.create;
      },
    },
  };

  const stripe = new StripePaymentService(
    mockPrisma as never,
    'sk_test_placeholder',
    'whsec_placeholder'
  );
  const booking = new BookingService(mockPrisma as never, {} as never, stripe);

  const cancelled = await booking.cancelBooking({
    rideId: 'ride-dep-1',
    cancelledBy: 'GUEST',
    reason: 'Flight changed',
  });
  assert.equal(cancelled.refundPercent, 100);
  assert.equal(cancelled.refundAmountCents, 3000);
  assert.ok(cancelled.stripeRefundId);
  assert.equal(updatedStatus, 'CANCELLED_BY_GUEST');
  assert.equal(txUpserts[0].type, 'REFUND');

  const settled = await booking.settleRemainder({
    rideId: 'ride-dep-1',
    paymentMethod: 'STRIPE_CARD',
    remainderStripeIntentId: 'pi_dev_rem_7000',
  });
  assert.equal(settled.paymentStatus, 'CAPTURED');
  assert.equal(settledTotal, 10000);
});

test('StripePaymentService webhook promotes PENDING_DEPOSIT ride to DEPOSIT_PAID for deposit stage', async () => {
  const rideUpdates: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
  const mockPrisma = {
    async $transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      return fn({
        transaction: { async updateMany() { return { count: 1 }; } },
        ride: {
          async updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }) {
            rideUpdates.push(args);
            return { count: 1 };
          },
        },
      });
    },
  };

  const stripe = new StripePaymentService(
    mockPrisma as never,
    'sk_test_placeholder',
    'whsec_placeholder'
  );

  const res = await stripe.processConstructedEvent({
    id: 'evt_1',
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: 'pi_live_dep_1',
        currency: 'eur',
        metadata: { rideId: 'ride-123', paymentStage: 'DEPOSIT' },
      } as never,
    },
  });

  assert.equal(res.handled, true);
  assert.equal(rideUpdates[0].where.status, 'PENDING_DEPOSIT');
  assert.equal(rideUpdates[0].data.status, 'DEPOSIT_PAID');
  assert.equal(rideUpdates[0].data.depositStripeIntentId, 'pi_live_dep_1');
});
