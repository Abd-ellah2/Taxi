// ============================================================================
// Unit Tests: Standalone Advance Booking (30% Deposit) & Monitored Chat System
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { BookingService } from '../src/services/booking.service';
import { ChatService } from '../src/services/chat.service';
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
