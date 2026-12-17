// ============================================================================
// Bilingual Ride Chat & Auto-Translation Service (AR <-> EN, DE, RU, IT, FR)
// Includes instant offline-safe hospitality phrase dictionary
// ============================================================================

import type { SpokenLanguage } from '../types/domain';

export interface TranslatedChatMessage {
  id: string;
  rideId: string;
  senderRole: 'GUEST' | 'DRIVER' | 'CONCIERGE';
  sourceLanguage: SpokenLanguage;
  targetLanguage: SpokenLanguage;
  originalText: string;
  translatedText: string;
  sentAt: string;
}

const HOSPITALITY_PHRASEBOOK: Record<
  string,
  Partial<Record<SpokenLanguage, string>>
> = {
  AT_HOTEL_GATE: {
    EN: 'I have arrived and am waiting at the hotel main security gate.',
    DE: 'Ich bin angekommen und warte am Haupteingang des Hotels.',
    RU: 'Я прибыл и ожидаю у главного входа в отель.',
    IT: 'Sono arrivato e aspetto al cancello principale dell’hotel.',
    FR: 'Je suis arrivé et j’attends à l’entrée principale de l’hôtel.',
    AR: 'لقد وصلت وأنتظر عند البوابة الرئيسية للفندق.',
  },
  AT_ARRIVALS_SIGN: {
    EN: 'I am inside the airport arrivals hall holding your name sign.',
    DE: 'Ich stehe mit Ihrem Namensschild in der Ankunftshalle.',
    RU: 'Я в зале прилета аэропорта с табличкой с вашим именем.',
    IT: 'Sono nella sala arrivi con il cartello con il vostro nome.',
    FR: 'Je suis dans le hall des arrivées avec votre pancarte nominative.',
    AR: 'أنا داخل صالة الوصول بالمطار وأحمل لافتة باسمك.',
  },
  FIVE_MIN_AWAY: {
    EN: 'I am 5 minutes away from pickup.',
    DE: 'Ich bin in 5 Minuten am Abholpunkt.',
    RU: 'Буду на месте посадки через 5 минут.',
    IT: 'Arrivo al punto di prelievo tra 5 minuti.',
    FR: 'J’arrive au point de prise en charge dans 5 minutes.',
    AR: 'سأصل إلى نقطة الالتقاء خلال 5 دقائق.',
  },
  CHECKPOINT_PASSPORTS: {
    EN: 'Please keep your passports ready for the upcoming tourism checkpoint.',
    DE: 'Bitte halten Sie Ihre Reisepässe für den kommenden Kontrollpunkt bereit.',
    RU: 'Пожалуйста, подготовьте паспорта для туристического КПП.',
    IT: 'Tenete pronti i passaporti per il prossimo posto di blocco turistico.',
    FR: 'Veuillez préparer vos passeports pour le prochain poste de contrôle.',
    AR: 'يرجى تجهيز جوازات السفر لنقطة التفتيش السياحية القادمة.',
  },
};

export interface ExternalTranslationProvider {
  translate(
    text: string,
    from: SpokenLanguage,
    to: SpokenLanguage
  ): Promise<string>;
}

const LANG_NAMES: Record<SpokenLanguage, string> = {
  EN: 'English',
  DE: 'German',
  RU: 'Russian',
  IT: 'Italian',
  FR: 'French',
  AR: 'Arabic',
};

export class HttpChatTranslationProvider implements ExternalTranslationProvider {
  constructor(
    private readonly config: {
      openaiApiKey?: string;
      openaiBaseUrl?: string;
      deeplApiKey?: string;
      fetchImpl?: typeof fetch;
    } = {}
  ) {}

  async translate(
    text: string,
    from: SpokenLanguage,
    to: SpokenLanguage
  ): Promise<string> {
    const fetchFn = this.config.fetchImpl ?? fetch;

    if (this.config.deeplApiKey) {
      const host = this.config.deeplApiKey.endsWith(':fx')
        ? 'https://api-free.deepl.com'
        : 'https://api.deepl.com';
      const res = await fetchFn(`${host}/v2/translate`, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${this.config.deeplApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          text: [text],
          source_lang: from,
          target_lang: to,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          translations?: Array<{ text?: string }>;
        };
        if (data.translations?.[0]?.text) return data.translations[0].text;
      }
    }

    if (this.config.openaiApiKey) {
      const base =
        this.config.openaiBaseUrl ?? 'https://api.openai.com/v1';
      const res = await fetchFn(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.openaiApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          temperature: 0.1,
          messages: [
            {
              role: 'system',
              content: `Translate the hospitality chauffeur chat message concisely from ${LANG_NAMES[from]} to ${LANG_NAMES[to]}. Return only the translated text.`,
            },
            { role: 'user', content: text },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = data.choices?.[0]?.message?.content?.trim();
        if (out) return out;
      }
    }

    return `[${to}] ${text}`;
  }
}

export function createConfiguredTranslationService(
  env: Record<string, string | undefined> = process.env
): ChatTranslationService {
  if (env.DEEPL_API_KEY || env.OPENAI_API_KEY) {
    return new ChatTranslationService(
      new HttpChatTranslationProvider({
        deeplApiKey: env.DEEPL_API_KEY,
        openaiApiKey: env.OPENAI_API_KEY,
        openaiBaseUrl: env.OPENAI_BASE_URL,
      })
    );
  }
  return new ChatTranslationService();
}

export class ChatTranslationService {
  constructor(private readonly provider?: ExternalTranslationProvider) {}

  async translateMessage(params: {
    id: string;
    rideId: string;
    senderRole: 'GUEST' | 'DRIVER' | 'CONCIERGE';
    sourceLanguage: SpokenLanguage;
    targetLanguage: SpokenLanguage;
    textOrPhraseKey: string;
  }): Promise<TranslatedChatMessage> {
    const phraseMatch = HOSPITALITY_PHRASEBOOK[params.textOrPhraseKey];
    if (phraseMatch) {
      return {
        id: params.id,
        rideId: params.rideId,
        senderRole: params.senderRole,
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        originalText:
          phraseMatch[params.sourceLanguage] ??
          phraseMatch.EN ??
          params.textOrPhraseKey,
        translatedText:
          phraseMatch[params.targetLanguage] ??
          phraseMatch.EN ??
          params.textOrPhraseKey,
        sentAt: new Date().toISOString(),
      };
    }

    if (params.sourceLanguage === params.targetLanguage) {
      return {
        id: params.id,
        rideId: params.rideId,
        senderRole: params.senderRole,
        sourceLanguage: params.sourceLanguage,
        targetLanguage: params.targetLanguage,
        originalText: params.textOrPhraseKey,
        translatedText: params.textOrPhraseKey,
        sentAt: new Date().toISOString(),
      };
    }

    const translatedText = this.provider
      ? await this.provider.translate(
          params.textOrPhraseKey,
          params.sourceLanguage,
          params.targetLanguage
        )
      : `[${params.targetLanguage}] ${params.textOrPhraseKey}`;

    return {
      id: params.id,
      rideId: params.rideId,
      senderRole: params.senderRole,
      sourceLanguage: params.sourceLanguage,
      targetLanguage: params.targetLanguage,
      originalText: params.textOrPhraseKey,
      translatedText,
      sentAt: new Date().toISOString(),
    };
  }
}
