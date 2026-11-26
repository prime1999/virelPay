# Virel

**Describe what you sell. Virel sets it up, delivers it, and tells you when something needs you.**

Virel is an AI assistant for independent creatives and small sellers. The seller chats; Virel turns what they say into a working sales workflow (a payment page, a deposit and balance, installments, or a whole shop that buyers chat with) and then operates it:

```
Describe  ->  Configure  ->  Publish  ->  Sell  ->  Fulfill  ->  Monitor
  (chat)      (AI tools)    (link+QR)   (PayPal)   (runner,      (status,
                                                    emails)       attention)
```

> **Status: written, not yet run.** This code was written without being able to install packages or run the app, so expect a few small type or import errors on your first `npm run dev`. Section 12 lists the likeliest ones. Nothing below is "proven" until you have made a sandbox purchase end to end.

---

## 1. Where each feature lives (read this first)

This table is the map for refining the product. For every feature: what it does, which files implement it, and how to change it.

### A. Setting up an offer by chatting

| | |
|---|---|
| **What it does** | The seller describes what they sell. The AI saves a **draft** product (title, kind, price, seats, description, what buyers get, after-payment steps), the seller approves, and publishing gives a payment link and QR code. |
| **Where** | `lib/ai/tools.ts`: `create_product`, `update_product`, `publish_product`, `pause_product`, `list_products`. `lib/ai/system-prompt.ts`: how the AI behaves. `lib/products.ts`: product kinds, after-payment steps, types and helpers. Table: `structures` (a product is one row; extras live in its `config` JSON). |
| **How it works** | The AI only *asks* for a tool; the tool validates the arguments with Zod, filters by the logged-in seller, checks the price limit (`sellers.max_price_cents`) and writes to the database. A product starts as `draft`; only `publish_product` makes it `live`. |
| **To refine** | **New product kind:** add it to `PRODUCT_KINDS` and `KIND_LABELS` in `lib/products.ts`, add its default steps in `defaultActions()`, and add it to the `CHECK` on `structures.kind` in the SQL. **Different behaviour:** edit the rules in `system-prompt.ts`. |

### B. The buyer's payment page and checkout

| | |
|---|---|
| **What it does** | A public page at `/pay/<slug>` shows what the buyer is paying for, what they get, what happens next, quantity (tickets), an email field and the PayPal button. Shows "Only N left" and "Sold out". |
| **Where** | `app/pay/[slug]/page.tsx` (page), `components/pay/pay-form.tsx` (checkout card), `app/api/pay/create/route.ts` (starts the payment), `lib/paypal.ts` (PayPal calls). SQL: `create_pending_payment()`. |
| **How it works** | The browser never sends a price. The server reads the price from the database, creates the PayPal order, then `create_pending_payment()` reserves the seats inside a row lock (held 15 minutes) so two buyers can't take the last seat. |
| **To refine** | Page layout and wording: `app/pay/[slug]/page.tsx`. Checkout fields: `pay-form.tsx` and the `bodySchema` in `api/pay/create/route.ts`. |

### C. Verified payment (never trust the redirect)

| | |
|---|---|
| **What it does** | After the buyer approves on PayPal, the server captures the payment and records it. The success page only shows a purchase if the database says it is `completed`. |
| **Where** | `app/api/pay/return/route.ts` (buyer comes back), `app/api/webhooks/paypal/route.ts` (PayPal tells us itself), SQL `record_payment()`, `fail_payment()`. |
| **How it works** | `record_payment()` is **one database transaction**: it checks the captured amount matches, marks the payment paid, credits the ledger, issues tickets, queues the after-payment steps and writes the activity log. It is **idempotent**: the return route and the webhook can both call it and a sale is counted once. |
| **To refine** | Add logic that must happen on every sale inside `record_payment()` (SQL), or as a new fulfillment step (see D). |

### D. The fulfillment runner (the heart of the product)

