// lib/products.ts
//
// Shared types and helpers for "products": the things a seller sells.
// In the database a product is a row of the `structures` table.
// This file has no secrets, so both server and client code can import it.

/** What kind of thing is being sold. Matches the CHECK constraint in the SQL. */
export const PRODUCT_KINDS = ["ticket", "digital_product", "service", "custom"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const KIND_LABELS: Record<ProductKind, string> = {
  ticket: "Event tickets",
  digital_product: "Course / digital product",
  service: "Service",
  custom: "Other",
};

/**
 * What Virel does automatically after someone pays. This is a FIXED menu on
 * purpose: sellers pick from it, nobody can run arbitrary code.
 */
export const ACTIONS = [
  "show_message",
  "receipt",
  "ticket",
  "access_link",
  "redirect",
  "notify_seller",
] as const;
export type ActionType = (typeof ACTIONS)[number];

export const ACTION_INFO: Record<ActionType, { title: string; description: string }> = {
  show_message: { title: "Thank-you message", description: "Shows your own message after payment." },
  receipt: { title: "Receipt", description: "Gives the buyer a printable receipt." },
  ticket: { title: "Ticket with QR code", description: "Issues one ticket for each unit bought." },
  access_link: { title: "Access link", description: "Shows your course or download link." },
  redirect: { title: "Redirect", description: "Sends the buyer on to your own page." },
  notify_seller: { title: "Notify me", description: "Adds the sale to your activity feed." },
};

/** Sensible after-payment steps when the seller doesn't choose any. */
export function defaultActions(kind: ProductKind): ActionType[] {
  switch (kind) {
    case "ticket":
      return ["ticket", "receipt", "notify_seller"];
    case "digital_product":
      return ["access_link", "receipt", "notify_seller"];
    case "service":
      return ["show_message", "receipt", "notify_seller"];
    default:
      return ["receipt", "notify_seller"];
  }
}

// ---------- payment plans (deposits and installments) ----------

/**
 * One payment in a plan. The FIRST part is always paid at checkout. Later parts
 * are due `dueInDays` after the first payment, or on the fixed date `dueAt`.
 */
export type PlanPart = { label: string; cents: number; dueInDays?: number; dueAt?: string };

/**
 * deposit      = a deposit now and a balance later (two parts), good for bookings
 * installments = N payments, good for courses, packages and coaching
 * deliverAfter = when the after-payment steps (access link, message...) happen:
 *                "first" = after the first payment, "final" = once it is fully paid
 */
export type PaymentPlan = { kind: "deposit" | "installments"; parts: PlanPart[]; deliverAfter: "first" | "final" };

/** "Today", "On Jun 1, 2026" or "30 days after the first payment". */
export function describeWhen(part: PlanPart, index: number): string {
  if (index === 0) return "Today";
  if (part.dueAt) {
    return `On ${new Date(part.dueAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
  }
  const days = part.dueInDays ?? 30;
  return `${days} day${days === 1 ? "" : "s"} after the first payment`;
}

/**
 * Everything about a product that doesn't have its own column. Stored as JSON
 * in structures.config. NOTE: `after_payment` must stay an array of
 * { type } objects, because the SQL function record_payment() reads it.
 */
export type ProductConfig = {
  description?: string; // what the buyer is paying for
  what_you_get?: string; // what they receive
  what_happens_next?: string; // what to expect after paying
  thank_you_message?: string; // used by the show_message action
  access_url?: string; // used by the access_link action
  redirect_url?: string; // used by the redirect action
  event_date?: string; // tickets
  venue?: string; // tickets
  after_payment?: { type: ActionType }[];
  payment_plan?: PaymentPlan; // deposits and installments (see above)
};

export type ProductStatus = "draft" | "live" | "paused" | "archived";

/** A row of the `structures` table. */
export type ProductRow = {
  id: string;
  seller_id: string;
  slug: string;
  title: string;
  kind: ProductKind;
  price_cents: number;
  currency: string;
  capacity: number | null;
  sold_count: number;
  status: ProductStatus;
  config: ProductConfig;
  created_at: string;
};

/** The friendly shape the AI tools return and the chat cards display. */
export type ProductView = {
  id: string;
  slug: string;
  title: string;
  kind: ProductKind;
  status: ProductStatus;
  priceCents: number;
  priceLabel: string;
  capacity: number | null;
  soldCount: number;
  description: string;
  whatYouGet: string;
  whatHappensNext: string;
  afterPayment: ActionType[];
  eventDate: string | null;
  venue: string | null;
  /** The shareable payment link. Null while the product is still a draft. */
  link: string | null;
  /** Set when the buyer can pay in parts. */
  plan: {
    kind: "deposit" | "installments";
    deliverAfter: "first" | "final";
    parts: { label: string; amountLabel: string; when: string }[];
    firstLabel: string; // what the buyer pays today
    totalLabel: string;
  } | null;
};

export function toProductView(row: ProductRow, appUrl: string): ProductView {
  const c = row.config ?? {};
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    kind: row.kind,
    status: row.status,
    priceCents: row.price_cents,
    priceLabel: formatMoney(row.price_cents, row.currency),
    capacity: row.capacity,
    soldCount: row.sold_count,
    description: c.description ?? "",
    whatYouGet: c.what_you_get ?? "",
    whatHappensNext: c.what_happens_next ?? "",
    afterPayment: (c.after_payment ?? []).map((a) => a.type),
    eventDate: c.event_date ?? null,
    venue: c.venue ?? null,
    link: row.status === "draft" ? null : `${appUrl}/pay/${row.slug}`,
    plan: c.payment_plan
      ? {
          kind: c.payment_plan.kind,
          deliverAfter: c.payment_plan.deliverAfter,
          parts: c.payment_plan.parts.map((p, i) => ({
            label: p.label,
            amountLabel: formatMoney(p.cents, row.currency),
            when: describeWhen(p, i),
          })),
          firstLabel: formatMoney(c.payment_plan.parts[0].cents, row.currency),
          totalLabel: formatMoney(row.price_cents, row.currency),
        }
      : null,
  };
}

// ---------- small helpers ----------

/** 49.99 -> 4999. Rounds, so floating point noise can't change a price. */
export const toCents = (usd: number) => Math.round(usd * 100);

export function formatMoney(cents: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
}

/** "Photography Workshop!" -> "photography-workshop" */
export function slugify(text: string) {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "product"
  );
}

/** Short random suffix so two products with the same title get different links. */
export function randomSuffix(length = 5) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789"; // no look-alike characters
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}
