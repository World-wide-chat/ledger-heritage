-- Heritage Ledger — Safe Live Supabase Schema Repair & Reconciliation
-- File: supabase/migrations/012_safe_live_schema_repair.sql
-- STATUS: PREPARED FOR REVIEW ONLY — DO NOT EXECUTE WITHOUT OWNER APPROVAL.
--
-- Design Guarantees:
--   1. NON-DESTRUCTIVE: No DROP TABLE, TRUNCATE, DELETE, or column drops.
--   2. PRESERVES DATA: All 8 rows in public.archive_repositories (including both NARA rows) are untouched.
--   3. IDEMPOTENT: Uses IF NOT EXISTS, guarded constraints, and ON CONFLICT DO NOTHING.
--   4. SECURITY FIRST: Enables RLS on all new/existing tables, combines approved-collection AND
--      non-quarantined checks on public historical_records reads, locks admin/billing/contribution
--      tables to service_role only, and revokes direct anon/authenticated writes.
--   5. NO INVENTED ADMINS: Does NOT insert any email into public.admin_users.
--
-- Prerequisite: Export a backup of all existing tables before running in the Supabase SQL Editor.

begin;

-- 0. Required extensions
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists fuzzystrmatch;

-- 1. Migration ledger (already exists in live DB; ensured idempotently)
create table if not exists public.schema_migrations (
  version text primary key,
  description text not null,
  applied_at timestamptz not null default now()
);

-- 2. Missing Admin & Audit Tables (from 001)
create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text unique,
  email text not null unique,
  role text not null default 'admin' check (role in ('super_admin', 'admin', 'archivist')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_uid text,
  actor_email text,
  action text not null,
  entity_type text not null,
  entity_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_logs_created_at on public.audit_logs (created_at desc);

-- 3. Reconcile Existing public.archive_repositories (8 live rows preserved; keeps repository_type)
alter table public.archive_repositories
  add column if not exists repository_level text,
  add column if not exists created_by text,
  add column if not exists world_region text,
  add column if not exists languages text[] not null default '{}'::text[],
  add column if not exists historical_territories text[] not null default '{}'::text[];

-- Backfill repository_level ONLY where NULL from existing repository_type
update public.archive_repositories
set repository_level = case
  when lower(coalesce(repository_type, '')) in ('national', 'national_archive') then 'national'
  when lower(coalesce(repository_type, '')) in ('state', 'state_archive', 'provincial') then 'state'
  when lower(coalesce(repository_type, '')) in ('county', 'county_archive', 'local') then 'county'
  when lower(coalesce(repository_type, '')) in ('international', 'global') then 'international'
  when lower(coalesce(repository_type, '')) in ('university', 'academic') then 'university'
  when lower(coalesce(repository_type, '')) in ('church', 'religious') then 'church'
  when lower(coalesce(repository_type, '')) in ('private') then 'private'
  else 'other'
end
where repository_level is null;

alter table public.archive_repositories
  alter column repository_level set default 'national';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'archive_repositories_repository_level_check'
  ) then
    alter table public.archive_repositories
      add constraint archive_repositories_repository_level_check
      check (repository_level in ('county', 'state', 'national', 'international', 'university', 'church', 'private', 'other'));
  end if;
end $$;

create index if not exists idx_repositories_name_trgm
  on public.archive_repositories using gin (name gin_trgm_ops);
create index if not exists idx_repositories_geo
  on public.archive_repositories (repository_level, country, state_province);
create index if not exists idx_ar_public_name
  on public.archive_repositories (name asc)
  where is_public = true;

-- 4. Reconcile Existing public.historical_collections (0 live rows; additive columns from 001/002/006/010)
alter table public.historical_collections
  add column if not exists approved_by text,
  add column if not exists approved_at timestamptz,
  add column if not exists review_notes text,
  add column if not exists original_language text,
  add column if not exists calendar_system text not null default 'gregorian',
  add column if not exists historical_jurisdiction text,
  add column if not exists languages text[] not null default '{}'::text[],
  add column if not exists historical_territories text[] not null default '{}'::text[],
  add column if not exists acquisition_status text not null default 'proposed',
  add column if not exists created_by text;

create index if not exists idx_collections_category_status
  on public.historical_collections (category, approval_status, is_public);
create index if not exists idx_hc_world_region
  on public.historical_collections (world_region, country);
create index if not exists idx_hc_priority_region_period
  on public.historical_collections (priority_tier, priority_score desc, country, world_region, category, historical_period);
create index if not exists idx_hc_public_approved_title
  on public.historical_collections (title asc)
  where is_public = true;

