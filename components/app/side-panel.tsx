// components/app/side-panel.tsx
//
// The right-hand panel for the current chat's product. Three tabs:
//   Page      status, payment link + QR code, sales, what happens after payment,
//             and the seller's notification switches
//   Orders    BUSINESS-WIDE: "Needs attention", payment plans (with a Remind button),
//             shop orders (with a next-step button) and product orders (with the state of
//             each delivery step and a Retry button)
//   Shop      the seller's shop (everyday goods): link, catalog, and open orders with a
//             one-click "next step" button
//   Wallet    what can be withdrawn now, what is unlocking (24 hours after each payment),
//             and the Withdraw button (components/app/wallet-tab.tsx)
//   Activity  the seller's history: what they did, what Virel did, emails and money
//             (components/app/activity-tab.tsx)
//
// It reloads when the AI finishes an answer (panelVersion) and every 15 seconds,
// so a sale made by a buyer shows up without refreshing.
// Built with shadcn/ui (Tabs, Switch, Badge, Button, Skeleton, ScrollArea).
"use client";

import { useCallback, useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AlertTriangle, Bell, Check, CheckCircle2, ExternalLink, RotateCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ACTION_INFO, ACTIONS, KIND_LABELS, formatMoney, type ProductView } from "@/lib/products";
import type { AttentionItem, OrderView, PlanView } from "@/lib/ops-types";
import { CopyButton, OrderRow, PlanRow, StatusBadge } from "@/components/app/tool-cards";
import { ShopTab } from "@/components/app/shop-tab";
import { ShopOrderRow } from "@/components/app/shop-cards";
import { ActivityTab } from "@/components/app/activity-tab";
import { WalletTab } from "@/components/app/wallet-tab";
import type { ShopPanelData } from "@/lib/shop-types";
import { useAppShell } from "@/components/app/app-shell";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type PanelData = {
  product: ProductView | null;
  stats: { orders: number; units: number; revenueCents: number } | null;
  orders: OrderView[];
  plans: PlanView[];
  shop: ShopPanelData;
  activity: { id: number; kind: string; message: string; created_at: string }[];
  attention: AttentionItem[];
  settings: { notifyFailures: boolean; notifySales: boolean; autoRemind: boolean };
};

const tabTrigger =
  "rounded-none border-0 border-b-2 border-transparent bg-transparent px-2.5 pb-2.5 pt-1 font-mono text-[11px] uppercase tracking-wider text-zinc-500 shadow-none transition-colors hover:text-zinc-300 data-[state=active]:border-emerald-400 data-[state=active]:bg-transparent data-[state=active]:text-white data-[state=active]:shadow-none";

