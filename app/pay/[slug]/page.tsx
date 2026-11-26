// app/pay/[slug]/page.tsx
//
// The page a BUYER opens from the seller's payment link. Public (no login).
// It shows what they are paying for, what they'll get and what to expect after
// paying, then the checkout card.
import { notFound } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { ACTION_INFO, KIND_LABELS, describeWhen, formatMoney, type ProductRow } from "@/lib/products";
import { PublicShell } from "@/components/pay/public-shell";
import { RevealGroup } from "@/components/brand/reveal-group";
import { PayForm } from "@/components/pay/pay-form";

// What the buyer receives, in buyer-friendly words.
const BUYER_PROMISE: Record<string, string> = {
  ticket: "Your ticket with a QR code",
  receipt: "A printable receipt",
  access_link: "Instant access to your purchase",
  show_message: "A message from the seller",
  redirect: "A link to the seller's page",
};

export default async function PayPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ canceled?: string; failed?: string }>;
}) {
  const { slug } = await params;
  const { canceled, failed } = await searchParams;

  // Public page, so we read with the service role and look up by slug.
  const db = createAdminClient();
  const { data } = await db.from("structures").select("*").eq("slug", slug).maybeSingle();
  const product = data as ProductRow | null;
  if (!product || product.status === "draft") notFound();

  const cfg = product.config ?? {};
  const left = product.capacity ? Math.max(product.capacity - product.sold_count, 0) : null;
  const unavailable = product.status !== "live" || left === 0;
  const plan = cfg.payment_plan; // set when the buyer can pay in parts

  return (
    <PublicShell>
      <RevealGroup className="grid items-start gap-8 md:grid-cols-5 md:gap-12">
        {/* left: what you're buying */}
        <div className="md:col-span-3">
          <p data-reveal className="font-mono text-[11px] font-medium uppercase tracking-wider text-emerald-300">
            {KIND_LABELS[product.kind]}
          </p>
          <h1
            data-reveal
            className="mt-3 text-balance font-[family-name:var(--font-serif)] text-4xl leading-[1.1] text-white md:text-6xl"
          >
            {product.title}
          </h1>
          {cfg.description && (
            <p data-reveal className="mt-5 max-w-xl text-lg leading-relaxed text-zinc-300">
              {cfg.description}
            </p>
          )}

          {(cfg.event_date || cfg.venue) && (
            <div data-reveal className="mt-6 flex flex-wrap gap-x-8 gap-y-2 text-sm">
              {cfg.event_date && (
                <p>
                  <span className="text-zinc-500">When </span>
                  <span className="text-zinc-200">{cfg.event_date}</span>
                </p>
              )}
              {cfg.venue && (
                <p>
                  <span className="text-zinc-500">Where </span>
                  <span className="text-zinc-200">{cfg.venue}</span>
                </p>
              )}
            </div>
          )}

          <div data-reveal className="mt-8 space-y-6 border-t border-white/[0.06] pt-6">
            {plan && (
              <div>
                <h2 className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">How you&apos;ll pay</h2>
                <ul className="mt-3 space-y-2">
                  {plan.parts.map((part, i) => (
                    <li key={i} className="flex items-center justify-between rounded-xl bg-white/[0.04] px-4 py-3 ring-1 ring-white/[0.08]">
                      <span>
                        <span className="text-zinc-200">{part.label}</span>
                        <span className="block text-xs text-zinc-500">{describeWhen(part, i)}</span>
                      </span>
                      <span className="font-semibold text-white">{formatMoney(part.cents)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-zinc-500">
                  {plan.deliverAfter === "final"
                    ? "You receive your purchase once the final payment is made."
                    : "You receive your purchase right after the first payment."}{" "}
                  No interest or fees. We&apos;ll email you before each payment is due.
                </p>
              </div>
            )}
            {cfg.what_you_get && (
              <div>
                <h2 className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">What you get</h2>
                <p className="mt-2 text-zinc-200">{cfg.what_you_get}</p>
              </div>
            )}
            <div>
              <h2 className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">After you pay</h2>
              {cfg.what_happens_next && <p className="mt-2 text-zinc-200">{cfg.what_happens_next}</p>}
              <ul className="mt-3 space-y-2">
                {(cfg.after_payment ?? [])
                  .filter((a) => BUYER_PROMISE[a.type])
                  .map((a) => (
                    <li key={a.type} className="flex items-center gap-2.5 text-sm text-zinc-300">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      {BUYER_PROMISE[a.type] ?? ACTION_INFO[a.type].title}
                    </li>
                  ))}
              </ul>
            </div>
          </div>
        </div>

        {/* right: checkout card */}
        <div data-reveal className="md:col-span-2 md:sticky md:top-8">
          <div className="rounded-3xl border border-white/10 bg-[#101612]/90 p-6 shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)] backdrop-blur">
            <p className="text-sm text-zinc-400">{plan ? "Pay today" : "Price"}</p>
            <p className="mt-1 text-4xl font-semibold tracking-tight text-white">
              {formatMoney(plan ? plan.parts[0].cents : product.price_cents)}
              {!plan && product.kind === "ticket" && <span className="ml-1.5 text-base font-normal text-zinc-500">each</span>}
            </p>
            {plan && (
              <p className="mt-1 text-sm text-zinc-500">
                Total {formatMoney(product.price_cents)} in {plan.parts.length} payments
              </p>
            )}
            {left !== null && left > 0 && left <= 10 && <p className="mt-1 text-sm text-amber-300">Only {left} left</p>}

            {canceled && <Notice>You cancelled the payment. You haven't been charged.</Notice>}
            {failed && <Notice>We couldn't complete your payment. You haven't been charged. Please try again.</Notice>}

            <div className="mt-6">
              {unavailable ? (
                <p className="rounded-xl bg-white/[0.05] px-4 py-3 text-sm text-zinc-300">
                  {left === 0 ? "Sold out." : "This page isn't taking payments right now."}
                </p>
              ) : (
                <PayForm
                  slug={product.slug}
                  priceCents={plan ? plan.parts[0].cents : product.price_cents}
                  isTicket={!plan && product.kind === "ticket"}
                  totalLabel={plan ? "Due today" : "Total"}
                  maxQuantity={Math.min(left ?? 20, 20)}
                />
              )}
            </div>
          </div>
        </div>
      </RevealGroup>
    </PublicShell>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 rounded-xl bg-amber-400/10 px-3 py-2.5 text-sm text-amber-200 ring-1 ring-amber-400/20">{children}</p>;
}
