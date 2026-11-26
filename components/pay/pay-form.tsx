// components/pay/pay-form.tsx
//
// The buyer's checkout card: quantity (tickets only), email, and the PayPal
// button. It never sends a price: the server looks the price up itself.
"use client";

import { useState } from "react";
import { Loader2, Lock, Minus, Plus } from "lucide-react";
import { formatMoney } from "@/lib/products";

export function PayForm({
  slug,
  priceCents,
  isTicket,
  maxQuantity,
  totalLabel = "Total",
}: {
  slug: string;
  priceCents: number;
  isTicket: boolean;
  maxQuantity: number; // how many the buyer can pick (seats left, at most 20)
  totalLabel?: string; // "Due today" for payment plans
}) {
  const [quantity, setQuantity] = useState(1);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const total = priceCents * quantity;

  async function pay(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/pay/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, quantity, email }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Something went wrong.");

      // Hand the buyer over to PayPal to approve the payment.
      window.location.assign(json.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setLoading(false);
    }
    // (on success we leave loading=true: the page is navigating away)
  }

  return (
    <form onSubmit={pay} className="space-y-5">
      {isTicket && (
        <div>
          <p className="mb-2 text-sm text-zinc-400">Tickets</p>
          <div className="flex items-center justify-between rounded-xl bg-white/[0.05] p-1.5 ring-1 ring-white/[0.08]">
            <button
              type="button"
              aria-label="Fewer tickets"
              disabled={quantity <= 1}
              onClick={() => setQuantity((q) => q - 1)}
              className="grid h-9 w-9 place-items-center rounded-lg text-white transition-colors hover:bg-white/10 disabled:opacity-30"
            >
              <Minus className="h-4 w-4" />
            </button>
            <span className="text-base font-semibold text-white" aria-live="polite">
              {quantity}
            </span>
            <button
              type="button"
              aria-label="More tickets"
              disabled={quantity >= maxQuantity}
              onClick={() => setQuantity((q) => q + 1)}
              className="grid h-9 w-9 place-items-center rounded-lg text-white transition-colors hover:bg-white/10 disabled:opacity-30"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      <div>
        <label htmlFor="email" className="mb-2 block text-sm text-zinc-400">
          Your email (for your receipt)
        </label>
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          className="h-11 w-full rounded-xl border-0 bg-white/[0.05] px-4 text-white outline-none ring-1 ring-white/[0.08] placeholder:text-zinc-600 focus:ring-2 focus:ring-emerald-400/50"
        />
      </div>

      <div className="flex items-baseline justify-between border-t border-white/[0.06] pt-4">
        <span className="text-sm text-zinc-400">{totalLabel}</span>
        <span className="text-2xl font-semibold text-white">{formatMoney(total)}</span>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-400/10 px-3 py-2.5 text-sm text-red-200 ring-1 ring-red-400/20">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={loading}
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4ade80] to-[#16a34a] text-base font-semibold text-[#052e16] transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300/60 disabled:opacity-70"
      >
        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Lock className="h-4 w-4" />}
        {loading ? "Taking you to PayPal…" : `Pay ${formatMoney(total)} with PayPal`}
      </button>
    </form>
  );
}
