// lib/plans.ts
//
// The write side of payment plans (deposits and installments). Server only.
//
//   settlePlanPayment()   after ANY payment of a plan product is recorded: create the
//                         buyer's agreement (first part) or mark the part paid (later parts)
//   loadPlanContext()     "which part is this payment, and does it trigger delivery?"
//                         (used by the fulfillment runner and the success page)
//   loadPlanByToken()     the buyer's private plan page
//   runPlanReminders()    emails buyers whose next part is coming up or overdue
//
// The reading side (lists for the seller) is fetchPlans() in lib/ops.ts.
// The database does the heavy lifting through the SQL functions in
// supabase/migrations/20261101000000_installments.sql.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sendEmail } from "@/lib/email";
import { installmentReminderEmail } from "@/lib/email-templates";
import { getAppUrl } from "@/lib/app-url";
import { formatMoney, type ProductRow } from "@/lib/products";
import { planRef } from "@/lib/ops";

const DAY = 86_400_000;

/** Reminders: at most this many per part, about 2 days apart, starting 3 days before it's due. */
const MAX_REMINDERS = 4;
const REMIND_AHEAD_DAYS = 3;
const REMIND_EVERY_DAYS = 2;

export type PlanInstallmentRow = {
  id: string;
  seq: number;
  label: string;
  amount_cents: number;
  due_at: string;
  status: "pending" | "paid" | "canceled";
  payment_id: string | null;
  paid_at: string | null;
  reminders_sent: number;
  last_reminded_at: string | null;
};

export type PlanPurchaseRow = {
  id: string;
  token: string;
  structure_id: string;
  seller_id: string;
  buyer_email: string;
  total_cents: number;
  deliver_after: "first" | "final";
  status: "active" | "completed" | "canceled";
};

/** What a payment means inside a plan. */
export type PlanContext = {
  purchase: PlanPurchaseRow;
  installments: PlanInstallmentRow[];
  current: PlanInstallmentRow; // the part this payment paid
  count: number;
  /** true when this payment is the one that triggers delivery (first or final, per the plan) */
  isDelivery: boolean;
  isFinal: boolean;
  /** the next unpaid part after this payment, if any */
  next: PlanInstallmentRow | null;
};

// ---------------------------------------------------------------------
// After a plan payment is recorded
// ---------------------------------------------------------------------
/**
 * Call right after record_payment() succeeds for a product that has a plan.
 * First payment: creates the agreement. Later payments: marks the part paid and
 * completes the plan when nothing is left. Safe to call twice.
 */
export async function settlePlanPayment(db: SupabaseClient, paymentId: string): Promise<void> {
  const { data: payment } = await db.from("payments").select("id, structure_id").eq("id", paymentId).maybeSingle();
  if (!payment) return;

  const { data: product } = await db.from("structures").select("config").eq("id", payment.structure_id).maybeSingle();
  const plan = product?.config?.payment_plan;
  if (!plan) return; // not a plan product

  const { data: linked } = await db.from("plan_installments").select("id").eq("payment_id", paymentId).maybeSingle();
  if (!linked) {
    // The first payment: create the agreement and all its parts.
    const { error } = await db.rpc("start_plan_purchase", {
      p_payment_id: paymentId,
      p_parts: plan.parts,
      p_deliver_after: plan.deliverAfter ?? "final",
    });
    if (error) {
      console.error("start_plan_purchase failed:", error.message);
      return;
    }
  }

  const { error } = await db.rpc("finish_installment_payment", { p_payment_id: paymentId });
  if (error) console.error("finish_installment_payment failed:", error.message);
}

// ---------------------------------------------------------------------
// Context for a payment
// ---------------------------------------------------------------------
export async function loadPlanContext(db: SupabaseClient, paymentId: string): Promise<PlanContext | null> {
  const { data: current } = await db.from("plan_installments").select("*").eq("payment_id", paymentId).maybeSingle();
  if (!current) return null;

  const { data: purchase } = await db.from("plan_purchases").select("*").eq("id", current.purchase_id).single();
  const { data: rows } = await db.from("plan_installments").select("*").eq("purchase_id", current.purchase_id).order("seq");
  const installments = (rows ?? []) as PlanInstallmentRow[];
  if (!purchase || installments.length === 0) return null;

  const count = installments.length;
  const isDelivery = purchase.deliver_after === "first" ? current.seq === 1 : current.seq === count;
  const next = installments.find((i) => i.status === "pending" && i.seq !== current.seq) ?? null;

  return { purchase: purchase as PlanPurchaseRow, installments, current: current as PlanInstallmentRow, count, isDelivery, isFinal: current.seq === count, next };
}

