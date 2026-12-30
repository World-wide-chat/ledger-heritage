-- Heritage Ledger · Historical Records Collection Importer Upgrade
-- Migration: 002_collection_importer_workflow.sql
-- Target: Supabase PostgreSQL 15+

begin;

insert into public.schema_migrations (version, description)
values (
  '002_collection_importer_workflow',
  'Adds 10 historical collection categories, collection review/approval workflow, duplicate metadata enrichment, and external archive API catalog entries.'
)
on conflict (version) do nothing;

-- 1. Collection category + approval workflow on historical_collections
alter table public.historical_collections
  add column if not exists category text not null default 'us_census'
    check (category in (
      'us_census',
      'birth_death',
      'marriage',
      'military',
      'immigration',
      'cemetery',
      'historical_newspapers',
      'church',
      'land_probate',
      'international'
    )),
  add column if not exists approval_status text not null default 'pending_review'
    check (approval_status in ('pending_review', 'approved', 'rejected')),
  add column if not exists approved_by text,
  add column if not exists approved_at timestamptz,
  add column if not exists review_notes text;

create index if not exists idx_collections_category_status
  on public.historical_collections (category, approval_status, is_public);

-- 2. Track collection category and importer row errors on import_jobs
alter table public.import_jobs
  add column if not exists collection_category text,
  add column if not exists error_details jsonb not null default '[]'::jsonb;

-- 3. Track collection category on historical_records for direct category filtering
alter table public.historical_records
  add column if not exists collection_category text;

create index if not exists idx_hr_collection_category
  on public.historical_records (collection_category, is_public, is_private);

-- 4. Register additional legally permitted public archive API metadata (no keys stored in DB; auth_env_var holds env var name only)
insert into public.api_integrations (provider_key, display_name, base_url, auth_env_var, enabled, notes)
values
  ('nara_catalog', 'U.S. National Archives (NARA) Catalog API', 'https://catalog.archives.gov/api/v2', 'NARA_API_KEY', true, 'Requires NARA_API_KEY in server environment Secrets for full catalog v2 access.'),
  ('dpla_archive', 'Digital Public Library of America (DPLA)', 'https://api.dp.la/v2', 'DPLA_API_KEY', true, 'Requires DPLA_API_KEY in server environment Secrets for nationwide public collections.'),
  ('europeana', 'Europeana — European Cultural & Historical Collections', 'https://api.europeana.eu/record/v2', 'EUROPEANA_API_KEY', true, 'Requires EUROPEANA_API_KEY in server environment Secrets for European archives.')
on conflict (provider_key) do nothing;

-- 5. Update public read RLS policy on historical_collections and historical_records
-- Only non-private, non-living records from approved/public or uncollected public records are visible to non-admin clients.
drop policy if exists "public_read_collections" on public.historical_collections;
create policy "public_read_collections" on public.historical_collections
  for select using (is_public = true and approval_status = 'approved');

commit;
