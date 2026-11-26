// app/api/plans/remind/route.ts
//
// The "Remind" button in the panel. Logged-in sellers only; only their own plans
// can be reminded (runPlanReminders is limited to this seller's id). Because the
// seller asked, it ignores the 2-day spacing and their automatic-reminder switch.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runPlanReminders } from "@/lib/plans";

export const maxDuration = 30;

const bodySchema = z.object({ planRef: z.string().min(4).max(40) });

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const result = await runPlanReminders(createAdminClient(), { sellerId: user.id, planRef: parsed.data.planRef, force: true });
  return NextResponse.json(result);
}
