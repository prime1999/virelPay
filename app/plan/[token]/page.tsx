// app/plan/[token]/page.tsx
//
// The buyer's private page for a payment plan (deposit or installments). The
// address contains a long random token, which works like a private key: only
// the buyer has it (it is in their emails). It shows:
//   * how much is paid and what is left
//   * every part, with its due date and whether it is paid or overdue
//   * a "Pay now" button for the next part
//   * once the plan unlocks delivery: the access link, message and redirect
import { notFound } from "next/navigation";
import { Check, ExternalLink } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadPlanByToken } from "@/lib/plans";
import { formatMoney } from "@/lib/products";
import { PublicShell } from "@/components/pay/public-shell";
import { RevealGroup } from "@/components/brand/reveal-group";
import { PayInstallmentButton } from "@/components/pay/pay-installment-button";

const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function PlanPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ canceled?: string; failed?: string }>;
}) {
  const { token } = await params;
  const { canceled, failed } = await searchParams;
  if (!/^[0-9a-f]{32}$/.test(token)) notFound();

  const db = createAdminClient();
  const plan = await loadPlanByToken(db, token);
  if (!plan) notFound();

  const { purchase, installments, product, seller, paidCents, nextPending, delivered } = plan;
  const cfg = product.config ?? {};
  const steps = (cfg.after_payment ?? []).map((a) => a.type);
  const pct = Math.min((paidCents / purchase.total_cents) * 100, 100);
  const complete = purchase.status === "completed";
  const now = Date.now();

  return (
    <PublicShell>
      <RevealGroup className="mx-auto w-full max-w-xl">
        <p data-reveal className="font-mono text-[11px] font-medium uppercase tracking-wider text-emerald-300">
          Payment plan
        </p>
        <h1 data-reveal className="mt-3 text-balance font-[family-name:var(--font-serif)] text-4xl leading-tight text-white md:text-5xl">
          {product.title}
        </h1>
        <p data-reveal className="mt-2 text-zinc-400">with {seller?.business_name ?? "the seller"}</p>

        {/* progress */}
        <div data-reveal className="mt-8 rounded-2xl bg-white/[0.04] p-5 ring-1 ring-white/[0.08]">
          <div className="flex items-baseline justify-between">
            <p className="text-2xl font-semibold text-white">{formatMoney(paidCents)}</p>
            <p className="text-sm text-zinc-400">of {formatMoney(purchase.total_cents)} paid</p>
          </div>
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-[#4ade80] to-[#16a34a]" style={{ width: `${pct}%` }} />
          </div>
          {complete && (
            <p className="mt-3 flex items-center gap-2 text-sm text-emerald-300">
              <Check className="h-4 w-4" /> Fully paid. Thank you!
            </p>
          )}
        </div>

        {/* schedule */}
        <ul data-reveal className="mt-4 space-y-2">
          {installments.map((i) => {
            const overdue = i.status === "pending" && new Date(i.due_at).getTime() < now;
            return (
              <li key={i.id} className="flex items-center justify-between rounded-xl bg-white/[0.03] px-4 py-3 ring-1 ring-white/[0.06]">
                <span>
                  <span className="text-zinc-200">{i.label}</span>
                  <span className={`block text-xs ${overdue ? "text-red-300" : "text-zinc-500"}`}>
                    {i.status === "paid" ? `Paid ${i.paid_at ? date(i.paid_at) : ""}` : overdue ? `Overdue since ${date(i.due_at)}` : `Due ${date(i.due_at)}`}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="font-semibold text-white">{formatMoney(i.amount_cents)}</span>
                  {i.status === "paid" && <Check className="h-4 w-4 text-emerald-400" />}
                </span>
              </li>
            );
          })}
        </ul>

        {canceled && <Notice>You cancelled that payment. You haven&apos;t been charged.</Notice>}
        {failed && <Notice>We couldn&apos;t complete that payment. You haven&apos;t been charged. Please try again.</Notice>}

        {/* pay the next part */}
        {purchase.status === "active" && nextPending && (
          <div data-reveal className="mt-6">
            <PayInstallmentButton token={purchase.token} label={`Pay ${formatMoney(nextPending.amount_cents)} now`} />
            <p className="mt-2 text-center text-xs text-zinc-500">
              {nextPending.label}, due {date(nextPending.due_at)}
            </p>
          </div>
        )}

        {/* what they get */}
        <div data-reveal className="mt-8 border-t border-white/[0.06] pt-6">
          {delivered ? (
            <div className="space-y-4">
              <h2 className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">Your purchase</h2>
              {steps.includes("show_message") && cfg.thank_you_message && <p className="text-zinc-200">{cfg.thank_you_message}</p>}
              {steps.includes("access_link") && cfg.access_url && (
                <a
                  href={cfg.access_url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-12 items-center justify-center gap-2 rounded-xl bg-white/10 font-semibold text-white transition-colors hover:bg-white/15"
                >
                  <ExternalLink className="h-4 w-4" /> Open your purchase
                </a>
              )}
              {steps.includes("redirect") && cfg.redirect_url && (
                <a href={cfg.redirect_url} className="inline-block text-sm text-emerald-300 underline underline-offset-4">
                  Continue to the seller&apos;s page
                </a>
              )}
            </div>
          ) : (
            <p className="text-sm text-zinc-400">
              {purchase.deliver_after === "final"
                ? "You will receive your purchase as soon as your final payment is made."
                : "Your purchase unlocks after your first payment."}
            </p>
          )}
        </div>
      </RevealGroup>
    </PublicShell>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 rounded-xl bg-amber-400/10 px-3 py-2.5 text-sm text-amber-200 ring-1 ring-amber-400/20">{children}</p>;
}
