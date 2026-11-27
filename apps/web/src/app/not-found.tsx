'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '../lib/i18n';

export default function NotFound() {
  const { t, isRtl } = useTranslation();

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center p-6 text-center space-y-4">
      <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-[#0F2936] text-2xl font-bold text-[#E5C378] shadow-md border border-[#C5A059]/40">
        404
      </div>
      <h2 className="text-base font-bold text-[#0F2936]">
        {isRtl ? 'الصفحة غير موجودة' : 'Page Not Found'}
      </h2>
      <p className="max-w-xs text-xs text-[#5A6B75]">
        {isRtl
          ? 'المسار المطلوب غير متوفر أو تم نقله. يمكنك العودة للصفحة الرئيسية أو حجز رحلتك.'
          : 'The requested page is unavailable. Return to the home screen or book your transfer.'}
      </p>
      <Link
        href="/"
        className="rounded-2xl bg-[#0F2936] px-5 py-2.5 text-xs font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-95 transition shadow-sm border border-[#C5A059]/30"
      >
        {isRtl ? '← العودة للرئيسية' : 'Return Home →'}
      </Link>
    </div>
  );
}
