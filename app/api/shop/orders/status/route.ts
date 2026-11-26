// app/api/shop/orders/status/route.ts
//
// The "Confirm / Ready / Out for delivery / Complete" button in the panel. Logged-in
// sellers only; updateOrderStatus() checks the order belongs to them. The AI's
// update_order_status tool uses the same function.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { updateOrderStatus } from "@/lib/shop";

export const maxDuration = 30;

const bodySchema = z.object({
  orderRef: z.string().min(4).max(40),
  status: z.enum(["confirmed", "ready", "out_for_delivery", "completed"]),
});

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const result = await updateOrderStatus(createAdminClient(), user.id, parsed.data.orderRef, parsed.data.status);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
