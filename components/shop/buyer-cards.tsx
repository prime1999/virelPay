// components/shop/buyer-cards.tsx
//
// What the buyer sees in the shop chat. The assistant's tool results become cards:
//   search_items                          -> ItemsGrid   (items with an Add button)
//   set_cart_item / view_cart / set_details -> CartCard  (cart, delivery, total)
//   place_order                           -> CheckoutCard (the PayPal button)
// Green glass design (lib/glass.ts). Buttons in the cards send a message, so the
// assistant stays in the loop.
"use client";

import { useRef } from "react";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import type { UIMessage } from "ai";
import { AlertCircle, Loader2, Lock, Minus, Plus, ShoppingBag, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { btn3d, btnGlass3d, glass, glassLift } from "@/lib/glass";
import { Logo } from "@/components/brand/logo";
import { Markdown } from "@/components/app/markdown";
import type { CartView, ItemView } from "@/lib/shop-types";

gsap.registerPlugin(useGSAP);

type ToolPartLike = { type: string; state: string; output?: any; errorText?: string };

const PENDING: Record<string, string> = {
  search_items: "Looking through the shop…",
  set_cart_item: "Updating your cart…",
  view_cart: "Checking your cart…",
  set_details: "Saving your details…",
  place_order: "Setting up your payment…",
};

// ---------------------------------------------------------------------
// One message
// ---------------------------------------------------------------------
export function BuyerMessage({ message, animate, onSend }: { message: UIMessage; animate: boolean; onSend: (text: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);

  // GSAP: new messages ease in from below.
  useGSAP(
    () => {
      if (!animate) return;
      const mm = gsap.matchMedia();
      mm.add("(prefers-reduced-motion: no-preference)", () => {
        gsap.from(ref.current, { opacity: 0, y: 12, duration: 0.45, ease: "power2.out", clearProps: "transform" });
      });
      return () => mm.revert();
    },
    { scope: ref },
  );

  if (message.role === "user") {
    const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).join("").trim();
    return (
      <div ref={ref} className="flex justify-end">
        <div className={cn(glass, "max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-md bg-emerald-400/[0.10] px-3.5 py-2.5 text-[14px] leading-relaxed text-zinc-50")}>{text}</div>
      </div>
    );
  }

  return (
    <div ref={ref} className="flex gap-3">
      <Logo showName={false} className="mt-0.5 shrink-0 [&>span]:h-6 [&>span]:w-6" />
      <div className="min-w-0 flex-1 space-y-3">
        {message.parts.map((part, i) => {
          if (part.type === "text") return part.text.trim() ? <Markdown key={i} text={part.text} /> : null;
          if (part.type.startsWith("tool-")) return <BuyerToolPart key={i} part={part as unknown as ToolPartLike} onSend={onSend} />;
          return null;
        })}
      </div>
    </div>
  );
}

function BuyerToolPart({ part, onSend }: { part: ToolPartLike; onSend: (t: string) => void }) {
  const name = part.type.replace(/^tool-/, "");

  if (part.state === "output-error") return <ErrorCard text="Something went wrong. Please try again." />;
  if (part.state !== "output-available") {
    return (
      <div className={cn(glass, "flex items-center gap-3 rounded-2xl p-3.5 text-[13px] text-zinc-300")}>
        <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
        {PENDING[name] ?? "Working on it…"}
      </div>
    );
  }

  const out = part.output;
  if (!out?.ok) return <ErrorCard text={out?.error ?? "Something went wrong."} />;

  switch (name) {
    case "search_items":
      return <ItemsGrid items={out.items as ItemView[]} onSend={onSend} />;
    case "set_cart_item":
    case "view_cart":
    case "set_details":
      return <CartCard cart={out.cart as CartView} onSend={onSend} />;
    case "place_order":
      return <CheckoutCard checkout={out.checkout} />;
    default:
      return null;
  }
}

function ErrorCard({ text }: { text: string }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-red-400/20 bg-red-400/[0.07] p-3.5 text-[13px] text-red-200 backdrop-blur-xl">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      {text}
    </div>
  );
}

