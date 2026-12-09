-- Applied to the project on Dec 9, 2026; recorded here so the repository matches the database.
create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;
