// app/api/wallet/route.ts
// GET the logged-in seller's wallet: available, pending (and when it unlocks),
// withdrawal history and payout email. See lib/wallet.ts.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getWallet } from "@/lib/wallet";

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  return NextResponse.json(await getWallet(createAdminClient(), user.id));
}
