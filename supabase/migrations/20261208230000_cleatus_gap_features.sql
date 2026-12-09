-- New sources
alter table public.opportunities drop constraint if exists opportunities_source_check;
alter table public.opportunities add constraint opportunities_source_check
  check (source in ('SAM.gov','NJSTART','Public Purchase','IonWave','Grants.gov','Recompete'));

-- Pursuit fields: decision, intel, outcome, ownership, change tracking
alter table public.opportunities
  add column if not exists value_estimate text,
  add column if not exists owner_email text,
  add column if not exists go_decision text check (go_decision in ('go','conditional','nogo')),
  add column if not exists go_score int check (go_score between 0 and 100),
  add column if not exists go_detail jsonb not null default '{}'::jsonb,
  add column if not exists brief text,
  add column if not exists capture_plan jsonb not null default '{}'::jsonb,
  add column if not exists market jsonb not null default '{}'::jsonb,
  add column if not exists contacts jsonb not null default '[]'::jsonb,
  add column if not exists outcome_reason text,
  add column if not exists award_amount numeric,
  add column if not exists awardee text,
  add column if not exists detail_hash text,
  add column if not exists amended_at timestamptz,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists stale boolean not null default false;

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
revoke execute on function public.touch_updated_at() from anon, authenticated, public;
drop trigger if exists opportunities_touch on public.opportunities;
create trigger opportunities_touch before update on public.opportunities for each row execute function public.touch_updated_at();

alter table public.drafts add column if not exists review jsonb not null default '{}'::jsonb;

-- Tasks (capture plan milestones, backward planner, manual)
create table public.tasks (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  opportunity_id text,
  title text not null,
  due date,
  owner_email text,
  done boolean not null default false,
  kind text not null default 'task' check (kind in ('task','milestone','reminder')),
  created_at timestamptz not null default now(),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);
create index tasks_ws_due on public.tasks (workspace_id, due);

-- Notes / activity on a pursuit
create table public.notes (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  opportunity_id text not null,
  author_email text,
  body text not null,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);

-- Amendments detected on tracked pursuits
create table public.amendments (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  opportunity_id text not null,
  detected_at timestamptz not null default now(),
  summary text not null,
  impact text,
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);

-- Document hub: files in R2, extracted text here
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('past_performance','resume','proposal','capability','certification','other')),
  name text not null,
  r2_key text not null,
  content_type text,
  size_bytes int,
  text text,
  uploaded_by text,
  created_at timestamptz not null default now()
);

-- Workspace settings: alerts and integrations
create table public.workspace_settings (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  alert_email text,
  digest_enabled boolean not null default true,
  reminder_days int[] not null default '{7,3,1}',
  stale_days int not null default 14,
  slack_webhook text,
  teams_webhook text,
  webhook_url text,
  updated_at timestamptz not null default now()
);
insert into public.workspace_settings (workspace_id, alert_email)
  values ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001','kmelie@cloudonesoftware.com') on conflict do nothing;

-- API keys for REST and MCP (only a hash is stored)
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  created_by text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

alter table public.tasks enable row level security;
alter table public.notes enable row level security;
alter table public.amendments enable row level security;
alter table public.documents enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.api_keys enable row level security;

create policy tk_read on public.tasks for select using (public.has_role(workspace_id,'viewer'));
create policy tk_write on public.tasks for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy nt_read on public.notes for select using (public.has_role(workspace_id,'viewer'));
create policy nt_write on public.notes for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy am_read on public.amendments for select using (public.has_role(workspace_id,'viewer'));
create policy am_write on public.amendments for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy dc_read on public.documents for select using (public.has_role(workspace_id,'viewer'));
create policy dc_write on public.documents for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy st_read on public.workspace_settings for select using (public.has_role(workspace_id,'viewer'));
create policy st_write on public.workspace_settings for all using (public.has_role(workspace_id,'owner')) with check (public.has_role(workspace_id,'owner'));
create policy ak_owner on public.api_keys for all using (public.has_role(workspace_id,'owner')) with check (public.has_role(workspace_id,'owner'));
