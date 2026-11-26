// lib/wallet.ts
//
// THE SELLER'S WALLET. Server only.
//
// The rule: money from a sale can be withdrawn only HOLD_HOURS (24) after it arrived.
// This is built into the database, not the screen:
//   * every sale writes a row in ledger_entries with available_at = payment time + hold
//     (record_payment, record_shop_payment)
//   * get_balance() counts a row as AVAILABLE only once available_at has passed;
//     the rest is PENDING
//   * request_withdrawal() refuses more than the available amount, locks the seller row
//     so two requests can't spend the same money, and reuses the result for a repeated
//     idempotency key (a double click withdraws once)
//
// Withdrawing: request_withdrawal() reserves the money (a negative ledger row), then
// PayPal Payouts sends it, then finalize_withdrawal() marks it paid, or puts the money
// back if PayPal refused. Each sale unlocks on its own clock: $20 that arrived
// yesterday is available while $30 that arrived an hour ago is still pending.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatMoney } from "@/lib/products";
import { createPayout } from "@/lib/paypal";
import { logActivity } from "@/lib/activity";

export type WalletSummary = {
  availableCents: number;
  pendingCents: number;
  availableLabel: string;
  pendingLabel: string;
  holdHours: number;
  maxWithdrawalCents: number;
  maxWithdrawalLabel: string;
  payoutEmail: string | null;
  /** When pending money unlocks, grouped by hour */
  releases: { amountLabel: string; availableAt: string }[];
  withdrawals: { id: string; amountLabel: string; status: string; createdAt: string; error: string | null }[];
};

const MIN_WITHDRAWAL_CENTS = 100; // $1.00

export async function getWallet(db: SupabaseClient, sellerId: string): Promise<WalletSummary> {
  const [balRes, sellerRes, pendRes, wdRes] = await Promise.all([
    db.rpc("get_balance", { p_seller_id: sellerId }),
    db.from("sellers").select("payout_email, hold_hours, max_withdrawal_cents").eq("id", sellerId).single(),
    db
      .from("ledger_entries")
      .select("amount_cents, available_at")
      .eq("seller_id", sellerId)
      .eq("type", "sale")
      .gt("available_at", new Date().toISOString())
      .order("available_at")
      .limit(200),
    db.from("withdrawals").select("id, amount_cents, status, created_at, error").eq("seller_id", sellerId).order("created_at", { ascending: false }).limit(10),
  ]);

  const bal = Array.isArray(balRes.data) ? balRes.data[0] : balRes.data;
  const available = Number(bal?.available_cents ?? 0);
  const pending = Number(bal?.pending_cents ?? 0);

  // Group the upcoming unlocks by hour so the list stays short.
  const grouped = new Map<string, number>();
  for (const e of (pendRes.data ?? []) as any[]) {
    const hour = new Date(e.available_at).toISOString().slice(0, 13);
    grouped.set(hour, (grouped.get(hour) ?? 0) + e.amount_cents);
  }
  const releases = [...grouped.entries()].slice(0, 8).map(([hour, cents]) => ({
    amountLabel: formatMoney(cents),
    availableAt: `${hour}:00:00.000Z`,
  }));

  const seller = sellerRes.data as any;
  return {
    availableCents: available,
    pendingCents: pending,
    availableLabel: formatMoney(available),
    pendingLabel: formatMoney(pending),
    holdHours: seller?.hold_hours ?? 24,
    maxWithdrawalCents: seller?.max_withdrawal_cents ?? 100000,
    maxWithdrawalLabel: formatMoney(seller?.max_withdrawal_cents ?? 100000),
    payoutEmail: seller?.payout_email ?? null,
    releases,
    withdrawals: ((wdRes.data ?? []) as any[]).map((w) => ({
      id: w.id,
      amountLabel: formatMoney(w.amount_cents),
      status: w.status,
      createdAt: w.created_at,
      error: w.error,
    })),
  };
}

export type WithdrawResult =
  | { ok: true; amountLabel: string; email: string; repeated?: boolean }
  | { ok: false; error: string };

