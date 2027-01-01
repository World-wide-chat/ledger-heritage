-- Heritage Ledger — Step 10: Public Genealogy Discovery & SEO Indexes
-- Migration: 011_public_discovery_indexes.sql
-- Target: Supabase PostgreSQL 15+
-- Adds partial indexes scoped strictly to publicly indexable, non-private, non-living records,
-- plus repository/collection lookup indexes to keep public search and sitemap generation fast.
-- Safe and idempotent to run after migrations 001–010.

begin;

insert into public.schema_migrations (version, description)
values (
  '011_public_discovery_indexes',
  'Adds partial B-tree and trigram indexes for fast, privacy-safe public genealogy discovery, pagination, birth/death year filtering, and sitemap generation.'
)
on conflict (version) do nothing;

-- Guard with DO blocks so this migration never fails if a table has not been created yet
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'historical_records'
  ) then
    -- Fast sitemap & recent public records index (strictly public, non-private, non-living)
    execute $sql$
      create index if not exists idx_hr_public_discovery_updated
        on public.historical_records (updated_at desc)
        where is_public = true and is_private = false and is_living = false
    $sql$;

    -- Fast pagination inside collection pages
    execute $sql$
      create index if not exists idx_hr_public_collection_name
        on public.historical_records (collection_id, full_name asc)
        where is_public = true and is_private = false and is_living = false
    $sql$;

    -- Category & region filtered browsing
    execute $sql$
      create index if not exists idx_hr_public_module_year
        on public.historical_records (module_type, event_year asc nulls last)
        where is_public = true and is_private = false and is_living = false
    $sql$;

    execute $sql$
      create index if not exists idx_hr_public_region_year
        on public.historical_records (world_region, event_year asc nulls last)
        where is_public = true and is_private = false and is_living = false
    $sql$;

    -- Birth and death year range filtering
    execute $sql$
      create index if not exists idx_hr_public_birth_year
        on public.historical_records (birth_year)
        where is_public = true and is_private = false and is_living = false and birth_year is not null
    $sql$;

    execute $sql$
      create index if not exists idx_hr_public_death_year
        on public.historical_records (death_year)
        where is_public = true and is_private = false and is_living = false and death_year is not null
    $sql$;

    -- Ensure strict public read policy excludes quarantined records when column exists
    if exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'historical_records' and column_name = 'quality_status'
    ) then
      execute 'drop policy if exists "public_read_deceased_records" on public.historical_records';
      execute $sql$
        create policy "public_read_deceased_records" on public.historical_records
          for select
          using (
            is_public = true
            and is_private = false
            and is_living = false
            and coalesce(quality_status, 'pending_review') <> 'quarantined'
          )
      $sql$;
    end if;
  end if;

  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'historical_collections'
  ) then
    execute $sql$
      create index if not exists idx_hc_public_approved_title
        on public.historical_collections (title asc)
        where is_public = true
    $sql$;
  end if;

  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'archive_repositories'
  ) then
    execute $sql$
      create index if not exists idx_ar_public_name
        on public.archive_repositories (name asc)
        where is_public = true
    $sql$;
  end if;
end $$;

commit;
