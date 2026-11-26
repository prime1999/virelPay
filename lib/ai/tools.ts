// lib/ai/tools.ts
//
// The functions the AI is allowed to call. The AI never touches the database
// directly: it asks for one of these tools by name with arguments, and THIS
// code validates the arguments and does the work.
//
// Safety rules enforced here (not just in the prompt):
//   * every query is filtered by the logged-in seller's id (ownership)
//   * prices are checked against the seller's limit
//   * nothing here can move money out; tools only create and manage payment pages
//
// Every tool returns { ok: true, ... } or { ok: false, error }. Returning an
// error (instead of throwing) lets the AI explain the problem to the seller.
//
// The tools, by group:
//   Products    create_product, update_product, publish_product, pause_product, list_products
//   Operations  get_status, list_orders, get_order, needs_attention, retry_delivery
//   Plans       list_plans, get_plan, send_reminders   (deposits and installments)
//   Shop        add_items, update_item, remove_item, list_items, update_shop,
//               list_shop_orders, update_order_status   (defined in lib/shop-tools.ts)
//   Wallet      get_wallet   (read only: withdrawing is a click in the Wallet tab, never an AI action)
//   Settings    update_settings
// The operations tools read from lib/ops.ts and run lib/fulfillment.ts, so the AI
// reports what the DATABASE says happened, never what it guesses.
import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchOrders, fetchPlans, findOrder, findPlan, getAttention, periodStart, statusReport, type Period } from "@/lib/ops";
import { buildPlan } from "@/lib/plan-math";
import { runPlanReminders } from "@/lib/plans";
import { createShopSellerTools } from "@/lib/shop-tools";
import { logActivity } from "@/lib/activity";
import { getWallet } from "@/lib/wallet";
import { retryForSeller } from "@/lib/fulfillment";
import {
  ACTIONS,
  PRODUCT_KINDS,
  defaultActions,
  formatMoney,
  randomSuffix,
  slugify,
  toCents,
  toProductView,
  type ProductConfig,
  type ProductRow,
} from "@/lib/products";

export type ToolContext = {
  sellerId: string; // who is chatting (from their login, never from the AI)
  sessionId: string; // the current chat
  appUrl: string; // base URL for payment links
  maxPriceCents: number; // this seller's price cap
};

// Reused argument pieces
const afterPaymentSchema = z
  .array(z.enum(ACTIONS))
  .optional()
  .describe(
    "Steps to run after payment. Leave out to use the defaults for the product kind. " +
      "ticket = QR ticket per unit, receipt = printable receipt, access_link = course/download link, " +
      "show_message = thank-you message, redirect = send buyer to a URL, notify_seller = log the sale.",
  );

// A payment plan: the buyer pays in parts. See lib/plan-math.ts for the rules.
const planInputSchema = z
  .object({
    kind: z.enum(["deposit", "installments"]).describe("deposit = a deposit now and a balance later (bookings); installments = N payments (courses, packages)"),
    depositPercent: z.number().min(1).max(99).optional().describe("Deposit as a percentage of the price, e.g. 50"),
    depositUsd: z.number().positive().optional().describe("Deposit as a dollar amount (use this OR depositPercent)"),
    balanceDueInDays: z.number().int().min(1).max(365).optional().describe("Deposit plans: days after the deposit that the balance is due"),
    balanceDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Deposit plans: a fixed due date for the balance, YYYY-MM-DD"),
    installments: z.number().int().min(2).max(12).optional().describe("Installment plans: how many payments in total, including the first"),
    firstPaymentUsd: z.number().positive().optional().describe("Installment plans: a custom first payment; the rest is split evenly"),
    intervalDays: z.number().int().min(7).max(90).optional().describe("Installment plans: days between payments (default 30)"),
    deliverAfter: z.enum(["first", "final"]).optional().describe("When the buyer receives what they bought: after the first payment, or only once fully paid (default final)"),
  })
  .describe("Optional. Lets the buyer pay in parts. Not available for tickets.");

