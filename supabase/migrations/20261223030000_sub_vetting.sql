-- Partner vetting answers for each subcontractor on the bench (ready-for-audit accounting, cyber, insurance, references, communication).
alter table public.sub_partners add column if not exists vetting jsonb not null default '{}'::jsonb;
