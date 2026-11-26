// lib/fulfillment.ts
//
// THE FULFILLMENT RUNNER: what happens after a payment, and proof that it happened.
//
// When a payment is recorded, the database queues one row per after-payment step
// in the `fulfillments` table (see record_payment() in the SQL). This file RUNS
// those steps one by one, records the result of each, retries on temporary
// problems, and warns the seller when a step cannot be completed. Virel never
// claims something was delivered unless a row says "done".
//
// Steps (the `action` column):
//   ticket         make sure one ticket exists for every unit bought
//   email_buyer    email the buyer their receipt, tickets and links (always added)
//   access_link    check the seller added the link they promised
//   redirect       check the seller added the redirect address they promised
//   show_message   check there is a thank-you message
//   receipt        shown on the buyer's page (nothing to run)
//   notify_seller  email the seller about the sale (if they have that switched on)
//
// PAYMENT PLANS: a plan product is paid in parts, and each part is its own payment
// with its own steps. Only the part that triggers delivery (the first or the last,
// per the plan) runs the delivery steps; earlier parts just send a "payment
// received" email (see PlanContext in lib/plans.ts).
//
// Safe to run many times: a step that is "done" is never run again, and an
// atomic "claim" stops two requests (the buyer's return page and PayPal's
// webhook) from running the same step at once, so nobody gets two emails.
import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { buyerEmail, installmentReceivedEmail, sellerAlertEmail, sellerSaleEmail } from "@/lib/email-templates";
import { loadPlanContext, type PlanContext } from "@/lib/plans";
import { getAppUrl } from "@/lib/app-url";
import { formatMoney, type ProductRow } from "@/lib/products";
import { orderRef, stepLabel } from "@/lib/ops";

export type RunOptions = {
  /** Also re-run steps that previously failed (used by manual "retry"). */
  includeFailed?: boolean;
  /** Only run these steps. */
  onlyActions?: string[];
  /** Send the buyer's email again even if it was already delivered. */
  resendEmail?: boolean;
};

export type RunSummary = {
  ok: boolean;
  error?: string;
  steps: { action: string; label: string; status: "done" | "failed"; error?: string }[];
};

type Seller = { id: string; email: string | null; business_name: string | null; notify_failures: boolean; notify_sales: boolean };
type Ctx = { db: SupabaseClient; payment: any; product: ProductRow; seller: Seller; appUrl: string; plan: PlanContext | null };
type Outcome = { ok: true; result?: Record<string, unknown> } | { ok: false; error: string; retryable?: boolean };

/** A step that was started more than this long ago and never finished is treated as stuck. */
const STUCK_MS = 5 * 60_000;
/** Run order. Tickets first so the buyer's email can include them. */
const RUN_ORDER = ["ticket", "email_buyer", "access_link", "redirect", "show_message", "receipt", "notify_seller"];
/** Steps that talk to the network and are worth retrying a few times on temporary errors. */
const NETWORK_STEPS = new Set(["email_buyer", "notify_seller"]);

// ---------------------------------------------------------------------
// Entry points
// ---------------------------------------------------------------------

/**
 * Runs fulfillment AFTER the response has been sent to the buyer, so the success
 * page appears immediately. Uses Next.js `after()` (Next 15.1+), which keeps the
 * serverless function alive until the work finishes. Call it from a route handler.
 */
export function scheduleFulfillment(paymentId: string) {
  after(async () => {
    try {
      await runFulfillment(paymentId);
    } catch (err) {
      console.error("scheduled fulfillment crashed:", err);
    }
  });
}

