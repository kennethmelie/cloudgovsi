-- APEX Accelerators Goals and Metrics 2.1 (FY2025): centers count clients counseled, and events held, per topic
-- (FOCI, Mentor-Protégé, FAR 52.204-21, cybersecurity, Project Spectrum, innovation programs, DPA Title III, IBAS ...)
-- and subcontractor referrals to SBLOs (2.5). Each logged session now carries its topics, and an SBLO referral is its own kind.

alter table public.apex_engagements add column if not exists topics text[] not null default '{}';

alter table public.apex_engagements drop constraint if exists apex_engagements_kind_check;
alter table public.apex_engagements add constraint apex_engagements_kind_check
  check (kind in ('counseling','proposal_review','bid_match','registration','training','event','sblo_referral','award_report','other'));

alter table public.apex_engagements drop constraint if exists apex_engagements_topics_check;
alter table public.apex_engagements add constraint apex_engagements_topics_check
  check (topics <@ array['sam','state_local','capability_statement','cyber','far52204_21','project_spectrum','certifications','mpp','foci','gip','dpa_title3','ibas','critical_tech']::text[]);
