'use client';

import React from 'react';
import type { SupportedCurrency } from '../types/booking';

interface CurrencyToggleProps {
  currency: SupportedCurrency;
  onChange: (next: SupportedCurrency) => void;
  disabled?: boolean;
}

export function CurrencyToggle({
  currency,
  onChange,
  disabled = false,
}: CurrencyToggleProps) {
  return (
    <div
      role="group"
      aria-label="Select currency"
      className="inline-flex items-center rounded-full border border-[#E2DDD2] bg-[#F1EFE9] p-1"
    >
      {(['USD', 'EUR'] as const).map((unit) => {
        const active = currency === unit;
        return (
          <button
            key={unit}
            type="button"
            disabled={disabled}
            onClick={() => onChange(unit)}
            className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
              active
                ? 'bg-[#0F2936] text-white shadow-sm'
                : 'text-[#5A6B75] hover:text-[#0F2936]'
            } disabled:cursor-not-allowed disabled:opacity-60`}
          >
            {unit === 'USD' ? '$ USD' : '€ EUR'}
          </button>
        );
      })}
    </div>
  );
}
