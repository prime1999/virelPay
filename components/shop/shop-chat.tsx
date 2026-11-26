// components/shop/shop-chat.tsx
//
// The page a buyer lands on from the seller's shop link: a CHAT, not a payment page.
// The buyer describes what they want; the shop assistant finds it in the seller's
// catalog, builds the cart, adds delivery, and hands over a PayPal button.
//
//   * green glass design, like the seller's chat (lib/glass.ts)
//   * streams answers with the Vercel AI SDK (`useChat`) from /api/shop/chat
//   * the conversation lives in the browser; the CART is saved on the server under
//     the chat id (kept in localStorage), so a refresh doesn't lose it
//   * a "Catalog" sheet lets buyers browse everything the shop sells
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { ArrowUp, LayoutGrid, ShoppingBag, Square, Store, Truck } from "lucide-react";
import { cn } from "@/lib/utils";
import { btn3d, btnGlass3d, glass, glassLift, glassStrong, tile3d } from "@/lib/glass";
import { useReveal } from "@/lib/use-reveal";
import { Logo } from "@/components/brand/logo";
import { BuyerMessage } from "@/components/shop/buyer-cards";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { ItemView, ShopInfo } from "@/lib/shop-types";

/** Turns the server's JSON error body into a friendly sentence. */
function friendly(message: string) {
  try {
    const json = JSON.parse(message);
    if (json?.error) return String(json.error);
  } catch {}
  return "Something went wrong. Please try again.";
}

export function ShopChat({ shop, items, notice }: { shop: ShopInfo; items: ItemView[]; notice: "canceled" | "failed" | null }) {
  // The chat id identifies this buyer's cart. It is made in the browser and remembered.
  const [chatId, setChatId] = useState<string | null>(null);
  useEffect(() => {
    const key = `virel:shop-chat:${shop.slug}`;
    let id: string | null = null;
    try {
      id = localStorage.getItem(key);
    } catch {}
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) {
      id = crypto.randomUUID();
      try {
        localStorage.setItem(key, id);
      } catch {}
    }
    setChatId(id);
  }, [shop.slug]);

  if (!chatId) {
    return (
      <div className="grid h-svh place-items-center">
        <Logo showName={false} className="animate-pulse" />
      </div>
    );
  }
  return <ShopChatInner shop={shop} items={items} notice={notice} chatId={chatId} />;
}

