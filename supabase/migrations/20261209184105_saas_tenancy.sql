-- Multi-company SaaS: workspace plans and status, per-workspace secrets, usage metering, operator summary.
alter table public.workspaces add column if not exists kind text not null default 'customer' check (kind in ('internal','customer'));
alter table public.workspaces add column if not exists plan text not null default 'trial' check (plan in ('trial','starter','pro','internal'));
alter table public.workspaces add column if not exists status text not null default 'active' check (status in ('active','suspended'));
alter table public.workspaces add column if not exists trial_ends date;
alter table public.workspaces add column if not exists created_by text;
alter table public.workspaces add column if not exists inbound_token text unique default substr(md5(random()::text || clock_timestamp()::text), 1, 10);
alter table public.workspaces add column if not exists last_daily date;
alter table public.workspaces add column if not exists usage_month text;
alter table public.workspaces add column if not exists claude_calls int not null default 0;
update public.workspaces set kind = 'internal', plan = 'internal' where id = '6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001';
update public.workspaces set inbound_token = substr(md5(random()::text || id::text), 1, 10) where inbound_token is null;

alter table public.workspace_invites add column if not exists label text;

-- Secrets (a customer's own SAM.gov API key): encrypted by the server, never readable through the API.
create table if not exists public.workspace_secrets (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  value_enc text not null,
  last4 text,
  set_at timestamptz not null default now(),
  set_by text,
  primary key (workspace_id, name)
);
alter table public.workspace_secrets enable row level security;
create policy secrets_none on public.workspace_secrets for all to anon, authenticated using (false) with check (false);

-- Usage metering, called by the server only.
create or replace function public.bump_usage(ws uuid, n int, m text) returns void language sql security definer set search_path = public as $$
  update public.workspaces set claude_calls = case when usage_month = m then claude_calls + n else n end, usage_month = m where id = ws;
$$;
revoke execute on function public.bump_usage(uuid, int, text) from public, anon, authenticated;
grant execute on function public.bump_usage(uuid, int, text) to service_role;

-- Operator console: counts per workspace, never content.
create or replace function public.tenant_summary() returns table(id uuid, name text, kind text, plan text, status text, trial_ends date, created_at timestamptz, created_by text, members bigint, opportunities bigint, submitted bigint, usage_month text, claude_calls int, last_daily date) language sql stable security definer set search_path = public as $$
  select w.id, w.name, w.kind, w.plan, w.status, w.trial_ends, w.created_at, w.created_by,
    (select count(*) from public.workspace_members m where m.workspace_id = w.id),
    (select count(*) from public.opportunities o where o.workspace_id = w.id),
    (select count(*) from public.opportunities o where o.workspace_id = w.id and o.stage in ('submitted','won','lost')),
    w.usage_month, w.claude_calls, w.last_daily
  from public.workspaces w order by w.created_at;
$$;
revoke execute on function public.tenant_summary() from public, anon, authenticated;
grant execute on function public.tenant_summary() to service_role;
