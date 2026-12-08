create table public.workspace_invites (
  email text not null,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  role text not null check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (email, workspace_id)
);
alter table public.workspace_invites enable row level security;
create policy wi_owner on public.workspace_invites for all using (public.has_role(workspace_id,'owner')) with check (public.has_role(workspace_id,'owner'));

create or replace function public.accept_invites()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.workspace_members (workspace_id, user_id, role)
  select i.workspace_id, new.id, i.role from public.workspace_invites i
  where lower(i.email) = lower(new.email)
  on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.accept_invites();
revoke execute on function public.accept_invites() from anon, authenticated, public;
