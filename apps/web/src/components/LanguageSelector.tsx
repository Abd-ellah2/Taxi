'use client';

import React, { useState } from 'react';
import { SUPPORTED_LOCALES, useTranslation } from '../lib/i18n';

export function LanguageSelector() {
  const { locale, setLocale } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);

  const current = SUPPORTED_LOCALES.find((l) => l.code === locale) ?? SUPPORTED_LOCALES[0];

  return (
    <div className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="inline-flex items-center gap-1.5 rounded-full border border-[#E6E2D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2936] shadow-sm transition hover:bg-[#F3F1EB]"
      >
        <span>{current.flag}</span>
        <span>{current.label}</span>
        <span className="text-[10px] text-slate-400">▼</span>
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setIsOpen(false)}
          />
          <div className="absolute right-0 top-full z-50 mt-1.5 w-40 overflow-hidden rounded-2xl border border-[#E6E2D8] bg-white p-1 shadow-xl">
            {SUPPORTED_LOCALES.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => {
                  setLocale(item.code);
                  setIsOpen(false);
                }}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                  locale === item.code
                    ? 'bg-[#0F2936] text-white font-semibold'
                    : 'text-[#13222B] hover:bg-[#F3F1EB]'
                }`}
              >
                <span>{item.flag}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
