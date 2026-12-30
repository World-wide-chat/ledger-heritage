-- Heritage Ledger — Step 6: International Genealogy Database Migration
-- Adds 10-region organization, original script/language preservation, multi-calendar normalization,
-- historical boundary cross-referencing, and international archive source catalog columns.
-- Run this AFTER 001..005 in the Supabase SQL Editor.

insert into public.schema_migrations (version)
values ('006_international_genealogy')
on conflict (version) do nothing;

-- 1. Extend historical_records with original language/spelling preservation, calendars, and historical boundaries
alter table public.historical_records
  add column if not exists world_region text,
  add column if not exists original_name text,
  add column if not exists original_language text,
  add column if not exists normalized_name text,
  add column if not exists calendar_system text not null default 'gregorian',
  add column if not exists original_date_text text,
  add column if not exists normalized_year_start integer,
  add column if not exists normalized_year_end integer,
  add column if not exists historical_jurisdiction text,
  add column if not exists modern_country text,
  add column if not exists location_variants text[] not null default '{}'::text[];

create index if not exists idx_hr_world_region_country
  on public.historical_records (world_region, country, is_public, is_private);
create index if not exists idx_hr_modern_country
  on public.historical_records (modern_country);
create index if not exists idx_hr_hist_jurisdiction
  on public.historical_records (historical_jurisdiction);
create index if not exists idx_hr_calendar_system
  on public.historical_records (calendar_system);
create index if not exists idx_hr_location_variants_gin
  on public.historical_records using gin (location_variants);
create index if not exists idx_hr_normalized_name_trgm
  on public.historical_records using gin (normalized_name gin_trgm_ops);
create index if not exists idx_hr_original_name_trgm
  on public.historical_records using gin (original_name gin_trgm_ops);

-- 2. Extend archive_repositories and historical_collections with worldwide metadata
alter table public.archive_repositories
  add column if not exists world_region text,
  add column if not exists languages text[] not null default '{}'::text[],
  add column if not exists historical_territories text[] not null default '{}'::text[];

alter table public.historical_collections
  add column if not exists world_region text,
  add column if not exists original_language text,
  add column if not exists calendar_system text not null default 'gregorian',
  add column if not exists historical_jurisdiction text,
  add column if not exists languages text[] not null default '{}'::text[],
  add column if not exists historical_territories text[] not null default '{}'::text[];

create index if not exists idx_hc_world_region
  on public.historical_collections (world_region, country);

-- 3. Extend api_integrations so it stores the full International Source Catalog + Admin-Added Sources
alter table public.api_integrations
  add column if not exists world_region text,
  add column if not exists institution_type text not null default 'open_collection',
  add column if not exists languages text[] not null default '{}'::text[],
  add column if not exists historical_territories text[] not null default '{}'::text[],
  add column if not exists calendar_systems text[] not null default '{gregorian}'::text[],
  add column if not exists is_custom boolean not null default false,
  add column if not exists connection_notes text,
  add column if not exists created_by text;

create index if not exists idx_api_integrations_world_region
  on public.api_integrations (world_region, country, institution_type);

-- Ensure check constraint on institution_type stays permissive across updates
do $$
begin
  alter table public.api_integrations
    drop constraint if exists api_integrations_institution_type_check;
  alter table public.api_integrations
    add constraint api_integrations_institution_type_check
    check (institution_type in ('government_archive', 'public_library', 'national_archive', 'historical_society', 'open_collection'));
exception
  when undefined_table then null;
end $$;

