-- Throttle for CloudGovSI's own sign-in emails. Only the Worker (service role) touches it.
create table if not exists public.signin_requests (
  id bigint generated always as identity primary key,
  email text not null,
  ip text,
  at timestamptz not null default now()
);
create index if not exists signin_requests_email_at on public.signin_requests (lower(email), at desc);
alter table public.signin_requests enable row level security;
revoke all on public.signin_requests from anon, authenticated;
