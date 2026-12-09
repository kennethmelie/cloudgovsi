alter table public.opportunities drop constraint if exists opportunities_source_check;
alter table public.opportunities add constraint opportunities_source_check
  check (source in ('SAM.gov','NJSTART','Public Purchase','IonWave','Grants.gov','Recompete','Other'));
