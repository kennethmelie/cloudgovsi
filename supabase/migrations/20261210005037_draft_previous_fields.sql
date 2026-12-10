-- Keep the previous draft when a re-draft replaces it, so nobody loses edits.
alter table public.drafts add column if not exists previous_fields jsonb;
alter table public.drafts add column if not exists previous_at timestamptz;
