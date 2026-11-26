// app/api/pay/return/route.ts
//
// PUBLIC route. After the buyer approves on PayPal, PayPal redirects the
// browser here as /api/pay/return?slug=...&token=<ORDER_ID>&PayerID=...
// (for a LATER installment our own link also adds &plan=<plan token>)
//
//   1. capture the payment (the money moves now)
//   2. record it in the database in one safe step (record_payment)
//   3. if the product has a payment plan: create the agreement (first part) or mark
//      the part paid (later parts)
//   4. send the buyer to their success page RIGHT AWAY
//   5. AFTER that response, run fulfillment (emails, tickets, checks)
//
// Step 5 uses Next.js `after()` through scheduleFulfillment(), so the buyer isn't
// kept waiting for an email to send, and Vercel keeps the function alive until
// the work is done.
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { capturePayPalOrder } from "@/lib/paypal";
import { getAppUrl } from "@/lib/app-url";
import { scheduleFulfillment } from "@/lib/fulfillment";
import { settlePlanPayment } from "@/lib/plans";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const slug = url.searchParams.get("slug") ?? "";
  const orderId = url.searchParams.get("token") ?? "";
  const planToken = url.searchParams.get("plan"); // only set when paying a later installment
  const appUrl = getAppUrl(req);

  const back = (path: string) => NextResponse.redirect(`${appUrl}${path}`);
  if (!slug || !orderId) return back("/");

  // If something goes wrong, an installment payer goes back to their plan, not the product page.
  const failedPath = planToken ? `/plan/${planToken}?failed=1` : `/pay/${slug}?failed=1`;

  const db = createAdminClient();

  try {
    const capture = await capturePayPalOrder(orderId);

    if (!capture.completed || !capture.captureId) {
      // PayPal didn't complete the payment: mark it failed so the seats are released.
      await db.rpc("fail_payment", { p_paypal_order_id: orderId, p_reason: "PayPal did not complete the payment" });
      return back(failedPath);
    }

    // One database transaction: mark paid, credit the seller, issue tickets,
    // queue the after-payment steps, write the activity log.
    // Safe to run twice (a refresh of this page does nothing new).
    const { data, error } = await db.rpc("record_payment", {
      p_paypal_order_id: orderId,
      p_capture_id: capture.captureId,
      p_captured_cents: capture.amountCents,
      p_payer_email: capture.payerEmail,
    });
    if (error) {
      console.error("record_payment failed:", error.message);
      return back(failedPath);
    }

    const paymentId: string | undefined = (Array.isArray(data) ? data[0] : data)?.id;
    if (paymentId) {
      // A no-op for products without a plan.
      await settlePlanPayment(db, paymentId);
      // Run the delivery steps after the buyer has their page.
      scheduleFulfillment(paymentId);
    }

    return back(`/pay/${slug}/success?order=${encodeURIComponent(orderId)}`);
  } catch (err) {
    console.error("pay/return failed:", err);
    return back(failedPath);
  }
}
