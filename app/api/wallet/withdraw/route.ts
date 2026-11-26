// app/api/wallet/withdraw/route.ts
//
// The "Withdraw" button. Logged-in sellers only. The amount is checked by the DATABASE
// (24-hour rule, balance, limit); the browser sends an idempotency key so a double
// click can't withdraw twice. The AI has no tool for this: moving money out is always
// a deliberate click by the seller.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { withdraw } from "@/lib/wallet";

export const maxDuration = 30;

const bodySchema = z.object({ amountCents: z.number().int().min(100).max(10_000_000), key: z.string().uuid() });

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Enter a valid amount." }, { status: 400 });

  const result = await withdraw(createAdminClient(), user.id, parsed.data.amountCents, parsed.data.key);
  return NextResponse.json(result, { status: result.ok ? 200 : 400 });
}
