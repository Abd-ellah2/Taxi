'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from '../lib/i18n';

interface QuickRoute {
  pickup: string;
  dropoff: string;
  label: string;
  sedanUSD: number;
  vipUSD: number;
  vanUSD: number;
}

const POPULAR_ROUTES: QuickRoute[] = [
  {
    pickup: 'hurghada_airport',
    dropoff: 'el_gouna',
    label: 'Hurghada Airport (HRG) ⇄ El Gouna',
    sedanUSD: 35,
    vipUSD: 75,
    vanUSD: 55,
  },
  {
    pickup: 'hurghada_airport',
    dropoff: 'sahl_hasheesh',
    label: 'Hurghada Airport (HRG) ⇄ Sahl Hasheesh',
    sedanUSD: 30,
    vipUSD: 65,
    vanUSD: 50,
  },
  {
    pickup: 'hurghada_airport',
    dropoff: 'soma_bay',
    label: 'Hurghada Airport (HRG) ⇄ Soma Bay',
    sedanUSD: 45,
    vipUSD: 90,
    vanUSD: 65,
  },
  {
    pickup: 'hurghada_airport',
    dropoff: 'marsa_alam',
    label: 'Hurghada ⇄ Marsa Alam (280 km)',
    sedanUSD: 110,
    vipUSD: 210,
    vanUSD: 160,
  },
  {
    pickup: 'hurghada_airport',
    dropoff: 'luxor_valley',
    label: 'Hurghada ⇄ Luxor (Valley of Kings)',
    sedanUSD: 130,
    vipUSD: 240,
    vanUSD: 180,
  },
  {
    pickup: 'luxor_valley',
    dropoff: 'aswan_corridor',
    label: 'Luxor ⇄ Aswan & Nile Temple',
    sedanUSD: 115,
    vipUSD: 220,
    vanUSD: 165,
  },
];

