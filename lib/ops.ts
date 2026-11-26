// lib/ops.ts
//
// Read-only questions about the seller's business, answered from the DATABASE
// (never from chat history). Used by BOTH the AI tools (lib/ai/tools.ts) and the
// right-hand panel (app/api/panel/...), so the AI and the screen always agree.
//
//   fetchOrders()   recent paid orders with the state of each after-payment step
//   findOrder()     one order by its short reference (the "3FA9B2C1" shown to sellers)
//   getAttention()  everything that needs the seller's attention
//   statusReport()  "how are my sales, and is anything wrong?"
//
// All functions take the seller's id and filter by it, because they run with the
// service-role client, which bypasses row-level security.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatMoney } from "@/lib/products";

export type Period = "today" | "week" | "month" | "all";

const DAY = 86_400_000;

/** Start of a period as an ISO date (UTC), or null for "all time". */
export function periodStart(period: Period): string | null {
  const now = new Date();
  if (period === "today") {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  }
  if (period === "week") return new Date(Date.now() - 7 * DAY).toISOString();
  if (period === "month") return new Date(Date.now() - 30 * DAY).toISOString();
  return null;
}

/** The short reference sellers and buyers see for an order, e.g. "3FA9B2C1". */
export const orderRef = (paymentId: string) => paymentId.slice(0, 8).toUpperCase();

export const ACTION_LABELS: Record<string, string> = {
  ticket: "Ticket",
  email_buyer: "Email to buyer",
  receipt: "Receipt",
  show_message: "Thank-you message",
  access_link: "Access link",
  redirect: "Redirect",
  notify_seller: "Seller notification",
};
export const stepLabel = (action: string) => ACTION_LABELS[action] ?? action;

// Types live in lib/ops-types.ts so the browser can import them too.
import type { StepView, OrderState, OrderView, AttentionItem, PlanView } from "@/lib/ops-types";
export type { StepView, OrderState, OrderView, AttentionItem, PlanView };

function stateOf(steps: StepView[]): OrderState {
  if (steps.some((s) => s.status === "failed")) return "problem";
  if (steps.length > 0 && steps.every((s) => s.status === "done")) return "ok";
  return "pending";
}

// ---------------------------------------------------------------------
// Orders
// ---------------------------------------------------------------------
export async function fetchOrders(
  db: SupabaseClient,
  sellerId: string,
  opts: { productId?: string; since?: string | null; limit?: number } = {},
): Promise<OrderView[]> {
  let query = db
    .from("payments")
    .select("id, structure_id, quantity, amount_cents, payer_email, completed_at, structures(title)")
    .eq("seller_id", sellerId)
    .eq("status", "completed")
    .order("completed_at", { ascending: false })
    .limit(opts.limit ?? 50);
  if (opts.productId) query = query.eq("structure_id", opts.productId);
  if (opts.since) query = query.gte("completed_at", opts.since);

  const { data } = await query;
  const payments = (data ?? []) as any[];
  if (payments.length === 0) return [];

  const { data: stepRows } = await db
    .from("fulfillments")
    .select("payment_id, action, status, attempts, last_error")
    .in(
      "payment_id",
      payments.map((p) => p.id),
    );

  const byPayment = new Map<string, StepView[]>();
  for (const s of (stepRows ?? []) as any[]) {
    const list = byPayment.get(s.payment_id) ?? [];
    list.push({ action: s.action, label: stepLabel(s.action), status: s.status, attempts: s.attempts ?? 0, error: s.last_error ?? null });
    byPayment.set(s.payment_id, list);
  }

  return payments.map((p) => {
    const steps = byPayment.get(p.id) ?? [];
    const product = Array.isArray(p.structures) ? p.structures[0] : p.structures;
    return {
      id: p.id,
      ref: orderRef(p.id),
      product: product?.title ?? "Product",
      productId: p.structure_id,
      buyer: p.payer_email ?? "Unknown buyer",
      quantity: p.quantity,
      amountLabel: formatMoney(p.amount_cents),
      completedAt: p.completed_at,
      state: stateOf(steps),
      steps,
    };
  });
}

