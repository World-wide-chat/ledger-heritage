-- Heritage Ledger — Step 15: Historical Database Expansion & Long-Term Growth Migration
-- Target: Supabase PostgreSQL 15+
-- Adds collection prioritization, multi-stage acquisition pipeline, licensing & permissions registry,
-- record quality review & quarantine, scheduled syncs, granular import checkpoints, database
-- maintenance audit logs, performance benchmark snapshots, and backup verification logs.
-- Safe and idempotent to run after migrations 001–009.

begin;

insert into public.schema_migrations (version, description)
values (
  '010_long_term_database_expansion',
  'Adds collection prioritization, acquisition workflow, source licensing registry, record quality review, scheduled syncs, import checkpoints, maintenance runs, performance snapshots, and backup monitoring.'
)
on conflict (version) do nothing;

-- 1. Upgrade historical_collections for long-term prioritization & authentic import tracking
alter table public.historical_collections
  add column if not exists priority_tier text not null default 'standard',
  add column if not exists priority_score integer not null default 50,
  add column if not exists historical_period text,
  add column if not exists acquisition_status text not null default 'proposed',
  add column if not exists imported_record_count integer not null default 0,
  add column if not exists target_record_estimate integer,
  add column if not exists last_successful_update_at timestamptz,
  add column if not exists sync_frequency text not null default 'manual';

do $$
begin
  alter table public.historical_collections
    drop constraint if exists historical_collections_priority_tier_check;
  alter table public.historical_collections
    add constraint historical_collections_priority_tier_check
    check (priority_tier in ('critical', 'high', 'standard', 'low'));

  alter table public.historical_collections
    drop constraint if exists historical_collections_priority_score_check;
  alter table public.historical_collections
    add constraint historical_collections_priority_score_check
    check (priority_score >= 0 and priority_score <= 100);

  alter table public.historical_collections
    drop constraint if exists historical_collections_acquisition_status_check;
  alter table public.historical_collections
    add constraint historical_collections_acquisition_status_check
    check (acquisition_status in ('proposed', 'licensing_review', 'authorized', 'ingesting', 'quality_review', 'acquired', 'paused', 'restricted', 'failed'));

  alter table public.historical_collections
    drop constraint if exists historical_collections_sync_frequency_check;
  alter table public.historical_collections
    add constraint historical_collections_sync_frequency_check
    check (sync_frequency in ('manual', 'daily', 'weekly', 'monthly'));
exception
  when undefined_table then null;
end $$;

create index if not exists idx_hc_priority_region_period
  on public.historical_collections (priority_tier, priority_score desc, country, world_region, category, historical_period);

-- Synchronize real imported counts from historical_records & last successful update from import_jobs
update public.historical_collections c
set
  imported_record_count = coalesce((
    select count(*)::integer from public.historical_records r where r.collection_id = c.id
  ), 0),
  record_count = coalesce((
    select count(*)::integer from public.historical_records r where r.collection_id = c.id
  ), 0),
  last_successful_update_at = coalesce(
    c.last_successful_update_at,
    (select max(j.completed_at) from public.import_jobs j where j.collection_id = c.id and j.status in ('completed', 'partial') and j.imported_rows > 0)
  );

-- 2. Upgrade historical_records for quality scoring, review, and quarantine
alter table public.historical_records
  add column if not exists quality_status text not null default 'pending_review',
  add column if not exists quality_score integer,
  add column if not exists quality_issues jsonb not null default '[]'::jsonb,
  add column if not exists quality_reviewed_at timestamptz,
  add column if not exists quality_reviewed_by text,
  add column if not exists quarantined_reason text;

do $$
begin
  alter table public.historical_records
    drop constraint if exists historical_records_quality_status_check;
  alter table public.historical_records
    add constraint historical_records_quality_status_check
    check (quality_status in ('pending_review', 'verified', 'needs_correction', 'quarantined'));

  alter table public.historical_records
    drop constraint if exists historical_records_quality_score_check;
  alter table public.historical_records
    add constraint historical_records_quality_score_check
    check (quality_score is null or (quality_score >= 0 and quality_score <= 100));
exception
  when undefined_table then null;
end $$;

create index if not exists idx_hr_quality_status
  on public.historical_records (quality_status, quality_score);

