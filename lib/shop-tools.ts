// lib/shop-tools.ts
//
// The AI tools for the shop. TWO different assistants use them:
//
//   createBuyerTools()       the BUYER's shopping assistant on /s/<shop> (public, no login)
//       search_items, set_cart_item, view_cart, set_details, place_order
//
//   createShopSellerTools()  the SELLER's assistant in the chat app (added to lib/ai/tools.ts)
//       add_items, update_item, remove_item, list_items, update_shop,
//       list_shop_orders, update_order_status
//
// As with every tool in Virel the AI only ASKS; these functions validate and do the
// work. Buyers' tools can only touch THIS shop's catalog and THIS buyer's cart, and
// every price, stock level and total is read from the database (lib/shop.ts).
import "server-only";
import { tool } from "ai";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatMoney, toCents } from "@/lib/products";
import {
  buildCartView,
  deliveryFeeFor,
  ensureShop,
  fetchShopOrders,
  loadCart,
  placeOrder,
  saveCart,
  searchItems,
  shopInfo,
  shopLink,
  shopName,
  toItemView,
  updateOrderStatus,
  type ShopRow,
} from "@/lib/shop";
import type { OrderStatus } from "@/lib/shop-types";
import { logActivity } from "@/lib/activity";

// =====================================================================
// THE BUYER'S TOOLS
// =====================================================================
export function createBuyerTools(ctx: { db: SupabaseClient; shop: ShopRow; chatId: string; appUrl: string }) {
  const { db, shop, chatId } = ctx;

  return {
    search_items: tool({
      description:
        "Search this shop's catalog for what the buyer wants. Use the buyer's own words. With no query it returns the catalog. Offer only what this returns.",
      inputSchema: z.object({ query: z.string().max(80).optional() }),
      execute: async ({ query }) => ({ ok: true as const, items: await searchItems(db, shop.id, query, 12), shopOpen: shop.shop_open }),
    }),

    set_cart_item: tool({
      description: "Put an item in the buyer's cart, change its quantity, or remove it (quantity 0). Use the exact itemId from search_items.",
      inputSchema: z.object({
        itemId: z.string().uuid(),
        quantity: z.number().int().min(0).max(50),
      }),
      execute: async ({ itemId, quantity }) => {
        const { data: item } = await db.from("shop_items").select("*").eq("id", itemId).eq("seller_id", shop.id).eq("active", true).maybeSingle();
        if (!item) return { ok: false as const, error: "That item isn't sold here." };

        if (quantity > 0 && item.stock !== null && quantity > item.stock) {
          return { ok: false as const, error: item.stock === 0 ? `${item.name} is sold out.` : `Only ${item.stock} of ${item.name} left.` };
        }

        const cart = await loadCart(db, chatId, shop.id);
        cart.items = cart.items.filter((i) => i.itemId !== itemId);
        if (quantity > 0) cart.items.push({ itemId, qty: quantity });
        await saveCart(db, cart);

        return { ok: true as const, cart: await buildCartView(db, shop, cart) };
      },
    }),

    view_cart: tool({
      description: "Show the buyer's cart with the real prices, delivery fee and total, and what is still needed before ordering.",
      inputSchema: z.object({}),
      execute: async () => ({ ok: true as const, cart: await buildCartView(db, shop, await loadCart(db, chatId, shop.id)) }),
    }),

    set_details: tool({
      description:
        "Save how the buyer wants to receive the order (pickup or delivery) and their details. Only save what the buyer actually told you. Can be called more than once.",
      inputSchema: z.object({
        method: z.enum(["pickup", "delivery"]).optional(),
        zone: z.string().max(60).optional().describe("The delivery area, exactly as the shop offers it"),
        name: z.string().min(1).max(80).optional(),
        email: z.string().email().max(120).optional(),
        phone: z.string().max(30).optional(),
        address: z.string().max(200).optional(),
      }),
      execute: async (input) => {
        if (input.method === "pickup" && !shop.pickup_enabled) return { ok: false as const, error: "This shop doesn't offer pickup." };
        if (input.method === "delivery" && !shop.delivery_enabled) return { ok: false as const, error: "This shop doesn't offer delivery." };

        const cart = await loadCart(db, chatId, shop.id);
        if (input.method) cart.fulfillment = input.method;

        if (input.zone !== undefined) {
          const check = deliveryFeeFor(shop, input.zone, 0);
          if (!check.ok) return { ok: false as const, error: check.error };
          cart.zone = check.zone ?? input.zone;
        }

        cart.buyer = {
          ...cart.buyer,
          ...(input.name ? { name: input.name.trim() } : {}),
          ...(input.email ? { email: input.email.trim() } : {}),
          ...(input.phone ? { phone: input.phone.trim() } : {}),
          ...(input.address ? { address: input.address.trim() } : {}),
        };
        await saveCart(db, cart);

        return { ok: true as const, cart: await buildCartView(db, shop, cart) };
      },
    }),

    place_order: tool({
      description:
        "Place the order and get the PayPal payment button for the buyer. Only after the cart and details are complete and the buyer agreed to the total. Reserves the stock for 15 minutes.",
      inputSchema: z.object({}),
      execute: async () => {
        const result = await placeOrder(db, shop, chatId, ctx.appUrl);
        if (!result.ok) return result;
        return { ok: true as const, checkout: { orderRef: result.orderRef, totalLabel: result.totalLabel, payUrl: result.payUrl, minutes: result.minutes } };
      },
    }),
  };
}