export function SidePanel({ sessionId, onClose }: { sessionId: string; onClose?: () => void }) {
  const { panelVersion } = useAppShell();
  const [data, setData] = useState<PanelData | null>(null);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/panel/${sessionId}`, { cache: "no-store" });
      if (res.ok) setData(await res.json());
    } catch {
      /* offline or signed out: keep what we have */
    }
  }, [sessionId]);

  // Load now, whenever panelVersion changes (after each AI answer), and every 15s.
  useEffect(() => {
    load();
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [load, panelVersion]);

  // "Retry" on an order or an attention item.
  async function retry(orderRef: string) {
    setRetrying(orderRef);
    setMessage(null);
    try {
      const res = await fetch("/api/fulfillment/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderRef }),
      });
      const json = await res.json();
      setMessage(res.ok && json.ok ? `Order ${orderRef}: everything delivered.` : `Order ${orderRef}: ${json.steps?.find((s: any) => s.status === "failed")?.error ?? json.error ?? "still failing."}`);
    } catch {
      setMessage("Could not retry. Check your connection.");
    }
    setRetrying(null);
    load();
  }

  // "Remind" on a payment plan: emails the buyer a payment reminder now.
  async function remind(planRef: string) {
    setRetrying(planRef);
    setMessage(null);
    try {
      const res = await fetch("/api/plans/remind", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planRef }),
      });
      const json = await res.json();
      setMessage(
        !res.ok
          ? json.error ?? "Could not send the reminder."
          : json.failed?.length
            ? `Plan ${planRef}: ${json.failed[0].error}`
            : json.sent > 0
              ? `Reminder sent for plan ${planRef}.`
              : `Plan ${planRef}: nothing is due yet, so no reminder was sent.`,
      );
    } catch {
      setMessage("Could not send the reminder. Check your connection.");
    }
    setRetrying(null);
    load();
  }

  // Moves a shop order to its next step (confirmed, ready or out for delivery, completed) and emails the buyer.
  async function advance(orderRef: string, to: string) {
    setRetrying(orderRef);
    setMessage(null);
    try {
      const res = await fetch("/api/shop/orders/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderRef, status: to }),
      });
      const json = await res.json();
      setMessage(
        res.ok && json.ok
          ? `Order ${orderRef} updated.${json.emailed === false ? " The email to the buyer could not be sent." : " The buyer was emailed."}`
          : json.error ?? "Could not update the order.",
      );
    } catch {
      setMessage("Could not update the order. Check your connection.");
    }
    setRetrying(null);
    load();
  }

  // The notification switches.
  async function setSwitch(key: "notifyFailures" | "notifySales" | "autoRemind", value: boolean) {
    setData((d) => (d ? { ...d, settings: { ...d.settings, [key]: value } } : d)); // update the screen at once
    await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value }) });
  }

  const attentionCount = data?.attention.length ?? 0;
  const shopNew = data?.shop?.orders.filter((o) => o.status === "paid").length ?? 0; // paid shop orders waiting for the seller

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
        <h2 className="text-sm font-semibold text-white">Payment page</h2>
        {onClose && (
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label="Close panel" className="h-8 w-8 text-zinc-400 hover:bg-white/10 hover:text-white xl:hidden">
            <X className="h-4 w-4" />
          </Button>
        )}
      </div>

      <Tabs defaultValue="page" className="flex min-h-0 flex-1 flex-col gap-0">
        <TabsList className="h-auto w-full justify-start gap-0 rounded-none border-b border-white/[0.06] bg-transparent px-4 py-0">
          <TabsTrigger value="page" className={tabTrigger}>
            Page
          </TabsTrigger>
          <TabsTrigger value="orders" className={tabTrigger}>
            Orders
            {attentionCount > 0 && <span className="ml-1.5 rounded-full bg-red-500/90 px-1.5 py-px text-[10px] font-semibold text-white">{attentionCount}</span>}
          </TabsTrigger>
          <TabsTrigger value="shop" className={tabTrigger}>
            Shop
            {shopNew > 0 && <span className="ml-1.5 rounded-full bg-emerald-400 px-1.5 py-px text-[10px] font-semibold text-[#03240f]">{shopNew}</span>}
          </TabsTrigger>
          <TabsTrigger value="wallet" className={tabTrigger}>
            Wallet
          </TabsTrigger>
          <TabsTrigger value="activity" className={tabTrigger}>
            Activity
          </TabsTrigger>
        </TabsList>

        <ScrollArea className="min-h-0 flex-1">
          <div className="p-4">
            {!data ? (
              <div className="space-y-3">
                <Skeleton className="h-5 w-2/3 bg-white/[0.06]" />
                <Skeleton className="h-24 bg-white/[0.04]" />
                <Skeleton className="h-16 bg-white/[0.04]" />
              </div>
            ) : (
              <>
                <TabsContent value="page" className="mt-0">
                  <PageTab data={data} onSwitch={setSwitch} />
                </TabsContent>

                <TabsContent value="orders" className="mt-0 space-y-5">
                  <AttentionList items={data.attention} retrying={retrying} onRetry={retry} onRemind={remind} />
                  {message && <p className="rounded-lg bg-white/[0.05] px-3 py-2 text-xs text-zinc-300">{message}</p>}
                  <PlansList plans={data.plans ?? []} onRemind={remind} />
                  <ShopOrdersList orders={data.shop?.orders ?? []} advancing={retrying} onAdvance={advance} />
                  <OrdersList orders={data.orders} onRetry={retry} />
                </TabsContent>

                <TabsContent value="shop" className="mt-0">
                  {message && <p className="mb-4 rounded-lg bg-white/[0.05] px-3 py-2 text-xs text-zinc-300">{message}</p>}
                  <ShopTab shop={data.shop} advancing={retrying} onAdvance={advance} />
                </TabsContent>

                <TabsContent value="wallet" className="mt-0">
                  <WalletTab />
                </TabsContent>

                <TabsContent value="activity" className="mt-0">
                  <ActivityTab activity={data.activity} />
                </TabsContent>
              </>
            )}
          </div>
        </ScrollArea>
      </Tabs>
    </div>
  );
}

// ---------------------------------------------------------------------
// Page tab
// ---------------------------------------------------------------------
function PageTab({ data, onSwitch }: { data: PanelData; onSwitch: (key: "notifyFailures" | "notifySales" | "autoRemind", value: boolean) => void }) {
  const { product, stats } = data;
  const soldPct = product?.capacity ? Math.min((product.soldCount / product.capacity) * 100, 100) : 0;

  return (
    <div className="space-y-6">
      {!product ? (
        <div className="rounded-2xl border border-dashed border-white/10 p-5 text-center">
          <p className="text-sm font-medium text-white">Nothing here yet</p>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">Tell Virel what you sell. Your payment link, QR code and sales show up here.</p>
        </div>
      ) : (
        <>
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] font-medium uppercase tracking-wider text-emerald-300/80">{KIND_LABELS[product.kind]}</p>
                <h3 className="mt-0.5 truncate text-base font-semibold text-white">{product.title}</h3>
              </div>
              <StatusBadge status={product.status} />
            </div>
            <p className="mt-1 text-xl font-semibold text-white">{product.priceLabel}</p>
          </div>

          {product.link ? (
            <div className="rounded-2xl bg-black/30 p-3 ring-1 ring-white/[0.06]">
              <div className="flex items-center gap-3">
                <div className="shrink-0 rounded-lg bg-white p-1.5">
                  <QRCodeSVG value={product.link} size={84} />
                </div>
                <div className="min-w-0 space-y-2">
                  <p className="break-all font-mono text-[11px] leading-snug text-emerald-200">{product.link}</p>
                  <div className="flex flex-wrap gap-2">
                    <CopyButton text={product.link} label="Copy" />
                    <Button asChild size="sm" variant="secondary" className="h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15">
                      <a href={product.link} target="_blank" rel="noreferrer">
                        <ExternalLink className="h-3.5 w-3.5" /> Open
                      </a>
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <p className="rounded-xl bg-white/[0.04] px-3 py-2.5 text-sm text-zinc-400">This is a draft. Ask Virel to publish it and your payment link appears here.</p>
          )}

          {stats && (
            <div>
              <SectionLabel>Sales</SectionLabel>
              <div className="grid grid-cols-3 gap-2">
                {[
                  ["Revenue", formatMoney(stats.revenueCents)],
                  ["Orders", String(stats.orders)],
                  ["Units", String(stats.units)],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-white/[0.04] p-2.5 ring-1 ring-white/[0.05]">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</p>
                    <p className="mt-0.5 text-sm font-semibold text-white">{value}</p>
                  </div>
                ))}
              </div>
              {product.capacity && (
                <div className="mt-3">
                  <div className="mb-1 flex justify-between text-xs text-zinc-400">
                    <span>Seats taken</span>
                    <span>
                      {product.soldCount} / {product.capacity}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-gradient-to-r from-[#4ade80] to-[#16a34a] transition-[width] duration-700" style={{ width: `${soldPct}%` }} />
                  </div>
                </div>
              )}
            </div>
          )}

          <div>
            <SectionLabel>After payment</SectionLabel>
            <ul className="space-y-1.5">
              {ACTIONS.map((a) => {
                const on = product.afterPayment.includes(a);
                return (
                  <li key={a} className={cn("flex items-start gap-2.5 text-sm", on ? "text-zinc-200" : "text-zinc-600")}>
                    <span className={cn("mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full", on ? "bg-emerald-400/20 text-emerald-300" : "bg-white/[0.04]")}>
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span>
                      {ACTION_INFO[a].title}
                      {on && <span className="block text-xs text-zinc-500">{ACTION_INFO[a].description}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-xs text-zinc-500">The buyer is always emailed their receipt. To change these steps, tell Virel in the chat.</p>
          </div>
        </>
      )}

      {/* Notification switches apply to the whole account, so they show even without a product. */}
      <div>
        <SectionLabel>Emails to you</SectionLabel>
        <div className="space-y-3">
          <SwitchRow label="Alert me when a delivery fails" checked={data.settings.notifyFailures} onChange={(v) => onSwitch("notifyFailures", v)} />
          <SwitchRow label="Email me for every sale" checked={data.settings.notifySales} onChange={(v) => onSwitch("notifySales", v)} />
          <SwitchRow label="Remind buyers about installments automatically" checked={data.settings.autoRemind ?? true} onChange={(v) => onSwitch("autoRemind", v)} />
        </div>
      </div>
    </div>
  );
}

function SwitchRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = label.replace(/\s+/g, "-").toLowerCase();
  return (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={id} className="text-sm text-zinc-300">
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} className="data-[state=checked]:bg-emerald-500" />
    </div>
  );
}

// ---------------------------------------------------------------------
// Orders tab
// ---------------------------------------------------------------------
function AttentionList({ items, retrying, onRetry, onRemind }: { items: AttentionItem[]; retrying: string | null; onRetry: (ref: string) => void; onRemind: (ref: string) => void }) {
  return (
    <div>
      <SectionLabel>Needs attention</SectionLabel>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 rounded-xl bg-white/[0.04] px-3 py-2.5 text-sm text-zinc-300">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" /> Nothing needs you right now.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item, i) => (
            <li key={i} className="rounded-xl bg-amber-400/[0.07] p-3 ring-1 ring-amber-400/20">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <p className="text-sm text-zinc-200">{item.message}</p>
              </div>
              {item.remindable && item.planRef && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={retrying === item.planRef}
                  onClick={() => onRemind(item.planRef!)}
                  className="mt-2 h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15"
                >
                  <Bell className={cn("h-3.5 w-3.5", retrying === item.planRef && "animate-pulse")} /> Remind
                </Button>
              )}
              {item.retryable && item.orderRef && (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={retrying === item.orderRef}
                  onClick={() => onRetry(item.orderRef!)}
                  className="mt-2 h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15"
                >
                  <RotateCw className={cn("h-3.5 w-3.5", retrying === item.orderRef && "animate-spin")} /> Retry
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PlansList({ plans, onRemind }: { plans: PlanView[]; onRemind: (ref: string) => void }) {
  if (plans.length === 0) return null; // only products with a payment plan have these
  const owedCents = plans.filter((p) => p.status === "active" || p.status === "overdue").reduce((sum, p) => sum + p.remainingCents, 0);
  return (
    <div>
      <SectionLabel>Payment plans{owedCents > 0 ? ` · ${formatMoney(owedCents)} still owed` : ""}</SectionLabel>
      <div className="-mx-4 divide-y divide-white/[0.06] border-y border-white/[0.06]">
        {plans.map((pl) => (
          <PlanRow key={pl.id} plan={pl} onRemind={onRemind} />
        ))}
      </div>
    </div>
  );
}

function ShopOrdersList({ orders, advancing, onAdvance }: { orders: PanelData["shop"]["orders"]; advancing: string | null; onAdvance: (ref: string, to: any) => void }) {
  if (orders.length === 0) return null; // only sellers with a shop have these
  const fresh = orders.filter((o) => o.status === "paid").length;
  return (
    <div>
      <SectionLabel>Shop orders{fresh > 0 ? ` · ${fresh} new` : ""}</SectionLabel>
      <div className="-mx-4 divide-y divide-white/[0.06] border-y border-white/[0.06]">
        {orders.map((o) => (
          <ShopOrderRow key={o.id} order={o} busy={advancing === o.ref} onAdvance={onAdvance} />
        ))}
      </div>
    </div>
  );
}

/** Paid product orders (tickets, courses, services...) across ALL products. */
function OrdersList({ orders, onRetry }: { orders: OrderView[]; onRetry: (ref: string) => void }) {
  return (
    <div>
      <SectionLabel>Product orders</SectionLabel>
      {orders.length === 0 ? (
        <p className="text-sm text-zinc-400">No product orders yet. Share a payment link to get your first one.</p>
      ) : (
        <div className="-mx-4 divide-y divide-white/[0.06] border-y border-white/[0.06]">
          {orders.map((o) => (
            <OrderRow key={o.id} order={o} onRetry={onRetry} />
          ))}
        </div>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500">{children}</p>;
}
