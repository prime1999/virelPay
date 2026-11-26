// components/app/shop-tab.tsx
//
// The "Shop" tab in the seller's panel: the shop link and QR code, how orders reach
// buyers, the catalog with stock, and open orders with one-click "next step" buttons.
// Business-wide: it shows the same thing in every chat. Everything is changed by
// talking to Virel ("add a charger at $12", "set delivery to Wuse $3").
"use client";

import { cn } from "@/lib/utils";
import { glass } from "@/lib/glass";
import { Store, Truck } from "lucide-react";
import type { OrderStatus, ShopPanelData } from "@/lib/shop-types";
import { ItemRow, ShopLinkBox, ShopOrderRow } from "@/components/app/shop-cards";

const sectionLabel = "mb-2 font-mono text-[11px] uppercase tracking-wider text-zinc-500";

export function ShopTab({ shop, advancing, onAdvance }: { shop: ShopPanelData; advancing: string | null; onAdvance: (ref: string, to: OrderStatus) => void }) {
  const empty = shop.items.length === 0 && !shop.link;

  if (empty) {
    return (
      <div className="rounded-2xl border border-dashed border-white/10 p-5 text-center">
        <p className="text-sm font-medium text-white">Sell everyday goods</p>
        <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">
          Tell Virel what you sell and the prices, for example &ldquo;I sell phone chargers at $12 and ankara bags at $25&rdquo;. Buyers then chat with your shop assistant, and order and pay there.
        </p>
      </div>
    );
  }

  const info = shop.info;
  // The Shop tab shows the orders still in progress; every shop order (including completed ones) is in the Orders tab.
  const openOrders = shop.orders.filter((o) => o.status !== "completed");
  const toConfirm = openOrders.filter((o) => o.status === "paid").length;

  return (
    <div className="space-y-6">
      {shop.link ? (
        <div>
          <p className={sectionLabel}>Your shop link</p>
          <ShopLinkBox link={shop.link} />
          <p className="mt-2 text-xs text-zinc-500">Buyers who open this link chat with your shop assistant. Your payment pages have their own links.</p>
        </div>
      ) : (
        <p className="rounded-xl bg-white/[0.04] px-3 py-2.5 text-sm text-zinc-400">Add your first items and Virel gives you the shop link.</p>
      )}

      {info && (
        <div className="flex flex-wrap gap-1.5 text-[11px] text-zinc-300">
          <span className={cn("rounded-full px-2.5 py-1", info.open ? "bg-emerald-400/15 text-emerald-300" : "bg-red-400/15 text-red-300")}>{info.open ? "Open" : "Closed"}</span>
          {info.pickupEnabled && <span className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10"><Store className="h-3 w-3" /> Pickup</span>}
          {info.deliveryEnabled && (
            <span className="flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 ring-1 ring-white/10">
              <Truck className="h-3 w-3" /> Delivery{info.zones.length ? `: ${info.zones.map((z) => `${z.name} ${z.feeLabel}`).join(", ")}` : ""}
            </span>
          )}
        </div>
      )}

      <div>
        <p className={sectionLabel}>Orders{toConfirm > 0 ? ` · ${toConfirm} new` : ""}</p>
        {openOrders.length === 0 ? (
          <p className="text-sm text-zinc-400">No open orders. New paid orders appear here.</p>
        ) : (
          <div className={cn(glass, "divide-y divide-white/[0.06] overflow-hidden rounded-2xl")}>
            {openOrders.map((o) => (
              <ShopOrderRow key={o.id} order={o} busy={advancing === o.ref} onAdvance={onAdvance} />
            ))}
          </div>
        )}
      </div>

      <div>
        <p className={sectionLabel}>Catalog · {shop.items.length}</p>
        {shop.items.length === 0 ? (
          <p className="text-sm text-zinc-400">No items yet.</p>
        ) : (
          <div className={cn(glass, "divide-y divide-white/[0.06] overflow-hidden rounded-2xl")}>
            {shop.items.map((it) => (
              <ItemRow key={it.id} item={it} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
