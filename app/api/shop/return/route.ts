// app/api/shop/return/route.ts
//
// PUBLIC. After the buyer approves a SHOP order on PayPal, PayPal redirects the
// browser to /api/shop/return?slug=...&token=<PAYPAL ORDER ID>.
//   1. capture the payment (the money moves now)
//   2. record it (SQL record_shop_payment: marks the order paid, credits the seller)
//   3. send the buyer to their order page
//   4. AFTER that response, email the buyer and the seller (Next.js after())
// If PayPal didn't complete the payment, the reserved stock is given back.
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { capturePayPalOrder } from "@/lib/paypal";
import { getAppUrl } from "@/lib/app-url";
import { scheduleShopPaidNotify } from "@/lib/shop-notify";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug") ?? "";
  const paypalOrderId = url.searchParams.get("token") ?? "";
  const appUrl = getAppUrl(req);

  const back = (path: string) => NextResponse.redirect(`${appUrl}${path}`);
  if (!slug || !paypalOrderId) return back("/");

  const db = createAdminClient();

  try {
    const capture = await capturePayPalOrder(paypalOrderId);

    if (!capture.completed || !capture.captureId) {
      await db.rpc("fail_shop_order", { p_paypal_order_id: paypalOrderId, p_reason: "PayPal did not complete the payment" });
      return back(`/s/${slug}?failed=1`);
    }

    // Was it already recorded (for example by the webhook)? Then its emails are already on the way.
    const { data: before } = await db.from("shop_orders").select("status").eq("paypal_order_id", paypalOrderId).maybeSingle();
    const firstTime = !before || before.status === "awaiting_payment" || before.status === "expired";

    const { data, error } = await db.rpc("record_shop_payment", {
      p_paypal_order_id: paypalOrderId,
      p_capture_id: capture.captureId,
      p_captured_cents: capture.amountCents,
      p_payer_email: capture.payerEmail,
    });
    if (error) {
      console.error("record_shop_payment failed:", error.message);
      return back(`/s/${slug}?failed=1`);
    }

    const order = Array.isArray(data) ? data[0] : data;
    // record_shop_payment is idempotent, so a repeat visit changes nothing; emails go out only the first time.
    if (order?.id && firstTime) scheduleShopPaidNotify(order.id);

    return back(`/o/${order.token}`);
  } catch (err) {
    console.error("shop/return failed:", err);
    return back(`/s/${slug}?failed=1`);
  }
}
