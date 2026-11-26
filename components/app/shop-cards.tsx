// components/app/shop-cards.tsx
//
// Cards in the SELLER's chat for the shop tools (glass design, lib/glass.ts).
// tool-cards.tsx calls renderShopCard() for any tool it doesn't know, so adding a card
// for a new shop tool means adding a case here.
//
//   add_items, update_item, list_items  -> ItemsCard
//   remove_item                         -> a small confirmation
//   update_shop                         -> ShopCard (link, delivery settings)
//   list_shop_orders, update_order_status -> ShopOrdersCard
//
// ShopOrderRow and ShopLinkBox are also used by the panel's Shop tab.
"use client";

import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Store, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { btn3d, glass } from "@/lib/glass";
import { Badge } from "@/components/ui/badge";
import type { ItemView, OrderStatus, ShopInfo, ShopOrderView } from "@/lib/shop-types";

export const SHOP_PENDING_TEXT: Record<string, string> = {
  add_items: "Adding items to your shop…",
  update_item: "Updating the item…",
  remove_item: "Removing the item…",
  list_items: "Looking up your catalog…",
  update_shop: "Updating your shop…",
  list_shop_orders: "Looking up shop orders…",
  update_order_status: "Updating the order…",
  get_wallet: "Checking your wallet…",
};

const label = "text-[11px] font-medium uppercase tracking-wider text-emerald-200/70";

