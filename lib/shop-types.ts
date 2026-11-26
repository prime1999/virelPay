// lib/shop-types.ts
// Types and labels for the shop, shared by the server (lib/shop.ts) and the browser
// (buyer chat, order page, seller cards and panel). No secrets, no server-only code.

export type DeliveryZone = { name: string; feeCents: number };

/** What a buyer (and the buyer's AI) may know about a shop. */
export type ShopInfo = {
  slug: string;
  name: string;
  open: boolean;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  zones: { name: string; feeLabel: string }[];
  freeOverLabel: string | null;
  note: string | null;
};

export type ItemView = {
  id: string;
  name: string;
  description: string;
  category: string;
  priceCents: number;
  priceLabel: string;
  stock: number | null; // null = unlimited
  available: boolean; // in stock and active
  active: boolean;
};

export type CartLine = {
  itemId: string;
  name: string;
  qty: number;
  unitLabel: string;
  lineLabel: string;
  available: number | null; // stock left, null = unlimited
  ok: boolean;
  issue?: string;
};

export type CartView = {
  lines: CartLine[];
  subtotalCents: number;
  subtotalLabel: string;
  fulfillment: "pickup" | "delivery" | null;
  zone: string | null;
  deliveryFeeCents: number;
  deliveryFeeLabel: string;
  totalCents: number;
  totalLabel: string;
  buyer: { name?: string; email?: string; phone?: string; address?: string };
  /** things we still need before the order can be placed */
  missing: string[];
  /** problems with the items themselves (out of stock...) */
  problems: string[];
  ready: boolean;
};

export type OrderStatus =
  | "awaiting_payment"
  | "paid"
  | "confirmed"
  | "ready"
  | "out_for_delivery"
  | "completed"
  | "canceled"
  | "expired"
  | "failed";

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  awaiting_payment: "Awaiting payment",
  paid: "Paid, new",
  confirmed: "Confirmed",
  ready: "Ready for pickup",
  out_for_delivery: "Out for delivery",
  completed: "Completed",
  canceled: "Canceled",
  expired: "Expired",
  failed: "Payment failed",
};

/** The steps an order moves through, by how it is fulfilled. */
export const ORDER_FLOW: Record<"pickup" | "delivery", OrderStatus[]> = {
  pickup: ["paid", "confirmed", "ready", "completed"],
  delivery: ["paid", "confirmed", "out_for_delivery", "completed"],
};

export type ShopOrderView = {
  id: string;
  ref: string; // short reference such as 4F2A9C1B
  token: string;
  status: OrderStatus;
  statusLabel: string;
  buyer: string;
  email: string;
  phone: string | null;
  fulfillment: "pickup" | "delivery";
  zone: string | null;
  address: string | null;
  items: { name: string; qty: number; unitLabel: string }[];
  itemsLabel: string;
  deliveryFeeLabel: string;
  totalLabel: string;
  createdAt: string;
  paidAt: string | null;
  /** the next status the seller can move it to, if any */
  next: OrderStatus | null;
};

/** The next step for an order, or null when it can't move forward. */
export function nextOrderStatus(status: OrderStatus, fulfillment: "pickup" | "delivery"): OrderStatus | null {
  const flow = ORDER_FLOW[fulfillment];
  const i = flow.indexOf(status);
  return i === -1 || i === flow.length - 1 ? null : flow[i + 1];
}

/** What the seller's panel shows about their shop (business-wide). */
export type ShopPanelData = {
  link: string | null; // null until the shop has an address
  info: ShopInfo | null;
  items: ItemView[];
  orders: ShopOrderView[];
};
