-- Defense in depth for multi-tenant isolation, enforced in the database whatever path a write takes
-- (the app, or a direct call to the REST API with a member's token).
-- 1. A stored file can only point into its own workspace's storage folder.
alter table public.documents drop constraint if exists documents_r2_key_in_workspace;
alter table public.documents add constraint documents_r2_key_in_workspace check (r2_key like workspace_id::text || '/%');
-- 2. Links people click are https only (no javascript: or data: links).
alter table public.opportunities drop constraint if exists opportunities_url_https;
alter table public.opportunities add constraint opportunities_url_https check (url is null or url ~ '^https://');
alter table public.news_items drop constraint if exists news_items_url_https;
alter table public.news_items add constraint news_items_url_https check (url ~ '^https://');
alter table public.watch_pages drop constraint if exists watch_pages_url_https;
alter table public.watch_pages add constraint watch_pages_url_https check (url ~ '^https://');
-- 3. The audit ledger is append-only for members: no edits or deletes through the API.
revoke update, delete on public.audit_ledger from anon, authenticated;