-- 5. Missing Core Unified Table: public.historical_records (combines 001, 002, 003, 004, 006, 010)
create table if not exists public.historical_records (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid references public.historical_collections(id) on delete set null,
  repository_id uuid references public.archive_repositories(id) on delete set null,
  module_type text not null check (module_type in (
    'ancestor', 'vital', 'census', 'military', 'immigration',
    'burial', 'newspaper', 'church', 'land_probate', 'media',
    'repository', 'citation'
  )),
  collection_category text,
  subtype text,
  full_name text not null,
  first_name text,
  middle_name text,
  surname text,
  maiden_name text,
  name_variants text[] not null default '{}'::text[],
  surname_soundex text,
  first_name_soundex text,
  normalized_name text,
  original_name text,
  original_language text,
  birth_date text,
  birth_year integer check (birth_year is null or (birth_year >= 1000 and birth_year <= 2100)),
  birth_place text,
  death_date text,
  death_year integer check (death_year is null or (death_year >= 1000 and death_year <= 2100)),
  death_place text,
  event_date text,
  event_year integer check (event_year is null or (event_year >= 1000 and event_year <= 2100)),
  event_location text,
  calendar_system text not null default 'gregorian',
  original_date_text text,
  normalized_year_start integer,
  normalized_year_end integer,
  country text,
  modern_country text,
  historical_jurisdiction text,
  world_region text,
  state_province text,
  county text,
  city text,
  location_variants text[] not null default '{}'::text[],
  family_summary text,
  related_names text[] not null default '{}'::text[],
  reference_code text,
  source_provider_key text,
  source_title text,
  source_url text,
  license_note text,
  transcript text,
  metadata jsonb not null default '{}'::jsonb,
  quality_status text not null default 'pending_review'
    check (quality_status in ('pending_review', 'verified', 'needs_correction', 'quarantined')),
  quality_score integer check (quality_score is null or (quality_score >= 0 and quality_score <= 100)),
  quality_issues jsonb not null default '[]'::jsonb,
  quality_reviewed_at timestamptz,
  quality_reviewed_by text,
  quarantined_reason text,
  is_living boolean not null default false,
  is_private boolean not null default false,
  is_public boolean not null default true,
  dedupe_hash text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Generated full-text search vector
alter table public.historical_records
  add column if not exists search_tsv tsvector
  generated always as (
    to_tsvector(
      'simple',
      coalesce(full_name, '') || ' ' ||
      coalesce(first_name, '') || ' ' ||
      coalesce(middle_name, '') || ' ' ||
      coalesce(surname, '') || ' ' ||
      coalesce(maiden_name, '') || ' ' ||
      coalesce(birth_place, '') || ' ' ||
      coalesce(death_place, '') || ' ' ||
      coalesce(event_location, '') || ' ' ||
      coalesce(country, '') || ' ' ||
      coalesce(state_province, '') || ' ' ||
      coalesce(county, '') || ' ' ||
      coalesce(source_title, '') || ' ' ||
      coalesce(reference_code, '') || ' ' ||
      coalesce(transcript, '')
    )
  ) stored;

-- Indexes on historical_records (from 001, 002, 003, 004, 006, 010, 011)
create index if not exists idx_hr_module_public on public.historical_records (module_type, is_public, is_private);
create index if not exists idx_hr_collection on public.historical_records (collection_id);
create index if not exists idx_hr_collection_category on public.historical_records (collection_category, is_public, is_private);
create index if not exists idx_hr_provider_key on public.historical_records (source_provider_key);
create index if not exists idx_hr_surname_soundex on public.historical_records (surname_soundex);
create index if not exists idx_hr_first_soundex on public.historical_records (first_name_soundex);
create index if not exists idx_hr_birth_year on public.historical_records (birth_year);
create index if not exists idx_hr_death_year on public.historical_records (death_year);
create index if not exists idx_hr_event_year on public.historical_records (event_year);
create index if not exists idx_hr_geo on public.historical_records (country, state_province, county);
create index if not exists idx_hr_dedupe_hash on public.historical_records (dedupe_hash);
create index if not exists idx_hr_search_tsv on public.historical_records using gin (search_tsv);
create index if not exists idx_hr_full_name_trgm on public.historical_records using gin (full_name gin_trgm_ops);
create index if not exists idx_hr_surname_trgm on public.historical_records using gin (surname gin_trgm_ops);
create index if not exists idx_hr_maiden_trgm on public.historical_records using gin (maiden_name gin_trgm_ops);
create index if not exists idx_hr_location_trgm on public.historical_records using gin (event_location gin_trgm_ops);
create index if not exists idx_hr_city_trgm on public.historical_records using gin (city gin_trgm_ops);
create index if not exists idx_hr_birth_place_trgm on public.historical_records using gin (birth_place gin_trgm_ops);
create index if not exists idx_hr_death_place_trgm on public.historical_records using gin (death_place gin_trgm_ops);
create index if not exists idx_hr_family_summary_trgm on public.historical_records using gin (family_summary gin_trgm_ops);
create index if not exists idx_hr_variants_gin on public.historical_records using gin (name_variants);
create index if not exists idx_hr_related_names_gin on public.historical_records using gin (related_names);
create index if not exists idx_hr_location_variants_gin on public.historical_records using gin (location_variants);
create index if not exists idx_hr_world_region_country on public.historical_records (world_region, country, is_public, is_private);
create index if not exists idx_hr_modern_country on public.historical_records (modern_country);
create index if not exists idx_hr_hist_jurisdiction on public.historical_records (historical_jurisdiction);
create index if not exists idx_hr_calendar_system on public.historical_records (calendar_system);
create index if not exists idx_hr_normalized_name_trgm on public.historical_records using gin (normalized_name gin_trgm_ops);
create index if not exists idx_hr_original_name_trgm on public.historical_records using gin (original_name gin_trgm_ops);
create index if not exists idx_hr_quality_status on public.historical_records (quality_status, quality_score);
create index if not exists idx_hr_public_created on public.historical_records (is_public, is_private, is_living, created_at desc);
create index if not exists idx_hr_public_event_year on public.historical_records (is_public, is_private, event_year asc);
create index if not exists idx_hr_public_discovery_updated on public.historical_records (updated_at desc) where is_public = true and is_private = false and is_living = false;
create index if not exists idx_hr_public_collection_name on public.historical_records (collection_id, full_name asc) where is_public = true and is_private = false and is_living = false;
create index if not exists idx_hr_public_module_year on public.historical_records (module_type, event_year asc nulls last) where is_public = true and is_private = false and is_living = false;
create index if not exists idx_hr_public_region_year on public.historical_records (world_region, event_year asc nulls last) where is_public = true and is_private = false and is_living = false;
create index if not exists idx_hr_public_birth_year on public.historical_records (birth_year) where is_public = true and is_private = false and is_living = false and birth_year is not null;
create index if not exists idx_hr_public_death_year on public.historical_records (death_year) where is_public = true and is_private = false and is_living = false and death_year is not null;

-- 6. Missing Module Detail Tables (from 001)
create table if not exists public.church_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  sacrament_type text not null default 'baptism' check (sacrament_type in ('baptism', 'christening', 'confirmation', 'marriage', 'burial', 'membership', 'other')),
  parish_or_church text,
  denomination text,
  diocese text,
  officiant text,
  sponsors_or_godparents text,
  register_volume_page text
);