// ---------------------------------------------------------------------
// Items found in the catalog
// ---------------------------------------------------------------------
function ItemsGrid({ items, onSend }: { items: ItemView[]; onSend: (t: string) => void }) {
  if (items.length === 0) return <div className={cn(glass, "rounded-2xl p-3.5 text-[13px] text-zinc-300")}>Nothing in the shop matches that.</div>;

  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {items.map((item) => (
        <div key={item.id} className={cn(glass, glassLift, "flex flex-col gap-2 rounded-2xl p-3.5")}>
          <div className="flex items-start justify-between gap-2">
            <p className="text-[13px] font-medium leading-snug text-white">{item.name}</p>
            <p className="shrink-0 text-[13px] font-semibold text-emerald-200">{item.priceLabel}</p>
          </div>
          {item.description && <p className="line-clamp-2 text-[12px] leading-snug text-zinc-400">{item.description}</p>}
          <div className="mt-auto flex items-center justify-between gap-2 pt-1">
            <span className={cn("text-[11px]", item.available ? (item.stock !== null && item.stock <= 5 ? "text-amber-300" : "text-zinc-500") : "text-red-300")}>
              {!item.available ? "Sold out" : item.stock !== null && item.stock <= 5 ? `Only ${item.stock} left` : "In stock"}
            </span>
            <button
              type="button"
              disabled={!item.available}
              onClick={() => onSend(`Add 1 ${item.name} to my cart.`)}
              className={cn(btn3d, "inline-flex h-7 items-center gap-1 rounded-full px-3 text-[12px]")}
            >
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------
// The cart
// ---------------------------------------------------------------------
function CartCard({ cart, onSend }: { cart: CartView; onSend: (t: string) => void }) {
  if (cart.lines.length === 0) {
    return (
      <div className={cn(glass, "flex items-center gap-3 rounded-2xl p-3.5 text-[13px] text-zinc-300")}>
        <ShoppingBag className="h-4 w-4 text-emerald-300" /> Your cart is empty.
      </div>
    );
  }

  return (
    <div className={cn(glass, "rounded-2xl p-3.5")}>
      <p className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-emerald-200/70">
        <ShoppingBag className="h-3.5 w-3.5" /> Your cart
      </p>

      <ul className="divide-y divide-white/[0.06]">
        {cart.lines.map((l) => (
          <li key={l.itemId} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="truncate text-[13px] text-white">{l.name}</p>
              <p className={cn("text-[11px]", l.ok ? "text-zinc-500" : "text-red-300")}>{l.ok ? `${l.qty} × ${l.unitLabel}` : l.issue}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span className="flex items-center gap-1">
                <button type="button" aria-label={`One fewer ${l.name}`} onClick={() => onSend(`Change ${l.name} to ${Math.max(l.qty - 1, 0)} in my cart.`)} className={cn(btnGlass3d, "grid h-6 w-6 place-items-center rounded-md")}>
                  <Minus className="h-3 w-3" />
                </button>
                <span className="w-5 text-center text-[12px] text-zinc-200">{l.qty}</span>
                <button type="button" aria-label={`One more ${l.name}`} onClick={() => onSend(`Change ${l.name} to ${l.qty + 1} in my cart.`)} className={cn(btnGlass3d, "grid h-6 w-6 place-items-center rounded-md")}>
                  <Plus className="h-3 w-3" />
                </button>
              </span>
              <span className="w-16 text-right text-[13px] text-zinc-100">{l.lineLabel}</span>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-2 space-y-1 border-t border-white/[0.08] pt-2.5 text-[13px]">
        <div className="flex justify-between text-zinc-400">
          <span>Items</span>
          <span>{cart.subtotalLabel}</span>
        </div>
        {cart.fulfillment === "delivery" && (
          <div className="flex justify-between text-zinc-400">
            <span className="flex items-center gap-1.5">
              <Truck className="h-3.5 w-3.5" /> Delivery{cart.zone ? ` (${cart.zone})` : ""}
            </span>
            <span>{cart.deliveryFeeCents === 0 ? "Free" : cart.deliveryFeeLabel}</span>
          </div>
        )}
        {cart.fulfillment === "pickup" && <div className="flex justify-between text-zinc-400"><span>Pickup</span><span>Free</span></div>}
        <div className="flex justify-between pt-1 text-[15px] font-semibold text-white">
          <span>Total</span>
          <span>{cart.totalLabel}</span>
        </div>
      </div>

      {cart.problems.map((p) => (
        <p key={p} className="mt-2.5 rounded-lg bg-amber-400/10 px-3 py-2 text-[12px] text-amber-200">{p}</p>
      ))}
      {cart.missing.length > 0 && cart.problems.length === 0 && <p className="mt-2.5 text-[12px] text-zinc-500">Still needed: {cart.missing.join(", ")}.</p>}

      {cart.ready && (
        <button type="button" onClick={() => onSend("Everything looks right. Please place my order.")} className={cn(btn3d, "mt-3 inline-flex h-9 items-center gap-2 rounded-full px-4 text-[13px]")}>
          Continue to payment
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// The PayPal button
// ---------------------------------------------------------------------
function CheckoutCard({ checkout }: { checkout: { orderRef: string; totalLabel: string; payUrl: string; minutes: number } }) {
  return (
    <div className={cn(glass, "rounded-2xl p-4")}>
      <p className="text-[11px] font-medium uppercase tracking-wider text-emerald-200/70">Order #{checkout.orderRef}</p>
      <p className="mt-1 text-2xl font-semibold tracking-tight text-white">{checkout.totalLabel}</p>
      <a href={checkout.payUrl} className={cn(btn3d, "mt-3 inline-flex h-11 w-full items-center justify-center gap-2 rounded-full text-[14px]")}>
        <Lock className="h-4 w-4" /> Pay {checkout.totalLabel} with PayPal
      </a>
      <p className="mt-2 text-center text-[11px] text-zinc-500">Your items are held for {checkout.minutes} minutes. You pay on PayPal&apos;s secure page.</p>
    </div>
  );
}
