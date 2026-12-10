-- Auto campaign: a daily quota (1-13) of submission packages, each prepared by agents and governed by gates.
create table if not exists public.campaigns (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  daily_target int not null default 3 check (daily_target between 1 and 13),
  min_pwin int not null default 30 check (min_pwin between 0 and 100),
  min_days_left int not null default 3 check (min_days_left between 1 and 30),
  max_risk int not null default 60 check (max_risk between 0 and 100),
  lanes text[] not null default array['setaside','cso','simplified','state','rfi','open'],
  approver_email text,
  reference_confirmed boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now()
);
create table if not exists public.campaign_items (
  workspace_id uuid not null,
  opportunity_id text not null,
  day date not null,
  status text not null default 'queued' check (status in ('queued','preparing','packaged','needs_input','blocked','ready','approved','submitted','rejected','failed','expired')),
  gates jsonb not null default '[]'::jsonb,
  metrics jsonb not null default '{}'::jsonb,
  artifacts jsonb not null default '{}'::jsonb,
  package_hash text,
  attempts int not null default 0,
  error text,
  queued_at timestamptz not null default now(),
  started_at timestamptz,
  packaged_at timestamptz,
  approved_by text,
  approved_at timestamptz,
  approved_hash text,
  attestations jsonb not null default '{}'::jsonb,
  rejected_reason text,
  submitted_by text,
  submitted_at timestamptz,
  confirmation text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, opportunity_id),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);
create index if not exists campaign_items_day on public.campaign_items (workspace_id, day);
alter table public.campaigns enable row level security;
alter table public.campaign_items enable row level security;
create policy cp_read on public.campaigns for select using (public.has_role(workspace_id,'viewer'));
create policy cp_write on public.campaigns for all using (public.has_role(workspace_id,'owner')) with check (public.has_role(workspace_id,'owner'));
create policy ci_read on public.campaign_items for select using (public.has_role(workspace_id,'viewer'));
create policy ci_write on public.campaign_items for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
