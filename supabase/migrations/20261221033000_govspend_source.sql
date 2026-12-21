-- GovSpend joins the sources (parked until approved; each workspace uses its own key).
alter table public.opportunities drop constraint if exists opportunities_source_check;
alter table public.opportunities add constraint opportunities_source_check check (source in ('SAM.gov','NJSTART','Public Purchase','IonWave','BidNet Direct','Bonfire','DemandStar','OpenGov','GSA eBuy','NASA SEWP','Grants.gov','GovSpend','Recompete','Other'));