/** Runs the pending steps of one paid order and records the results. */
export async function runFulfillment(paymentId: string, opts: RunOptions = {}): Promise<RunSummary> {
  const db = createAdminClient();

  const { data: payment } = await db.from("payments").select("*").eq("id", paymentId).maybeSingle();
  if (!payment || payment.status !== "completed") {
    return { ok: false, error: "That order was not found or is not paid.", steps: [] };
  }

  const { data: productRow } = await db.from("structures").select("*").eq("id", payment.structure_id).single();
  const { data: seller } = await db
    .from("sellers")
    .select("id, email, business_name, notify_failures, notify_sales")
    .eq("id", payment.seller_id)
    .single();
  if (!productRow || !seller) return { ok: false, error: "Could not load the order details.", steps: [] };

  // Payment plans: which part is this payment, and does it trigger delivery?
  const hasPlan = !!(productRow as ProductRow).config?.payment_plan;
  const plan = hasPlan ? await loadPlanContext(db, payment.id) : null;
  if (hasPlan && !plan) {
    // settlePlanPayment() hasn't created the agreement yet; the sweep will try again.
    return { ok: false, error: "The payment plan for this order isn't set up yet.", steps: [] };
  }

  const ctx: Ctx = { db, payment, product: productRow as ProductRow, seller: seller as Seller, appUrl: getAppUrl(), plan };

  // The buyer's email is always part of delivery, even if the seller didn't list it.
  await db
    .from("fulfillments")
    .upsert({ payment_id: payment.id, action: "email_buyer" }, { onConflict: "payment_id,action", ignoreDuplicates: true });

  if (opts.resendEmail) {
    await db.from("fulfillments").update({ status: "pending", last_error: null, alerted_at: null }).eq("payment_id", payment.id).eq("action", "email_buyer");
  }

  const { data: rows } = await db.from("fulfillments").select("*").eq("payment_id", payment.id);

  // Which steps should run now?
  const now = Date.now();
  const targets = (rows ?? [])
    .filter((r) => {
      if (opts.onlyActions && !opts.onlyActions.includes(r.action)) return false;
      if (r.status === "pending") return true;
      if (r.status === "failed") return !!opts.includeFailed;
      if (r.status === "processing") return now - new Date(r.last_attempt_at ?? r.created_at).getTime() > STUCK_MS;
      return false; // done
    })
    .sort((a, b) => RUN_ORDER.indexOf(a.action) - RUN_ORDER.indexOf(b.action));

  const steps: RunSummary["steps"] = [];

  for (const row of targets) {
    // CLAIM the step. The update only matches if the status is still what we
    // read, so if another request got there first, we skip it.
    const { data: claimed } = await db
      .from("fulfillments")
      .update({ status: "processing", attempts: (row.attempts ?? 0) + 1, last_attempt_at: new Date().toISOString() })
      .eq("id", row.id)
      .eq("status", row.status)
      .select("*")
      .maybeSingle();
    if (!claimed) continue;

    const outcome = await executeStep(row.action, ctx);

    if (outcome.ok) {
      await db
        .from("fulfillments")
        .update({ status: "done", result: outcome.result ?? {}, last_error: null, completed_at: new Date().toISOString() })
        .eq("id", row.id);

      if (row.action === "email_buyer" && !(outcome.result as any)?.simulated) {
        await logActivity(ctx, "email_sent", `Sent the purchase email for order ${orderRef(payment.id)} to ${payment.payer_email}`);
      }
      steps.push({ action: row.action, label: stepLabel(row.action), status: "done" });
    } else {
      await db
        .from("fulfillments")
        .update({ status: "failed", last_error: outcome.error, completed_at: null })
        .eq("id", row.id);

      await logActivity(ctx, "fulfillment_failed", `Order ${orderRef(payment.id)}: "${stepLabel(row.action)}" failed. ${outcome.error}`);
      await alertSeller(ctx, row, outcome.error);
      steps.push({ action: row.action, label: stepLabel(row.action), status: "failed", error: outcome.error });
    }
  }

  return { ok: steps.every((s) => s.status === "done"), steps };
}

/** Retry for a seller. Checks the order really belongs to them first. */
export async function retryForSeller(sellerId: string, paymentId: string, opts: { resendEmail?: boolean } = {}): Promise<RunSummary> {
  const db = createAdminClient();
  const { data } = await db.from("payments").select("id, seller_id").eq("id", paymentId).maybeSingle();
  if (!data || data.seller_id !== sellerId) return { ok: false, error: "Order not found.", steps: [] };
  return runFulfillment(paymentId, { includeFailed: true, resendEmail: opts.resendEmail });
}

/**
 * Finds orders with steps still pending (for example because the function was cut
 * off) and runs them. Called by the scheduled job; see app/api/fulfillment/sweep.
 */
export async function sweepFulfillments(maxOrders = 25) {
  const db = createAdminClient();
  const cutoff = new Date(Date.now() - 2 * 60_000).toISOString(); // give live runs a moment to finish
  const { data } = await db
    .from("fulfillments")
    .select("payment_id")
    .in("status", ["pending", "processing"])
    .lt("created_at", cutoff)
    .limit(200);

  const ids = [...new Set((data ?? []).map((r) => r.payment_id as string))].slice(0, maxOrders);
  for (const id of ids) await runFulfillment(id);
  return { checked: ids.length };
}

// ---------------------------------------------------------------------
// Running one step (with retries for temporary network problems)
// ---------------------------------------------------------------------
async function executeStep(action: string, ctx: Ctx): Promise<Outcome> {
  const handler = HANDLERS[action];
  if (!handler) return { ok: false, error: `Unknown step "${action}".`, retryable: false };

  const waits = NETWORK_STEPS.has(action) ? [0, 1500, 4000] : [0];
  let last: Outcome = { ok: false, error: "The step did not run." };

  for (const wait of waits) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      last = await handler(ctx);
    } catch (err) {
      console.error(`step ${action} crashed:`, err);
      last = { ok: false, error: "Something unexpected went wrong while running this step.", retryable: true };
    }
    // Stop on success, or when trying again can't help (wrong password, bad address).
    if (last.ok || last.retryable === false) return last;
  }
  return last;
}

