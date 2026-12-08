create extension if not exists pgcrypto with schema extensions;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create or replace function public.has_role(ws uuid, min_role text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = ws and m.user_id = auth.uid()
      and (case m.role when 'owner' then 3 when 'editor' then 2 else 1 end)
          >= (case min_role when 'owner' then 3 when 'editor' then 2 else 1 end)
  );
$$;

create table public.capture_profiles (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.opportunities (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  id text not null,
  source text not null check (source in ('SAM.gov','NJSTART','Public Purchase')),
  title text not null,
  number text, agency text, due date, url text, summary text, naics text,
  set_aside text, type text, detail text,
  stage text not null default 'new' check (stage in ('new','qualify','write','ready','submitted','nobid','won','lost')),
  pwin int check (pwin between 0 and 100),
  requires_subcontracting boolean,
  set_aside_ok boolean,
  reasons jsonb not null default '[]'::jsonb,
  gaps jsonb not null default '[]'::jsonb,
  confirmation text,
  found_at timestamptz not null default now(),
  scored_at timestamptz,
  submitted_at timestamptz,
  primary key (workspace_id, id)
);
create index opportunities_ws_pwin on public.opportunities (workspace_id, pwin desc);

create table public.requirements (
  workspace_id uuid not null,
  opportunity_id text not null,
  overview jsonb not null default '{}'::jsonb,
  tabs jsonb not null default '{}'::jsonb,
  extracted_at timestamptz not null default now(),
  primary key (workspace_id, opportunity_id),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);

create table public.drafts (
  workspace_id uuid not null,
  opportunity_id text not null,
  fields jsonb not null default '[]'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  drafted_at timestamptz,
  packaged_at timestamptz,
  primary key (workspace_id, opportunity_id),
  foreign key (workspace_id, opportunity_id) references public.opportunities(workspace_id, id) on delete cascade
);

create table public.scan_runs (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  source text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  found int, new_count int,
  status text not null default 'running',
  note text
);

create table public.audit_ledger (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid default auth.uid(),
  action text not null,
  detail text not null default '',
  prev_hash text not null,
  hash text not null
);
create index audit_ledger_ws on public.audit_ledger (workspace_id, id);

create or replace function public.audit_chain()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare last text;
begin
  perform pg_advisory_xact_lock(hashtext(new.workspace_id::text));
  select hash into last from public.audit_ledger where workspace_id = new.workspace_id order by id desc limit 1;
  new.prev_hash := coalesce(last, 'genesis');
  new.at := coalesce(new.at, now());
  new.hash := encode(extensions.digest(new.prev_hash || '|' || to_char(new.at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || new.action || '|' || new.detail, 'sha256'), 'hex');
  return new;
end $$;
create trigger audit_chain_bi before insert on public.audit_ledger for each row execute function public.audit_chain();

create or replace function public.audit_verify(ws uuid)
returns table (entries bigint, intact boolean, first_bad bigint)
language plpgsql stable security definer set search_path = public, extensions as $$
declare r record; prev text := 'genesis'; n bigint := 0; bad bigint := null;
begin
  if not public.has_role(ws,'viewer') then raise exception 'not a member'; end if;
  for r in select * from public.audit_ledger where workspace_id = ws order by id loop
    n := n + 1;
    if bad is null and (r.prev_hash <> prev or r.hash <> encode(extensions.digest(r.prev_hash || '|' || to_char(r.at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || r.action || '|' || r.detail, 'sha256'), 'hex')) then
      bad := r.id;
    end if;
    prev := r.hash;
  end loop;
  return query select n, bad is null, bad;
end $$;

alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.capture_profiles enable row level security;
alter table public.opportunities enable row level security;
alter table public.requirements enable row level security;
alter table public.drafts enable row level security;
alter table public.scan_runs enable row level security;
alter table public.audit_ledger enable row level security;

create policy ws_read on public.workspaces for select using (public.has_role(id,'viewer'));
create policy wm_read on public.workspace_members for select using (public.has_role(workspace_id,'viewer'));
create policy wm_owner on public.workspace_members for all using (public.has_role(workspace_id,'owner')) with check (public.has_role(workspace_id,'owner'));

create policy cp_read on public.capture_profiles for select using (public.has_role(workspace_id,'viewer'));
create policy cp_write on public.capture_profiles for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy op_read on public.opportunities for select using (public.has_role(workspace_id,'viewer'));
create policy op_write on public.opportunities for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy rq_read on public.requirements for select using (public.has_role(workspace_id,'viewer'));
create policy rq_write on public.requirements for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy dr_read on public.drafts for select using (public.has_role(workspace_id,'viewer'));
create policy dr_write on public.drafts for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy sr_read on public.scan_runs for select using (public.has_role(workspace_id,'viewer'));
create policy sr_write on public.scan_runs for all using (public.has_role(workspace_id,'editor')) with check (public.has_role(workspace_id,'editor'));
create policy al_read on public.audit_ledger for select using (public.has_role(workspace_id,'viewer'));
create policy al_insert on public.audit_ledger for insert with check (public.has_role(workspace_id,'editor'));

revoke update, delete, truncate on public.audit_ledger from anon, authenticated;
revoke execute on function public.audit_chain() from anon, authenticated, public;
