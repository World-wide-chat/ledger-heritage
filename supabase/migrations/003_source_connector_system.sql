-- Heritage Ledger · Step 3: Historical Record Source Connector System
-- Migration: 003_source_connector_system.sql
-- Target: Supabase PostgreSQL 15+

begin;

insert into public.schema_migrations (version, description)
values (
  '003_source_connector_system',
  'Adds worldwide 11-category source metadata, connection status, licensing terms, imported counts, paginated background import job checkpoints (pause/resume/retry), and source provenance tracking.'
)
on conflict (version) do nothing;

-- 1. Enrich api_integrations into a full Historical Record Sources registry (never stores secrets)
alter table public.api_integrations
  add column if not exists country text,
  add column if not exists region text,
  add column if not exists record_categories text[] not null default '{}'::text[],
  add column if not exists access_method text not null default 'public_api',
  add column if not exists connection_status text not null default 'ready',
  add column if not exists records_imported integer not null default 0,
  add column if not exists terms_and_licensing text,
  add column if not exists documentation_url text,
  add column if not exists supports_pagination boolean not null default true,
  add column if not exists supports_bulk_download boolean not null default false;

create index if not exists idx_api_integrations_categories_gin
  on public.api_integrations using gin (record_categories);

create index if not exists idx_api_integrations_geo
  on public.api_integrations (country, region, enabled);

-- Upsert legitimate public, government, and open historical sources across worldwide categories.
-- Proprietary paywalled services (Ancestry, MyHeritage, restricted FamilySearch collections) are strictly excluded.
insert into public.api_integrations (
  provider_key,
  display_name,
  base_url,
  auth_env_var,
  enabled,
  country,
  region,
  record_categories,
  access_method,
  connection_status,
  terms_and_licensing,
  documentation_url,
  supports_pagination,
  supports_bulk_download,
  notes
)
values
  (
    'chronicling_america',
    'Library of Congress — Chronicling America Newspapers',
    'https://chroniclingamerica.loc.gov',
    null,
    true,
    'United States',
    'North America',
    array['newspapers_obituaries', 'vital_records', 'census_population'],
    'public_api',
    'ready',
    'Public Domain — U.S. Library of Congress & National Endowment for the Humanities (No API key required; rate-limited public access).',
    'https://chroniclingamerica.loc.gov/about/api/',
    true,
    true,
    'Historic U.S. newspapers (1756–1963) with searchable OCR transcripts, obituaries, marriage notices, and vital mentions.'
  ),
  (
    'loc_collections',
    'Library of Congress — Digital Collections',
    'https://www.loc.gov',
    null,
    true,
    'United States',
    'North America',
    array['historical_photographs', 'land_property', 'military', 'immigration_passenger', 'international_archives'],
    'public_api',
    'ready',
    'Public Domain / Open Archive Rights Metadata — U.S. Library of Congress JSON API.',
    'https://www.loc.gov/apis/json-and-yaml/',
    true,
    true,
    'Historic photographs, land maps, manuscripts, city directories, and archival documents with per-item rights metadata.'
  ),
  (
    'uk_national_archives',
    'The National Archives (UK) — Discovery API',
    'https://discovery.nationalarchives.gov.uk',
    null,
    true,
    'United Kingdom',
    'Europe',
    array['census_population', 'military', 'probate_wills', 'immigration_passenger', 'land_property', 'church_religious', 'international_archives'],
    'government_api',
    'ready',
    'Open Government Licence v3.0 — The National Archives, Kew (UK official public Discovery catalog API).',
    'https://discovery.nationalarchives.gov.uk/API/sandbox/index',
    true,
    false,
    'Official UK government archival catalog covering census returns, wills, military service dossiers, passenger lists, and parish/manorial holdings.'
  ),
  (
    'internet_archive',
    'Internet Archive — Genealogy & Historical Texts',
    'https://archive.org',
    null,
    true,
    'Worldwide',
    'Global',
    array['census_population', 'church_religious', 'cemetery_burial', 'probate_wills', 'land_property', 'international_archives'],
    'open_dataset',
    'ready',
    'Public Domain / Open Content — Internet Archive public metadata & bulk dataset downloads (respect per-item license metadata).',
    'https://archive.org/services/docs/api/',
    true,
    true,
    'Digitized county histories, parish registers, city directories, census transcriptions, cemetery surveys, and public-domain family histories.'
  ),
  (
    'wikimedia_commons',
    'Wikimedia Commons — Historical Photographs & Documents',
    'https://commons.wikimedia.org',
    null,
    true,
    'Worldwide',
    'Global',
    array['historical_photographs', 'cemetery_burial', 'international_archives'],
    'public_api',
    'ready',
    'Public Domain / Creative Commons (CC-BY / CC-BY-SA) — Wikimedia Commons MediaWiki API with explicit per-file license attribution.',
    'https://commons.wikimedia.org/wiki/Commons:API',
    true,
    false,
    'Public-domain archival photographs, grave markers, portraits, historical maps, and digitized civil records.'
  ),
  (
    'open_library',
    'Open Library — Historical Directories & Biographies',
    'https://openlibrary.org',
    null,
    true,
    'Worldwide',
    'Global',
    array['church_religious', 'land_property', 'probate_wills', 'international_archives'],
    'public_api',
    'ready',
    'Public Domain / CC0 Metadata — Internet Archive Open Library public search API.',
    'https://openlibrary.org/developers/api',
    true,
    false,
    'Catalog of public-domain genealogical compendiums, town vital record volumes, and regional biographical dictionaries.'
  ),
  (
    'wikidata',
    'Wikidata — Structured Historical People & Vital Graph',
    'https://www.wikidata.org',
    null,
    true,
    'Worldwide',
    'Global',
    array['vital_records', 'international_archives', 'military'],
    'open_dataset',
    'ready',
    'CC0 1.0 Universal Public Domain Dedication — Wikimedia Foundation.',
    'https://www.wikidata.org/wiki/Wikidata:Data_access',
    true,
    false,
    'Structured multilingual historical person entries, vital dates, places, and cross-archive identifiers.'
  ),
  (
    'nara_catalog',
    'U.S. National Archives (NARA) Catalog API v2',
    'https://catalog.archives.gov/api/v2',
    'NARA_API_KEY',
    true,
    'United States',
    'North America',
    array['census_population', 'military', 'immigration_passenger', 'land_property', 'historical_photographs'],
    'government_api',
    'requires_key',
    'U.S. Federal Public Domain Works — National Archives and Records Administration (Requires official NARA API key).',
    'https://www.archives.gov/developer',
    true,
    true,
    'Federal census descriptions, Freedmen''s Bureau records, military pensions, ship manifests, and federal land patents.'
  ),
  (
    'dpla_archive',
    'Digital Public Library of America (DPLA)',
    'https://api.dp.la/v2',
    'DPLA_API_KEY',
    true,
    'United States',
    'North America',
    array['historical_photographs', 'newspapers_obituaries', 'church_religious', 'land_property', 'vital_records'],
    'public_api',
    'requires_key',
    'DPLA Standardized Rights Statements (Public Domain / Creative Commons / Educational Research — Requires free DPLA API key).',
    'https://pro.dp.la/developers/policies',
    true,
    false,
    'Aggregates state archives, university special collections, and local historical societies across the United States.'
  ),
  (
    'europeana',
    'Europeana — European Cultural & Archival Heritage',
    'https://api.europeana.eu/record/v2',
    'EUROPEANA_API_KEY',
    true,
    'European Union',
    'Europe',
    array['international_archives', 'historical_photographs', 'church_religious', 'vital_records', 'newspapers_obituaries'],
    'public_api',
    'requires_key',
    'Europeana Data Exchange Agreement / Public Domain & CC Rights Statements (Requires free Europeana wskey API key).',
    'https://pro.europeana.eu/page/apis',
    true,
    false,
    'National libraries and regional archives across 27+ European countries including civil, church, and photographic holdings.'
  ),
  (
    'trove_australia',
    'Trove — National Library of Australia',
    'https://api.trove.nla.gov.au/v3',
    'TROVE_API_KEY',
    true,
    'Australia',
    'Oceania',
    array['newspapers_obituaries', 'historical_photographs', 'military', 'immigration_passenger', 'international_archives'],
    'government_api',
    'requires_approval',
    'National Library of Australia Trove API Terms (Requires approved TROVE_API_KEY via Trove API application).',
    'https://trove.nla.gov.au/about/create-something/using-api',
    true,
    false,
    'Historic Australian newspapers, gazettes, shipping notices, war diaries, and biographical photographs.'
  ),
  (
    'digitalnz',
    'DigitalNZ — National Library of New Zealand',
    'https://api.digitalnz.org/v3',
    'DIGITALNZ_API_KEY',
    true,
    'New Zealand',
    'Oceania',
    array['newspapers_obituaries', 'historical_photographs', 'cemetery_burial', 'international_archives'],
    'government_api',
    'requires_key',
    'DigitalNZ Content Partner Rights & Public Domain Metadata Terms (Requires free DIGITALNZ_API_KEY).',
    'https://digitalnz.org/developers',
    true,
    false,
    'Papers Past historic newspapers, Auckland War Memorial Museum cenotaph records, and New Zealand archival collections.'
  )
