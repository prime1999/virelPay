// app/api/panel/[sessionId]/route.ts
//
// Feeds the right-hand panel. Most of it is BUSINESS-WIDE, so it shows the same thing
// in every chat (a shop-setup chat has no product, but its orders still show):
//   orders     recent paid PRODUCT orders (tickets, courses...) with each delivery step
//   shop       the SHOP: link, settings, catalog and paid shop orders
//   plans      payment plans (deposits and installments) and what is still owed
//   attention  everything that needs the seller's attention
//   activity   the seller's history: what they did, what Virel did, emails, money
//   settings   the seller's notification switches
// Only these two depend on the chat:
//   product    the product this chat manages (link, status, after-payment steps)
//   stats      that product's sales numbers
// The browser polls this, and also calls it right after each AI answer.
// (The wallet has its own endpoint: app/api/wallet/route.ts.)
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppUrl } from "@/lib/app-url";
import { toProductView, type ProductRow } from "@/lib/products";
import { fetchOrders, fetchPlans, getAttention } from "@/lib/ops";
import { fetchShopOrders, shopInfo, toItemView, type ShopRow } from "@/lib/shop";

export async function GET(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = await params;

  // Must be logged in.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const db = createAdminClient();
  const uid = user.id;

  const { data: seller } = await db.from("sellers").select("notify_failures, notify_sales, auto_remind_installments").eq("id", uid).maybeSingle();
  const settings = {
    notifyFailures: seller?.notify_failures ?? true,
    notifySales: seller?.notify_sales ?? true,
    autoRemind: seller?.auto_remind_installments ?? true,
  };

  // Everything below is business-wide, so it is fetched in parallel for every chat.
  const [attention, orders, plans, shopOrders, shopRowRes, itemRes, activityRes] = await Promise.all([
    getAttention(db, uid),
    fetchOrders(db, uid, { limit: 30 }),
    fetchPlans(db, uid, { limit: 30 }),
    fetchShopOrders(db, uid, { limit: 30 }), // all paid shop orders, including completed ones
    db
      .from("sellers")
      .select("id, business_name, email, shop_slug, shop_name, shop_open, pickup_enabled, delivery_enabled, delivery_zones, free_delivery_over_cents, shop_note")
      .eq("id", uid)
      .maybeSingle(),
    db.from("shop_items").select("*").eq("seller_id", uid).eq("active", true).order("category").order("name").limit(60),
    db.from("activity_log").select("id, kind, message, created_at").eq("seller_id", uid).order("created_at", { ascending: false }).limit(80),
  ]);

  const shopRow = shopRowRes.data;
  const shop = {
    link: shopRow?.shop_slug ? `${getAppUrl(req)}/s/${shopRow.shop_slug}` : null,
    info: shopRow ? shopInfo(shopRow as ShopRow) : null,
    items: (itemRes.data ?? []).map(toItemView),
    orders: shopOrders,
  };
  const activity = activityRes.data ?? [];

  const base = { orders, plans, activity, attention, settings, shop };

  // The chat's own product (a brand-new or shop chat has none).
  const { data: session } = await db.from("chat_sessions").select("structure_id").eq("id", sessionId).eq("seller_id", uid).maybeSingle();
  if (!session?.structure_id) return NextResponse.json({ product: null, stats: null, ...base });

  const productId = session.structure_id as string;
  const { data: product } = await db.from("structures").select("*").eq("id", productId).eq("seller_id", uid).maybeSingle();
  if (!product) return NextResponse.json({ product: null, stats: null, ...base });

  const { data: money } = await db
    .from("payments")
    .select("amount_cents, quantity")
    .eq("structure_id", productId)
    .eq("seller_id", uid)
    .eq("status", "completed");

  return NextResponse.json({
    product: toProductView(product as ProductRow, getAppUrl(req)),
    stats: {
      orders: money?.length ?? 0,
      units: (money ?? []).reduce((sum, p) => sum + p.quantity, 0),
      revenueCents: (money ?? []).reduce((sum, p) => sum + p.amount_cents, 0),
    },
    ...base,
  });
}
