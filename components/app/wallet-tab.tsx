// components/app/wallet-tab.tsx
//
// The "Wallet" tab: what the seller can withdraw, what is still waiting, and a
// Withdraw button.
//
// THE 24-HOUR RULE: money from a sale becomes withdrawable 24 hours after it arrived.
// Each payment has its own clock, so some money can be available while newer money
// is still "unlocking". The rule is enforced by the database (lib/wallet.ts and the SQL
// functions get_balance and request_withdrawal); this screen only shows it.
//
// Withdrawing is always a deliberate click with a confirmation step. A withdrawal key
// (made in the browser) makes a double click safe: it can only withdraw once.
"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Clock, Loader2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { btn3d, btnGlass3d, glass, inset } from "@/lib/glass";
import { useAppShell } from "@/components/app/app-shell";
import type { WalletSummary } from "@/lib/wallet";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const STATUS: Record<string, { label: string; cls: string }> = {
  paid: { label: "Sent", cls: "text-emerald-300" },
  processing: { label: "Sending", cls: "text-amber-300" },
  requested: { label: "Requested", cls: "text-amber-300" },
  failed: { label: "Failed", cls: "text-red-300" },
};

export function WalletTab() {
  const { panelVersion } = useAppShell();
  const [w, setW] = useState<WalletSummary | null>(null);
  const [amount, setAmount] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [email, setEmail] = useState("");
  const [editingEmail, setEditingEmail] = useState(false);
  const key = useRef<string | null>(null); // the withdrawal's idempotency key

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/wallet", { cache: "no-store" });
      if (res.ok) setW(await res.json());
    } catch {
      /* keep what we have */
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 30_000);
    return () => clearInterval(t);
  }, [load, panelVersion]);

  if (!w) return <p className="text-sm text-zinc-500">Loading your wallet…</p>;

  const cents = Math.round(parseFloat(amount || "0") * 100);
  const validAmount = Number.isFinite(cents) && cents >= 100 && cents <= w.availableCents && cents <= w.maxWithdrawalCents;
  const maxNow = Math.min(w.availableCents, w.maxWithdrawalCents);

  async function withdraw() {
    if (!w || !validAmount) return;
    setBusy(true);
    setMsg(null);
    key.current = key.current ?? crypto.randomUUID(); // reused on a retry of the SAME withdrawal
    try {
      const res = await fetch("/api/wallet/withdraw", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amountCents: cents, key: key.current }) });
      const json = await res.json();
      if (json.ok) {
        setMsg({ ok: true, text: `${json.amountLabel} is on its way to ${json.email}.` });
        setAmount("");
        setConfirming(false);
        key.current = null; // done: the next withdrawal gets a new key
      } else {
        setMsg({ ok: false, text: json.error ?? "The withdrawal didn't go through." });
        setConfirming(false);
        key.current = null; // a definite answer: start fresh next time
      }
    } catch {
      setMsg({ ok: false, text: "Could not reach the server. Check your connection and try again (nothing is sent twice)." }); // key kept for a safe retry
    }
    setBusy(false);
    load();
  }

  async function saveEmail() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/wallet/payout-email", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const json = await res.json();
      setMsg(json.ok ? { ok: true, text: "Payout email saved." } : { ok: false, text: json.error ?? "Could not save that email." });
      if (json.ok) {
        setEditingEmail(false);
        setEmail("");
      }
    } catch {
      setMsg({ ok: false, text: "Could not save. Check your connection." });
    }
    setBusy(false);
    load();
  }

  return (
    <div className="space-y-6">
      {/* balances */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className={cn(glass, "rounded-2xl p-3.5")}>
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-emerald-200/70">
            <Wallet className="h-3.5 w-3.5" /> Available
          </p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-white">{w.availableLabel}</p>
          <p className="mt-0.5 text-[11px] text-zinc-500">You can withdraw this now</p>
        </div>
        <div className={cn(glass, "rounded-2xl p-3.5")}>
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-amber-200/70">
            <Clock className="h-3.5 w-3.5" /> Unlocking
          </p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-200">{w.pendingLabel}</p>
          <p className="mt-0.5 text-[11px] text-zinc-500">Ready {w.holdHours}h after each payment</p>
        </div>
      </div>

      {w.releases.length > 0 && (
        <div>
          <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">Unlocks next</p>
          <ul className="space-y-1.5">
            {w.releases.map((r) => (
              <li key={r.availableAt} className="flex justify-between text-[13px]">
                <span className="text-zinc-300">{r.amountLabel}</span>
                <span className="text-zinc-500">{when(r.availableAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* payout email */}
      <div>
        <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">Send withdrawals to</p>
        {w.payoutEmail && !editingEmail ? (
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="truncate text-zinc-200">{w.payoutEmail}</span>
            <button type="button" onClick={() => setEditingEmail(true)} className="shrink-0 text-xs text-emerald-300 underline underline-offset-4">
              Change
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-xs text-zinc-500">{w.payoutEmail ? "Enter the PayPal email to send withdrawals to." : "Add the PayPal email you want your money sent to."}</p>
            <div className="flex gap-2">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                aria-label="PayPal payout email"
                className={cn(inset, "h-9 min-w-0 flex-1 rounded-lg px-3 text-[13px] text-white outline-none placeholder:text-zinc-600 focus:border-emerald-300/40")}
              />
              <button type="button" disabled={busy || !email.includes("@")} onClick={saveEmail} className={cn(btn3d, "h-9 rounded-lg px-3.5 text-[13px]")}>
                Save
              </button>
            </div>
            {editingEmail && (
              <button type="button" onClick={() => setEditingEmail(false)} className="text-xs text-zinc-500 underline underline-offset-4">
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {/* withdraw */}
      <div>
        <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">Withdraw</p>

        {!confirming ? (
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <div className={cn(inset, "flex h-10 flex-1 items-center gap-1 rounded-lg px-3 focus-within:border-emerald-300/40")}>
                <span className="text-zinc-500">$</span>
                <input
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="0.00"
                  aria-label="Amount to withdraw in US dollars"
                  className="min-w-0 flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-zinc-600"
                />
              </div>
              <button type="button" onClick={() => setAmount((maxNow / 100).toFixed(2))} disabled={maxNow < 100} className={cn(btnGlass3d, "h-10 rounded-lg px-3 text-[12px] disabled:opacity-40")}>
                Max
              </button>
            </div>
            <button
              type="button"
              disabled={!validAmount || !w.payoutEmail}
              onClick={() => setConfirming(true)}
              className={cn(btn3d, "inline-flex h-10 w-full items-center justify-center rounded-full text-[14px]")}
            >
              Withdraw {validAmount ? `$${(cents / 100).toFixed(2)}` : ""}
            </button>
            <p className="text-xs text-zinc-500">
              {!w.payoutEmail
                ? "Add your payout email above first."
                : w.availableCents < 100
                  ? `Nothing to withdraw yet. Money unlocks ${w.holdHours} hours after each payment arrives.`
                  : `Up to ${w.availableLabel} now. Limit per withdrawal: ${w.maxWithdrawalLabel}.`}
            </p>
          </div>
        ) : (
          <div className={cn(glass, "space-y-3 rounded-2xl p-3.5")}>
            <p className="text-[13px] text-zinc-200">
              Send <span className="font-semibold text-white">${(cents / 100).toFixed(2)}</span> to <span className="font-semibold text-white">{w.payoutEmail}</span>? This can&apos;t be undone.
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={busy} onClick={withdraw} className={cn(btn3d, "inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-full text-[13px]")}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />} Confirm withdrawal
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirming(false)} className={cn(btnGlass3d, "h-9 rounded-full px-4 text-[13px]")}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {msg && (
          <p role="status" className={cn("mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-xs", msg.ok ? "bg-emerald-400/10 text-emerald-200" : "bg-red-400/10 text-red-200")}>
            {msg.ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
            {msg.text}
          </p>
        )}
      </div>

      {/* history */}
      {w.withdrawals.length > 0 && (
        <div>
          <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">Recent withdrawals</p>
          <ul className="divide-y divide-white/[0.06]">
            {w.withdrawals.map((x) => {
              const s = STATUS[x.status] ?? STATUS.requested;
              return (
                <li key={x.id} className="py-2">
                  <div className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="text-zinc-200">{x.amountLabel}</span>
                    <span className={cn("text-xs", s.cls)}>{s.label}</span>
                  </div>
                  <p className="text-[11px] text-zinc-500">{when(x.createdAt)}</p>
                  {x.status === "failed" && x.error && <p className="mt-0.5 text-[11px] text-red-300">{x.error}</p>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