-- 4. Seed authentic worldwide archive catalog entries across all 10 world regions
--    NOTE: These represent cataloged public archive directories & open portals ONLY (records_imported = 0).
--    They do NOT claim records exist in PostgreSQL until an administrator actually imports or syncs records.
insert into public.api_integrations (
  provider_key, display_name, base_url, auth_env_var, enabled,
  country, region, world_region, institution_type,
  record_categories, access_method, connection_status,
  terms_and_licensing, documentation_url, supports_pagination, supports_bulk_download,
  languages, historical_territories, calendar_systems, is_custom, notes
)
values
  (
    'nara_catalog', 'U.S. National Archives (NARA) Catalog API v2', 'https://catalog.archives.gov/api/v2', 'NARA_API_KEY', true,
    'United States', 'United States and Territories', 'us_territories', 'national_archive',
    '{census_population,military,immigration_passenger,land_property}', 'government_api', 'requires_key',
    'Public domain federal records produced by the U.S. Government (Requires NARA_API_KEY).',
    'https://www.archives.gov/developer', true, true,
    '{English,Spanish}', '{"United States","Hawaii Territory","Puerto Rico","U.S. Virgin Islands","Indian Territory"}', '{gregorian,julian_os}', false,
    'Official National Archives Catalog API covering census schedules, military service, naturalizations, and territorial holdings.'
  ),
  (
    'chronicling_america', 'Library of Congress — Chronicling America Newspapers', 'https://chroniclingamerica.loc.gov', null, true,
    'United States', 'United States and Territories', 'us_territories', 'public_library',
    '{newspapers_obituaries,vital_records,census_population}', 'public_api', 'ready',
    'Public-domain newspapers and prints curated by Library of Congress & NEH.',
    'https://chroniclingamerica.loc.gov/about/api/', true, true,
    '{English,German,French,Spanish,Italian,Polish}', '{"United States","Thirteen Colonies","Puerto Rico"}', '{gregorian,julian_os}', false,
    'Historic American newspapers (1756–1963) with searchable OCR transcripts, obituaries, and marriage notices.'
  ),
  (
    'us_bureau_land_mgmt', 'U.S. BLM General Land Office Records', 'https://glorecords.blm.gov', null, true,
    'United States', 'United States and Territories', 'us_territories', 'government_archive',
    '{land_property,military}', 'open_dataset', 'ready',
    'U.S. federal public land patent and military bounty warrant indexes (Public Domain).',
    'https://glorecords.blm.gov/reference/default.aspx', false, true,
    '{English}', '{"Louisiana Purchase","Northwest Territory","Public Land States"}', '{gregorian}', false,
    'Homestead patents, cash entry sales, military bounty land warrants, and survey plats.'
  ),
  (
    'library_archives_canada', 'Library and Archives Canada (LAC)', 'https://www.bac-lac.gc.ca', null, true,
    'Canada', 'Canada', 'canada', 'national_archive',
    '{census_population,military,immigration_passenger,land_property}', 'open_dataset', 'ready',
    'Government of Canada Open Government Licence — public census and CEF military indexes.',
    'https://www.bac-lac.gc.ca/eng/discover/Pages/discover.aspx', false, true,
    '{English,French}', '{"Upper Canada","Lower Canada","Dominion of Canada","Newfoundland","Rupert''s Land","Acadia"}', '{gregorian,julian_os}', false,
    'Canadian federal censuses (1825–1931), CEF WWI service files, Home Children, and passenger lists.'
  ),
  (
    'canadiana_crkn', 'Canadiana Early Canadiana Online', 'https://www.canadiana.ca', null, true,
    'Canada', 'Canada', 'canada', 'historical_society',
    '{newspapers_obituaries,church_religious,vital_records}', 'open_dataset', 'ready',
    'Canadian Research Knowledge Network open-access heritage periodicals and parish directories.',
    'https://www.canadiana.ca/about', false, false,
    '{English,French}', '{"New France","Province of Canada","Maritimes"}', '{gregorian,julian_os}', false,
    'Historical newspapers, diocesan yearbooks, city directories, and local Canadian histories.'
  ),
  (
    'uk_national_archives', 'The National Archives (UK — Discovery)', 'https://discovery.nationalarchives.gov.uk/API', null, true,
    'United Kingdom', 'United Kingdom & Ireland', 'uk_ireland', 'national_archive',
    '{probate_wills,military,immigration_passenger,land_property}', 'government_api', 'ready',
    'Open Government Licence v3.0 for archival catalog descriptions and public-domain metadata.',
    'https://discovery.nationalarchives.gov.uk/API/sandbox/index', true, false,
    '{English,Latin,Welsh}', '{"Kingdom of England","Kingdom of Scotland","Great Britain","United Kingdom"}', '{gregorian,julian_os}', false,
    'Prerogative Court of Canterbury wills, military campaign medals, Board of Trade passenger lists, and manor court rolls.'
  ),
  (
    'national_archives_ireland', 'National Archives of Ireland (Census & Tithes)', 'https://www.census.nationalarchives.ie', null, true,
    'Ireland', 'United Kingdom & Ireland', 'uk_ireland', 'national_archive',
    '{census_population,probate_wills,land_property}', 'open_dataset', 'ready',
    'Free public access provided by the National Archives of Ireland.',
    'https://www.census.nationalarchives.ie/about/', false, false,
    '{English,Irish,Latin}', '{"Kingdom of Ireland","Irish Free State","Ulster","Munster","Leinster","Connacht"}', '{gregorian,julian_os}', false,
    'Complete 1901 & 1911 Ireland censuses, surviving 1821–1851 census fragments, and Tithe Applotment Books.'
  ),
  (
    'scottish_national_records', 'National Records of Scotland / NRS Open Guides', 'https://www.nrscotland.gov.uk', null, true,
    'United Kingdom', 'United Kingdom & Ireland', 'uk_ireland', 'government_archive',
    '{vital_records,census_population,probate_wills,church_religious}', 'open_dataset', 'ready',
    'Crown Copyright Open Government Licence guides and open catalog indexes.',
    'https://www.nrscotland.gov.uk/research', false, false,
    '{English,Scots,Gaelic,Latin}', '{"Kingdom of Scotland","Highlands & Islands"}', '{gregorian,julian_os}', false,
    'Statutory registers guide, Old Parish Registers, sasines land deeds, and Scottish commissary testaments.'
  ),
  (
    'europeana', 'Europeana Cultural & Archival Heritage', 'https://api.europeana.eu/record/v2', 'EUROPEANA_API_KEY', true,
    'European Union', 'Europe', 'europe', 'open_collection',
    '{international_archives,historical_photographs,newspapers_obituaries,church_religious}', 'public_api', 'requires_key',
    'Open Europeana API requiring free EUROPEANA_API_KEY; items follow CC0/CC-BY/Public Domain rights.',
    'https://pro.europeana.eu/page/apis', true, false,
    '{French,German,Polish,Italian,Spanish,Dutch,Swedish,Czech,Latin}', '{"Prussia","Austria-Hungary","Galicia","Bohemia","Russian Empire","Ottoman Balkans"}', '{gregorian,julian_os,french_republican}', false,
    'Pan-European national libraries, historic newspapers, civil portraits, and parish digitizations.'
  ),
  (
    'bundesarchiv_germany', 'German Federal Archives (Bundesarchiv / Invenio)', 'https://invenio.bundesarchiv.de', null, true,
    'Germany', 'Europe', 'europe', 'national_archive',
    '{military,immigration_passenger,international_archives}', 'government_api', 'ready',
    'Bundesarchiv open archival finding aids under statutory public access terms.',
    'https://www.bundesarchiv.de/en/', false, false,
    '{German,Latin}', '{"Kingdom of Prussia","German Empire","Bavaria","Württemberg","Pomerania","Silesia","Alsace-Lorraine"}', '{gregorian,julian_os,french_republican}', false,
    'German federal civil, military, emigration, and historical Prussian/Imperial inventories.'
  ),
  (
    'archives_nationales_fr', 'Archives nationales de France & Gallica (BnF)', 'https://gallica.bnf.fr', null, true,
    'France', 'Europe', 'europe', 'national_archive',
    '{vital_records,newspapers_obituaries,land_property,military}', 'public_api', 'ready',
    'BnF Gallica Open Licence / French public archival open data.',
    'https://api.bnf.fr/', false, true,
    '{French,Latin}', '{"Kingdom of France","First Republic","Alsace-Lorraine","Corsica"}', '{gregorian,french_republican,julian_os}', false,
    'Departmental etat civil finding aids, French Republican Era records (1792–1805), and Gallica digitized press.'
  ),
  (
    'nationaal_archief_nl', 'Nationaal Archief Netherlands (Open Archives)', 'https://www.nationaalarchief.nl', null, true,
    'Netherlands', 'Europe', 'europe', 'national_archive',
    '{vital_records,immigration_passenger,land_property}', 'open_dataset', 'ready',
    'CC0 / Open Data Dutch National Archives civil and VOC/colonial passenger registers.',
    'https://www.nationaalarchief.nl/onderzoeken/open-data', false, true,
    '{Dutch,Latin,French}', '{"Dutch Republic","Batavian Republic","Netherlands"}', '{gregorian,julian_os,french_republican}', false,
    'Dutch civil registration (Burgerlijke Stand), VOC ship muster rolls, and migration registers.'
  ),
  (
    'poland_szukaj_archiwach', 'Polish State Archives (Szukaj w Archiwach)', 'https://www.szukajwarchiwach.gov.pl', null, true,
    'Poland', 'Europe', 'europe', 'national_archive',
    '{vital_records,church_religious,census_population,land_property}', 'open_dataset', 'ready',
    'Public domain scans from Polish State Archives (Naczelna Dyrekcja Archiwów Państwowych).',
    'https://www.szukajwarchiwach.gov.pl/en/strona_glowna', false, false,
    '{Polish,German,Russian,Latin}', '{"Polish-Lithuanian Commonwealth","Galicia","Congress Poland","West Prussia","Posen","Silesia"}', '{gregorian,julian_os}', false,
    'Roman Catholic, Lutheran, Civil, and Jewish metrical books across Polish, Prussian, Austrian, and Russian partitions.'
  ),
  (
    'bl_endangered_archives', 'British Library Endangered Archives Programme', 'https://eap.bl.uk', null, true,
    'United Kingdom', 'Africa, Caribbean & Worldwide', 'africa', 'open_collection',
    '{church_religious,vital_records,land_property,international_archives}', 'open_dataset', 'ready',
    'Open scholarly archival access courtesy of the British Library EAP.',
    'https://eap.bl.uk/search', false, false,
    '{English,French,Arabic,Amharic,Swahili,Portuguese}', '{"Gold Coast","Cape Colony","Sierra Leone","Caribbean Colonies","Ottoman Provinces"}', '{gregorian,islamic_hijri,julian_os}', false,
    'Digitized parish registers, manumission deeds, Arabic manuscripts, and colonial civil lists across Africa and the Caribbean.'
  ),
  (
    'south_africa_naairs', 'National Archives of South Africa (NAAIRS)', 'https://www.nationalarchives.gov.za', null, true,
    'South Africa', 'Africa', 'africa', 'government_archive',
    '{probate_wills,land_property,vital_records,immigration_passenger}', 'government_api', 'ready',
    'Department of Sport, Arts & Culture public archival catalog indexes.',
    'https://www.nationalarchives.gov.za/', false, false,
    '{English,Afrikaans,Dutch}', '{"Cape Colony","Natal Colony","Orange Free State","Transvaal"}', '{gregorian}', false,
    'Estate death notices, probate wills, land grants, magistrate courts, and passenger arrivals.'
  ),
  (
    'dloc_caribbean', 'Digital Library of the Caribbean (dLOC)', 'https://www.dloc.com', null, true,
    'Caribbean', 'Caribbean', 'caribbean', 'public_library',
    '{newspapers_obituaries,historical_photographs,vital_records,international_archives}', 'open_dataset', 'ready',
    'Open-access partner consortium of Caribbean national libraries and historical archives.',
    'https://www.dloc.com/about', false, false,
    '{English,Spanish,French,Dutch,Haitian Creole}', '{"British West Indies","French West Indies","Spanish Caribbean","Danish West Indies"}', '{gregorian}', false,
    'Historical Caribbean newspapers, official gazettes, ecclesiastical histories, and family archive collections.'
  ),
  (
    'national_library_jamaica', 'National Library of Jamaica Digital Archive', 'https://nljdigital.nlj.gov.jm', null, true,
    'Jamaica', 'Caribbean', 'caribbean', 'public_library',
    '{historical_photographs,newspapers_obituaries,land_property}', 'open_dataset', 'ready',
    'National Library of Jamaica public heritage repository.',
    'https://nlj.gov.jm/', false, false,
    '{English}', '{"Colony of Jamaica","British West Indies"}', '{gregorian,julian_os}', false,
    'Parish historical maps, newspaper cuttings, plantation estate plans, and biographical vertical files.'
  ),
  (
    'agn_mexico_latam', 'Archivo General de la Nación (México) & PARES', 'https://www.gob.mx/agn', null, true,
    'Mexico', 'Central and South America', 'central_south_america', 'national_archive',
    '{church_religious,land_property,immigration_passenger,vital_records}', 'government_api', 'ready',
    'Public cultural patrimony access via AGN México and Spanish Ministry PARES.',
    'https://www.gob.mx/agn', false, false,
    '{Spanish,Latin,Portuguese}', '{"New Spain","Viceroyalty of Peru","Viceroyalty of Rio de la Plata","Empire of Brazil"}', '{gregorian}', false,
    'Colonial parish and notary books, land titles, migration cards, and cross-Atlantic passenger registers.'
  ),
  (
    'hem_biblioteca_brazil', 'Biblioteca Nacional Digital (Brasil — Hemeroteca)', 'https://memoria.bn.gov.br', null, true,
    'Brazil', 'Central and South America', 'central_south_america', 'public_library',
    '{newspapers_obituaries,historical_photographs,immigration_passenger}', 'open_dataset', 'ready',
    'Fundação Biblioteca Nacional open cultural heritage domain.',
    'https://bndigital.bn.gov.br/', false, false,
    '{Portuguese,Italian,German,Spanish}', '{"Colonial Brazil","Empire of Brazil"}', '{gregorian}', false,
    '19th–20th century Brazilian newspapers, naturalization lists, and ship arrival notices.'
  ),
  (
    'abhilekha_patal_india', 'National Archives of India (Abhilekha Patal)', 'https://www.abhilekh-patal.in', null, true,
    'India', 'Asia', 'asia', 'national_archive',
    '{military,immigration_passenger,land_property,census_population}', 'government_api', 'ready',
    'Government of India open archival portal.',
    'https://www.abhilekh-patal.in/', false, false,
    '{English,Hindi,Urdu,Bengali,Tamil,Persian}', '{"British India","Bengal Presidency","Madras Presidency","Bombay Presidency"}', '{gregorian,islamic_hijri}', false,
    'Pre-1947 public files, Indian Army records, indentured migration rolls, and princely state correspondence.'
  ),
  (
    'jacar_japan', 'Japan Center for Asian Historical Records (JACAR)', 'https://www.jacar.go.jp/english/', null, true,
    'Japan', 'Asia', 'asia', 'national_archive',
    '{military,immigration_passenger,international_archives}', 'government_api', 'ready',
    'National Archives of Japan public digital repository.',
    'https://www.jacar.archives.go.jp/das/meta-en/default', false, false,
    '{Japanese,English}', '{"Empire of Japan","Formosa (Taiwan)","Korea (Chōsen)"}', '{japanese_era,gregorian}', false,
    'Meiji, Taishō, and Shōwa diplomatic, passenger passport, and military registry indexes.'
  ),
  (
    'national_archives_singapore', 'National Archives of Singapore (NAS)', 'https://www.nas.gov.sg/archivesonline/', null, true,
    'Singapore', 'Asia', 'asia', 'national_archive',
    '{historical_photographs,vital_records,land_property,newspapers_obituaries}', 'open_dataset', 'ready',
    'National Library Board Singapore open heritage terms.',
    'https://www.nas.gov.sg/', false, false,
    '{English,Chinese,Malay,Tamil}', '{"Straits Settlements","British Malaya"}', '{gregorian}', false,
    'Straits Settlements registers, land maps, oral histories, and historic merchant records.'
  ),
  (
    'israel_state_archives', 'Israel State Archives', 'https://www.archives.gov.il/en/', null, true,
    'Israel', 'Middle East', 'middle_east', 'national_archive',
    '{immigration_passenger,census_population,land_property,vital_records}', 'government_api', 'ready',
    'Government open digital archive (pre-state Ottoman, Mandate, and early immigration files).',
    'https://www.archives.gov.il/en/', false, false,
    '{Hebrew,Arabic,English,Turkish,German,Yiddish}', '{"Mandatory Palestine","Ottoman Syria","Ottoman Empire"}', '{hebrew,gregorian,islamic_hijri}', false,
    'Ottoman Nüfus population registers, British Mandate 1922/1931 census context, ship passenger manifests, and citizenship files.'
  ),
  (
    'qatar_digital_library', 'Qatar Digital Library (QDL / British Library Gulf)', 'https://www.qdl.qa/en', null, true,
    'Qatar', 'Middle East', 'middle_east', 'public_library',
    '{international_archives,land_property,historical_photographs}', 'open_dataset', 'ready',
    'Open Government Licence / QDL bilingual English-Arabic open digital archive.',
    'https://www.qdl.qa/en/open-data', false, false,
    '{Arabic,English,Persian}', '{"Persian Gulf Residencies","Ottoman Arabia"}', '{islamic_hijri,gregorian}', false,
    'Historical Gulf correspondence, census estimates, trade records, and Arabic manuscripts with Dual Hijri/Gregorian dating.'
  ),
  (
    'trove_australia', 'Trove — National Library of Australia', 'https://api.trove.nla.gov.au/v3', 'TROVE_API_KEY', true,
    'Australia', 'Australia & New Zealand', 'australia_new_zealand', 'public_library',
    '{newspapers_obituaries,historical_photographs,military,immigration_passenger,international_archives}', 'government_api', 'requires_approval',
    'Trove API v3 requiring approval & TROVE_API_KEY; public-domain pre-1955 Australian newspapers.',
    'https://trove.nla.gov.au/about/create-something/using-api', true, false,
    '{English}', '{"New South Wales Colony","Victoria Colony","Van Diemen''s Land"}', '{gregorian}', false,
    'Historic Australian newspapers, birth/marriage/death notices, shipping lists, and photographs.'
  ),
  (
    'national_archives_australia', 'National Archives of Australia (RecordSearch)', 'https://recordsearch.naa.gov.au', null, true,
    'Australia', 'Australia & New Zealand', 'australia_new_zealand', 'national_archive',
    '{military,immigration_passenger,land_property}', 'open_dataset', 'ready',
    'Commonwealth of Australia CC-BY public archival metadata.',
    'https://www.naa.gov.au/', false, false,
    '{English}', '{"Commonwealth of Australia","Territory of Papua"}', '{gregorian}', false,
    'WWI/WWII service dossiers, post-war migrant selection files, naturalization certificates, and passenger arrivals.'
  ),
  (
    'digitalnz', 'DigitalNZ & Archives New Zealand / Papers Past', 'https://api.digitalnz.org/v3', 'DIGITALNZ_API_KEY', true,
    'New Zealand', 'Australia & New Zealand', 'australia_new_zealand', 'public_library',
    '{newspapers_obituaries,historical_photographs,cemetery_burial,international_archives}', 'government_api', 'requires_key',
    'DigitalNZ Developer Terms & Content Partner Rights (Requires free DIGITALNZ_API_KEY).',
    'https://digitalnz.org/developers', true, false,
    '{English,Māori}', '{"Colony of New Zealand","Dominion of New Zealand"}', '{gregorian}', false,
    'Papers Past historic newspapers, Auckland War Memorial Museum cenotaph records, probates, and New Zealand archives.'
  )
on conflict (provider_key) do update set
  world_region = coalesce(public.api_integrations.world_region, excluded.world_region),
  institution_type = coalesce(nullif(public.api_integrations.institution_type, ''), excluded.institution_type),
  languages = case when cardinality(public.api_integrations.languages) = 0 then excluded.languages else public.api_integrations.languages end,
  historical_territories = case when cardinality(public.api_integrations.historical_territories) = 0 then excluded.historical_territories else public.api_integrations.historical_territories end,
  calendar_systems = case when cardinality(public.api_integrations.calendar_systems) = 0 then excluded.calendar_systems else public.api_integrations.calendar_systems end;
