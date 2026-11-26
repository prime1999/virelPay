// lib/shop.ts
//
// Everything about the SHOP (everyday goods: gadgets, accessories, food), server only:
//
//   shops          getShopBySlug(), ensureShop(), shopInfo()
//   catalog        searchItems(), toItemView()
//   buyer's cart   loadCart(), saveCart(), buildCartView(), deliveryFeeFor()
//   checkout       placeOrder()           cart -> PayPal order + reserved stock
//   seller orders  fetchShopOrders(), findShopOrder(), updateOrderStatus()
//
// Rules this file keeps:
//   * PRICES AND STOCK ALWAYS COME FROM THE DATABASE, never from the AI or the browser.
//     The AI picks items and quantities; the totals are worked out here.
//   * The order is recorded by the SQL function create_shop_order(), which locks the
//     items, checks stock and takes it in one transaction.
//
// The AI tools that call these functions are in lib/shop-tools.ts.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatMoney, randomSuffix, slugify } from "@/lib/products";
import { createPayPalOrder } from "@/lib/paypal";
import { notifyShopStatus } from "@/lib/shop-notify";
import { logActivity } from "@/lib/activity";
import {
  ORDER_FLOW,
  ORDER_STATUS_LABEL,
  nextOrderStatus,
  type CartLine,
  type CartView,
  type DeliveryZone,
  type ItemView,
  type OrderStatus,
  type ShopInfo,
  type ShopOrderView,
} from "@/lib/shop-types";

// ---------------------------------------------------------------------
// Shops (a shop is a seller with a shop_slug)
// ---------------------------------------------------------------------
export type ShopRow = {
  id: string; // the seller's id
  business_name: string | null;
  email: string | null;
  shop_slug: string | null;
  shop_name: string | null;
  shop_open: boolean;
  pickup_enabled: boolean;
  delivery_enabled: boolean;
  delivery_zones: DeliveryZone[];
  free_delivery_over_cents: number | null;
  shop_note: string | null;
};

const SHOP_COLUMNS =
  "id, business_name, email, shop_slug, shop_name, shop_open, pickup_enabled, delivery_enabled, delivery_zones, free_delivery_over_cents, shop_note";

export async function getShopBySlug(db: SupabaseClient, slug: string): Promise<ShopRow | null> {
  const { data } = await db.from("sellers").select(SHOP_COLUMNS).eq("shop_slug", slug.toLowerCase()).maybeSingle();
  return (data as ShopRow | null) ?? null;
}

/** Loads a seller's shop settings, creating the shop address (slug) the first time. */
export async function ensureShop(db: SupabaseClient, sellerId: string): Promise<ShopRow> {
  const { data } = await db.from("sellers").select(SHOP_COLUMNS).eq("id", sellerId).single();
  const row = data as ShopRow;

  if (!row.shop_slug) {
    const base = slugify(row.shop_name ?? row.business_name ?? "shop");
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = attempt === 0 ? base : `${base}-${randomSuffix(3)}`;
      const { error } = await db.from("sellers").update({ shop_slug: candidate }).eq("id", sellerId); // unique: retry on a clash
      if (!error) {
        row.shop_slug = candidate;
        await logActivity(db, { sellerId, kind: "shop_created", message: `Created your shop. Its link ends in /s/${candidate}` });
        break;
      }
    }
  }
  return row;
}

export const shopName = (s: ShopRow) => s.shop_name ?? s.business_name ?? "The shop";
export const shopLink = (s: ShopRow, appUrl: string) => (s.shop_slug ? `${appUrl}/s/${s.shop_slug}` : null);

/** What buyers (and the buyer's AI) are allowed to know about a shop. */
export function shopInfo(s: ShopRow): ShopInfo {
  return {
    slug: s.shop_slug ?? "",
    name: shopName(s),
    open: s.shop_open,
    pickupEnabled: s.pickup_enabled,
    deliveryEnabled: s.delivery_enabled,
    zones: (s.delivery_zones ?? []).map((z) => ({ name: z.name, feeLabel: formatMoney(z.feeCents) })),
    freeOverLabel: s.free_delivery_over_cents ? formatMoney(s.free_delivery_over_cents) : null,
    note: s.shop_note,
  };
}

// ---------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------
export function toItemView(r: any): ItemView {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    category: r.category ?? "",
    priceCents: r.price_cents,
    priceLabel: formatMoney(r.price_cents),
    stock: r.stock,
    available: r.active && (r.stock === null || r.stock > 0),
    active: r.active,
  };
}

