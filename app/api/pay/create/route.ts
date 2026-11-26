// app/api/pay/create/route.ts
//
// PUBLIC route (buyers aren't logged in). Called when a buyer clicks
// "Pay with PayPal". It:
//   1. finds the live product by its public slug
//   2. works out the price ON THE SERVER (never trusts a price from the browser)
//   3. creates the PayPal order
//   4. reserves the seats in our database (refuses if sold out)
//   5. returns the PayPal URL the buyer should be sent to
import { NextResponse } from "next/server";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { createPayPalOrder } from "@/lib/paypal";
import { getAppUrl } from "@/lib/app-url";
import type { ProductRow } from "@/lib/products";

const bodySchema = z.object({
  slug: z.string().min(1).max(100),
  quantity: z.number().int().min(1).max(20),
  email: z.string().email().max(200),
});

export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Please enter a valid email address." }, { status: 400 });
  }
  const { slug, email } = parsed.data;

  const db = createAdminClient();
  const { data } = await db.from("structures").select("*").eq("slug", slug).eq("status", "live").maybeSingle();
  const product = data as ProductRow | null;
  if (!product) {
    return NextResponse.json({ error: "This payment page isn't available." }, { status: 404 });
  }

  // A payment plan charges only its FIRST part now (a deposit, or the first installment).
  // The later parts are paid from the buyer's plan page (/plan/<token>).
  const plan = product.config?.payment_plan;

  // Only tickets can be bought in bulk, and plans are always one unit.
  const quantity = !plan && product.kind === "ticket" ? parsed.data.quantity : 1;
  const amountCents = plan ? plan.parts[0].cents : product.price_cents * quantity; // the real price comes from the database
  const appUrl = getAppUrl(req);

  try {
    const order = await createPayPalOrder({
      amountCents,
      description: plan ? `${product.title} (${plan.parts[0].label})` : `${product.title}${quantity > 1 ? ` x${quantity}` : ""}`,
      referenceId: product.id,
      returnUrl: `${appUrl}/api/pay/return?slug=${encodeURIComponent(slug)}`, // PayPal adds &token=<order id>
      cancelUrl: `${appUrl}/pay/${slug}?canceled=1`,
    });

    // Reserve the seats. The SQL function re-checks capacity inside a lock,
    // so two buyers can't take the last seat at the same time.
    const { error } = await db.rpc("create_pending_payment", {
      p_structure_id: product.id,
      p_paypal_order_id: order.orderId,
      p_quantity: quantity,
      p_payer_email: email,
      p_amount_cents: plan ? amountCents : null, // null = the full price
    });
    if (error) {
      const soldOut = error.message.includes("sold_out");
      return NextResponse.json(
        { error: soldOut ? "Sorry, there aren't enough spots left." : "We couldn't start your payment." },
        { status: soldOut ? 409 : 400 },
      );
    }

    return NextResponse.json({ url: order.approveUrl });
  } catch (err) {
    console.error("pay/create failed:", err);
    return NextResponse.json({ error: "Payment is unavailable right now. Please try again." }, { status: 502 });
  }
}
