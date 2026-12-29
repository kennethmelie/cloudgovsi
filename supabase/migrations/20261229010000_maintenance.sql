-- Truncation guard: one row per prompt input or AI answer that still had to be shortened.
create table if not exists public.truncation_events (id bigserial primary key, at timestamptz not null default now(), where_ text not null, original int not null, kept int not null);
create index if not exists truncation_events_at on public.truncation_events(at desc);
alter table public.truncation_events enable row level security;
revoke all on public.truncation_events from anon, authenticated;
-- Self-maintenance agent: one row per daily run with its checks, fixes and findings.
create table if not exists public.maintenance_runs (id bigserial primary key, at timestamptz not null default now(), workspace_id uuid references public.workspaces(id) on delete cascade, status text not null default 'ok', checks jsonb not null default '[]'::jsonb, fixed jsonb not null default '[]'::jsonb);
create index if not exists maintenance_runs_ws_at on public.maintenance_runs(workspace_id, at desc);
alter table public.maintenance_runs enable row level security;
revoke all on public.maintenance_runs from anon, authenticated;