export function createTools(ctx: ToolContext) {
  const db = createAdminClient();

  /** Loads a product only if it belongs to this seller. */
  async function getOwned(id: string): Promise<ProductRow | null> {
    const { data } = await db
      .from("structures")
      .select("*")
      .eq("id", id)
      .eq("seller_id", ctx.sellerId)
      .maybeSingle();
    return (data as ProductRow | null) ?? null;
  }

  /** Points the panel on the right at this product, if the chat has none yet. */
  async function attachToSession(productId: string) {
    await db
      .from("chat_sessions")
      .update({ structure_id: productId })
      .eq("id", ctx.sessionId)
      .is("structure_id", null);
  }

  const view = (row: ProductRow) => toProductView(row, ctx.appUrl);
  const notFound = { ok: false as const, error: "I couldn't find that product in your account." };

  /** Checks a price in dollars against the minimum and this seller's cap. */
  function checkPrice(priceUsd: number): { ok: true; cents: number } | { ok: false; error: string } {
    const cents = toCents(priceUsd);
    if (cents < 100) return { ok: false, error: "The minimum price is $1.00." };
    if (cents > ctx.maxPriceCents) {
      return { ok: false, error: `The maximum price on this account is ${formatMoney(ctx.maxPriceCents)}.` };
    }
    return { ok: true, cents };
  }

  return {
    // The SHOP tools (catalog, delivery, shop orders) live in lib/shop-tools.ts.
    ...createShopSellerTools({ db, sellerId: ctx.sellerId, appUrl: ctx.appUrl, maxPriceCents: ctx.maxPriceCents }),

    // -----------------------------------------------------------------
    create_product: tool({
      description:
        "Create a new product as a DRAFT payment page (not live yet). Use as soon as you know what is sold and the price.",
      inputSchema: z.object({
        title: z.string().min(2).max(80).describe("Short product name, e.g. 'Photography Workshop'"),
        kind: z.enum(PRODUCT_KINDS).describe("ticket, digital_product (courses/downloads), service, or custom"),
        priceUsd: z.number().positive().describe("Price per unit in US dollars, e.g. 25 or 49.99"),
        description: z.string().max(500).describe("What the buyer is paying for, in plain language"),
        whatYouGet: z.string().max(300).optional().describe("What the buyer receives"),
        whatHappensNext: z.string().max(300).optional().describe("What the buyer should expect after paying"),
        capacity: z.number().int().positive().optional().describe("Maximum units that can be sold (mainly tickets)"),
        afterPayment: afterPaymentSchema,
        accessUrl: z.string().url().optional().describe("Course or download link shown after payment"),
        redirectUrl: z.string().url().optional().describe("Page to send the buyer to after payment"),
        thankYouMessage: z.string().max(300).optional().describe("Message shown after payment"),
        eventDate: z.string().max(80).optional().describe("Tickets: when the event happens"),
        venue: z.string().max(120).optional().describe("Tickets: where the event happens"),
        paymentPlan: planInputSchema.optional(),
      }),
      execute: async (input) => {
        const price = checkPrice(input.priceUsd);
        if (!price.ok) return price;

        // A payment plan: turn "50% deposit" or "3 payments" into exact amounts.
        let paymentPlan: ProductConfig["payment_plan"];
        if (input.paymentPlan) {
          if (input.kind === "ticket") {
            return { ok: false as const, error: "Tickets are sold in full. Payment plans work for services, bookings, courses and downloads." };
          }
          const built = buildPlan(price.cents, input.paymentPlan);
          if (!built.ok) return built;
          paymentPlan = built.plan;
        }

        // Plan products can't issue tickets (a ticket per payment makes no sense).
        const steps = (input.afterPayment?.length ? input.afterPayment : defaultActions(input.kind)).filter((a) => !(paymentPlan && a === "ticket"));
        const config: ProductConfig = {
          description: input.description,
          what_you_get: input.whatYouGet,
          what_happens_next: input.whatHappensNext,
          thank_you_message: input.thankYouMessage,
          access_url: input.accessUrl,
          redirect_url: input.redirectUrl,
          event_date: input.eventDate,
          venue: input.venue,
          after_payment: steps.map((type) => ({ type })), // the shape record_payment() expects
          payment_plan: paymentPlan,
        };

        const { data, error } = await db
          .from("structures")
          .insert({
            seller_id: ctx.sellerId,
            slug: `${slugify(input.title)}-${randomSuffix()}`, // part of the public link
            title: input.title,
            kind: input.kind,
            price_cents: price.cents,
            capacity: input.capacity ?? null,
            status: "draft",
            config,
          })
          .select("*")
          .single();

        if (error || !data) return { ok: false as const, error: "I couldn't save that product. Please try again." };

        await attachToSession(data.id);
        await logActivity(db, { sellerId: ctx.sellerId, structureId: data.id, kind: "product_created", message: `Created the payment page “${data.title}” (${formatMoney(data.price_cents)})` });
        return { ok: true as const, product: view(data as ProductRow) };
      },
    }),

    // -----------------------------------------------------------------
    update_product: tool({
      description: "Change details of an existing product (price, title, description, seats, after-payment steps, links).",
      inputSchema: z.object({
        id: z.string().uuid().describe("The product id from an earlier tool result"),
        title: z.string().min(2).max(80).optional(),
        priceUsd: z.number().positive().optional(),
        description: z.string().max(500).optional(),
        whatYouGet: z.string().max(300).optional(),
        whatHappensNext: z.string().max(300).optional(),
        capacity: z.number().int().positive().optional(),
        afterPayment: afterPaymentSchema,
        accessUrl: z.string().url().optional(),
        redirectUrl: z.string().url().optional(),
        thankYouMessage: z.string().max(300).optional(),
        eventDate: z.string().max(80).optional(),
        venue: z.string().max(120).optional(),
        paymentPlan: planInputSchema.optional(),
        removePaymentPlan: z.boolean().optional().describe("Make this product a normal one-payment product again"),
      }),
      execute: async (input) => {
        const row = await getOwned(input.id);
        if (!row) return notFound;

        const patch: Record<string, unknown> = {};
        if (input.title) patch.title = input.title; // the slug (and link) stays the same
        if (input.priceUsd !== undefined) {
          const price = checkPrice(input.priceUsd);
          if (!price.ok) return price;
          patch.price_cents = price.cents;
        }
        if (input.capacity !== undefined) {
          if (input.capacity < row.sold_count) {
            return { ok: false as const, error: `${row.sold_count} are already sold, so seats can't go below that.` };
          }
          patch.capacity = input.capacity;
        }

        // Merge into the existing JSON config instead of replacing it.
        const config: ProductConfig = { ...(row.config ?? {}) };
        if (input.description !== undefined) config.description = input.description;
        if (input.whatYouGet !== undefined) config.what_you_get = input.whatYouGet;
        if (input.whatHappensNext !== undefined) config.what_happens_next = input.whatHappensNext;
        if (input.thankYouMessage !== undefined) config.thank_you_message = input.thankYouMessage;
        if (input.accessUrl !== undefined) config.access_url = input.accessUrl;
        if (input.redirectUrl !== undefined) config.redirect_url = input.redirectUrl;
        if (input.eventDate !== undefined) config.event_date = input.eventDate;
        if (input.venue !== undefined) config.venue = input.venue;
        if (input.afterPayment?.length) config.after_payment = input.afterPayment.map((type) => ({ type }));
        // Payment plan changes. A plan is calculated from the price, so a new price needs the plan again.
    const priceAfter = (patch.price_cents as number | undefined) ?? row.price_cents;
    if (input.removePaymentPlan) {
      delete config.payment_plan;
    } else if (input.paymentPlan) {
      if (row.kind === "ticket") {
        return { ok: false as const, error: "Tickets are sold in full. Payment plans work for services, bookings, courses and downloads." };
      }
      const built = buildPlan(priceAfter, input.paymentPlan);
      if (!built.ok) return built;
      config.payment_plan = built.plan;
    } else if (config.payment_plan && priceAfter !== row.price_cents) {
      return { ok: false as const, error: "This product has a payment plan, so a new price needs a new plan. Tell me how buyers should pay (for example a deposit, or a number of installments)." };
    }
    if (config.payment_plan) config.after_payment = (config.after_payment ?? []).filter((a) => a.type !== "ticket");
    patch.config = config;

        const { data, error } = await db
          .from("structures")
          .update(patch)
          .eq("id", row.id)
          .eq("seller_id", ctx.sellerId)
          .select("*")
          .single();
        if (error || !data) return { ok: false as const, error: "I couldn't save that change. Please try again." };

        await attachToSession(row.id);
        await logActivity(db, { sellerId: ctx.sellerId, structureId: row.id, kind: "product_updated", message: `Updated “${(data as ProductRow).title}”` });
        return { ok: true as const, product: view(data as ProductRow) };
      },
    }),

    // -----------------------------------------------------------------
    publish_product: tool({
      description:
        "Make a product live so buyers can pay through its link. Only call after the seller clearly asked to publish.",
      inputSchema: z.object({ id: z.string().uuid() }),
      execute: async ({ id }) => {
        const row = await getOwned(id);
        if (!row) return notFound;

        // Gentle checks. These don't block publishing, the AI just tells the seller.
        const warnings: string[] = [];
        const steps = (row.config?.after_payment ?? []).map((a) => a.type);
        if (steps.includes("access_link") && !row.config?.access_url) {
          warnings.push("This product shows an access link after payment, but no link has been added yet.");
        }
        if (steps.includes("redirect") && !row.config?.redirect_url) {
          warnings.push("This product redirects buyers after payment, but no redirect URL has been added yet.");
        }

        const { data, error } = await db
          .from("structures")
          .update({ status: "live" })
          .eq("id", row.id)
          .eq("seller_id", ctx.sellerId)
          .select("*")
          .single();
        if (error || !data) return { ok: false as const, error: "I couldn't publish that. Please try again." };

        await attachToSession(row.id);
        await logActivity(db, { sellerId: ctx.sellerId, structureId: row.id, kind: "product_published", message: `Published “${(data as ProductRow).title}”: its payment link is live` });
        return { ok: true as const, product: view(data as ProductRow), warnings };
      },
    }),

    // -----------------------------------------------------------------
    pause_product: tool({
      description: "Stop sales on a product. The link stays but shows 'not available'. Can be published again later.",
      inputSchema: z.object({ id: z.string().uuid() }),
      execute: async ({ id }) => {
        const row = await getOwned(id);
        if (!row) return notFound;

        const { data, error } = await db
          .from("structures")
          .update({ status: "paused" })
          .eq("id", row.id)
          .eq("seller_id", ctx.sellerId)
          .select("*")
          .single();
        if (error || !data) return { ok: false as const, error: "I couldn't pause that. Please try again." };

        await logActivity(db, { sellerId: ctx.sellerId, structureId: row.id, kind: "product_paused", message: `Paused sales on “${(data as ProductRow).title}”` });
        return { ok: true as const, product: view(data as ProductRow) };
      },
    }),

    // -----------------------------------------------------------------
    list_products: tool({
      description: "List the seller's products with status, price and how many are sold.",
      inputSchema: z.object({}),
      execute: async () => {
        const { data } = await db
          .from("structures")
          .select("*")
          .eq("seller_id", ctx.sellerId)
          .neq("status", "archived")
          .order("created_at", { ascending: false })
          .limit(20);
        return { ok: true as const, products: ((data ?? []) as ProductRow[]).map(view) };
      },
    }),

    // -----------------------------------------------------------------
    // OPERATIONS: "how is my business doing?"
    // -----------------------------------------------------------------
    get_status: tool({
      description:
        "Business status for a period: sales, revenue, how many orders were delivered, how many have problems, seats left, and how many things need attention. Use for 'how are my sales?' questions.",
      inputSchema: z.object({
        period: z.enum(["today", "week", "month", "all"]).describe("today = since midnight UTC, week = last 7 days, month = last 30 days"),
      }),
      execute: async ({ period }) => ({ ok: true as const, ...(await statusReport(db, ctx.sellerId, (period ?? "today") as Period)) }),
    }),

    list_orders: tool({
      description:
        "List paid orders, newest first, with the delivery state of each (ok, problem or pending). Use to find buyers, or orders with delivery problems.",
      inputSchema: z.object({
        productId: z.string().uuid().optional().describe("Only orders for this product"),
        problemsOnly: z.boolean().optional().describe("Only orders where something failed or is still pending"),
        period: z.enum(["today", "week", "month", "all"]).optional(),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      execute: async ({ productId, problemsOnly, period, limit }) => {
        let orders = await fetchOrders(db, ctx.sellerId, {
          productId,
          since: periodStart((period ?? "month") as Period),
          limit: 100,
        });
        if (problemsOnly) orders = orders.filter((o) => o.state !== "ok");
        return { ok: true as const, orders: orders.slice(0, limit ?? 10), total: orders.length };
      },
    }),

    get_order: tool({
      description: "Full details of one order: payment, buyer, and the status of every delivery step with any error. Use the short order reference.",
      inputSchema: z.object({ orderRef: z.string().min(4).describe("The short order reference, for example 3FA9B2C1") }),
      execute: async ({ orderRef }) => {
        const order = await findOrder(db, ctx.sellerId, orderRef);
        if (!order) return { ok: false as const, error: "I couldn't find an order with that reference." };
        return { ok: true as const, order };
      },
    }),

    needs_attention: tool({
      description:
        "Everything that needs the seller's attention: failed or stuck deliveries, failed payments, products missing a link they promise, and warnings.",
      inputSchema: z.object({}),
      execute: async () => ({ ok: true as const, items: await getAttention(db, ctx.sellerId) }),
    }),

    retry_delivery: tool({
      description:
        "Try again the delivery steps that failed for one order. Set resendEmail to true to send the buyer's email again even if it was delivered; ask the seller before doing that.",
      inputSchema: z.object({
        orderRef: z.string().min(4),
        resendEmail: z.boolean().optional(),
      }),
      execute: async ({ orderRef, resendEmail }) => {
        const order = await findOrder(db, ctx.sellerId, orderRef);
        if (!order) return { ok: false as const, error: "I couldn't find an order with that reference." };

        const run = await retryForSeller(ctx.sellerId, order.id, { resendEmail });
        const fresh = await findOrder(db, ctx.sellerId, orderRef);
        await logActivity(db, { sellerId: ctx.sellerId, kind: "delivery_retried", message: `Retried the delivery for order ${order.ref}: ${run.steps.length === 0 ? "nothing needed retrying" : run.ok ? "everything delivered" : "some steps still failed"}` });
        return { ok: true as const, ran: run.steps, allDone: run.ok, order: fresh ?? order };
      },
    }),

    // -----------------------------------------------------------------
    // PAYMENT PLANS: "who still owes me, and how much?"
    // -----------------------------------------------------------------
    list_plans: tool({
      description:
        "List buyers' payment plans (deposits and installments) with how much is paid, how much is still owed, and the next due date. Use for 'who owes me?' and 'who is late?'.",
      inputSchema: z.object({
        status: z.enum(["active", "overdue", "completed", "all"]).optional().describe("active includes overdue plans (default)"),
        productId: z.string().uuid().optional(),
      }),
      execute: async ({ status, productId }) => {
        const plans = await fetchPlans(db, ctx.sellerId, { status: status ?? "active", productId, limit: 30 });
        const owedCents = plans.filter((p) => p.status === "active" || p.status === "overdue").reduce((sum, p) => sum + p.remainingCents, 0);
        return { ok: true as const, plans, owedLabel: formatMoney(owedCents) };
      },
    }),

    get_plan: tool({
      description: "Full details of one payment plan: every part, whether it is paid, due dates, and what is still owed. Use the short plan reference.",
      inputSchema: z.object({ planRef: z.string().min(4).describe("The short plan reference, for example 9C41D0AA") }),
      execute: async ({ planRef }) => {
        const plan = await findPlan(db, ctx.sellerId, planRef);
        if (!plan) return { ok: false as const, error: "I couldn't find a payment plan with that reference." };
        return { ok: true as const, plan };
      },
    }),

    send_reminders: tool({
      description:
        "Email buyers a payment reminder for their next installment (due soon or overdue). Give planRef for one plan. Without planRef it reminds every buyer with a reminder due; ask the seller before doing that.",
      inputSchema: z.object({ planRef: z.string().min(4).optional() }),
      execute: async ({ planRef }) => {
        const result = await runPlanReminders(db, { sellerId: ctx.sellerId, planRef, force: true });
        await logActivity(db, { sellerId: ctx.sellerId, kind: "reminders_requested", message: `Asked Virel to send payment reminders: ${result.sent} sent${result.failed.length ? `, ${result.failed.length} failed` : ""}` });
        return { ok: true as const, ...result };
      },
    }),

    // -----------------------------------------------------------------
    // WALLET (read only)
    // -----------------------------------------------------------------
    get_wallet: tool({
      description:
        "The seller's wallet: money available to withdraw now, money still waiting (and when it unlocks, 24 hours after each payment arrived), the payout email, and recent withdrawals. Read only: the seller withdraws in the Wallet tab.",
      inputSchema: z.object({}),
      execute: async () => {
        const w = await getWallet(db, ctx.sellerId);
        return {
          ok: true as const,
          wallet: {
            availableLabel: w.availableLabel,
            pendingLabel: w.pendingLabel,
            holdHours: w.holdHours,
            hasPayoutEmail: !!w.payoutEmail, // the address itself is never shown to the AI
            maxWithdrawalLabel: w.maxWithdrawalLabel,
            releases: w.releases,
            withdrawals: w.withdrawals,
          },
        };
      },
    }),

    // -----------------------------------------------------------------
    // SETTINGS: the seller's notification switches
    // -----------------------------------------------------------------
    update_settings: tool({
      description: "Turn the seller's emails on or off: alerts when a delivery fails, and 'you made a sale' emails.",
      inputSchema: z.object({
        notifyOnFailure: z.boolean().optional().describe("Email the seller when a delivery step fails"),
        notifyOnSale: z.boolean().optional().describe("Email the seller for every sale"),
        autoRemind: z.boolean().optional().describe("Automatically email buyers a reminder when an installment is due soon or overdue"),
      }),
      execute: async ({ notifyOnFailure, notifyOnSale, autoRemind }) => {
        const patch: Record<string, boolean> = {};
        if (notifyOnFailure !== undefined) patch.notify_failures = notifyOnFailure;
        if (notifyOnSale !== undefined) patch.notify_sales = notifyOnSale;
        if (autoRemind !== undefined) patch.auto_remind_installments = autoRemind;
        if (Object.keys(patch).length) await db.from("sellers").update(patch).eq("id", ctx.sellerId);

        if (Object.keys(patch).length) await logActivity(db, { sellerId: ctx.sellerId, kind: "settings_updated", message: "Changed your notification settings" });
        const { data } = await db.from("sellers").select("notify_failures, notify_sales, auto_remind_installments").eq("id", ctx.sellerId).single();
        return { ok: true as const, notifyOnFailure: data?.notify_failures ?? true, notifyOnSale: data?.notify_sales ?? true, autoRemind: data?.auto_remind_installments ?? true };
      },
    }),
  };
}
