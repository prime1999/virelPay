// app/api/fulfillment/sweep/route.ts
//
// A scheduled safety net. Each run:
//   1. finds paid orders whose steps are still "pending" (for example because a
//      serverless function was cut off) and runs them
//   2. emails buyers whose next installment is coming up or overdue (payment plans)
//
// It is PUBLIC in the proxy (a scheduler can't log in), so it is protected by a
// secret instead: the caller must send  Authorization: Bearer <CRON_SECRET>.
// Vercel Cron does this automatically when a CRON_SECRET environment variable
// is set. You can also call it by hand:
//   curl -H "Authorization: Bearer $CRON_SECRET" https://your-site/api/fulfillment/sweep
import { NextResponse } from "next/server";
import { sweepFulfillments } from "@/lib/fulfillment";
import { runPlanReminders } from "@/lib/plans";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  // No secret configured means the route stays closed.
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const fulfillment = await sweepFulfillments();
  const reminders = await runPlanReminders(createAdminClient()); // respects each seller's automatic-reminder switch
  return NextResponse.json({ fulfillment, reminders });
}
