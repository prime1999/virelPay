// lib/activity.ts
//
// The seller's ACTIVITY HISTORY (the "Activity" tab): a plain-language log of what
// happened in their business, whether Virel did it or they asked for it.
//
//   money      payments, installments, withdrawals           (SQL functions write these)
//   orders     shop orders paid and moved along
//   emails     emails sent or failed
//   changes    the seller creating or editing products, items, the shop, settings
//   problems   failed payments and deliveries, warnings
//
// Most "changes" entries are written by calling logActivity() from the AI tools
// (lib/ai/tools.ts, lib/shop-tools.ts). The tab groups and filters by `kind`
// (see components/app/activity-tab.tsx, which has the list of kinds and their icons).
//
// logActivity() never throws: a failed log line must never break the real action.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type ActivityEntry = {
  sellerId: string;
  structureId?: string | null;
  kind: string;
  message: string;
  meta?: Record<string, unknown>;
};

export async function logActivity(db: SupabaseClient, e: ActivityEntry) {
  try {
    await db.from("activity_log").insert({
      seller_id: e.sellerId,
      structure_id: e.structureId ?? null,
      kind: e.kind,
      message: e.message.slice(0, 300),
      meta: e.meta ?? null,
    });
  } catch (err) {
    console.error("logActivity failed:", err);
  }
}
