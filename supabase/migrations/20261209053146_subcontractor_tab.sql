-- Subcontractor tab: sub pWin on bids we can't win as prime, SBA SUBNet notices, primes to team with.

alter table public.opportunities add column if not exists sub jsonb not null default '{}'::jsonb;

create table if not exists public.sub_notices (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id text not null,
  title text not null,
  prime text,
  description text,
  naics text,
  place text,
  closes date,
  starts date,
  contact text,
  contact_email text,
  url text,
  source text not null default 'SBA SUBNet',
  sub_pwin int check (sub_pwin between 0 and 100),
  role text,
  reasons jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  status text not null default 'new' check (status in ('new','contacted','teaming','pass')),
  outreach jsonb not null default '{}'::jsonb,
  found_at timestamptz not null default now(),
  scored_at timestamptz,
  primary key (workspace_id, id)
);

create table if not exists public.teaming_primes (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id text not null,
  name text not null,
  total numeric not null default 0,
  awards int not null default 0,
  agencies jsonb not null default '[]'::jsonb,
  naics jsonb not null default '[]'::jsonb,
  examples jsonb not null default '[]'::jsonb,
  linked_bids jsonb not null default '[]'::jsonb,
  contact text,
  contact_email text,
  fit int check (fit between 0 and 100),
  why text,
  status text not null default 'new' check (status in ('new','contacted','teaming','pass')),
  outreach jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, id)
);

alter table public.sub_notices enable row level security;
alter table public.teaming_primes enable row level security;
create policy sn_read on public.sub_notices for select using (public.has_role(workspace_id,'viewer'));
create policy sn_write on public.sub_notices for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy tp_read on public.teaming_primes for select using (public.has_role(workspace_id,'viewer'));
create policy tp_write on public.teaming_primes for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