/** The buyer's private plan page: everything about their agreement. */
export async function loadPlanByToken(db: SupabaseClient, token: string) {
  const { data: purchase } = await db.from("plan_purchases").select("*").eq("token", token).maybeSingle();
  if (!purchase) return null;

  const [{ data: rows }, { data: product }, { data: seller }] = await Promise.all([
    db.from("plan_installments").select("*").eq("purchase_id", purchase.id).order("seq"),
    db.from("structures").select("*").eq("id", purchase.structure_id).single(),
    db.from("sellers").select("business_name, email").eq("id", purchase.seller_id).single(),
  ]);
  const installments = (rows ?? []) as PlanInstallmentRow[];
  const paid = installments.filter((i) => i.status === "paid");
  const delivered = purchase.deliver_after === "first" ? installments[0]?.status === "paid" : installments.length > 0 && installments.every((i) => i.status === "paid");

  return {
    purchase: purchase as PlanPurchaseRow,
    installments,
    product: product as ProductRow,
    seller: seller as { business_name: string | null; email: string | null } | null,
    paidCents: paid.reduce((sum, i) => sum + i.amount_cents, 0),
    nextPending: installments.find((i) => i.status === "pending") ?? null,
    delivered,
  };
}

// ---------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------
export type ReminderResult = { sent: number; skipped: number; failed: { ref: string; error: string }[] };

/**
 * Emails buyers whose next installment is due within 3 days, or already overdue.
 *   - at most 4 reminders per part, about 2 days apart
 *   - skipped for sellers who switched automatic reminders off (unless `force`)
 *
 * Options:
 *   sellerId   only this seller's plans (omit for all sellers: the daily job)
 *   planRef    only this plan (a seller asking "remind Tolu")
 *   force      ignore the 2-day spacing and the seller's automatic switch (a seller asked for it)
 */
export async function runPlanReminders(db: SupabaseClient, opts: { sellerId?: string; planRef?: string; force?: boolean } = {}): Promise<ReminderResult> {
  const result: ReminderResult = { sent: 0, skipped: 0, failed: [] };
  const now = Date.now();
  const horizon = new Date(now + REMIND_AHEAD_DAYS * DAY).toISOString();

  const { data: due } = await db
    .from("plan_installments")
    .select("*")
    .eq("status", "pending")
    .lte("due_at", horizon)
    .lt("reminders_sent", MAX_REMINDERS)
    .order("seq")
    .limit(300);

  // One reminder per agreement: its earliest unpaid part.
  const earliest = new Map<string, PlanInstallmentRow & { purchase_id: string }>();
  for (const row of (due ?? []) as (PlanInstallmentRow & { purchase_id: string })[]) {
    if (!earliest.has(row.purchase_id)) earliest.set(row.purchase_id, row);
  }
  if (earliest.size === 0) return result;

  let purchaseQuery = db.from("plan_purchases").select("*").in("id", [...earliest.keys()]).eq("status", "active");
  if (opts.sellerId) purchaseQuery = purchaseQuery.eq("seller_id", opts.sellerId);
  const { data: purchases } = await purchaseQuery;

  for (const purchase of (purchases ?? []) as PlanPurchaseRow[]) {
    const ref = planRef(purchase.id);
    if (opts.planRef && opts.planRef.trim().toUpperCase().replace(/^#/, "").slice(0, 8) !== ref) continue;

    const inst = earliest.get(purchase.id)!;

    const [{ data: seller }, { data: product }] = await Promise.all([
      db.from("sellers").select("business_name, email, auto_remind_installments").eq("id", purchase.seller_id).single(),
      db.from("structures").select("title").eq("id", purchase.structure_id).single(),
    ]);

    // Respect the seller's switch and the spacing between reminders.
    if (!opts.force) {
      if (seller?.auto_remind_installments === false) { result.skipped++; continue; }
      if (inst.last_reminded_at && now - new Date(inst.last_reminded_at).getTime() < REMIND_EVERY_DAYS * DAY) { result.skipped++; continue; }
    }

    const overdue = new Date(inst.due_at).getTime() < now;
    const { html, text } = installmentReminderEmail({
      business: seller?.business_name ?? "the seller",
      productTitle: product?.title ?? "your purchase",
      label: inst.label,
      amountLabel: formatMoney(inst.amount_cents),
      dueLabel: new Date(inst.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
      overdue,
      planUrl: `${getAppUrl()}/plan/${purchase.token}`,
      orderRef: ref,
    });

    const sent = await sendEmail({
      to: purchase.buyer_email,
      subject: overdue ? `Your payment for ${product?.title ?? "your purchase"} is overdue` : `Your next payment for ${product?.title ?? "your purchase"} is coming up`,
      html,
      text,
      replyTo: seller?.email ?? undefined,
      fromName: seller?.business_name ?? undefined,
    });

    if (!sent.ok) {
      result.failed.push({ ref, error: sent.error });
      await db.from("activity_log").insert({
        seller_id: purchase.seller_id,
        structure_id: purchase.structure_id,
        kind: "reminder_failed",
        message: `Could not email a payment reminder to ${purchase.buyer_email}: ${sent.error}`,
        meta: { plan_purchase_id: purchase.id },
      });
      continue;
    }

    await db
      .from("plan_installments")
      .update({ reminders_sent: inst.reminders_sent + 1, last_reminded_at: new Date().toISOString() })
      .eq("id", inst.id);
    await db.from("activity_log").insert({
      seller_id: purchase.seller_id,
      structure_id: purchase.structure_id,
      kind: "reminder_sent",
      message: `Reminded ${purchase.buyer_email} about "${inst.label}" (${formatMoney(inst.amount_cents)}) for ${product?.title ?? "a product"}`,
      meta: { plan_purchase_id: purchase.id, reminder_number: inst.reminders_sent + 1 },
    });
    result.sent++;
  }

  return result;
}
