-- Keeps SAM.gov API answers for a few hours so rescans don't burn the key's small daily allowance.
create table if not exists public.sam_cache (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  key text not null,
  listings jsonb not null default '[]'::jsonb,
  at timestamptz not null default now(),
  primary key (workspace_id, key)
);
alter table public.sam_cache enable row level security;
create policy sc_read on public.sam_cache for select using (public.has_role(workspace_id,'viewer'));
create policy sc_write on public.sam_cache for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