-- 3. Extend api_integrations so admins can add dynamic REST/JSON archival connectors without rebuilding
alter table public.api_integrations
  add column if not exists custom_connector_config jsonb,
  add column if not exists sync_enabled boolean not null default false,
  add column if not exists default_priority_tier text not null default 'standard';

-- 4. Collection Acquisition Workflow Pipeline
create table if not exists public.collection_acquisitions (
  id uuid primary key default gen_random_uuid(),
  collection_id uuid references public.historical_collections(id) on delete set null,
  provider_key text,
  title text not null,
  country text,
  world_region text,
  record_category text,
  historical_period text,
  priority_tier text not null default 'standard'
    check (priority_tier in ('critical', 'high', 'standard', 'low')),
  priority_score integer not null default 50
    check (priority_score >= 0 and priority_score <= 100),
  stage text not null default 'proposed'
    check (stage in ('proposed', 'licensing_review', 'authorized', 'ingesting', 'quality_review', 'acquired', 'paused', 'restricted', 'failed')),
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

create index if not exists idx_acq_stage_priority
  on public.collection_acquisitions (stage, priority_score desc, created_at desc);
create index if not exists idx_acq_geo_cat
  on public.collection_acquisitions (country, world_region, record_category, historical_period);

-- 5. Source Licensing & Permissions Registry
create table if not exists public.source_license_registry (
  id uuid primary key default gen_random_uuid(),
  provider_key text not null unique,
  source_name text not null,
  rights_holder text,
  license_code text not null default 'public_domain',
  permission_status text not null default 'pending_review'
    check (permission_status in ('authorized', 'pending_review', 'restricted', 'revoked')),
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

create index if not exists idx_source_license_status
  on public.source_license_registry (permission_status, provider_key);

-- Backfill source_license_registry from api_integrations idempotently
insert into public.source_license_registry (
  provider_key,
  source_name,
  license_code,
  permission_status,
  redistribution_allowed,
  attribution_required,
  attribution_text,
  terms_url,
  notes
)
select
  a.provider_key,
  a.display_name,
  case
    when lower(coalesce(a.terms_and_licensing, '')) like '%cc0%' then 'cc0'
    when lower(coalesce(a.terms_and_licensing, '')) like '%cc-by%' then 'cc_by'
    when lower(coalesce(a.terms_and_licensing, '')) like '%open government%' then 'open_government'
    when lower(coalesce(a.terms_and_licensing, '')) like '%public domain%' then 'public_domain'
    else 'authorized_permission'
  end,
  case
    when a.enabled = false then 'restricted'
    when a.is_custom = true then 'pending_review'
    when a.connection_status in ('requires_approval') then 'pending_review'
    else 'authorized'
  end,
  true,
  true,
  coalesce(a.terms_and_licensing, a.display_name),
  a.documentation_url,
  a.notes
from public.api_integrations a
on conflict (provider_key) do nothing;

-- 6. Record Quality Review Audit Trail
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

create index if not exists idx_quality_reviews_record
  on public.record_quality_reviews (record_id, created_at desc);

-- 7. Scheduled Synchronization for Authorized Sources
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

create index if not exists idx_sync_schedules_due
  on public.source_sync_schedules (enabled, next_run_at asc);

-- 8. Granular Import Checkpoints & Recovery Log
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

create index if not exists idx_import_checkpoints_job_seq
  on public.import_checkpoints (job_id, checkpoint_seq desc);

-- 9. Database Maintenance Run Audit Log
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

create index if not exists idx_db_maint_runs_started
  on public.database_maintenance_runs (started_at desc);

-- 10. Database Performance Benchmark & Telemetry Snapshots (real measured timings only)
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

create index if not exists idx_db_perf_created
  on public.db_performance_snapshots (created_at desc);

-- 11. Storage & Backup Verification Log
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

create index if not exists idx_backup_log_created
  on public.backup_snapshots_log (created_at desc);

-- 12. Security & RLS Hardening for all new long-term expansion tables (service_role only)
do $$
declare
  tbl text;
begin
  foreach tbl in array array[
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

-- Preserve strict server-side write discipline (prevent anon/authenticated browser writes)
revoke insert, update, delete, truncate on all tables in schema public from anon, authenticated;

commit;
