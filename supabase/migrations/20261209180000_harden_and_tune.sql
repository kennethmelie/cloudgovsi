-- Security and performance remediation from the Supabase advisors (Dec 9, 2026).

-- 3. signin_requests is written only by the server: say so explicitly.
drop policy if exists signin_none on public.signin_requests;
create policy signin_none on public.signin_requests for all to anon, authenticated using (false) with check (false);

-- 4. One policy per action: split every "for all" write policy that overlaps a read policy into insert/update/delete.
do $$
declare p record; base text; cond text;
begin
  for p in select tablename, policyname, qual from pg_policies
           where schemaname = 'public' and cmd = 'ALL'
             and tablename in (select tablename from pg_policies where schemaname = 'public' and cmd = 'SELECT')
  loop
    cond := p.qual;
    base := p.policyname;
    execute format('drop policy %I on public.%I', base, p.tablename);
    execute format('create policy %I on public.%I for insert with check (%s)', base || '_ins', p.tablename, cond);
    execute format('create policy %I on public.%I for update using (%s) with check (%s)', base || '_upd', p.tablename, cond, cond);
    execute format('create policy %I on public.%I for delete using (%s)', base || '_del', p.tablename, cond);
  end loop;
end $$;

-- 5. Cover the foreign keys.
create index if not exists amendments_ws on public.amendments (workspace_id);
create index if not exists amendments_ws_opp on public.amendments (workspace_id, opportunity_id);
create index if not exists api_keys_ws on public.api_keys (workspace_id);
create index if not exists documents_ws on public.documents (workspace_id);
create index if not exists notes_ws on public.notes (workspace_id);
create index if not exists notes_ws_opp on public.notes (workspace_id, opportunity_id);
create index if not exists scan_runs_ws on public.scan_runs (workspace_id);
create index if not exists tasks_ws_opp on public.tasks (workspace_id, opportunity_id);
create index if not exists workspace_invites_ws on public.workspace_invites (workspace_id);
create index if not exists workspace_members_user on public.workspace_members (user_id);

-- 1. has_role is needed inside RLS policies but should not be callable as an API endpoint:
--    move it to a non-exposed schema. Policies point at the function itself, so they keep working.
create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;
alter function public.has_role(uuid, text) set schema private;
revoke execute on function private.has_role(uuid, text) from public;
grant execute on function private.has_role(uuid, text) to anon, authenticated, service_role;

-- 2. audit_verify runs as the caller: row-level security already limits the ledger to members.
create or replace function public.audit_verify(ws uuid)
 returns table(entries bigint, intact boolean, first_bad bigint)
 language plpgsql stable security invoker
 set search_path to 'public', 'extensions'
as $function$
declare r record; prev text := 'genesis'; n bigint := 0; bad bigint := null;
begin
  if not private.has_role(ws,'viewer') then raise exception 'not a member'; end if;
  for r in select * from public.audit_ledger where workspace_id = ws order by id loop
    n := n + 1;
    if bad is null and (r.prev_hash <> prev or r.hash <> encode(extensions.digest(r.prev_hash || '|' || to_char(r.at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || r.action || '|' || r.detail, 'sha256'), 'hex')) then
      bad := r.id;
    end if;
    prev := r.hash;
  end loop;
  return query select n, bad is null, bad;
end $function$;
revoke execute on function public.audit_verify(uuid) from public, anon;
grant execute on function public.audit_verify(uuid) to authenticated;

