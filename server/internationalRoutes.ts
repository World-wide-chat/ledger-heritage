import net from 'node:net';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  INSTITUTION_TYPES,
  normalizeInternationalDate,
  extractInternationalNameVariants,
  resolveHistoricalLocation,
  VALID_INSTITUTION_TYPES,
  VALID_WORLD_REGION_SET,
  WORLD_REGIONS,
  type InstitutionType,
  type WorldRegionId,
} from './internationalGenealogy.ts';
import { CANONICAL_SOURCES, validateCustomConnectorConfig } from './sourceConnectorRoutes.ts';

export interface InternationalCatalogEntry {
  providerKey: string;
  displayName: string;
  baseUrl: string;
  documentationUrl: string;
  country: string;
  regionLabel: string;
  worldRegion: WorldRegionId;
  institutionType: InstitutionType;
  recordCategories: string[];
  accessMethod: string;
  authEnvVar: string | null;
  hasApiKey: boolean;
  enabled: boolean;
  connectionStatus: string;
  lastSyncedAt: string | null;
  lastStatus: string | null;
  recordsImported: number;
  termsAndLicensing: string;
  supportsPagination: boolean;
  supportsBulkDownload: boolean;
  supportsLiveConnector: boolean;
  languages: string[];
  historicalTerritories: string[];
  calendarSystems: string[];
  isCustom: boolean;
  connectionNotes: string | null;
  notes: string;
}

const BLOCKED_PROPRIETARY_DOMAINS = [
  'ancestry.com',
  'myheritage.com',
  'familysearch.org',
  'findmypast.com',
  'newspapers.com',
  'fold3.com',
];

function inferWorldRegionFromText(country?: string | null, region?: string | null, providerKey?: string): WorldRegionId {
  const key = (providerKey || '').toLowerCase();
  if (key === 'uk_national_archives') return 'uk_ireland';
  if (key === 'trove_australia' || key === 'digitalnz') return 'australia_new_zealand';
  if (key === 'nara_catalog' || key === 'dpla_archive' || key === 'chronicling_america' || key === 'loc_collections') {
    return 'us_territories';
  }
  const combined = `${country || ''} ${region || ''}`.toLowerCase();
  if (combined.includes('canada')) return 'canada';
  if (combined.includes('united kingdom') || combined.includes('ireland') || combined.includes('scotland') || combined.includes('wales') || combined.includes('england')) {
    return 'uk_ireland';
  }
  if (combined.includes('caribbean') || combined.includes('jamaica') || combined.includes('barbados') || combined.includes('cuba') || combined.includes('haiti')) {
    return 'caribbean';
  }
  if (combined.includes('mexico') || combined.includes('brazil') || combined.includes('argentina') || combined.includes('peru') || combined.includes('chile') || combined.includes('south america') || combined.includes('central')) {
    return 'central_south_america';
  }
  if (combined.includes('africa') || combined.includes('egypt') || combined.includes('nigeria') || combined.includes('ghana') || combined.includes('kenya')) {
    return 'africa';
  }
  if (combined.includes('israel') || combined.includes('qatar') || combined.includes('turkey') || combined.includes('middle east') || combined.includes('iran') || combined.includes('iraq') || combined.includes('lebanon') || combined.includes('syria')) {
    return 'middle_east';
  }
  if (combined.includes('india') || combined.includes('japan') || combined.includes('singapore') || combined.includes('china') || combined.includes('korea') || combined.includes('asia') || combined.includes('philippines')) {
    return 'asia';
  }
  if (combined.includes('australia') || combined.includes('new zealand') || combined.includes('oceania')) {
    return 'australia_new_zealand';
  }
  if (combined.includes('united states') || combined.includes('puerto rico')) {
    return 'us_territories';
  }
  return 'europe';
}

