revoke execute on function public.has_role(uuid, text) from anon, public;
revoke execute on function public.audit_verify(uuid) from anon, public;
grant execute on function public.has_role(uuid, text) to authenticated;
grant execute on function public.audit_verify(uuid) to authenticated;
comment on schema public is 'CloudGovSI';
