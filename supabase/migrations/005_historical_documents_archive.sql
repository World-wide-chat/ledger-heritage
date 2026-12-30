-- Heritage Ledger · Step 5: Historical Documents and Photographs Archive
-- Migration: 005_historical_documents_archive.sql
-- Target: Supabase PostgreSQL 15+

begin;

insert into public.schema_migrations (version, description)
values (
  '005_historical_documents_archive',
  'Extends historical_media for secure cloud object storage, rights and licensing governance, SHA-256 original file integrity, download permissions, and person/place/date/event tagging.'
)
on conflict (version) do nothing;

alter table public.historical_media
  add column if not exists document_category text not null default 'photograph',
  add column if not exists storage_bucket text not null default 'historical-archives',
  add column if not exists original_filename text,
  add column if not exists file_size_bytes bigint,
  add column if not exists sha256_checksum text,
  add column if not exists license_type text,
  add column if not exists rights_confirmed boolean not null default false,
  add column if not exists allow_download boolean not null default true,
  add column if not exists tagged_people text[] not null default '{}'::text[],
  add column if not exists tagged_places text[] not null default '{}'::text[],
  add column if not exists tagged_dates text[] not null default '{}'::text[],
  add column if not exists tagged_events text[] not null default '{}'::text[],
  add column if not exists uploaded_by text,
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'historical_media_document_category_check'
  ) then
    alter table public.historical_media
      add constraint historical_media_document_category_check
      check (
        document_category in (
          'photograph',
          'scanned_document',
          'newspaper_page',
          'census_document',
          'vital_certificate',
          'military_record',
          'cemetery_photo',
          'land_probate_scan',
          'church_register',
          'map_letter',
          'other'
        )
      );
  end if;
end $$;

create index if not exists idx_hm_document_category
  on public.historical_media (document_category);

create index if not exists idx_hm_sha256_checksum
  on public.historical_media (sha256_checksum)
  where sha256_checksum is not null;

create index if not exists idx_hm_storage_path
  on public.historical_media (storage_path)
  where storage_path is not null;

create index if not exists idx_hm_allow_download
  on public.historical_media (allow_download);

create index if not exists idx_hm_tagged_people_gin
  on public.historical_media using gin (tagged_people);

create index if not exists idx_hm_tagged_places_gin
  on public.historical_media using gin (tagged_places);

create index if not exists idx_hm_tagged_dates_gin
  on public.historical_media using gin (tagged_dates);

create index if not exists idx_hm_tagged_events_gin
  on public.historical_media using gin (tagged_events);

commit;
