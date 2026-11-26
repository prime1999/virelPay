// lib/email-templates.ts
//
// Builds the HTML and plain-text versions of Virel's emails:
//   buyerEmail()       the buyer's purchase confirmation (receipt, tickets, links)
//   sellerSaleEmail()  "you made a sale"
//   sellerAlertEmail() "a delivery needs your attention"
//   testEmail()        the "is email working?" check
//
// Email HTML is old-fashioned on purpose: tables and inline styles are the
// only things every email app (Gmail, Outlook, Apple Mail) renders reliably.
// It uses a light card so it looks right in both light and dark email apps.

const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type LayoutOptions = {
  title: string; // big heading
  intro: string; // paragraph under the heading
  rows?: { label: string; value: string }[]; // receipt-style lines
  paragraphs?: string[]; // extra paragraphs
  links?: { label: string; url: string }[]; // a list of links (tickets, access link)
  cta?: { label: string; url: string }; // the big button
  footer?: string;
};

export function renderEmail(o: LayoutOptions): { html: string; text: string } {
  const rows = (o.rows ?? [])
    .map(
      (r) => `<tr>
        <td style="padding:8px 0;color:#6b7280;font-size:14px;">${escape(r.label)}</td>
        <td style="padding:8px 0;color:#111827;font-size:14px;text-align:right;font-weight:600;">${escape(r.value)}</td>
      </tr>`,
    )
    .join("");

  const paragraphs = (o.paragraphs ?? [])
    .map((p) => `<p style="margin:16px 0 0;font-size:15px;line-height:1.6;color:#374151;">${escape(p)}</p>`)
    .join("");

  const links = (o.links ?? []).length
    ? `<ul style="margin:16px 0 0;padding:0;list-style:none;">${o.links!
        .map(
          (l) =>
            `<li style="margin:6px 0;"><a href="${escape(l.url)}" style="color:#16a34a;font-size:14px;font-weight:600;text-decoration:underline;">${escape(l.label)}</a></li>`,
        )
        .join("")}</ul>`
    : "";

  const button = o.cta
    ? `<p style="margin:28px 0 8px;"><a href="${escape(o.cta.url)}"
         style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:13px 24px;border-radius:10px;">
         ${escape(o.cta.label)}</a></p>
       <p style="margin:0;color:#6b7280;font-size:12px;word-break:break-all;">Or open: ${escape(o.cta.url)}</p>`
    : "";

  const footer = o.footer ?? "You are receiving this because of a purchase or an action on Virel.";

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f3f4f6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;padding:32px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
        <tr><td>
          <p style="margin:0 0 20px;font-size:13px;font-weight:700;letter-spacing:.06em;color:#16a34a;">VIREL</p>
          <h1 style="margin:0 0 12px;font-size:24px;line-height:1.25;color:#111827;">${escape(o.title)}</h1>
          <p style="margin:0;font-size:15px;line-height:1.6;color:#374151;">${escape(o.intro)}</p>
          ${rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;border-top:1px solid #e5e7eb;">${rows}</table>` : ""}
          ${paragraphs}
          ${links}
          ${button}
          <p style="margin:28px 0 0;padding-top:16px;border-top:1px solid #e5e7eb;color:#9ca3af;font-size:12px;line-height:1.5;">${escape(footer)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  const text = [
    o.title,
    "",
    o.intro,
    ...(o.rows?.length ? ["", ...o.rows.map((r) => `${r.label}: ${r.value}`)] : []),
    ...(o.paragraphs?.length ? ["", ...o.paragraphs] : []),
    ...(o.links?.length ? ["", ...o.links.map((l) => `${l.label}: ${l.url}`)] : []),
    ...(o.cta ? ["", `${o.cta.label}: ${o.cta.url}`] : []),
    "",
    footer,
  ].join("\n");

  return { html, text };
}

// ---------------------------------------------------------------------
// The buyer's purchase email
// ---------------------------------------------------------------------
export function buyerEmail(a: {
  business: string;
  productTitle: string;
  quantity: number;
  totalLabel: string;
  orderRef: string;
  purchaseUrl: string; // the success page: receipt, tickets, everything
  tickets: { code: string; url: string }[];
  accessUrl?: string;
  thankYou?: string;
  eventDate?: string;
  venue?: string;
  /** For payment plans: e.g. "This was your final payment. Thank you!" */
  planNote?: string;
}) {
  const rows = [
    { label: "Item", value: a.productTitle },
    ...(a.quantity > 1 ? [{ label: "Quantity", value: String(a.quantity) }] : []),
    { label: "Total", value: a.totalLabel },
    { label: "Order", value: `#${a.orderRef}` },
    ...(a.eventDate ? [{ label: "When", value: a.eventDate }] : []),
    ...(a.venue ? [{ label: "Where", value: a.venue }] : []),
  ];

  const links = [
    ...a.tickets.map((t, i) => ({ label: `Ticket ${i + 1} of ${a.tickets.length} (${t.code})`, url: t.url })),
    ...(a.accessUrl ? [{ label: "Open your purchase", url: a.accessUrl }] : []),
  ];

  return renderEmail({
    title: "Thank you for your purchase",
    intro: `${a.business} received your payment. Here are the details.`,
    rows,
    paragraphs: [...(a.planNote ? [a.planNote] : []), ...(a.thankYou ? [a.thankYou] : [])],
    links,
    cta: { label: "View your receipt and tickets", url: a.purchaseUrl },
    footer: `Questions? Just reply to this email and it goes to ${a.business}.`,
  });
}

// ---------------------------------------------------------------------
// Emails to the seller
// ---------------------------------------------------------------------
export function sellerSaleEmail(a: { productTitle: string; quantity: number; totalLabel: string; buyer: string; orderRef: string; appUrl: string; note?: string }) {
  return renderEmail({
    title: a.note ? "You received a payment" : "You made a sale",
    intro: a.note ?? `${a.buyer} bought ${a.quantity > 1 ? `${a.quantity} × ` : ""}${a.productTitle}.`,
    rows: [
      { label: "Total", value: a.totalLabel },
      { label: "Order", value: `#${a.orderRef}` },
    ],
    cta: { label: "Open Virel", url: `${a.appUrl}/app` },
    footer: "You can turn these emails off by asking Virel: “stop emailing me about sales”.",
  });
}

export function sellerAlertEmail(a: { orderRef: string; buyer: string; step: string; problem: string; productTitle: string; appUrl: string }) {
  return renderEmail({
    title: "A delivery needs your attention",
    intro: `Virel could not finish a step after a payment for ${a.productTitle}. The buyer has paid, but this step did not complete.`,
    rows: [
      { label: "Order", value: `#${a.orderRef}` },
      { label: "Buyer", value: a.buyer },
      { label: "Step", value: a.step },
      { label: "Problem", value: a.problem },
    ],
    paragraphs: ["Open Virel and say “retry order " + a.orderRef + "” to try again, or fix the problem first if it needs a change."],
    cta: { label: "Open Virel", url: `${a.appUrl}/app` },
    footer: "You can turn these alerts off by asking Virel: “stop emailing me about failures”.",
  });
}

// ---------------------------------------------------------------------
// Payment plans (deposits and installments)
// ---------------------------------------------------------------------
/** Sent to the buyer for every part that does NOT trigger delivery yet. */
export function installmentReceivedEmail(a: {
  business: string;
  productTitle: string;
  seq: number;
  count: number;
  amountLabel: string;
  paidLabel: string;
  remainingLabel: string;
  next?: { label: string; amountLabel: string; dueLabel: string };
  deliveryNote: string; // when they will receive their purchase
  planUrl: string;
  orderRef: string;
}) {
  return renderEmail({
    title: `Payment ${a.seq} of ${a.count} received`,
    intro: `${a.business} received your payment of ${a.amountLabel} for ${a.productTitle}.`,
    rows: [
      { label: "Paid so far", value: a.paidLabel },
      { label: "Still to pay", value: a.remainingLabel },
      ...(a.next ? [{ label: `Next: ${a.next.label}`, value: `${a.next.amountLabel}, due ${a.next.dueLabel}` }] : []),
      { label: "Order", value: `#${a.orderRef}` },
    ],
    paragraphs: [a.deliveryNote, "You can pay the next part, or see your whole plan, any time from the link below."],
    cta: { label: "View your payment plan", url: a.planUrl },
    footer: `Questions? Just reply to this email and it goes to ${a.business}.`,
  });
}

/** A reminder that the next part is coming up or overdue. */
export function installmentReminderEmail(a: {
  business: string;
  productTitle: string;
  label: string;
  amountLabel: string;
  dueLabel: string;
  overdue: boolean;
  planUrl: string;
  orderRef: string;
}) {
  return renderEmail({
    title: a.overdue ? "Your payment is overdue" : "Your next payment is coming up",
    intro: a.overdue
      ? `Your payment for ${a.productTitle} with ${a.business} was due on ${a.dueLabel}. You can pay it now with the button below.`
      : `Your next payment for ${a.productTitle} with ${a.business} is due on ${a.dueLabel}.`,
    rows: [
      { label: "Payment", value: a.label },
      { label: "Amount", value: a.amountLabel },
      { label: "Due", value: a.dueLabel },
      { label: "Order", value: `#${a.orderRef}` },
    ],
    cta: { label: `Pay ${a.amountLabel} now`, url: a.planUrl },
    footer: `Already paid or have a question? Reply to this email and it goes to ${a.business}.`,
  });
}

// ---------------------------------------------------------------------
// The shop (physical goods and food)
// ---------------------------------------------------------------------
/** The buyer's order confirmation. */
export function shopOrderBuyerEmail(a: {
  business: string;
  ref: string;
  lines: { label: string; value: string }[]; // "2 × Charger" -> "$24.00"
  totalLabel: string;
  fulfillment: "pickup" | "delivery";
  address: string | null;
  note: string | null; // the seller's pickup or delivery note
  orderUrl: string;
}) {
  const how =
    a.fulfillment === "delivery"
      ? `It will be delivered to: ${a.address ?? "your address"}.`
      : "You chose pickup. The seller will tell you when it is ready.";
  return renderEmail({
    title: "Order confirmed",
    intro: `${a.business} received your payment. Thank you!`,
    rows: [...a.lines, { label: "Total paid", value: a.totalLabel }, { label: "Order", value: `#${a.ref}` }],
    paragraphs: [how, ...(a.note ? [a.note] : [])],
    cta: { label: "Track your order", url: a.orderUrl },
    footer: `Questions? Just reply to this email and it goes to ${a.business}.`,
  });
}

/** Tells the seller a new order is waiting. */
export function shopOrderSellerEmail(a: {
  buyer: string;
  phone: string | null;
  ref: string;
  lines: { label: string; value: string }[];
  totalLabel: string;
  fulfillment: "pickup" | "delivery";
  address: string | null;
  appUrl: string;
}) {
  return renderEmail({
    title: "New order",
    intro: `${a.buyer} paid for an order. Please confirm it and get it ready.`,
    rows: [
      ...a.lines,
      { label: "Total", value: a.totalLabel },
      { label: "Order", value: `#${a.ref}` },
      { label: "How", value: a.fulfillment === "delivery" ? "Delivery" : "Pickup" },
      ...(a.address ? [{ label: "Address", value: a.address }] : []),
      ...(a.phone ? [{ label: "Phone", value: a.phone }] : []),
    ],
    paragraphs: [`To update the buyer, tell Virel: “mark order ${a.ref} as confirmed”.`],
    cta: { label: "Open Virel", url: `${a.appUrl}/app` },
    footer: "You can turn these emails off by asking Virel: “stop emailing me about sales”.",
  });
}

/** Tells the buyer their order moved on. */
export function shopStatusEmail(a: { business: string; ref: string; status: "confirmed" | "ready" | "out_for_delivery" | "completed"; orderUrl: string }) {
  const copy = {
    confirmed: { title: "Your order is confirmed", intro: `${a.business} confirmed your order and is getting it ready.` },
    ready: { title: "Your order is ready for pickup", intro: `${a.business} has your order ready for pickup.` },
    out_for_delivery: { title: "Your order is on its way", intro: `${a.business} has sent your order out for delivery.` },
    completed: { title: "Your order is complete", intro: `${a.business} marked your order as complete. Thank you!` },
  }[a.status];
  return renderEmail({
    title: copy.title,
    intro: copy.intro,
    rows: [{ label: "Order", value: `#${a.ref}` }],
    cta: { label: "View your order", url: a.orderUrl },
    footer: `Questions? Just reply to this email and it goes to ${a.business}.`,
  });
}

/** The message sent by the "send a test email" check. */
export function testEmail(appUrl: string) {
  return renderEmail({
    title: "Your Virel emails are working",
    intro: "This is a test message. If you can read it, Virel can email your buyers.",
    rows: [
      { label: "Sent through", value: process.env.EMAIL_PROVIDER === "gmail" ? "Gmail" : "Development mode" },
      { label: "Sent at", value: new Date().toUTCString() },
    ],
    cta: { label: "Open Virel", url: `${appUrl}/app` },
  });
}
