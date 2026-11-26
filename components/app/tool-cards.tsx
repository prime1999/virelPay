// components/app/tool-cards.tsx
//
// When the AI calls a tool, the chat shows a CARD instead of raw JSON.
// <ToolPart> looks at which tool ran and picks the card:
//
//   create/update/publish/pause_product  -> ProductCard
//   list_products                        -> ListCard
//   get_status                           -> StatusCard
//   list_orders                          -> OrdersCard
//   get_order                            -> OrderCard
//   needs_attention                      -> AttentionCard
//   retry_delivery                       -> RetryCard
//   update_settings                      -> SettingsCard
//   list_plans / get_plan                -> PlansCard / PlanCard   (deposits and installments)
//   send_reminders                       -> RemindersCard
//
// Built with shadcn/ui (Card, Badge, Button). To add a card for a NEW tool: add a
// case in ToolPart and a component below.
"use client";

import { useState } from "react";
import { AlertCircle, AlertTriangle, Bell, Check, CheckCircle2, Clock, Copy, ExternalLink, Loader2, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { ACTION_INFO, KIND_LABELS, type ProductView } from "@/lib/products";
import type { AttentionItem, OrderState, OrderView, PlanView, StepView } from "@/lib/ops-types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { glass } from "@/lib/glass";
import { SHOP_PENDING_TEXT, renderShopCard } from "@/components/app/shop-cards";

// The AI SDK gives tool calls as message "parts" named "tool-<toolName>".
export type ToolPartLike = { type: string; state: string; output?: any; errorText?: string };

const PENDING_TEXT: Record<string, string> = {
  create_product: "Setting up your payment page…",
  update_product: "Saving your changes…",
  publish_product: "Publishing your page…",
  pause_product: "Pausing sales…",
  list_products: "Looking up your products…",
  get_status: "Checking your business…",
  list_orders: "Looking up orders…",
  get_order: "Opening the order…",
  needs_attention: "Looking for anything that needs you…",
  retry_delivery: "Trying the delivery again…",
  update_settings: "Saving your settings…",
  list_plans: "Looking up payment plans…",
  get_plan: "Opening the payment plan…",
  send_reminders: "Sending reminders…",
};

export function ToolPart({ part, onSend }: { part: ToolPartLike; onSend: (text: string) => void }) {
  const name = part.type.replace(/^tool-/, "");

  if (part.state === "output-error") return <ErrorCard text={part.errorText ?? "Something went wrong."} />;
  if (part.state !== "output-available") return <PendingCard text={PENDING_TEXT[name] ?? SHOP_PENDING_TEXT[name] ?? "Working on it…"} />;

  const out = part.output;
  if (!out?.ok) return <ErrorCard text={out?.error ?? "Something went wrong."} />;

  switch (name) {
    case "create_product":
    case "update_product":
    case "publish_product":
    case "pause_product":
      return <ProductCard product={out.product as ProductView} warnings={out.warnings} onSend={onSend} />;
    case "list_products":
      return <ListCard products={out.products as ProductView[]} />;
    case "get_status":
      return <StatusCard data={out} onSend={onSend} />;
    case "list_orders":
      return <OrdersCard orders={out.orders as OrderView[]} total={out.total} onSend={onSend} />;
    case "get_order":
      return <OrderCard order={out.order as OrderView} onSend={onSend} />;
    case "needs_attention":
      return <AttentionCard items={out.items as AttentionItem[]} onSend={onSend} />;
    case "retry_delivery":
      return <RetryCard out={out} />;
    case "update_settings":
      return <SettingsCard out={out} />;
    case "list_plans":
      return <PlansCard plans={out.plans as PlanView[]} owedLabel={out.owedLabel} onSend={onSend} />;
    case "get_plan":
      return <PlanCard plan={out.plan as PlanView} onSend={onSend} />;
    case "send_reminders":
      return <RemindersCard out={out} />;
    default:
      // The shop tools (catalog, delivery, shop orders) have their cards in shop-cards.tsx.
      return renderShopCard(name, out, onSend);
  }
}

// ---------------------------------------------------------------------
// Shared pieces (also used by the right-hand panel)
// ---------------------------------------------------------------------
// Green glass (see lib/glass.ts), the same surface as the rest of the app.
const cardClass = `${glass} gap-0 rounded-2xl p-4 text-zinc-100`;

const labelClass = "font-mono text-[11px] font-medium uppercase tracking-wider text-emerald-300/80";

export function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    live: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
    draft: "bg-zinc-400/10 text-zinc-300 ring-zinc-400/20",
    paused: "bg-amber-400/15 text-amber-300 ring-amber-400/30",
    archived: "bg-zinc-600/20 text-zinc-400 ring-zinc-500/20",
  };
  return (
    <Badge variant="outline" className={cn("rounded-full border-0 px-2 py-0.5 text-[11px] font-medium capitalize ring-1", styles[status] ?? styles.draft)}>
      {status}
    </Badge>
  );
}

