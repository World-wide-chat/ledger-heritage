-- Heritage Ledger · Step 4: Worldwide Genealogy Search Engine
-- Migration: 004_worldwide_search_engine.sql
-- Target: Supabase PostgreSQL 15+

begin;

insert into public.schema_migrations (version, description)
values (
  '004_worldwide_search_engine',
  'Adds city and searchable family_summary columns, trigram indexes for birthplace/deathplace/city/family relationships, related_names GIN index, and composite sort/filter indexes for worldwide search.'
)
on conflict (version) do nothing;

alter table public.historical_records
  add column if not exists city text,
  add column if not exists family_summary text;

-- Geographic & family relationship trigram + array indexes for sub-second worldwide search
create index if not exists idx_hr_city_trgm
  on public.historical_records using gin (city gin_trgm_ops);

create index if not exists idx_hr_birth_place_trgm
  on public.historical_records using gin (birth_place gin_trgm_ops);

create index if not exists idx_hr_death_place_trgm
  on public.historical_records using gin (death_place gin_trgm_ops);

create index if not exists idx_hr_family_summary_trgm
  on public.historical_records using gin (family_summary gin_trgm_ops);

create index if not exists idx_hr_related_names_gin
  on public.historical_records using gin (related_names);

-- Fast public/privacy-safe sorting & filtering indexes
create index if not exists idx_hr_public_created
  on public.historical_records (is_public, is_private, is_living, created_at desc);

create index if not exists idx_hr_public_event_year
  on public.historical_records (is_public, is_private, event_year asc);

create index if not exists idx_hr_media_record_id
  on public.historical_media (record_id);

commit;
