import React from 'react';
import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppClientShell } from '../components/AppClientShell';

export const viewport: Viewport = {
  themeColor: '#0F2936',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  title: 'Safaar | Red Sea & Nile Private Limousine & Chauffeur',
  description:
    'Guaranteed fixed-rate airport transfers & resort chauffeurs in USD and EUR with 30% deposit across Hurghada, El Gouna, Sahl Hasheesh, Marsa Alam, Luxor & Aswan.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Safaar',
  },
  icons: {
    icon: [
      { url: '/icons/icon.svg', type: 'image/svg+xml' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/icons/apple-touch-icon.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#EFECE6] text-[#13222B] antialiased">
        <div className="mx-auto min-h-screen max-w-md bg-[#F7F6F2] shadow-2xl shadow-slate-900/10 sm:my-4 sm:min-h-[calc(100vh-2rem)] sm:rounded-[2.25rem] sm:border sm:border-[#E5E0D5] sm:overflow-hidden">
          <AppClientShell>{children}</AppClientShell>
        </div>
      </body>
    </html>
  );
}