/** Turns PayPal's error name into something a seller can act on. */
function payoutMessage(reason: string): string {
  if (/INSUFFICIENT_FUNDS/i.test(reason)) return "PayPal could not send the money right now (the platform account is short of funds). Your balance was not touched. Please try again later.";
  if (/AUTHORIZATION|PERMISSION|NOT_AUTHORIZED|403/i.test(reason)) return "PayPal didn't allow the payout. Payouts must be enabled for the PayPal app. Your balance was not touched.";
  if (/RECEIVER|EMAIL|USER_BUSINESS_ERROR|RECIPIENT/i.test(reason)) return "PayPal could not send to that email address. Check your payout email. Your balance was not touched.";
  return "PayPal could not complete the payout. Your balance was not touched. Please try again.";
}

export async function withdraw(db: SupabaseClient, sellerId: string, amountCents: number, idempotencyKey: string): Promise<WithdrawResult> {
  if (!Number.isInteger(amountCents) || amountCents < MIN_WITHDRAWAL_CENTS) return { ok: false, error: "The minimum withdrawal is $1.00." };

  // 1. Reserve the money. The database enforces the 24-hour rule and the limits.
  const { data, error } = await db.rpc("request_withdrawal", {
    p_seller_id: sellerId,
    p_amount_cents: amountCents,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    const msg = error.message;
    if (msg.includes("insufficient_funds")) {
      const w = await getWallet(db, sellerId);
      return {
        ok: false,
        error: `You can withdraw up to ${w.availableLabel} right now. Each payment unlocks ${w.holdHours} hours after it arrives${w.pendingCents > 0 ? `, and ${w.pendingLabel} is still waiting` : ""}.`,
      };
    }
    if (msg.includes("over_withdrawal_limit")) return { ok: false, error: "That is above your limit for a single withdrawal." };
    if (msg.includes("no_payout_email")) return { ok: false, error: "Add your PayPal payout email first." };
    if (msg.includes("invalid_amount")) return { ok: false, error: "Enter a valid amount." };
    console.error("request_withdrawal failed:", msg);
    return { ok: false, error: "We couldn't start the withdrawal. Please try again." };
  }

  const w = Array.isArray(data) ? data[0] : data;

  // A repeated click (same key) that is already being handled or finished: report it, don't pay again.
  const { data: claimed } = await db
    .from("withdrawals")
    .update({ status: "processing" })
    .eq("id", w.id)
    .eq("status", "requested")
    .select("id")
    .maybeSingle();
  if (!claimed) return { ok: true, amountLabel: formatMoney(w.amount_cents), email: w.payout_email, repeated: true };

  // 2. Send it with PayPal Payouts.
  try {
    const payout = await createPayout({ email: w.payout_email, amountCents: w.amount_cents, withdrawalId: w.id });
    await db.rpc("finalize_withdrawal", { p_withdrawal_id: w.id, p_success: true, p_paypal_batch_id: payout.batchId, p_error: null });
    return { ok: true, amountLabel: formatMoney(w.amount_cents), email: w.payout_email };
  } catch (err) {
    const reason = err instanceof Error ? err.message : "unknown";
    console.error("payout failed:", reason);
    // PayPal said no: put the money back in the wallet.
    await db.rpc("finalize_withdrawal", { p_withdrawal_id: w.id, p_success: false, p_paypal_batch_id: null, p_error: reason });
    return { ok: false, error: payoutMessage(reason) };
  }
}

/** Saves the PayPal email withdrawals are sent to. The seller does this on screen, never through the AI. */
export async function setPayoutEmail(db: SupabaseClient, sellerId: string, email: string) {
  await db.from("sellers").update({ payout_email: email.trim() }).eq("id", sellerId);
  const [name, domain] = email.trim().split("@");
  await logActivity(db, { sellerId, kind: "settings_updated", message: `Changed your payout email to ${name.slice(0, 2)}***@${domain}` });
}
