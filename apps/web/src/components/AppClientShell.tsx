'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { I18nProvider, useTranslation } from '../lib/i18n';
import {
  type AuthUserSession,
  getStoredAuthUser,
} from '../lib/auth-storage';
import { LanguageSelector } from './LanguageSelector';
import { AppInstallChoicePrompt } from './AppInstallChoicePrompt';
import { ServiceWorkerRegister } from './ServiceWorkerRegister';

function NavTabs() {
  const pathname = usePathname();
  const { t } = useTranslation();

  const TABS = [
    { href: '/', label: t('brand_title').split(' ')[0] || 'Home', icon: '⌂' },
    { href: '/ride', label: t('book_transfer'), icon: '✦' },
    { href: '/bookings', label: t('my_bookings'), icon: '📅' },
    { href: '/admin', label: t('admin_portal'), icon: '🛡' },
    { href: '/driver', label: t('driver_cockpit'), icon: '◎' },
  ];

  return (
    <nav
      aria-label="Primary mobile navigation"
      className="sticky bottom-0 z-40 border-t border-[#E6E2D8] bg-white/95 px-2 py-2 backdrop-blur-md"
    >
      <div className="grid grid-cols-5 gap-1">
        {TABS.map((tab) => {
          const isActive =
            tab.href === '/' ? pathname === '/' : pathname.startsWith(tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`flex flex-col items-center justify-center rounded-2xl py-1.5 transition active:scale-95 ${
                isActive
                  ? 'bg-[#0F2936] text-white font-semibold shadow-sm'
                  : 'text-[#5A6B75] hover:bg-[#F3F1EB] hover:text-[#0F2936]'
              }`}
            >
              <span className="text-base leading-none">{tab.icon}</span>
              <span className="mt-1 text-[10px] tracking-tight truncate max-w-[64px]">
                {tab.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

function HeaderBar() {
  const { t } = useTranslation();
  const [isStandalone, setIsStandalone] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserSession | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const inStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((navigator as any).standalone);
      setIsStandalone(inStandalone);

      setAuthUser(getStoredAuthUser());

      const handleAuthChange = (e: Event) => {
        const customEvt = e as CustomEvent<AuthUserSession | null>;
        setAuthUser(customEvt.detail ?? getStoredAuthUser());
      };
      window.addEventListener('safaar:auth_changed', handleAuthChange);
      return () => {
        window.removeEventListener('safaar:auth_changed', handleAuthChange);
      };
    }
  }, []);

  const triggerInstallModal = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('safaar:open_install'));
    }
  };

  return (
    <header className="flex items-center justify-between border-b border-[#E6E2D8] bg-white/90 px-3 py-2.5 backdrop-blur-md">
      <Link href="/" className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#0F2936] text-xs font-bold text-[#E5C378] shadow-sm border border-[#C5A059]/40">
          S
        </span>
        <div className="flex flex-col">
          <span className="text-xs font-black tracking-tight text-[#0F2936] leading-none">
            SAFAAR
          </span>
          <span className="text-[8px] font-semibold tracking-wider text-[#8B6E32] uppercase">
            Riviera Limousine
          </span>
        </div>
      </Link>

      <div className="flex items-center gap-1.5">
        {/* Install App button if running in browser */}
        {!isStandalone && (
          <button
            onClick={triggerInstallModal}
            className="flex items-center gap-1 rounded-xl bg-[#0F2936] px-2 py-1 text-[10px] font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-95 transition shadow-xs border border-[#C5A059]/40"
            title={t('pwa_install_pill')}
          >
            <span>📲</span>
            <span className="hidden xs:inline">{t('pwa_install_pill')}</span>
          </button>
        )}

        {/* Login / Profile Button */}
        {authUser ? (
          <Link
            href="/login"
            className="flex items-center gap-1 rounded-xl bg-[#F0EDE5] border border-[#D5CFBF] px-2 py-1 text-[10px] font-bold text-[#0F2936] hover:bg-[#E5E0D5] transition"
            title={authUser.email ?? authUser.fullName}
          >
            <span className="text-xs">👤</span>
            <span className="max-w-[56px] truncate">
              {authUser.role === 'PLATFORM_ADMIN' || authUser.role === 'DISPATCHER'
                ? 'Admin'
                : authUser.role === 'DRIVER'
                ? 'Driver'
                : authUser.role === 'HOTEL_CONCIERGE' ||
                  authUser.role === 'HOTEL_FINANCE'
                ? 'Hotel'
                : 'Guest'}
            </span>
          </Link>
        ) : (
          <Link
            href="/login"
            className="flex items-center gap-1 rounded-xl bg-[#0F2936] px-2.5 py-1 text-[10px] font-bold text-[#E5C378] hover:bg-[#16384A] active:scale-95 transition shadow-xs border border-[#C5A059]/40"
          >
            <span className="text-xs">👤</span>
            <span>{t('sign_in')}</span>
          </Link>
        )}

        <LanguageSelector />
      </div>
    </header>
  );
}

export function AppClientShell({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider>
      <div className="flex min-h-screen flex-col bg-[#F7F6F2]">
        <HeaderBar />
        <div className="flex-1 pb-16">{children}</div>
        <NavTabs />
        <AppInstallChoicePrompt />
        <ServiceWorkerRegister />
      </div>
    </I18nProvider>
  );
}
