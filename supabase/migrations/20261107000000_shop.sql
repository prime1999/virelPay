-- =====================================================================
-- Virel: the shop (catalog + buyer chat storefront)
-- Run AFTER 20261101000000_installments.sql.   Safe to run twice.
--
-- A seller can now ALSO sell everyday goods (gadgets, accessories, food):
--   * the seller lists items in chat (shop_items)
--   * buyers open /s/<shop> and CHAT; the assistant builds a cart from the
--     seller's real catalog (shop_carts), adds delivery, and sends them to PayPal
--   * a paid order (shop_orders + shop_order_items) moves through confirmed ->
--     ready / out for delivery -> completed
-- The existing payment pages (products, tickets, plans) are untouched.
--
-- Stock is RESERVED when the order is created (15 minutes) and given back if the
-- buyer doesn't pay, so two buyers can't buy the last item.
-- =====================================================================

alter table public.sellers
  add column if not exists shop_slug                text unique,
  add column if not exists shop_name                text,
  add column if not exists shop_open                boolean not null default true,
  add column if not exists pickup_enabled           boolean not null default true,
  add column if not exists delivery_enabled         boolean not null default false,
  add column if not exists delivery_zones           jsonb   not null default '[]'::jsonb,  -- [{"name":"Wuse","feeCents":300}]
  add column if not exists free_delivery_over_cents integer,
  add column if not exists shop_note                text;                                  -- pickup place, hours, delivery notes

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.shop_items (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.sellers(id) on delete cascade,
  name        text not null,
  description text,
  category    text,
  price_cents integer not null check (price_cents > 0),
  stock       integer check (stock is null or stock >= 0),   -- null = unlimited
  active      boolean not null default true,                 -- false = removed from the shop
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists shop_items_seller_idx on public.shop_items (seller_id, active);

drop trigger if exists shop_items_updated_at on public.shop_items;
create trigger shop_items_updated_at before update on public.shop_items
  for each row execute function public.set_updated_at();

-- The buyer's cart, keyed by the chat id the browser makes.
create table if not exists public.shop_carts (
  id          uuid primary key,
  seller_id   uuid not null references public.sellers(id) on delete cascade,
  items       jsonb not null default '[]'::jsonb,   -- [{"itemId":"...","qty":2}]
  buyer       jsonb not null default '{}'::jsonb,   -- {"name","email","phone","address"}
  fulfillment text check (fulfillment in ('pickup', 'delivery')),
  zone        text,
  updated_at  timestamptz not null default now()
);

create table if not exists public.shop_orders (
  id                 uuid primary key default gen_random_uuid(),
  token              text not null unique default replace(gen_random_uuid()::text, '-', ''),  -- the buyer's private order link
  seller_id          uuid not null references public.sellers(id),
  chat_id            uuid,
  buyer_name         text not null,
  buyer_email        text not null,
  buyer_phone        text,
  fulfillment        text not null check (fulfillment in ('pickup', 'delivery')),
  delivery_zone      text,
  delivery_address   text,
  items_cents        integer not null check (items_cents > 0),
  delivery_fee_cents integer not null default 0 check (delivery_fee_cents >= 0),
  total_cents        integer not null check (total_cents > 0),
  status             text not null default 'awaiting_payment'
                       check (status in ('awaiting_payment','paid','confirmed','ready','out_for_delivery','completed','canceled','expired','failed')),
  paypal_order_id    text unique,
  paypal_capture_id  text unique,
  expires_at         timestamptz not null,
  paid_at            timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists shop_orders_seller_idx on public.shop_orders (seller_id, created_at desc);
create index if not exists shop_orders_status_idx on public.shop_orders (status, expires_at);

drop trigger if exists shop_orders_updated_at on public.shop_orders;
create trigger shop_orders_updated_at before update on public.shop_orders
  for each row execute function public.set_updated_at();

-- What was ordered: a SNAPSHOT of name and price, so later edits don't change old orders.
create table if not exists public.shop_order_items (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.shop_orders(id) on delete cascade,
  item_id          uuid references public.shop_items(id) on delete set null,
  name             text not null,
  unit_price_cents integer not null,
  quantity         integer not null check (quantity > 0)
);
create index if not exists shop_order_items_order_idx on public.shop_order_items (order_id);

-- Simple rate limiting for public endpoints (the buyer chat spends AI quota).
create table if not exists public.rate_limits (
  key          text primary key,
  window_start timestamptz not null default now(),
  count        integer not null default 0
);

-- ---------------------------------------------------------------------
-- Row-level security: sellers READ their own shop data; the server writes.
-- ---------------------------------------------------------------------
alter table public.shop_items       enable row level security;
alter table public.shop_carts       enable row level security;
alter table public.shop_orders      enable row level security;
alter table public.shop_order_items enable row level security;
alter table public.rate_limits      enable row level security;

drop policy if exists "shop_items: read own" on public.shop_items;
create policy "shop_items: read own" on public.shop_items
  for select to authenticated using (seller_id = (select auth.uid()));

drop policy if exists "shop_orders: read own" on public.shop_orders;
create policy "shop_orders: read own" on public.shop_orders
  for select to authenticated using (seller_id = (select auth.uid()));

drop policy if exists "shop_order_items: read own" on public.shop_order_items;
create policy "shop_order_items: read own" on public.shop_order_items
  for select to authenticated using (
    exists (select 1 from public.shop_orders o where o.id = shop_order_items.order_id and o.seller_id = (select auth.uid()))
  );

revoke all on public.shop_items, public.shop_carts, public.shop_orders, public.shop_order_items, public.rate_limits from anon;
revoke insert, update, delete, truncate on public.shop_items, public.shop_carts, public.shop_orders, public.shop_order_items, public.rate_limits from authenticated;
revoke select on public.shop_carts, public.rate_limits from authenticated;

-- ---------------------------------------------------------------------
-- hit_rate_limit: true if this call is allowed, false once the limit is passed
-- in the window. Used by the public buyer chat.
-- ---------------------------------------------------------------------
create or replace function public.hit_rate_limit(p_key text, p_limit integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c integer;
begin
  insert into public.rate_limits as r (key, window_start, count)
  values (p_key, now(), 1)
  on conflict (key) do update
    set window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end,
        count        = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.count + 1 end
  returning r.count into c;

  return c <= p_limit;
end $$;

-- ---------------------------------------------------------------------
-- release_expired_shop_orders: unpaid orders older than their 15 minutes give
-- their stock back. Called before any stock check, so it is always up to date.
-- ---------------------------------------------------------------------
create or replace function public.release_expired_shop_orders(p_seller_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.shop_orders%rowtype;
  n integer := 0;
begin
  for o in
    select * from public.shop_orders
    where seller_id = p_seller_id and status = 'awaiting_payment' and expires_at < now()
    for update
  loop
    update public.shop_items si
       set stock = si.stock + oi.quantity
      from public.shop_order_items oi
     where oi.order_id = o.id and si.id = oi.item_id and si.stock is not null;

    update public.shop_orders set status = 'expired' where id = o.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- ---------------------------------------------------------------------
-- create_shop_order: reserves the stock and records the order, in one transaction.
-- The price comes from the DATABASE, and must equal what the server expected
-- (the amount the PayPal order was created for), otherwise 'price_changed'.
--   p_items = [{"itemId": "...", "quantity": 2}, ...]
-- Errors the server understands: item_unavailable, out_of_stock:<name>, price_changed
-- ---------------------------------------------------------------------
create or replace function public.create_shop_order(
  p_seller_id            uuid,
  p_chat_id              uuid,
  p_buyer_name           text,
  p_buyer_email          text,
  p_buyer_phone          text,
  p_fulfillment          text,
  p_zone                 text,
  p_address              text,
  p_delivery_fee_cents   integer,
  p_items                jsonb,
  p_expected_total_cents integer,
  p_paypal_order_id      text
)
returns public.shop_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  line      jsonb;
  it        public.shop_items%rowtype;
  qty       integer;
  items_sum bigint := 0;
  total     bigint;
  old       public.shop_orders%rowtype;
  o         public.shop_orders%rowtype;
begin
  perform public.release_expired_shop_orders(p_seller_id);

  -- A buyer who changes their mind and orders again cancels their earlier unpaid order.
  for old in
    select * from public.shop_orders
    where chat_id = p_chat_id and seller_id = p_seller_id and status = 'awaiting_payment'
    for update
  loop
    update public.shop_items si
       set stock = si.stock + oi.quantity
      from public.shop_order_items oi
     where oi.order_id = old.id and si.id = oi.item_id and si.stock is not null;
    update public.shop_orders set status = 'canceled' where id = old.id;
  end loop;

  if p_fulfillment not in ('pickup', 'delivery') then raise exception 'invalid_fulfillment'; end if;
  if p_delivery_fee_cents < 0 then raise exception 'invalid_delivery_fee'; end if;

  -- Lock and check every item (in a fixed order, so two buyers can't deadlock).
  for line in select value from jsonb_array_elements(p_items) order by value ->> 'itemId' loop
    qty := (line ->> 'quantity')::integer;
    if qty is null or qty < 1 then raise exception 'invalid_quantity'; end if;

    select * into it from public.shop_items
    where id = (line ->> 'itemId')::uuid and seller_id = p_seller_id and active
    for update;
    if not found then raise exception 'item_unavailable'; end if;

    if it.stock is not null and it.stock < qty then
      raise exception 'out_of_stock:%', it.name;
    end if;

    items_sum := items_sum + it.price_cents::bigint * qty;
  end loop;

  total := items_sum + p_delivery_fee_cents;
  if total <> p_expected_total_cents then raise exception 'price_changed'; end if;

  insert into public.shop_orders
    (seller_id, chat_id, buyer_name, buyer_email, buyer_phone, fulfillment, delivery_zone, delivery_address,
     items_cents, delivery_fee_cents, total_cents, paypal_order_id, expires_at)
  values
    (p_seller_id, p_chat_id, p_buyer_name, p_buyer_email, p_buyer_phone, p_fulfillment, p_zone, p_address,
     items_sum, p_delivery_fee_cents, total, p_paypal_order_id, now() + interval '15 minutes')
  returning * into o;

  -- Snapshot the lines and take the stock.
  for line in select value from jsonb_array_elements(p_items) loop
    qty := (line ->> 'quantity')::integer;
    select * into it from public.shop_items where id = (line ->> 'itemId')::uuid;

    insert into public.shop_order_items (order_id, item_id, name, unit_price_cents, quantity)
    values (o.id, it.id, it.name, it.price_cents, qty);

    if it.stock is not null then
      update public.shop_items set stock = stock - qty where id = it.id;
    end if;
  end loop;

  return o;
end $$;

-- ---------------------------------------------------------------------
-- record_shop_payment: PayPal captured the money. Marks the order paid and
-- credits the seller's ledger. Safe to call twice (the return page and the
-- webhook both call it).
-- ---------------------------------------------------------------------
create or replace function public.record_shop_payment(
  p_paypal_order_id text,
  p_capture_id      text,
  p_captured_cents  integer,
  p_payer_email     text default null
)
returns public.shop_orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  o   public.shop_orders%rowtype;
  sel public.sellers%rowtype;
  oi  record;
  short_ref text;
begin
  select * into o from public.shop_orders where paypal_order_id = p_paypal_order_id for update;
  if not found then raise exception 'order_not_found'; end if;

  if o.status not in ('awaiting_payment', 'expired') then
    return o;                                   -- already recorded
  end if;

  if p_captured_cents <> o.total_cents then raise exception 'amount_mismatch'; end if;

  short_ref := upper(substr(o.id::text, 1, 8));

  -- The buyer paid after the 15 minutes ran out: the stock was given back, so take it again.
  if o.status = 'expired' then
    for oi in select * from public.shop_order_items where order_id = o.id loop
      update public.shop_items set stock = greatest(stock - oi.quantity, 0)
       where id = oi.item_id and stock is not null;
    end loop;
    insert into public.activity_log (seller_id, kind, message, meta)
    values (o.seller_id, 'warning',
            format('Order %s was paid after its reservation expired. Check that you still have the stock.', short_ref),
            jsonb_build_object('shop_order_id', o.id));
  end if;

  update public.shop_orders
     set status = 'paid', paid_at = now(), paypal_capture_id = p_capture_id
   where id = o.id
   returning * into o;

  select * into sel from public.sellers where id = o.seller_id;

  insert into public.ledger_entries (seller_id, type, amount_cents, available_at, paypal_ref)
  values (o.seller_id, 'sale', o.total_cents, now() + make_interval(hours => sel.hold_hours), p_capture_id);

  insert into public.activity_log (seller_id, kind, message, meta)
  values (o.seller_id, 'shop_order_paid',
          format('New shop order %s from %s: $%s', short_ref, o.buyer_name, to_char(o.total_cents / 100.0, 'FM999990.00')),
          jsonb_build_object('shop_order_id', o.id));

  return o;
end $$;

-- ---------------------------------------------------------------------
-- fail_shop_order: the payment failed or was canceled: give the stock back.
-- ---------------------------------------------------------------------
create or replace function public.fail_shop_order(p_paypal_order_id text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.shop_orders%rowtype;
begin
  select * into o from public.shop_orders where paypal_order_id = p_paypal_order_id for update;
  if not found or o.status <> 'awaiting_payment' then return; end if;

  update public.shop_items si
     set stock = si.stock + oi.quantity
    from public.shop_order_items oi
   where oi.order_id = o.id and si.id = oi.item_id and si.stock is not null;

  update public.shop_orders set status = 'failed' where id = o.id;

  insert into public.activity_log (seller_id, kind, message, meta)
  values (o.seller_id, 'payment_failed',
          format('A shop payment of $%s from %s did not go through: %s',
                 to_char(o.total_cents / 100.0, 'FM999990.00'), o.buyer_name, coalesce(p_reason, 'unknown reason')),
          jsonb_build_object('shop_order_id', o.id));
end $$;

-- ---------------------------------------------------------------------
-- Only the server (service role) may call these
-- ---------------------------------------------------------------------
revoke all on function public.hit_rate_limit(text, integer, integer)           from public, anon, authenticated;
revoke all on function public.release_expired_shop_orders(uuid)                from public, anon, authenticated;
revoke all on function public.create_shop_order(uuid, uuid, text, text, text, text, text, text, integer, jsonb, integer, text) from public, anon, authenticated;
revoke all on function public.record_shop_payment(text, text, integer, text)   from public, anon, authenticated;
revoke all on function public.fail_shop_order(text, text)                      from public, anon, authenticated;

grant execute on function public.hit_rate_limit(text, integer, integer)           to service_role;
grant execute on function public.release_expired_shop_orders(uuid)                to service_role;
grant execute on function public.create_shop_order(uuid, uuid, text, text, text, text, text, text, integer, jsonb, integer, text) to service_role;
grant execute on function public.record_shop_payment(text, text, integer, text)   to service_role;
grant execute on function public.fail_shop_order(text, text)                      to service_role;
