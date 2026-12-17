'use client';

import React, { useMemo, useState } from 'react';
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from '@stripe/react-stripe-js';
import { loadStripe } from '@stripe/stripe-js';
import { formatMoney, type SupportedCurrency } from '../types/booking';

const PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY?.trim() || '';

const stripePromise = PUBLISHABLE_KEY ? loadStripe(PUBLISHABLE_KEY) : null;

interface StripeCheckoutPanelProps {
  title: string;
  amountCents: number;
  currency: SupportedCurrency;
  paymentIntentId: string;
  clientSecret: string | null;
  onSuccess: (paymentIntentId: string) => Promise<void> | void;
  onCancel?: () => void;
}

function LiveStripeForm({
  amountCents,
  currency,
  paymentIntentId,
  onSuccess,
  onCancel,
}: {
  amountCents: number;
  currency: SupportedCurrency;
  paymentIntentId: string;
  onSuccess: (paymentIntentId: string) => Promise<void> | void;
  onCancel?: () => void;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stripe || !elements) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await stripe.confirmPayment({
        elements,
        redirect: 'if_required',
      });

      if (result.error) {
        setErrorMsg(result.error.message ?? 'Payment failed.');
        return;
      }

      if (
        result.paymentIntent?.status === 'succeeded' ||
        result.paymentIntent?.status === 'requires_capture'
      ) {
        await onSuccess(result.paymentIntent.id);
      } else {
        setErrorMsg(
          `Unexpected payment status: ${result.paymentIntent?.status ?? 'unknown'}`
        );
      }
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <PaymentElement />
      {errorMsg && (
        <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {errorMsg}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={!stripe || submitting}
          className="flex-1 rounded-2xl bg-[#146C53] py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#0f5440] disabled:opacity-60"
        >
          {submitting
            ? 'Processing...'
            : `Pay ${formatMoney(amountCents, currency)}`}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="rounded-2xl border border-[#E6E2D8] px-4 py-2.5 text-xs font-semibold text-[#5A6B75]"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}

export function StripeCheckoutPanel({
  title,
  amountCents,
  currency,
  paymentIntentId,
  clientSecret,
  onSuccess,
  onCancel,
}: StripeCheckoutPanelProps) {
  const [sandboxBusy, setSandboxBusy] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  const canRenderLiveStripe = useMemo(
    () => Boolean(stripePromise && clientSecret && !paymentIntentId.startsWith('pi_dev_')),
    [clientSecret, paymentIntentId]
  );

  const handleSandboxConfirm = async () => {
    setSandboxBusy(true);
    setSandboxError(null);
    try {
      await onSuccess(paymentIntentId);
    } catch (err) {
      setSandboxError((err as Error).message);
    } finally {
      setSandboxBusy(false);
    }
  };

  return (
    <div className="rounded-3xl border border-[#D4DFE5] bg-[#FAF9F6] p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-xs font-bold text-[#0F2936]">{title}</p>
          <p className="text-[10px] text-[#5A6B75]">
            {canRenderLiveStripe
              ? 'Secured by Stripe · Card, Apple Pay & Google Pay'
              : 'Dev Sandbox Payment Mode (Configure NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY for live cards)'}
          </p>
        </div>
        <span className="rounded-full bg-[#0F2936] px-3 py-1 text-xs font-bold text-white">
          {formatMoney(amountCents, currency)}
        </span>
      </div>

      {canRenderLiveStripe && stripePromise && clientSecret ? (
        <Elements
          stripe={stripePromise}
          options={{
            clientSecret,
            appearance: { theme: 'stripe', variables: { colorPrimary: '#0F2936' } },
          }}
        >
          <LiveStripeForm
            amountCents={amountCents}
            currency={currency}
            paymentIntentId={paymentIntentId}
            onSuccess={onSuccess}
            onCancel={onCancel}
          />
        </Elements>
      ) : (
        <div className="space-y-2">
          {sandboxError && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {sandboxError}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleSandboxConfirm}
              disabled={sandboxBusy}
              className="flex-1 rounded-2xl bg-[#146C53] py-2.5 text-xs font-bold text-white hover:bg-[#0f5440] disabled:opacity-60"
            >
              {sandboxBusy
                ? 'Confirming...'
                : `Confirm Sandbox Payment (${formatMoney(amountCents, currency)})`}
            </button>
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="rounded-2xl border border-[#E6E2D8] px-4 py-2.5 text-xs font-semibold text-[#5A6B75]"
              >
                Cancel
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
