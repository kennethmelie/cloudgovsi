-- Card billing through Stripe. The webhook is the only writer of these columns; plan and status stay the
-- entitlement the app reads, so billing state is never consulted at request time.
alter table public.workspaces
  add column if not exists stripe_customer_id text unique,
  add column if not exists stripe_subscription_id text,
  add column if not exists billing_status text,
  add column if not exists billing_interval text,
  add column if not exists current_period_end timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists plan_lapsed boolean not null default false;

-- Each Stripe event is applied once.
create table if not exists public.billing_events (
  id text primary key,
  type text not null,
  workspace_id uuid references public.workspaces(id) on delete set null,
  received_at timestamptz not null default now()
);
alter table public.billing_events enable row level security;
revoke all on public.billing_events from anon, authenticated;
