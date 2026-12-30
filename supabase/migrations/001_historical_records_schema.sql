-- Heritage Ledger · Independent Historical Genealogy Records Database
-- Migration: 001_historical_records_schema.sql
-- Target: Supabase PostgreSQL 15+
-- Preserves Firebase Firestore for user accounts, family trees, profiles, and collaboration.

begin;

-- Extensions for UUIDs, fuzzy trigram search, and phonetic matching
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists fuzzystrmatch;

-- 0. Migration ledger
create table if not exists public.schema_migrations (
  version text primary key,
  description text not null,
  applied_at timestamptz not null default now()
);

insert into public.schema_migrations (version, description)
values ('001_historical_records_schema', 'Initial 12-module historical genealogy records schema with search indexes, duplicate tracking, import jobs, and RLS')
on conflict (version) do nothing;

-- 1. Administrator allowlist & audit logs (server-side verified via Firebase Auth UID / email)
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

-- 2. Module 11: County, state, national, and international archives / repositories
create table if not exists public.archive_repositories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  repository_level text not null default 'national'
    check (repository_level in ('county', 'state', 'national', 'international', 'university', 'church', 'private', 'other')),
  country text,
  state_province text,
  county text,
  city text,
  website_url text,
  contact_info text,
  holdings_summary text,
  api_endpoint text,
  is_public boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_repositories_name_trgm on public.archive_repositories using gin (name gin_trgm_ops);
create index if not exists idx_repositories_geo on public.archive_repositories (repository_level, country, state_province);

-- 3. Historical collections (tracks collection metadata, date coverage, locations, source URLs)
create table if not exists public.historical_collections (
  id uuid primary key default gen_random_uuid(),
  repository_id uuid references public.archive_repositories(id) on delete set null,
  slug text not null unique,
  title text not null,
  module_type text not null check (module_type in (
    'ancestor', 'vital', 'census', 'military', 'immigration',
    'burial', 'newspaper', 'church', 'land_probate', 'media',
    'repository', 'citation'
  )),
  description text,
  date_start_year integer check (date_start_year is null or (date_start_year >= 1000 and date_start_year <= 2100)),
  date_end_year integer check (date_end_year is null or (date_end_year >= 1000 and date_end_year <= 2100)),
  country text,
  state_province text,
  county text,
  source_url text,
  license_note text,
  record_count integer not null default 0,
  is_public boolean not null default true,
  protect_living boolean not null default true,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_collections_module on public.historical_collections (module_type, is_public);
create index if not exists idx_collections_title_trgm on public.historical_collections using gin (title gin_trgm_ops);

-- 4. Core unified search & identity index linking all 12 database modules
create table if not exists public.historical_records (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid references public.historical_collections(id) on delete set null,
  repository_id uuid references public.archive_repositories(id) on delete set null,
  module_type text not null check (module_type in (
    'ancestor', 'vital', 'census', 'military', 'immigration',
    'burial', 'newspaper', 'church', 'land_probate', 'media',
    'repository', 'citation'
  )),
  subtype text,
  full_name text not null,
  first_name text,
  middle_name text,
  surname text,
  maiden_name text,
  name_variants text[] not null default '{}'::text[],
  surname_soundex text,
  first_name_soundex text,
  birth_date text,
  birth_year integer check (birth_year is null or (birth_year >= 1000 and birth_year <= 2100)),
  birth_place text,
  death_date text,
  death_year integer check (death_year is null or (death_year >= 1000 and death_year <= 2100)),
  death_place text,
  event_date text,
  event_year integer check (event_year is null or (event_year >= 1000 and event_year <= 2100)),
  event_location text,
  country text,
  state_province text,
  county text,
  related_names text[] not null default '{}'::text[],
  reference_code text,
  source_title text,
  source_url text,
  transcript text,
  metadata jsonb not null default '{}'::jsonb,
  is_living boolean not null default false,
  is_private boolean not null default false,
  is_public boolean not null default true,
  dedupe_hash text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Generated full-text search vector (immutable expression)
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

-- Indexes for fast worldwide search, spelling variations, dates, and duplicate checks
create index if not exists idx_hr_module_public on public.historical_records (module_type, is_public, is_private);
create index if not exists idx_hr_collection on public.historical_records (collection_id);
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
create index if not exists idx_hr_variants_gin on public.historical_records using gin (name_variants);

-- Module 1: Historical ancestor records
create table if not exists public.historical_ancestors (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  gender text check (gender in ('male', 'female', 'other', 'unknown')),
  occupation text,
  father_name text,
  mother_name text,
  spouse_names text[] not null default '{}'::text[],
  biography text
);

-- Module 2: Birth, marriage, and death records (Vital Records)
create table if not exists public.vital_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  vital_type text not null check (vital_type in ('birth', 'marriage', 'death', 'divorce', 'stillbirth')),
  certificate_number text,
  spouse_name text,
  father_name text,
  mother_name text,
  mother_maiden_name text,
  cause_of_death text,
  informant text,
  registrar_district text
);
create index if not exists idx_vital_type on public.vital_records (vital_type);

-- Module 3: Federal, state, and international census records
create table if not exists public.census_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  census_scope text not null default 'federal' check (census_scope in ('federal', 'state', 'territorial', 'international', 'special')),
  census_year integer check (census_year is null or (census_year >= 1500 and census_year <= 2100)),
  household_id text,
  enumeration_district text,
  sheet_or_page text,
  line_number text,
  head_of_household text,
  relation_to_head text,
  age_listed text,
  marital_status text,
  occupation text,
  birthplace_listed text,
  race_or_ethnicity text
);
create index if not exists idx_census_year_scope on public.census_records (census_year, census_scope);

