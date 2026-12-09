-- First Win tab: playbook and per-bid runbooks built by the first-win engine.
create table if not exists public.first_win (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  playbook jsonb not null default '{}'::jsonb,
  playbook_at timestamptz,
  runbooks jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.first_win enable row level security;
create policy fw_read on public.first_win for select using (public.has_role(workspace_id,'viewer'));
create policy fw_write on public.first_win for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));

create table if not exists public.first_win_runbooks (
  workspace_id uuid not null,
  opportunity_id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, opportunity_id),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);
alter table public.first_win_runbooks enable row level security;
create policy fwr_read on public.first_win_runbooks for select using (public.has_role(workspace_id,'viewer'));
create policy fwr_write on public.first_win_runbooks for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
