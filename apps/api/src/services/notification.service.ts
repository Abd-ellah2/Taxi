// ============================================================================
// Transactional Guest & Concierge Notification Service (Resend Email + WhatsApp)
// ============================================================================

export interface NotificationConfig {
  resendApiKey?: string;
  resendFromEmail?: string;
  whatsappToken?: string;
  whatsappPhoneNumberId?: string;
  fetchImpl?: typeof fetch;
}

export class NotificationService {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: NotificationConfig = {}) {
    this.fetchFn = config.fetchImpl ?? fetch;
  }

  private async sendEmail(
    to: string | null | undefined,
    subject: string,
    text: string
  ): Promise<{ sent: boolean; provider: 'RESEND' | 'DEV_CONSOLE' | 'SKIPPED' }> {
    if (!to) return { sent: false, provider: 'SKIPPED' };

    if (this.config.resendApiKey) {
      try {
        const res = await this.fetchFn('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.config.resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from:
              this.config.resendFromEmail ??
              'Safaar Concierge <noreply@redseamobility.example.com>',
            to: [to],
            subject,
            text,
          }),
        });
        if (res.ok) return { sent: true, provider: 'RESEND' };
      } catch {
        // Non-blocking fallback
      }
    }

    if (process.env.NODE_ENV !== 'test') {
      console.info(`[NotificationService:EMAIL] -> ${to} | ${subject}`);
    }
    return { sent: true, provider: 'DEV_CONSOLE' };
  }

  private async sendWhatsAppText(
    phone: string | null | undefined,
    bodyText: string
  ): Promise<{ sent: boolean; provider: 'WHATSAPP_CLOUD' | 'DEV_CONSOLE' | 'SKIPPED' }> {
    if (!phone) return { sent: false, provider: 'SKIPPED' };

    if (this.config.whatsappToken && this.config.whatsappPhoneNumberId) {
      try {
        const normalizedPhone = phone.replace(/[^0-9]/g, '');
        const res = await this.fetchFn(
          `https://graph.facebook.com/v20.0/${this.config.whatsappPhoneNumberId}/messages`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.config.whatsappToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: normalizedPhone,
              type: 'text',
              text: { body: bodyText },
            }),
          }
        );
        if (res.ok) return { sent: true, provider: 'WHATSAPP_CLOUD' };
      } catch {
        // Non-blocking fallback
      }
    }

    if (process.env.NODE_ENV !== 'test') {
      console.info(`[NotificationService:WHATSAPP] -> ${phone} | ${bodyText}`);
    }
    return { sent: true, provider: 'DEV_CONSOLE' };
  }

  async notifyDepositConfirmed(params: {
    email?: string | null;
    whatsappPhone?: string | null;
    bookingRef: string;
    depositFormatted: string;
    pickupAddress: string;
    dropoffAddress: string;
  }): Promise<void> {
    const msg = `Safaar Confirmed (${params.bookingRef}): 30% deposit (${params.depositFormatted}) received for ${params.pickupAddress} -> ${params.dropoffAddress}. Free cancellation up to 24h before pickup.`;
    await Promise.allSettled([
      this.sendEmail(params.email, `Transfer Confirmed · ${params.bookingRef}`, msg),
      this.sendWhatsAppText(params.whatsappPhone, msg),
    ]);
  }

  async notifyDriverAssigned(params: {
    email?: string | null;
    whatsappPhone?: string | null;
    bookingRef: string;
    driverName: string;
    vehicleLabel: string;
    plateNumber: string;
  }): Promise<void> {
    const msg = `Chauffeur Assigned (${params.bookingRef}): ${params.driverName} (${params.vehicleLabel}, Plate ${params.plateNumber}) is assigned to your private transfer.`;
    await Promise.allSettled([
      this.sendEmail(params.email, `Chauffeur Assigned · ${params.bookingRef}`, msg),
      this.sendWhatsAppText(params.whatsappPhone, msg),
    ]);
  }

  async notifyBookingCancelled(params: {
    email?: string | null;
    whatsappPhone?: string | null;
    bookingRef: string;
    refundFormatted: string;
  }): Promise<void> {
    const msg = `Booking Cancelled (${params.bookingRef}): Refund amount ${params.refundFormatted}.`;
    await Promise.allSettled([
      this.sendEmail(params.email, `Booking Cancelled · ${params.bookingRef}`, msg),
      this.sendWhatsAppText(params.whatsappPhone, msg),
    ]);
  }
}