-- Module 4: Military and veteran records
create table if not exists public.military_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  conflict_name text,
  service_branch text,
  rank_title text,
  unit_or_regiment text,
  service_number text,
  enlistment_date text,
  discharge_date text,
  pension_number text,
  awards text,
  draft_board text
);

-- Module 5: Immigration and passenger records
create table if not exists public.immigration_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  vessel_or_carrier text,
  departure_port text,
  arrival_port text,
  departure_date text,
  arrival_date text,
  nationality text,
  last_residence text,
  destination text,
  naturalization_date text,
  manifest_page text
);

-- Module 6: Cemetery and burial records
create table if not exists public.burial_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  cemetery_name text not null,
  cemetery_city text,
  cemetery_state text,
  cemetery_country text,
  section_lot_plot text,
  burial_date text,
  inscription text,
  is_veteran boolean not null default false,
  memorial_id text,
  gps_lat double precision,
  gps_lng double precision
);
create index if not exists idx_burial_cemetery_trgm on public.burial_records using gin (cemetery_name gin_trgm_ops);

-- Module 7: Historical newspapers and obituaries
create table if not exists public.newspaper_records (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  article_type text not null default 'obituary' check (article_type in ('obituary', 'marriage_notice', 'birth_notice', 'news_article', 'social_note', 'legal_notice', 'other')),
  publication_name text,
  publish_date text,
  headline text,
  page_column text,
  excerpt text
);

-- Module 8: Church and baptism records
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

-- Module 9: Land deeds, wills, and probate records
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

-- Module 10: Historical photographs and documents (metadata + URLs/keys; no giant base64 blobs)
create table if not exists public.historical_media (
  record_id uuid primary key references public.historical_records(id) on delete cascade,
  media_type text not null default 'document' check (media_type in ('photograph', 'document', 'certificate_scan', 'map', 'letter', 'headstone', 'clipping', 'other')),
  file_url text,
  storage_path text,
  mime_type text,
  photographer_or_creator text,
  date_taken text,
  caption text,
  rights_statement text
);