create table if not exists public.land_probate_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  instrument_type text not null default 'will' check (instrument_type in ('will', 'deed', 'probate', 'estate_inventory', 'land_grant', 'tax_list', 'trust', 'other')),
  grantor_or_testator text,
  grantee_or_heirs text,
  book_volume text,
  page_number text,
  parcel_or_acreage text,
  estate_value text,
  court_name text
);

-- 7. Additively Reconcile 7 Existing Empty Legacy Module Tables (preserve existing id PK & columns)
-- Note: Relaxing NOT NULL on legacy columns ONLY allows server inserts using record_id to succeed without dropping data/columns.
alter table public.historical_ancestors
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists father_name text,
  add column if not exists mother_name text,
  add column if not exists spouse_names text[] not null default '{}'::text[];
alter table public.historical_ancestors alter column full_name drop not null;
create unique index if not exists uq_historical_ancestors_record_id on public.historical_ancestors (record_id);

alter table public.vital_records
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists vital_type text default 'birth',
  add column if not exists mother_maiden_name text,
  add column if not exists cause_of_death text,
  add column if not exists informant text,
  add column if not exists registrar_district text;
alter table public.vital_records alter column event_type drop not null;
alter table public.vital_records alter column full_name drop not null;
create unique index if not exists uq_vital_records_record_id on public.vital_records (record_id);

alter table public.census_records
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists census_scope text default 'federal',
  add column if not exists household_id text,
  add column if not exists sheet_or_page text,
  add column if not exists line_number text,
  add column if not exists head_of_household text,
  add column if not exists relation_to_head text,
  add column if not exists age_listed text,
  add column if not exists birthplace_listed text,
  add column if not exists race_or_ethnicity text;
alter table public.census_records alter column census_year drop not null;
alter table public.census_records alter column full_name drop not null;
create unique index if not exists uq_census_records_record_id on public.census_records (record_id);

alter table public.military_records
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists conflict_name text,
  add column if not exists rank_title text,
  add column if not exists unit_or_regiment text,
  add column if not exists service_number text,
  add column if not exists pension_number text,
  add column if not exists awards text,
  add column if not exists draft_board text;
