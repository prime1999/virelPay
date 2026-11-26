// app/app/layout.tsx
//
// Wraps every seller screen. Runs on the server: checks the login, loads the
// seller's name and their chat list, then hands them to the client-side shell.
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { serif } from "@/lib/fonts";
import { AppShell, type SessionItem } from "@/components/app/app-shell";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();

  // The proxy already blocks logged-out visitors; this is a second check.
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/auth/login");

  // These two reads use the seller's own login, so row-level security
  // guarantees they only ever see their own rows.
  const { data: seller } = await supabase
    .from("sellers")
    .select("business_name")
    .eq("id", user.id)
    .maybeSingle();

  const { data: rows } = await supabase
    .from("chat_sessions")
    .select("id, title, structures(status)")
    .order("updated_at", { ascending: false })
    .limit(50);

  const sessions: SessionItem[] = (rows ?? []).map((r: any) => {
    const product = Array.isArray(r.structures) ? r.structures[0] : r.structures;
    return { id: r.id, title: r.title, status: product?.status ?? null };
  });

  return (
    <div className={serif.variable}>
      <AppShell businessName={seller?.business_name ?? "My business"} email={user.email ?? ""} sessions={sessions}>
        {children}
      </AppShell>
    </div>
  );
}