function ShopChatInner({ shop, items, notice, chatId }: { shop: ShopInfo; items: ItemView[]; notice: "canceled" | "failed" | null; chatId: string }) {
  const [draft, setDraft] = useState("");
  const [catalogOpen, setCatalogOpen] = useState(false);

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/shop/chat",
        // The browser sends the whole conversation, the shop it is for and its cart id.
        prepareSendMessagesRequest: ({ messages }) => ({ body: { slug: shop.slug, chatId, messages } }),
      }),
    [shop.slug, chatId],
  );
  const { messages, sendMessage, status, stop, error } = useChat({ id: chatId, transport });

  const busy = status === "submitted" || status === "streaming";
  const isEmpty = messages.length === 0;

  // ----- scroll to the newest message -----
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [messages, status]);

  // ----- composer -----
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  function send(text: string) {
    const clean = text.trim();
    if (!clean || busy || !shop.open) return;
    sendMessage({ text: clean });
    setDraft("");
  }

  return (
    <div className="flex h-svh flex-col">
      {/* header */}
      <header className="mx-auto flex h-14 w-full max-w-3xl shrink-0 items-center gap-3 px-3 md:px-1">
        <Logo showName={false} />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold text-white">{shop.name}</h1>
          <p className="flex items-center gap-2 text-[11px] text-zinc-500">
            {shop.pickupEnabled && (
              <span className="flex items-center gap-1">
                <Store className="h-3 w-3" /> Pickup
              </span>
            )}
            {shop.deliveryEnabled && (
              <span className="flex items-center gap-1">
                <Truck className="h-3 w-3" /> Delivery
              </span>
            )}
          </p>
        </div>
        <button type="button" onClick={() => setCatalogOpen(true)} className={cn(btnGlass3d, "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px]")}>
          <LayoutGrid className="h-3.5 w-3.5" /> Catalog
        </button>
      </header>

      {/* chat panel */}
      <section className={cn("relative mx-2 mb-2 flex min-h-0 w-auto flex-1 flex-col overflow-hidden rounded-3xl md:mx-auto md:mb-4 md:w-full md:max-w-3xl", glassStrong)}>
        {notice && (
          <p className="shrink-0 border-b border-white/[0.06] bg-amber-400/10 px-4 py-2 text-center text-[12px] text-amber-200">
            {notice === "canceled" ? "Payment canceled. Your cart is still saved." : "That payment didn't go through. You haven't been charged. Your cart is still saved."}
          </p>
        )}
        {!shop.open && <p className="shrink-0 border-b border-white/[0.06] bg-red-400/10 px-4 py-2 text-center text-[12px] text-red-200">This shop is closed right now.</p>}

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
          {isEmpty ? (
            <EmptyState shop={shop} items={items} onPick={send} />
          ) : (
            <div role="log" aria-live="polite" aria-relevant="additions" className="space-y-5 px-4 pb-6 pt-5">
              {messages.map((m) => (
                <BuyerMessage key={m.id} message={m} animate onSend={send} />
              ))}
              {status === "submitted" && (
                <div className="flex items-center gap-3">
                  <Logo showName={false} className="[&>span]:h-6 [&>span]:w-6" />
                  <div className="flex gap-1" aria-label="Typing">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-300" style={{ animationDelay: `${i * 120}ms` }} />
                    ))}
                  </div>
                </div>
              )}
              {error && (
                <p role="alert" className="rounded-xl bg-red-400/10 px-3.5 py-2.5 text-[13px] text-red-200 ring-1 ring-red-400/20">
                  {friendly(error.message)}
                </p>
              )}
            </div>
          )}
        </div>

        {/* composer */}
        <div className="shrink-0 px-3 pb-2.5 md:px-4 md:pb-3.5">
          {messages.length > 0 && !busy && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {["Show my cart", "What else do you have?"].map((c) => (
                <button key={c} type="button" onClick={() => send(c)} className={cn(glass, "h-7 rounded-full px-3 text-[11px] text-zinc-200 transition-all hover:-translate-y-0.5 hover:border-emerald-300/40 hover:text-white")}>
                  {c}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(draft);
            }}
            className={cn(glass, "rounded-2xl bg-black/25 transition-[border-color,box-shadow] focus-within:border-emerald-300/40 focus-within:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_0_0_4px_rgba(74,222,128,0.10)]")}
          >
            <label htmlFor="shop-message" className="sr-only">
              Message {shop.name}
            </label>
            <Textarea
              id="shop-message"
              ref={textareaRef}
              rows={1}
              value={draft}
              disabled={!shop.open}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send(draft);
                }
              }}
              maxLength={600}
              placeholder="Tell me what you're looking for…"
              className="max-h-[160px] min-h-[44px] resize-none border-0 bg-transparent px-3.5 pb-1 pt-3 text-sm text-white shadow-none placeholder:text-zinc-500 focus-visible:ring-0"
            />
            <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
              <p className="hidden pl-1 text-[11px] text-zinc-600 md:block">Enter to send · Shift+Enter for a new line</p>
              <span className="md:hidden" />
              {busy ? (
                <button type="button" onClick={() => stop()} aria-label="Stop" className={cn(btnGlass3d, "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs")}>
                  <Square className="h-3.5 w-3.5 fill-current" /> Stop
                </button>
              ) : (
                <button type="submit" disabled={!draft.trim() || !shop.open} aria-label="Send message" className={cn(btn3d, "inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px]")}>
                  <ArrowUp className="h-4 w-4" /> Send
                </button>
              )}
            </div>
          </form>
          <p className="mt-2 text-center text-[10px] text-zinc-600">Payments are processed by PayPal. Powered by Virel.</p>
        </div>
      </section>

      {/* the catalog, for buyers who like to browse */}
      <Sheet open={catalogOpen} onOpenChange={setCatalogOpen}>
        <SheetContent side="right" className="w-[88vw] max-w-sm border-white/[0.12] bg-[#07100b]/80 p-0 text-zinc-100 backdrop-blur-2xl">
          <SheetTitle className="sr-only">Catalog</SheetTitle>
          <SheetDescription className="sr-only">Everything {shop.name} sells</SheetDescription>
          <div className="flex h-full flex-col">
            <p className="px-4 pb-2 pt-5 text-sm font-semibold text-white">Catalog</p>
            <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 pb-4">
              {items.length === 0 && <li className="px-1 text-[13px] text-zinc-500">No items yet.</li>}
              {items.map((it) => (
                <li key={it.id}>
                  <button
                    type="button"
                    disabled={!it.available}
                    onClick={() => {
                      setCatalogOpen(false);
                      send(`Tell me about the ${it.name}.`);
                    }}
                    className={cn(glass, glassLift, "flex w-full items-center justify-between gap-3 rounded-xl p-3 text-left disabled:opacity-50")}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] text-white">{it.name}</span>
                      <span className="text-[11px] text-zinc-500">{it.available ? (it.stock !== null && it.stock <= 5 ? `Only ${it.stock} left` : "In stock") : "Sold out"}</span>
                    </span>
                    <span className="shrink-0 text-[13px] font-semibold text-emerald-200">{it.priceLabel}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}

// ---------------------------------------------------------------------
// The greeting before the first message
// ---------------------------------------------------------------------
function EmptyState({ shop, items, onPick }: { shop: ShopInfo; items: ItemView[]; onPick: (text: string) => void }) {
  const ref = useReveal<HTMLDivElement>(); // GSAP entrance
  const picks = items.filter((i) => i.available).slice(0, 3);

  return (
    <div ref={ref} className="mx-auto flex min-h-full w-full max-w-xl flex-col items-center justify-center px-4 py-8 text-center">
      <div data-reveal className="relative">
        <div className="absolute inset-0 -z-10 scale-[2.2] rounded-full bg-emerald-400/30 blur-2xl" aria-hidden />
        <span className={cn(tile3d, "grid h-12 w-12 place-items-center rounded-xl text-emerald-300")}>
          <ShoppingBag className="h-5 w-5" />
        </span>
      </div>
      <h2 data-reveal className="mt-5 text-balance text-2xl font-semibold tracking-tight text-white md:text-[1.9rem]">
        Welcome to <span className="bg-gradient-to-b from-emerald-200 to-emerald-500 bg-clip-text text-transparent">{shop.name}</span>
      </h2>
      <p data-reveal className="mt-2 max-w-sm text-balance text-[13px] leading-relaxed text-zinc-400">
        Tell me what you&apos;re looking for. I&apos;ll find it, add it to your cart and take your payment right here.
      </p>

      <div data-reveal className="mt-4 flex flex-wrap justify-center gap-1.5 text-[11px] text-zinc-400">
        {shop.pickupEnabled && <span className={cn(glass, "flex items-center gap-1.5 rounded-full px-2.5 py-1")}><Store className="h-3 w-3 text-emerald-300" /> Pickup</span>}
        {shop.deliveryEnabled && (
          <span className={cn(glass, "flex items-center gap-1.5 rounded-full px-2.5 py-1")}>
            <Truck className="h-3 w-3 text-emerald-300" /> Delivery{shop.zones.length ? ` from ${[...shop.zones].sort((a, b) => a.feeLabel.localeCompare(b.feeLabel, undefined, { numeric: true }))[0].feeLabel}` : ""}
          </span>
        )}
      </div>
      {shop.note && <p data-reveal className="mt-3 max-w-sm text-[12px] text-zinc-500">{shop.note}</p>}

      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <button type="button" data-reveal onClick={() => onPick("What do you have?")} className={cn(glass, glassLift, "rounded-full px-3.5 py-1.5 text-[12px] text-zinc-200")}>
          What do you have?
        </button>
        {picks.map((it) => (
          <button key={it.id} type="button" data-reveal onClick={() => onPick(`I'd like a ${it.name}.`)} className={cn(glass, glassLift, "rounded-full px-3.5 py-1.5 text-[12px] text-zinc-200")}>
            {it.name} <span className="ml-1 text-emerald-300">{it.priceLabel}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