export default function LuxuryLandingPage() {
  const router = useRouter();
  const { t, isRtl } = useTranslation();

  // Instant Estimator State
  const [selectedRouteIdx, setSelectedRouteIdx] = useState(0);
  const [vehicleClass, setVehicleClass] = useState<'COMFORT_SEDAN' | 'VIP_LUXURY' | 'FAMILY_VAN'>('COMFORT_SEDAN');

  const activeRoute = POPULAR_ROUTES[selectedRouteIdx];
  const totalFare =
    vehicleClass === 'VIP_LUXURY'
      ? activeRoute.vipUSD
      : vehicleClass === 'FAMILY_VAN'
      ? activeRoute.vanUSD
      : activeRoute.sedanUSD;

  const depositAmount = Math.round(totalFare * 0.3 * 100) / 100;
  const remainderAmount = Math.round((totalFare - depositAmount) * 100) / 100;

  const handleBookNow = () => {
    router.push(
      `/ride?pickup=${activeRoute.pickup}&dropoff=${activeRoute.dropoff}&class=${vehicleClass}`
    );
  };

  const triggerInstallModal = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('safaar:open_install'));
    }
  };

  return (
    <main className="space-y-6 px-4 py-4 max-w-md mx-auto">
      {/* Hero Section */}
      <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-b from-[#0F2936] via-[#122F3D] to-[#0A1D27] p-6 text-white shadow-xl border border-[#C5A059]/30 space-y-4">
        {/* Glow & Badge */}
        <div className="flex items-center justify-between">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-[11px] font-semibold text-[#E5C378] border border-[#E5C378]/30">
            <span className="h-1.5 w-1.5 rounded-full bg-[#4ADE80] animate-pulse" />
            {isRtl ? 'بوابة النقل السياحي المعتمدة' : 'Official Riviera Limousine'}
          </div>
          <span className="text-[10px] text-slate-300 font-mono tracking-wider">
            USD / EUR ONLY
          </span>
        </div>

        <div>
          <h1 className="text-xl sm:text-2xl font-black leading-tight tracking-tight text-white">
            {isRtl
              ? 'ليموزين ونقل سياحي فاخر بين منتجعات البحر الأحمر وصعيد مصر'
              : 'Private Luxury Transfers Across Red Sea Riviera & Nile Valley'}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-300 font-normal">
            {isRtl
              ? 'احجز سيارتك مسبقاً من بلدك بديبوزيت 30% فقط، مع سائقين معتمدين من شرطة السياحة وشات مراقب 24/7.'
              : 'Guaranteed fixed fares with 30% deposit, police clearance, and 24/7 multilingual monitored concierge.'}
          </p>
        </div>

        {/* Embedded Interactive Route Calculator / Booking Widget */}
        <div className="rounded-2xl bg-white/95 p-4 text-[#13222B] shadow-lg backdrop-blur-md space-y-3 border border-white">
          <div className="flex items-center justify-between border-b border-[#E6E2D8] pb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#0F2936]">
              {isRtl ? 'حاسبة السعر الثابت الفوري' : 'Instant Fare Estimator'}
            </span>
            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
              {isRtl ? 'سعر مضمون بدون مزايدة' : 'Guaranteed Fixed Rate'}
            </span>
          </div>

          {/* Route Selector */}
          <div>
            <label className="block text-[10px] font-bold text-[#6E7D86] uppercase mb-1">
              {isRtl ? 'المسار السياحي' : 'Select Corridor / Route'}
            </label>
            <select
              value={selectedRouteIdx}
              onChange={(e) => setSelectedRouteIdx(Number(e.target.value))}
              className="w-full rounded-xl border border-[#D5CFBF] bg-[#F7F6F2] px-3 py-2 text-xs font-semibold text-[#0F2936] outline-none focus:border-[#0F2936]"
            >
              {POPULAR_ROUTES.map((route, idx) => (
                <option key={route.label} value={idx}>
                  {route.label}
                </option>
              ))}
            </select>
          </div>

          {/* Vehicle Class Selector */}
          <div>
            <label className="block text-[10px] font-bold text-[#6E7D86] uppercase mb-1">
              {isRtl ? 'فئة السيارة' : 'Vehicle Class'}
            </label>
            <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setVehicleClass('COMFORT_SEDAN')}
                className={`rounded-xl py-2 px-1 border transition ${
                  vehicleClass === 'COMFORT_SEDAN'
                    ? 'border-[#0F2936] bg-[#0F2936] text-white shadow-xs'
                    : 'border-[#E6E2D8] bg-[#F7F6F2] text-[#5A6B75]'
                }`}
              >
                <div>🚗 {isRtl ? 'سيدان' : 'Sedan'}</div>
                <div className="text-[9px] opacity-80">3 {isRtl ? 'ركاب' : 'Pax'}</div>
              </button>

              <button
                type="button"
                onClick={() => setVehicleClass('VIP_LUXURY')}
                className={`rounded-xl py-2 px-1 border transition ${
                  vehicleClass === 'VIP_LUXURY'
                    ? 'border-[#0F2936] bg-[#0F2936] text-white shadow-xs'
                    : 'border-[#E6E2D8] bg-[#F7F6F2] text-[#5A6B75]'
                }`}
              >
                <div>👑 VIP</div>
                <div className="text-[9px] opacity-80">Mercedes</div>
              </button>

              <button
                type="button"
                onClick={() => setVehicleClass('FAMILY_VAN')}
                className={`rounded-xl py-2 px-1 border transition ${
                  vehicleClass === 'FAMILY_VAN'
                    ? 'border-[#0F2936] bg-[#0F2936] text-white shadow-xs'
                    : 'border-[#E6E2D8] bg-[#F7F6F2] text-[#5A6B75]'
                }`}
              >
                <div>🚐 {isRtl ? 'فان عائلي' : 'Van'}</div>
                <div className="text-[9px] opacity-80">7-14 {isRtl ? 'راكب' : 'Pax'}</div>
              </button>
            </div>
          </div>

          {/* Price Breakdown Preview */}
          <div className="rounded-xl bg-[#F0EDE5] p-3 text-xs space-y-1.5 border border-[#E0DBCF]">
            <div className="flex items-center justify-between font-bold text-[#0F2936]">
              <span>{isRtl ? 'إجمالي السعر الثابت:' : 'Total Guaranteed Fare:'}</span>
              <span className="text-base font-black text-[#0F2936]">${totalFare} USD</span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-[#146C53] font-semibold">
              <span>{isRtl ? 'الديبوزيت المطلوب لتأكيد الحجز (30%):' : '30% Deposit to Confirm Now:'}</span>
              <span className="font-bold">${depositAmount} USD</span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-[#6E7D86]">
              <span>{isRtl ? 'المتبقي (70%) يدفع يوم الرحلة:' : 'Remainder (70%) on ride day:'}</span>
              <span>${remainderAmount} USD</span>
            </div>
          </div>

          {/* Main Action Button */}
          <button
            onClick={handleBookNow}
            className="w-full rounded-xl bg-[#0F2936] py-3 text-xs font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-98 transition shadow-md border border-[#C5A059]/40 flex items-center justify-center gap-1.5"
          >
            <span>{isRtl ? 'احجز الآن وادفع ديبوزيت' : 'Book Transfer & Pay Deposit'} (${depositAmount})</span>
            <span>→</span>
          </button>
        </div>
      </section>

      {/* Dual Web & App Freedom of Choice Banner */}
      <section className="flex items-center justify-between rounded-3xl border border-[#D5CFBF] bg-[#F0EDE5] p-4 text-xs shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0F2936] text-lg text-[#E5C378] shadow-sm">
            📲
          </div>
          <div>
            <div className="font-bold text-[#0F2936]">
              {isRtl ? 'متاح كتطبيق هاتف وموقع ويب معاً' : 'Available as Mobile App & Web'}
            </div>
            <div className="text-[11px] text-[#5A6B75] leading-tight">
              {isRtl
                ? 'استخدمه بحرية تامة: عبر المتصفح أو ثبّته كتطبيق سريع على هاتفك.'
                : 'Browse freely online or install to your home screen with 1 click.'}
            </div>
          </div>
        </div>
        <button
          onClick={triggerInstallModal}
          className="shrink-0 rounded-xl bg-[#0F2936] px-3 py-1.5 text-[11px] font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-95 transition shadow-xs border border-[#C5A059]/30 whitespace-nowrap"
        >
          {t('pwa_install_pill')}
        </button>
      </section>

      {/* Trust Pillars Grid */}
      <section className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3 shadow-xs space-y-1">
          <span className="text-xl">🛡️</span>
          <div className="text-xs font-bold text-[#0F2936]">
            {isRtl ? 'شرطة السياحة' : 'Police Cleared'}
          </div>
          <div className="text-[10px] text-[#6E7D86]">
            {isRtl ? 'شوفير ومركبة معتمدين رسمياً' : 'Verified drivers & permits'}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3 shadow-xs space-y-1">
          <span className="text-xl">💵</span>
          <div className="text-xs font-bold text-[#0F2936]">
            {isRtl ? 'دولار ويورو فقط' : 'Strict USD & EUR'}
          </div>
          <div className="text-[10px] text-[#6E7D86]">
            {isRtl ? 'أسعار ثابتة دون مفاجآت صرف' : 'No exchange rate markups'}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3 shadow-xs space-y-1">
          <span className="text-xl">🔒</span>
          <div className="text-xs font-bold text-[#0F2936]">
            {isRtl ? 'ديبوزيت 30% وإلغاء مجاني' : '30% Deposit & 24h Cancel'}
          </div>
          <div className="text-[10px] text-[#6E7D86]">
            {isRtl ? 'استرداد كامل حتى 24 ساعة' : '100% refund up to 24h prior'}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3 shadow-xs space-y-1">
          <span className="text-xl">💬</span>
          <div className="text-xs font-bold text-[#0F2936]">
            {isRtl ? 'شات مراقب 24/7' : 'Monitored Live Chat'}
          </div>
          <div className="text-[10px] text-[#6E7D86]">
            {isRtl ? 'مترجم تلقائياً مع السائق والدعم' : 'Auto-translated 3-way support'}
          </div>
        </div>
      </section>

      {/* Fleet Showcase */}
      <section className="space-y-3 pt-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#0F2936]">
            {t('view_fleet')}
          </h2>
          <span className="text-[10px] text-[#6E7D86] font-semibold">
            {isRtl ? 'موديلات حديثة مكيفة' : 'Modern A/C Fleet'}
          </span>
        </div>

        <div className="space-y-2.5">
          {/* Sedan */}
          <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-xs flex items-center justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-base">🚗</span>
                <span className="text-xs font-bold text-[#0F2936]">Comfort Sedan</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-700">
                  Toyota / Hyundai
                </span>
              </div>
              <p className="text-[11px] text-[#5A6B75]">
                {isRtl ? 'مناسبة لـ 3 ركاب مع 3 حقائب كبيرة، مكيفة ومريحة.' : 'Max 3 Passengers · 3 Luggage Bags · A/C · Bottled Water'}
              </p>
            </div>
            <Link
              href="/ride?class=COMFORT_SEDAN"
              className="rounded-xl bg-[#F0EDE5] px-3 py-1.5 text-[11px] font-bold text-[#0F2936] hover:bg-[#E5E0D5]"
            >
              {isRtl ? 'حجز' : 'Book'}
            </Link>
          </div>

          {/* VIP Luxury */}
          <div className="rounded-2xl border border-[#C5A059]/40 bg-gradient-to-r from-amber-50/40 via-white to-white p-3.5 shadow-xs flex items-center justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-base">👑</span>
                <span className="text-xs font-bold text-[#0F2936]">VIP Chauffeur (Mercedes)</span>
                <span className="rounded-full bg-[#E5C378]/30 px-2 py-0.5 text-[9px] font-bold text-[#8B6E32]">
                  E-Class / S-Class
                </span>
              </div>
              <p className="text-[11px] text-[#5A6B75]">
                {isRtl ? 'خدمة كبار الزوار، سائق بزي رسمي، لافتة استقبال، خصوصية تامة.' : 'VIP Executive · Meet & Greet sign · Uniformed Chauffeur · Tinted Glass'}
              </p>
            </div>
            <Link
              href="/ride?class=VIP_LUXURY"
              className="rounded-xl bg-[#0F2936] px-3 py-1.5 text-[11px] font-bold text-[#E5C378] hover:bg-[#16384A]"
            >
              {isRtl ? 'حجز' : 'Book'}
            </Link>
          </div>

          {/* Van */}
          <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-xs flex items-center justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-base">🚐</span>
                <span className="text-xs font-bold text-[#0F2936]">Family &amp; Diving Van</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[9px] font-bold text-slate-700">
                  Toyota HiAce / H1
                </span>
              </div>
              <p className="text-[11px] text-[#5A6B75]">
                {isRtl ? 'تتسع لـ 7 إلى 14 راكب مع مساحة لمعدات الغطس والحقائب الضخمة.' : '7 to 14 Passengers · Diving & Kite Gear Storage · Family Friendly'}
              </p>
            </div>
            <Link
              href="/ride?class=FAMILY_VAN"
              className="rounded-xl bg-[#F0EDE5] px-3 py-1.5 text-[11px] font-bold text-[#0F2936] hover:bg-[#E5E0D5]"
            >
              {isRtl ? 'حجز' : 'Book'}
            </Link>
          </div>
        </div>
      </section>

      {/* How it Works (4 Steps) */}
      <section className="rounded-3xl border border-[#E6E2D8] bg-white p-5 shadow-xs space-y-4">
        <h2 className="text-sm font-bold text-[#0F2936]">
          {t('how_it_works')}
        </h2>

        <div className="space-y-3 text-xs text-[#3A4B55]">
          <div className="flex items-start gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
              1
            </span>
            <div>
              <div className="font-bold text-[#0F2936]">
                {isRtl ? 'اختر مسارك وسيارتك' : 'Choose Corridor & Vehicle'}
              </div>
              <div className="text-[11px] text-[#6E7D86]">
                {isRtl ? 'تعرف على السعر الثابت المعتمد بدون أي رسوم خفية.' : 'View guaranteed fixed fare in USD or EUR.'}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
              2
            </span>
            <div>
              <div className="font-bold text-[#0F2936]">
                {isRtl ? 'ادفع ديبوزيت 30% وأكّد حجزك' : 'Pay 30% Deposit'}
              </div>
              <div className="text-[11px] text-[#6E7D86]">
                {isRtl ? 'دفع آمن بالبطاقة عبر Stripe مع إلغاء مجاني حتى 24 ساعة.' : 'Instant Stripe confirmation with 24h free cancellation.'}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
              3
            </span>
            <div>
              <div className="font-bold text-[#0F2936]">
                {isRtl ? 'شات مباشر ومتابعة وصول الطائرة' : 'Chauffeur Chat & Flight Tracking'}
              </div>
              <div className="text-[11px] text-[#6E7D86]">
                {isRtl ? 'تواصل مع سائقك بلغتك الأم وتابع موعد هبوط رحلتك.' : 'Live monitored chat with your driver, auto-translated.'}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
              4
            </span>
            <div>
              <div className="font-bold text-[#0F2936]">
                {isRtl ? 'استمتع بالرحلة وسدد الـ 70% المتبقية' : 'Enjoy Trip & Pay 70% Remainder'}
              </div>
              <div className="text-[11px] text-[#6E7D86]">
                {isRtl ? 'سداد المتبقي يتم يوم الرحلة بكل أريحية.' : 'Settle remainder on ride day with ease.'}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Guest Reviews */}
      <section className="space-y-3">
        <h2 className="text-sm font-bold text-[#0F2936]">
          {t('reviews_title')}
        </h2>

        <div className="grid grid-cols-1 gap-2.5">
          <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0F2936]">🇩🇪 Markus Weber (Munich)</span>
              <span className="text-[10px] text-amber-500">★★★★★</span>
            </div>
            <p className="text-[11px] text-[#5A6B75] leading-relaxed">
              &quot;Booked from Germany before arriving in Hurghada. The driver was waiting with my name sign right at arrivals. Safe, clean Mercedes, and the 30% deposit gave us peace of mind.&quot;
            </p>
          </div>

          <div className="rounded-2xl border border-[#E6E2D8] bg-white p-3.5 shadow-xs space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#0F2936]">🇬🇧 Sarah Jenkins (London)</span>
              <span className="text-[10px] text-amber-500">★★★★★</span>
            </div>
            <p className="text-[11px] text-[#5A6B75] leading-relaxed">
              &quot;The live chat with the chauffeur was super smooth. Fixed USD price without any haggling at the airport. Highly recommended for families!&quot;
            </p>
          </div>
        </div>
      </section>

      {/* Quick Portals & Direct Links */}
      <section className="rounded-3xl border border-[#E6E2D8] bg-white p-4 shadow-xs space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#6E7D86]">
          {isRtl ? 'بوابات المنصة والتسجيل' : 'Platform Portals'}
        </h3>
        <div className="grid grid-cols-2 gap-2 text-xs">
          <Link
            href="/login"
            className="flex items-center gap-2 rounded-2xl bg-[#0F2936] p-3 font-bold text-[#E5C378] shadow-xs hover:bg-[#16384A]"
          >
            <span>👤</span>
            <div>
              <div>{t('sign_in')}</div>
              <div className="text-[9px] text-slate-300 font-normal">
                {isRtl ? 'جميع الحسابات' : 'All Accounts'}
              </div>
            </div>
          </Link>

          <Link
            href="/bookings"
            className="flex items-center gap-2 rounded-2xl border border-[#D5CFBF] bg-[#F7F6F2] p-3 font-bold text-[#0F2936] hover:bg-[#EBE7DD]"
          >
            <span>📅</span>
            <div>
              <div>{t('my_bookings')}</div>
              <div className="text-[9px] text-[#6E7D86] font-normal">
                {isRtl ? 'متابعة وشات' : 'Status & Chat'}
              </div>
            </div>
          </Link>

          <Link
            href="/driver"
            className="flex items-center gap-2 rounded-2xl border border-[#D5CFBF] bg-[#F7F6F2] p-3 font-bold text-[#0F2936] hover:bg-[#EBE7DD]"
          >
            <span>🚗</span>
            <div>
              <div>{t('driver_cockpit')}</div>
              <div className="text-[9px] text-[#6E7D86] font-normal">
                {isRtl ? 'بوابة الشوفير' : 'Driver Portal'}
              </div>
            </div>
          </Link>

          <Link
            href="/admin"
            className="flex items-center gap-2 rounded-2xl border border-[#D5CFBF] bg-[#F7F6F2] p-3 font-bold text-[#0F2936] hover:bg-[#EBE7DD]"
          >
            <span>🛡️</span>
            <div>
              <div>{t('admin_portal')}</div>
              <div className="text-[9px] text-[#6E7D86] font-normal">
                {isRtl ? 'غرفة العمليات' : 'Dispatch Room'}
              </div>
            </div>
          </Link>
        </div>
      </section>

      {/* Footer Branding */}
      <footer className="text-center pt-2 pb-6 space-y-1 text-[#6E7D86]">
        <div className="text-xs font-bold text-[#0F2936]">
          SAFAAR · RED SEA RIVIERA &amp; NILE MOBILITY
        </div>
        <p className="text-[10px]">
          {isRtl
            ? 'نظام النقل السياحي الفاخر — معتمد ومرخص رسمي بالدولار واليورو فقط'
            : 'Licensed tourist transport platform · Strict USD & EUR transactions'}
        </p>
      </footer>
    </main>
  );
}