| | |
|---|---|
| **What it does** | After a payment, Virel **runs** each after-payment step, **records the result**, **retries** temporary failures, and **warns the seller** when a step can't be completed. Virel never claims something was delivered unless a row says `done`. |
| **Where** | `lib/fulfillment.ts` (`runFulfillment`, `scheduleFulfillment`, `retryForSeller`, `sweepFulfillments`). Table: `fulfillments` (`action`, `status`, `attempts`, `last_error`, `last_attempt_at`, `alerted_at`). SQL: `supabase/migrations/20261030000000_fulfillment_ops.sql`. Triggered from `app/api/pay/return/route.ts` and `app/api/webhooks/paypal/route.ts`. |
| **How it works** | 1) `record_payment()` queues one row per step. 2) The return route and the webhook call `scheduleFulfillment()`, which uses Next.js `after()` to run the steps **after** the buyer already has their page. 3) For each step: **claim** it (an atomic update from `pending` to `processing`, so two requests can't both run it), run its handler, then set `done` or `failed` with the error. 4) Network steps (emails) retry up to 3 times on timeouts, but not on errors that can't be fixed by retrying (wrong password, bad address). 5) A failure writes to the activity log and emails the seller **once**. 6) A daily job (`/api/fulfillment/sweep`) re-runs anything left `pending` and sends installment reminders. |
| **The steps** | `ticket` (one per unit; repairs missing ones), `email_buyer` (always added), `access_link` / `redirect` / `show_message` (check the seller really provided what they promised, so a missing link is caught before a buyer finds an empty button), `receipt` (shown on the buyer's page), `notify_seller` (email the seller about the sale). |
| **To refine** | **New step:** add the name to `ACTIONS` and `ACTION_INFO` in `lib/products.ts`, add a handler to `HANDLERS` in `lib/fulfillment.ts`, add it to `RUN_ORDER`, and add a label in `ACTION_LABELS` in `lib/ops.ts`. Retry count and delays: `executeStep()`. |

### E. Email (Gmail SMTP)

| | |
|---|---|
| **What it does** | Emails the buyer their receipt, ticket links, access link and thank-you message (replies go to the seller). Emails the seller about sales and failures. |
| **Where** | `lib/email.ts` (sending), `lib/email-templates.ts` (`buyerEmail`, `sellerSaleEmail`, `sellerAlertEmail`, `testEmail`), `app/api/email/test/route.ts` (send yourself a test). |
| **How it works** | `sendEmail()` is the only place that sends. `EMAIL_PROVIDER=gmail` sends through Gmail with an app password; `console` prints emails in the server log (nothing is sent; the step is recorded as simulated). It always **awaits** the send (Vercel can pause a function once it responds) and never throws; it returns `{ ok, error, retryable }`. Gmail sends from your Virel Gmail address; only the display name changes per seller, and the seller's email is the Reply-To. |
| **Demo switch** | `EMAIL_SIMULATE_FAILURE=true` makes every email fail on purpose, so you can show Virel catching a failed delivery (see section 7). |
| **To refine** | Wording and design: `lib/email-templates.ts`. A different provider: add a branch in `sendEmail()`. |

### F. Business status ("how are my sales, is anything wrong?")

| | |
|---|---|
| **What it does** | Answers from the database: sales, revenue, how many orders were delivered, how many have problems, how many are still delivering, seats left, and how many things need attention. |
| **Where** | `lib/ops.ts` `statusReport()`, AI tool `get_status`, chat card `StatusCard` in `components/app/tool-cards.tsx`. |
| **To refine** | Periods are `today` (since midnight **UTC**), `week`, `month`, `all` (`periodStart()` in `lib/ops.ts`). Storing the seller's time zone would make "today" exact. |

### G. Orders

| | |
|---|---|
| **What it does** | Lists paid orders and shows each order's delivery steps. Sellers refer to orders by a short reference such as `3FA9B2C1`. |
| **Where** | `lib/ops.ts` `fetchOrders()`, `findOrder()`. AI tools `list_orders` (filter by product, period, problems only) and `get_order`. Cards `OrdersCard`, `OrderCard`; the panel's **Orders** tab (`components/app/side-panel.tsx`). |
| **Not built** | A separate customers table. A buyer is identified by the email on each order. |

### H. Exception handling: "needs attention"

| | |
|---|---|
| **What it does** | Surfaces what the seller should look at: failed or stuck deliveries, failed payments, live products that promise a link they don't have, and warnings (for example over capacity). |
| **Where** | `lib/ops.ts` `getAttention()`, AI tool `needs_attention`, `AttentionCard`, the panel's Orders tab (red count badge), and the alert email in `lib/fulfillment.ts` `alertSeller()` using `sellerAlertEmail()`. |
| **To refine** | **New kind of exception:** add a check in `getAttention()` and its type in `lib/ops-types.ts`. |

### I. Retry and resend

| | |
|---|---|
| **What it does** | The seller says "retry order 3FA9B2C1", or clicks **Retry** in the panel; Virel re-runs the failed steps. Resending an email that already succeeded needs the seller's agreement (the AI is told to ask first). |
| **Where** | AI tool `retry_delivery`, API `app/api/fulfillment/retry/route.ts` (panel button), both through `retryForSeller()` in `lib/fulfillment.ts`, which first checks the order belongs to the seller. |

### J. Notification settings

| | |
|---|---|
| **What it does** | Two switches, both on by default: "alert me when a delivery fails" and "email me for every sale". |
| **Where** | Columns `sellers.notify_failures`, `sellers.notify_sales`. Changed in chat (`update_settings` tool) or in the panel's Page tab (shadcn `Switch`, `app/api/settings/route.ts`). Read by `lib/fulfillment.ts`. |

### K. The chat interface

| | |
|---|---|
| **What it does** | A Claude-style chat: sidebar of chats, centred reading column, streaming answers, cards for tool results, a rounded composer, and a right panel. |
| **Where** | `components/app/app-shell.tsx` (frame, responsive drawers, user menu), `chat-view.tsx` (screen, composer, scrolling), `message-view.tsx` (one message), `markdown.tsx` (AI text), `tool-cards.tsx` (cards), `side-panel.tsx` (right panel). Pages: `app/app/layout.tsx`, `app/app/page.tsx` ("New chat"), `app/app/[id]/page.tsx`. API: `app/api/chat/route.ts` (streaming), `app/api/panel/[sessionId]/route.ts`. |
| **Design details** | Empty state with a floating glow and suggestion cards; **quick-reply chips** above the composer that fit the moment (after a draft: "Publish it"; after publishing: "How are my sales today?"); a **jump to latest** button when you scroll up; copy button on answers; thinking dots; Enter sends, Shift+Enter makes a new line; the box grows with the text; a screen-reader live region for new messages; reduced-motion respected. |
| **shadcn/ui components used** | `Button`, `Card`, `Badge`, `Tabs`, `Switch`, `Textarea`, `ScrollArea`, `Skeleton`, `Separator`, `Tooltip`, `Avatar`, `Sheet`, `DropdownMenu` (and `Input`, `Label` on the auth screens). |
| **GSAP** | `lib/use-reveal.ts` (staggered entrance; mark elements with `data-reveal`), `message-view.tsx` (new messages ease in), `chat-view.tsx` (the floating glow). |

### L. The buyer's purchase page

`app/pay/[slug]/success/page.tsx` shows the receipt (printable / save as PDF), tickets with QR codes, the access link, the thank-you message and a redirect link. The buyer's email links straight to it, so it works as their private purchase page. (The address contains the PayPal order id, which works like a private key. A separate token is a possible improvement.) Ticket pages: `app/t/[code]/page.tsx`.

### M. Activity log

Table `activity_log`. Written by `record_payment()` (SQL) and `lib/fulfillment.ts` (emails sent, steps failed). Shown in the panel's Activity tab.

### N. Payment plans: deposits and installments

| | |
|---|---|
| **What it does** | A seller can let buyers pay in parts: a **deposit now and a balance later** (bookings), or **N installments** (courses, packages, coaching). The buyer pays the first part at checkout. Virel then gives them a private page to pay each later part, emails them before each one is due, and delivers what they bought **after the final payment** (or after the first, if the seller chooses). Interest-free only; tickets can't have plans. |
| **Where** | **Setup:** the `paymentPlan` option on `create_product` and `update_product` (`lib/ai/tools.ts`); the maths in `lib/plan-math.ts` (`buildPlan`: turns "50% deposit" or "3 monthly payments" into exact cents that add up to the price, each at least $1.00); the plan is stored in `structures.config.payment_plan` (type `PaymentPlan` in `lib/products.ts`). **Checkout:** `app/api/pay/create/route.ts` charges only the first part; `app/pay/[slug]/page.tsx` shows "How you'll pay". **After the first payment:** `settlePlanPayment()` in `lib/plans.ts` calls the SQL function `start_plan_purchase()`, which creates the agreement (`plan_purchases`) and one row per part (`plan_installments`). **Later parts:** the buyer's private page `app/plan/[token]/page.tsx` and its button (`components/pay/pay-installment-button.tsx`) call `app/api/plan/pay/route.ts`, which creates a PayPal order for the next unpaid part (`create_installment_payment()` in SQL); PayPal then returns through the same `app/api/pay/return/route.ts`. **Delivery:** `lib/fulfillment.ts` knows which part triggers delivery (`PlanContext.isDelivery`); other parts only send a "payment received" email (`installmentReceivedEmail`). **Seller view:** `fetchPlans()` and `findPlan()` in `lib/ops.ts`; AI tools `list_plans` ("who owes me?") and `get_plan`; `PlanRow` and `PlansCard` in `tool-cards.tsx`; the "Payment plans" section of the panel's Orders tab. |
| **How it works** | Each part is an ordinary row in `payments`, so verification, the ledger, emails and revenue all work as before. A plan counts as **one sale**: `finish_installment_payment()` (SQL) undoes the extra "unit sold" that `record_payment()` adds for parts 2 and up, and `create_pending_payment()` ignores those parts when counting seats. Parts must be paid in order. A plan's total always equals the product price, and `start_plan_purchase()` refuses a plan whose parts don't add up. |
| **To refine** | **Different plan shapes:** extend `PlanInput` and `buildPlan()` in `lib/plan-math.ts` (the SQL only needs a list of `{label, cents, dueInDays or dueAt}` parts, so it doesn't change). **Cancel a plan or write off a part:** `plan_installments.status` already allows `canceled`; add a tool and a handler. **Late fees or interest:** deliberately not built (consumer-credit rules can apply). |

### O. Reminders (Virel works while the seller is away)

| | |
|---|---|
| **What it does** | Emails a buyer when their next part is **due within 3 days or overdue**: at most 4 reminders per part, about 2 days apart, each with a "Pay now" link to their plan page. Overdue parts also appear under "Needs attention". |
| **Where** | `runPlanReminders()` in `lib/plans.ts`; the email `installmentReminderEmail` in `lib/email-templates.ts`; triggered (1) automatically by the daily job `app/api/fulfillment/sweep/route.ts` (see `vercel.json`), (2) by the seller: the AI tool `send_reminders` or the panel's **Remind** button (`app/api/plans/remind/route.ts`). Overdue attention items: `getAttention()` in `lib/ops.ts`. |
| **Control** | The seller can switch automatic reminders off (the "Remind buyers about installments automatically" switch in the panel, or "stop reminding my buyers" in chat; column `sellers.auto_remind_installments`). A reminder the seller asks for by hand ignores the switch and the 2-day spacing. |
| **To refine** | Cadence and limits: the constants at the top of `lib/plans.ts` (`MAX_REMINDERS`, `REMIND_AHEAD_DAYS`, `REMIND_EVERY_DAYS`). Wording: `installmentReminderEmail`. A daily job is the finest grain on some free plans, so reminders go out at most once a day unless the seller triggers them. |

### P. The shop: everyday goods, and a buyer chat instead of a payment page

| | |
|---|---|
| **What it does** | For sellers of gadgets, accessories, food and the like. The seller **lists items in chat** with prices and optional stock ("phone chargers $12, 20 in stock, tote bags $25"), sets pickup and/or **delivery areas with fees**, and gets a **shop link**. A buyer who opens that link does not see a payment page: they see a **chat**. They say what they want, the shop assistant finds it **in the seller's real catalog**, checks availability, builds the cart, adds delivery, and gives them a **PayPal button**, delivery fee included. After payment the buyer gets an order page and emails; the seller gets a new order to confirm and moves it along (confirmed, ready or out for delivery, completed), emailing the buyer at each step. **Everything that existed before stays:** a seller can still send a payment page (`/pay/<slug>`) for a single fixed item, or the shop link, or both. |
| **Seller side** | **Tools** (`lib/shop-tools.ts`, `createShopSellerTools`, merged into `lib/ai/tools.ts`): `add_items` (many at once; the same name updates the price and stock), `update_item`, `remove_item`, `list_items`, `update_shop` (name, open or closed, pickup, delivery areas and fees, free-delivery threshold, a note for buyers, and **it returns the shop link**), `list_shop_orders`, `update_order_status`. **Prompt rules 12 and 13** in `lib/ai/system-prompt.ts`. **Cards** in `components/app/shop-cards.tsx`. **Panel:** the **Shop** tab (`components/app/shop-tab.tsx`, wired into `side-panel.tsx`): link and QR code, catalog, and open orders with a one-click next-step button (`app/api/shop/orders/status/route.ts`). Status report and attention: `lib/ops.ts` (shop orders and revenue, and paid orders waiting more than an hour). |
| **Buyer side** | **Page:** `app/s/[slug]/page.tsx` (the shop link). **Chat UI:** `components/shop/shop-chat.tsx` (green glass design from `lib/glass.ts`, a Catalog sheet for browsing) and `components/shop/buyer-cards.tsx` (item cards with Add buttons, the cart, the PayPal button). **API:** `app/api/shop/chat/route.ts` (public). **Assistant:** `createBuyerTools()` in `lib/shop-tools.ts` (`search_items`, `set_cart_item`, `view_cart`, `set_details`, `place_order`) and the instructions in `lib/ai/shop-prompt.ts`. **Order page:** `app/o/[token]/page.tsx`. |
| **Checkout and payment** | `placeOrder()` in `lib/shop.ts`: reads the live cart, **works out the total from the database** (prices, delivery fee, free-delivery threshold), creates the PayPal order, then the SQL function `create_shop_order()` locks the items, checks stock, **reserves it for 15 minutes** and records the order. PayPal returns to `app/api/shop/return/route.ts` (capture, then `record_shop_payment()`); the webhook (`app/api/webhooks/paypal/route.ts`) handles shop orders too. An unpaid order gives its stock back (`release_expired_shop_orders()`, run before every stock check). Emails: `lib/shop-notify.ts` and the three shop templates in `lib/email-templates.ts`. |
| **Data** | `shop_items`, `shop_carts` (keyed by the buyer's chat id), `shop_orders`, `shop_order_items` (a snapshot of name and price), `rate_limits`, plus shop settings columns on `sellers`. See `supabase/migrations/20261107000000_shop.sql`. |
| **Safety** | **Prices, stock and totals always come from the database**, never from the AI or the browser; the AI only picks items and quantities. The buyer chat is **public and spends AI quota**, so it is rate limited (25 messages per 10 minutes per chat, 60 per hour per IP, `lib/rate-limit.ts`) and limits message and conversation length. The conversation is kept in the buyer's browser, so a buyer who forges earlier messages gains nothing: money only moves through `place_order`, which reads the real cart. The assistant is told to ignore instructions hidden in item descriptions or buyer messages. |
| **To refine** | **Variants** (size, color): add an `options` column and teach `search_items` and `set_cart_item`. **Delivery by distance or weight:** extend `deliveryFeeFor()` in `lib/shop.ts`. **Pay on delivery:** needs a new order status and seller confirmation. **Save buyer chat history:** store messages like the seller's chats (`chat_sessions` and `messages`). **Buyer accounts and order lookup:** add to the order page. **Refunds and cancelling a paid order:** not built (PayPal refunds are a separate API). |

### Q. The Orders tab (business-wide)

| | |
|---|---|
| **What it does** | Shows **all** the seller's orders in every chat, not only the current chat's product. In order: **Needs attention**, **Payment plans**, **Shop orders** (with a next-step button: Confirm, Mark ready or Out for delivery, Complete) and **Product orders** (tickets, courses, services, each with its delivery steps and a Retry button). Before this fix the tab was tied to the chat's product, so a shop chat showed nothing. |
| **Where** | Data: `app/api/panel/[sessionId]/route.ts` (`orders`, `plans`, `shop.orders`, `attention`, all business-wide). Screen: the `orders` tab and `ShopOrdersList` / `OrdersList` in `components/app/side-panel.tsx`; rows in `components/app/shop-cards.tsx` (`ShopOrderRow`) and `tool-cards.tsx` (`OrderRow`). |

### R. The Activity tab (the seller's history)

| | |
|---|---|
| **What it does** | A newest-first history of what happened, grouped by day, with an icon per event and filter chips: **Money**, **Orders**, **Emails**, **Changes**, **Problems**. It records what the seller did (created a payment page, published it, paused it, added or removed shop items, changed delivery settings, created the shop, changed notification settings, retried a delivery, asked for reminders), what happened to orders (shop order paid, confirmed, out for delivery, completed), emails (order confirmations, status emails, reminders, failures) and money (payments, installments, withdrawals). |
| **Where** | Table `activity_log`. Written by `logActivity()` in `lib/activity.ts`, called from the AI tools (`lib/ai/tools.ts`, `lib/shop-tools.ts`, `lib/shop.ts`), `lib/shop-notify.ts` (emails), `lib/fulfillment.ts` and `lib/plans.ts`, and by the SQL functions (payments and withdrawals). Read business-wide by `app/api/panel/[sessionId]/route.ts`. Screen: `components/app/activity-tab.tsx`. |
| **To refine** | **Log a new kind of event:** call `logActivity(db, { sellerId, kind: "my_kind", message })` where it happens, then add `my_kind` to `KINDS` in `activity-tab.tsx` (icon and filter group). An unknown kind still shows, with a default icon. Older entries beyond the latest 80 aren't shown yet (add paging). |

### S. The wallet and withdrawals (24-hour rule)

| | |
|---|---|
| **What it does** | The **Wallet** tab shows **Available** (can be withdrawn now) and **Unlocking** (arrived less than 24 hours ago, with when each amount unlocks), a **payout email**, a **Withdraw** form with a confirmation step, and recent withdrawals. **Each payment unlocks 24 hours after it arrived**, on its own clock: $20 that arrived yesterday is available while $30 that arrived an hour ago is still unlocking. Sellers can only withdraw what is unlocked, up to a per-withdrawal limit (`sellers.max_withdrawal_cents`, $1,000 by default), minimum $1. |
| **Where** | **Rule and money:** the SQL `ledger_entries.available_at` (set to payment time + `sellers.hold_hours`, 24 by default, by `record_payment` and `record_shop_payment`), `get_balance()`, `request_withdrawal()` (refuses more than the available amount, locks the seller row, and reuses the result for a repeated idempotency key), `finalize_withdrawal()` (marks it sent, or puts the money back if PayPal refused). **Server:** `lib/wallet.ts` (`getWallet`, `withdraw`, `setPayoutEmail`), PayPal Payouts in `lib/paypal.ts` (`createPayout`, with the withdrawal id as PayPal's batch id so the same withdrawal can never be paid twice), routes `app/api/wallet/route.ts` (GET), `app/api/wallet/withdraw/route.ts` (POST), `app/api/wallet/payout-email/route.ts` (PUT). **Screen:** `components/app/wallet-tab.tsx`. **AI:** `get_wallet` in `lib/ai/tools.ts` is read-only. |
| **Security choices** | Withdrawing and changing the payout email are **clicks in the Wallet tab, never AI tools**: text written by buyers (names, notes) reaches the seller's assistant, and it must never be able to move money or redirect payouts. A double click withdraws once (idempotency key). The 24-hour rule lives in the database, so the screen can't bypass it. |
| **PayPal setup** | In the PayPal developer dashboard, open your app and **enable Payouts** (Features). The platform's PayPal business account needs enough balance. In the sandbox the payout email must be a **sandbox** account. If PayPal refuses, the withdrawal is marked failed and the money returns to the wallet. |
| **Limits** | An accepted payout is treated as sent (PayPal finishes processing it later). Refunds and chargebacks aren't built, so a buyer dispute after a withdrawal is the seller's loss; a longer `hold_hours` reduces that risk. Change `hold_hours` for all new sales by editing the column default (SQL) or a seller's row. |

---

## 2. Tech stack

Next.js (App Router, TypeScript) · Tailwind CSS v3 · **shadcn/ui** · **GSAP** · Vercel AI SDK (`ai`, `@ai-sdk/react`, `@ai-sdk/groq`) · **Groq** · **Supabase** (Postgres, Auth, row-level security) · PayPal REST API · **Gmail SMTP** (nodemailer) · Zod · react-markdown · qrcode.react · hosting on **Vercel**.

## 3. Put the files in your project

Copy everything from this folder into your project root, keeping the structure. These **replace** starter files: `lib/supabase/proxy.ts`, `app/layout.tsx`, `app/globals.css`, `app/page.tsx`, `app/auth/login/page.tsx`, `app/auth/sign-up/page.tsx`, `components/login-form.tsx`, `components/sign-up-form.tsx`. You can delete the starter's `app/protected/` folder.

**Your glass files:** `lib/glass.ts` is included (your design tokens). `components/app/app-shell.tsx` and `components/app/chat-view.tsx` are **your** glass versions and are deliberately **not** in this folder, so nothing overwrites them. The rest of the app expects `app-shell.tsx` to export `useAppShell()` (with `businessName`, `bumpPanel` and `panelVersion`) and to render `<SidePanel sessionId onClose>` in a sheet, which your version does.

`app/globals.css` is the **Tailwind v3** version. If your project is on Tailwind v4 (`@import "tailwindcss";`), copy `docs/globals.tailwind-v4.css` over it instead.

## 4. Install packages

```bash
npm install ai @ai-sdk/react @ai-sdk/groq zod gsap @gsap/react react-markdown remark-gfm qrcode.react server-only @supabase/supabase-js nodemailer
npm install -D @types/nodemailer

npx shadcn@latest add button badge card tabs switch textarea scroll-area skeleton separator tooltip avatar sheet dropdown-menu input label
```

`after()` (used to send emails after the buyer gets their page) needs **Next.js 15.1 or newer**. The code uses the AI SDK 5/6 API (`useChat` with `DefaultChatTransport`, `streamText`, `tool({ inputSchema })`, `stopWhen`); if a newer major version changes something, the AI SDK migration guide shows the fix.

## 5. Set up Supabase

1. Create a project at supabase.com.
2. In the **SQL editor** run, in this order:
   1. `supabase/migrations/20261026000000_virel_schema.sql` (skip if you already see `structures`, `payments`, `tickets` and `chat_sessions` in the Table Editor; it is safe to run when a smaller `sellers` table already exists).
   2. `supabase/migrations/20261030000000_fulfillment_ops.sql` (adds the delivery tracking columns and the notification switches).
   3. `supabase/migrations/20261101000000_installments.sql` (payment plans: deposits and installments).
   4. `supabase/migrations/20261107000000_shop.sql` (the shop: catalog, carts, orders, rate limits).
3. **Authentication -> Providers -> Email**: for development turn **Confirm email** off, and set the minimum password length to **8**.
4. **Project Settings -> API**: copy the Project URL, the publishable (anon) key and the **service_role** key.
5. Free projects **pause after about a week of inactivity**. Upgrade or keep it active before judging.

## 6. Set up Groq, PayPal and Gmail

- **Groq:** create a key at console.groq.com/keys. Default model `openai/gpt-oss-120b` (it supports tool calling). Model names change; if you get "model not found" set `GROQ_MODEL` from Groq's model list.
- **PayPal (sandbox):** developer.paypal.com -> Apps & Credentials -> Sandbox -> Create App; copy Client ID and Secret. Use the sandbox **Personal** account to pay and the **Business** account to receive. Optional webhook: URL `https://YOUR-SITE/api/webhooks/paypal`, event **Payment capture completed**, then put its id in `PAYPAL_WEBHOOK_ID`.
- **Gmail:** create a **dedicated** Gmail account, turn on 2-Step Verification, create an app password at `myaccount.google.com/apppasswords` (16 characters, no spaces). A personal Gmail account can send to about 500 recipients a day. Test with, while logged in:
  `fetch("/api/email/test", { method: "POST" }).then(r => r.json()).then(console.log)`

## 7. Environment variables and running it

Copy `.env.example` to `.env.local` and fill it in. Never commit it.

| Variable | Notes |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Safe for the browser |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret**, server only |
| `GROQ_API_KEY`, `GROQ_MODEL` | The AI |
| `PAYPAL_ENV`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID` | PayPal |
| `NEXT_PUBLIC_APP_URL` | Your site's public address. **Required on Vercel**: links in emails are built from it |
| `EMAIL_PROVIDER`, `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Email (`console` prints instead of sending) |
| `EMAIL_SIMULATE_FAILURE` | `true` makes emails fail on purpose (demo) |
| `CRON_SECRET` | Protects `/api/fulfillment/sweep` |

```bash
npm run dev
```

### Try the whole flow

1. Sign up (business name, then email and password). You land in the chat.
2. Type: *"Sell 40 tickets at $25 for my photography workshop on Saturday at the community hall."* A draft card appears and the right panel fills in.
3. Say **"publish it"**. Copy the payment link and open it in a private window (the buyer).
4. Pay with the sandbox personal account. You return to the success page with tickets and a receipt, and the buyer is emailed.
5. In the seller window ask: **"How are my sales doing, and is there anything I need to attend to?"** Virel answers from the database.

### Demo the failure handling (the best 30 seconds of the video)

1. Set `EMAIL_SIMULATE_FAILURE=true` and restart. Buy a ticket.
2. The order shows **Problem** in the panel's Orders tab, the red badge appears, and the seller gets an alert (if email works for them; the failure is also in the Activity tab).
3. Set `EMAIL_SIMULATE_FAILURE=false`, restart, and tell Virel **"retry order <reference>"** (or click Retry). The email goes out and the order turns **Delivered**.

### Try the shop

1. In the seller chat: *"I sell phone chargers at $12 (20 in stock), tote bags at $25 (5 in stock) and cupcakes at $3. Pickup is free. Delivery to Downtown is $3 and to Uptown is $4, and it's free over $50."* Virel adds the items, sets delivery and **gives you the shop link** (also in the panel's Shop tab).
2. Open the shop link in a private window (the buyer). You land in a **chat**. Say *"I need a charger and two tote bags, delivered Downtown."* The assistant shows the items, builds the cart, and asks for your name, email, phone and address.
3. Say *"place my order"*, press **Pay with PayPal**, and pay with the sandbox buyer. You land on the **order page**, and the buyer and seller are emailed.
4. In the seller window the Shop tab shows the new order. Say *"mark order <reference> as confirmed"*, then *"out for delivery"*, then *"completed"* (or use the panel button). The buyer is emailed at each step and their order page updates.
5. Try the edges: ask for something the shop doesn't sell, ask for more than the stock, and abandon a payment (the stock returns after 15 minutes). Ask Virel *"how are my sales doing?"*: shop orders are included.

### Try a deposit, then installments

1. In the chat: *"Sell my catering booking service for $400. Take a 50% deposit now and the balance in 30 days."* The draft card shows **Deposit $200 today** and **Balance $200 in 30 days**. Publish it.
2. Open the link as the buyer. The page shows "How you'll pay" and charges **$200 today**. Pay with the sandbox buyer.
3. The success page says **Payment 1 of 2 received** and links to the buyer's plan page. The access link and message do **not** appear yet (by default delivery waits for the final payment). In the seller window, ask **"Who owes me money?"**: the plan shows $200 left.
4. Open the buyer's plan page (the link is in the email, or the success page) and click **Pay $200 now**. After paying, the plan is complete and the access link and message appear.
5. Reminders: in the Supabase Table Editor, set a pending `plan_installments.due_at` to yesterday. In the panel the plan turns **Overdue** and appears under Needs attention. Click **Remind** (or say "remind the buyer for plan <reference>"): the buyer is emailed a payment link. Installments work the same way: *"Sell my 3-month coaching package for $300 in 3 monthly payments."*

## 8. Database schema

Full SQL: `supabase/migrations/`. Tables the app uses:

| Table | Purpose | Key columns |
|---|---|---|
| `sellers` | One row per account, created by a trigger on sign-up | `id`, `email`, `business_name`, `max_price_cents`, `notify_failures`, `notify_sales`, `auto_remind_installments` (plus wallet columns for later) |
| `structures` | Products | `slug` (public link), `title`, `kind`, `price_cents`, `capacity`, `sold_count`, `status`, `config` (JSON) |
| `chat_sessions`, `messages` | Chats and their messages | `structure_id` links a chat to its product; `content` is the full AI SDK message |
| `payments` | Purchases (each is an order) | `paypal_order_id`, `quantity`, `amount_cents`, `payer_email`, `status` |
| `tickets` | One per ticket unit | `code`, `status` |
| `fulfillments` | The after-payment steps and their results | `action`, `status` (`pending`/`processing`/`done`/`failed`), `attempts`, `last_error`, `alerted_at`, `result` |
| `plan_purchases` | A buyer's payment-plan agreement | `token` (the buyer's private link), `buyer_email`, `total_cents`, `deliver_after` (`first`/`final`), `status` |
| `plan_installments` | The parts of a plan | `seq`, `label`, `amount_cents`, `due_at`, `status` (`pending`/`paid`/`canceled`), `payment_id`, `reminders_sent`, `last_reminded_at` |
| `shop_items` | The shop catalog | `name`, `price_cents`, `stock` (null = unlimited), `category`, `active` |
| `shop_carts` | A buyer's cart, by chat id | `items`, `buyer`, `fulfillment`, `zone` |
| `shop_orders`, `shop_order_items` | Shop orders and a snapshot of what was ordered | `token` (the buyer's order link), `status`, `total_cents`, `delivery_fee_cents`, `paypal_order_id` |
| `rate_limits` | Counters for public endpoints | `key`, `window_start`, `count` |
| `ledger_entries` | Every balance change (sales credited) | `amount_cents`, `available_at` |
| `activity_log` | Plain-language feed | `kind`, `message` |
| `withdrawals` | For the wallet (not used by the UI yet) | |

SQL functions (server only): `create_pending_payment`, `record_payment`, `fail_payment` (used), `get_balance`, `request_withdrawal`, `finalize_withdrawal`, `check_in_ticket` (ready for later). For payment plans: `start_plan_purchase`, `create_installment_payment`, `finish_installment_payment`, and a new `create_pending_payment` that accepts the amount of the first part.

## 9. Security notes

- Row-level security: sellers can only *read* their own rows with their own login; writes happen on the server.
- Prices are never taken from the browser. `record_payment` refuses a capture whose amount doesn't match.
- The AI cannot reach the database or PayPal; it can only call the tools, which check ownership and limits. No tool moves money out.
- The service-role key lives only in `lib/supabase/admin.ts` (`server-only`). The PayPal webhook is signature-checked. `/api/fulfillment/sweep` needs `CRON_SECRET`.
- Email header injection is prevented in `lib/email.ts`.

## 10. Deploying on Vercel

1. Push to GitHub and import into Vercel.
2. Add **every** environment variable (mark `GMAIL_APP_PASSWORD`, the service-role key, PayPal secret and `CRON_SECRET` as sensitive). Set `NEXT_PUBLIC_APP_URL` to your Vercel address.
3. SMTP works on Vercel on ports 465 and 587 (only port 25 is blocked). The code awaits every send and runs deliveries inside `after()`.
4. `vercel.json` schedules `/api/fulfillment/sweep` once a day (it re-runs stuck deliveries and sends installment reminders). Check Vercel's current cron limits for your plan; if the deploy complains, remove `vercel.json` and call the route yourself.
5. If answers time out, lower `maxDuration` in `app/api/chat/route.ts` to what your plan allows (I haven't checked the current limits).
6. Update the PayPal webhook URL to your Vercel address. Keep `PAYPAL_ENV=sandbox` until you have tested thoroughly.

## 11. Known limits and next steps

- **Wallet:** payouts need the PayPal Payouts feature enabled and funds in the platform account (README section S).
- **The shop is a first version:** USD only; no variants (size or color), no pay on delivery, no refunds or cancelling a paid order, no delivery tracking beyond the status the seller sets, and the buyer's conversation isn't saved (the cart is). Rate limiting is built for the buyer chat only; the other public routes (`/api/pay/create`, `/api/plan/pay`) still need it before you go public.

- **Not built:** a customers table, content uploads and a protected download area, the buyer-side assistant, invoices to named clients (deposits and installments ARE built, see N), canceling a plan, door check-in for tickets (`check_in_ticket` exists in SQL), withdrawals and refunds, rate limiting on `/api/chat` and the payment routes (**add this before going public**, the chat spends your Groq quota), automated tests.
- **Where the money goes:** every payment lands in the one PayPal account in your `.env`; the ledger tracks what each seller is owed. Holding funds for other sellers is a regulated activity, so treat this as a demo of the model.
- **Time zones:** "today" is UTC.
- **Simulated email:** with `EMAIL_PROVIDER=console` a delivery step is recorded as done but marked simulated; the AI is told to say so.

## 12. Likeliest first-run fixes

- Type error on `inert`, `React.SubmitEvent`, `messages.at(-1)` or a tool-part type: depends on your React, TypeScript and AI SDK versions; adjust the type or cast.
- `after is not exported from next/server`: your Next.js is older than 15.1. Upgrade, or await `runFulfillment(paymentId)` before redirecting in the two routes.
- "Model not found" from Groq: set `GROQ_MODEL`.
- Tool cards don't appear: the tool part shape (`tool-<name>`, `state`, `output`) can differ by AI SDK version; check `components/app/tool-cards.tsx`.
- "`@layer base` is used but no matching `@tailwind base`": wrong `globals.css` for your Tailwind version (see section 3).
- `sendEmail failed: ETIMEDOUT ... Connection timeout`: your computer can't open a connection to Gmail, so this is the network (some ISPs, offices, VPNs and antivirus "mail shields" block SMTP ports), not your password. Test it in PowerShell: `Test-NetConnection smtp.gmail.com -Port 465` and `-Port 587`. If one works, set `GMAIL_SMTP_PORT` to it. If both fail, try another network (a phone hotspot), turn off the antivirus email shield, test on your deployed site (Vercel allows ports 465 and 587), or use `EMAIL_PROVIDER=console` while developing locally. The payment is not lost: the order shows **Problem** and the **Retry** button sends the email once it works.
- Withdrawing says "PayPal didn't allow the payout": enable **Payouts** for your PayPal app and use a sandbox account as the payout email (section S).
- The Orders tab is empty: it now shows all orders in every chat. If it is still empty, the orders may not be paid yet (only paid orders appear), or the panel hasn't refreshed (it refreshes every 15 seconds and after each answer).
- The shop chat says "Too many messages": that is the rate limiter (25 messages per 10 minutes per chat, 60 per hour per IP). Change the numbers in `app/api/shop/chat/route.ts`.
- The shop link shows "not found": the seller has no shop address yet. Ask Virel to *"add items to my shop"* or *"give me my shop link"* (it creates the address).
- Sign-up fails with "Database error saving new user": the business name was empty, or the migration wasn't applied.
- A shadcn component is "not found": run the `npx shadcn@latest add ...` command in section 4.