/** Finds one order by its short reference (or full id). Returns null if it isn't this seller's. */
export async function findOrder(db: SupabaseClient, sellerId: string, ref: string): Promise<OrderView | null> {
  const wanted = ref.trim().toUpperCase().replace(/^#/, "");
  const orders = await fetchOrders(db, sellerId, { limit: 300 });
  return orders.find((o) => o.ref === wanted.slice(0, 8) || o.id.toUpperCase() === wanted) ?? null;
}

// ---------------------------------------------------------------------
// Payment plans (deposits and installments)
// ---------------------------------------------------------------------
/** The short reference for a plan, e.g. "9C41D0AA". */
export const planRef = (purchaseId: string) => purchaseId.slice(0, 8).toUpperCase();

export async function fetchPlans(
  db: SupabaseClient,
  sellerId: string,
  opts: { productId?: string; status?: "active" | "overdue" | "completed" | "all"; limit?: number } = {},
): Promise<PlanView[]> {
  let query = db
    .from("plan_purchases")
    .select("id, structure_id, buyer_email, total_cents, status, deliver_after, created_at, structures(title)")
    .eq("seller_id", sellerId)
    .order("created_at", { ascending: false })
    .limit(opts.limit ?? 50);
  if (opts.productId) query = query.eq("structure_id", opts.productId);

  const { data } = await query;
  const purchases = (data ?? []) as any[];
  if (purchases.length === 0) return [];

  const { data: instRows } = await db
    .from("plan_installments")
    .select("purchase_id, seq, label, amount_cents, due_at, status")
    .in(
      "purchase_id",
      purchases.map((p) => p.id),
    )
    .order("seq", { ascending: true });

  const byPurchase = new Map<string, any[]>();
  for (const i of (instRows ?? []) as any[]) {
    const list = byPurchase.get(i.purchase_id) ?? [];
    list.push(i);
    byPurchase.set(i.purchase_id, list);
  }

  const now = Date.now();
  const plans: PlanView[] = purchases.map((p) => {
    const rows = byPurchase.get(p.id) ?? [];
    const installments = rows.map((i) => ({
      seq: i.seq as number,
      label: i.label as string,
      amountLabel: formatMoney(i.amount_cents),
      dueAt: i.due_at as string,
      status: i.status as "paid" | "pending" | "canceled",
      overdue: i.status === "pending" && new Date(i.due_at).getTime() < now,
    }));
    const paidCents = rows.filter((i) => i.status === "paid").reduce((sum, i) => sum + i.amount_cents, 0);
    const pending = installments.filter((i) => i.status === "pending");
    const next = pending[0];
    const product = Array.isArray(p.structures) ? p.structures[0] : p.structures;

    let status: PlanView["status"] = p.status === "completed" ? "completed" : p.status === "canceled" ? "canceled" : "active";
    if (status === "active" && pending.some((i) => i.overdue)) status = "overdue";

    return {
      id: p.id,
      ref: planRef(p.id),
      product: product?.title ?? "Product",
      productId: p.structure_id,
      buyer: p.buyer_email,
      totalLabel: formatMoney(p.total_cents),
      paidLabel: formatMoney(paidCents),
      remainingLabel: formatMoney(p.total_cents - paidCents),
      remainingCents: p.total_cents - paidCents,
      paidCount: installments.filter((i) => i.status === "paid").length,
      count: installments.length,
      status,
      nextDue: next ? { label: next.label, amountLabel: next.amountLabel, dueAt: next.dueAt, overdue: next.overdue } : null,
      installments,
      deliverAfter: p.deliver_after,
    };
  });

  const wanted = opts.status ?? "all";
  return wanted === "all" ? plans : plans.filter((pl) => (wanted === "active" ? pl.status === "active" || pl.status === "overdue" : pl.status === wanted));
}

/** Finds one plan by its short reference (or full id). Null if it isn't this seller's. */
export async function findPlan(db: SupabaseClient, sellerId: string, ref: string): Promise<PlanView | null> {
  const wanted = ref.trim().toUpperCase().replace(/^#/, "");
  const plans = await fetchPlans(db, sellerId, { limit: 300 });
  return plans.find((p) => p.ref === wanted.slice(0, 8) || p.id.toUpperCase() === wanted) ?? null;
}

// ---------------------------------------------------------------------
// Needs attention
// ---------------------------------------------------------------------
export async function getAttention(db: SupabaseClient, sellerId: string): Promise<AttentionItem[]> {
  const items: AttentionItem[] = [];

  // 1. Paid orders whose delivery failed, or never finished.
  const orders = await fetchOrders(db, sellerId, { limit: 100 });
  const tenMinutesAgo = Date.now() - 10 * 60_000;
  for (const o of orders) {
    for (const s of o.steps.filter((x) => x.status === "failed")) {
      items.push({
        kind: "delivery_failed",
        orderRef: o.ref,
        retryable: true,
        message: `Order ${o.ref} (${o.buyer}): "${s.label}" failed. ${s.error ?? ""}`.trim(),
      });
    }
    if (o.state === "pending" && o.completedAt && new Date(o.completedAt).getTime() < tenMinutesAgo) {
      items.push({
        kind: "delivery_stuck",
        orderRef: o.ref,
        retryable: true,
        message: `Order ${o.ref} (${o.buyer}) was paid but delivery hasn't finished.`,
      });
    }
  }

  // 1b. Installments that are past due and unpaid.
  const plans = await fetchPlans(db, sellerId, { status: "overdue", limit: 100 });
  for (const pl of plans) {
    const late = pl.installments.find((i) => i.overdue);
    if (!late) continue;
    const days = Math.max(1, Math.floor((Date.now() - new Date(late.dueAt).getTime()) / 86_400_000));
    items.push({
      kind: "installment_overdue",
      planRef: pl.ref,
      remindable: true,
      message: `${pl.buyer} is ${days} day${days === 1 ? "" : "s"} late on "${late.label}" (${late.amountLabel}) for ${pl.product}.`,
    });
  }

  // 2. Payments that failed in the last 7 days.
  const { data: failed } = await db
    .from("payments")
    .select("payer_email, amount_cents, failure_reason, structures(title)")
    .eq("seller_id", sellerId)
    .eq("status", "failed")
    .gte("created_at", new Date(Date.now() - 7 * DAY).toISOString())
    .order("created_at", { ascending: false })
    .limit(5);
  for (const f of (failed ?? []) as any[]) {
    const product = Array.isArray(f.structures) ? f.structures[0] : f.structures;
    items.push({
      kind: "payment_failed",
      message: `A ${formatMoney(f.amount_cents)} payment for ${product?.title ?? "a product"}${f.payer_email ? ` by ${f.payer_email}` : ""} did not go through.`,
    });
  }

  // 3. Live products that promise a link they don't have.
  const { data: live } = await db.from("structures").select("title, config").eq("seller_id", sellerId).eq("status", "live");
  for (const p of (live ?? []) as any[]) {
    const steps = (p.config?.after_payment ?? []).map((a: any) => a.type);
    if (steps.includes("access_link") && !p.config?.access_url) {
      items.push({ kind: "missing_link", message: `"${p.title}" promises an access link after payment, but none has been added.` });
    }
    if (steps.includes("redirect") && !p.config?.redirect_url) {
      items.push({ kind: "missing_link", message: `"${p.title}" redirects buyers after payment, but no redirect address has been added.` });
    }
  }

  // 3b. Paid shop orders nobody has confirmed for over an hour.
  const { data: waiting } = await db
    .from("shop_orders")
    .select("id, buyer_name, total_cents")
    .eq("seller_id", sellerId)
    .eq("status", "paid")
    .lt("paid_at", new Date(Date.now() - 60 * 60_000).toISOString())
    .order("paid_at")
    .limit(5);
  for (const o of (waiting ?? []) as any[]) {
    const ref = o.id.slice(0, 8).toUpperCase();
    items.push({
      kind: "shop_order_waiting",
      orderRef: ref,
      message: `Shop order ${ref} from ${o.buyer_name} (${formatMoney(o.total_cents)}) was paid over an hour ago and is waiting for you to confirm it.`,
    });
  }

  // 4. Warnings Virel logged itself (for example "over capacity").
  const { data: warnings } = await db
    .from("activity_log")
    .select("message")
    .eq("seller_id", sellerId)
    .eq("kind", "warning")
    .gte("created_at", new Date(Date.now() - 7 * DAY).toISOString())
    .limit(3);
  for (const w of (warnings ?? []) as any[]) items.push({ kind: "warning", message: w.message });

  return items;
}

// ---------------------------------------------------------------------
// "How are my sales, and is anything wrong?"
// ---------------------------------------------------------------------
export async function statusReport(db: SupabaseClient, sellerId: string, period: Period) {
  const orders = await fetchOrders(db, sellerId, { since: periodStart(period), limit: 500 });

  // Revenue is summed from the database amount strings, so re-read the raw cents.
  const { data: cents } = orders.length
    ? await db
        .from("payments")
        .select("amount_cents")
        .in(
          "id",
          orders.map((o) => o.id),
        )
    : { data: [] as { amount_cents: number }[] };
  const revenueCents = (cents ?? []).reduce((sum, r) => sum + r.amount_cents, 0);

  // Live products with a seat limit: how many seats are left.
  const { data: limited } = await db
    .from("structures")
    .select("title, capacity, sold_count")
    .eq("seller_id", sellerId)
    .eq("status", "live")
    .not("capacity", "is", null);

  const attention = await getAttention(db, sellerId);
  const openPlans = await fetchPlans(db, sellerId, { status: "active", limit: 200 });
  const owedCents = openPlans.reduce((sum, p) => sum + p.remainingCents, 0);

  // The shop (everyday goods): paid orders in the period, and how many still wait for a confirmation.
  let shopQuery = db
    .from("shop_orders")
    .select("total_cents")
    .eq("seller_id", sellerId)
    .in("status", ["paid", "confirmed", "ready", "out_for_delivery", "completed"]);
  const shopSince = periodStart(period);
  if (shopSince) shopQuery = shopQuery.gte("paid_at", shopSince);
  const { data: shopRows } = await shopQuery;
  const { count: toConfirm } = await db.from("shop_orders").select("id", { count: "exact", head: true }).eq("seller_id", sellerId).eq("status", "paid");
  const shopRevenueCents = ((shopRows ?? []) as any[]).reduce((sum, r) => sum + r.total_cents, 0);
  const shop = { orders: shopRows?.length ?? 0, revenueLabel: formatMoney(shopRevenueCents), toConfirm: toConfirm ?? 0 };

  return {
    period,
    activePlans: openPlans.length,
    overduePlans: openPlans.filter((p) => p.status === "overdue").length,
    owedCents,
    owedLabel: formatMoney(owedCents),
    shop,
    sales: orders.length,
    units: orders.reduce((sum, o) => sum + o.quantity, 0),
    revenueCents,
    revenueLabel: formatMoney(revenueCents),
    delivered: orders.filter((o) => o.state === "ok").length,
    withProblems: orders.filter((o) => o.state === "problem").length,
    stillDelivering: orders.filter((o) => o.state === "pending").length,
    seatsLeft: ((limited ?? []) as any[]).map((p) => ({
      title: p.title as string,
      left: Math.max(p.capacity - p.sold_count, 0),
      capacity: p.capacity as number,
    })),
    attentionCount: attention.length,
    recent: orders.slice(0, 5).map((o) => ({
      ref: o.ref,
      product: o.product,
      buyer: o.buyer,
      amountLabel: o.amountLabel,
      state: o.state,
    })),
  };
}