// ---------------------------------------------------------------------
// The steps
// ---------------------------------------------------------------------
/** True for a plan payment that doesn't trigger delivery (so delivery steps must wait). */
const waiting = (ctx: Ctx) => !!ctx.plan && !ctx.plan.isDelivery;
const WAITING_RESULT = { skipped: "delivery happens on a different payment of the plan" };

const HANDLERS: Record<string, (ctx: Ctx) => Promise<Outcome>> = {
  // One ticket per unit bought. record_payment() normally made them already; this
  // repairs the order if any are missing.
  async ticket(ctx) {
    if (waiting(ctx)) return { ok: true, result: WAITING_RESULT };
    const { data: existing } = await ctx.db.from("tickets").select("code").eq("payment_id", ctx.payment.id);
    const missing = ctx.payment.quantity - (existing?.length ?? 0);
    if (missing > 0) {
      const rows = Array.from({ length: missing }, () => ({
        payment_id: ctx.payment.id,
        structure_id: ctx.product.id,
        code: crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase(),
      }));
      const { error } = await ctx.db.from("tickets").insert(rows);
      if (error) return { ok: false, error: "Could not create the missing tickets.", retryable: true };
    }
    return { ok: true, result: { tickets: ctx.payment.quantity } };
  },

  // The buyer's purchase email: receipt, ticket links, access link, thank-you message.
  async email_buyer(ctx) {
    const { payment, product, seller, db, appUrl } = ctx;
    if (!payment.payer_email) return { ok: false, error: "This order has no buyer email address.", retryable: false };

    // A part of a payment plan that doesn't deliver yet: confirm the payment and what comes next.
    if (ctx.plan && !ctx.plan.isDelivery) {
      const plan = ctx.plan;
      const paidCents = plan.installments.filter((i) => i.status === "paid").reduce((sum, i) => sum + i.amount_cents, 0);
      const { html, text } = installmentReceivedEmail({
        business: seller.business_name ?? "the seller",
        productTitle: product.title,
        seq: plan.current.seq,
        count: plan.count,
        amountLabel: formatMoney(payment.amount_cents),
        paidLabel: formatMoney(paidCents),
        remainingLabel: formatMoney(plan.purchase.total_cents - paidCents),
        next: plan.next
          ? {
              label: plan.next.label,
              amountLabel: formatMoney(plan.next.amount_cents),
              dueLabel: new Date(plan.next.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
            }
          : undefined,
        deliveryNote:
          plan.purchase.deliver_after === "first"
            ? "Your purchase is already available. This payment is part of your plan."
            : "You will receive your purchase as soon as your final payment is made.",
        planUrl: `${appUrl}/plan/${plan.purchase.token}`,
        orderRef: orderRef(payment.id),
      });
      const sentPart = await sendEmail({
        to: payment.payer_email,
        subject: `Payment ${plan.current.seq} of ${plan.count} received: ${product.title}`,
        html,
        text,
        replyTo: seller.email ?? undefined,
        fromName: seller.business_name ?? undefined,
      });
      if (!sentPart.ok) return { ok: false, error: sentPart.error, retryable: sentPart.retryable };
      return { ok: true, result: { to: payment.payer_email, provider: sentPart.provider, simulated: !!sentPart.simulated, kind: "installment_received" } };
    }

    const config = product.config ?? {};
    const steps = (config.after_payment ?? []).map((a) => a.type);

    const { data: ticketRows } = steps.includes("ticket")
      ? await db.from("tickets").select("code").eq("payment_id", payment.id).order("created_at")
      : { data: [] as { code: string }[] };

    const { html, text } = buyerEmail({
      business: seller.business_name ?? "the seller",
      productTitle: product.title,
      quantity: payment.quantity,
      totalLabel: formatMoney(payment.amount_cents),
      orderRef: orderRef(payment.id),
      // The success page works as the buyer's private purchase page.
      purchaseUrl: `${appUrl}/pay/${product.slug}/success?order=${encodeURIComponent(payment.paypal_order_id)}`,
      tickets: (ticketRows ?? []).map((t) => ({ code: t.code, url: `${appUrl}/t/${t.code}` })),
      accessUrl: steps.includes("access_link") ? config.access_url : undefined,
      thankYou: steps.includes("show_message") ? config.thank_you_message : undefined,
      eventDate: config.event_date,
      venue: config.venue,
      planNote: ctx.plan ? (ctx.plan.isFinal ? "This was your final payment. Thank you!" : "Your first payment is in, so your purchase is unlocked.") : undefined,
    });

    const sent = await sendEmail({
      to: payment.payer_email,
      subject: `Your purchase: ${product.title}`,
      html,
      text,
      replyTo: seller.email ?? undefined, // buyers can reply straight to the seller
      fromName: seller.business_name ?? undefined,
    });
    if (!sent.ok) return { ok: false, error: sent.error, retryable: sent.retryable };

    return { ok: true, result: { to: payment.payer_email, provider: sent.provider, simulated: !!sent.simulated, messageId: sent.messageId ?? null } };
  },

  // These next steps are SHOWN on the buyer's page. "Running" them checks that the
  // seller really provided what they promised, so a missing link is caught now
  // instead of the buyer finding an empty button.
  async access_link(ctx) {
    if (waiting(ctx)) return { ok: true, result: WAITING_RESULT };
    if (!ctx.product.config?.access_url) {
      return { ok: false, error: "The seller promised an access link, but none has been added.", retryable: false };
    }
    return { ok: true, result: { shownOn: "purchase page" } };
  },

  async redirect(ctx) {
    if (waiting(ctx)) return { ok: true, result: WAITING_RESULT };
    if (!ctx.product.config?.redirect_url) {
      return { ok: false, error: "The seller promised a redirect, but no address has been added.", retryable: false };
    }
    return { ok: true, result: { shownOn: "purchase page" } };
  },

  async show_message(ctx) {
    if (waiting(ctx)) return { ok: true, result: WAITING_RESULT };
    if (!ctx.product.config?.thank_you_message) {
      return { ok: false, error: "A thank-you message was promised, but none has been written.", retryable: false };
    }
    return { ok: true, result: { shownOn: "purchase page" } };
  },

  async receipt() {
    return { ok: true, result: { shownOn: "purchase page" } };
  },

  // Tell the seller about the sale (only if they have sale emails on).
  async notify_seller(ctx) {
    const { seller, payment, product, appUrl } = ctx;
    if (!seller.notify_sales) return { ok: true, result: { skipped: "sale emails are switched off" } };
    if (!seller.email) return { ok: false, error: "The seller has no email address on file.", retryable: false };

    const buyer = payment.payer_email ?? "A buyer";
    const note = ctx.plan
      ? `${buyer} paid "${ctx.plan.current.label}" (${formatMoney(payment.amount_cents)}), part ${ctx.plan.current.seq} of ${ctx.plan.count} of their payment plan for ${product.title}.`
      : undefined;
    const { html, text } = sellerSaleEmail({
      productTitle: product.title,
      quantity: payment.quantity,
      totalLabel: formatMoney(payment.amount_cents),
      buyer,
      orderRef: orderRef(payment.id),
      appUrl,
      note,
    });
    const sent = await sendEmail({
      to: seller.email,
      subject: ctx.plan ? `Payment received: ${product.title}` : `You sold ${product.title}`,
      html,
      text,
      fromName: "Virel",
    });
    if (!sent.ok) return { ok: false, error: sent.error, retryable: sent.retryable };
    return { ok: true, result: { provider: sent.provider, simulated: !!sent.simulated } };
  },
};

// ---------------------------------------------------------------------
// Alerts and the activity log
// ---------------------------------------------------------------------
async function logActivity(ctx: Ctx, kind: string, message: string) {
  await ctx.db.from("activity_log").insert({
    seller_id: ctx.seller.id,
    structure_id: ctx.product.id,
    kind,
    message,
    meta: { payment_id: ctx.payment.id },
  });
}

/** Emails the seller that a step failed. Once per failed step, and only if they have alerts on. */
async function alertSeller(ctx: Ctx, row: { id: string; action: string; alerted_at: string | null }, problem: string) {
  if (!ctx.seller.notify_failures || !ctx.seller.email || row.alerted_at) return;
  // If emailing the seller is what failed, another email can't help. The activity log has it.
  if (row.action === "notify_seller") return;

  const { html, text } = sellerAlertEmail({
    orderRef: orderRef(ctx.payment.id),
    buyer: ctx.payment.payer_email ?? "Unknown buyer",
    step: stepLabel(row.action),
    problem,
    productTitle: ctx.product.title,
    appUrl: ctx.appUrl,
  });

  const sent = await sendEmail({ to: ctx.seller.email, subject: `Action needed: order ${orderRef(ctx.payment.id)}`, html, text, fromName: "Virel" });
  if (sent.ok) {
    await ctx.db.from("fulfillments").update({ alerted_at: new Date().toISOString() }).eq("id", row.id);
  }
}
