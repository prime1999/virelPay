// app/api/webhooks/paypal/route.ts
//
// PUBLIC route that PayPal calls by itself. It is a safety net: if a buyer
// pays but closes the browser before returning to our site, PayPal still
// tells us here, so the sale is never lost AND the buyer still gets their email.
// It handles BOTH kinds of payment: shop orders and product / payment-plan payments.
//
// Setup is in the README (you need PAYPAL_WEBHOOK_ID and a public URL).
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyWebhook } from "@/lib/paypal";
import { scheduleFulfillment } from "@/lib/fulfillment";
import { settlePlanPayment } from "@/lib/plans";
import { scheduleShopPaidNotify } from "@/lib/shop-notify";

export async function POST(req: Request) {
  const event = await req.json().catch(() => null);
  if (!event) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  // Anyone can POST to this URL, so confirm the call really came from PayPal.
  const genuine = await verifyWebhook(req.headers, event);
  if (!genuine) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });

  if (event.event_type === "PAYMENT.CAPTURE.COMPLETED") {
    const capture = event.resource;
    const orderId: string | undefined = capture?.supplementary_data?.related_ids?.order_id;

    if (orderId && capture?.id) {
      const db = createAdminClient();
      const capturedCents = Math.round(parseFloat(capture.amount?.value ?? "0") * 100);

      // Is this a SHOP order?
      const { data: shopOrder } = await db.from("shop_orders").select("id, status").eq("paypal_order_id", orderId).maybeSingle();

      if (shopOrder) {
        const wasPaid = shopOrder.status !== "awaiting_payment" && shopOrder.status !== "expired";
        const { error } = await db.rpc("record_shop_payment", {
          p_paypal_order_id: orderId,
          p_capture_id: capture.id,
          p_captured_cents: capturedCents,
          p_payer_email: null,
        });
        if (error) console.error("webhook record_shop_payment failed:", error.message);
        else if (!wasPaid) scheduleShopPaidNotify(shopOrder.id); // only the first time
      } else {
        // A product or payment-plan payment. Same function as the return route, so it is never counted twice.
        const { data, error } = await db.rpc("record_payment", {
          p_paypal_order_id: orderId,
          p_capture_id: capture.id,
          p_captured_cents: capturedCents,
          p_payer_email: null,
        });
        if (error) {
          console.error("webhook record_payment failed:", error.message);
        } else {
          const paymentId: string | undefined = (Array.isArray(data) ? data[0] : data)?.id;
          if (paymentId) {
            await settlePlanPayment(db, paymentId); // a no-op for products without a plan
            scheduleFulfillment(paymentId); // already-finished steps are skipped
          }
        }
      }
    }
  }

  // Always answer 200 for events we verified, so PayPal stops retrying.
  return NextResponse.json({ received: true });
}