/**
 * Finds items for a buyer. Matches any word of the query against name, description
 * and category, ranks items that match more words first. No query = the catalog.
 * Out-of-stock items are returned too, flagged `available: false`.
 */
export async function searchItems(db: SupabaseClient, sellerId: string, query?: string, limit = 12): Promise<ItemView[]> {
  await db.rpc("release_expired_shop_orders", { p_seller_id: sellerId }); // so stock numbers are current

  const words = (query ?? "")
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}-]/gu, "")) // strips characters that would break the filter
    .filter((w) => w.length >= 2)
    .slice(0, 6);

  let q = db.from("shop_items").select("*").eq("seller_id", sellerId).eq("active", true);
  if (words.length) {
    q = q.or(words.flatMap((w) => [`name.ilike.%${w}%`, `description.ilike.%${w}%`, `category.ilike.%${w}%`]).join(","));
  }
  const { data } = await q.order("name").limit(80);
  let rows = (data ?? []) as any[];

  if (words.length) {
    const score = (r: any) => {
      const hay = `${r.name} ${r.description ?? ""} ${r.category ?? ""}`.toLowerCase();
      return words.filter((w) => hay.includes(w)).length;
    };
    rows = rows.sort((a, b) => score(b) - score(a));
  }
  return rows.slice(0, limit).map(toItemView);
}

// ---------------------------------------------------------------------
// The buyer's cart (kept in the database, keyed by the buyer's chat id)
// ---------------------------------------------------------------------
export type CartRow = {
  id: string;
  seller_id: string;
  items: { itemId: string; qty: number }[];
  buyer: { name?: string; email?: string; phone?: string; address?: string };
  fulfillment: "pickup" | "delivery" | null;
  zone: string | null;
};

export async function loadCart(db: SupabaseClient, chatId: string, sellerId: string): Promise<CartRow> {
  const { data } = await db.from("shop_carts").select("*").eq("id", chatId).maybeSingle();
  if (data && data.seller_id !== sellerId) throw new Error("This cart belongs to a different shop.");
  return (data as CartRow | null) ?? { id: chatId, seller_id: sellerId, items: [], buyer: {}, fulfillment: null, zone: null };
}

export async function saveCart(db: SupabaseClient, cart: CartRow) {
  await db.from("shop_carts").upsert({ ...cart, updated_at: new Date().toISOString() }, { onConflict: "id" });
}

/** The delivery fee for an area, or an error telling the buyer which areas exist. */
export function deliveryFeeFor(
  shop: ShopRow,
  zone: string | null,
  subtotalCents: number,
): { ok: true; feeCents: number; zone: string | null } | { ok: false; error: string } {
  const zones = shop.delivery_zones ?? [];
  if (zones.length === 0) return { ok: true, feeCents: 0, zone: null }; // delivery with no fee table is free

  const match = zones.find((z) => z.name.toLowerCase() === (zone ?? "").trim().toLowerCase());
  if (!match) {
    return { ok: false, error: `Choose a delivery area: ${zones.map((z) => `${z.name} (${formatMoney(z.feeCents)})`).join(", ")}.` };
  }
  const free = shop.free_delivery_over_cents != null && subtotalCents >= shop.free_delivery_over_cents;
  return { ok: true, feeCents: free ? 0 : match.feeCents, zone: match.name };
}

