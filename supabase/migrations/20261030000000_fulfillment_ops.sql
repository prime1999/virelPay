-- =====================================================================
-- Virel: fulfillment tracking and notification settings
-- Run AFTER 20261026000000_virel_schema.sql.   Safe to run twice.
--
-- What this adds
--   fulfillments.attempts / last_error / last_attempt_at / alerted_at
--       so every after-payment step records how many times it ran, why it
--       failed, and whether the seller was already warned about it.
--   fulfillments.status gains 'processing'
--       so two requests (the buyer's return page and PayPal's webhook) can't
--       both run the same step, which would email the buyer twice.
--   sellers.notify_failures / notify_sales
--       the seller's notification switches (both on by default).
-- =====================================================================

alter table public.fulfillments
  add column if not exists attempts        integer     not null default 0,
  add column if not exists last_error      text,
  add column if not exists last_attempt_at timestamptz,
  add column if not exists alerted_at      timestamptz;

-- The original check only allowed pending / done / failed.
alter table public.fulfillments drop constraint if exists fulfillments_status_check;
alter table public.fulfillments
  add constraint fulfillments_status_check
  check (status in ('pending', 'processing', 'done', 'failed'));

create index if not exists fulfillments_status_idx
  on public.fulfillments (status, created_at);

alter table public.sellers
  add column if not exists notify_failures boolean not null default true,
  add column if not exists notify_sales    boolean not null default true;
