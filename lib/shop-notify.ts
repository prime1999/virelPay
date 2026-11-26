// lib/shop-notify.ts
//
// Emails for shop orders. Server only.
//   notifyShopOrderPaid()  buyer: order confirmation   seller: "new order"
//   notifyShopStatus()     buyer: "confirmed", "ready", "on its way", "complete"
//   scheduleShopPaidNotify() runs the first one AFTER the response (Next.js after()),
//                            so the buyer sees their order page immediately
//
// A failed email never fails the order: it is written to the activity log so the
// seller sees it ("Could not email ...").
import "server-only";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { shopOrderBuyerEmail, shopOrderSellerEmail, shopStatusEmail } from "@/lib/email-templates";
import { getAppUrl } from "@/lib/app-url";
import { formatMoney } from "@/lib/products";
import { logActivity } from "@/lib/activity";

async function load(db: SupabaseClient, orderId: string) {
  const { data: order } = await db.from("shop_orders").select("*").eq("id", orderId).maybeSingle();
  if (!order) return null;
  const [{ data: items }, { data: seller }] = await Promise.all([
    db.from("shop_order_items").select("name, unit_price_cents, quantity").eq("order_id", orderId),
    db.from("sellers").select("business_name, shop_name, email, shop_note, notify_sales").eq("id", order.seller_id).single(),
  ]);
  return { order, items: items ?? [], seller };
}

const refOf = (id: string) => id.slice(0, 8).toUpperCase();

export function scheduleShopPaidNotify(orderId: string) {
  after(async () => {
    try {
      await notifyShopOrderPaid(orderId);
    } catch (err) {
      console.error("shop paid notification crashed:", err);
    }
  });
}

export async function notifyShopOrderPaid(orderId: string) {
  const db = createAdminClient();
  const data = await load(db, orderId);
  if (!data || !data.seller) return;
  const { order, items, seller } = data;
  const appUrl = getAppUrl();
  const ref = refOf(order.id);
  const business = seller.shop_name ?? seller.business_name ?? "the shop";

  const lines = [
    ...items.map((i: any) => ({ label: `${i.quantity} × ${i.name}`, value: formatMoney(i.unit_price_cents * i.quantity) })),
    ...(order.delivery_fee_cents > 0 ? [{ label: `Delivery${order.delivery_zone ? ` (${order.delivery_zone})` : ""}`, value: formatMoney(order.delivery_fee_cents) }] : []),
  ];

  // 1. The buyer
  const buyerMail = shopOrderBuyerEmail({
    business,
    ref,
    lines,
    totalLabel: formatMoney(order.total_cents),
    fulfillment: order.fulfillment,
    address: order.delivery_address,
    note: seller.shop_note,
    orderUrl: `${appUrl}/o/${order.token}`,
  });
  const toBuyer = await sendEmail({
    to: order.buyer_email,
    subject: `Your order #${ref} is confirmed`,
    html: buyerMail.html,
    text: buyerMail.text,
    replyTo: seller.email ?? undefined,
    fromName: business,
  });
  if (toBuyer.ok && !(toBuyer as any).simulated) {
    await logActivity(db, { sellerId: order.seller_id, kind: "email_sent", message: `Emailed ${order.buyer_email} their confirmation for order ${ref}` });
  }
  if (!toBuyer.ok) {
    await db.from("activity_log").insert({
      seller_id: order.seller_id,
      kind: "fulfillment_failed",
      message: `Could not email ${order.buyer_email} their confirmation for order ${ref}: ${toBuyer.error}`,
      meta: { shop_order_id: order.id },
    });
  }

  // 2. The seller (if they have sale emails on)
  if (seller.notify_sales !== false && seller.email) {
    const sellerMail = shopOrderSellerEmail({
      buyer: order.buyer_name,
      phone: order.buyer_phone,
      ref,
      lines,
      totalLabel: formatMoney(order.total_cents),
      fulfillment: order.fulfillment,
      address: order.delivery_address,
      appUrl,
    });
    const toSeller = await sendEmail({ to: seller.email, subject: `New order #${ref}: ${formatMoney(order.total_cents)}`, html: sellerMail.html, text: sellerMail.text, fromName: "Virel" });
    if (!toSeller.ok) {
      await db.from("activity_log").insert({
        seller_id: order.seller_id,
        kind: "fulfillment_failed",
        message: `Could not email you about new order ${ref}: ${toSeller.error}`,
        meta: { shop_order_id: order.id },
      });
    }
  }
}

/** Emails the buyer when the seller moves their order along. */
export async function notifyShopStatus(orderId: string, status: "confirmed" | "ready" | "out_for_delivery" | "completed") {
  const db = createAdminClient();
  const data = await load(db, orderId);
  if (!data || !data.seller) return { ok: false as const, error: "Order not found." };
  const { order, seller } = data;

  const { html, text } = shopStatusEmail({
    business: seller.shop_name ?? seller.business_name ?? "the shop",
    ref: refOf(order.id),
    status,
    orderUrl: `${getAppUrl()}/o/${order.token}`,
  });
  const sent = await sendEmail({
    to: order.buyer_email,
    subject: `Order #${refOf(order.id)}: ${status === "out_for_delivery" ? "on its way" : status}`,
    html,
    text,
    replyTo: seller.email ?? undefined,
    fromName: seller.shop_name ?? seller.business_name ?? undefined,
  });
  if (!sent.ok) {
    await db.from("activity_log").insert({
      seller_id: order.seller_id,
      kind: "fulfillment_failed",
      message: `Could not email ${order.buyer_email} that order ${refOf(order.id)} is ${status}: ${sent.error}`,
      meta: { shop_order_id: order.id },
    });
    return { ok: false as const, error: sent.error };
  }
  if (!(sent as any).simulated) {
    await logActivity(db, { sellerId: order.seller_id, kind: "email_sent", message: `Emailed ${order.buyer_email} that order ${refOf(order.id)} is ${status === "out_for_delivery" ? "out for delivery" : status}` });
  }
  return { ok: true as const };
}
