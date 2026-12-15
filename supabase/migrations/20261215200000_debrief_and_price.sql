-- Debriefing and protest dates, lessons from the loss, and the price volume build-up, per bid.
alter table public.opportunities add column if not exists debrief jsonb;
alter table public.opportunities add column if not exists price jsonb;