// =====================================================================
// THE SELLER'S TOOLS (merged into createTools in lib/ai/tools.ts)
// =====================================================================
const zoneSchema = z.object({
  name: z.string().min(1).max(60).describe("Area name, e.g. 'Wuse' or 'City centre'"),
  feeUsd: z.number().min(0).max(200).describe("Delivery fee for this area in US dollars"),
});

const itemInput = z.object({
  name: z.string().min(1).max(80),
  priceUsd: z.number().positive().describe("Price per unit in US dollars"),
  stock: z.number().int().min(0).max(100000).optional().describe("How many are in stock. Leave out if unlimited."),
  description: z.string().max(300).optional(),
  category: z.string().max(40).optional().describe("A short group such as 'Chargers' or 'Snacks'"),
});

const MIN_ITEM_CENTS = 50; // $0.50

export function createShopSellerTools(ctx: { db: SupabaseClient; sellerId: string; appUrl: string; maxPriceCents: number }) {
  const { db, sellerId } = ctx;

  /** Checks an item's price against the minimum and this seller's limit. */
  const priceError = (usd: number): string | null => {
    const cents = toCents(usd);
    if (cents < MIN_ITEM_CENTS) return "The minimum price is $0.50.";
    if (cents > ctx.maxPriceCents) return `The maximum price on this account is ${formatMoney(ctx.maxPriceCents)}.`;
    return null;
  };

  return {
    add_items: tool({
      description:
        "Add several items to the shop catalog in ONE call (gadgets, accessories, food...). If an item with the same name already exists its price and stock are updated instead. Ask the seller for any missing prices first.",
      inputSchema: z.object({ items: z.array(itemInput).min(1).max(40) }),
      execute: async ({ items }) => {
        const shop = await ensureShop(db, sellerId);
        const { data: existing } = await db.from("shop_items").select("id, name").eq("seller_id", sellerId).eq("active", true);
        const byName = new Map((existing ?? []).map((e: any) => [e.name.toLowerCase(), e.id as string]));

        const errors: string[] = [];
        const toInsert: any[] = [];
        let updated = 0;
        const touched: any[] = [];

        for (const it of items) {
          const err = priceError(it.priceUsd);
          if (err) {
            errors.push(`${it.name}: ${err}`);
            continue;
          }
          const row = {
            name: it.name.trim(),
            price_cents: toCents(it.priceUsd),
            description: it.description ?? null,
            category: it.category ?? null,
            ...(it.stock !== undefined ? { stock: it.stock } : {}),
          };
          const id = byName.get(it.name.trim().toLowerCase());
          if (id) {
            const { data } = await db.from("shop_items").update(row).eq("id", id).eq("seller_id", sellerId).select("*").single();
            if (data) {
              updated++;
              touched.push(data);
            }
          } else {
            toInsert.push({ ...row, seller_id: sellerId, stock: it.stock ?? null });
          }
        }

        let added = 0;
        if (toInsert.length) {
          const { data, error } = await db.from("shop_items").insert(toInsert).select("*");
          if (error) return { ok: false as const, error: "I couldn't save those items. Please try again." };
          added = data?.length ?? 0;
          touched.push(...(data ?? []));
        }

        if (added + updated === 0) return { ok: false as const, error: errors.join(" ") || "Nothing was saved." };
        await logActivity(db, {
          sellerId,
          kind: "shop_items_added",
          message: `${added ? `Added ${added} item${added === 1 ? "" : "s"} to your shop` : "Updated your shop items"}${updated && added ? `, updated ${updated}` : ""}: ${touched.slice(0, 4).map((t) => t.name).join(", ")}${touched.length > 4 ? "…" : ""}`,
        });
        return { ok: true as const, added, updated, errors, items: touched.map(toItemView), shopLink: shopLink(shop, ctx.appUrl) };
      },
    }),

    update_item: tool({
      description: "Change one catalog item: its name, price, stock, description or category, or hide/show it. Use the itemId from list_items or add_items.",
      inputSchema: z.object({
        itemId: z.string().uuid(),
        name: z.string().min(1).max(80).optional(),
        priceUsd: z.number().positive().optional(),
        stock: z.number().int().min(0).max(100000).nullable().optional().describe("The new stock. null means unlimited."),
        description: z.string().max(300).optional(),
        category: z.string().max(40).optional(),
        active: z.boolean().optional().describe("false hides the item from buyers"),
      }),
      execute: async ({ itemId, name, priceUsd, stock, description, category, active }) => {
        const patch: Record<string, unknown> = {};
        if (name) patch.name = name.trim();
        if (priceUsd !== undefined) {
          const err = priceError(priceUsd);
          if (err) return { ok: false as const, error: err };
          patch.price_cents = toCents(priceUsd);
        }
        if (stock !== undefined) patch.stock = stock;
        if (description !== undefined) patch.description = description;
        if (category !== undefined) patch.category = category;
        if (active !== undefined) patch.active = active;
        if (!Object.keys(patch).length) return { ok: false as const, error: "Tell me what to change." };

        const { data, error } = await db.from("shop_items").update(patch).eq("id", itemId).eq("seller_id", sellerId).select("*").maybeSingle();
        if (error || !data) return { ok: false as const, error: "I couldn't find that item in your shop." };
        await logActivity(db, { sellerId, kind: "shop_item_updated", message: `Updated the shop item “${data.name}”${data.active ? "" : " (hidden from buyers)"}` });
        return { ok: true as const, added: 0, updated: 1, errors: [] as string[], items: [toItemView(data)] };
      },
    }),

    remove_item: tool({
      description: "Remove an item from the shop. Past orders keep it. Buyers can no longer see it.",
      inputSchema: z.object({ itemId: z.string().uuid() }),
      execute: async ({ itemId }) => {
        const { data } = await db.from("shop_items").update({ active: false }).eq("id", itemId).eq("seller_id", sellerId).select("*").maybeSingle();
        if (!data) return { ok: false as const, error: "I couldn't find that item in your shop." };
        await logActivity(db, { sellerId, kind: "shop_item_removed", message: `Removed “${data.name}” from your shop` });
        return { ok: true as const, removed: data.name as string };
      },
    }),

    list_items: tool({
      description: "List the seller's shop catalog with prices and stock (including items that are sold out).",
      inputSchema: z.object({ query: z.string().max(80).optional() }),
      execute: async ({ query }) => {
        let q = db.from("shop_items").select("*").eq("seller_id", sellerId).eq("active", true);
        if (query?.trim()) q = q.ilike("name", `%${query.trim().replace(/[%,()]/g, "")}%`);
        const { data } = await q.order("category").order("name").limit(60);
        return { ok: true as const, items: (data ?? []).map(toItemView) };
      },
    }),

    update_shop: tool({
      description:
        "Change the shop's settings (name, open or closed, pickup, delivery areas and fees, free-delivery threshold, a note for buyers) and get the shop link buyers use to chat and order. Call with no fields just to get the link.",
      inputSchema: z.object({
        shopName: z.string().min(2).max(60).optional(),
        open: z.boolean().optional().describe("false closes the shop: buyers can't order"),
        pickupEnabled: z.boolean().optional(),
        deliveryEnabled: z.boolean().optional(),
        zones: z.array(zoneSchema).max(20).optional().describe("Replaces ALL delivery areas. A single area like 'Anywhere' makes a flat fee."),
        freeDeliveryOverUsd: z.number().min(0).nullable().optional().describe("Delivery is free from this order total. null removes it."),
        note: z.string().max(300).nullable().optional().describe("For buyers: pickup place, opening hours, delivery notes"),
      }),
      execute: async (input) => {
        const warnings: string[] = [];
        const patch: Record<string, unknown> = {};

        if (input.shopName) patch.shop_name = input.shopName.trim();
        if (input.open !== undefined) patch.shop_open = input.open;
        if (input.pickupEnabled !== undefined) patch.pickup_enabled = input.pickupEnabled;
        if (input.deliveryEnabled !== undefined) patch.delivery_enabled = input.deliveryEnabled;
        if (input.freeDeliveryOverUsd !== undefined) patch.free_delivery_over_cents = input.freeDeliveryOverUsd === null ? null : toCents(input.freeDeliveryOverUsd);
        if (input.note !== undefined) patch.shop_note = input.note;
        if (input.zones) {
          const names = new Set<string>();
          for (const z of input.zones) {
            if (names.has(z.name.toLowerCase())) return { ok: false as const, error: `"${z.name}" is listed twice.` };
            names.add(z.name.toLowerCase());
          }
          patch.delivery_zones = input.zones.map((z) => ({ name: z.name.trim(), feeCents: toCents(z.feeUsd) }));
        }

        await ensureShop(db, sellerId); // makes sure the shop has its address
        if (Object.keys(patch).length) {
          const { error } = await db.from("sellers").update(patch).eq("id", sellerId);
          if (error) return { ok: false as const, error: "I couldn't save those settings. Please try again." };
        }

        if (Object.keys(patch).length) await logActivity(db, { sellerId, kind: "shop_updated", message: `Updated your shop settings${input.open === false ? " (shop closed)" : input.open === true ? " (shop open)" : ""}` });
        const shop = await ensureShop(db, sellerId);
        const { count } = await db.from("shop_items").select("id", { count: "exact", head: true }).eq("seller_id", sellerId).eq("active", true);

        if (!shop.pickup_enabled && !shop.delivery_enabled) warnings.push("Both pickup and delivery are off, so buyers can't complete an order.");
        if (shop.delivery_enabled && (shop.delivery_zones ?? []).length === 0) warnings.push("Delivery is on but no delivery areas or fees are set, so delivery is free.");
        if (!count) warnings.push("Your shop has no items yet.");

        return {
          ok: true as const,
          shop: { ...shopInfo(shop), link: shopLink(shop, ctx.appUrl), itemCount: count ?? 0, warnings },
        };
      },
    }),

    list_shop_orders: tool({
      description: "List the shop's paid orders with items, buyer, delivery details and status. 'new' = paid but not confirmed yet; 'open' = not completed.",
      inputSchema: z.object({
        status: z.enum(["new", "open", "completed", "all"]).optional().describe("Default open"),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      execute: async ({ status, limit }) => {
        const map: Record<string, OrderStatus[] | undefined> = {
          new: ["paid"],
          open: ["paid", "confirmed", "ready", "out_for_delivery"],
          completed: ["completed"],
          all: undefined,
        };
        const orders = await fetchShopOrders(db, sellerId, { statuses: map[status ?? "open"], limit: limit ?? 10 });
        return { ok: true as const, orders };
      },
    }),

    update_order_status: tool({
      description:
        "Move a paid shop order forward and email the buyer: confirmed, then ready (pickup orders) or out_for_delivery (delivery orders), then completed. Orders only move forward.",
      inputSchema: z.object({
        orderRef: z.string().min(4).describe("The short order reference, for example 4F2A9C1B"),
        status: z.enum(["confirmed", "ready", "out_for_delivery", "completed"]),
      }),
      execute: async ({ orderRef, status }) => {
        const result = await updateOrderStatus(db, sellerId, orderRef, status);
        if (!result.ok) return result;
        return { ok: true as const, order: result.order, emailed: result.emailed };
      },
    }),
  };
}

export { shopName };
