// app/api/fulfillment/retry/route.ts
//
// The "Retry" button in the panel calls this. Logged-in sellers only, and
// retryForSeller() checks the order belongs to them. The AI's retry_delivery
// tool does the same thing through the same function.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { findOrder } from "@/lib/ops";
import { retryForSeller } from "@/lib/fulfillment";

// Sending emails can take a few seconds (with retries).
export const maxDuration = 30;

const bodySchema = z.object({ orderRef: z.string().min(4).max(40), resendEmail: z.boolean().optional() });

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const order = await findOrder(createAdminClient(), user.id, parsed.data.orderRef);
  if (!order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  const summary = await retryForSeller(user.id, order.id, { resendEmail: parsed.data.resendEmail });
  return NextResponse.json(summary);
}
