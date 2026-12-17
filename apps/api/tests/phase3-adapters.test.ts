import test from 'node:test';
import assert from 'node:assert/strict';
import { OtpDeliveryService } from '../src/services/otp-delivery.service';
import { NotificationService } from '../src/services/notification.service';
import { HttpChatTranslationProvider } from '../src/services/chat-translation.service';
import { S3SigV4ObjectStorage } from '../src/workers/cloud-vault-adapters';
import { ExchangeRateService } from '../src/services/fx.service';

test('OtpDeliveryService dispatches Resend Email & WhatsApp Cloud payloads cleanly', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    calls.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return new Response(
      JSON.stringify({ id: 'msg_123', messages: [{ id: 'wamid_456' }] }),
      { status: 200 }
    );
  };

  const svc = new OtpDeliveryService({
    resendApiKey: 're_test_123',
    whatsappToken: 'wa_token_abc',
    whatsappPhoneNumberId: '100200300',
    fetchImpl: mockFetch,
  });

  const emailRes = await svc.deliver({
    channel: 'EMAIL',
    destination: 'guest@example.com',
    code: '482910',
    ttlMinutes: 10,
  });
  assert.equal(emailRes.provider, 'RESEND');
  assert.equal(emailRes.messageId, 'msg_123');

  const waRes = await svc.deliver({
    channel: 'WHATSAPP',
    destination: '+49 170 1234567',
    code: '910442',
    ttlMinutes: 10,
  });
  assert.equal(waRes.provider, 'WHATSAPP_CLOUD');
  assert.equal(waRes.messageId, 'wamid_456');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.to, '491701234567');
});

test('S3SigV4ObjectStorage signs AWS4-HMAC-SHA256 headers and blocks key traversal', async () => {
  const s3 = new S3SigV4ObjectStorage({
    endpoint: 'https://s3.eu-central-1.amazonaws.com',
    bucket: 'redsea-passport-vault',
    region: 'eu-central-1',
    accessKeyId: 'AKIAEXAMPLE123',
    secretAccessKey: 'secret-key-example-xyz',
  });

  const signed = s3.buildSignedHeaders(
    'PUT',
    'permits/ride-1/permit.bin',
    Buffer.from('encrypted-cipher-blob'),
    new Date('2026-11-27T10:00:00.000Z')
  );

  assert.equal(
    signed.url,
    'https://s3.eu-central-1.amazonaws.com/redsea-passport-vault/permits/ride-1/permit.bin'
  );
  assert.ok(signed.headers.Authorization.startsWith('AWS4-HMAC-SHA256 '));
  assert.ok(signed.headers['x-amz-content-sha256'].length === 64);

  await assert.rejects(
    () => s3.putEncryptedObject('../escape.bin', Buffer.from('bad')),
    /traversal/i
  );
});

test('ExchangeRateService.fetchAndSyncFromUpstream updates USD/EUR pairs from Frankfurter & falls back cleanly', async () => {
  const upserts: Array<{ base: string; quote: string; midRate: number }> = [];
  const fakePrisma = {
    exchangeRateConfig: {
      findUnique: async () => null,
      upsert: async (args: {
        create: { baseCurrency: string; quoteCurrency: string; midMarketRate: number };
      }) => {
        upserts.push({
          base: args.create.baseCurrency,
          quote: args.create.quoteCurrency,
          midRate: args.create.midMarketRate,
        });
      },
    },
  };
  const fakeRedis = { del: async () => 1 };

  const fx = new ExchangeRateService(fakePrisma as never, fakeRedis as never);
  const res = await fx.fetchAndSyncFromUpstream(0.92, async () => {
    return new Response(JSON.stringify({ rates: { EUR: 0.945 } }), {
      status: 200,
    });
  });

  assert.equal(res.source, 'ECB_FRANKFURTER');
  assert.equal(res.usdToEur, 0.945);
  assert.equal(upserts.length, 2);

  // Offline fallback when fetch rejects
  const offlineRes = await fx.fetchAndSyncFromUpstream(0.92, async () => {
    throw new Error('Network unreachable');
  });
  assert.equal(offlineRes.source, 'FALLBACK_CONFIG');
  assert.equal(offlineRes.usdToEur, 0.92);
});

test('NotificationService & HttpChatTranslationProvider dispatch cleanly when configured', async () => {
  const urls: string[] = [];
  const mockFetch: typeof fetch = async (input) => {
    urls.push(String(input));
    if (String(input).includes('deepl')) {
      return new Response(
        JSON.stringify({ translations: [{ text: 'Ich bin am Haupttor.' }] }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
  };

  const notif = new NotificationService({
    resendApiKey: 're_test_1',
    whatsappToken: 'wa_test_1',
    whatsappPhoneNumberId: '12345',
    fetchImpl: mockFetch,
  });

  await notif.notifyDepositConfirmed({
    email: 'guest@example.com',
    whatsappPhone: '+491701234567',
    bookingRef: 'RS-ADV-2026-100001',
    depositFormatted: '€30.00',
    pickupAddress: 'Hurghada Airport',
    dropoffAddress: 'Sahl Hasheesh',
  });
  assert.equal(urls.length, 2);

  const translator = new HttpChatTranslationProvider({
    deeplApiKey: 'deepl-test:fx',
    fetchImpl: mockFetch,
  });
  const translated = await translator.translate(
    'I am at the main gate.',
    'EN',
    'DE'
  );
  assert.equal(translated, 'Ich bin am Haupttor.');
});