/** Delivered / Problem / Pending badge for an order. */
export function StateBadge({ state }: { state: OrderState }) {
  const map: Record<OrderState, { label: string; cls: string }> = {
    ok: { label: "Delivered", cls: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30" },
    problem: { label: "Problem", cls: "bg-red-400/15 text-red-300 ring-red-400/30" },
    pending: { label: "Delivering", cls: "bg-amber-400/15 text-amber-300 ring-amber-400/30" },
  };
  const m = map[state];
  return (
    <Badge variant="outline" className={cn("rounded-full border-0 px-2 py-0.5 text-[11px] font-medium ring-1", m.cls)}>
      {m.label}
    </Badge>
  );
}

/** One delivery step: a tick, a warning or a clock, plus its name. */
export function StepChip({ step }: { step: StepView }) {
  const tone =
    step.status === "done"
      ? "text-emerald-300"
      : step.status === "failed"
        ? "text-red-300"
        : "text-amber-300";
  const Icon = step.status === "done" ? Check : step.status === "failed" ? AlertTriangle : Clock;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2 py-0.5 text-[11px] ring-1 ring-white/10", tone)}>
      <Icon className="h-3 w-3" />
      {step.label}
    </span>
  );
}

export function CopyButton({ text, label = "Copy link" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      className="h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

function PendingCard({ text }: { text: string }) {
  return (
    <Card className={cn(cardClass, "flex-row items-center gap-3 text-sm text-zinc-300")}>
      <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
      {text}
    </Card>
  );
}

function ErrorCard({ text }: { text: string }) {
  return (
    <Card className="flex-row items-start gap-3 rounded-2xl border-red-400/20 bg-red-400/[0.06] p-4 text-sm text-red-200">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Products
// ---------------------------------------------------------------------
function ProductCard({ product, warnings, onSend }: { product: ProductView; warnings?: string[]; onSend: (t: string) => void }) {
  const left = product.capacity ? Math.max(product.capacity - product.soldCount, 0) : null;

  return (
    <Card className={cardClass}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={labelClass}>{KIND_LABELS[product.kind]}</p>
          <h3 className="mt-1 truncate text-lg font-semibold text-white">{product.title}</h3>
        </div>
        <StatusBadge status={product.status} />
      </div>

      <p className="mt-2 text-2xl font-semibold tracking-tight text-white">
        {product.priceLabel}
        {product.kind === "ticket" && <span className="ml-1 text-sm font-normal text-zinc-400">per ticket</span>}
      </p>

      {product.description && <p className="mt-2 text-sm text-zinc-300">{product.description}</p>}

      {product.plan && (
        <div className="mt-3 rounded-xl bg-black/25 p-3 ring-1 ring-white/[0.06]">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400">{product.plan.kind === "deposit" ? "Deposit plan" : "Installments"}</p>
          <ul className="mt-1.5 space-y-1 text-sm">
            {product.plan.parts.map((part, i) => (
              <li key={i} className="flex justify-between gap-3 text-zinc-300">
                <span>
                  {part.label} <span className="text-zinc-500">· {part.when}</span>
                </span>
                <span className="text-white">{part.amountLabel}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-zinc-500">
            {product.plan.deliverAfter === "final" ? "Buyers receive it after the final payment." : "Buyers receive it after the first payment."}
          </p>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {product.afterPayment.map((a) => (
          <span key={a} className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-300 ring-1 ring-white/10">
            {ACTION_INFO[a].title}
          </span>
        ))}
        {left !== null && (
          <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-zinc-300 ring-1 ring-white/10">
            {left} of {product.capacity} left
          </span>
        )}
      </div>

      {warnings?.map((w) => (
        <p key={w} className="mt-3 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
          {w}
        </p>
      ))}

      {product.status === "draft" && (
        <Button
          type="button"
          onClick={() => onSend("Looks good, publish it.")}
          className="mt-4 w-fit bg-gradient-to-r from-[#4ade80] to-[#16a34a] font-semibold text-[#052e16] hover:brightness-110"
        >
          Publish
        </Button>
      )}

      {product.link && (
        <div className="mt-4 rounded-xl bg-black/30 p-3 ring-1 ring-white/[0.06]">
          <p className="truncate font-mono text-xs text-emerald-200">{product.link}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <CopyButton text={product.link} />
            <Button asChild size="sm" variant="secondary" className="h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15">
              <a href={product.link} target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" /> Open page
              </a>
            </Button>
            {product.status === "live" && (
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs text-zinc-400 hover:text-white" onClick={() => onSend("Pause sales for this product.")}>
                Pause sales
              </Button>
            )}
            {product.status === "paused" && (
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs text-emerald-300 hover:text-emerald-200" onClick={() => onSend("Publish this product again.")}>
                Resume sales
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

function ListCard({ products }: { products: ProductView[] }) {
  if (products.length === 0) return <Card className={cn(cardClass, "text-sm text-zinc-300")}>You haven't created any products yet.</Card>;
  return (
    <Card className={cn(cardClass, "divide-y divide-white/[0.06] p-0")}>
      {products.map((p) => (
        <div key={p.id} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{p.title}</p>
            <p className="text-xs text-zinc-400">
              {p.priceLabel} · {p.soldCount}
              {p.capacity ? ` / ${p.capacity}` : ""} sold
            </p>
          </div>
          <StatusBadge status={p.status} />
        </div>
      ))}
    </Card>
  );
}

// ---------------------------------------------------------------------
// Operations: status, orders, attention, retry
// ---------------------------------------------------------------------
const PERIOD_LABEL: Record<string, string> = { today: "Today", week: "Last 7 days", month: "Last 30 days", all: "All time" };

function StatusCard({ data, onSend }: { data: any; onSend: (t: string) => void }) {
  const tiles: [string, string, string?][] = [
    ["Sales", String(data.sales)],
    ["Revenue", data.revenueLabel],
    ["Delivered", String(data.delivered)],
    ["Problems", String(data.withProblems), data.withProblems > 0 ? "text-red-300" : undefined],
  ];

  return (
    <Card className={cardClass}>
      <p className={labelClass}>{PERIOD_LABEL[data.period] ?? "Status"}</p>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map(([label, value, tone]) => (
          <div key={label} className="rounded-xl bg-black/25 p-3 ring-1 ring-white/[0.06]">
            <p className="text-[11px] uppercase tracking-wider text-zinc-400">{label}</p>
            <p className={cn("mt-1 text-lg font-semibold text-white", tone)}>{value}</p>
          </div>
        ))}
      </div>

      {data.stillDelivering > 0 && <p className="mt-3 text-sm text-amber-200">{data.stillDelivering} still being delivered.</p>}

      {data.activePlans > 0 && (
        <p className="mt-3 text-sm text-zinc-300">
          <span className="text-white">{data.owedLabel}</span> still owed across {data.activePlans} payment plan{data.activePlans > 1 ? "s" : ""}
          {data.overduePlans > 0 && <span className="text-red-300"> · {data.overduePlans} overdue</span>}.
        </p>
      )}

      {data.shop?.orders > 0 && (
        <p className="mt-3 text-sm text-zinc-300">
          Shop: <span className="text-white">{data.shop.orders}</span> order{data.shop.orders > 1 ? "s" : ""},{" "}
          <span className="text-white">{data.shop.revenueLabel}</span>
          {data.shop.toConfirm > 0 && <span className="text-amber-200"> · {data.shop.toConfirm} waiting for you to confirm</span>}.
        </p>
      )}

      {data.seatsLeft?.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm text-zinc-300">
          {data.seatsLeft.map((s: any) => (
            <li key={s.title}>
              <span className="text-white">{s.left}</span> of {s.capacity} seats left for {s.title}
            </li>
          ))}
        </ul>
      )}

      {data.recent?.length > 0 && (
        <div className="mt-3 divide-y divide-white/[0.06] border-t border-white/[0.06]">
          {data.recent.map((r: any) => (
            <div key={r.ref} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate text-white">{r.product}</p>
                <p className="truncate text-xs text-zinc-400">
                  {r.buyer} · #{r.ref}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-emerald-300">{r.amountLabel}</span>
                <StateBadge state={r.state} />
              </div>
            </div>
          ))}
        </div>
      )}

      {data.attentionCount > 0 && (
        <Button type="button" variant="ghost" size="sm" className="mt-3 w-fit gap-2 px-0 text-amber-200 hover:bg-transparent hover:text-amber-100" onClick={() => onSend("What needs my attention?")}>
          <AlertTriangle className="h-4 w-4" /> {data.attentionCount} thing{data.attentionCount > 1 ? "s" : ""} need your attention. Show me
        </Button>
      )}
    </Card>
  );
}

export function OrderRow({ order, onRetry }: { order: OrderView; onRetry?: (ref: string) => void }) {
  const failed = order.steps.filter((s) => s.status === "failed");
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-white">
            {order.quantity > 1 ? `${order.quantity} × ` : ""}
            {order.product}
          </p>
          <p className="truncate text-xs text-zinc-400">
            {order.buyer} · #{order.ref}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-sm text-emerald-300">{order.amountLabel}</span>
          <StateBadge state={order.state} />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {order.steps.map((s) => (
          <StepChip key={s.action} step={s} />
        ))}
      </div>

      {failed.map((s) => (
        <p key={s.action} className="rounded-lg bg-red-400/10 px-3 py-2 text-xs text-red-200">
          {s.label}: {s.error ?? "failed"}
        </p>
      ))}

      {onRetry && order.state !== "ok" && (
        <Button type="button" size="sm" variant="secondary" className="h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15" onClick={() => onRetry(order.ref)}>
          <RotateCw className="h-3.5 w-3.5" /> Retry
        </Button>
      )}
    </div>
  );
}

function OrdersCard({ orders, total, onSend }: { orders: OrderView[]; total: number; onSend: (t: string) => void }) {
  if (orders.length === 0) return <Card className={cn(cardClass, "text-sm text-zinc-300")}>No orders match that.</Card>;
  return (
    <Card className={cn(cardClass, "divide-y divide-white/[0.06] p-0")}>
      {orders.map((o) => (
        <OrderRow key={o.id} order={o} onRetry={(ref) => onSend(`Retry the delivery for order ${ref}.`)} />
      ))}
      {total > orders.length && <p className="px-4 py-2 text-xs text-zinc-500">Showing {orders.length} of {total}.</p>}
    </Card>
  );
}

function OrderCard({ order, onSend }: { order: OrderView; onSend: (t: string) => void }) {
  return (
    <Card className={cn(cardClass, "p-0")}>
      <OrderRow order={order} onRetry={(ref) => onSend(`Retry the delivery for order ${ref}.`)} />
    </Card>
  );
}

function AttentionCard({ items, onSend }: { items: AttentionItem[]; onSend: (t: string) => void }) {
  if (items.length === 0) {
    return (
      <Card className={cn(cardClass, "flex-row items-center gap-3 text-sm text-zinc-200")}>
        <CheckCircle2 className="h-5 w-5 text-emerald-400" /> Nothing needs your attention right now.
      </Card>
    );
  }
  return (
    <Card className={cn(cardClass, "divide-y divide-white/[0.06] border-amber-400/20 p-0")}>
      {items.map((item, i) => (
        <div key={i} className="flex items-start justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <p className="text-sm text-zinc-200">{item.message}</p>
          </div>
          {item.remindable && item.planRef && (
            <Button type="button" size="sm" variant="secondary" className="h-8 shrink-0 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15" onClick={() => onSend(`Send a payment reminder for plan ${item.planRef}.`)}>
              <Bell className="h-3.5 w-3.5" /> Remind
            </Button>
          )}
          {item.retryable && item.orderRef && (
            <Button type="button" size="sm" variant="secondary" className="h-8 shrink-0 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15" onClick={() => onSend(`Retry the delivery for order ${item.orderRef}.`)}>
              <RotateCw className="h-3.5 w-3.5" /> Retry
            </Button>
          )}
        </div>
      ))}
    </Card>
  );
}

function RetryCard({ out }: { out: any }) {
  const ran: { label: string; status: string; error?: string }[] = out.ran ?? [];
  return (
    <Card className={cardClass}>
      <p className={labelClass}>Retry result</p>
      {ran.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-300">There was nothing to retry for that order.</p>
      ) : (
        <ul className="mt-2 space-y-1.5">
          {ran.map((r, i) => (
            <li key={i} className="flex items-start gap-2 text-sm">
              {r.status === "done" ? <Check className="mt-0.5 h-4 w-4 text-emerald-400" /> : <AlertTriangle className="mt-0.5 h-4 w-4 text-red-300" />}
              <span className={r.status === "done" ? "text-zinc-200" : "text-red-200"}>
                {r.label}: {r.status === "done" ? "done" : r.error ?? "failed"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function SettingsCard({ out }: { out: any }) {
  const rows: [string, boolean][] = [
    ["Alerts when a delivery fails", out.notifyOnFailure],
    ["Emails for every sale", out.notifyOnSale],
    ["Automatic installment reminders to buyers", out.autoRemind],
  ];
  return (
    <Card className={cardClass}>
      <p className={labelClass}>Notifications</p>
      <ul className="mt-2 space-y-1.5 text-sm">
        {rows.map(([label, on]) => (
          <li key={label} className="flex items-center justify-between gap-3 text-zinc-200">
            {label}
            <span className={on ? "text-emerald-300" : "text-zinc-500"}>{on ? "On" : "Off"}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ---------------------------------------------------------------------
// Payment plans (deposits and installments)
// ---------------------------------------------------------------------
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function PlanStatusBadge({ status }: { status: PlanView["status"] }) {
  const map: Record<PlanView["status"], { label: string; cls: string }> = {
    active: { label: "Active", cls: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30" },
    overdue: { label: "Overdue", cls: "bg-red-400/15 text-red-300 ring-red-400/30" },
    completed: { label: "Paid in full", cls: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30" },
    canceled: { label: "Canceled", cls: "bg-zinc-600/20 text-zinc-400 ring-zinc-500/20" },
  };
  const m = map[status];
  return (
    <Badge variant="outline" className={cn("rounded-full border-0 px-2 py-0.5 text-[11px] font-medium ring-1", m.cls)}>
      {m.label}
    </Badge>
  );
}

/** One buyer's payment plan: progress, what is left, the next due date, and a Remind button. */
export function PlanRow({ plan, onRemind }: { plan: PlanView; onRemind?: (ref: string) => void }) {
  const pct = plan.count ? (plan.paidCount / plan.count) * 100 : 0;
  const open = plan.status === "active" || plan.status === "overdue";
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-white">{plan.product}</p>
          <p className="truncate text-xs text-zinc-400">
            {plan.buyer} · #{plan.ref}
          </p>
        </div>
        <PlanStatusBadge status={plan.status} />
      </div>

      <div>
        <div className="mb-1 flex justify-between text-xs text-zinc-400">
          <span>
            {plan.paidCount} of {plan.count} paid ({plan.paidLabel})
          </span>
          <span>{open ? `${plan.remainingLabel} left` : plan.totalLabel}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full bg-gradient-to-r from-[#4ade80] to-[#16a34a]" style={{ width: `${pct}%` }} />
        </div>
      </div>

      {plan.nextDue && (
        <p className={cn("text-xs", plan.nextDue.overdue ? "text-red-300" : "text-zinc-400")}>
          Next: {plan.nextDue.label}, {plan.nextDue.amountLabel}, {plan.nextDue.overdue ? "was due" : "due"} {shortDate(plan.nextDue.dueAt)}
        </p>
      )}

      {onRemind && open && (
        <Button type="button" size="sm" variant="secondary" className="h-8 gap-1.5 bg-white/10 text-xs text-white hover:bg-white/15" onClick={() => onRemind(plan.ref)}>
          <Bell className="h-3.5 w-3.5" /> Remind
        </Button>
      )}
    </div>
  );
}

function PlansCard({ plans, owedLabel, onSend }: { plans: PlanView[]; owedLabel: string; onSend: (t: string) => void }) {
  if (plans.length === 0) return <Card className={cn(cardClass, "text-sm text-zinc-300")}>No payment plans match that.</Card>;
  return (
    <Card className={cn(cardClass, "p-0")}>
      <p className={cn(labelClass, "px-4 pt-4")}>Still owed: {owedLabel}</p>
      <div className="divide-y divide-white/[0.06]">
        {plans.map((pl) => (
          <PlanRow key={pl.id} plan={pl} onRemind={(ref) => onSend(`Send a payment reminder for plan ${ref}.`)} />
        ))}
      </div>
    </Card>
  );
}

function PlanCard({ plan, onSend }: { plan: PlanView; onSend: (t: string) => void }) {
  return (
    <Card className={cn(cardClass, "p-0")}>
      <PlanRow plan={plan} onRemind={(ref) => onSend(`Send a payment reminder for plan ${ref}.`)} />
      <ul className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
        {plan.installments.map((i) => (
          <li key={i.seq} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
            <span className="text-zinc-300">
              {i.label} <span className={i.overdue ? "text-red-300" : "text-zinc-500"}>· {i.status === "paid" ? "paid" : `${i.overdue ? "overdue since" : "due"} ${shortDate(i.dueAt)}`}</span>
            </span>
            <span className="flex items-center gap-2 text-white">
              {i.amountLabel}
              {i.status === "paid" && <Check className="h-3.5 w-3.5 text-emerald-400" />}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function RemindersCard({ out }: { out: any }) {
  const failed: { ref: string; error: string }[] = out.failed ?? [];
  return (
    <Card className={cardClass}>
      <p className={labelClass}>Reminders</p>
      {out.sent === 0 && failed.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-300">No reminders were due. Nothing was sent.</p>
      ) : (
        <p className="mt-2 flex items-center gap-2 text-sm text-zinc-200">
          <Check className="h-4 w-4 text-emerald-400" /> Sent {out.sent} reminder{out.sent === 1 ? "" : "s"}.
        </p>
      )}
      {failed.map((f) => (
        <p key={f.ref} className="mt-2 rounded-lg bg-red-400/10 px-3 py-2 text-xs text-red-200">
          Plan {f.ref}: {f.error}
        </p>
      ))}
    </Card>
  );
}
