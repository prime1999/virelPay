// app/t/[code]/page.tsx
//
// A single ticket. Public: anyone who scans the QR code sees whether the
// ticket is valid. (Marking a ticket as used at the door is a seller action,
// see the README "next steps".)
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppUrl } from "@/lib/app-url";
import type { ProductRow } from "@/lib/products";
import { PublicShell } from "@/components/pay/public-shell";
import { Qr } from "@/components/pay/qr";

export default async function TicketPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;

  const db = createAdminClient();
  const { data: ticket } = await db.from("tickets").select("*").eq("code", code.toUpperCase()).maybeSingle();
  if (!ticket) notFound();

  const { data } = await db.from("structures").select("*").eq("id", ticket.structure_id).single();
  const event = data as ProductRow;

  const badge =
    ticket.status === "valid"
      ? "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30"
      : ticket.status === "used"
        ? "bg-amber-400/15 text-amber-300 ring-amber-400/30"
        : "bg-red-400/15 text-red-300 ring-red-400/30";

  return (
    <PublicShell>
      <div className="mx-auto w-full max-w-sm overflow-hidden rounded-3xl border border-white/10 bg-[#101612]">
        <div className="p-6 text-center">
          <p className="font-mono text-[11px] uppercase tracking-wider text-emerald-300">Ticket</p>
          <h1 className="mt-2 font-[family-name:var(--font-serif)] text-3xl text-white">{event.title}</h1>
          {event.config?.event_date && <p className="mt-2 text-sm text-zinc-300">{event.config.event_date}</p>}
          {event.config?.venue && <p className="text-sm text-zinc-400">{event.config.venue}</p>}
        </div>
        <div className="border-t border-dashed border-white/15 p-6 text-center">
          <Qr value={`${getAppUrl()}/t/${ticket.code}`} size={160} />
          <p className="mt-4 font-mono text-lg tracking-widest text-white">{ticket.code}</p>
          <span className={`mt-3 inline-block rounded-full px-3 py-1 text-xs font-medium capitalize ring-1 ${badge}`}>
            {ticket.status}
          </span>
        </div>
      </div>
    </PublicShell>
  );
}