-- Module 12: Source citations and original record references
create table if not exists public.source_citations (
  id uuid primary key default gen_random_uuid(),
  record_id uuid references public.historical_records(id) on delete cascade,
  collection_id uuid references public.historical_collections(id) on delete set null,
  repository_id uuid references public.archive_repositories(id) on delete set null,
  citation_text text not null,
  source_title text,
  source_url text,
  reference_code text,
  confidence text not null default 'secondary' check (confidence in ('primary', 'secondary', 'unverified')),
  page_or_item text,
  accessed_at date,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists idx_citations_record on public.source_citations (record_id);

-- 5. Import jobs (tracks GEDCOM, CSV, JSON, and API bulk imports)
create table if not exists public.import_jobs (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid references public.historical_collections(id) on delete set null,
  source_format text not null check (source_format in ('gedcom', 'csv', 'json', 'api', 'manual')),
  source_name text not null,
  source_url text,
  status text not null default 'running' check (status in ('queued', 'running', 'completed', 'partial', 'failed')),
  total_rows integer not null default 0,
  imported_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  skipped_rows integer not null default 0,
  error_message text,
  started_by text,
  started_at timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists idx_import_jobs_started_at on public.import_jobs (started_at desc);

-- 6. Duplicate candidates for admin review (never auto-merged)
create table if not exists public.record_duplicates (
  id uuid primary key default gen_random_uuid(),
  primary_record_id uuid not null references public.historical_records(id) on delete cascade,
  duplicate_record_id uuid not null references public.historical_records(id) on delete cascade,
  dedupe_hash text,
  reason text not null,
  confidence numeric(4,3) not null default 0.900,
  status text not null default 'pending' check (status in ('pending', 'confirmed_duplicate', 'not_duplicate', 'merged')),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (primary_record_id, duplicate_record_id)
);
create index if not exists idx_record_dups_status on public.record_duplicates (status, created_at desc);

-- 7. Authorized external API integration metadata (references secret env var names only, never stores secrets)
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
  created_at timestamptz not null default now()
);

-- Pre-register real open-archive endpoints (no fabricated records imported)
insert into public.api_integrations (provider_key, display_name, base_url, auth_env_var, enabled, notes)
values
  ('chronicling_america', 'Library of Congress — Chronicling America Newspapers', 'https://chroniclingamerica.loc.gov', null, true, 'Open public historic newspaper API (no key required).'),
  ('loc_collections', 'Library of Congress — Digital Collections', 'https://www.loc.gov', null, true, 'Open public archive JSON search API (no key required).'),
  ('internet_archive', 'Internet Archive — Historical Texts & Records', 'https://archive.org', null, true, 'Open public metadata search API (no key required).'),
  ('open_library', 'Open Library — Historical Books & Directories', 'https://openlibrary.org', null, true, 'Open public catalog API (no key required).'),
  ('wikidata', 'Wikidata — Historical Entities & Vital Dates', 'https://www.wikidata.org', null, true, 'Open public SPARQL/entity API (no key required).')
on conflict (provider_key) do nothing;

-- 8. Row Level Security (RLS)
-- Server-side Heritage Ledger routes use SUPABASE_SERVICE_ROLE_KEY strictly on the server
-- after verifying Firebase ID tokens and enforcing living-person redaction.
-- These RLS policies lock down direct anon/authenticated browser access so private/living records cannot leak.
alter table public.admin_users enable row level security;
alter table public.audit_logs enable row level security;
alter table public.archive_repositories enable row level security;
alter table public.historical_collections enable row level security;
alter table public.historical_records enable row level security;
alter table public.historical_ancestors enable row level security;
alter table public.vital_records enable row level security;
alter table public.census_records enable row level security;
alter table public.military_records enable row level security;
alter table public.immigration_records enable row level security;
alter table public.burial_records enable row level security;
alter table public.newspaper_records enable row level security;
alter table public.church_records enable row level security;
alter table public.land_probate_records enable row level security;
alter table public.historical_media enable row level security;
alter table public.source_citations enable row level security;
alter table public.import_jobs enable row level security;
alter table public.record_duplicates enable row level security;
alter table public.api_integrations enable row level security;

-- Public read policies (strictly non-private, non-living only)
drop policy if exists "public_read_repositories" on public.archive_repositories;
create policy "public_read_repositories" on public.archive_repositories
  for select using (is_public = true);

drop policy if exists "public_read_collections" on public.historical_collections;
create policy "public_read_collections" on public.historical_collections
  for select using (is_public = true);

drop policy if exists "public_read_deceased_records" on public.historical_records;
create policy "public_read_deceased_records" on public.historical_records
  for select using (is_public = true and is_private = false and is_living = false);

drop policy if exists "public_read_citations" on public.source_citations;
create policy "public_read_citations" on public.source_citations
  for select using (
    record_id is null or exists (
      select 1 from public.historical_records r
      where r.id = source_citations.record_id
        and r.is_public = true and r.is_private = false and r.is_living = false
    )
  );

-- Note: Module detail tables, admin_users, audit_logs, import_jobs, record_duplicates,
-- and api_integrations default to deny-all for anon/browser clients and are accessed
-- exclusively via authenticated server-side Heritage Ledger API routes.

commit;
