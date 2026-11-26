// app/pay/[slug]/success/page.tsx
//
// What the buyer sees after paying. It shows exactly the after-payment steps
// the seller chose: receipt, ticket(s) with QR codes, access link, a thank-you
// message, a redirect button.
//
// PAYMENT PLANS: for a plan product this page also shows "payment 1 of 3" and a
// link to the plan page. The delivery steps (ticket, access link, message,
// redirect) appear only on the payment that triggers delivery: the final one by
// default, or the first if the seller chose that.
import { notFound } from "next/navigation";
import { Check, ExternalLink } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppUrl } from "@/lib/app-url";
import { loadPlanContext } from "@/lib/plans";
import { formatMoney, type ProductRow } from "@/lib/products";
import { PublicShell } from "@/components/pay/public-shell";
import { RevealGroup } from "@/components/brand/reveal-group";
import { Qr } from "@/components/pay/qr";
import { PrintButton } from "@/components/pay/print-button";

export default async function SuccessPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ order?: string }>;
}) {
  const { slug } = await params;
  const { order } = await searchParams;
  if (!order) notFound();

  const db = createAdminClient();
  const { data: payment } = await db.from("payments").select("*").eq("paypal_order_id", order).maybeSingle();
  if (!payment) notFound();

  const { data } = await db.from("structures").select("*").eq("id", payment.structure_id).single();
  const product = data as ProductRow;
  if (product.slug !== slug) notFound();

  const hasPlan = !!product.config?.payment_plan;
  const plan = hasPlan ? await loadPlanContext(db, payment.id) : null;

  // Not recorded yet? (The webhook can arrive a moment after the buyer.)
  if (payment.status !== "completed" || (hasPlan && !plan)) {
    return (
      <PublicShell>
        <div className="mx-auto max-w-md text-center">
          <h1 className="font-[family-name:var(--font-serif)] text-4xl text-white">Confirming your payment…</h1>
          <p className="mt-3 text-zinc-400">This usually takes a few seconds. Refresh this page in a moment.</p>
        </div>
      </PublicShell>
    );
  }

  const cfg = product.config ?? {};
  const steps = (cfg.after_payment ?? []).map((a) => a.type);
  const appUrl = getAppUrl();

  // Plan products only deliver on one payment (see the top of this file).
  const deliver = !plan || plan.isDelivery;
  const paidCents = plan ? plan.installments.filter((i) => i.status === "paid").reduce((sum, i) => sum + i.amount_cents, 0) : 0;

  const { data: tickets } =
    deliver && steps.includes("ticket")
      ? await db.from("tickets").select("code").eq("payment_id", payment.id).order("created_at")
      : { data: [] as { code: string }[] };

  return (
    <PublicShell>
      <RevealGroup className="mx-auto w-full max-w-2xl">
        <div data-reveal className="text-center print:hidden">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/30">
            <Check className="h-7 w-7" />
          </span>
          <h1 className="mt-5 font-[family-name:var(--font-serif)] text-4xl text-white md:text-5xl">
            {plan ? `Payment ${plan.current.seq} of ${plan.count} received` : "Payment confirmed"}
          </h1>
          <p className="mt-2 text-zinc-400">{plan && !deliver ? "Thank you. Here is where your plan stands." : "Thank you. Here's everything you need."}</p>
        </div>

        {/* payment plan progress */}
        {plan && (
          <div data-reveal className="mt-8 rounded-2xl bg-white/[0.04] p-5 ring-1 ring-white/[0.08] print:hidden">
            <div className="flex items-baseline justify-between">
              <p className="text-xl font-semibold text-white">{formatMoney(paidCents)}</p>
              <p className="text-sm text-zinc-400">of {formatMoney(plan.purchase.total_cents)} paid</p>
            </div>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-gradient-to-r from-[#4ade80] to-[#16a34a]" style={{ width: `${Math.min((paidCents / plan.purchase.total_cents) * 100, 100)}%` }} />
            </div>
            {plan.next ? (
              <p className="mt-3 text-sm text-zinc-300">
                Next: {plan.next.label}, {formatMoney(plan.next.amount_cents)}, due{" "}
                {new Date(plan.next.due_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}.
              </p>
            ) : (
              <p className="mt-3 text-sm text-emerald-300">Your plan is fully paid.</p>
            )}
            {!deliver && (
              <p className="mt-2 text-sm text-zinc-400">
                {plan.purchase.deliver_after === "final" ? "You will receive your purchase once the final payment is made." : ""}
              </p>
            )}
            <a href={`/plan/${plan.purchase.token}`} className="mt-4 inline-block text-sm font-medium text-emerald-300 underline underline-offset-4">
              View your payment plan{plan.next ? " or pay the next part" : ""}
            </a>
          </div>
        )}

        {deliver && steps.includes("show_message") && cfg.thank_you_message && (
          <p data-reveal className="mt-8 rounded-2xl bg-white/[0.04] p-5 text-zinc-200 ring-1 ring-white/[0.08] print:hidden">
            {cfg.thank_you_message}
          </p>
        )}

        {deliver && steps.includes("access_link") && cfg.access_url && (
          <div data-reveal className="mt-6 print:hidden">
            <a
              href={cfg.access_url}
              target="_blank"
              rel="noreferrer"
              className="flex h-12 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4ade80] to-[#16a34a] font-semibold text-[#052e16] transition-[filter] hover:brightness-110"
            >
              <ExternalLink className="h-4 w-4" /> Open your purchase
            </a>
          </div>
        )}

        {deliver && steps.includes("ticket") && tickets && tickets.length > 0 && (
          <div data-reveal className="mt-8 space-y-4 print:hidden">
            <h2 className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">Your tickets</h2>
            {tickets.map((t, i) => (
              <div key={t.code} className="flex items-center gap-5 rounded-2xl bg-white/[0.04] p-4 ring-1 ring-white/[0.08]">
                <Qr value={`${appUrl}/t/${t.code}`} size={96} />
                <div>
                  <p className="text-sm text-zinc-400">
                    Ticket {i + 1} of {tickets.length}
                  </p>
                  <p className="mt-0.5 font-mono text-lg tracking-widest text-white">{t.code}</p>
                  <a href={`/t/${t.code}`} className="mt-1 inline-block text-sm text-emerald-300 underline underline-offset-4">
                    Open ticket
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}

        {steps.includes("receipt") && (
          <div data-reveal className="mt-8">
            <div className="rounded-2xl bg-white p-6 text-zinc-900 print:rounded-none print:p-0">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs uppercase tracking-wider text-zinc-500">Receipt</p>
                  <p className="mt-1 font-mono text-sm">#{payment.id.slice(0, 8).toUpperCase()}</p>
                </div>
                <p className="text-sm text-zinc-500">{new Date(payment.completed_at ?? Date.now()).toLocaleDateString()}</p>
              </div>
              <div className="mt-6 flex items-start justify-between gap-4 border-t border-zinc-200 pt-4">
                <div>
                  <p className="font-medium">{product.title}</p>
                  <p className="text-sm text-zinc-500">
                    {plan ? `${plan.current.label} (payment ${plan.current.seq} of ${plan.count})` : `${payment.quantity} × ${formatMoney(product.price_cents)}`}
                  </p>
                </div>
                <p className="font-medium">{formatMoney(payment.amount_cents)}</p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-zinc-200 pt-4">
                <p className="text-sm text-zinc-500">Paid with PayPal{payment.payer_email ? ` · ${payment.payer_email}` : ""}</p>
                <p className="text-lg font-semibold">{formatMoney(payment.amount_cents)}</p>
              </div>
            </div>
            <div className="mt-4 text-center">
              <PrintButton />
            </div>
          </div>
        )}

        {deliver && steps.includes("redirect") && cfg.redirect_url && (
          <div data-reveal className="mt-6 text-center print:hidden">
            <a href={cfg.redirect_url} className="text-sm text-emerald-300 underline underline-offset-4">
              Continue to the seller&apos;s page
            </a>
          </div>
        )}
      </RevealGroup>
    </PublicShell>
  );
}
