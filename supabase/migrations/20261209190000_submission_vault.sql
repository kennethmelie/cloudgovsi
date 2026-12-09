-- Submission vault: standing compliance documents with slots and expiry dates.
alter table public.documents drop constraint if exists documents_kind_check;
alter table public.documents add constraint documents_kind_check check (kind in ('past_performance','resume','proposal','capability','certification','other','compliance'));
alter table public.documents add column if not exists slot text;
alter table public.documents add column if not exists issued date;
alter table public.documents add column if not exists expires date;
alter table public.documents add column if not exists notes text;
create index if not exists documents_ws_slot on public.documents (workspace_id, slot) where kind = 'compliance';
