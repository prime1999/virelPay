// components/pay/pay-installment-button.tsx
//
// The "Pay now" button on the buyer's plan page. It asks the server to start the
// next payment of the plan (the amount comes from the database, never from here)
// and sends the buyer on to PayPal.
"use client";

import { useState } from "react";
import { Loader2, Lock } from "lucide-react";

export function PayInstallmentButton({ token, label }: { token: string; label: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/plan/pay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Something went wrong.");
      window.location.assign(json.url); // on to PayPal
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setLoading(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        onClick={pay}
        disabled={loading}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4ade80] to-[#16a34a] text-base font-semibold text-[#052e16] transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60 disabled:opacity-70"
      >
        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Lock className="h-4 w-4" />}
        {loading ? "Taking you to PayPal…" : label}
      </button>
      {error && (
        <p role="alert" className="mt-3 rounded-xl bg-red-400/10 px-3 py-2.5 text-sm text-red-200 ring-1 ring-red-400/20">
          {error}
        </p>
      )}
    </div>
  );
}
