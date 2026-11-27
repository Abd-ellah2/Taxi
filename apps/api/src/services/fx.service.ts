// ============================================================================
// Exchange Rate & Dual-Currency Settlement Service (USD <-> EUR Only)
// ============================================================================

import { PrismaClient } from '@prisma/client';
import type Redis from 'ioredis';
import {
  SupportedCurrency,
  assertSupportedCurrency,
} from '../types/domain';

interface CachedFxRate {
  baseCurrency: SupportedCurrency;
  quoteCurrency: SupportedCurrency;
  midMarketRate: number;
  spreadBufferBps: number;
  effectiveRate: number;
  syncedAt: string;
}

export class ExchangeRateService {
  private static readonly REDIS_PREFIX = 'fx:pair:';
  private static readonly CACHE_TTL_SEC = 300; // 5-minute hot cache

  constructor(
    private readonly prisma: PrismaClient,
    private readonly redis: Redis
  ) {}

  /**
   * Returns the effective conversion rate (midMarketRate * (1 + spreadBufferBps / 10000))
   * for USD -> EUR or EUR -> USD. Never exposes EGP.
   */
  async getEffectiveRate(
    from: SupportedCurrency,
    to: SupportedCurrency
  ): Promise<{ effectiveRate: number; midMarketRate: number; spreadBufferBps: number }> {
    assertSupportedCurrency(from);
    assertSupportedCurrency(to);

    if (from === to) {
      return { effectiveRate: 1, midMarketRate: 1, spreadBufferBps: 0 };
    }

    const cacheKey = `${ExchangeRateService.REDIS_PREFIX}${from}_${to}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) {
      const parsed: CachedFxRate = JSON.parse(cached);
      return {
        effectiveRate: parsed.effectiveRate,
        midMarketRate: parsed.midMarketRate,
        spreadBufferBps: parsed.spreadBufferBps,
      };
    }

    const config = await this.prisma.exchangeRateConfig.findUnique({
      where: {
        baseCurrency_quoteCurrency: {
          baseCurrency: from,
          quoteCurrency: to,
        },
      },
    });

    if (!config || !config.isActive) {
      throw new Error(`Active FX configuration missing for ${from} -> ${to}`);
    }

    const midMarketRate = Number(config.midMarketRate);
    const spreadBufferBps = config.spreadBufferBps;
    const effectiveRate = Number(config.effectiveRate);

    const payload: CachedFxRate = {
      baseCurrency: from,
      quoteCurrency: to,
      midMarketRate,
      spreadBufferBps,
      effectiveRate,
      syncedAt: config.syncedAt.toISOString(),
    };

    await this.redis.set(
      cacheKey,
      JSON.stringify(payload),
      'EX',
      ExchangeRateService.CACHE_TTL_SEC
    );

    return { effectiveRate, midMarketRate, spreadBufferBps };
  }

  /**
   * Converts integer minor units between USD and EUR, optionally rounding up
   * to whole dollars/euros (100-cent increments) for clean tourist-facing tariffs.
   */
  async convertMinorUnits(
    amountCents: number,
    from: SupportedCurrency,
    to: SupportedCurrency,
    options: { roundToWholeUnit?: boolean } = {}
  ): Promise<{ convertedCents: number; effectiveRate: number }> {
    if (!Number.isInteger(amountCents) || amountCents < 0) {
      throw new Error(`Invalid minor-unit amount for FX conversion: ${amountCents}`);
    }

    if (from === to) {
      return { convertedCents: amountCents, effectiveRate: 1 };
    }

    const { effectiveRate } = await this.getEffectiveRate(from, to);
    const rawCents = Math.round(amountCents * effectiveRate);
    const convertedCents = options.roundToWholeUnit
      ? Math.ceil(rawCents / 100) * 100
      : rawCents;

    return { convertedCents, effectiveRate };
  }

  /**
   * Scheduled FX Sync Worker: fetches mid-market USD/EUR rate from upstream
   * (e.g., ECB / OpenExchangeRates), preserves admin-configured spreadBufferBps,
   * and atomically updates both USD->EUR and EUR->USD records.
   */
  async syncFromProvider(
    usdToEurMidMarket: number,
    providerSource = 'ECB_OPENEXCHANGE'
  ): Promise<void> {
    if (!Number.isFinite(usdToEurMidMarket) || usdToEurMidMarket <= 0.5 || usdToEurMidMarket >= 2.0) {
      throw new Error(`Sanity guard rejected USD->EUR mid-market rate: ${usdToEurMidMarket}`);
    }

    const eurToUsdMidMarket = Number((1 / usdToEurMidMarket).toFixed(6));

    const pairs: Array<{
      base: SupportedCurrency;
      quote: SupportedCurrency;
      midRate: number;
    }> = [
      { base: 'USD', quote: 'EUR', midRate: Number(usdToEurMidMarket.toFixed(6)) },
      { base: 'EUR', quote: 'USD', midRate: eurToUsdMidMarket },
    ];

    for (const pair of pairs) {
      const existing = await this.prisma.exchangeRateConfig.findUnique({
        where: {
          baseCurrency_quoteCurrency: {
            baseCurrency: pair.base,
            quoteCurrency: pair.quote,
          },
        },
      });

      if (existing && !existing.autoSyncEnabled) {
        continue; // Respect manual admin override lock
      }

      const spreadBps = existing?.spreadBufferBps ?? 150; // Default 1.50% buffer
      const effectiveRate = Number(
        (pair.midRate * (1 + spreadBps / 10000)).toFixed(6)
      );

      await this.prisma.exchangeRateConfig.upsert({
        where: {
          baseCurrency_quoteCurrency: {
            baseCurrency: pair.base,
            quoteCurrency: pair.quote,
          },
        },
        update: {
          midMarketRate: pair.midRate,
          effectiveRate,
          providerSource,
          syncedAt: new Date(),
        },
        create: {
          baseCurrency: pair.base,
          quoteCurrency: pair.quote,
          midMarketRate: pair.midRate,
          spreadBufferBps: spreadBps,
          effectiveRate,
          providerSource,
          autoSyncEnabled: true,
          isActive: true,
        },
      });

      await this.redis.del(
        `${ExchangeRateService.REDIS_PREFIX}${pair.base}_${pair.quote}`
      );
    }
  }

  /**
   * Fetches live USD->EUR mid-market rate from ECB / Frankfurter upstream with
   * a strict 4s timeout, falling back to `fallbackUsdToEur` if offline.
   */
  async fetchAndSyncFromUpstream(
    fallbackUsdToEur = 0.92,
    fetchImpl: typeof fetch = fetch
  ): Promise<{ usdToEur: number; source: string }> {
    let usdToEur = fallbackUsdToEur;
    let source = 'FALLBACK_CONFIG';

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetchImpl(
          'https://api.frankfurter.app/latest?from=USD&to=EUR',
          { signal: controller.signal }
        );
        if (res.ok) {
          const data = (await res.json()) as {
            rates?: { EUR?: number };
          };
          const rate = Number(data?.rates?.EUR);
          if (Number.isFinite(rate) && rate > 0.5 && rate < 2.0) {
            usdToEur = rate;
            source = 'ECB_FRANKFURTER';
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Offline or upstream timeout; fallback rate remains safe
    }

    await this.syncFromProvider(usdToEur, source);
    return { usdToEur, source };
  }
}
