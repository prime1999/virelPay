// app/api/settings/route.ts
//
// Reads and changes the seller's notification switches. The same switches can be
// changed in chat (the update_settings tool). Uses the seller's own login, so
// row-level security means they can only touch their own row.
import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

const patchSchema = z.object({ notifyFailures: z.boolean().optional(), notifySales: z.boolean().optional(), autoRemind: z.boolean().optional() });

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data } = await supabase.from("sellers").select("notify_failures, notify_sales, auto_remind_installments").eq("id", user.id).maybeSingle();
  return NextResponse.json({
    notifyFailures: data?.notify_failures ?? true,
    notifySales: data?.notify_sales ?? true,
    autoRemind: data?.auto_remind_installments ?? true,
  });
}

export async function PATCH(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const patch: Record<string, boolean> = {};
  if (parsed.data.notifyFailures !== undefined) patch.notify_failures = parsed.data.notifyFailures;
  if (parsed.data.notifySales !== undefined) patch.notify_sales = parsed.data.notifySales;
  if (parsed.data.autoRemind !== undefined) patch.auto_remind_installments = parsed.data.autoRemind;
  if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to change" }, { status: 400 });

  // Sellers have no direct write permission in the database, so this server route
  // applies the change with the admin client, to THIS user's row only.
  await createAdminClient().from("sellers").update(patch).eq("id", user.id);

  return NextResponse.json({ ok: true });
}
