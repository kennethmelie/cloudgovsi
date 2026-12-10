-- Win strategy per bid: Section L/M outline, win themes (feature -> benefit -> proof), discriminators.
alter table public.drafts add column if not exists win_plan jsonb;
