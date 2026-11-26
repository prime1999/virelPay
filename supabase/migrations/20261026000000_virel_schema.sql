-- =====================================================================
-- Virel: database schema
-- Save as: supabase/migrations/20261026000000_init.sql
-- Apply with: supabase link && supabase db push   (or paste in SQL editor)
--
-- Conventions
--   * Money is stored as integer cents. USD only for the MVP.
--   * All writes go through your Next.js SERVER using the service role key.
--     Logged-in sellers get read-only access to their own rows (RLS).
--   * Money logic lives in the functions below, so each step is one atomic
--     database transaction (no half-written payments or double withdrawals).
--
-- How the server uses the functions (all via supabase.rpc, service role):
--   create_pending_payment  after creating the PayPal order, reserves capacity
--   record_payment          after PayPal capture succeeds (safe to call twice)
--   fail_payment            when a payment fails or is abandoned
--   get_balance             wallet numbers: available vs pending
--   request_withdrawal      reserves the money, then you call PayPal Payouts
--   finalize_withdrawal     mark the payout paid, or reverse it if it failed
--   check_in_ticket         door scan: ok / already_used / invalid / cancelled
--
-- Error messages you can match on (raised as exceptions):
--   sold_out, structure_not_live, structure_not_found, invalid_quantity,
--   payment_not_found, amount_mismatch, insufficient_funds, invalid_amount,
--   over_withdrawal_limit, no_payout_email, idempotency_conflict
-- =====================================================================


-- ---------------------------------------------------------------------
-- Helper: keep updated_at fresh
-- ---------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end $$;


-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

-- One row per seller, created automatically when someone signs up.
create table if not exists public.sellers (
  id                   uuid primary key references auth.users(id) on delete cascade,
  email                text,
  business_name        text,
  payout_email         text,                                   -- PayPal email for withdrawals
  max_price_cents      integer not null default 50000  check (max_price_cents > 0),
  max_withdrawal_cents integer not null default 100000 check (max_withdrawal_cents > 0),
  hold_hours           integer not null default 24     check (hold_hours >= 0),  -- demo "pending" period
  created_at           timestamptz not null default now()
);

-- If `sellers` already existed with fewer columns (for example only id, email,
-- business_name and created_at), add the ones the app needs. On a fresh
-- database this does nothing.
alter table public.sellers
  add column if not exists payout_email text,
  add column if not exists max_price_cents integer not null default 50000 check (max_price_cents > 0),
  add column if not exists max_withdrawal_cents integer not null default 100000 check (max_withdrawal_cents > 0),
  add column if not exists hold_hours integer not null default 24 check (hold_hours >= 0);

