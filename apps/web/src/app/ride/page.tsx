import React, { Suspense } from 'react';
import { GuestBookingFlow } from '../../components/GuestBookingFlow';

export const metadata = {
  title: 'Red Sea & Nile Riviera Chauffeur | Private Hotel Transfers',
  description:
    'Instant fixed-rate transfers and live chauffeur bidding in USD & EUR across Hurghada, El Gouna, Marsa Alam, Luxor, Aswan & Abu Simbel.',
};

export default function GuestRideBookingPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-amber-300">
          Verifying hotel room session...
        </div>
      }
    >
      <GuestBookingFlow />
    </Suspense>
  );
}
