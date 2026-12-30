-- Heritage Ledger Step 11: PostgreSQL Security & RLS Hardening Migration
-- Safe and idempotent to run multiple times after migrations 001–007.

begin;

-- 1. Enable RLS on schema_migrations (was the only table without explicit RLS enabled)
alter table if exists public.schema_migrations enable row level security;

drop policy if exists "service_role_schema_migrations" on public.schema_migrations;
create policy "service_role_schema_migrations" on public.schema_migrations
  for all using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

-- 2. Tighten public_read_deceased_records so records inside unapproved or private collections
-- cannot be read directly via PostgREST even if the individual record row has is_public = true.
drop policy if exists "public_read_deceased_records" on public.historical_records;
create policy "public_read_deceased_records" on public.historical_records
  for select using (
    is_public = true
    and is_private = false
    and is_living = false
    and (
      collection_id is null
      or exists (
        select 1 from public.historical_collections c
        where c.id = historical_records.collection_id
          and c.is_public = true
          and c.approval_status = 'approved'
      )
    )
  );

-- 3. Explicit service_role-only policies on sensitive administrative & audit tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'admin_users',
    'audit_logs',
    'import_jobs',
    'record_duplicates',
    'api_integrations'
  ] loop
    if exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = tbl
    ) then
      execute format('alter table public.%I enable row level security', tbl);
      execute format('drop policy if exists %I on public.%I', 'service_role_' || tbl, tbl);
      execute format(
        'create policy %I on public.%I for all using (auth.role() = ''service_role'') with check (auth.role() = ''service_role'')',
        'service_role_' || tbl,
        tbl
      );
    end if;
  end loop;
end $$;

-- 4. Revoke direct browser-role mutations on archive & admin tables (all writes go through
-- authenticated Heritage Ledger server routes using SUPABASE_SERVICE_ROLE_KEY).
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- Record migration version
insert into public.schema_migrations (version, description)
values ('008_security_hardening', 'Enable RLS on schema_migrations, enforce approved-collection check on public records, explicit service_role policies, and revoke direct browser writes.')
on conflict (version) do nothing;

commit;
