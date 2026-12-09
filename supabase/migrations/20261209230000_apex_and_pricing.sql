-- Subscription schedule (Scout / Starter / Pro / Agency), free adviser seats, plan requests,
-- and the APEX Accelerator workspace: relationship, readiness answers, engagement log.

alter table public.workspaces drop constraint if exists workspaces_plan_check;
alter table public.workspaces add constraint workspaces_plan_check check (plan in ('trial','scout','starter','pro','enterprise','internal'));
alter table public.workspaces add column if not exists apex_client boolean not null default false;
alter table public.workspaces add column if not exists plan_requested text check (plan_requested in ('scout','starter','pro','enterprise'));
alter table public.workspaces add column if not exists plan_billing text check (plan_billing in ('monthly','annual'));
alter table public.workspaces add column if not exists plan_requested_at timestamptz;

alter table public.workspace_members add column if not exists adviser boolean not null default false;
alter table public.workspace_invites add column if not exists adviser boolean not null default false;

-- An invite turns into a membership once, then goes away, so seats are counted once.
create or replace function public.accept_invites()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role, adviser)
  select i.workspace_id, new.id, i.role, i.adviser from public.workspace_invites i
  where lower(i.email) = lower(new.email)
  on conflict do nothing;
  delete from public.workspace_invites where lower(email) = lower(new.email);
  return new;
end $$;
revoke execute on function public.accept_invites() from anon, authenticated, public;
-- Clean up invites already accepted.
delete from public.workspace_invites i using auth.users u, public.workspace_members m
 where lower(u.email) = lower(i.email) and m.user_id = u.id and m.workspace_id = i.workspace_id;

-- APEX Accelerator relationship, one per workspace.
create table if not exists public.apex_relationship (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
-- Every touch with the center: counseling, proposal reviews, bid matches, training, events, award reports.
create table if not exists public.apex_engagements (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  day date not null default current_date,
  kind text not null check (kind in ('counseling','proposal_review','bid_match','registration','training','event','award_report','other')),
  topic text not null,
  notes text,
  next_step text,
  next_date date,
  opportunity_id text,
  done boolean not null default false,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists apex_eng_ws on public.apex_engagements (workspace_id, day desc);
alter table public.apex_relationship enable row level security;
alter table public.apex_engagements enable row level security;
create policy ar_read on public.apex_relationship for select using (private.has_role(workspace_id,'viewer'));
create policy ar_ins on public.apex_relationship for insert with check (private.has_role(workspace_id,'editor'));
create policy ar_upd on public.apex_relationship for update using (private.has_role(workspace_id,'editor')) with check (private.has_role(workspace_id,'editor'));
create policy ar_del on public.apex_relationship for delete using (private.has_role(workspace_id,'owner'));
create policy ae_read on public.apex_engagements for select using (private.has_role(workspace_id,'viewer'));
create policy ae_ins on public.apex_engagements for insert with check (private.has_role(workspace_id,'editor'));
create policy ae_upd on public.apex_engagements for update using (private.has_role(workspace_id,'editor')) with check (private.has_role(workspace_id,'editor'));
create policy ae_del on public.apex_engagements for delete using (private.has_role(workspace_id,'editor'));

-- Operator console: add the plan request and APEX flag (still counts only).
drop function if exists public.tenant_summary();
create function public.tenant_summary() returns table(id uuid, name text, kind text, plan text, status text, trial_ends date, created_at timestamptz, created_by text, members bigint, opportunities bigint, submitted bigint, usage_month text, claude_calls int, last_daily date, plan_requested text, plan_billing text, apex_client boolean) language sql stable security definer set search_path = public as $$
  select w.id, w.name, w.kind, w.plan, w.status, w.trial_ends, w.created_at, w.created_by,
    (select count(*) from public.workspace_members m where m.workspace_id = w.id),
    (select count(*) from public.opportunities o where o.workspace_id = w.id),
    (select count(*) from public.opportunities o where o.workspace_id = w.id and o.stage in ('submitted','won','lost')),
    w.usage_month, w.claude_calls, w.last_daily, w.plan_requested, w.plan_billing, w.apex_client
  from public.workspaces w order by w.created_at;
$$;
revoke execute on function public.tenant_summary() from public, anon, authenticated;
grant execute on function public.tenant_summary() to service_role;

-- Watched pages that moved: DHS APFS host, VA forecast now read from Acquisition Gateway, GovCon Wire through its feed.
update public.watch_pages set url = 'https://apfs-era.dhs.gov/public-view' where url like 'https://apfs-cloud.dhs.gov%';
update public.watch_pages set url = 'https://acquisitiongateway.gov/forecast-search?agency=8', name = 'Department of Veterans Affairs forecast (Acquisition Gateway)' where url like 'https://www.va.gov/osdbu/acquisition%';
update public.watch_pages set url = 'https://www.govconwire.com/feed/' where url in ('https://www.govconwire.com/','https://www.govconwire.com');

-- The operator workspace's APEX center: NJIT APEX Accelerator, Newark.
insert into public.apex_relationship (workspace_id, data, updated_by) values
 ('6c0d1a5e-7c1a-4c2b-9a51-0c10d6f0a001', '{"center":"NJIT APEX Accelerator","centerUrl":"https://www.njit.edu/apex/","signupUrl":"https://njitapex.ecenterdirect.com/signup","contactsUrl":"https://www.njit.edu/apex/contacts","state":"NJ","status":"not_registered"}'::jsonb, 'setup')
on conflict (workspace_id) do nothing;