export function renderShopCard(name: string, out: any, onSend: (t: string) => void) {
  switch (name) {
    case "add_items":
    case "update_item":
      return <ItemsCard items={out.items} added={out.added} updated={out.updated} errors={out.errors} shopLink={out.shopLink} />;
    case "list_items":
      return <ItemsCard items={out.items} />;
    case "remove_item":
      return <div className={cn(glass, "flex items-center gap-2 rounded-2xl p-3.5 text-[13px] text-zinc-200")}><Check className="h-4 w-4 text-emerald-300" /> Removed {out.removed} from your shop.</div>;
    case "update_shop":
      return <ShopCard shop={out.shop} />;
    case "list_shop_orders":
      return <ShopOrdersCard orders={out.orders} onSend={onSend} />;
    case "update_order_status":
      return <ShopOrdersCard orders={[out.order]} onSend={onSend} note={out.emailed ? "The buyer was emailed." : "The order was updated, but the email to the buyer could not be sent."} />;
    case "get_wallet":
      return <WalletCard wallet={out.wallet} />;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------
function CopyBox({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/15"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}

/** The shop link with copy, open and a QR code. Used in the chat card and the panel. */
export function ShopLinkBox({ link }: { link: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-black/30 p-3 ring-1 ring-white/[0.06]">
      <div className="shrink-0 rounded-lg bg-white p-1.5">
        <QRCodeSVG value={link} size={76} />
      </div>
      <div className="min-w-0 space-y-2">
        <p className="break-all font-mono text-[11px] leading-snug text-emerald-200">{link}</p>
        <div className="flex flex-wrap gap-2">
          <CopyBox text={link} />
          <a href={link} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-3 text-xs font-medium text-white transition-colors hover:bg-white/15">
            <ExternalLink className="h-3.5 w-3.5" /> Open
          </a>
        </div>
      </div>
    </div>
  );
}

export function stockLabel(item: ItemView) {
  if (item.stock === null) return "Unlimited";
  if (item.stock === 0) return "Sold out";
  return `${item.stock} in stock`;
}

export function ItemRow({ item }: { item: ItemView }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
      <div className="min-w-0">
        <p className="truncate text-[13px] font-medium text-white">{item.name}</p>
        <p className={cn("truncate text-[11px]", item.stock === 0 ? "text-red-300" : "text-zinc-500")}>
          {item.category ? `${item.category} · ` : ""}
          {stockLabel(item)}
        </p>
      </div>
      <span className="shrink-0 text-[13px] font-semibold text-emerald-200">{item.priceLabel}</span>
    </div>
  );
}

// ---------------------------------------------------------------------
// The catalog
// ---------------------------------------------------------------------
function ItemsCard({ items, added, updated, errors, shopLink }: { items: ItemView[]; added?: number; updated?: number; errors?: string[]; shopLink?: string | null }) {
  const summary = added !== undefined ? [added ? `Added ${added}` : null, updated ? `updated ${updated}` : null].filter(Boolean).join(", ") : null;
  return (
    <div className={cn(glass, "overflow-hidden rounded-2xl")}>
      <p className={cn(label, "px-3.5 pt-3.5")}>{summary ? summary.charAt(0).toUpperCase() + summary.slice(1) : "Your catalog"}</p>
      {items.length === 0 ? (
        <p className="px-3.5 pb-3.5 pt-2 text-[13px] text-zinc-400">No items yet.</p>
      ) : (
        <div className="mt-1.5 divide-y divide-white/[0.06]">
          {items.map((it) => (
            <ItemRow key={it.id} item={it} />
          ))}
        </div>
      )}
      {errors?.map((e) => (
        <p key={e} className="mx-3.5 mb-2 mt-1 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">{e}</p>
      ))}
      {shopLink && (
        <div className="border-t border-white/[0.06] p-3.5">
          <p className="mb-2 text-[12px] text-zinc-400">Your shop link, for buyers to chat and order:</p>
          <ShopLinkBox link={shopLink} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Shop settings and link
// ---------------------------------------------------------------------
function ShopCard({ shop }: { shop: ShopInfo & { link: string | null; itemCount: number; warnings: string[] } }) {
  return (
    <div className={cn(glass, "rounded-2xl p-3.5")}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={label}>Your shop</p>
          <h3 className="mt-1 truncate text-base font-semibold text-white">{shop.name}</h3>
        </div>
        <Badge variant="outline" className={cn("rounded-full border-0 px-2 py-0.5 text-[11px] ring-1", shop.open ? "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30" : "bg-red-400/15 text-red-300 ring-red-400/30")}>
          {shop.open ? "Open" : "Closed"}
        </Badge>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-zinc-300">
        <span className="rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10">{shop.itemCount} item{shop.itemCount === 1 ? "" : "s"}</span>
        {shop.pickupEnabled && <span className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10"><Store className="h-3 w-3" /> Pickup</span>}
        {shop.deliveryEnabled && (
          <span className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10">
            <Truck className="h-3 w-3" /> Delivery{shop.zones.length ? `: ${shop.zones.map((z) => `${z.name} ${z.feeLabel}`).join(", ")}` : ""}
          </span>
        )}
        {shop.freeOverLabel && <span className="rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10">Free delivery over {shop.freeOverLabel}</span>}
      </div>
      {shop.note && <p className="mt-2 text-[12px] text-zinc-400">{shop.note}</p>}

      {shop.warnings.map((w) => (
        <p key={w} className="mt-2.5 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-200">{w}</p>
      ))}

      {shop.link && (
        <div className="mt-3">
          <ShopLinkBox link={shop.link} />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Shop orders
// ---------------------------------------------------------------------
const STATUS_TONE: Record<string, string> = {
  paid: "bg-amber-400/15 text-amber-300 ring-amber-400/30",
  confirmed: "bg-sky-400/15 text-sky-300 ring-sky-400/30",
  ready: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
  out_for_delivery: "bg-emerald-400/15 text-emerald-300 ring-emerald-400/30",
  completed: "bg-zinc-500/20 text-zinc-300 ring-zinc-400/20",
};

/** The button text for moving an order to its next step. */
export const NEXT_LABEL: Record<string, string> = {
  confirmed: "Confirm",
  ready: "Mark ready",
  out_for_delivery: "Out for delivery",
  completed: "Complete",
};

export function ShopOrderRow({ order, onAdvance, busy }: { order: ShopOrderView; onAdvance?: (ref: string, to: OrderStatus) => void; busy?: boolean }) {
  return (
    <div className="space-y-2 px-3.5 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium text-white">
            {order.buyer} <span className="font-normal text-zinc-500">· #{order.ref}</span>
          </p>
          <p className="truncate text-[11px] text-zinc-400">{order.items.map((i) => `${i.qty} × ${i.name}`).join(", ")}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-[13px] font-semibold text-emerald-200">{order.totalLabel}</span>
          <Badge variant="outline" className={cn("rounded-full border-0 px-2 py-0.5 text-[10px] font-medium ring-1", STATUS_TONE[order.status] ?? STATUS_TONE.completed)}>
            {order.statusLabel}
          </Badge>
        </div>
      </div>

      <p className="flex items-start gap-1.5 text-[11px] text-zinc-500">
        {order.fulfillment === "delivery" ? <Truck className="mt-0.5 h-3 w-3 shrink-0" /> : <Store className="mt-0.5 h-3 w-3 shrink-0" />}
        <span className="min-w-0">
          {order.fulfillment === "delivery" ? `Delivery${order.zone ? ` (${order.zone})` : ""}: ${order.address ?? ""}${order.phone ? ` · ${order.phone}` : ""}` : `Pickup${order.phone ? ` · ${order.phone}` : ""}`}
        </span>
      </p>

      {order.next && onAdvance && (
        <button type="button" disabled={busy} onClick={() => onAdvance(order.ref, order.next!)} className={cn(btn3d, "inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px]")}>
          {NEXT_LABEL[order.next]}
        </button>
      )}
    </div>
  );
}

function ShopOrdersCard({ orders, onSend, note }: { orders: ShopOrderView[]; onSend: (t: string) => void; note?: string }) {
  if (orders.length === 0) {
    return <div className={cn(glass, "flex items-center gap-2 rounded-2xl p-3.5 text-[13px] text-zinc-300")}><CheckCircle2 className="h-4 w-4 text-emerald-300" /> No shop orders match that.</div>;
  }
  return (
    <div className={cn(glass, "overflow-hidden rounded-2xl")}>
      <div className="divide-y divide-white/[0.06]">
        {orders.map((o) => (
          <ShopOrderRow key={o.id} order={o} onAdvance={(ref, to) => onSend(`Mark order ${ref} as ${to.replace(/_/g, " ")}.`)} />
        ))}
      </div>
      {note && (
        <p className="flex items-center gap-2 border-t border-white/[0.06] px-3.5 py-2.5 text-[12px] text-zinc-400">
          {note.includes("could not") ? <AlertTriangle className="h-3.5 w-3.5 text-amber-300" /> : <Check className="h-3.5 w-3.5 text-emerald-300" />} {note}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// The wallet (read only: withdrawing happens in the Wallet tab)
// ---------------------------------------------------------------------
function WalletCard({ wallet }: { wallet: { availableLabel: string; pendingLabel: string; holdHours: number; hasPayoutEmail: boolean; releases: { amountLabel: string; availableAt: string }[] } }) {
  return (
    <div className={cn(glass, "rounded-2xl p-3.5")}>
      <p className={label}>Your wallet</p>
      <div className="mt-2 grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-black/25 p-3 ring-1 ring-white/[0.06]">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400">Available now</p>
          <p className="mt-1 text-lg font-semibold text-white">{wallet.availableLabel}</p>
        </div>
        <div className="rounded-xl bg-black/25 p-3 ring-1 ring-white/[0.06]">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400">Unlocking</p>
          <p className="mt-1 text-lg font-semibold text-zinc-200">{wallet.pendingLabel}</p>
        </div>
      </div>
      {wallet.releases.length > 0 && (
        <ul className="mt-2.5 space-y-1 text-[12px] text-zinc-400">
          {wallet.releases.slice(0, 4).map((r) => (
            <li key={r.availableAt}>
              {r.amountLabel} unlocks {new Date(r.availableAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2.5 text-[12px] text-zinc-500">
        Each payment can be withdrawn {wallet.holdHours} hours after it arrives. Withdraw from the Wallet tab{wallet.hasPayoutEmail ? "" : " (add your payout email there first)"}.
      </p>
    </div>
  );
}