// Baseline directory of legitimate public archives across all 10 world regions
// (These are external archive links & metadata ONLY; actualRecordCount comes strictly from PostgreSQL)
export const BASELINE_WORLDWIDE_CATALOG: Array<Omit<InternationalCatalogEntry, 'hasApiKey' | 'enabled' | 'connectionStatus' | 'lastSyncedAt' | 'lastStatus' | 'recordsImported' | 'supportsLiveConnector' | 'isCustom' | 'connectionNotes'>> = [
  {
    providerKey: 'us_bureau_land_mgmt',
    displayName: 'U.S. BLM General Land Office Records',
    baseUrl: 'https://glorecords.blm.gov',
    documentationUrl: 'https://glorecords.blm.gov/reference/default.aspx',
    country: 'United States',
    regionLabel: 'United States and territories',
    worldRegion: 'us_territories',
    institutionType: 'government_archive',
    recordCategories: ['land_property', 'military'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'U.S. federal public land patent and military bounty warrant indexes (Public Domain).',
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ['English'],
    historicalTerritories: ['Louisiana Purchase', 'Northwest Territory', 'Public Land States'],
    calendarSystems: ['gregorian'],
    notes: 'Homestead patents, cash entry sales, military bounty land warrants, and survey plats.',
  },
  {
    providerKey: 'library_archives_canada',
    displayName: 'Library and Archives Canada (LAC)',
    baseUrl: 'https://www.bac-lac.gc.ca',
    documentationUrl: 'https://www.bac-lac.gc.ca/eng/discover/Pages/discover.aspx',
    country: 'Canada',
    regionLabel: 'Canada',
    worldRegion: 'canada',
    institutionType: 'national_archive',
    recordCategories: ['census_population', 'military', 'immigration_passenger', 'land_property'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Government of Canada Open Government Licence — public census and CEF military indexes.',
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ['English', 'French'],
    historicalTerritories: ['Upper Canada', 'Lower Canada', 'Dominion of Canada', 'Newfoundland', "Rupert's Land", 'Acadia'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Canadian federal censuses (1825–1931), CEF WWI service files, Home Children, and passenger lists.',
  },
  {
    providerKey: 'canadiana_crkn',
    displayName: 'Canadiana — Early Canadiana Online',
    baseUrl: 'https://www.canadiana.ca',
    documentationUrl: 'https://www.canadiana.ca/about',
    country: 'Canada',
    regionLabel: 'Canada',
    worldRegion: 'canada',
    institutionType: 'historical_society',
    recordCategories: ['newspapers_obituaries', 'church_religious', 'vital_records'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Canadian Research Knowledge Network open-access heritage periodicals and parish directories.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'French'],
    historicalTerritories: ['New France', 'Province of Canada', 'Maritimes'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Historical newspapers, diocesan yearbooks, city directories, and local Canadian histories.',
  },
  {
    providerKey: 'national_archives_ireland',
    displayName: 'National Archives of Ireland (1901/1911 Census & Tithes)',
    baseUrl: 'https://www.census.nationalarchives.ie',
    documentationUrl: 'https://www.census.nationalarchives.ie/about/',
    country: 'Ireland',
    regionLabel: 'United Kingdom and Ireland',
    worldRegion: 'uk_ireland',
    institutionType: 'national_archive',
    recordCategories: ['census_population', 'probate_wills', 'land_property'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Free public access provided by the National Archives of Ireland.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'Irish', 'Latin'],
    historicalTerritories: ['Kingdom of Ireland', 'Irish Free State', 'Ulster', 'Munster', 'Leinster', 'Connacht'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Complete 1901 & 1911 Ireland censuses, surviving 1821–1851 census fragments, and Tithe Applotment Books.',
  },
  {
    providerKey: 'scottish_national_records',
    displayName: 'National Records of Scotland (NRS Guides & Catalog)',
    baseUrl: 'https://www.nrscotland.gov.uk',
    documentationUrl: 'https://www.nrscotland.gov.uk/research',
    country: 'Scotland',
    regionLabel: 'United Kingdom and Ireland',
    worldRegion: 'uk_ireland',
    institutionType: 'government_archive',
    recordCategories: ['vital_records', 'census_population', 'probate_wills', 'church_religious'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Crown Copyright Open Government Licence guides and open catalog indexes.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'Scots', 'Scottish Gaelic', 'Latin'],
    historicalTerritories: ['Kingdom of Scotland', 'Highlands & Islands'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Statutory registers guide, Old Parish Registers, sasines land deeds, and Scottish commissary testaments.',
  },
  {
    providerKey: 'bundesarchiv_germany',
    displayName: 'German Federal Archives (Bundesarchiv / Invenio)',
    baseUrl: 'https://invenio.bundesarchiv.de',
    documentationUrl: 'https://www.bundesarchiv.de/en/',
    country: 'Germany',
    regionLabel: 'Europe',
    worldRegion: 'europe',
    institutionType: 'national_archive',
    recordCategories: ['military', 'immigration_passenger', 'international_archives'],
    accessMethod: 'government_api',
    authEnvVar: null,
    termsAndLicensing: 'Bundesarchiv open archival finding aids under statutory public access terms.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['German', 'Latin'],
    historicalTerritories: ['Prussia', 'Kingdom of Prussia', 'Bavaria', 'Württemberg', 'Pomerania', 'Silesia', 'Alsace-Lorraine'],
    calendarSystems: ['gregorian', 'julian_os', 'french_republican'],
    notes: 'German federal civil, military, emigration, and historical Prussian/Imperial inventories.',
  },
  {
    providerKey: 'archives_nationales_fr',
    displayName: 'Archives nationales de France & Gallica (BnF)',
    baseUrl: 'https://gallica.bnf.fr',
    documentationUrl: 'https://api.bnf.fr/',
    country: 'France',
    regionLabel: 'Europe',
    worldRegion: 'europe',
    institutionType: 'national_archive',
    recordCategories: ['vital_records', 'newspapers_obituaries', 'land_property', 'military'],
    accessMethod: 'public_api',
    authEnvVar: null,
    termsAndLicensing: 'BnF Gallica Open Licence / French public archival open data.',
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ['French', 'Latin'],
    historicalTerritories: ['Kingdom of France', 'First Republic', 'Alsace-Lorraine'],
    calendarSystems: ['gregorian', 'french_republican', 'julian_os'],
    notes: 'Departmental etat civil finding aids, French Republican Era records (1792–1805), and Gallica digitized press.',
  },
  {
    providerKey: 'nationaal_archief_nl',
    displayName: 'Nationaal Archief Netherlands (Open Archives)',
    baseUrl: 'https://www.nationaalarchief.nl',
    documentationUrl: 'https://www.nationaalarchief.nl/onderzoeken/open-data',
    country: 'Netherlands',
    regionLabel: 'Europe',
    worldRegion: 'europe',
    institutionType: 'national_archive',
    recordCategories: ['vital_records', 'immigration_passenger', 'land_property'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'CC0 / Open Data Dutch National Archives civil and VOC/colonial passenger registers.',
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ['Dutch', 'Latin', 'French'],
    historicalTerritories: ['Dutch Republic', 'Batavian Republic', 'Netherlands'],
    calendarSystems: ['gregorian', 'julian_os', 'french_republican'],
    notes: 'Dutch civil registration (Burgerlijke Stand), VOC ship muster rolls, and migration registers.',
  },
  {
    providerKey: 'poland_szukaj_archiwach',
    displayName: 'Polish State Archives (Szukaj w Archiwach)',
    baseUrl: 'https://www.szukajwarchiwach.gov.pl',
    documentationUrl: 'https://www.szukajwarchiwach.gov.pl/en/strona_glowna',
    country: 'Poland',
    regionLabel: 'Europe',
    worldRegion: 'europe',
    institutionType: 'national_archive',
    recordCategories: ['vital_records', 'church_religious', 'census_population', 'land_property'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Public domain scans from Polish State Archives (NDAP).',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['Polish', 'German', 'Russian', 'Latin'],
    historicalTerritories: ['Galicia', 'Congress Poland', 'Prussia', 'Silesia', 'Pomerania'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Catholic, Lutheran, civil, and Jewish metrical books across Polish, Prussian, Austrian, and Russian partitions.',
  },
  {
    providerKey: 'bl_endangered_archives',
    displayName: 'British Library Endangered Archives Programme (Africa)',
    baseUrl: 'https://eap.bl.uk',
    documentationUrl: 'https://eap.bl.uk/search',
    country: 'Nigeria',
    regionLabel: 'Africa',
    worldRegion: 'africa',
    institutionType: 'open_collection',
    recordCategories: ['church_religious', 'vital_records', 'land_property', 'international_archives'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Open scholarly archival access courtesy of the British Library EAP.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'French', 'Arabic', 'Amharic', 'Swahili', 'Portuguese'],
    historicalTerritories: ['Gold Coast', 'Cape Colony', 'Sierra Leone', 'French West Africa'],
    calendarSystems: ['gregorian', 'islamic_hijri', 'julian_os'],
    notes: 'Digitized parish registers, manumission deeds, Arabic manuscripts, and colonial civil lists across Africa.',
  },
  {
    providerKey: 'south_africa_naairs',
    displayName: 'National Archives of South Africa (NAAIRS)',
    baseUrl: 'https://www.nationalarchives.gov.za',
    documentationUrl: 'https://www.nationalarchives.gov.za/',
    country: 'South Africa',
    regionLabel: 'Africa',
    worldRegion: 'africa',
    institutionType: 'government_archive',
    recordCategories: ['probate_wills', 'land_property', 'vital_records', 'immigration_passenger'],
    accessMethod: 'government_api',
    authEnvVar: null,
    termsAndLicensing: 'Department of Sport, Arts & Culture public archival catalog indexes.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'Afrikaans', 'Dutch'],
    historicalTerritories: ['Cape Colony', 'Natal Colony', 'Orange Free State', 'Transvaal'],
    calendarSystems: ['gregorian'],
    notes: 'Estate death notices, probate wills, land grants, magistrate courts, and passenger arrivals.',
  },
  {
    providerKey: 'dloc_caribbean',
    displayName: 'Digital Library of the Caribbean (dLOC)',
    baseUrl: 'https://www.dloc.com',
    documentationUrl: 'https://www.dloc.com/about',
    country: 'Barbados',
    regionLabel: 'Caribbean',
    worldRegion: 'caribbean',
    institutionType: 'public_library',
    recordCategories: ['newspapers_obituaries', 'historical_photographs', 'vital_records', 'international_archives'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Open-access partner consortium of Caribbean national libraries and historical archives.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'Spanish', 'French', 'Dutch', 'Haitian Creole'],
    historicalTerritories: ['British West Indies', 'French West Indies', 'Spanish Caribbean', 'Danish West Indies'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Historical Caribbean newspapers, official gazettes, ecclesiastical histories, and family archive collections.',
  },
  {
    providerKey: 'national_library_jamaica',
    displayName: 'National Library of Jamaica Digital Archive',
    baseUrl: 'https://nljdigital.nlj.gov.jm',
    documentationUrl: 'https://nlj.gov.jm/',
    country: 'Jamaica',
    regionLabel: 'Caribbean',
    worldRegion: 'caribbean',
    institutionType: 'public_library',
    recordCategories: ['historical_photographs', 'newspapers_obituaries', 'land_property'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'National Library of Jamaica public heritage repository.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English'],
    historicalTerritories: ['Colony of Jamaica', 'British West Indies'],
    calendarSystems: ['gregorian', 'julian_os'],
    notes: 'Parish historical maps, newspaper cuttings, plantation estate plans, and biographical vertical files.',
  },
  {
    providerKey: 'agn_mexico_latam',
    displayName: 'Archivo General de la Nación (México)',
    baseUrl: 'https://www.gob.mx/agn',
    documentationUrl: 'https://www.gob.mx/agn',
    country: 'Mexico',
    regionLabel: 'Central and South America',
    worldRegion: 'central_south_america',
    institutionType: 'national_archive',
    recordCategories: ['church_religious', 'land_property', 'immigration_passenger', 'vital_records'],
    accessMethod: 'government_api',
    authEnvVar: null,
    termsAndLicensing: 'Public cultural patrimony access via AGN México.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['Spanish', 'Latin'],
    historicalTerritories: ['New Spain', 'Captaincy General of Guatemala'],
    calendarSystems: ['gregorian'],
    notes: 'Colonial parish and notary books, land titles, migration cards, and passenger registers.',
  },
  {
    providerKey: 'hem_biblioteca_brazil',
    displayName: 'Biblioteca Nacional Digital (Brasil — Hemeroteca)',
    baseUrl: 'https://memoria.bn.gov.br',
    documentationUrl: 'https://bndigital.bn.gov.br/',
    country: 'Brazil',
    regionLabel: 'Central and South America',
    worldRegion: 'central_south_america',
    institutionType: 'public_library',
    recordCategories: ['newspapers_obituaries', 'historical_photographs', 'immigration_passenger'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Fundação Biblioteca Nacional open cultural heritage domain.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['Portuguese', 'Italian', 'German', 'Spanish'],
    historicalTerritories: ['Empire of Brazil', 'Colonial Brazil'],
    calendarSystems: ['gregorian'],
    notes: '19th–20th century Brazilian newspapers, naturalization lists, and ship arrival notices.',
  },
  {
    providerKey: 'abhilekha_patal_india',
    displayName: 'National Archives of India (Abhilekha Patal)',
    baseUrl: 'https://www.abhilekh-patal.in',
    documentationUrl: 'https://www.abhilekh-patal.in/',
    country: 'India',
    regionLabel: 'Asia',
    worldRegion: 'asia',
    institutionType: 'national_archive',
    recordCategories: ['military', 'immigration_passenger', 'land_property', 'census_population'],
    accessMethod: 'government_api',
    authEnvVar: null,
    termsAndLicensing: 'Government of India open archival portal.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'Hindi', 'Urdu', 'Bengali', 'Tamil'],
    historicalTerritories: ['British India', 'Bengal Presidency', 'Madras Presidency', 'Bombay Presidency'],
    calendarSystems: ['gregorian', 'islamic_hijri'],
    notes: 'Pre-1947 public files, Indian Army records, indentured migration rolls, and presidency records.',
  },
  {
    providerKey: 'jacar_japan',
    displayName: 'Japan Center for Asian Historical Records (JACAR)',
    baseUrl: 'https://www.jacar.go.jp/english/',
    documentationUrl: 'https://www.jacar.archives.go.jp/das/meta-en/default',
    country: 'Japan',
    regionLabel: 'Asia',
    worldRegion: 'asia',
    institutionType: 'national_archive',
    recordCategories: ['military', 'immigration_passenger', 'international_archives'],
    accessMethod: 'government_api',
    authEnvVar: null,
    termsAndLicensing: 'National Archives of Japan public digital repository.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['Japanese', 'English'],
    historicalTerritories: ['Empire of Japan', 'Formosa'],
    calendarSystems: ['japanese_era', 'gregorian'],
    notes: 'Meiji, Taishō, and Shōwa diplomatic, passenger passport, and military registry indexes.',
  },
  {
    providerKey: 'national_archives_singapore',
    displayName: 'National Archives of Singapore (NAS)',
    baseUrl: 'https://www.nas.gov.sg/archivesonline/',
    documentationUrl: 'https://www.nas.gov.sg/',
    country: 'Singapore',
    regionLabel: 'Asia',
    worldRegion: 'asia',
    institutionType: 'national_archive',
    recordCategories: ['historical_photographs', 'vital_records', 'land_property', 'newspapers_obituaries'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'National Library Board Singapore open heritage terms.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English', 'Chinese', 'Malay', 'Tamil'],
    historicalTerritories: ['Straits Settlements'],
    calendarSystems: ['gregorian'],
    notes: 'Straits Settlements registers, land maps, oral histories, and historic merchant records.',
  },
  {
    providerKey: 'israel_state_archives',
    displayName: 'Israel State Archives',
    baseUrl: 'https://www.archives.gov.il/en/',
    documentationUrl: 'https://www.archives.gov.il/en/',
    country: 'Israel',
    regionLabel: 'Middle East',
    worldRegion: 'middle_east',
    institutionType: 'national_archive',
    recordCategories: ['immigration_passenger', 'census_population', 'land_property', 'vital_records'],
    accessMethod: 'government_api',
    authEnvVar: null,
    termsAndLicensing: 'Government open digital archive (pre-state Ottoman, Mandate, and early immigration files).',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['Hebrew', 'Arabic', 'English', 'Turkish', 'German'],
    historicalTerritories: ['Mandatory Palestine', 'Ottoman Syria', 'Ottoman Empire'],
    calendarSystems: ['hebrew', 'gregorian', 'islamic_hijri'],
    notes: 'Ottoman Nüfus population registers, Mandate census context, ship manifests, and citizenship files.',
  },
  {
    providerKey: 'qatar_digital_library',
    displayName: 'Qatar Digital Library (QDL / Gulf Archives)',
    baseUrl: 'https://www.qdl.qa/en',
    documentationUrl: 'https://www.qdl.qa/en/open-data',
    country: 'Qatar',
    regionLabel: 'Middle East',
    worldRegion: 'middle_east',
    institutionType: 'public_library',
    recordCategories: ['international_archives', 'land_property', 'historical_photographs'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Open Government Licence / QDL bilingual English-Arabic open digital archive.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['Arabic', 'English', 'Persian'],
    historicalTerritories: ['Persian Gulf Residencies', 'Ottoman Empire'],
    calendarSystems: ['islamic_hijri', 'gregorian'],
    notes: 'Historical Gulf correspondence, census estimates, trade records, and Arabic manuscripts with Dual Hijri/Gregorian dating.',
  },
  {
    providerKey: 'national_archives_australia',
    displayName: 'National Archives of Australia (RecordSearch)',
    baseUrl: 'https://recordsearch.naa.gov.au',
    documentationUrl: 'https://www.naa.gov.au/',
    country: 'Australia',
    regionLabel: 'Australia and New Zealand',
    worldRegion: 'australia_new_zealand',
    institutionType: 'national_archive',
    recordCategories: ['military', 'immigration_passenger', 'land_property'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    termsAndLicensing: 'Commonwealth of Australia CC-BY public archival metadata.',
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ['English'],
    historicalTerritories: ['New South Wales Colony', 'Victoria Colony', "Van Diemen's Land"],
    calendarSystems: ['gregorian'],
    notes: 'WWI/WWII service dossiers, post-war migrant selection files, naturalization certificates, and passenger arrivals.',
  },
];

export function validateExternalArchiveUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, error: 'Archive URL is required.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid URL starting with https://.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only secure https:// archive URLs are allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    net.isIP(host) !== 0
  ) {
    return { ok: false, error: 'Internal hostnames and direct IP addresses are blocked.' };
  }
  for (const blocked of BLOCKED_PROPRIETARY_DOMAINS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      return { ok: false, error: `Proprietary paywalled domain (${blocked}) cannot be added without authorization.` };
    }
  }
  return { ok: true, url: parsed };
}

export interface InternationalRouteDeps {
  getSupabaseClient: () => SupabaseClient | null;
  verifyFirebaseUser: (req: Request) => Promise<{ uid: string; email: string; emailVerified: boolean } | null>;
  isAdminUser: (supabase: SupabaseClient, user: { uid: string; email: string; emailVerified: boolean } | null) => Promise<boolean>;
  requireAdmin: (req: Request, res: Response) => Promise<{ supabase: SupabaseClient; user: { uid: string; email: string; emailVerified: boolean } } | null>;
  writeAuditLog: (
    supabase: SupabaseClient,
    user: { uid: string; email: string; emailVerified: boolean },
    action: string,
    entityType: string,
    entityId: string | null,
    details?: Record<string, unknown>
  ) => Promise<void>;
  isMissingColumnError: (err: { message?: string; code?: string } | null | undefined) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanStrArray: (val: unknown, maxItems?: number, maxLen?: number) => string[];
}

function buildCombinedCatalog(
  dbRows: Array<Record<string, unknown>>
): InternationalCatalogEntry[] {
  const byKey = new Map<string, InternationalCatalogEntry>();

  const defaultInstType = (providerKey: string, accessMethod: string): InstitutionType => {
    if (providerKey.includes('loc_') || providerKey === 'chronicling_america' || providerKey === 'dpla_archive' || providerKey === 'open_library') {
      return 'public_library';
    }
    if (providerKey.includes('national_archives') || providerKey === 'nara_catalog' || providerKey === 'digitalnz' || providerKey === 'trove_australia') {
      return 'national_archive';
    }
    if (accessMethod === 'government_api') return 'government_archive';
    return 'open_collection';
  };

  // 1. Automated live-sync canonical sources
  for (const c of CANONICAL_SOURCES) {
    const wr = inferWorldRegionFromText(c.country, c.region, c.providerKey);
    const regDef = WORLD_REGIONS.find((r) => r.id === wr);
    byKey.set(c.providerKey, {
      providerKey: c.providerKey,
      displayName: c.displayName,
      baseUrl: c.baseUrl,
      documentationUrl: c.documentationUrl,
      country: c.country,
      regionLabel: regDef?.label || c.region,
      worldRegion: wr,
      institutionType: defaultInstType(c.providerKey, c.accessMethod),
      recordCategories: c.recordCategories,
      accessMethod: c.accessMethod,
      authEnvVar: c.authEnvVar,
      hasApiKey: c.authEnvVar ? Boolean((process.env[c.authEnvVar] || '').trim()) : true,
      enabled: true,
      connectionStatus: c.authEnvVar && !(process.env[c.authEnvVar] || '').trim()
        ? (c.requiresApproval ? 'requires_approval' : 'requires_key')
        : 'connected',
      lastSyncedAt: null,
      lastStatus: null,
      recordsImported: 0,
      termsAndLicensing: c.termsAndLicensing,
      supportsPagination: c.supportsPagination,
      supportsBulkDownload: c.supportsBulkDownload,
      supportsLiveConnector: true,
      languages: regDef?.languages.slice(0, 4) || ['English'],
      historicalTerritories: regDef?.historicalTerritories.slice(0, 4) || [],
      calendarSystems: regDef?.calendars || ['gregorian'],
      isCustom: false,
      connectionNotes: null,
      notes: c.notes,
    });
  }

  // 2. Worldwide curated baseline catalog across all 10 world regions
  for (const b of BASELINE_WORLDWIDE_CATALOG) {
    if (byKey.has(b.providerKey)) continue;
    byKey.set(b.providerKey, {
      ...b,
      hasApiKey: b.authEnvVar ? Boolean((process.env[b.authEnvVar] || '').trim()) : true,
      enabled: true,
      connectionStatus: b.authEnvVar && !(process.env[b.authEnvVar] || '').trim() ? 'requires_key' : 'connected',
      lastSyncedAt: null,
      lastStatus: null,
      recordsImported: 0,
      supportsLiveConnector: false,
      isCustom: false,
      connectionNotes: null,
    });
  }

  // 3. Overlay DB state and append any admin-added custom international sources
  for (const row of dbRows) {
    const providerKey = String(row.provider_key || '');
    if (!providerKey) continue;
    const existing = byKey.get(providerKey);
    const authEnvVar = typeof row.auth_env_var === 'string' && row.auth_env_var.trim()
      ? row.auth_env_var.trim()
      : existing?.authEnvVar || null;
    const hasApiKey = authEnvVar ? Boolean((process.env[authEnvVar] || '').trim()) : true;
    const enabled = row.enabled !== false;
    let connectionStatus = 'connected';
    if (!enabled) connectionStatus = 'disabled';
    else if (authEnvVar && !hasApiKey) connectionStatus = existing?.connectionStatus === 'requires_approval' ? 'requires_approval' : 'requires_key';
    else if (row.connection_status === 'error') connectionStatus = 'error';

    const rawWr = typeof row.world_region === 'string' ? row.world_region : '';
    const wr: WorldRegionId = VALID_WORLD_REGION_SET.has(rawWr as WorldRegionId)
      ? (rawWr as WorldRegionId)
      : existing?.worldRegion || inferWorldRegionFromText(
          typeof row.country === 'string' ? row.country : null,
          typeof row.region === 'string' ? row.region : null,
          providerKey
        );
    const regDef = WORLD_REGIONS.find((r) => r.id === wr);
    const rawInst = typeof row.institution_type === 'string' ? row.institution_type : '';
    const institutionType: InstitutionType = VALID_INSTITUTION_TYPES.has(rawInst as InstitutionType)
      ? (rawInst as InstitutionType)
      : existing?.institutionType || defaultInstType(providerKey, String(row.access_method || 'open_dataset'));

    byKey.set(providerKey, {
      providerKey,
      displayName: String(row.display_name || existing?.displayName || providerKey),
      baseUrl: String(row.base_url || existing?.baseUrl || ''),
      documentationUrl: String(row.documentation_url || existing?.documentationUrl || row.base_url || ''),
      country: String(row.country || existing?.country || 'International'),
      regionLabel: regDef?.label || String(row.region || existing?.regionLabel || 'Global'),
      worldRegion: wr,
      institutionType,
      recordCategories: Array.isArray(row.record_categories) && row.record_categories.length > 0
        ? (row.record_categories as string[])
        : existing?.recordCategories || ['international_archives'],
      accessMethod: String(row.access_method || existing?.accessMethod || 'open_dataset'),
      authEnvVar,
      hasApiKey,
      enabled,
      connectionStatus,
      lastSyncedAt: (row.last_synced_at as string | null) || null,
      lastStatus: (row.last_status as string | null) || null,
      recordsImported: Number(row.records_imported ?? existing?.recordsImported ?? 0),
      termsAndLicensing: String(row.terms_and_licensing || existing?.termsAndLicensing || 'Public / Authorized Archive'),
      supportsPagination: Boolean(row.supports_pagination ?? existing?.supportsPagination ?? false),
      supportsBulkDownload: Boolean(row.supports_bulk_download ?? existing?.supportsBulkDownload ?? false),
      supportsLiveConnector: existing?.supportsLiveConnector ?? false,
      languages: Array.isArray(row.languages) && row.languages.length > 0
        ? (row.languages as string[])
        : existing?.languages || regDef?.languages.slice(0, 4) || ['English'],
      historicalTerritories: Array.isArray(row.historical_territories) && row.historical_territories.length > 0
        ? (row.historical_territories as string[])
        : existing?.historicalTerritories || [],
      calendarSystems: Array.isArray(row.calendar_systems) && row.calendar_systems.length > 0
        ? (row.calendar_systems as string[])
        : existing?.calendarSystems || ['gregorian'],
      isCustom: Boolean(row.is_custom ?? !existing),
      connectionNotes: typeof row.connection_notes === 'string' ? row.connection_notes : null,
      notes: String(row.notes || existing?.notes || ''),
    });
  }

  return Array.from(byKey.values());
}

export function registerInternationalRoutes(app: Express, deps: InternationalRouteDeps): void {
  // 1. Worldwide 10-Region Overview, Real Country Coverage Counts (Zero Fabrication), & Source Catalog
  app.get('/api/historical-db/international/overview', async (req: Request, res: Response) => {
    const supabase = deps.getSupabaseClient();
    const user = supabase ? await deps.verifyFirebaseUser(req) : null;
    const admin = supabase ? await deps.isAdminUser(supabase, user) : false;

    let integrationsRows: Array<Record<string, unknown>> = [];
    let visibleRecords: Array<{
      id: string;
      country?: string | null;
      modern_country?: string | null;
      world_region?: string | null;
      historical_jurisdiction?: string | null;
      original_language?: string | null;
      calendar_system?: string | null;
      source_provider_key?: string | null;
    }> = [];
    let schemaReady = false;
    let totalIndexedRecords = 0;

    if (supabase) {
      try {
        const [intRes, colRes] = await Promise.all([
          supabase.from('api_integrations').select('*').limit(500),
          supabase.from('historical_collections').select('id, is_public, approval_status').limit(500),
        ]);
        if (!intRes.error && Array.isArray(intRes.data)) {
          integrationsRows = intRes.data as Array<Record<string, unknown>>;
          schemaReady = true;
        }
        const hiddenSet = new Set<string>();
        if (!admin && Array.isArray(colRes.data)) {
          for (const c of colRes.data as Array<{ id: string; is_public?: boolean; approval_status?: string }>) {
            if (!c.is_public || (c.approval_status && c.approval_status !== 'approved')) {
              hiddenSet.add(c.id);
            }
          }
        }

        // Fetch real records to count country & region coverage truthfully (graceful fallback if migration 006 not applied)
        let recQuery = supabase
          .from('historical_records')
          .select('id, country, modern_country, world_region, historical_jurisdiction, original_language, calendar_system, collection_id, source_provider_key', { count: 'exact' })
          .limit(5000);
        if (!admin) recQuery = recQuery.eq('is_public', true).eq('is_private', false);
        let recRes = await recQuery;
        if (recRes.error && deps.isMissingColumnError(recRes.error)) {
          let fallbackQuery = supabase
            .from('historical_records')
            .select('id, country, collection_id, source_provider_key', { count: 'exact' })
            .limit(5000);
          if (!admin) fallbackQuery = fallbackQuery.eq('is_public', true).eq('is_private', false);
          recRes = await fallbackQuery as unknown as typeof recRes;
        }
        if (!recRes.error && Array.isArray(recRes.data)) {
          schemaReady = true;
          const rawList = recRes.data as Array<Record<string, unknown>>;
          visibleRecords = rawList.filter((r) => {
            if (admin || hiddenSet.size === 0 || !r.collection_id) return true;
            return !hiddenSet.has(String(r.collection_id));
          }) as typeof visibleRecords;
          totalIndexedRecords = typeof recRes.count === 'number' && admin
            ? recRes.count
            : visibleRecords.length;
        }
      } catch {
        // Degrade cleanly if database schema isn't ready
      }
    }

    // Tally ACTUAL records per region, country, historical jurisdiction, language, calendar, and provider
    const regionCounts = new Map<WorldRegionId, number>();
    const countryCounts = new Map<string, number>();
    const jurisdictionCounts = new Map<string, number>();
    const languageCounts = new Map<string, number>();
    const calendarCounts = new Map<string, number>();
    const providerLiveCounts = new Map<string, number>();

    for (const r of visibleRecords) {
      const resolved = resolveHistoricalLocation({
        country: r.country,
        modernCountry: r.modern_country,
        historicalJurisdiction: r.historical_jurisdiction,
        worldRegion: r.world_region,
      });
      const wr = resolved.worldRegion;
      if (wr) regionCounts.set(wr, (regionCounts.get(wr) || 0) + 1);

      const cName = (r.modern_country || r.country || resolved.modernCountry || '').trim();
      if (cName) {
        const key = cName.toLowerCase();
        countryCounts.set(key, (countryCounts.get(key) || 0) + 1);
      }
      if (r.historical_jurisdiction) {
        jurisdictionCounts.set(
          r.historical_jurisdiction,
          (jurisdictionCounts.get(r.historical_jurisdiction) || 0) + 1
        );
      }
      if (r.original_language) {
        languageCounts.set(r.original_language, (languageCounts.get(r.original_language) || 0) + 1);
      }
      if (r.calendar_system) {
        calendarCounts.set(r.calendar_system, (calendarCounts.get(r.calendar_system) || 0) + 1);
      }
      if (r.source_provider_key) {
        providerLiveCounts.set(
          r.source_provider_key,
          (providerLiveCounts.get(r.source_provider_key) || 0) + 1
        );
      }
    }

    const catalog = buildCombinedCatalog(integrationsRows).map((src) => ({
      ...src,
      recordsImported: Math.max(src.recordsImported, providerLiveCounts.get(src.providerKey) || 0),
    }));

    const regions = WORLD_REGIONS.map((r) => {
      const regionSources = catalog.filter((s) => s.worldRegion === r.id);
      const countriesWithCounts = r.countries.map((c) => {
        const count = countryCounts.get(c.toLowerCase()) || 0;
        return {
          name: c,
          actualRecordCount: count,
          covered: count > 0,
        };
      });
      const actualCount = regionCounts.get(r.id) || 0;
      const coveredCountriesCount = countriesWithCounts.filter((c) => c.covered).length;

      return {
        ...r,
        actualRecordCount: actualCount,
        covered: actualCount > 0,
        coveredCountriesCount,
        catalogSourceCount: regionSources.length,
        countries: countriesWithCounts,
      };
    });

    // Any extra countries in database not on the curated shortlist
    const knownCountryKeys = new Set(WORLD_REGIONS.flatMap((r) => r.countries.map((c) => c.toLowerCase())));
    const additionalImportedCountries: Array<{ country: string; actualRecordCount: number }> = [];
    for (const [k, cnt] of countryCounts.entries()) {
      if (!knownCountryKeys.has(k) && cnt > 0) {
        additionalImportedCountries.push({ country: k, actualRecordCount: cnt });
      }
    }

    return res.json({
      configured: Boolean(supabase),
      schemaReady,
      totalIndexedRecords,
      regions,
      institutionTypes: INSTITUTION_TYPES,
      catalog,
      additionalImportedCountries,
      observedJurisdictions: Array.from(jurisdictionCounts.entries()).map(([name, count]) => ({ name, count })),
      observedLanguages: Array.from(languageCounts.entries()).map(([name, count]) => ({ name, count })),
      observedCalendars: Array.from(calendarCounts.entries()).map(([name, count]) => ({ name, count })),
    });
  });

  // 2. Preview International Name, Calendar & Historical Boundary Normalization
  app.post('/api/historical-db/international/normalize-preview', (req: Request, res: Response) => {
    const fullName = deps.cleanNullableStr(req.body?.fullName, 180);
    const originalDateText = deps.cleanNullableStr(req.body?.dateText, 120);
    const calendarHint = deps.cleanNullableStr(req.body?.calendarSystem, 40);
    const locationText = deps.cleanNullableStr(req.body?.locationText, 200);

    const nameResult = extractInternationalNameVariants({ fullName });
    const dateResult = normalizeInternationalDate(originalDateText, calendarHint);
    const locationResult = resolveHistoricalLocation({
      eventLocation: locationText,
      country: deps.cleanNullableStr(req.body?.country, 100),
      historicalJurisdiction: deps.cleanNullableStr(req.body?.historicalJurisdiction, 120),
    });

    return res.json({
      name: nameResult,
      date: dateResult,
      location: locationResult,
    });
  });

  // 3. Admin Add New International Source to Catalog
  app.post('/api/historical-db/sources', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const displayName = deps.cleanStr(req.body?.displayName, 160);
    const country = deps.cleanStr(req.body?.country, 100);
    const rawWorldRegion = deps.cleanStr(req.body?.worldRegion, 40) as WorldRegionId;
    const rawInstitution = deps.cleanStr(req.body?.institutionType || 'open_collection', 40) as InstitutionType;
    const rawAccess = deps.cleanStr(req.body?.accessMethod || 'open_dataset', 30);
    const baseUrlRaw = deps.cleanStr(req.body?.baseUrl, 400);
    const docUrlRaw = deps.cleanStr(req.body?.documentationUrl || baseUrlRaw, 400);
    const termsAndLicensing = deps.cleanStr(req.body?.termsAndLicensing, 400) || 'Public Archive / Authorized Access';
    const notes = deps.cleanStr(req.body?.notes, 600);
    const connectionNotes = deps.cleanNullableStr(req.body?.connectionNotes, 600);

    if (!displayName) {
      return res.status(400).json({ error: 'Archive or source display name is required.' });
    }
    if (!country) {
      return res.status(400).json({ error: 'Country is required.' });
    }
    if (!VALID_WORLD_REGION_SET.has(rawWorldRegion)) {
      return res.status(400).json({ error: 'Select one of the 10 valid world regions.' });
    }
    const institutionType: InstitutionType = VALID_INSTITUTION_TYPES.has(rawInstitution)
      ? rawInstitution
      : 'open_collection';

    const baseCheck = validateExternalArchiveUrl(baseUrlRaw);
    if (!baseCheck.ok) return res.status(400).json({ error: baseCheck.error });

    const docCheck = validateExternalArchiveUrl(docUrlRaw);
    if (!docCheck.ok) return res.status(400).json({ error: docCheck.error });

    let authEnvVar: string | null = null;
    if (typeof req.body?.authEnvVar === 'string' && req.body.authEnvVar.trim()) {
      const candidate = req.body.authEnvVar.trim().toUpperCase();
      if (!/^[A-Z0-9_]{3,64}$/.test(candidate)) {
        return res.status(400).json({
          error: 'authEnvVar must be an environment variable name (uppercase letters, numbers, underscores only) — never paste actual API keys here.',
        });
      }
      authEnvVar = candidate;
    }

    const rawProvider = deps.cleanStr(req.body?.providerKey, 60)
      || `custom_${displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 42)}`;
    const providerKey = rawProvider.replace(/[^a-z0-9_]/g, '').slice(0, 60) || `custom_${Date.now()}`;

    if (CANONICAL_SOURCES.some((c) => c.providerKey === providerKey)) {
      return res.status(409).json({ error: 'A built-in connector already uses that provider key.' });
    }

    const accessMethod = ['public_api', 'government_api', 'open_dataset', 'bulk_download'].includes(rawAccess)
      ? rawAccess
      : 'open_dataset';
    const recordCategories = deps.cleanStrArray(req.body?.recordCategories, 12, 40);
    const languages = deps.cleanStrArray(req.body?.languages, 15, 50);
    const historicalTerritories = deps.cleanStrArray(req.body?.historicalTerritories, 20, 80);
    const calendarSystems = deps.cleanStrArray(req.body?.calendarSystems, 8, 30);
    const regionLabel = WORLD_REGIONS.find((r) => r.id === rawWorldRegion)?.label || rawWorldRegion;

    let customConnectorConfig: Record<string, unknown> | null = null;
    if (req.body?.customConnectorConfig && typeof req.body.customConnectorConfig === 'object') {
      const cfgCheck = validateCustomConnectorConfig(req.body.customConnectorConfig, deps.cleanStr);
      if (!cfgCheck.ok) {
        return res.status(400).json({ error: cfgCheck.error });
      }
      customConnectorConfig = cfgCheck.config as unknown as Record<string, unknown>;
    }

    const payload: Record<string, unknown> = {
      provider_key: providerKey,
      display_name: displayName,
      base_url: baseCheck.url.toString(),
      documentation_url: docCheck.url.toString(),
      auth_env_var: authEnvVar,
      enabled: req.body?.enabled !== false,
      country,
      region: regionLabel,
      world_region: rawWorldRegion,
      institution_type: institutionType,
      record_categories: recordCategories.length > 0 ? recordCategories : ['international_archives'],
      access_method: accessMethod,
      connection_status: authEnvVar && !(process.env[authEnvVar] || '').trim() ? 'requires_key' : 'ready',
      terms_and_licensing: termsAndLicensing,
      supports_pagination: Boolean(req.body?.supportsPagination || customConnectorConfig),
      supports_bulk_download: Boolean(req.body?.supportsBulkDownload),
      languages: languages.length > 0 ? languages : ['English'],
      historical_territories: historicalTerritories,
      calendar_systems: calendarSystems.length > 0 ? calendarSystems : ['gregorian'],
      is_custom: true,
      connection_notes: connectionNotes,
      notes,
      custom_connector_config: customConnectorConfig,
      created_by: user.email || user.uid,
    };

    let insertRes = await supabase.from('api_integrations').insert(payload).select('*').single();
    if (insertRes.error && deps.isMissingColumnError(insertRes.error)) {
      // Fallback if migration 006/010 has not been applied yet
      const legacy: Record<string, unknown> = { ...payload };
      delete legacy.custom_connector_config;
      insertRes = await supabase.from('api_integrations').insert(legacy).select('*').single();
      if (insertRes.error && deps.isMissingColumnError(insertRes.error)) {
        delete legacy.world_region;
        delete legacy.institution_type;
        delete legacy.languages;
        delete legacy.historical_territories;
        delete legacy.calendar_systems;
        delete legacy.is_custom;
        delete legacy.connection_notes;
        delete legacy.created_by;
        insertRes = await supabase.from('api_integrations').insert(legacy).select('*').single();
      }
    }

    if (insertRes.error || !insertRes.data) {
      if (insertRes.error?.code === '23505') {
        return res.status(409).json({ error: 'A source with this provider key already exists.' });
      }
      return res.status(500).json({ error: 'Failed to add international archive source.' });
    }

    // Also register initial license review record in source_license_registry if migration 010 is present
    await supabase.from('source_license_registry').upsert({
      provider_key: providerKey,
      source_name: displayName,
      license_code: 'authorized_permission',
      permission_status: req.body?.authorizeLicenseNow === true ? 'authorized' : 'pending_review',
      redistribution_allowed: req.body?.redistributionAllowed !== false,
      attribution_required: true,
      attribution_text: termsAndLicensing,
      terms_url: docCheck.url.toString(),
      verified_by: req.body?.authorizeLicenseNow === true ? (user.email || user.uid) : null,
      verified_at: req.body?.authorizeLicenseNow === true ? new Date().toISOString() : null,
      notes,
    }, { onConflict: 'provider_key' });

    await deps.writeAuditLog(supabase, user, 'create_international_source', 'api_integrations', providerKey, {
      displayName,
      country,
      worldRegion: rawWorldRegion,
      institutionType,
      baseUrl: baseCheck.url.toString(),
      hasLiveConnectorMapping: Boolean(customConnectorConfig),
    });

    const catalogEntry = buildCombinedCatalog([insertRes.data as Record<string, unknown>])
      .find((item) => item.providerKey === providerKey);

    return res.status(201).json({ source: catalogEntry || insertRes.data });
  });

  // 4. Admin Remove Custom Added International Source
  app.delete('/api/historical-db/sources/:providerKey', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const providerKey = deps.cleanStr(req.params.providerKey, 60);
    if (!providerKey) return res.status(400).json({ error: 'Invalid provider key.' });
    if (CANONICAL_SOURCES.some((c) => c.providerKey === providerKey) || BASELINE_WORLDWIDE_CATALOG.some((b) => b.providerKey === providerKey)) {
      return res.status(400).json({ error: 'Built-in archive catalog sources cannot be deleted; disable them instead.' });
    }

    const { error } = await supabase.from('api_integrations').delete().eq('provider_key', providerKey);
    if (error) return res.status(500).json({ error: 'Failed to remove custom archive source.' });

    await deps.writeAuditLog(supabase, user, 'delete_international_source', 'api_integrations', providerKey);
    return res.json({ ok: true });
  });
}
