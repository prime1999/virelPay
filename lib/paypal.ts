// lib/paypal.ts
//
// A small wrapper around PayPal's REST API (Orders v2). Server only.
//
// The buyer flow, in plain words:
//   1. createPayPalOrder()  -> PayPal gives us an order id and an "approve" URL
//   2. we send the buyer to that URL; they log in to PayPal and approve
//   3. PayPal sends them back to our return URL with ?token=<order id>
//   4. capturePayPalOrder() -> this is the moment the money actually moves
import "server-only";

// Sandbox = fake money for testing. Switch PAYPAL_ENV=live only when you're ready.
const BASE =
  process.env.PAYPAL_ENV === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";

// PayPal access tokens last a while, so we keep one in memory and reuse it.
let cachedToken: { value: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }

  const id = process.env.PAYPAL_CLIENT_ID;
  const secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!id || !secret) {
    throw new Error("PayPal credentials are missing. Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET.");
  }

  const res = await fetch(`${BASE}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`PayPal login failed (${res.status}). Check your client id and secret.`);

  const json = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return json.access_token;
}

/** Calls PayPal with a valid token. Returns the HTTP status and parsed JSON. */
async function paypal(path: string, init: RequestInit & { requestId?: string } = {}) {
  const token = await getAccessToken();
  const { requestId, ...rest } = init;
  const res = await fetch(`${BASE}${path}`, {
    ...rest,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      // Lets PayPal safely ignore an accidental duplicate request.
      ...(requestId ? { "PayPal-Request-Id": requestId } : {}),
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

// ---------------------------------------------------------------------
// 1. Create an order
// ---------------------------------------------------------------------
export async function createPayPalOrder(args: {
  amountCents: number;
  description: string;
  referenceId: string; // our product id, for our own bookkeeping
  returnUrl: string; // where PayPal sends the buyer after they approve
  cancelUrl: string; // where PayPal sends the buyer if they cancel
}): Promise<{ orderId: string; approveUrl: string }> {
  const { status, json } = await paypal("/v2/checkout/orders", {
    method: "POST",
    requestId: crypto.randomUUID(),
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          reference_id: args.referenceId,
          description: args.description.slice(0, 127),
          amount: { currency_code: "USD", value: (args.amountCents / 100).toFixed(2) },
        },
      ],
      // Redirect flow: the buyer leaves our site, approves on PayPal, comes back.
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: "Virel",
            user_action: "PAY_NOW",
            shipping_preference: "NO_SHIPPING", // we sell digital things / tickets
            return_url: args.returnUrl,
            cancel_url: args.cancelUrl,
          },
        },
      },
    }),
  });

  if (status !== 200 && status !== 201) {
    throw new Error(`PayPal could not create the order (${status}): ${json?.message ?? "unknown error"}`);
  }

  const links = (json.links ?? []) as { rel: string; href: string }[];
  const approve = links.find((l) => l.rel === "payer-action") ?? links.find((l) => l.rel === "approve");
  if (!approve) throw new Error("PayPal did not return an approval link.");

  return { orderId: json.id as string, approveUrl: approve.href };
}

// ---------------------------------------------------------------------
// 2. Capture an order (take the money)
// ---------------------------------------------------------------------
export type CaptureResult = {
  completed: boolean;
  captureId: string | null;
  amountCents: number;
  payerEmail: string | null;
};

function readCapture(json: any): CaptureResult {
  const capture = json?.purchase_units?.[0]?.payments?.captures?.[0];
  return {
    completed: json?.status === "COMPLETED" && capture?.status === "COMPLETED",
    captureId: capture?.id ?? null,
    amountCents: Math.round(parseFloat(capture?.amount?.value ?? "0") * 100),
    payerEmail: json?.payer?.email_address ?? null,
  };
}

export async function capturePayPalOrder(orderId: string): Promise<CaptureResult> {
  const { status, json } = await paypal(`/v2/checkout/orders/${orderId}/capture`, {
    method: "POST",
    requestId: `capture-${orderId}`, // same id every time = capturing twice is harmless
    body: "{}",
  });

  if (status === 200 || status === 201) return readCapture(json);

  // The buyer refreshed the return page: it was already captured. Read it back.
  const alreadyDone = JSON.stringify(json).includes("ORDER_ALREADY_CAPTURED");
  if (status === 422 && alreadyDone) {
    const again = await paypal(`/v2/checkout/orders/${orderId}`);
    if (again.ok) return readCapture(again.json);
  }

  throw new Error(`PayPal could not capture the order (${status}).`);
}

// ---------------------------------------------------------------------
// 3. Check a webhook really came from PayPal
// ---------------------------------------------------------------------
export async function verifyWebhook(headers: Headers, event: unknown): Promise<boolean> {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) return false; // no webhook configured, so refuse everything

  const { ok, json } = await paypal("/v1/notifications/verify-webhook-signature", {
    method: "POST",
    body: JSON.stringify({
      auth_algo: headers.get("paypal-auth-algo"),
      cert_url: headers.get("paypal-cert-url"),
      transmission_id: headers.get("paypal-transmission-id"),
      transmission_sig: headers.get("paypal-transmission-sig"),
      transmission_time: headers.get("paypal-transmission-time"),
      webhook_id: webhookId,
      webhook_event: event,
    }),
  });
  return ok && json?.verification_status === "SUCCESS";
}

// ---------------------------------------------------------------------
// 4. Payouts: send money from the Virel PayPal account to a seller's PayPal email
// ---------------------------------------------------------------------
// Needs the "Payouts" feature enabled on your PayPal app (Apps & Credentials, your app,
// Features) and enough balance in the PayPal business account. In the sandbox the
// receiver must be a sandbox account email.
//
// sender_batch_id is OUR withdrawal id, so PayPal refuses to pay the same withdrawal
// twice even if we accidentally send the request twice.
export async function createPayout(args: {
  email: string;
  amountCents: number;
  withdrawalId: string;
}): Promise<{ batchId: string }> {
  const note = "Your Virel earnings";
  const { status, json } = await paypal("/v1/payments/payouts", {
    method: "POST",
    body: JSON.stringify({
      sender_batch_header: {
        sender_batch_id: `virel-${args.withdrawalId}`,
        email_subject: "Your Virel payout has arrived",
        email_message: note,
      },
      items: [
        {
          recipient_type: "EMAIL",
          receiver: args.email,
          amount: { value: (args.amountCents / 100).toFixed(2), currency: "USD" },
          note,
          sender_item_id: args.withdrawalId,
        },
      ],
    }),
  });

  if (status !== 201 && status !== 200) {
    // PayPal's error name tells us why (INSUFFICIENT_FUNDS, AUTHORIZATION_ERROR, ...).
    const reason = json?.name ?? json?.message ?? `HTTP ${status}`;
    throw new Error(String(reason));
  }
  return { batchId: json?.batch_header?.payout_batch_id ?? "" };
}
