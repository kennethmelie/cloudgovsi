-- Watched public pages (local bids, agency forecasts, news) and matched news headlines, per workspace.
create table if not exists public.watch_pages (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  url text not null,
  name text not null,
  kind text not null default 'bids' check (kind in ('bids','forecast','news')),
  added_by text,
  last_read timestamptz,
  last_count int,
  last_note text,
  created_at timestamptz not null default now(),
  unique (workspace_id, url)
);
create table if not exists public.news_items (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  url text not null,
  title text not null,
  published date,
  matched jsonb not null default '[]'::jsonb,
  source_name text,
  found_at timestamptz not null default now(),
  primary key (workspace_id, url)
);
alter table public.watch_pages enable row level security;
alter table public.news_items enable row level security;
create policy wp_read on public.watch_pages for select using (private.has_role(workspace_id,'viewer'));
create policy wp_ins on public.watch_pages for insert with check (private.has_role(workspace_id,'editor'));
create policy wp_upd on public.watch_pages for update using (private.has_role(workspace_id,'editor')) with check (private.has_role(workspace_id,'editor'));
create policy wp_del on public.watch_pages for delete using (private.has_role(workspace_id,'editor'));
create policy ni_read on public.news_items for select using (private.has_role(workspace_id,'viewer'));
create policy ni_ins on public.news_items for insert with check (private.has_role(workspace_id,'editor'));
create policy ni_upd on public.news_items for update using (private.has_role(workspace_id,'editor')) with check (private.has_role(workspace_id,'editor'));
create policy ni_del on public.news_items for delete using (private.has_role(workspace_id,'editor'));
-- The operator's starting set: the local college, its likely federal buyers' forecasts, and contracting news.
insert into public.watch_pages (workspace_id, url, name, kind, added_by) values
 ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001','https://www.hccc.edu/administration/vendor-opportunities/','Hudson County Community College — vendor opportunities','bids','setup'),
 ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001','https://www.va.gov/osdbu/acquisition/','Department of Veterans Affairs forecast','forecast','setup'),
 ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001','https://apfs-cloud.dhs.gov/forecast','Department of Homeland Security forecast (APFS)','forecast','setup'),
 ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001','https://www.gsa.gov/small-business/forecast-of-contracting-opportunities','GSA forecast','forecast','setup'),
 ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001','https://www.govconwire.com/','GovCon Wire — contracting news','news','setup')
on conflict do nothing;
