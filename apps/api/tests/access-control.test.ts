import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessChatChannel,
  canAccessRide,
  canCancelRide,
  canManageDepositOrBooking,
  isPrivilegedOpsRole,
  verifyWebhookSecret,
} from '../src/middleware/access-control';
import { BookingService } from '../src/services/booking.service';
import { PaymentError, StripePaymentService } from '../src/services/stripe-payment.service';
import type { AuthTokenClaims } from '../src/services/auth.service';

const ride = {
  guestId: 'guest-1',
  driverId: 'driver-1',
  hotelId: 'hotel-1',
};

const guestOwner: AuthTokenClaims = { sub: 'guest-1', role: 'GUEST', currency: 'USD' };
const guestOther: AuthTokenClaims = { sub: 'guest-2', role: 'GUEST', currency: 'USD' };
const assignedDriver: AuthTokenClaims = {
  sub: 'user-drv-1',
  role: 'DRIVER',
  driverId: 'driver-1',
  currency: 'USD',
};
const otherDriver: AuthTokenClaims = {
  sub: 'user-drv-2',
  role: 'DRIVER',
  driverId: 'driver-2',
  currency: 'USD',
};
const hotelConcierge: AuthTokenClaims = {
  sub: 'user-htl-1',
  role: 'HOTEL_CONCIERGE',
  hotelId: 'hotel-1',
  currency: 'EUR',
};
const otherHotelConcierge: AuthTokenClaims = {
  sub: 'user-htl-2',
  role: 'HOTEL_CONCIERGE',
  hotelId: 'hotel-2',
  currency: 'EUR',
};
const admin: AuthTokenClaims = {
  sub: 'admin-1',
  role: 'PLATFORM_ADMIN',
  currency: 'USD',
};

test('Ride and chat access control blocks cross-tenant IDOR access', () => {
  assert.equal(canAccessRide(ride, guestOwner), true);
  assert.equal(canAccessRide(ride, assignedDriver), true);
  assert.equal(canAccessRide(ride, hotelConcierge), true);
  assert.equal(canAccessRide(ride, admin), true);

  assert.equal(canAccessRide(ride, guestOther), false);
  assert.equal(canAccessRide(ride, otherDriver), false);
  assert.equal(canAccessRide(ride, otherHotelConcierge), false);

  // Drivers cannot manage guest deposits, but can cancel assigned rides
  assert.equal(canManageDepositOrBooking(ride, assignedDriver), false);
  assert.equal(canCancelRide(ride, assignedDriver), true);
  assert.equal(canCancelRide(ride, otherDriver), false);

  const channel = {
    guestId: 'guest-1',
    driverId: 'driver-1',
    ride: { hotelId: 'hotel-1' },
  };
  assert.equal(canAccessChatChannel(channel, guestOwner), true);
  assert.equal(canAccessChatChannel(channel, assignedDriver), true);
  assert.equal(canAccessChatChannel(channel, guestOther), false);
  assert.equal(canAccessChatChannel(channel, otherHotelConcierge), false);

  assert.equal(isPrivilegedOpsRole('PLATFORM_ADMIN'), true);
  assert.equal(isPrivilegedOpsRole('DISPATCHER'), true);
  assert.equal(isPrivilegedOpsRole('GUEST'), false);
});

test('Webhook secret verification enforces constant-time matching in production', () => {
  assert.equal(verifyWebhookSecret(undefined, undefined, 'production'), false);
  assert.equal(verifyWebhookSecret(undefined, undefined, 'development'), true);
  assert.equal(verifyWebhookSecret('wrong', 'super-secret', 'production'), false);
  assert.equal(verifyWebhookSecret('super-secret', 'super-secret', 'production'), true);
});

test('BookingService.confirmDeposit rejects underpaid deposits and Stripe placeholder in production', async () => {
  const mockPrisma = {
    ride: {
      async findUnique() {
        return {
          id: 'ride-1',
          guestId: 'guest-1',
          status: 'PENDING_DEPOSIT',
          baseFareCents: 10000,
          depositAmountCents: 3000,
          freeCancelDeadline: new Date('2026-12-20T10:00:00Z'),
          guest: { id: 'guest-1' },
        };
      },
    },
  };

  const stripe = new StripePaymentService(
    mockPrisma as never,
    'sk_test_placeholder',
    'whsec_placeholder'
  );
  assert.equal(stripe.isConfigured(), false);

  const booking = new BookingService(mockPrisma as never, {} as never, stripe);

  await assert.rejects(
    () =>
      booking.confirmDeposit({
        rideId: 'ride-1',
        stripePaymentIntentId: 'pi_test_1',
        amountCents: 1000,
      }),
    /less than required 30% deposit/i
  );

  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      () => stripe.verifyPaymentIntentSucceeded('pi_test_1', 3000),
      PaymentError
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});