-- A payment structure = one thing a seller sells (one chat session manages one).
create table public.structures (
  id          uuid primary key default gen_random_uuid(),
  seller_id   uuid not null references public.sellers(id) on delete cascade,
  slug        text not null unique,
  title       text not null,
  kind        text not null check (kind in ('ticket','digital_product','service','custom')),
  price_cents integer not null check (price_cents > 0),
  currency    text not null default 'USD' check (currency = 'USD'),
  capacity    integer check (capacity is null or capacity > 0),
  sold_count  integer not null default 0,
  status      text not null default 'draft' check (status in ('draft','live','paused','archived')),
  config      jsonb not null default '{}'::jsonb,   -- { payer_page: {...}, after_payment: [{type: "..."}] }
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index structures_seller_idx on public.structures (seller_id);

create trigger structures_updated_at
  before update on public.structures
  for each row execute function public.set_updated_at();

-- Chat sessions (the sidebar) and their messages.
create table public.chat_sessions (
  id           uuid primary key default gen_random_uuid(),
  seller_id    uuid not null references public.sellers(id) on delete cascade,
  structure_id uuid references public.structures(id) on delete set null,
  title        text not null default 'New chat',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index chat_sessions_seller_idx on public.chat_sessions (seller_id, updated_at desc);

create trigger chat_sessions_updated_at
  before update on public.chat_sessions
  for each row execute function public.set_updated_at();

create table public.messages (
  id         bigint generated always as identity primary key,
  session_id uuid not null references public.chat_sessions(id) on delete cascade,
  role       text not null check (role in ('user','assistant','tool')),
  content    jsonb not null,
  created_at timestamptz not null default now()
);
create index messages_session_idx on public.messages (session_id, id);

-- Payments made by buyers.
create table public.payments (
  id                uuid primary key default gen_random_uuid(),
  structure_id      uuid not null references public.structures(id),
  seller_id         uuid not null references public.sellers(id),
  paypal_order_id   text not null unique,
  paypal_capture_id text unique,
  payer_email       text,
  quantity          integer not null default 1 check (quantity > 0),
  amount_cents      integer not null check (amount_cents > 0),
  currency          text not null default 'USD',
  status            text not null default 'pending'
                      check (status in ('pending','completed','failed','expired','refunded')),
  failure_reason    text,
  expires_at        timestamptz not null,               -- pending payments hold capacity until then
  created_at        timestamptz not null default now(),
  completed_at      timestamptz
);
create index payments_structure_idx on public.payments (structure_id, status);
create index payments_seller_idx    on public.payments (seller_id, created_at desc);

-- Tickets issued after payment.
create table public.tickets (
  id           uuid primary key default gen_random_uuid(),
  payment_id   uuid not null references public.payments(id) on delete cascade,
  structure_id uuid not null references public.structures(id),
  code         text not null unique,
  status       text not null default 'valid' check (status in ('valid','used','cancelled')),
  used_at      timestamptz,
  created_at   timestamptz not null default now()
);
create index tickets_payment_idx on public.tickets (payment_id);

-- After-payment actions. unique(payment_id, action) makes each run only once.
create table public.fulfillments (
  id           uuid primary key default gen_random_uuid(),
  payment_id   uuid not null references public.payments(id) on delete cascade,
  action       text not null,
  status       text not null default 'pending' check (status in ('pending','done','failed')),
  result       jsonb,
  created_at   timestamptz not null default now(),
  completed_at timestamptz,
  unique (payment_id, action)
);

-- Withdrawals (created before the ledger because the ledger references it).
create table public.withdrawals (
  id              uuid primary key default gen_random_uuid(),
  seller_id       uuid not null references public.sellers(id),
  amount_cents    bigint not null check (amount_cents > 0),
  payout_email    text not null,
  status          text not null default 'requested'
                    check (status in ('requested','processing','paid','failed')),
  idempotency_key text not null unique,
  paypal_batch_id text,
  error           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index withdrawals_seller_idx on public.withdrawals (seller_id, created_at desc);

create trigger withdrawals_updated_at
  before update on public.withdrawals
  for each row execute function public.set_updated_at();

-- The ledger: every balance change is a row. Positive = money in, negative = out.
-- A sale becomes "available" once available_at has passed (no cron job needed).
create table public.ledger_entries (
  id            bigint generated always as identity primary key,
  seller_id     uuid not null references public.sellers(id),
  payment_id    uuid references public.payments(id),
  withdrawal_id uuid references public.withdrawals(id),
  type          text not null
                  check (type in ('sale','withdrawal','withdrawal_reversal','refund','adjustment')),
  amount_cents  bigint not null check (amount_cents <> 0),
  available_at  timestamptz not null default now(),
  paypal_ref    text,
  created_at    timestamptz not null default now()
);
create index ledger_seller_idx on public.ledger_entries (seller_id, available_at);
create unique index ledger_one_sale_per_payment
  on public.ledger_entries (payment_id) where type = 'sale';

-- Plain-language activity log shown in the dashboard.
create table public.activity_log (
  id           bigint generated always as identity primary key,
  seller_id    uuid not null references public.sellers(id) on delete cascade,
  structure_id uuid references public.structures(id) on delete set null,
  kind         text not null,
  message      text not null,
  meta         jsonb,
  created_at   timestamptz not null default now()
);
create index activity_seller_idx on public.activity_log (seller_id, created_at desc);


-- ---------------------------------------------------------------------
-- New user -> seller row
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business_name text;
begin
  -- The sign-up form sends the business name as user metadata
  -- (supabase.auth.signUp -> options.data.business_name).
  v_business_name := nullif(btrim(new.raw_user_meta_data ->> 'business_name'), '');

  -- A seller account always needs a business name. Raising here cancels the
  -- sign-up, so no half-created account is left behind.
  if v_business_name is null then
    raise exception 'business_name_required';
  end if;

  insert into public.sellers (id, email, business_name)
  values (new.id, new.email, v_business_name)
  on conflict (id) do nothing;

  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ---------------------------------------------------------------------
-- Money functions
-- ---------------------------------------------------------------------

-- Step 1 of a purchase. Locks the structure, checks capacity (counting
-- unexpired pending payments), and records a pending payment. The amount is
-- computed here from the stored price, never from the client.
create or replace function public.create_pending_payment(
  p_structure_id    uuid,
  p_paypal_order_id text,
  p_quantity        integer,
  p_payer_email     text default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  s     public.structures%rowtype;
  taken bigint;
  pay   public.payments%rowtype;
begin
  if p_quantity is null or p_quantity < 1 then
    raise exception 'invalid_quantity';
  end if;

  select * into s from public.structures where id = p_structure_id for update;
  if not found then raise exception 'structure_not_found'; end if;
  if s.status <> 'live' then raise exception 'structure_not_live'; end if;

  if s.capacity is not null then
    select coalesce(sum(quantity), 0) into taken
    from public.payments
    where structure_id = s.id
      and (status = 'completed' or (status = 'pending' and expires_at > now()));

    if taken + p_quantity > s.capacity then
      raise exception 'sold_out';
    end if;
  end if;

  insert into public.payments
    (structure_id, seller_id, paypal_order_id, payer_email, quantity,
     amount_cents, currency, expires_at)
  values
    (s.id, s.seller_id, p_paypal_order_id, p_payer_email, p_quantity,
     s.price_cents * p_quantity, s.currency, now() + interval '15 minutes')
  returning * into pay;

  return pay;
end $$;


-- Step 2: PayPal capture succeeded. One transaction: marks the payment paid,
-- credits the ledger, issues tickets, queues after-payment actions, logs it.
-- Safe to call more than once (webhook + return page): the second call is a no-op.
create or replace function public.record_payment(
  p_paypal_order_id text,
  p_capture_id      text,
  p_captured_cents  integer,
  p_payer_email     text default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  pay     public.payments%rowtype;
  s       public.structures%rowtype;
  sel     public.sellers%rowtype;
  actions jsonb;
  i       integer;
begin
  select * into pay from public.payments where paypal_order_id = p_paypal_order_id for update;
  if not found then raise exception 'payment_not_found'; end if;

  if pay.status = 'completed' then
    return pay;                                   -- already recorded
  end if;

  if p_captured_cents <> pay.amount_cents then
    raise exception 'amount_mismatch';
  end if;

  select * into s   from public.structures where id = pay.structure_id for update;
  select * into sel from public.sellers    where id = pay.seller_id;

  update public.payments
     set status = 'completed',
         paypal_capture_id = p_capture_id,
         payer_email = coalesce(p_payer_email, payer_email),
         completed_at = now(),
         failure_reason = null
   where id = pay.id
   returning * into pay;

  update public.structures
     set sold_count = sold_count + pay.quantity
   where id = s.id;

  insert into public.ledger_entries
    (seller_id, payment_id, type, amount_cents, available_at, paypal_ref)
  values
    (pay.seller_id, pay.id, 'sale', pay.amount_cents,
     now() + make_interval(hours => sel.hold_hours), p_capture_id);

  actions := coalesce(s.config -> 'after_payment', '[]'::jsonb);

  -- one ticket per unit, if the structure uses the ticket action
  if exists (select 1 from jsonb_array_elements(actions) a where a ->> 'type' = 'ticket') then
    for i in 1..pay.quantity loop
      insert into public.tickets (payment_id, structure_id, code)
      values (pay.id, s.id,
              upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)));
    end loop;
  end if;

  -- queue each configured action exactly once
  insert into public.fulfillments (payment_id, action)
  select pay.id, a ->> 'type'
  from jsonb_array_elements(actions) a
  where a ->> 'type' is not null
  on conflict (payment_id, action) do nothing;

  insert into public.activity_log (seller_id, structure_id, kind, message, meta)
  values (pay.seller_id, s.id, 'payment_completed',
          format('Payment of $%s received for %s',
                 to_char(pay.amount_cents / 100.0, 'FM999990.00'), s.title),
          jsonb_build_object('payment_id', pay.id, 'quantity', pay.quantity));

  -- a late capture of an expired reservation can exceed capacity: flag it
  if s.capacity is not null and s.sold_count + pay.quantity > s.capacity then
    insert into public.activity_log (seller_id, structure_id, kind, message)
    values (pay.seller_id, s.id, 'warning',
            format('%s is now over capacity because a late payment went through', s.title));
  end if;

  return pay;
end $$;


-- A payment that failed or was abandoned (only affects pending payments).
create or replace function public.fail_payment(
  p_paypal_order_id text,
  p_reason          text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pay public.payments%rowtype;
begin
  select * into pay from public.payments where paypal_order_id = p_paypal_order_id for update;
  if not found or pay.status <> 'pending' then
    return;
  end if;

  update public.payments
     set status = 'failed', failure_reason = p_reason
   where id = pay.id;

  insert into public.activity_log (seller_id, structure_id, kind, message, meta)
  values (pay.seller_id, pay.structure_id, 'payment_failed',
          'A payment did not go through: ' || coalesce(p_reason, 'unknown reason'),
          jsonb_build_object('payment_id', pay.id));
end $$;


-- Wallet numbers. available = money past its hold (minus withdrawals).
create or replace function public.get_balance(p_seller_id uuid)
returns table (available_cents bigint, pending_cents bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(sum(amount_cents) filter (where available_at <= now()), 0)::bigint,
    coalesce(sum(amount_cents) filter (where available_at >  now()), 0)::bigint
  from public.ledger_entries
  where seller_id = p_seller_id;
$$;


-- Reserves the money for a withdrawal. Locks the seller row so two requests
-- cannot spend the same balance, and reuses the result for a repeated
-- idempotency key (a double click pays once). Call PayPal Payouts afterwards,
-- then call finalize_withdrawal.
create or replace function public.request_withdrawal(
  p_seller_id       uuid,
  p_amount_cents    bigint,
  p_idempotency_key text
)
returns public.withdrawals
language plpgsql
security definer
set search_path = ''
as $$
declare
  sel   public.sellers%rowtype;
  w     public.withdrawals%rowtype;
  avail bigint;
begin
  select * into sel from public.sellers where id = p_seller_id for update;
  if not found then raise exception 'seller_not_found'; end if;

  select * into w from public.withdrawals where idempotency_key = p_idempotency_key;
  if found then
    if w.seller_id <> p_seller_id then raise exception 'idempotency_conflict'; end if;
    return w;
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'invalid_amount';
  end if;
  if sel.payout_email is null or sel.payout_email = '' then
    raise exception 'no_payout_email';
  end if;
  if p_amount_cents > sel.max_withdrawal_cents then
    raise exception 'over_withdrawal_limit';
  end if;

  select b.available_cents into avail from public.get_balance(p_seller_id) b;
  if p_amount_cents > avail then
    raise exception 'insufficient_funds';
  end if;

  insert into public.withdrawals (seller_id, amount_cents, payout_email, idempotency_key)
  values (p_seller_id, p_amount_cents, sel.payout_email, p_idempotency_key)
  returning * into w;

  insert into public.ledger_entries (seller_id, withdrawal_id, type, amount_cents)
  values (p_seller_id, w.id, 'withdrawal', -p_amount_cents);

  insert into public.activity_log (seller_id, kind, message, meta)
  values (p_seller_id, 'withdrawal_requested',
          format('Withdrawal of $%s requested', to_char(p_amount_cents / 100.0, 'FM999990.00')),
          jsonb_build_object('withdrawal_id', w.id));

  return w;
end $$;


-- After calling PayPal Payouts: success marks it paid, failure puts the money
-- back in the balance. Safe to call twice. Note: PayPal payouts are
-- asynchronous, so for the MVP treat an accepted batch as paid.
create or replace function public.finalize_withdrawal(
  p_withdrawal_id   uuid,
  p_success         boolean,
  p_paypal_batch_id text default null,
  p_error           text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  w public.withdrawals%rowtype;
begin
  select * into w from public.withdrawals where id = p_withdrawal_id for update;
  if not found then raise exception 'withdrawal_not_found'; end if;

  if w.status in ('paid', 'failed') then
    return;
  end if;

  if p_success then
    update public.withdrawals
       set status = 'paid', paypal_batch_id = p_paypal_batch_id
     where id = w.id;

    insert into public.activity_log (seller_id, kind, message, meta)
    values (w.seller_id, 'withdrawal_paid',
            format('Withdrawal of $%s sent to %s',
                   to_char(w.amount_cents / 100.0, 'FM999990.00'), w.payout_email),
            jsonb_build_object('withdrawal_id', w.id));
  else
    update public.withdrawals
       set status = 'failed',
           error = p_error,
           paypal_batch_id = coalesce(p_paypal_batch_id, paypal_batch_id)
     where id = w.id;

    insert into public.ledger_entries (seller_id, withdrawal_id, type, amount_cents)
    values (w.seller_id, w.id, 'withdrawal_reversal', w.amount_cents);

    insert into public.activity_log (seller_id, kind, message, meta)
    values (w.seller_id, 'withdrawal_failed',
            'A withdrawal failed and the money was returned to your balance',
            jsonb_build_object('withdrawal_id', w.id, 'error', p_error));
  end if;
end $$;


-- Door scan. The first scan of a valid ticket marks it used; later scans are
-- reported as already_used. Only the seller who owns the event can check in.
create or replace function public.check_in_ticket(
  p_code      text,
  p_seller_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.tickets%rowtype;
  s public.structures%rowtype;
begin
  select tk.* into t
  from public.tickets tk
  join public.structures st on st.id = tk.structure_id
  where tk.code = upper(p_code)
    and st.seller_id = p_seller_id
  for update of tk;

  if not found then
    return jsonb_build_object('result', 'invalid');
  end if;

  select * into s from public.structures where id = t.structure_id;

  if t.status = 'valid' then
    update public.tickets set status = 'used', used_at = now() where id = t.id;

    insert into public.activity_log (seller_id, structure_id, kind, message)
    values (s.seller_id, s.id, 'ticket_checked_in',
            format('Ticket %s checked in for %s', t.code, s.title));

    return jsonb_build_object('result', 'ok', 'event', s.title, 'code', t.code);
  elsif t.status = 'used' then
    return jsonb_build_object('result', 'already_used', 'event', s.title,
                              'used_at', t.used_at);
  else
    return jsonb_build_object('result', 'cancelled', 'event', s.title);
  end if;
end $$;


-- ---------------------------------------------------------------------
-- Lock down the functions: only the server (service role) may call them
-- ---------------------------------------------------------------------
revoke all on function public.create_pending_payment(uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.record_payment(text, text, integer, text)        from public, anon, authenticated;
revoke all on function public.fail_payment(text, text)                         from public, anon, authenticated;
revoke all on function public.get_balance(uuid)                                from public, anon, authenticated;
revoke all on function public.request_withdrawal(uuid, bigint, text)           from public, anon, authenticated;
revoke all on function public.finalize_withdrawal(uuid, boolean, text, text)   from public, anon, authenticated;
revoke all on function public.check_in_ticket(text, uuid)                      from public, anon, authenticated;

grant execute on function public.create_pending_payment(uuid, text, integer, text) to service_role;
grant execute on function public.record_payment(text, text, integer, text)        to service_role;
grant execute on function public.fail_payment(text, text)                         to service_role;
grant execute on function public.get_balance(uuid)                                to service_role;
grant execute on function public.request_withdrawal(uuid, bigint, text)           to service_role;
grant execute on function public.finalize_withdrawal(uuid, boolean, text, text)   to service_role;
grant execute on function public.check_in_ticket(text, uuid)                      to service_role;


-- ---------------------------------------------------------------------
-- Row-level security: sellers can READ their own data. Nothing else.
-- All inserts and updates happen on the server with the service role key.
-- ---------------------------------------------------------------------
alter table public.sellers         enable row level security;
alter table public.structures      enable row level security;
alter table public.chat_sessions   enable row level security;
alter table public.messages        enable row level security;
alter table public.payments        enable row level security;
alter table public.tickets         enable row level security;
alter table public.fulfillments    enable row level security;
alter table public.withdrawals     enable row level security;
alter table public.ledger_entries  enable row level security;
alter table public.activity_log    enable row level security;

create policy "sellers: read own" on public.sellers
  for select to authenticated using (id = (select auth.uid()));

create policy "structures: read own" on public.structures
  for select to authenticated using (seller_id = (select auth.uid()));

create policy "chat_sessions: read own" on public.chat_sessions
  for select to authenticated using (seller_id = (select auth.uid()));

create policy "messages: read own" on public.messages
  for select to authenticated using (
    exists (select 1 from public.chat_sessions cs
            where cs.id = messages.session_id and cs.seller_id = (select auth.uid()))
  );

create policy "payments: read own" on public.payments
  for select to authenticated using (seller_id = (select auth.uid()));

create policy "tickets: read own" on public.tickets
  for select to authenticated using (
    exists (select 1 from public.structures st
            where st.id = tickets.structure_id and st.seller_id = (select auth.uid()))
  );

create policy "fulfillments: read own" on public.fulfillments
  for select to authenticated using (
    exists (select 1 from public.payments p
            where p.id = fulfillments.payment_id and p.seller_id = (select auth.uid()))
  );

create policy "withdrawals: read own" on public.withdrawals
  for select to authenticated using (seller_id = (select auth.uid()));

create policy "ledger_entries: read own" on public.ledger_entries
  for select to authenticated using (seller_id = (select auth.uid()));

create policy "activity_log: read own" on public.activity_log
  for select to authenticated using (seller_id = (select auth.uid()));

-- Defense in depth: no direct writes from the browser, even if a policy is added by mistake.
revoke all on all tables in schema public from anon;
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