/** The cart with LIVE prices and stock, the delivery fee, the total, and what is still missing. */
export async function buildCartView(db: SupabaseClient, shop: ShopRow, cart: CartRow): Promise<CartView> {
  const ids = cart.items.map((i) => i.itemId);
  const { data } = ids.length ? await db.from("shop_items").select("*").in("id", ids).eq("seller_id", shop.id) : { data: [] as any[] };
  const byId = new Map<string, any>((data ?? []).map((r: any) => [r.id, r]));

  let subtotal = 0;
  const lines: CartLine[] = [];
  const problems: string[] = [];

  for (const ci of cart.items) {
    const it = byId.get(ci.itemId);
    if (!it || !it.active) {
      lines.push({ itemId: ci.itemId, name: it?.name ?? "An item", qty: ci.qty, unitLabel: "", lineLabel: "", available: 0, ok: false, issue: "No longer available" });
      problems.push(`${it?.name ?? "An item"} is no longer available`);
      continue;
    }
    const ok = it.stock === null || ci.qty <= it.stock;
    if (!ok) problems.push(`Only ${it.stock} of ${it.name} left`);
    subtotal += it.price_cents * ci.qty;
    lines.push({
      itemId: it.id,
      name: it.name,
      qty: ci.qty,
      unitLabel: formatMoney(it.price_cents),
      lineLabel: formatMoney(it.price_cents * ci.qty),
      available: it.stock,
      ok,
      issue: ok ? undefined : `Only ${it.stock} left`,
    });
  }

  const missing: string[] = [];
  if (lines.length === 0) missing.push("at least one item");
  if (!cart.fulfillment) missing.push("pickup or delivery");

  let fee = 0;
  let zone = cart.zone;
  if (cart.fulfillment === "delivery") {
    const d = deliveryFeeFor(shop, cart.zone, subtotal);
    if (d.ok) {
      fee = d.feeCents;
      zone = d.zone;
    } else {
      missing.push("a delivery area");
    }
    if (!cart.buyer.address) missing.push("a delivery address");
    if (!cart.buyer.phone) missing.push("a phone number for the rider");
  }
  if (!cart.buyer.name) missing.push("the buyer's name");
  if (!cart.buyer.email) missing.push("the buyer's email");

  const total = subtotal + fee;
  return {
    lines,
    subtotalCents: subtotal,
    subtotalLabel: formatMoney(subtotal),
    fulfillment: cart.fulfillment,
    zone,
    deliveryFeeCents: fee,
    deliveryFeeLabel: formatMoney(fee),
    totalCents: total,
    totalLabel: formatMoney(total),
    buyer: cart.buyer,
    missing,
    problems,
    ready: missing.length === 0 && problems.length === 0,
  };
}

// ---------------------------------------------------------------------
// Checkout: cart -> PayPal order + reserved stock
// ---------------------------------------------------------------------
export type PlaceOrderResult =
  | { ok: true; orderRef: string; totalLabel: string; payUrl: string; minutes: number }
  | { ok: false; error: string };

export async function placeOrder(db: SupabaseClient, shop: ShopRow, chatId: string, appUrl: string): Promise<PlaceOrderResult> {
  if (!shop.shop_open) return { ok: false, error: "The shop is closed right now." };

  await db.rpc("release_expired_shop_orders", { p_seller_id: shop.id });
  const cart = await loadCart(db, chatId, shop.id);
  const view = await buildCartView(db, shop, cart);

  if (!view.ready) {
    return { ok: false, error: `The order isn't ready yet. Still needed: ${[...view.missing, ...view.problems].join("; ")}.` };
  }

  try {
    // 1. The PayPal order, for the amount WE worked out from the database.
    const paypal = await createPayPalOrder({
      amountCents: view.totalCents,
      description: `${shopName(shop)} order`,
      referenceId: chatId,
      returnUrl: `${appUrl}/api/shop/return?slug=${encodeURIComponent(shop.shop_slug ?? "")}`, // PayPal adds &token=<order id>
      cancelUrl: `${appUrl}/s/${shop.shop_slug}?canceled=1`,
    });

    // 2. Record the order and reserve the stock (one transaction). The SQL checks the total again.
    const { data, error } = await db.rpc("create_shop_order", {
      p_seller_id: shop.id,
      p_chat_id: chatId,
      p_buyer_name: cart.buyer.name,
      p_buyer_email: cart.buyer.email,
      p_buyer_phone: cart.buyer.phone ?? null,
      p_fulfillment: cart.fulfillment,
      p_zone: view.zone,
      p_address: cart.fulfillment === "delivery" ? cart.buyer.address : null,
      p_delivery_fee_cents: view.deliveryFeeCents,
      p_items: cart.items.map((i) => ({ itemId: i.itemId, quantity: i.qty })),
      p_expected_total_cents: view.totalCents,
      p_paypal_order_id: paypal.orderId,
    });

    if (error) {
      const msg = error.message;
      if (msg.startsWith("out_of_stock:")) return { ok: false, error: `${msg.slice("out_of_stock:".length)} just sold out. Please adjust your cart.` };
      if (msg.includes("item_unavailable")) return { ok: false, error: "One of the items is no longer available. Please check your cart." };
      if (msg.includes("price_changed")) return { ok: false, error: "A price just changed. Please check your cart and try again." };
      console.error("create_shop_order failed:", msg);
      return { ok: false, error: "I couldn't place the order. Please try again." };
    }

    const order = Array.isArray(data) ? data[0] : data;
    return { ok: true, orderRef: order.id.slice(0, 8).toUpperCase(), totalLabel: view.totalLabel, payUrl: paypal.approveUrl, minutes: 15 };
  } catch (err) {
    console.error("placeOrder failed:", err);
    return { ok: false, error: "Payment is unavailable right now. Please try again in a moment." };
  }
}