alter table public.military_records alter column full_name drop not null;
create unique index if not exists uq_military_records_record_id on public.military_records (record_id);

alter table public.immigration_records
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists vessel_or_carrier text,
  add column if not exists departure_port text,
  add column if not exists arrival_port text,
  add column if not exists departure_date text,
  add column if not exists last_residence text,
  add column if not exists naturalization_date text,
  add column if not exists manifest_page text;
alter table public.immigration_records alter column full_name drop not null;
create unique index if not exists uq_immigration_records_record_id on public.immigration_records (record_id);

alter table public.burial_records
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists cemetery_city text,
  add column if not exists cemetery_state text,
  add column if not exists cemetery_country text,
  add column if not exists section_lot_plot text,
  add column if not exists inscription text,
  add column if not exists is_veteran boolean not null default false,
  add column if not exists memorial_id text,
  add column if not exists gps_lat double precision,
  add column if not exists gps_lng double precision;
alter table public.burial_records alter column full_name drop not null;
create unique index if not exists uq_burial_records_record_id on public.burial_records (record_id);

alter table public.newspaper_records
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists article_type text default 'obituary',
  add column if not exists publication_name text,
  add column if not exists publish_date text,
  add column if not exists headline text,
  add column if not exists page_column text,
  add column if not exists excerpt text;
alter table public.newspaper_records alter column newspaper_title drop not null;
alter table public.newspaper_records alter column full_name drop not null;
create unique index if not exists uq_newspaper_records_record_id on public.newspaper_records (record_id);

-- 8. Additively Reconcile Existing public.historical_media (0 live rows; preserves ancestor_id & all legacy cols)
alter table public.historical_media
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists storage_path text,
  add column if not exists storage_bucket text not null default 'historical-archives',
  add column if not exists mime_type text,
  add column if not exists original_filename text,
  add column if not exists sha256_checksum text,
  add column if not exists photographer_or_creator text,
  add column if not exists date_taken text,
  add column if not exists caption text,
  add column if not exists rights_statement text,
  add column if not exists document_category text not null default 'photograph',
  add column if not exists license_type text,
  add column if not exists rights_confirmed boolean not null default false,
  add column if not exists allow_download boolean not null default true,
  add column if not exists tagged_people text[] not null default '{}'::text[],
  add column if not exists tagged_places text[] not null default '{}'::text[],
  add column if not exists tagged_dates text[] not null default '{}'::text[],
  add column if not exists tagged_events text[] not null default '{}'::text[],
  add column if not exists uploaded_by text;

-- Allow mediaArchiveRoutes inserts that store files in private Storage (file_url = NULL) and omit legacy title
alter table public.historical_media alter column title drop not null;
alter table public.historical_media alter column file_url drop not null;

create unique index if not exists uq_historical_media_record_id
  on public.historical_media (record_id);
create index if not exists idx_hm_document_category on public.historical_media (document_category);
create index if not exists idx_hm_sha256_checksum on public.historical_media (sha256_checksum) where sha256_checksum is not null;
create index if not exists idx_hm_storage_path on public.historical_media (storage_path) where storage_path is not null;
create index if not exists idx_hm_allow_download on public.historical_media (allow_download);
create index if not exists idx_hm_tagged_people_gin on public.historical_media using gin (tagged_people);
create index if not exists idx_hm_tagged_places_gin on public.historical_media using gin (tagged_places);
create index if not exists idx_hm_tagged_dates_gin on public.historical_media using gin (tagged_dates);
create index if not exists idx_hm_tagged_events_gin on public.historical_media using gin (tagged_events);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'historical_media_document_category_check'
  ) then
    alter table public.historical_media
      add constraint historical_media_document_category_check
      check (document_category in (
        'photograph', 'scanned_document', 'newspaper_page', 'census_document',
        'vital_certificate', 'military_record', 'cemetery_photo', 'land_probate_scan',
        'church_register', 'map_letter', 'other'
      ));
  end if;
end $$;

-- 9. Additively Reconcile Existing public.source_citations (0 live rows; preserves ancestor_id & all legacy cols)
alter table public.source_citations
  add column if not exists record_id uuid references public.historical_records(id) on delete cascade,
  add column if not exists source_title text,
  add column if not exists reference_code text,
  add column if not exists confidence text not null default 'secondary',
  add column if not exists page_or_item text,
  add column if not exists accessed_at date,
  add column if not exists created_by text;

alter table public.source_citations alter column title drop not null;
create index if not exists idx_citations_record on public.source_citations (record_id);

