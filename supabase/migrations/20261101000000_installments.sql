-- =====================================================================
-- Virel: payment plans (deposits and installments)
-- Run AFTER 20261030000000_fulfillment_ops.sql.   Safe to run twice.
--
-- The idea (option A: one payment link per installment)
--   * A product can have a plan: a deposit then a balance, or N installments.
--   * The buyer pays the FIRST part at checkout, like any payment.
--   * That creates a plan_purchase (the buyer's agreement) with one
--     plan_installment row per part. Later parts are paid through a private
--     page (/plan/<token>) and Virel reminds the buyer as each one comes due.
--   * Every part is an ordinary row in `payments`, so verification, the ledger,
--     emails and the seller's revenue all work unchanged.
--
-- A plan is ONE sale. record_payment() adds 1 to structures.sold_count for every
-- payment, so finish_installment_payment() takes it back for parts 2 and up, and
-- create_pending_payment() ignores those parts when counting seats.
-- =====================================================================

alter table public.sellers
  add column if not exists auto_remind_installments boolean not null default true;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.plan_purchases (
  id            uuid primary key default gen_random_uuid(),
  token         text not null unique default replace(gen_random_uuid()::text, '-', ''),  -- the buyer's private link
  structure_id  uuid not null references public.structures(id),
  seller_id     uuid not null references public.sellers(id),
  buyer_email   text not null,
  total_cents   integer not null check (total_cents > 0),
  deliver_after text not null default 'final' check (deliver_after in ('first', 'final')),
  status        text not null default 'active' check (status in ('active', 'completed', 'canceled')),
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);
create index if not exists plan_purchases_seller_idx on public.plan_purchases (seller_id, created_at desc);
create index if not exists plan_purchases_structure_idx on public.plan_purchases (structure_id);

create table if not exists public.plan_installments (
  id               uuid primary key default gen_random_uuid(),
  purchase_id      uuid not null references public.plan_purchases(id) on delete cascade,
  seq              integer not null check (seq >= 1),
  label            text not null,
  amount_cents     integer not null check (amount_cents > 0),
  due_at           timestamptz not null,
  status           text not null default 'pending' check (status in ('pending', 'paid', 'canceled')),
  payment_id       uuid references public.payments(id),   -- the payment attempt for this part
  paid_at          timestamptz,
  reminders_sent   integer not null default 0,
  last_reminded_at timestamptz,
  unique (purchase_id, seq)
);
create index if not exists plan_installments_due_idx on public.plan_installments (status, due_at);
create index if not exists plan_installments_payment_idx on public.plan_installments (payment_id);

-- ---------------------------------------------------------------------
-- Row-level security: sellers READ their own plans; the server writes.
-- ---------------------------------------------------------------------
alter table public.plan_purchases enable row level security;
alter table public.plan_installments enable row level security;

drop policy if exists "plan_purchases: read own" on public.plan_purchases;
create policy "plan_purchases: read own" on public.plan_purchases
  for select to authenticated using (seller_id = (select auth.uid()));

drop policy if exists "plan_installments: read own" on public.plan_installments;
create policy "plan_installments: read own" on public.plan_installments
  for select to authenticated using (
    exists (select 1 from public.plan_purchases pp
            where pp.id = plan_installments.purchase_id and pp.seller_id = (select auth.uid()))
  );

revoke all on public.plan_purchases, public.plan_installments from anon;
revoke insert, update, delete, truncate on public.plan_purchases, public.plan_installments from authenticated;

-- ---------------------------------------------------------------------
-- create_pending_payment, now with an optional amount (the first part of a plan)
-- ---------------------------------------------------------------------
drop function if exists public.create_pending_payment(uuid, text, integer, text);

create or replace function public.create_pending_payment(
  p_structure_id    uuid,
  p_paypal_order_id text,
  p_quantity        integer,
  p_payer_email     text default null,
  p_amount_cents    integer default null   -- null = the full price; a plan passes its first part
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  s      public.structures%rowtype;
  taken  bigint;
  amount integer;
  pay    public.payments%rowtype;
begin
  if p_quantity is null or p_quantity < 1 then
    raise exception 'invalid_quantity';
  end if;

  select * into s from public.structures where id = p_structure_id for update;
  if not found then raise exception 'structure_not_found'; end if;
  if s.status <> 'live' then raise exception 'structure_not_live'; end if;

  amount := coalesce(p_amount_cents, s.price_cents * p_quantity);
  if amount < 1 or amount > s.price_cents * p_quantity then
    raise exception 'invalid_amount';
  end if;

  if s.capacity is not null then
    -- Later parts of a plan are not new sales, so they don't take a seat.
    select coalesce(sum(p.quantity), 0) into taken
    from public.payments p
    where p.structure_id = s.id
      and (p.status = 'completed' or (p.status = 'pending' and p.expires_at > now()))
      and not exists (select 1 from public.plan_installments pi where pi.payment_id = p.id and pi.seq > 1);

    if taken + p_quantity > s.capacity then
      raise exception 'sold_out';
    end if;
  end if;

  insert into public.payments
    (structure_id, seller_id, paypal_order_id, payer_email, quantity,
     amount_cents, currency, expires_at)
  values
    (s.id, s.seller_id, p_paypal_order_id, p_payer_email, p_quantity,
     amount, s.currency, now() + interval '15 minutes')
  returning * into pay;

  return pay;
end $$;

-- ---------------------------------------------------------------------
-- start_plan_purchase: the first part was paid, so create the agreement.
-- p_parts is the plan from the product, e.g.
--   [{"label":"Deposit","cents":10000,"dueInDays":0},
--    {"label":"Balance","cents":20000,"dueInDays":30}]
-- A part may carry "dueAt" (an ISO date) instead of "dueInDays".
-- Safe to call twice: the second call returns the existing agreement.
-- ---------------------------------------------------------------------
create or replace function public.start_plan_purchase(
  p_payment_id    uuid,
  p_parts         jsonb,
  p_deliver_after text
)
returns public.plan_purchases
language plpgsql
security definer
set search_path = ''
as $$
declare
  pay   public.payments%rowtype;
  s     public.structures%rowtype;
  pur   public.plan_purchases%rowtype;
  part  jsonb;
  i     integer := 0;
  total bigint;
begin
  select * into pay from public.payments where id = p_payment_id for update;
  if not found or pay.status <> 'completed' then
    raise exception 'payment_not_completed';
  end if;

  -- Already started for this payment?
  select pp.* into pur
  from public.plan_purchases pp
  join public.plan_installments pi on pi.purchase_id = pp.id
  where pi.payment_id = pay.id
  limit 1;
  if found then return pur; end if;

  select * into s from public.structures where id = pay.structure_id;

  select coalesce(sum((x ->> 'cents')::integer), 0) into total from jsonb_array_elements(p_parts) x;
  if total <> s.price_cents or (p_parts -> 0 ->> 'cents')::integer <> pay.amount_cents then
    raise exception 'plan_mismatch';
  end if;
  if p_deliver_after not in ('first', 'final') then
    raise exception 'invalid_deliver_after';
  end if;

  insert into public.plan_purchases (structure_id, seller_id, buyer_email, total_cents, deliver_after)
  values (s.id, s.seller_id, coalesce(pay.payer_email, 'unknown'), s.price_cents, p_deliver_after)
  returning * into pur;

  for part in select jsonb_array_elements(p_parts) loop
    i := i + 1;
    insert into public.plan_installments
      (purchase_id, seq, label, amount_cents, due_at, status, payment_id, paid_at)
    values (
      pur.id, i, part ->> 'label', (part ->> 'cents')::integer,
      case when i = 1 then pay.completed_at
           else coalesce(nullif(part ->> 'dueAt', '')::timestamptz,
                         pay.completed_at + make_interval(days => coalesce((part ->> 'dueInDays')::integer, 30)))
      end,
      case when i = 1 then 'paid' else 'pending' end,
      case when i = 1 then pay.id end,
      case when i = 1 then pay.completed_at end
    );
  end loop;

  insert into public.activity_log (seller_id, structure_id, kind, message, meta)
  values (s.seller_id, s.id, 'plan_started',
          format('%s started a payment plan for %s (%s in %s parts)',
                 coalesce(pay.payer_email, 'A buyer'), s.title,
                 to_char(s.price_cents / 100.0, 'FM999990.00'), i),
          jsonb_build_object('plan_purchase_id', pur.id));

  return pur;
end $$;

-- ---------------------------------------------------------------------
-- create_installment_payment: the buyer clicks "Pay now" on a later part.
-- Creates the pending payment row for it (the PayPal order already exists).
-- ---------------------------------------------------------------------
create or replace function public.create_installment_payment(
  p_installment_id  uuid,
  p_paypal_order_id text,
  p_payer_email     text default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  inst    public.plan_installments%rowtype;
  pur     public.plan_purchases%rowtype;
  s       public.structures%rowtype;
  earlier integer;
  pay     public.payments%rowtype;
begin
  select * into inst from public.plan_installments where id = p_installment_id for update;
  if not found then raise exception 'installment_not_found'; end if;
  if inst.status <> 'pending' then raise exception 'installment_not_payable'; end if;

  select * into pur from public.plan_purchases where id = inst.purchase_id for update;
  if pur.status <> 'active' then raise exception 'plan_not_active'; end if;

  -- Parts are paid in order.
  select count(*) into earlier from public.plan_installments
  where purchase_id = pur.id and seq < inst.seq and status = 'pending';
  if earlier > 0 then raise exception 'pay_earlier_first'; end if;

  select * into s from public.structures where id = pur.structure_id;

  -- An earlier attempt that never finished is abandoned.
  if inst.payment_id is not null then
    update public.payments
       set status = 'failed', failure_reason = 'replaced by a newer attempt'
     where id = inst.payment_id and status = 'pending';
  end if;

  insert into public.payments
    (structure_id, seller_id, paypal_order_id, payer_email, quantity, amount_cents, currency, expires_at)
  values
    (s.id, s.seller_id, p_paypal_order_id, coalesce(p_payer_email, pur.buyer_email), 1,
     inst.amount_cents, s.currency, now() + interval '15 minutes')
  returning * into pay;

  update public.plan_installments set payment_id = pay.id where id = inst.id;
  return pay;
end $$;

-- ---------------------------------------------------------------------
-- finish_installment_payment: call after record_payment() for a plan payment.
-- Marks the part paid, completes the plan when nothing is left, and keeps the
-- "units sold" count honest. Safe to call twice.
-- ---------------------------------------------------------------------
create or replace function public.finish_installment_payment(p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  inst      public.plan_installments%rowtype;
  pur       public.plan_purchases%rowtype;
  s         public.structures%rowtype;
  remaining integer;
  parts     integer;
begin
  select * into inst from public.plan_installments where payment_id = p_payment_id for update;
  if not found then return jsonb_build_object('found', false); end if;

  select * into pur from public.plan_purchases where id = inst.purchase_id for update;
  select * into s from public.structures where id = pur.structure_id;

  if inst.status = 'pending' then
    update public.plan_installments set status = 'paid', paid_at = now() where id = inst.id;

    -- record_payment() counted this payment as another unit sold; a plan is one sale.
    if inst.seq > 1 then
      update public.structures set sold_count = greatest(sold_count - 1, 0) where id = s.id;
    end if;

    insert into public.activity_log (seller_id, structure_id, kind, message, meta)
    values (s.seller_id, s.id, 'installment_paid',
            format('%s paid %s (%s) for %s',
                   pur.buyer_email, inst.label, to_char(inst.amount_cents / 100.0, 'FM999990.00'), s.title),
            jsonb_build_object('plan_purchase_id', pur.id, 'seq', inst.seq));
  end if;

  select count(*) into remaining from public.plan_installments where purchase_id = pur.id and status = 'pending';
  select count(*) into parts from public.plan_installments where purchase_id = pur.id;

  if remaining = 0 and pur.status = 'active' then
    update public.plan_purchases set status = 'completed', completed_at = now() where id = pur.id;
    insert into public.activity_log (seller_id, structure_id, kind, message, meta)
    values (s.seller_id, s.id, 'plan_completed',
            format('%s finished paying for %s', pur.buyer_email, s.title),
            jsonb_build_object('plan_purchase_id', pur.id));
  end if;

  return jsonb_build_object('found', true, 'purchaseId', pur.id, 'token', pur.token,
                            'seq', inst.seq, 'count', parts, 'completed', remaining = 0);
end $$;

-- ---------------------------------------------------------------------
-- Only the server (service role) may call these
-- ---------------------------------------------------------------------
revoke all on function public.create_pending_payment(uuid, text, integer, text, integer) from public, anon, authenticated;
revoke all on function public.start_plan_purchase(uuid, jsonb, text)                     from public, anon, authenticated;
revoke all on function public.create_installment_payment(uuid, text, text)               from public, anon, authenticated;
revoke all on function public.finish_installment_payment(uuid)                           from public, anon, authenticated;

grant execute on function public.create_pending_payment(uuid, text, integer, text, integer) to service_role;
grant execute on function public.start_plan_purchase(uuid, jsonb, text)                     to service_role;
grant execute on function public.create_installment_payment(uuid, text, text)               to service_role;
grant execute on function public.finish_installment_payment(uuid)                           to service_role;
