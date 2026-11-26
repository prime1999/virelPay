// app/o/[token]/page.tsx
//
// The buyer's private order page (the address holds a long random token, and is in
// their confirmation email). Shows the order, how it is going, and the delivery or
// pickup details. Public, no login. The seller moves the order along (confirmed,
// ready or out for delivery, completed) and the buyer is emailed at each step.
import { notFound } from "next/navigation";
import { Check, MapPin, Store } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatMoney } from "@/lib/products";
import { cn } from "@/lib/utils";
import { btnGlass3d, glass, glassStrong } from "@/lib/glass";
import { ORDER_FLOW, ORDER_STATUS_LABEL, type OrderStatus } from "@/lib/shop-types";
import { ShopShell } from "@/components/shop/shop-shell";
import { RevealGroup } from "@/components/brand/reveal-group";
import { Logo } from "@/components/brand/logo";

export const metadata = { title: "Your order" };

export default async function OrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{32}$/.test(token)) notFound();

  const db = createAdminClient();
  const { data: order } = await db.from("shop_orders").select("*").eq("token", token).maybeSingle();
  if (!order) notFound();

  const [{ data: items }, { data: seller }] = await Promise.all([
    db.from("shop_order_items").select("name, unit_price_cents, quantity").eq("order_id", order.id),
    db.from("sellers").select("business_name, shop_name, shop_slug, shop_note").eq("id", order.seller_id).single(),
  ]);

  const status = order.status as OrderStatus;
  const flow = ORDER_FLOW[order.fulfillment as "pickup" | "delivery"];
  const current = flow.indexOf(status);
  const unpaid = status === "awaiting_payment" || status === "expired" || status === "failed" || status === "canceled";
  const ref = order.id.slice(0, 8).toUpperCase();
  const business = seller?.shop_name ?? seller?.business_name ?? "the shop";

  return (
    <ShopShell>
      <RevealGroup className="mx-auto w-full max-w-xl px-4 py-8 md:py-12">
        <div data-reveal className="flex items-center justify-between">
          <Logo />
          <span className="text-xs text-zinc-500">Order #{ref}</span>
        </div>

        <h1 data-reveal className="mt-8 text-balance text-3xl font-semibold tracking-tight text-white md:text-4xl">
          {unpaid ? ORDER_STATUS_LABEL[status] : "Thank you for your order"}
        </h1>
        <p data-reveal className="mt-2 text-zinc-400">
          {unpaid ? "This order hasn't been paid." : `${business} has your order.`}
        </p>

        {/* progress */}
        {!unpaid && (
          <ol data-reveal className={cn(glassStrong, "mt-7 flex items-start justify-between gap-1 rounded-2xl p-4")}>
            {flow.map((step, i) => {
              const done = i <= current;
              return (
                <li key={step} className="flex flex-1 flex-col items-center gap-2 text-center">
                  <span
                    className={cn(
                      "grid h-7 w-7 place-items-center rounded-full border text-xs",
                      done ? "border-emerald-300/40 bg-gradient-to-b from-[#a7f3c0] to-[#15a34a] text-[#03240f] shadow-[0_0_14px_rgba(52,211,153,0.5)]" : "border-white/10 bg-white/[0.04] text-zinc-600",
                    )}
                  >
                    {done ? <Check className="h-3.5 w-3.5" /> : i + 1}
                  </span>
                  <span className={cn("text-[11px] leading-tight", done ? "text-zinc-100" : "text-zinc-600")}>{step === "paid" ? "Paid" : ORDER_STATUS_LABEL[step]}</span>
                </li>
              );
            })}
          </ol>
        )}

        {/* items */}
        <div data-reveal className={cn(glass, "mt-5 rounded-2xl p-4")}>
          <ul className="divide-y divide-white/[0.06]">
            {(items ?? []).map((it: any, i: number) => (
              <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-zinc-200">
                  {it.quantity} × {it.name}
                </span>
                <span className="text-zinc-100">{formatMoney(it.unit_price_cents * it.quantity)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 space-y-1 border-t border-white/[0.08] pt-3 text-sm">
            {order.delivery_fee_cents > 0 && (
              <div className="flex justify-between text-zinc-400">
                <span>Delivery{order.delivery_zone ? ` (${order.delivery_zone})` : ""}</span>
                <span>{formatMoney(order.delivery_fee_cents)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-semibold text-white">
              <span>Total</span>
              <span>{formatMoney(order.total_cents)}</span>
            </div>
          </div>
        </div>

        {/* how it reaches them */}
        <div data-reveal className={cn(glass, "mt-4 flex items-start gap-3 rounded-2xl p-4 text-sm")}>
          {order.fulfillment === "delivery" ? <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" /> : <Store className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />}
          <div className="min-w-0">
            <p className="font-medium text-white">{order.fulfillment === "delivery" ? "Delivery" : "Pickup"}</p>
            {order.fulfillment === "delivery" && <p className="mt-0.5 text-zinc-400">{order.delivery_address}</p>}
            {seller?.shop_note && <p className="mt-1.5 text-zinc-500">{seller.shop_note}</p>}
          </div>
        </div>

        <p data-reveal className="mt-5 text-center text-xs text-zinc-500">
          We&apos;ll email you at {order.buyer_email} as your order moves along. Questions? Reply to your order email.
        </p>

        {seller?.shop_slug && (
          <div data-reveal className="mt-6 text-center">
            <a href={`/s/${seller.shop_slug}`} className={cn(btnGlass3d, "inline-flex h-9 items-center rounded-full px-4 text-[13px]")}>
              Back to the shop
            </a>
          </div>
        )}
      </RevealGroup>
    </ShopShell>
  );
}
