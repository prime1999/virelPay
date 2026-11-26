// app/api/email/test/route.ts
//
// A quick check that email works. Logged-in sellers only, and it ONLY sends
// to the seller's own login email, so it can't be used to email strangers.
//
// Try it from the browser console while logged in:
//   fetch("/api/email/test", { method: "POST" }).then(r => r.json()).then(console.log)
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sendEmail, emailProvider } from "@/lib/email";
import { testEmail } from "@/lib/email-templates";
import { getAppUrl } from "@/lib/app-url";

export async function POST(req: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { html, text } = testEmail(getAppUrl(req));

  // Awaited on purpose: on Vercel the function may be paused once it responds.
  const result = await sendEmail({
    to: user.email,
    subject: "Virel email test",
    html,
    text,
    fromName: "Virel",
  });

  return NextResponse.json({ to: user.email, provider: emailProvider(), ...result }, { status: result.ok ? 200 : 502 });
}
