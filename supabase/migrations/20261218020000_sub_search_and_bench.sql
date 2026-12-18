-- Find subcontractors for a pursuit, and track which ones are available, committed or exclusive.
alter table public.opportunities add column if not exists team jsonb not null default '{}'::jsonb;

create table if not exists public.sub_partners (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id text not null, uei text, cage text, name text not null, state text,
  naics jsonb not null default '[]'::jsonb, small_naics jsonb not null default '[]'::jsonb, socio jsonb not null default '[]'::jsonb,
  sam_status text, sam_expires date, excluded boolean, sam_checked_at timestamptz, past_awards numeric,
  poc jsonb not null default '[]'::jsonb, contact_email text, website text,
  availability text not null default 'unknown' check (availability in ('available','limited','unavailable','unknown')),
  capacity_fte numeric check (capacity_fte >= 0), available_from date, labor jsonb not null default '[]'::jsonb,
  rates text, clearance text, notes text, confirmed_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (workspace_id, id)
);

create table if not exists public.sub_assignments (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  partner_id text not null, opportunity_id text not null, scope text,
  share_pct numeric check (share_pct between 0 and 100), fte numeric check (fte >= 0),
  status text not null default 'identified' check (status in ('identified','contacted','interested','nda','teaming_agreement','committed','declined')),
  exclusive boolean not null default false, match_score int check (match_score between 0 and 100),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, partner_id, opportunity_id),
  foreign key (workspace_id, partner_id) references public.sub_partners(workspace_id, id) on delete cascade
);

alter table public.sub_partners enable row level security;
alter table public.sub_assignments enable row level security;
create policy sp_read on public.sub_partners for select using (private.has_role(workspace_id, 'viewer'));
create policy sp_ins on public.sub_partners for insert with check (private.has_role(workspace_id, 'editor'));
create policy sp_upd on public.sub_partners for update using (private.has_role(workspace_id, 'editor')) with check (private.has_role(workspace_id, 'editor'));
create policy sp_del on public.sub_partners for delete using (private.has_role(workspace_id, 'editor'));
create policy sa_read on public.sub_assignments for select using (private.has_role(workspace_id, 'viewer'));
create policy sa_ins on public.sub_assignments for insert with check (private.has_role(workspace_id, 'editor'));
create policy sa_upd on public.sub_assignments for update using (private.has_role(workspace_id, 'editor')) with check (private.has_role(workspace_id, 'editor'));
create policy sa_del on public.sub_assignments for delete using (private.has_role(workspace_id, 'editor'));
