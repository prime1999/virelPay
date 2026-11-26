// app/api/wallet/payout-email/route.ts
// Saves the PayPal email withdrawals go to. Logged-in sellers only, and only from the
// Wallet tab: it is deliberately NOT an AI tool, because text written by buyers (names,
// notes) reaches the seller's assistant, and it must never be able to redirect payouts.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { setPayoutEmail } from "@/lib/wallet";

const bodySchema = z.object({ email: z.string().email().max(120) });

export async function PUT(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Enter a valid email address." }, { status: 400 });

  await setPayoutEmail(createAdminClient(), user.id, parsed.data.email);
  return NextResponse.json({ ok: true });
}
