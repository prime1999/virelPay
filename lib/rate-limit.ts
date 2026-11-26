// lib/rate-limit.ts
//
// A simple rate limiter for PUBLIC endpoints (the buyer chat spends AI quota, so
// anyone on the internet must not be able to call it endlessly). The counting
// happens in the database (SQL function hit_rate_limit), so it works across all
// the serverless instances, not just one.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/** true = allowed, false = over the limit. Example: allow(db, "shopchat:ip:1.2.3.4", 60, 3600) */
export async function allow(db: SupabaseClient, key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await db.rpc("hit_rate_limit", { p_key: key, p_limit: limit, p_window_seconds: windowSeconds });
  if (error) {
    // If the limiter itself breaks, don't take the shop down; log it loudly instead.
    console.error("rate limiter failed:", error.message);
    return true;
  }
  return data === true;
}

/** The caller's IP address (behind Vercel's proxy it is the first value of x-forwarded-for). */
export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}
