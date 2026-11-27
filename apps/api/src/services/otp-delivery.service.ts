// ============================================================================
// Production OTP Delivery Adapter: Resend Email API + WhatsApp Cloud API
// ============================================================================

export interface OtpDeliveryMessage {
  channel: 'EMAIL' | 'WHATSAPP';
  destination: string;
  code: string;
  ttlMinutes: number;
}

export interface OtpDeliveryProvider {
  deliver(message: OtpDeliveryMessage): Promise<{
    delivered: boolean;
    provider: 'RESEND' | 'WHATSAPP_CLOUD' | 'DEV_CONSOLE';
    messageId?: string;
  }>;
}

export interface OtpDeliveryConfig {
  resendApiKey?: string;
  resendFromEmail?: string;
  whatsappToken?: string;
  whatsappPhoneNumberId?: string;
  whatsappTemplateName?: string;
  fetchImpl?: typeof fetch;
}

export class OtpDeliveryService implements OtpDeliveryProvider {
  private readonly fetchFn: typeof fetch;

  constructor(private readonly config: OtpDeliveryConfig = {}) {
    this.fetchFn = config.fetchImpl ?? fetch;
  }

  async deliver(message: OtpDeliveryMessage): Promise<{
    delivered: boolean;
    provider: 'RESEND' | 'WHATSAPP_CLOUD' | 'DEV_CONSOLE';
    messageId?: string;
  }> {
    if (message.channel === 'EMAIL' && this.config.resendApiKey) {
      const res = await this.fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from:
            this.config.resendFromEmail ??
            'Red Sea Concierge <noreply@redseamobility.example.com>',
          to: [message.destination],
          subject: `Your Verification Code: ${message.code}`,
          text: `Your Red Sea & Nile Mobility verification code is ${message.code}. It expires in ${message.ttlMinutes} minutes.`,
        }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Resend OTP email failed (${res.status}): ${body}`);
      }

      const data = (await res.json().catch(() => ({}))) as { id?: string };
      return { delivered: true, provider: 'RESEND', messageId: data.id };
    }

    if (
      message.channel === 'WHATSAPP' &&
      this.config.whatsappToken &&
      this.config.whatsappPhoneNumberId
    ) {
      const normalizedPhone = message.destination.replace(/[^0-9]/g, '');
      const url = `https://graph.facebook.com/v20.0/${this.config.whatsappPhoneNumberId}/messages`;
      const res = await this.fetchFn(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.whatsappToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: normalizedPhone,
          type: 'template',
          template: {
            name: this.config.whatsappTemplateName ?? 'otp_verification',
            language: { code: 'en' },
            components: [
              {
                type: 'body',
                parameters: [{ type: 'text', text: message.code }],
              },
            ],
          },
        }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`WhatsApp Cloud OTP failed (${res.status}): ${body}`);
      }

      const data = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
      };
      return {
        delivered: true,
        provider: 'WHATSAPP_CLOUD',
        messageId: data.messages?.[0]?.id,
      };
    }

    // Staging / local fallback when provider credentials are omitted
    if (process.env.NODE_ENV !== 'test') {
      console.info(
        `[OtpDeliveryService:DEV_CONSOLE] ${message.channel} -> ${message.destination}: ${message.code}`
      );
    }
    return { delivered: true, provider: 'DEV_CONSOLE' };
  }
}
