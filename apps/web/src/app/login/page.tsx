'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslation } from '../../lib/i18n';
import { apiClient } from '../../lib/api-client';

type LoginRole = 'GUEST' | 'DRIVER' | 'HOTEL_CONCIERGE' | 'PLATFORM_ADMIN';

export default function UnifiedLoginPage() {
  const router = useRouter();
  const { t, isRtl } = useTranslation();

  const [role, setRole] = useState<LoginRole>('GUEST');
  const [channel, setChannel] = useState<'WHATSAPP' | 'EMAIL'>('EMAIL');
  const [destination, setDestination] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [step, setStep] = useState<'DESTINATION' | 'CODE'>('DESTINATION');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<{ email?: string; role?: string } | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedUser = localStorage.getItem('safaar_auth_user');
      if (savedUser) {
        try {
          setCurrentUser(JSON.parse(savedUser));
        } catch {}
      }
    }
  }, []);

  const handleRoleChange = (newRole: LoginRole) => {
    setRole(newRole);
    setError(null);
    if (newRole === 'PLATFORM_ADMIN') {
      setChannel('EMAIL');
      setDestination('admin@redseamobility.example.com');
    } else if (newRole === 'HOTEL_CONCIERGE') {
      setChannel('EMAIL');
      setDestination('concierge@oberoi.example.com');
    } else if (newRole === 'DRIVER') {
      setChannel('EMAIL');
      setDestination('driver@redseamobility.example.com');
    } else {
      setDestination('');
    }
  };

  const handleRequestOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!destination.trim()) {
      setError(isRtl ? 'يرجى إدخال البريد الإلكتروني أو رقم الواتساب' : 'Please enter email or WhatsApp number');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.requestOtp({
        channel,
        destination: destination.trim(),
      });
      setStep('CODE');
      if (res.devPreviewCode) {
        setDevCode(res.devPreviewCode);
        setOtpCode(res.devPreviewCode);
      }
    } catch (err: any) {
      setError(err?.message || (isRtl ? 'فشل إرسال رمز التحقق' : 'Failed to send OTP'));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpCode.trim()) {
      setError(isRtl ? 'يرجى إدخال رمز التحقق المكون من 6 أرقام' : 'Please enter 6-digit code');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.verifyOtp({
        channel,
        destination: destination.trim(),
        code: otpCode.trim(),
      });

      apiClient.setToken(res.accessToken);

      const userProfile = {
        userId: res.userId,
        email: destination.trim(),
        role: role,
      };

      if (typeof window !== 'undefined') {
        localStorage.setItem('safaar_auth_token', res.accessToken);
        localStorage.setItem('safaar_auth_user', JSON.stringify(userProfile));
        localStorage.setItem('safaar_auth_role', role);
        window.dispatchEvent(new CustomEvent('safaar:auth_changed', { detail: userProfile }));
      }

      // Redirect according to user role
      if (role === 'PLATFORM_ADMIN') {
        router.push('/admin');
      } else if (role === 'HOTEL_CONCIERGE') {
        router.push('/concierge');
      } else if (role === 'DRIVER') {
        router.push('/driver');
      } else {
        router.push('/bookings');
      }
    } catch (err: any) {
      setError(err?.message || (isRtl ? 'رمز التحقق غير صحيح أو منتهي' : 'Invalid or expired OTP code'));
    } finally {
      setLoading(false);
    }
  };

  const handleQuickDemoLogin = (targetRole: LoginRole, targetEmail: string) => {
    setRole(targetRole);
    setChannel('EMAIL');
    setDestination(targetEmail);
    setStep('DESTINATION');
    // auto trigger OTP request
    setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiClient.requestOtp({
          channel: 'EMAIL',
          destination: targetEmail,
        });
        setStep('CODE');
        if (res.devPreviewCode) {
          setDevCode(res.devPreviewCode);
          setOtpCode(res.devPreviewCode);
        }
      } catch (err: any) {
        setError(err?.message || 'Quick login error');
      } finally {
        setLoading(false);
      }
    }, 50);
  };

  const handleSignOut = () => {
    if (typeof window !== 'undefined') {
      localStorage.removeItem('safaar_auth_token');
      localStorage.removeItem('safaar_auth_user');
      localStorage.removeItem('safaar_auth_role');
      window.dispatchEvent(new CustomEvent('safaar:auth_changed', { detail: null }));
    }
    setCurrentUser(null);
    setStep('DESTINATION');
    setOtpCode('');
  };

  return (
    <main className="space-y-4 px-4 py-6 max-w-md mx-auto">
      {/* Header Badge */}
      <div className="text-center space-y-1">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0F2936] text-xl font-black text-[#E5C378] shadow-md border border-[#C5A059]/40 mb-2">
          S
        </div>
        <h1 className="text-lg font-bold text-[#0F2936]">{t('login_title')}</h1>
        <p className="text-xs text-[#5A6B75] leading-relaxed">
          {t('login_subtitle')}
        </p>
      </div>

      {/* If already logged in */}
      {currentUser ? (
        <div className="rounded-3xl border border-[#D5CFBF] bg-white p-5 shadow-sm space-y-3 text-center">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 border border-emerald-200">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            {t('logged_in_as')}: {currentUser.email}
          </div>
          <div className="text-xs text-[#5A6B75]">
            {isRtl ? 'أنت مسجل الدخول بالفعل. يمكنك التوجه مباشرة إلى بوابتك:' : 'You are currently signed in. Jump to your portal:'}
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2">
            <Link
              href="/bookings"
              className="rounded-2xl bg-[#0F2936] py-2.5 text-xs font-bold text-[#E5C378] text-center shadow-xs"
            >
              {t('my_bookings')}
            </Link>
            <Link
              href="/admin"
              className="rounded-2xl border border-[#0F2936] bg-white py-2.5 text-xs font-bold text-[#0F2936] text-center"
            >
              {t('admin_portal')}
            </Link>
          </div>
          <button
            onClick={handleSignOut}
            className="w-full text-center text-xs text-rose-600 hover:underline pt-2 font-semibold"
          >
            {t('sign_out')}
          </button>
        </div>
      ) : (
        <>
          {/* Persona Tabs */}
          <div className="grid grid-cols-4 gap-1 rounded-2xl bg-[#EBE7DD] p-1 text-center text-[11px] font-bold text-[#5A6B75]">
            <button
              onClick={() => handleRoleChange('GUEST')}
              className={`rounded-xl py-2 transition ${
                role === 'GUEST'
                  ? 'bg-white text-[#0F2936] shadow-xs'
                  : 'hover:text-[#0F2936]'
              }`}
            >
              🧳 {t('tab_traveler')}
            </button>
            <button
              onClick={() => handleRoleChange('DRIVER')}
              className={`rounded-xl py-2 transition ${
                role === 'DRIVER'
                  ? 'bg-white text-[#0F2936] shadow-xs'
                  : 'hover:text-[#0F2936]'
              }`}
            >
              🚗 {t('tab_driver')}
            </button>
            <button
              onClick={() => handleRoleChange('HOTEL_CONCIERGE')}
              className={`rounded-xl py-2 transition ${
                role === 'HOTEL_CONCIERGE'
                  ? 'bg-white text-[#0F2936] shadow-xs'
                  : 'hover:text-[#0F2936]'
              }`}
            >
              🏨 {t('tab_hotel')}
            </button>
            <button
              onClick={() => handleRoleChange('PLATFORM_ADMIN')}
              className={`rounded-xl py-2 transition ${
                role === 'PLATFORM_ADMIN'
                  ? 'bg-white text-[#0F2936] shadow-xs'
                  : 'hover:text-[#0F2936]'
              }`}
            >
              🛡️ {t('tab_admin')}
            </button>
          </div>

          {/* Form Card */}
          <div className="rounded-3xl border border-[#E6E2D8] bg-white p-5 shadow-sm space-y-4">
            {error && (
              <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-700 font-semibold">
                ⚠️ {error}
              </div>
            )}

            {step === 'DESTINATION' ? (
              <form onSubmit={handleRequestOtp} className="space-y-3">
                {/* Channel Selector for Guest / Driver */}
                {role === 'GUEST' && (
                  <div className="flex gap-2 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => setChannel('EMAIL')}
                      className={`flex-1 rounded-xl py-1.5 border transition ${
                        channel === 'EMAIL'
                          ? 'border-[#0F2936] bg-[#0F2936] text-white'
                          : 'border-[#E6E2D8] text-[#5A6B75] bg-[#F7F6F2]'
                      }`}
                    >
                      ✉️ {isRtl ? 'البريد الإلكتروني' : 'Email'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setChannel('WHATSAPP')}
                      className={`flex-1 rounded-xl py-1.5 border transition ${
                        channel === 'WHATSAPP'
                          ? 'border-[#25D366] bg-[#25D366] text-white'
                          : 'border-[#E6E2D8] text-[#5A6B75] bg-[#F7F6F2]'
                      }`}
                    >
                      💬 WhatsApp
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#6E7D86] mb-1">
                    {channel === 'EMAIL'
                      ? isRtl ? 'عنوان البريد الإلكتروني' : 'Email Address'
                      : isRtl ? 'رقم هاتف الواتساب (+الدولة)' : 'WhatsApp Phone (+Country Code)'}
                  </label>
                  <input
                    type={channel === 'EMAIL' ? 'email' : 'tel'}
                    required
                    placeholder={
                      channel === 'EMAIL'
                        ? 'e.g. traveler@example.com'
                        : '+20 100 123 4567 or +49 170 1234567'
                    }
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    className="w-full rounded-2xl border border-[#D5CFBF] bg-[#F7F6F2] px-3.5 py-2.5 text-xs text-[#0F2936] outline-none focus:border-[#0F2936] focus:bg-white transition"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-2xl bg-[#0F2936] py-3 text-xs font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-98 transition shadow-md disabled:opacity-50"
                >
                  {loading ? (isRtl ? 'جاري الإرسال...' : 'Sending...') : t('request_otp_btn')} →
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-3">
                <div className="flex items-center justify-between text-xs text-[#5A6B75]">
                  <span>
                    {isRtl ? 'تم إرسال الرمز إلى:' : 'Code sent to:'}{' '}
                    <strong className="text-[#0F2936]">{destination}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('DESTINATION');
                      setOtpCode('');
                    }}
                    className="text-xs text-[#0F2936] font-bold underline"
                  >
                    {isRtl ? 'تعديل' : 'Change'}
                  </button>
                </div>

                {devCode && (
                  <div className="rounded-2xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900">
                    <span className="font-bold">⚡ رمز المطور التجريبي:</span>{' '}
                    <code className="bg-amber-100 px-2 py-0.5 rounded font-mono font-bold text-sm">
                      {devCode}
                    </code>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-[#6E7D86] mb-1">
                    {isRtl ? 'أدخل رمز التحقق (6 أرقام)' : 'Enter 6-Digit Code'}
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={6}
                    placeholder="123456"
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    className="w-full text-center tracking-[0.5em] text-lg font-bold rounded-2xl border border-[#D5CFBF] bg-[#F7F6F2] px-3.5 py-2.5 text-[#0F2936] outline-none focus:border-[#0F2936] focus:bg-white transition"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-2xl bg-[#0F2936] py-3 text-xs font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-98 transition shadow-md disabled:opacity-50"
                >
                  {loading ? (isRtl ? 'جاري التحقق...' : 'Verifying...') : t('enter_otp_btn')} ✓
                </button>
              </form>
            )}
          </div>

          {/* Quick 1-Click Demo Logins for Testing */}
          <div className="rounded-3xl border border-[#E6E2D8] bg-[#F0EDE5] p-4 space-y-2.5 shadow-xs">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F2936]">
              <span>⚡</span>
              <span>{t('demo_quick_logins')}</span>
            </div>
            <p className="text-[11px] text-[#5A6B75]">
              {isRtl
                ? 'انقر لتسجيل الدخول الفوري دون انتظار الرموز لاختبار كل دور في المنصة:'
                : 'One-click instant login to test any role in the platform:'}
            </p>

            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
              <button
                type="button"
                onClick={() => handleQuickDemoLogin('PLATFORM_ADMIN', 'admin@redseamobility.example.com')}
                className="rounded-2xl border border-[#C5A059]/40 bg-white p-2.5 text-left rtl:text-right hover:border-[#0F2936] transition shadow-2xs"
              >
                <div className="font-bold text-[#0F2936]">🛡️ Admin Control</div>
                <div className="text-[10px] text-[#5A6B75] truncate">admin@redsea...</div>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemoLogin('HOTEL_CONCIERGE', 'concierge@oberoi.example.com')}
                className="rounded-2xl border border-[#C5A059]/40 bg-white p-2.5 text-left rtl:text-right hover:border-[#0F2936] transition shadow-2xs"
              >
                <div className="font-bold text-[#0F2936]">🏨 Oberoi Concierge</div>
                <div className="text-[10px] text-[#5A6B75] truncate">concierge@oberoi...</div>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemoLogin('DRIVER', 'driver@redseamobility.example.com')}
                className="rounded-2xl border border-[#C5A059]/40 bg-white p-2.5 text-left rtl:text-right hover:border-[#0F2936] transition shadow-2xs"
              >
                <div className="font-bold text-[#0F2936]">🚗 Chauffeur Cockpit</div>
                <div className="text-[10px] text-[#5A6B75] truncate">driver@redsea...</div>
              </button>

              <button
                type="button"
                onClick={() => handleQuickDemoLogin('GUEST', 'tourist@munich.de')}
                className="rounded-2xl border border-[#C5A059]/40 bg-white p-2.5 text-left rtl:text-right hover:border-[#0F2936] transition shadow-2xs"
              >
                <div className="font-bold text-[#0F2936]">🧳 Munich Guest</div>
                <div className="text-[10px] text-[#5A6B75] truncate">tourist@munich.de</div>
              </button>
            </div>
          </div>
        </>
      )}

      {/* Return to Home Link */}
      <div className="text-center pt-2">
        <Link href="/" className="text-xs text-[#5A6B75] hover:text-[#0F2936] underline font-medium">
          ← {isRtl ? 'العودة للصفحة الرئيسية' : 'Back to Home'}
        </Link>
      </div>
    </main>
  );
}
