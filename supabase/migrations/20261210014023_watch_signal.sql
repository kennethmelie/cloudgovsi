alter table public.watch_pages drop constraint if exists watch_pages_kind_check;
alter table public.watch_pages add constraint watch_pages_kind_check check (kind in ('bids','forecast','news','signal'));