on conflict (provider_key) do update set
  display_name = excluded.display_name,
  base_url = excluded.base_url,
  auth_env_var = excluded.auth_env_var,
  country = excluded.country,
  region = excluded.region,
  record_categories = excluded.record_categories,
  access_method = excluded.access_method,
  terms_and_licensing = excluded.terms_and_licensing,
  documentation_url = excluded.documentation_url,
  supports_pagination = excluded.supports_pagination,
  supports_bulk_download = excluded.supports_bulk_download;

-- 2. Enhance import_jobs for background processing, pagination checkpoints, pause/resume, and retries
alter table public.import_jobs
  drop constraint if exists import_jobs_status_check;

alter table public.import_jobs
  add constraint import_jobs_status_check
  check (status in ('queued', 'running', 'paused', 'completed', 'partial', 'failed', 'cancelled'));

alter table public.import_jobs
  add column if not exists provider_key text,
  add column if not exists current_page integer not null default 1,
  add column if not exists max_pages integer not null default 1,
  add column if not exists next_cursor text,
  add column if not exists query_params jsonb not null default '{}'::jsonb,
  add column if not exists progress_pct integer not null default 0,
  add column if not exists retry_count integer not null default 0,
  add column if not exists last_checkpoint_at timestamptz,
  add column if not exists pause_requested boolean not null default false,
  add column if not exists source_terms text,
  add column if not exists updated_at timestamptz not null default now();

create index if not exists idx_import_jobs_status_started
  on public.import_jobs (status, started_at desc);

create index if not exists idx_import_jobs_provider_key
  on public.import_jobs (provider_key, started_at desc);

-- 3. Track source provider & licensing attribution directly on historical_records
alter table public.historical_records
  add column if not exists source_provider_key text,
  add column if not exists license_note text;

create index if not exists idx_hr_provider_key
  on public.historical_records (source_provider_key);

commit;