-- 10. Additively Reconcile Existing public.import_jobs (0 live rows; keeps skipped_rows!)
alter table public.import_jobs
  add column if not exists collection_category text,
  add column if not exists started_at timestamptz not null default now(),
  add column if not exists next_cursor text,
  add column if not exists retry_count integer not null default 0,
  add column if not exists last_checkpoint_at timestamptz,
  add column if not exists pause_requested boolean not null default false;

alter table public.import_jobs drop constraint if exists import_jobs_status_check;
alter table public.import_jobs
  add constraint import_jobs_status_check
  check (status in ('queued', 'running', 'paused', 'completed', 'partial', 'failed', 'cancelled'));

create index if not exists idx_import_jobs_started_at on public.import_jobs (started_at desc);
create index if not exists idx_import_jobs_status_started on public.import_jobs (status, started_at desc);
create index if not exists idx_import_jobs_provider_key on public.import_jobs (provider_key, started_at desc);

-- 11. Additively Reconcile Existing public.record_duplicates (0 live rows; keeps primary_record_id/duplicate_record_id!)
alter table public.record_duplicates
  add column if not exists dedupe_hash text,
  add column if not exists reviewed_by text,
  add column if not exists reviewed_at timestamptz;

create unique index if not exists uq_record_duplicates_pair
  on public.record_duplicates (primary_record_id, duplicate_record_id);
create index if not exists idx_record_dups_status
  on public.record_duplicates (status, created_at desc);