// ---------------------------------------------------------------------
// Orders (the seller's side)
// ---------------------------------------------------------------------
const PAID_STATUSES: OrderStatus[] = ["paid", "confirmed", "ready", "out_for_delivery", "completed"];

export function toOrderView(r: any, items: any[]): ShopOrderView {
  return {
    id: r.id,
    ref: r.id.slice(0, 8).toUpperCase(),
    token: r.token,
    status: r.status,
    statusLabel: ORDER_STATUS_LABEL[r.status as OrderStatus] ?? r.status,
    buyer: r.buyer_name,
    email: r.buyer_email,
    phone: r.buyer_phone,
    fulfillment: r.fulfillment,
    zone: r.delivery_zone,
    address: r.delivery_address,
    items: items.map((i) => ({ name: i.name, qty: i.quantity, unitLabel: formatMoney(i.unit_price_cents) })),
    itemsLabel: formatMoney(r.items_cents),
    deliveryFeeLabel: formatMoney(r.delivery_fee_cents),
    totalLabel: formatMoney(r.total_cents),
    createdAt: r.created_at,
    paidAt: r.paid_at,
    next: nextOrderStatus(r.status, r.fulfillment),
  };
}

export async function fetchShopOrders(db: SupabaseClient, sellerId: string, opts: { statuses?: OrderStatus[]; limit?: number } = {}): Promise<ShopOrderView[]> {
  const { data } = await db
    .from("shop_orders")
    .select("*")
    .eq("seller_id", sellerId)
    .in("status", opts.statuses ?? PAID_STATUSES)
    .order("created_at", { ascending: false })
    .limit(opts.limit ?? 30);
  const orders = (data ?? []) as any[];
  if (orders.length === 0) return [];

  const { data: itemRows } = await db
    .from("shop_order_items")
    .select("order_id, name, unit_price_cents, quantity")
    .in("order_id", orders.map((o) => o.id));
  const byOrder = new Map<string, any[]>();
  for (const i of (itemRows ?? []) as any[]) byOrder.set(i.order_id, [...(byOrder.get(i.order_id) ?? []), i]);

  return orders.map((o) => toOrderView(o, byOrder.get(o.id) ?? []));
}

/** Finds one paid order by its short reference (or full id). Null if it isn't this seller's. */
export async function findShopOrder(db: SupabaseClient, sellerId: string, ref: string): Promise<ShopOrderView | null> {
  const wanted = ref.trim().toUpperCase().replace(/^#/, "");
  const orders = await fetchShopOrders(db, sellerId, { limit: 200 });
  return orders.find((o) => o.ref === wanted.slice(0, 8) || o.id.toUpperCase() === wanted) ?? null;
}

/**
 * Moves an order forward (confirmed -> ready or out for delivery -> completed), logs it
 * and emails the buyer. Orders only move forward, and only through steps that fit how
 * they are fulfilled (a pickup order is never "out for delivery").
 */
export async function updateOrderStatus(
  db: SupabaseClient,
  sellerId: string,
  ref: string,
  to: "confirmed" | "ready" | "out_for_delivery" | "completed",
): Promise<{ ok: true; order: ShopOrderView; emailed: boolean } | { ok: false; error: string }> {
  const order = await findShopOrder(db, sellerId, ref);
  if (!order) return { ok: false, error: "I couldn't find a paid order with that reference." };

  const flow = ORDER_FLOW[order.fulfillment];
  const from = flow.indexOf(order.status);
  const target = flow.indexOf(to);

  if (target === -1) return { ok: false, error: `"${ORDER_STATUS_LABEL[to]}" doesn't apply to a ${order.fulfillment} order.` };
  if (from === -1) return { ok: false, error: `This order is ${order.statusLabel.toLowerCase()}, so it can't be moved.` };
  if (target <= from) return { ok: false, error: `This order is already ${order.statusLabel.toLowerCase()}.` };

  const { error } = await db.from("shop_orders").update({ status: to }).eq("id", order.id).eq("seller_id", sellerId);
  if (error) return { ok: false, error: "I couldn't update that order. Please try again." };

  await db.from("activity_log").insert({
    seller_id: sellerId,
    kind: "shop_order_updated",
    message: `Order ${order.ref} from ${order.buyer} is now ${ORDER_STATUS_LABEL[to].toLowerCase()}`,
    meta: { shop_order_id: order.id },
  });

  // Awaited on purpose: on Vercel a function can be paused once it responds.
  const mail = await notifyShopStatus(order.id, to);
  const fresh = await findShopOrder(db, sellerId, ref);
  return { ok: true, order: fresh ?? order, emailed: mail.ok };
}
