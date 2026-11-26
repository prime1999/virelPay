// lib/supabase/admin.ts
//
// A Supabase client that uses the SERVICE ROLE key. It bypasses row-level
// security, so it can write payments, tickets and ledger rows.
//
// Rules for using it:
//   * Only import this in server code (API routes, server components, tools).
//     The "server-only" import makes the build fail if a client component
//     ever imports it by mistake.
//   * Always filter by the logged-in seller (or by a public slug) yourself,
//     because the database will not do it for you.
import "server-only";
import { createClient } from "@supabase/supabase-js";

export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in your environment.",
    );
  }
  return createClient(url, key, {
    // This client never logs anyone in, so don't store sessions.
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
