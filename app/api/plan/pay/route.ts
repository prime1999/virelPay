// app/api/plan/pay/route.ts
//
// PUBLIC route. The "Pay now" button on the buyer's plan page (/plan/<token>)
// calls this to pay the NEXT unpaid part of their plan.
//
//   1. find the agreement by its private token
//   2. pick the earliest unpaid part (parts are paid in order)
//   3. create the PayPal order for that amount (taken from the database)
//   4. record the pending payment (create_installment_payment)
//   5. return the PayPal URL
//
// PayPal then sends the buyer to /api/pay/return like any other payment.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPayPalOrder } from "@/lib/paypal";
import { getAppUrl } from "@/lib/app-url";
import { loadPlanByToken } from "@/lib/plans";

const bodySchema = z.object({ token: z.string().regex(/^[0-9a-f]{32}$/) });

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "This link isn't valid." }, { status: 400 });

  const db = createAdminClient();
  const plan = await loadPlanByToken(db, parsed.data.token);
  if (!plan) return NextResponse.json({ error: "We couldn't find that payment plan." }, { status: 404 });
  if (plan.purchase.status !== "active" || !plan.nextPending) {
    return NextResponse.json({ error: "There is nothing left to pay on this plan." }, { status: 409 });
  }

  const next = plan.nextPending;
  const appUrl = getAppUrl(req);

  try {
    const order = await createPayPalOrder({
      amountCents: next.amount_cents, // from the database, never from the browser
      description: `${plan.product.title} (${next.label})`,
      referenceId: plan.product.id,
      returnUrl: `${appUrl}/api/pay/return?slug=${encodeURIComponent(plan.product.slug)}&plan=${plan.purchase.token}`,
      cancelUrl: `${appUrl}/plan/${plan.purchase.token}?canceled=1`,
    });

    const { error } = await db.rpc("create_installment_payment", {
      p_installment_id: next.id,
      p_paypal_order_id: order.orderId,
      p_payer_email: plan.purchase.buyer_email,
    });
    if (error) {
      console.error("create_installment_payment failed:", error.message);
      return NextResponse.json({ error: "We couldn't start this payment. Please try again." }, { status: 400 });
    }

    return NextResponse.json({ url: order.approveUrl });
  } catch (err) {
    console.error("plan/pay failed:", err);
    return NextResponse.json({ error: "Payment is unavailable right now. Please try again." }, { status: 502 });
  }
}
