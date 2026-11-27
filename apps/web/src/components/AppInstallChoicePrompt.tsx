'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from '../lib/i18n';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function AppInstallChoicePrompt() {
  const { t, isRtl } = useTranslation();
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [installedSuccess, setInstalledSuccess] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    // Detect if running in standalone mode (already installed as PWA or native)
    const inStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as any).standalone);
    setIsStandalone(inStandalone);

    // Detect iOS
    const isAppleDevice =
      /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as any).MSStream;
    setIsIos(isAppleDevice);

    // Listen for Chromium beforeinstallprompt
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

    // Check if user previously made a choice or dismissed
    const savedChoice = localStorage.getItem('safaar_app_choice');
    if (!inStandalone && !savedChoice) {
      // Show prompt after a soft delay (1.5 seconds) so user gets the freedom of choice
      const timer = setTimeout(() => {
        setIsOpen(true);
      }, 1500);
      return () => clearTimeout(timer);
    }

    // Custom event to allow header or settings button to trigger prompt anytime
    const handleOpenInstall = () => {
      setIsOpen(true);
    };
    window.addEventListener('safaar:open_install', handleOpenInstall);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('safaar:open_install', handleOpenInstall);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setInstalledSuccess(true);
          localStorage.setItem('safaar_app_choice', 'app_installed');
          setTimeout(() => setIsOpen(false), 2000);
        }
        setDeferredPrompt(null);
      } catch (err) {
        console.warn('Install prompt error', err);
      }
    } else if (isIos) {
      setShowIosGuide(true);
    } else {
      // Desktop or unsupported browser
      alert(
        isRtl
          ? 'لتثبيت التطبيق: اضغط على أيقونة التثبيت (⊕) في شريط عنوان المتصفح أو من قائمة الخيارات.'
          : 'To install the app: Click the install icon (⊕) in your browser address bar or menu.'
      );
      localStorage.setItem('safaar_app_choice', 'app');
      setIsOpen(false);
    }
  };

  const handleContinueOnWeb = () => {
    localStorage.setItem('safaar_app_choice', 'web');
    setIsOpen(false);
  };

  const handleDismiss = () => {
    localStorage.setItem('safaar_app_choice', 'dismissed');
    setIsOpen(false);
    setShowIosGuide(false);
  };

  // If already running in standalone mode, do not show prompt
  if (isStandalone) {
    return null;
  }

  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#F7F6F2] p-5 shadow-2xl border border-[#E5E0D5] text-[#13222B] transition-transform animate-slideUp">
        {/* iOS Step-by-Step Guide Modal View */}
        {showIosGuide ? (
          <div className="space-y-4 py-2">
            <div className="flex items-center justify-between border-b border-[#E6E2D8] pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">🍏</span>
                <h3 className="text-sm font-bold text-[#0F2936]">
                  {t('pwa_ios_instruction_title')}
                </h3>
              </div>
              <button
                onClick={() => setShowIosGuide(false)}
                className="text-xs text-[#5A6B75] hover:text-[#0F2936] font-semibold"
              >
                ← {isRtl ? 'رجوع' : 'Back'}
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#3A4B55]">
              <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-[#E6E2D8] shadow-sm">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
                  1
                </span>
                <p className="leading-relaxed">
                  {t('pwa_ios_instruction_step1')}
                </p>
              </div>

              <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-[#E6E2D8] shadow-sm">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
                  2
                </span>
                <p className="leading-relaxed">
                  {t('pwa_ios_instruction_step2')}
                </p>
              </div>

              <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-[#E6E2D8] shadow-sm">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#0F2936] text-[11px] font-bold text-[#E5C378]">
                  3
                </span>
                <p className="leading-relaxed">
                  {t('pwa_ios_instruction_step3')}
                </p>
              </div>
            </div>

            <button
              onClick={handleContinueOnWeb}
              className="mt-3 w-full rounded-2xl bg-[#0F2936] py-3 text-xs font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-98 transition shadow-md"
            >
              {isRtl ? 'حسناً، فهمت' : 'Got it!'}
            </button>
          </div>
        ) : (
          /* Main Choice Modal */
          <div className="space-y-4">
            {/* Top Bar with Icon & Dismiss */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0F2936] shadow-md border border-[#C5A059]/40">
                  <span className="text-lg font-black text-[#E5C378]">S</span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#0F2936]">
                    {t('pwa_choice_title')}
                  </h3>
                  <span className="text-[10px] font-semibold text-[#8B6E32] bg-[#FAF3E0] px-2 py-0.5 rounded-full inline-block mt-0.5 border border-[#EAD5A0]">
                    PWA & Web Dual-Mode
                  </span>
                </div>
              </div>
              <button
                onClick={handleDismiss}
                className="rounded-full p-1.5 text-[#8A9BA5] hover:bg-[#EAE6DD] hover:text-[#0F2936] transition"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#4A5B65]">
              {t('pwa_choice_subtitle')}
            </p>

            {/* Feature Highlights */}
            <div className="grid grid-cols-1 gap-2 rounded-2xl bg-white/80 p-3 border border-[#E6E2D8] text-[11px] text-[#33444F]">
              <div className="flex items-center gap-2">
                <span className="text-sm text-[#0F2936]">⚡</span>
                <span>{t('pwa_feature_instant')}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-[#0F2936]">🌐</span>
                <span>{t('pwa_feature_offline')}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm text-[#0F2936]">📱</span>
                <span>{t('pwa_feature_fullscreen')}</span>
              </div>
            </div>

            {installedSuccess ? (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-center text-xs font-bold text-emerald-800">
                ✓ {isRtl ? 'تم تثبيت التطبيق بنجاح!' : 'App installed successfully!'}
              </div>
            ) : (
              /* Two Choice Action Buttons */
              <div className="space-y-2 pt-1">
                {/* Primary Choice: Install App */}
                <button
                  onClick={handleInstallClick}
                  className="w-full flex items-center justify-center gap-2 rounded-2xl bg-[#0F2936] py-3 text-xs font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-98 transition shadow-lg shadow-[#0F2936]/20 border border-[#C5A059]/40"
                >
                  <span>{t('pwa_btn_install')}</span>
                  <span className="text-[10px] bg-[#E5C378]/20 px-2 py-0.5 rounded-full text-white">
                    {isIos ? 'iOS' : 'Android / PC'}
                  </span>
                </button>

                {/* Secondary Choice: Continue in Web Browser */}
                <button
                  onClick={handleContinueOnWeb}
                  className="w-full rounded-2xl bg-white py-2.5 text-xs font-semibold text-[#0F2936] hover:bg-[#F0EDE5] active:scale-98 transition border border-[#D5D0C5]"
                >
                  {t('pwa_btn_continue_web')}
                </button>
              </div>
            )}

            <div className="text-center">
              <button
                onClick={handleDismiss}
                className="text-[10px] text-[#7A8B95] hover:underline"
              >
                {t('pwa_dismiss')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