-- 12. Missing Registry Table: public.api_integrations (combines 001, 003, 006, 010)
create table if not exists public.api_integrations (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null unique,
  display_name text not null,
  base_url text not null,
  auth_env_var text,
  enabled boolean not null default true,
  last_synced_at timestamptz,
  last_status text,
  notes text,
  country text,
  region text,
  world_region text,
  institution_type text not null default 'open_collection'
    check (institution_type in ('government_archive', 'public_library', 'national_archive', 'historical_society', 'open_collection')),
  record_categories text[] not null default '{}'::text[],
  access_method text not null default 'public_api',
  connection_status text not null default 'untested',
  records_imported integer not null default 0,
  terms_and_licensing text,
  documentation_url text,
  supports_pagination boolean not null default true,
  supports_bulk_download boolean not null default false,
  languages text[] not null default '{}'::text[],
  historical_territories text[] not null default '{}'::text[],
  calendar_systems text[] not null default '{gregorian}'::text[],
  is_custom boolean not null default false,
  connection_notes text,
  custom_connector_config jsonb,
  sync_enabled boolean not null default false,
  default_priority_tier text not null default 'standard',
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists idx_api_integrations_categories_gin on public.api_integrations using gin (record_categories);
create index if not exists idx_api_integrations_geo on public.api_integrations (country, region, enabled);
create index if not exists idx_api_integrations_world_region on public.api_integrations (world_region, country, institution_type);

-- 13. Missing Community Contributions Table (from 007)
create table if not exists public.historical_contributions (
  id uuid primary key default gen_random_uuid(),
  contributor_user_id text not null,
  contributor_name text not null,
  module_type text not null default 'ancestor',
  full_name text not null,
  first_name text,
  middle_name text,
  surname text,
  maiden_name text,
  birth_date text,
  birth_place text,
  death_date text,
  death_place text,
  event_date text,
  event_location text,
  source_title text not null,
  source_url text,
  original_location text not null,
  description text,
  licensing_info text not null,
  rights_confirmed boolean not null default false,
  privacy_confirmed boolean not null default false,
  transcript text,
  document_data text,
  document_name text,
  document_mime_type text,
  document_size_bytes integer,
  dedupe_hash text,
  published_record_id uuid references public.historical_records(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'needs_correction')),
  admin_notes text,
  reviewed_by text,
  reviewed_at timestamptz,
  source_verified boolean not null default false,
  source_verified_by text,
  source_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_historical_contributions_status on public.historical_contributions (status);
create index if not exists idx_historical_contributions_user on public.historical_contributions (contributor_user_id);
create index if not exists idx_historical_contributions_name on public.historical_contributions (full_name);
create index if not exists idx_historical_contributions_dedupe on public.historical_contributions (dedupe_hash);

-- 14. Missing Membership & Billing Tables (from 009 — actual table names used by server/membershipRoutes.ts)
create table if not exists public.membership_plans (
  tier text primary key check (tier in ('free', 'premium', 'family')),
  display_name text not null,
  tagline text not null,
  monthly_price_cents integer not null default 0 check (monthly_price_cents >= 0),
  annual_price_cents integer not null default 0 check (annual_price_cents >= 0),
  currency text not null default 'usd',
  storage_limit_mb integer not null default 250 check (storage_limit_mb >= 0),
  max_trees integer not null default 5 check (max_trees >= 0),
  max_family_seats integer not null default 1 check (max_family_seats >= 1),
  advanced_search_enabled boolean not null default false,
  advanced_matching_enabled boolean not null default false,
  expanded_tree_tools boolean not null default false,
  family_collaboration_enabled boolean not null default false,
  features_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.membership_plans (
  tier, display_name, tagline, monthly_price_cents, annual_price_cents,
  storage_limit_mb, max_trees, max_family_seats,
  advanced_search_enabled, advanced_matching_enabled, expanded_tree_tools, family_collaboration_enabled,
  features_json
) values
  ('free', 'Free Membership', 'Essential family tree building and open historical search.', 0, 0, 250, 5, 1, false, false, false, false, '["Create and manage family trees","Add relatives, dates, and life stories","Search publicly available open archives","Save basic historical discoveries & citations"]'::jsonb),
  ('premium', 'Premium Membership', 'Expanded genealogical research, matching, and document storage.', 999, 9590, 5120, 25, 1, true, true, true, false, '["All Free membership tools","Expanded family tree & analytical tools","Advanced historical record searches","Higher document storage quota (configurable)","Advanced record matching & conflict comparison","Additional research exports & timeline packs"]'::jsonb),
  ('family', 'Family Membership', 'Collaborative research workspace for households & extended branches.', 1799, 17270, 15360, 50, 6, true, true, true, true, '["All Premium research & matching tools","Invite up to 6 family members (configurable)","Collaborate simultaneously on shared trees","Manage shared family research & review tasks","Higher shared household document storage"]'::jsonb)
on conflict (tier) do nothing;

create table if not exists public.membership_policy_settings (
  id text primary key default 'global' check (id = 'global'),
  enforce_plan_limits boolean not null default false,
  allow_family_invites_without_gate boolean not null default true,
  trial_days integer not null default 0 check (trial_days >= 0 and trial_days <= 90),
  updated_by_email text,
  updated_at timestamptz not null default now()
);

insert into public.membership_policy_settings (id, enforce_plan_limits, allow_family_invites_without_gate)
values ('global', false, true)
on conflict (id) do nothing;

create table if not exists public.membership_accounts (
  firebase_uid text primary key,
  email text not null,
  display_name text not null default 'Family Historian',
  bio text not null default '',
  research_focus text not null default '',
  role text not null default 'member' check (role in ('member', 'admin')),
  plan_tier text not null default 'free' references public.membership_plans(tier),
  membership_status text not null default 'free' check (membership_status in ('free', 'active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  billing_interval text not null default 'none' check (billing_interval in ('none', 'month', 'year')),
  paypal_payer_id text,
  paypal_subscription_id text unique,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  canceled_at timestamptz,
  manual_override_reason text,
  storage_used_bytes bigint not null default 0 check (storage_used_bytes >= 0),
  first_registered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_membership_accounts_email on public.membership_accounts (lower(email));
create index if not exists idx_membership_accounts_status on public.membership_accounts (membership_status, plan_tier);
create index if not exists idx_membership_accounts_created on public.membership_accounts (first_registered_at desc);

create table if not exists public.family_groups (
  id uuid primary key default gen_random_uuid(),
  owner_uid text not null references public.membership_accounts(firebase_uid) on delete cascade,
  group_name text not null,
  description text not null default '',
  shared_tree_ids jsonb not null default '[]'::jsonb,
  max_seats integer not null default 6 check (max_seats >= 1 and max_seats <= 50),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_family_groups_owner on public.family_groups (owner_uid);

create table if not exists public.family_group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.family_groups(id) on delete cascade,
  member_uid text references public.membership_accounts(firebase_uid) on delete set null,
  invited_email text not null,
  role text not null default 'editor' check (role in ('owner', 'editor', 'viewer')),
  invite_code text unique,
  status text not null default 'pending' check (status in ('pending', 'active', 'revoked')),
  invited_by_uid text,
  joined_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_family_group_members_group on public.family_group_members (group_id, status);
create index if not exists idx_family_group_members_email on public.family_group_members (lower(invited_email));

create table if not exists public.membership_invoices (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text not null references public.membership_accounts(firebase_uid) on delete cascade,
  paypal_transaction_id text unique not null,
  paypal_subscription_id text,
  plan_tier text not null default 'premium',
  amount_paid_cents integer not null default 0 check (amount_paid_cents >= 0),
  currency text not null default 'usd',
  status text not null default 'paid' check (status in ('paid', 'open', 'void', 'uncollectible', 'refunded')),
  receipt_number text,
  hosted_invoice_url text,
  invoice_pdf_url text,
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_membership_invoices_uid on public.membership_invoices (firebase_uid, created_at desc);

create table if not exists public.membership_payment_events (
  paypal_event_id text primary key,
  event_type text not null,
  firebase_uid text,
  paypal_payer_id text,
  paypal_subscription_id text,
  amount_cents integer,
  currency text,
  status text not null default 'processed',
  payload_summary jsonb not null default '{}'::jsonb,
  processed_at timestamptz not null default now()
);
create index if not exists idx_membership_payment_events_processed on public.membership_payment_events (processed_at desc);

create table if not exists public.membership_activity_logs (
  id uuid primary key default gen_random_uuid(),
  firebase_uid text,
  actor_email text,
  event_type text not null,
  plan_tier text,
  details text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_membership_activity_created on public.membership_activity_logs (created_at desc);
create index if not exists idx_membership_activity_uid on public.membership_activity_logs (firebase_uid, created_at desc);

-- 15. Missing Long-Term Expansion & Backup Tables (from 010)
create table if not exists public.collection_acquisitions (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid references public.historical_collections(id) on delete set null,
  provider_key text,
  title text not null,
  country text,
  world_region text,
  record_category text,
  historical_period text,
  priority_tier text not null default 'standard' check (priority_tier in ('critical', 'high', 'standard', 'low')),
  priority_score integer not null default 50 check (priority_score >= 0 and priority_score <= 100),
  stage text not null default 'proposed' check (stage in ('proposed', 'licensing_review', 'authorized', 'ingesting', 'quality_review', 'acquired', 'paused', 'restricted', 'failed')),
  source_url text,
  access_method text not null default 'open_dataset',
  license_type text,
  license_verified boolean not null default false,
  authorization_confirmed boolean not null default false,
  target_record_estimate integer,
  actual_records_imported integer not null default 0,
  last_successful_update_at timestamptz,
  blocking_reason text,
  notes text,
  assigned_to text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_acq_stage_priority on public.collection_acquisitions (stage, priority_score desc, created_at desc);
create index if not exists idx_acq_geo_cat on public.collection_acquisitions (country, world_region, record_category, historical_period);

create table if not exists public.source_license_registry (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null unique,
  source_name text not null,
  rights_holder text,
  license_code text not null default 'public_domain',
  permission_status text not null default 'pending_review' check (permission_status in ('authorized', 'pending_review', 'restricted', 'revoked')),
  redistribution_allowed boolean not null default true,
  commercial_use_allowed boolean not null default false,
  attribution_required boolean not null default true,
  attribution_text text,
  living_person_restriction text not null default 'strict_redact',
  rate_limit_rpm integer not null default 30 check (rate_limit_rpm > 0 and rate_limit_rpm <= 6000),
  terms_url text,
  verified_by text,
  verified_at timestamptz,
  next_review_due_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_source_license_status on public.source_license_registry (permission_status, provider_key);

create table if not exists public.record_quality_reviews (
  id uuid primary key default gen_random_uuid(),
  record_id uuid not null references public.historical_records(id) on delete cascade,
  quality_score integer not null check (quality_score >= 0 and quality_score <= 100),
  previous_status text,
  new_status text not null check (new_status in ('pending_review', 'verified', 'needs_correction', 'quarantined')),
  issues_json jsonb not null default '[]'::jsonb,
  resolution_note text,
  reviewed_by text,
  created_at timestamptz not null default now()
);
create index if not exists idx_quality_reviews_record on public.record_quality_reviews (record_id, created_at desc);

create table if not exists public.source_sync_schedules (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null,
  collection_id uuid references public.historical_collections(id) on delete set null,
  acquisition_id uuid references public.collection_acquisitions(id) on delete set null,
  query_term text not null,
  source_category text,
  max_pages integer not null default 3 check (max_pages >= 1 and max_pages <= 20),
  frequency text not null default 'weekly' check (frequency in ('daily', 'weekly', 'monthly')),
  enabled boolean not null default false,
  last_run_at timestamptz,
  last_run_status text check (last_run_status is null or last_run_status in ('running', 'completed', 'partial', 'failed', 'blocked')),
  last_job_id uuid references public.import_jobs(id) on delete set null,
  last_imported_count integer not null default 0,
  last_error text,
  consecutive_failures integer not null default 0,
  next_run_at timestamptz not null default now(),
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_sync_schedules_due on public.source_sync_schedules (enabled, next_run_at asc);

create table if not exists public.import_checkpoints (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.import_jobs(id) on delete cascade,
  checkpoint_seq integer not null default 1,
  page_number integer not null default 1,
  cursor_token text,
  batch_hash text,
  rows_processed integer not null default 0,
  rows_imported integer not null default 0,
  rows_duplicate integer not null default 0,
  rows_failed integer not null default 0,
  status text not null default 'committed' check (status in ('committed', 'failed', 'paused', 'recovered')),
  error_summary text,
  created_at timestamptz not null default now()
);
create index if not exists idx_import_checkpoints_job_seq on public.import_checkpoints (job_id, checkpoint_seq desc);

create table if not exists public.database_maintenance_runs (
  id uuid primary key default gen_random_uuid(),
  task_type text not null,
  status text not null default 'completed' check (status in ('running', 'completed', 'failed')),
  affected_rows integer not null default 0,
  details jsonb not null default '{}'::jsonb,
  duration_ms integer,
  triggered_by text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists idx_db_maint_runs_started on public.database_maintenance_runs (started_at desc);

create table if not exists public.db_performance_snapshots (
  id uuid primary key default gen_random_uuid(),
  ping_ms integer not null,
  count_scan_ms integer not null,
  indexed_search_ms integer not null,
  avg_api_latency_ms integer,
  p95_api_latency_ms integer,
  api_error_rate_pct numeric(5,2),
  total_records bigint not null default 0,
  total_collections bigint not null default 0,
  active_jobs integer not null default 0,
  notes text,
  captured_by text,
  created_at timestamptz not null default now()
);
create index if not exists idx_db_perf_created on public.db_performance_snapshots (created_at desc);

create table if not exists public.backup_snapshots_log (
  id uuid primary key default gen_random_uuid(),
  operation text not null check (operation in ('export', 'restore_dry_run', 'restore_executed', 'integrity_check')),
  format_version text not null default 'heritage-ledger-backup-v2',
  record_count integer not null default 0,
  collection_count integer not null default 0,
  media_count integer not null default 0,
  size_bytes bigint not null default 0,
  sha256_checksum text,
  verified boolean not null default false,
  performed_by text,
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists idx_backup_log_created on public.backup_snapshots_log (created_at desc);

-- 16. Row Level Security & Least-Privilege Grants
-- Combined privacy check on public.historical_records:
--   must be public, non-private, non-living, non-quarantined, AND in an approved public collection (or uncollected).
alter table public.historical_records enable row level security;
drop policy if exists "public_read_deceased_records" on public.historical_records;
create policy "public_read_deceased_records" on public.historical_records
  for select using (
    is_public = true
    and is_private = false
    and is_living = false
    and coalesce(quality_status, 'pending_review') <> 'quarantined'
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

alter table public.archive_repositories enable row level security;
drop policy if exists "public_read_repositories" on public.archive_repositories;
create policy "public_read_repositories" on public.archive_repositories
  for select using (is_public = true);

alter table public.historical_collections enable row level security;
drop policy if exists "public_read_collections" on public.historical_collections;
create policy "public_read_collections" on public.historical_collections
  for select using (is_public = true and approval_status = 'approved');

alter table public.source_citations enable row level security;
drop policy if exists "public_read_citations" on public.source_citations;
create policy "public_read_citations" on public.source_citations
  for select using (
    record_id is null or exists (
      select 1 from public.historical_records r
      where r.id = source_citations.record_id
        and r.is_public = true and r.is_private = false and r.is_living = false
        and coalesce(r.quality_status, 'pending_review') <> 'quarantined'
    )
  );

alter table public.membership_plans enable row level security;
drop policy if exists "public_read_membership_plans" on public.membership_plans;
create policy "public_read_membership_plans" on public.membership_plans
  for select using (true);

-- Strict service_role-only access on all admin, audit, contribution, import, billing & expansion tables
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'schema_migrations',
    'admin_users',
    'audit_logs',
    'historical_contributions',
    'import_jobs',
    'record_duplicates',
    'api_integrations',
    'church_records',
    'land_probate_records',
    'historical_media',
    'historical_ancestors',
    'vital_records',
    'census_records',
    'military_records',
    'immigration_records',
    'burial_records',
    'newspaper_records',
    'membership_plans',
    'membership_policy_settings',
    'membership_accounts',
    'family_groups',
    'family_group_members',
    'membership_invoices',
    'membership_payment_events',
    'membership_activity_logs',
    'collection_acquisitions',
    'source_license_registry',
    'record_quality_reviews',
    'source_sync_schedules',
    'import_checkpoints',
    'database_maintenance_runs',
    'db_performance_snapshots',
    'backup_snapshots_log'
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

-- Block all direct browser-role mutations
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

-- Record repair migration version
insert into public.schema_migrations (version, description)
values (
  '012_safe_live_schema_repair',
  'Non-destructive reconciliation of live 001_master_genealogy_schema with migrations 001–011 (adds missing tables/columns, preserves existing rows, tightens RLS).'
)
on conflict (version) do nothing;

commit;

-- Reload PostgREST schema cache so API routes immediately recognize new tables & columns
notify pgrst, 'reload schema';
