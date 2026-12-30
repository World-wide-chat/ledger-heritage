import net from 'node:net';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeRecordDedupeHash,
  expandNameVariants,
  extractYear,
  isLikelyLiving,
  normalizeText,
  soundex,
} from './genealogyMatching.ts';

export type WorldwideSourceCategory =
  | 'census_population'
  | 'vital_records'
  | 'immigration_passenger'
  | 'military'
  | 'cemetery_burial'
  | 'newspapers_obituaries'
  | 'church_religious'
  | 'land_property'
  | 'probate_wills'
  | 'historical_photographs'
  | 'international_archives';

export const WORLDWIDE_SOURCE_CATEGORIES: Array<{
  id: WorldwideSourceCategory;
  label: string;
  collectionCategory: string;
  defaultModule: string;
}> = [
  { id: 'census_population', label: 'Census and population records', collectionCategory: 'us_census', defaultModule: 'census' },
  { id: 'vital_records', label: 'Birth, death, and marriage records', collectionCategory: 'birth_death', defaultModule: 'vital' },
  { id: 'immigration_passenger', label: 'Immigration and passenger records', collectionCategory: 'immigration', defaultModule: 'immigration' },
  { id: 'military', label: 'Military records', collectionCategory: 'military', defaultModule: 'military' },
  { id: 'cemetery_burial', label: 'Cemetery and burial records', collectionCategory: 'cemetery', defaultModule: 'burial' },
  { id: 'newspapers_obituaries', label: 'Newspapers and obituaries', collectionCategory: 'historical_newspapers', defaultModule: 'newspaper' },
  { id: 'church_religious', label: 'Church and religious records', collectionCategory: 'church', defaultModule: 'church' },
  { id: 'land_property', label: 'Land and property records', collectionCategory: 'land_probate', defaultModule: 'land_probate' },
  { id: 'probate_wills', label: 'Probate and wills', collectionCategory: 'land_probate', defaultModule: 'land_probate' },
  { id: 'historical_photographs', label: 'Historical photographs', collectionCategory: 'historical_newspapers', defaultModule: 'media' },
  { id: 'international_archives', label: 'International archives', collectionCategory: 'international', defaultModule: 'ancestor' },
];

const SOURCE_CAT_BY_ID = new Map(WORLDWIDE_SOURCE_CATEGORIES.map((c) => [c.id, c]));

export type AccessMethod = 'public_api' | 'government_api' | 'open_dataset' | 'bulk_download';

export interface CanonicalSourceDefinition {
  providerKey: string;
  displayName: string;
  baseUrl: string;
  country: string;
  region: string;
  recordCategories: WorldwideSourceCategory[];
  accessMethod: AccessMethod;
  authEnvVar: string | null;
  requiresApproval: boolean;
  supportsPagination: boolean;
  supportsBulkDownload: boolean;
  termsAndLicensing: string;
  documentationUrl: string;
  notes: string;
  sampleTestQuery: string;
}

export const CANONICAL_SOURCES: CanonicalSourceDefinition[] = [
  {
    providerKey: 'chronicling_america',
    displayName: 'Library of Congress — Chronicling America Newspapers',
    baseUrl: 'https://chroniclingamerica.loc.gov',
    country: 'United States',
    region: 'North America',
    recordCategories: ['newspapers_obituaries', 'vital_records', 'census_population'],
    accessMethod: 'public_api',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: 'Public Domain — U.S. Library of Congress & NEH (No API key required; rate-limited public access).',
    documentationUrl: 'https://chroniclingamerica.loc.gov/about/api/',
    notes: 'Historic U.S. newspapers (1756–1963) with searchable OCR transcripts, obituaries, and marriage notices.',
    sampleTestQuery: 'smith',
  },
  {
    providerKey: 'loc_collections',
    displayName: 'Library of Congress — Digital Collections',
    baseUrl: 'https://www.loc.gov',
    country: 'United States',
    region: 'North America',
    recordCategories: ['historical_photographs', 'land_property', 'military', 'immigration_passenger', 'international_archives'],
    accessMethod: 'public_api',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: 'Public Domain / Open Archive Rights Metadata — U.S. Library of Congress JSON API.',
    documentationUrl: 'https://www.loc.gov/apis/json-and-yaml/',
    notes: 'Historic photographs, land maps, manuscripts, city directories, and archival documents.',
    sampleTestQuery: 'census',
  },
  {
    providerKey: 'uk_national_archives',
    displayName: 'The National Archives (UK) — Discovery API',
    baseUrl: 'https://discovery.nationalarchives.gov.uk',
    country: 'United Kingdom',
    region: 'Europe',
    recordCategories: ['census_population', 'military', 'probate_wills', 'immigration_passenger', 'land_property', 'church_religious', 'international_archives'],
    accessMethod: 'government_api',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'Open Government Licence v3.0 — The National Archives, Kew (UK official public Discovery catalog API).',
    documentationUrl: 'https://discovery.nationalarchives.gov.uk/API/sandbox/index',
    notes: 'UK government archival catalog covering census returns, wills, military dossiers, passenger lists, and parish holdings.',
    sampleTestQuery: 'will',
  },
  {
    providerKey: 'internet_archive',
    displayName: 'Internet Archive — Genealogy & Historical Texts',
    baseUrl: 'https://archive.org',
    country: 'Worldwide',
    region: 'Global',
    recordCategories: ['census_population', 'church_religious', 'cemetery_burial', 'probate_wills', 'land_property', 'international_archives'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: 'Public Domain / Open Content — Internet Archive public metadata & bulk dataset downloads.',
    documentationUrl: 'https://archive.org/services/docs/api/',
    notes: 'Digitized county histories, parish registers, city directories, census transcriptions, and cemetery surveys.',
    sampleTestQuery: 'vital records',
  },
  {
    providerKey: 'wikimedia_commons',
    displayName: 'Wikimedia Commons — Historical Photographs & Documents',
    baseUrl: 'https://commons.wikimedia.org',
    country: 'Worldwide',
    region: 'Global',
    recordCategories: ['historical_photographs', 'cemetery_burial', 'international_archives'],
    accessMethod: 'public_api',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'Public Domain / Creative Commons (CC-BY / CC-BY-SA) — Wikimedia Commons MediaWiki API.',
    documentationUrl: 'https://commons.wikimedia.org/wiki/Commons:API',
    notes: 'Public-domain archival photographs, grave markers, portraits, and historical maps with license metadata.',
    sampleTestQuery: 'gravestone 1900',
  },
  {
    providerKey: 'open_library',
    displayName: 'Open Library — Historical Directories & Biographies',
    baseUrl: 'https://openlibrary.org',
    country: 'Worldwide',
    region: 'Global',
    recordCategories: ['church_religious', 'land_property', 'probate_wills', 'international_archives'],
    accessMethod: 'public_api',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'Public Domain / CC0 Metadata — Open Library public search API.',
    documentationUrl: 'https://openlibrary.org/developers/api',
    notes: 'Catalog of public-domain genealogical compendiums, town vital record volumes, and biographies.',
    sampleTestQuery: 'genealogy',
  },
  {
    providerKey: 'wikidata',
    displayName: 'Wikidata — Structured Historical People & Vital Graph',
    baseUrl: 'https://www.wikidata.org',
    country: 'Worldwide',
    region: 'Global',
    recordCategories: ['vital_records', 'international_archives', 'military'],
    accessMethod: 'open_dataset',
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'CC0 1.0 Universal Public Domain Dedication — Wikimedia Foundation.',
    documentationUrl: 'https://www.wikidata.org/wiki/Wikidata:Data_access',
    notes: 'Structured multilingual historical person entries, vital dates, and cross-archive identifiers.',
    sampleTestQuery: 'Lincoln',
  },
  {
    providerKey: 'nara_catalog',
    displayName: 'U.S. National Archives (NARA) Catalog API v2',
    baseUrl: 'https://catalog.archives.gov/api/v2',
    country: 'United States',
    region: 'North America',
    recordCategories: ['census_population', 'military', 'immigration_passenger', 'land_property', 'historical_photographs'],
    accessMethod: 'government_api',
    authEnvVar: 'NARA_API_KEY',
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: 'U.S. Federal Public Domain Works — NARA Developer Agreement (Requires free NARA_API_KEY).',
    documentationUrl: 'https://www.archives.gov/developer',
    notes: 'Federal census descriptions, Freedmen’s Bureau records, military pensions, ship manifests, and federal land patents.',
    sampleTestQuery: 'pension',
  },
  {
    providerKey: 'dpla_archive',
    displayName: 'Digital Public Library of America (DPLA)',
    baseUrl: 'https://api.dp.la/v2',
    country: 'United States',
    region: 'North America',
    recordCategories: ['historical_photographs', 'newspapers_obituaries', 'church_religious', 'land_property', 'vital_records'],
    accessMethod: 'public_api',
    authEnvVar: 'DPLA_API_KEY',
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'DPLA Standardized Rights Statements (Public Domain / CC / Educational Research — Requires free DPLA_API_KEY).',
    documentationUrl: 'https://pro.dp.la/developers/policies',
    notes: 'Aggregates state archives, university special collections, and local historical societies across the U.S.',
    sampleTestQuery: 'parish',
  },
  {
    providerKey: 'europeana',
    displayName: 'Europeana — European Cultural & Archival Heritage',
    baseUrl: 'https://api.europeana.eu/record/v2',
    country: 'European Union',
    region: 'Europe',
    recordCategories: ['international_archives', 'historical_photographs', 'church_religious', 'vital_records', 'newspapers_obituaries'],
    accessMethod: 'public_api',
    authEnvVar: 'EUROPEANA_API_KEY',
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'Europeana Data Exchange Agreement / Public Domain & CC Rights (Requires free EUROPEANA_API_KEY).',
    documentationUrl: 'https://pro.europeana.eu/page/apis',
    notes: 'National libraries and regional archives across 27+ European countries.',
    sampleTestQuery: 'parish',
  },
  {
    providerKey: 'trove_australia',
    displayName: 'Trove — National Library of Australia',
    baseUrl: 'https://api.trove.nla.gov.au/v3',
    country: 'Australia',
    region: 'Oceania',
    recordCategories: ['newspapers_obituaries', 'historical_photographs', 'military', 'immigration_passenger', 'international_archives'],
    accessMethod: 'government_api',
    authEnvVar: 'TROVE_API_KEY',
    requiresApproval: true,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'National Library of Australia Trove API Terms (Requires application approval & TROVE_API_KEY).',
    documentationUrl: 'https://trove.nla.gov.au/about/create-something/using-api',
    notes: 'Historic Australian newspapers, gazettes, shipping notices, war diaries, and biographical photographs.',
    sampleTestQuery: 'obituary',
  },
  {
    providerKey: 'digitalnz',
    displayName: 'DigitalNZ — National Library of New Zealand',
    baseUrl: 'https://api.digitalnz.org/v3',
    country: 'New Zealand',
    region: 'Oceania',
    recordCategories: ['newspapers_obituaries', 'historical_photographs', 'cemetery_burial', 'international_archives'],
    accessMethod: 'government_api',
    authEnvVar: 'DIGITALNZ_API_KEY',
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: 'DigitalNZ Developer Terms & Content Partner Rights (Requires free DIGITALNZ_API_KEY).',
    documentationUrl: 'https://digitalnz.org/developers',
    notes: 'Papers Past historic newspapers, Auckland War Memorial Museum cenotaph records, and New Zealand archives.',
    sampleTestQuery: 'cemetery',
  },
];

const SOURCE_DEF_MAP = new Map(CANONICAL_SOURCES.map((s) => [s.providerKey, s]));

const ALLOWLISTED_BULK_DOMAINS = [
  'archive.org',
  'loc.gov',
  'chroniclingamerica.loc.gov',
  'data.gov',
  'archives.gov',
  'discovery.nationalarchives.gov.uk',
  'nationalarchives.gov.uk',
  'commons.wikimedia.org',
  'wikidata.org',
  'openlibrary.org',
];

const BLOCKED_PROPRIETARY_DOMAINS = ['ancestry.com', 'myheritage.com', 'familysearch.org', 'findmypast.com', 'newspapers.com', 'fold3.com'];

const ARCHIVE_HEADERS = {
  'User-Agent': 'HeritageLedger/1.0 (https://ledgerheritage.online; archival-connector)',
  Accept: 'application/json',
};

export interface VerifiedActor {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface ConnectorRouteDeps {
  getSupabaseClient: () => SupabaseClient | null;
  verifyFirebaseUser: (req: Request) => Promise<VerifiedActor | null>;
  isAdminUser: (supabase: SupabaseClient | null, user: VerifiedActor | null) => Promise<boolean>;
  requireAdmin: (req: Request, res: Response) => Promise<{ supabase: SupabaseClient; user: VerifiedActor } | null>;
  writeAuditLog: (
    supabase: SupabaseClient,
    user: VerifiedActor,
    action: string,
    entityType: string,
    entityId: string | null,
    metadata?: Record<string, unknown>
  ) => Promise<void>;
  isUuid: (val: unknown) => boolean;
  isMissingColumnError: (err: { code?: string; message?: string } | null | undefined) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanSafeUrl: (val: unknown, maxLen?: number) => string | null;
}

interface NormalizedFetchedRecord {
  moduleType: string;
  collectionCategory: string;
  fullName: string;
  eventDate?: string | null;
  eventYear?: number | null;
  eventLocation?: string | null;
  country?: string | null;
  stateProvince?: string | null;
  referenceCode?: string | null;
  sourceTitle?: string | null;
  sourceUrl?: string | null;
  transcript?: string | null;
  relatedNames?: string[];
  mediaUrl?: string | null;
  mediaType?: 'photograph' | 'document' | 'certificate_scan' | 'map' | 'letter' | 'headstone' | 'clipping' | 'other';
  mediaRights?: string | null;
  details?: Record<string, unknown>;
}

interface ConnectorPageFetchResult {
  items: NormalizedFetchedRecord[];
  nextCursor: string | null;
  hasMore: boolean;
  requestUrl: string;
}

// Active background workers keyed by import_jobs.id
const activeJobWorkers = new Map<string, { pauseRequested: boolean; running: boolean }>();

function splitFullName(fullName: string): { firstName: string | null; middleName: string | null; surname: string | null } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, middleName: null, surname: null };
  if (parts.length === 1) return { firstName: parts[0], middleName: null, surname: parts[0] };
  if (parts.length === 2) return { firstName: parts[0], middleName: null, surname: parts[1] };
  return { firstName: parts[0], middleName: parts.slice(1, -1).join(' '), surname: parts[parts.length - 1] };
}

function isAllowedPublicBulkUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'Invalid dataset URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Bulk downloads must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'URLs cannot contain embedded credentials.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || net.isIP(host) !== 0) {
    return { ok: false, error: 'Localhost and direct IP URLs are blocked.' };
  }
  if (BLOCKED_PROPRIETARY_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
    return {
      ok: false,
      error: 'Proprietary or subscription genealogy platforms cannot be scraped or bulk-copied.',
    };
  }
  const allowed = ALLOWLISTED_BULK_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  if (!allowed) {
    return {
      ok: false,
      error: `Domain "${host}" is not on the approved public archive allowlist (${ALLOWLISTED_BULK_DOMAINS.join(', ')}). Use CSV/JSON file upload for local authorized exports.`,
    };
  }
  return { ok: true, url: parsed };
}

async function fetchWithTimeout(
  url: string,
  ms = 12000,
  extraHeaders: Record<string, string> = {}
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      headers: { ...ARCHIVE_HEADERS, ...extraHeaders },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseSimpleCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = '';
      if (ch === '\r') i++;
    } else if (ch === '\r') {
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

async function fetchConnectorPage(
  providerKey: string,
  queryTerm: string,
  page: number,
  cursor: string | null,
  sourceCategory: WorldwideSourceCategory | null,
  deps: ConnectorRouteDeps
): Promise<ConnectorPageFetchResult> {
  const def = SOURCE_DEF_MAP.get(providerKey);
  if (!def) throw new Error('Unknown historical source provider.');

  const apiKey = def.authEnvVar ? (process.env[def.authEnvVar] || '').trim() : '';
  if (def.authEnvVar && !apiKey) {
    throw new Error(`${def.displayName} requires server secret ${def.authEnvVar}.`);
  }

  const catMeta = sourceCategory ? SOURCE_CAT_BY_ID.get(sourceCategory) : undefined;
  const fallbackCategory = catMeta?.collectionCategory || 'international';
  const fallbackModule = catMeta?.defaultModule || 'ancestor';
  const encoded = encodeURIComponent(queryTerm);

  if (providerKey === 'chronicling_america') {
    const requestUrl = `https://www.loc.gov/collections/chronicling-america/?q=${encoded}&fo=json&c=20&sp=${page}`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Chronicling America responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      pagination?: { next?: string | null };
      results?: Array<{ title?: string; date?: string; location?: string[]; description?: string[]; url?: string; id?: string }>;
    };
    const items: NormalizedFetchedRecord[] = (data.results || [])
      .filter((r) => Boolean(r.title))
      .map((item) => ({
        moduleType: 'newspaper',
        collectionCategory: catMeta?.collectionCategory || 'historical_newspapers',
        fullName: deps.cleanStr(item.title || queryTerm, 180),
        eventDate: deps.cleanNullableStr(item.date, 60),
        eventYear: extractYear(item.date),
        eventLocation: (item.location || []).join(', ').slice(0, 180) || null,
        country: 'United States',
        referenceCode: item.id || null,
        sourceTitle: `${item.title || 'Historic Newspaper'}${item.date ? ` (${item.date})` : ''}`.slice(0, 200),
        sourceUrl: deps.cleanSafeUrl(item.url),
        transcript: (item.description || []).join(' ').slice(0, 2000) || null,
      }));
    const hasMore = Boolean(data.pagination?.next) && items.length > 0;
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }

  if (providerKey === 'loc_collections') {
    const requestUrl = `https://www.loc.gov/search/?q=${encoded}&fo=json&c=20&sp=${page}`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Library of Congress responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      pagination?: { next?: string | null };
      results?: Array<{ title?: string; date?: string; location?: string[]; description?: string[]; url?: string; id?: string; image_url?: string[] }>;
    };
    const items: NormalizedFetchedRecord[] = (data.results || [])
      .filter((r) => Boolean(r.title))
      .map((item) => ({
        moduleType: fallbackModule === 'ancestor' ? 'media' : fallbackModule,
        collectionCategory: catMeta?.collectionCategory || 'historical_newspapers',
        fullName: deps.cleanStr(item.title, 180),
        eventDate: deps.cleanNullableStr(item.date, 60),
        eventYear: extractYear(item.date),
        eventLocation: (item.location || []).join(', ').slice(0, 180) || null,
        country: 'United States',
        referenceCode: item.id || null,
        sourceTitle: deps.cleanStr(item.title, 200),
        sourceUrl: deps.cleanSafeUrl(item.url),
        transcript: (item.description || []).join(' ').slice(0, 2000) || null,
        mediaUrl: deps.cleanSafeUrl(item.image_url?.[0]),
        mediaType: 'document',
        mediaRights: 'Library of Congress Open Archive Rights Metadata',
      }));
    const hasMore = Boolean(data.pagination?.next) && items.length > 0;
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }

  if (providerKey === 'uk_national_archives') {
    const requestUrl = `https://discovery.nationalarchives.gov.uk/API/search/v1/records?sps.searchQuery=${encoded}&sps.page=${page}&sps.resultsPageSize=20`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`UK National Archives Discovery API responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      count?: number;
      records?: Array<{
        id?: string;
        title?: string;
        reference?: string;
        citableReference?: string;
        coveringDates?: string;
        startDate?: string;
        description?: string;
        places?: Array<string | { placeName?: string }>;
        heldBy?: string[];
        scopeContent?: { description?: string; placeNames?: string[] };
      }>;
    };
    const items: NormalizedFetchedRecord[] = (data.records || [])
      .filter((r) => Boolean(r.title || r.reference || r.citableReference))
      .map((rec) => {
        const ref = rec.reference || rec.citableReference || rec.id || '';
        const topPlaces = (rec.places || [])
          .map((p) => (typeof p === 'string' ? p : p?.placeName || ''))
          .filter(Boolean);
        const places = [...topPlaces, ...(rec.scopeContent?.placeNames || [])].join(', ');
        const title = rec.title || `UK Archive Reference ${ref}`;
        const rawDesc = rec.description || rec.scopeContent?.description || '';
        const held = rec.heldBy?.length ? `Held by: ${rec.heldBy.join(', ')}. ` : '';
        return {
          moduleType: fallbackModule,
          collectionCategory: catMeta?.collectionCategory || 'international',
          fullName: deps.cleanStr(title, 180),
          eventDate: deps.cleanNullableStr(rec.coveringDates || rec.startDate, 60),
          eventYear: extractYear(rec.startDate || rec.coveringDates),
          eventLocation: deps.cleanNullableStr(places, 180),
          country: 'United Kingdom',
          referenceCode: ref ? `TNA-${ref}` : null,
          sourceTitle: `The National Archives (UK): ${title}`.slice(0, 200),
          sourceUrl: rec.id ? `https://discovery.nationalarchives.gov.uk/details/r/${encodeURIComponent(rec.id)}` : null,
          transcript: deps.cleanNullableStr(`${held}${rawDesc.replace(/<[^>]+>/g, ' ')}`, 2000),
        };
      });
    const hasMore = items.length >= 20 && page * 20 < (data.count ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }

  if (providerKey === 'internet_archive') {
    const requestUrl = `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype%3Atexts&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&fl%5B%5D=creator&fl%5B%5D=description&rows=20&page=${page}&output=json`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Internet Archive responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      response?: {
        numFound?: number;
        docs?: Array<{ identifier?: string; title?: string; year?: string | number; creator?: string | string[]; description?: string | string[] }>;
      };
    };
    const items: NormalizedFetchedRecord[] = (data.response?.docs || [])
      .filter((d) => Boolean(d.identifier && d.title))
      .map((doc) => {
        const desc = Array.isArray(doc.description) ? doc.description.join(' ') : doc.description || '';
        return {
          moduleType: fallbackModule,
          collectionCategory: fallbackCategory,
          fullName: deps.cleanStr(doc.title, 180),
          eventYear: extractYear(doc.year),
          referenceCode: doc.identifier || null,
          sourceTitle: deps.cleanStr(doc.title, 200),
          sourceUrl: doc.identifier ? `https://archive.org/details/${encodeURIComponent(doc.identifier)}` : null,
          transcript: deps.cleanNullableStr(desc, 2000),
        };
      });
    const hasMore = items.length >= 20 && page * 20 < (data.response?.numFound ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }

  if (providerKey === 'wikimedia_commons') {
    const offset = (page - 1) * 20;
    const requestUrl = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6&srsearch=${encoded}&srlimit=20&sroffset=${offset}&format=json`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Wikimedia Commons responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      continue?: { sroffset?: number };
      query?: { search?: Array<{ pageid?: number; title?: string; snippet?: string; timestamp?: string }> };
    };
    const items: NormalizedFetchedRecord[] = (data.query?.search || [])
      .filter((s) => Boolean(s.title))
      .map((s) => {
        const cleanTitle = String(s.title || '').replace(/^File:/i, '').replace(/\.[^.]+$/, '');
        const cleanSnippet = String(s.snippet || '').replace(/<[^>]+>/g, '');
        const fileSlug = String(s.title || '').replace(/^File:/i, '').replace(/ /g, '_');
        return {
          moduleType: 'media',
          collectionCategory: catMeta?.collectionCategory || 'historical_newspapers',
          fullName: deps.cleanStr(cleanTitle, 180),
          eventYear: extractYear(cleanTitle) ?? extractYear(cleanSnippet),
          referenceCode: s.pageid ? `COMMONS-${s.pageid}` : null,
          sourceTitle: `Wikimedia Commons: ${cleanTitle}`.slice(0, 200),
          sourceUrl: s.title ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, '_'))}` : null,
          transcript: deps.cleanNullableStr(cleanSnippet, 1500),
          mediaUrl: fileSlug
            ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(fileSlug)}?width=480`
            : null,
          mediaType: 'photograph',
          mediaRights: 'Wikimedia Commons Public Domain / Creative Commons (see source URL)',
        };
      });
    const hasMore = Boolean(data.continue?.sroffset) && items.length > 0;
    return { items, nextCursor: hasMore ? String(data.continue?.sroffset) : null, hasMore, requestUrl };
  }

  if (providerKey === 'open_library') {
    const requestUrl = `https://openlibrary.org/search.json?q=${encoded}&limit=20&page=${page}`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Open Library responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      numFound?: number;
      docs?: Array<{ key?: string; title?: string; author_name?: string[]; first_publish_year?: number }>;
    };
    const items: NormalizedFetchedRecord[] = (data.docs || [])
      .filter((d) => Boolean(d.title))
      .map((doc) => ({
        moduleType: fallbackModule,
        collectionCategory: fallbackCategory,
        fullName: deps.cleanStr(doc.title, 180),
        eventYear: extractYear(doc.first_publish_year),
        referenceCode: doc.key || null,
        sourceTitle: `${doc.title}${doc.author_name?.[0] ? ` — ${doc.author_name[0]}` : ''}`.slice(0, 200),
        sourceUrl: doc.key ? `https://openlibrary.org${doc.key}` : null,
        transcript: doc.author_name ? `Author(s): ${doc.author_name.join(', ')}` : null,
      }));
    const hasMore = items.length >= 20 && page * 20 < (data.numFound ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }

  if (providerKey === 'wikidata') {
    const offset = cursor ? Number(cursor) || (page - 1) * 15 : (page - 1) * 15;
    const requestUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&limit=15&continue=${offset}&format=json`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Wikidata responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      'search-continue'?: number;
      search?: Array<{ id?: string; label?: string; description?: string }>;
    };
    const items: NormalizedFetchedRecord[] = (data.search || [])
      .filter((ent) => Boolean(ent.label))
      .map((ent) => ({
        moduleType: 'ancestor',
        collectionCategory: catMeta?.collectionCategory || 'international',
        fullName: deps.cleanStr(ent.label, 180),
        referenceCode: ent.id || null,
        sourceTitle: `Wikidata: ${ent.label} (${ent.id || ''})`.slice(0, 200),
        sourceUrl: ent.id ? `https://www.wikidata.org/wiki/${encodeURIComponent(ent.id)}` : null,
        transcript: deps.cleanNullableStr(ent.description, 1000),
      }));
    const nextCont = data['search-continue'];
    const hasMore = typeof nextCont === 'number' && items.length > 0;
    return { items, nextCursor: hasMore ? String(nextCont) : null, hasMore, requestUrl };
  }

  if (providerKey === 'nara_catalog') {
    const offset = (page - 1) * 20;
    const requestUrl = `https://catalog.archives.gov/api/v2/records/search?q=${encoded}&limit=20&offset=${offset}`;
    const res = await fetchWithTimeout(requestUrl, 12000, { 'x-api-key': apiKey });
    if (!res.ok) throw new Error(`NARA Catalog responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      body?: {
        hits?: {
          total?: { value?: number };
          hits?: Array<{
            _id?: string;
            _source?: { record?: { title?: string; naId?: string | number; scopeAndContentNote?: string; productionDates?: Array<{ logicalDate?: string }> } };
          }>;
        };
      };
    };
    const hits = data.body?.hits?.hits || [];
    const items: NormalizedFetchedRecord[] = hits
      .filter((h) => Boolean(h._source?.record?.title))
      .map((h) => {
        const rec = h._source?.record;
        const naId = String(rec?.naId || h._id || '');
        const rawDate = rec?.productionDates?.[0]?.logicalDate || '';
        return {
          moduleType: fallbackModule,
          collectionCategory: fallbackCategory,
          fullName: deps.cleanStr(rec?.title, 180),
          eventDate: deps.cleanNullableStr(rawDate, 60),
          eventYear: extractYear(rawDate),
          country: 'United States',
          referenceCode: naId ? `NARA-${naId}` : null,
          sourceTitle: deps.cleanStr(rec?.title, 200),
          sourceUrl: naId ? `https://catalog.archives.gov/id/${encodeURIComponent(naId)}` : null,
          transcript: deps.cleanNullableStr(rec?.scopeAndContentNote, 2000),
        };
      });
    const total = data.body?.hits?.total?.value ?? 0;
    const hasMore = items.length >= 20 && offset + 20 < total;
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }

  if (providerKey === 'dpla_archive') {
    const publicUrl = `https://api.dp.la/v2/items?q=${encoded}&page_size=20&page=${page}`;
    const res = await fetchWithTimeout(`${publicUrl}&api_key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new Error(`DPLA responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      count?: number;
      docs?: Array<{
        id?: string;
        isShownAt?: string;
        sourceResource?: {
          title?: string | string[];
          date?: Array<{ displayDate?: string }> | { displayDate?: string };
          description?: string | string[];
          spatial?: Array<{ name?: string; state?: string; country?: string }>;
        };
      }>;
    };
    const items: NormalizedFetchedRecord[] = (data.docs || [])
      .map((doc) => {
        const sr = doc.sourceResource;
        const title = Array.isArray(sr?.title) ? sr?.title[0] : sr?.title;
        if (!title) return null;
        const rawDate = Array.isArray(sr?.date) ? sr?.date[0]?.displayDate || '' : sr?.date?.displayDate || '';
        const desc = Array.isArray(sr?.description) ? sr?.description.join(' ') : sr?.description || '';
        const sp = sr?.spatial?.[0];
        return {
          moduleType: fallbackModule,
          collectionCategory: fallbackCategory,
          fullName: deps.cleanStr(title, 180),
          eventDate: deps.cleanNullableStr(rawDate, 60),
          eventYear: extractYear(rawDate),
          eventLocation: deps.cleanNullableStr(sp?.name, 160),
          stateProvince: deps.cleanNullableStr(sp?.state, 100),
          country: deps.cleanNullableStr(sp?.country || 'United States', 100),
          referenceCode: doc.id || null,
          sourceTitle: deps.cleanStr(title, 200),
          sourceUrl: deps.cleanSafeUrl(doc.isShownAt) || (doc.id ? `https://dp.la/item/${encodeURIComponent(doc.id)}` : null),
          transcript: deps.cleanNullableStr(desc, 2000),
        } as NormalizedFetchedRecord;
      })
      .filter((x): x is NormalizedFetchedRecord => x !== null);
    const hasMore = items.length >= 20 && page * 20 < (data.count ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl: publicUrl };
  }

  if (providerKey === 'europeana') {
    const start = (page - 1) * 20 + 1;
    const publicUrl = `https://api.europeana.eu/record/v2/search.json?query=${encoded}&rows=20&start=${start}`;
    const res = await fetchWithTimeout(`${publicUrl}&wskey=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new Error(`Europeana responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      totalResults?: number;
      items?: Array<{ id?: string; title?: string[]; year?: string[]; country?: string[]; guid?: string; dcDescription?: string[] }>;
    };
    const items: NormalizedFetchedRecord[] = (data.items || [])
      .filter((it) => Boolean(it.title?.[0]))
      .map((item) => ({
        moduleType: fallbackModule,
        collectionCategory: 'international',
        fullName: deps.cleanStr(item.title?.[0], 180),
        eventYear: extractYear(item.year?.[0]),
        country: deps.cleanNullableStr(item.country?.[0], 100),
        referenceCode: item.id || null,
        sourceTitle: deps.cleanStr(item.title?.[0], 200),
        sourceUrl: deps.cleanSafeUrl(item.guid) || (item.id ? `https://www.europeana.eu/item${item.id}` : null),
        transcript: deps.cleanNullableStr((item.dcDescription || []).join(' '), 2000),
      }));
    const hasMore = items.length >= 20 && start + 20 <= (data.totalResults ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl: publicUrl };
  }

  if (providerKey === 'trove_australia') {
    const offset = (page - 1) * 20;
    const requestUrl = `https://api.trove.nla.gov.au/v3/result?q=${encoded}&category=newspaper&encoding=json&n=20&s=${cursor || offset}`;
    const res = await fetchWithTimeout(requestUrl, 12000, { 'X-API-KEY': apiKey });
    if (!res.ok) throw new Error(`Trove responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      category?: Array<{
        records?: {
          next?: string;
          article?: Array<{ id?: string; heading?: string; date?: string; title?: { title?: string }; troveUrl?: string; snippet?: string }>;
        };
      }>;
    };
    const recBlock = data.category?.[0]?.records;
    const items: NormalizedFetchedRecord[] = (recBlock?.article || [])
      .filter((a) => Boolean(a.heading || a.title?.title))
      .map((a) => ({
        moduleType: 'newspaper',
        collectionCategory: 'historical_newspapers',
        fullName: deps.cleanStr(a.heading || a.title?.title, 180),
        eventDate: deps.cleanNullableStr(a.date, 60),
        eventYear: extractYear(a.date),
        country: 'Australia',
        referenceCode: a.id ? `TROVE-${a.id}` : null,
        sourceTitle: deps.cleanStr(`${a.title?.title || 'Trove Newspaper'}: ${a.heading || ''}`, 200),
        sourceUrl: deps.cleanSafeUrl(a.troveUrl),
        transcript: deps.cleanNullableStr(String(a.snippet || '').replace(/<[^>]+>/g, ''), 1500),
      }));
    const hasMore = Boolean(recBlock?.next) && items.length > 0;
    return { items, nextCursor: recBlock?.next || null, hasMore, requestUrl };
  }

  if (providerKey === 'digitalnz') {
    const publicUrl = `https://api.digitalnz.org/v3/records.json?text=${encoded}&per_page=20&page=${page}`;
    const res = await fetchWithTimeout(publicUrl, 12000, { 'Authentication-Token': apiKey });
    if (!res.ok) throw new Error(`DigitalNZ responded with HTTP ${res.status}`);
    const data = (await res.json()) as {
      search?: {
        result_count?: number;
        results?: Array<{ id?: number; title?: string; description?: string; display_date?: string; source_url?: string }>;
      };
    };
    const results = data.search?.results || [];
    const items: NormalizedFetchedRecord[] = results
      .filter((r) => Boolean(r.title))
      .map((r) => ({
        moduleType: fallbackModule,
        collectionCategory: catMeta?.collectionCategory || 'international',
        fullName: deps.cleanStr(r.title, 180),
        eventDate: deps.cleanNullableStr(r.display_date, 60),
        eventYear: extractYear(r.display_date),
        country: 'New Zealand',
        referenceCode: r.id ? `DNZ-${r.id}` : null,
        sourceTitle: deps.cleanStr(r.title, 200),
        sourceUrl: deps.cleanSafeUrl(r.source_url),
        transcript: deps.cleanNullableStr(r.description, 1500),
      }));
    const hasMore = items.length >= 20 && page * 20 < (data.search?.result_count ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl: publicUrl };
  }

  throw new Error(`No connector adapter implemented for ${providerKey}.`);
}

async function insertNormalizedBatch(
  supabase: SupabaseClient,
  items: NormalizedFetchedRecord[],
  opts: {
    providerKey: string;
    sourceLabel: string;
    licenseNote: string;
    collectionId: string | null;
    userId: string;
  },
  deps: ConnectorRouteDeps
): Promise<{ imported: number; duplicates: number; skipped: number; errors: Array<{ rowIndex: number; name: string; message: string }> }> {
  let imported = 0;
  let duplicates = 0;
  let skipped = 0;
  const errors: Array<{ rowIndex: number; name: string; message: string }> = [];

  for (let idx = 0; idx < items.length; idx++) {
    const r = items[idx];
    const fullName = deps.cleanStr(r.fullName, 180);
    if (!fullName) {
      skipped++;
      continue;
    }

    const split = splitFullName(fullName);
    const eventYear = extractYear(r.eventYear ?? r.eventDate);
    const living = isLikelyLiving({ isLiving: false, birthYear: null, deathYear: null });
    const dedupeHash = computeRecordDedupeHash({
      moduleType: r.moduleType,
      fullName,
      eventYear,
      location: r.eventLocation || r.country || null,
      referenceCode: r.referenceCode || null,
      sourceUrl: r.sourceUrl || null,
    });

    const existingDup = await supabase
      .from('historical_records')
      .select('id')
      .eq('dedupe_hash', dedupeHash)
      .limit(1)
      .maybeSingle();

    const recPayload: Record<string, unknown> = {
      collection_id: opts.collectionId,
      collection_category: r.collectionCategory,
      module_type: r.moduleType,
      full_name: fullName,
      first_name: split.firstName,
      middle_name: split.middleName,
      surname: split.surname,
      name_variants: expandNameVariants(split.firstName, split.middleName, split.surname),
      surname_soundex: soundex(split.surname),
      first_name_soundex: soundex(split.firstName),
      event_date: deps.cleanNullableStr(r.eventDate, 60),
      event_year: eventYear,
      event_location: deps.cleanNullableStr(r.eventLocation, 200),
      country: deps.cleanNullableStr(r.country, 100),
      state_province: deps.cleanNullableStr(r.stateProvince, 100),
      related_names: Array.isArray(r.relatedNames) ? r.relatedNames.slice(0, 15) : [],
      reference_code: deps.cleanNullableStr(r.referenceCode, 140),
      source_title: deps.cleanNullableStr(r.sourceTitle, 220) ?? opts.sourceLabel,
      source_url: deps.cleanSafeUrl(r.sourceUrl),
      transcript: deps.cleanNullableStr(r.transcript, 6000),
      source_provider_key: opts.providerKey,
      license_note: deps.cleanNullableStr(opts.licenseNote, 400),
      is_living: living,
      is_private: false,
      is_public: true,
      dedupe_hash: dedupeHash,
      created_by: opts.userId,
    };

    let inserted = await supabase.from('historical_records').insert(recPayload).select('id').single();
    if (inserted.error && deps.isMissingColumnError(inserted.error)) {
      delete recPayload.source_provider_key;
      delete recPayload.license_note;
      inserted = await supabase.from('historical_records').insert(recPayload).select('id').single();
      if (inserted.error && deps.isMissingColumnError(inserted.error)) {
        delete recPayload.collection_category;
        inserted = await supabase.from('historical_records').insert(recPayload).select('id').single();
      }
    }

    if (inserted.error || !inserted.data?.id) {
      skipped++;
      if (errors.length < 25) {
        errors.push({
          rowIndex: idx + 1,
          name: fullName,
          message: inserted.error?.message || 'Insert failed',
        });
      }
      continue;
    }

    imported++;
    const newId = inserted.data.id as string;

    await supabase.from('source_citations').insert({
      record_id: newId,
      collection_id: opts.collectionId,
      citation_text: `${recPayload.source_title} (${opts.licenseNote.slice(0, 140)})`,
      source_title: String(recPayload.source_title || opts.sourceLabel),
      source_url: recPayload.source_url as string | null,
      reference_code: recPayload.reference_code as string | null,
      confidence: 'secondary',
      accessed_at: new Date().toISOString().slice(0, 10),
      created_by: opts.userId,
    });

    if (r.mediaUrl && deps.cleanSafeUrl(r.mediaUrl)) {
      await supabase.from('historical_media').upsert({
        record_id: newId,
        media_type: r.mediaType || 'document',
        file_url: deps.cleanSafeUrl(r.mediaUrl),
        caption: deps.cleanNullableStr(r.sourceTitle, 400),
        rights_statement: deps.cleanNullableStr(r.mediaRights || opts.licenseNote, 240),
      });
    }

    if (existingDup.data?.id) {
      duplicates++;
      await supabase.from('record_duplicates').insert({
        primary_record_id: existingDup.data.id,
        duplicate_record_id: newId,
        dedupe_hash: dedupeHash,
        reason: `Matching ${opts.sourceLabel} archive record.`,
        confidence: 0.9,
        status: 'pending',
      });
    }
  }

  return { imported, duplicates, skipped, errors };
}

async function runConnectorWorker(
  supabase: SupabaseClient,
  jobId: string,
  config: {
    providerKey: string;
    queryTerm: string;
    startPage: number;
    maxPages: number;
    initialCursor: string | null;
    sourceCategory: WorldwideSourceCategory | null;
    collectionId: string | null;
    userId: string;
  },
  deps: ConnectorRouteDeps
): Promise<void> {
  const def = SOURCE_DEF_MAP.get(config.providerKey);
  if (!def) return;

  const state = { pauseRequested: false, running: true };
  activeJobWorkers.set(jobId, state);

  let currentPage = config.startPage;
  let cursor = config.initialCursor;
  let hadError = false;
  let lastErrorMsg = '';

  const { data: existingJob } = await supabase.from('import_jobs').select('*').eq('id', jobId).maybeSingle();
  let totalImported = Number(existingJob?.imported_rows || 0);
  let totalDuplicates = Number(existingJob?.duplicate_rows || 0);
  let totalSkipped = Number(existingJob?.skipped_rows || 0);
  let totalRows = Number(existingJob?.total_rows || 0);
  const accErrors: Array<{ rowIndex: number; name: string; message: string }> = Array.isArray(existingJob?.error_details)
    ? [...existingJob.error_details]
    : [];

  try {
    for (; currentPage <= config.maxPages; currentPage++) {
      // Check in-memory and DB pause signal before fetching next page
      const dbPauseCheck = await supabase.from('import_jobs').select('pause_requested').eq('id', jobId).maybeSingle();
      if (state.pauseRequested || dbPauseCheck.data?.pause_requested) {
        await supabase
          .from('import_jobs')
          .update({
            status: 'paused',
            current_page: currentPage,
            next_cursor: cursor,
            pause_requested: false,
            last_checkpoint_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', jobId);
        return;
      }

      let pageResult: ConnectorPageFetchResult;
      try {
        pageResult = await fetchConnectorPage(
          config.providerKey,
          config.queryTerm,
          currentPage,
          cursor,
          config.sourceCategory,
          deps
        );
      } catch (fetchErr) {
        hadError = true;
        lastErrorMsg = fetchErr instanceof Error ? fetchErr.message : 'External source page fetch failed.';
        accErrors.push({ rowIndex: currentPage, name: `Page ${currentPage}`, message: lastErrorMsg });
        break;
      }

      totalRows += pageResult.items.length;

      if (pageResult.items.length > 0) {
        const batchStats = await insertNormalizedBatch(
          supabase,
          pageResult.items,
          {
            providerKey: config.providerKey,
            sourceLabel: def.displayName,
            licenseNote: def.termsAndLicensing,
            collectionId: config.collectionId,
            userId: config.userId,
          },
          deps
        );
        totalImported += batchStats.imported;
        totalDuplicates += batchStats.duplicates;
        totalSkipped += batchStats.skipped;
        accErrors.push(...batchStats.errors);
      }

      cursor = pageResult.nextCursor;
      const pct = !pageResult.hasMore || currentPage >= config.maxPages
        ? 100
        : Math.min(95, Math.round((currentPage / config.maxPages) * 100));

      await supabase
        .from('import_jobs')
        .update({
          total_rows: totalRows,
          imported_rows: totalImported,
          duplicate_rows: totalDuplicates,
          skipped_rows: totalSkipped,
          current_page: pageResult.hasMore ? currentPage + 1 : currentPage,
          next_cursor: cursor,
          progress_pct: pct,
          last_checkpoint_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          error_details: accErrors.slice(0, 60),
        })
        .eq('id', jobId);

      if (!pageResult.hasMore || pageResult.items.length === 0) {
        break;
      }
    }

    const finalStatus = hadError
      ? totalImported > 0
        ? 'partial'
        : 'failed'
      : totalSkipped > 0 && totalImported === 0
        ? 'failed'
        : 'completed';

    await supabase
      .from('import_jobs')
      .update({
        status: finalStatus,
        progress_pct: hadError ? Math.min(99, Math.round((currentPage / config.maxPages) * 100)) : 100,
        error_message: hadError ? lastErrorMsg : null,
        error_details: accErrors.slice(0, 60),
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', jobId);

    // Refresh provider imported count & sync status
    const provCountRes = await supabase
      .from('historical_records')
      .select('id', { count: 'exact', head: true })
      .eq('source_provider_key', config.providerKey);

    await supabase
      .from('api_integrations')
      .update({
        last_synced_at: new Date().toISOString(),
        last_status: hadError
          ? `Error: ${lastErrorMsg.slice(0, 120)}`
          : `Imported ${totalImported} record(s) (${currentPage} page${currentPage === 1 ? '' : 's'})`,
        connection_status: hadError ? 'error' : 'ready',
        records_imported: provCountRes.count ?? totalImported,
      })
      .eq('provider_key', config.providerKey);

    if (config.collectionId && totalImported > 0) {
      const colCount = await supabase
        .from('historical_records')
        .select('id', { count: 'exact', head: true })
        .eq('collection_id', config.collectionId);
      await supabase
        .from('historical_collections')
        .update({ record_count: colCount.count ?? 0, updated_at: new Date().toISOString() })
        .eq('id', config.collectionId);
    }
  } finally {
    activeJobWorkers.delete(jobId);
  }
}

async function runBulkDatasetDownloadWorker(
  supabase: SupabaseClient,
  jobId: string,
  config: {
    datasetUrl: string;
    sourceName: string;
    sourceCategory: WorldwideSourceCategory;
    collectionId: string | null;
    startBatchIndex: number;
    userId: string;
  },
  deps: ConnectorRouteDeps
): Promise<void> {
  const state = { pauseRequested: false, running: true };
  activeJobWorkers.set(jobId, state);

  try {
    const res = await fetchWithTimeout(config.datasetUrl, 20000);
    if (!res.ok) throw new Error(`Bulk dataset host responded with HTTP ${res.status}.`);
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (contentLength > 2_500_000) {
      throw new Error('Dataset exceeds 2.5 MB server download limit. Download locally and split via CSV/JSON importer.');
    }
    const text = await res.text();
    if (text.length > 2_500_000) {
      throw new Error('Dataset text exceeds 2.5 MB limit.');
    }

    const catMeta = SOURCE_CAT_BY_ID.get(config.sourceCategory) || SOURCE_CAT_BY_ID.get('international_archives')!;
    const parsedItems: NormalizedFetchedRecord[] = [];
    const trimmed = text.trim();

    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const json = JSON.parse(trimmed);
      const rows = Array.isArray(json)
        ? json
        : Array.isArray((json as { records?: unknown[] }).records)
          ? (json as { records: unknown[] }).records
          : Array.isArray((json as { docs?: unknown[] }).docs)
            ? (json as { docs: unknown[] }).docs
            : Array.isArray((json as { items?: unknown[] }).items)
              ? (json as { items: unknown[] }).items
              : [];
      for (const obj of rows.slice(0, 1500)) {
        if (!obj || typeof obj !== 'object') continue;
        const r = obj as Record<string, unknown>;
        const fullName = deps.cleanStr(r.fullName || r.full_name || r.name || r.title || `${r.firstName || ''} ${r.lastName || ''}`, 180);
        if (!fullName) continue;
        parsedItems.push({
          moduleType: String(r.moduleType || catMeta.defaultModule),
          collectionCategory: catMeta.collectionCategory,
          fullName,
          eventDate: deps.cleanNullableStr(r.eventDate || r.date || r.birthDate, 60),
          eventYear: extractYear((r.eventYear || r.year || r.eventDate || r.birthDate) as string | number),
          eventLocation: deps.cleanNullableStr(r.eventLocation || r.location || r.place, 180),
          country: deps.cleanNullableStr(r.country, 100),
          referenceCode: deps.cleanNullableStr(r.referenceCode || r.id, 120),
          sourceTitle: deps.cleanNullableStr(r.sourceTitle, 200) || config.sourceName,
          sourceUrl: deps.cleanSafeUrl(r.sourceUrl || r.url) || config.datasetUrl,
          transcript: deps.cleanNullableStr(r.transcript || r.description || r.notes, 2000),
        });
      }
    } else {
      const csv = parseSimpleCsv(trimmed);
      if (csv.length < 2) throw new Error('Downloaded file did not contain JSON array or CSV table rows.');
      const headers = csv[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_]/g, ''));
      const pick = (row: string[], keys: string[]): string => {
        for (const k of keys) {
          const idx = headers.indexOf(k.toLowerCase().replace(/[^a-z0-9_]/g, ''));
          if (idx >= 0 && row[idx]?.trim()) return row[idx].trim();
        }
        return '';
      };
      for (const r of csv.slice(1, 1501)) {
        const fullName = pick(r, ['fullName', 'full_name', 'name', 'title']) || `${pick(r, ['firstName', 'first'])} ${pick(r, ['lastName', 'surname', 'last'])}`.trim();
        if (!fullName) continue;
        parsedItems.push({
          moduleType: pick(r, ['moduleType', 'module']) || catMeta.defaultModule,
          collectionCategory: catMeta.collectionCategory,
          fullName: deps.cleanStr(fullName, 180),
          eventDate: deps.cleanNullableStr(pick(r, ['eventDate', 'date', 'birthDate']), 60),
          eventYear: extractYear(pick(r, ['eventYear', 'year', 'eventDate', 'birthDate'])),
          eventLocation: deps.cleanNullableStr(pick(r, ['eventLocation', 'location', 'place']), 180),
          country: deps.cleanNullableStr(pick(r, ['country']), 100),
          referenceCode: deps.cleanNullableStr(pick(r, ['referenceCode', 'id', 'reference']), 120),
          sourceTitle: deps.cleanNullableStr(pick(r, ['sourceTitle', 'source']), 200) || config.sourceName,
          sourceUrl: deps.cleanSafeUrl(pick(r, ['sourceUrl', 'url'])) || config.datasetUrl,
          transcript: deps.cleanNullableStr(pick(r, ['transcript', 'notes', 'description']), 2000),
        });
      }
    }

    if (parsedItems.length === 0) throw new Error('No historical rows found in downloaded dataset.');

    const BATCH = 50;
    const totalBatches = Math.ceil(parsedItems.length / BATCH);
    const { data: existingJob } = await supabase.from('import_jobs').select('*').eq('id', jobId).maybeSingle();
    let totalImported = Number(existingJob?.imported_rows || 0);
    let totalDups = Number(existingJob?.duplicate_rows || 0);
    let totalSkipped = Number(existingJob?.skipped_rows || 0);
    const accErrors: Array<{ rowIndex: number; name: string; message: string }> = Array.isArray(existingJob?.error_details)
      ? [...existingJob.error_details]
      : [];

    for (let b = config.startBatchIndex; b < totalBatches; b++) {
      const dbPauseCheck = await supabase.from('import_jobs').select('pause_requested').eq('id', jobId).maybeSingle();
      if (state.pauseRequested || dbPauseCheck.data?.pause_requested) {
        await supabase
          .from('import_jobs')
          .update({
            status: 'paused',
            current_page: b + 1,
            max_pages: totalBatches,
            total_rows: parsedItems.length,
            pause_requested: false,
            last_checkpoint_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq('id', jobId);
        return;
      }

      const slice = parsedItems.slice(b * BATCH, (b + 1) * BATCH);
      const stats = await insertNormalizedBatch(
        supabase,
        slice,
        {
          providerKey: 'authorized_bulk_download',
          sourceLabel: config.sourceName,
          licenseNote: `Authorized public bulk dataset download from ${new URL(config.datasetUrl).hostname}`,
          collectionId: config.collectionId,
          userId: config.userId,
        },
        deps
      );
      totalImported += stats.imported;
      totalDups += stats.duplicates;
      totalSkipped += stats.skipped;
      accErrors.push(...stats.errors);

      await supabase
        .from('import_jobs')
        .update({
          total_rows: parsedItems.length,
          imported_rows: totalImported,
          duplicate_rows: totalDups,
          skipped_rows: totalSkipped,
          current_page: b + 1,
          max_pages: totalBatches,
          progress_pct: Math.round(((b + 1) / totalBatches) * 100),
          last_checkpoint_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          error_details: accErrors.slice(0, 60),
        })
        .eq('id', jobId);
    }

    await supabase
      .from('import_jobs')
      .update({
        status: totalSkipped > 0 && totalImported === 0 ? 'failed' : 'completed',
        progress_pct: 100,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', jobId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Bulk dataset download failed.';
    await supabase
      .from('import_jobs')
      .update({
        status: 'failed',
        error_message: msg,
        completed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', jobId);
  } finally {
    activeJobWorkers.delete(jobId);
  }
}

export function registerSourceConnectorRoutes(app: Express, deps: ConnectorRouteDeps): void {
  // 1. Source Directory Endpoint
  app.get('/api/historical-db/sources', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [intRes, recRes, jobsRes] = await Promise.all([
        supabase.from('api_integrations').select('*'),
        supabase.from('historical_records').select('source_provider_key').not('source_provider_key', 'is', null).limit(2000),
        supabase.from('import_jobs').select('*').order('started_at', { ascending: false }).limit(40),
      ]);

      const dbByKey = new Map<string, Record<string, unknown>>();
      for (const row of intRes.data || []) {
        const k = String((row as { provider_key?: string }).provider_key || '');
        if (k) dbByKey.set(k, row as Record<string, unknown>);
      }

      const liveCountByProvider = new Map<string, number>();
      if (!recRes.error && Array.isArray(recRes.data)) {
        for (const row of recRes.data as Array<{ source_provider_key?: string | null }>) {
          const k = row.source_provider_key;
          if (k) liveCountByProvider.set(k, (liveCountByProvider.get(k) || 0) + 1);
        }
      }

      const sources = CANONICAL_SOURCES.map((def) => {
        const row = dbByKey.get(def.providerKey);
        const hasApiKey = def.authEnvVar ? Boolean((process.env[def.authEnvVar] || '').trim()) : true;
        const enabled = row ? row.enabled !== false : true;
        let connectionStatus: 'connected' | 'requires_key' | 'requires_approval' | 'disabled' | 'error' = 'connected';
        if (!enabled) {
          connectionStatus = 'disabled';
        } else if (def.authEnvVar && !hasApiKey) {
          connectionStatus = def.requiresApproval ? 'requires_approval' : 'requires_key';
        } else if (row?.connection_status === 'error') {
          connectionStatus = 'error';
        }

        const dbCount = Number(row?.records_imported ?? 0);
        const liveCount = liveCountByProvider.get(def.providerKey) ?? 0;

        return {
          providerKey: def.providerKey,
          displayName: def.displayName,
          baseUrl: def.baseUrl,
          country: String(row?.country || def.country),
          region: String(row?.region || def.region),
          worldRegion: (row?.world_region as string | null) || null,
          institutionType: (row?.institution_type as string | null) || null,
          recordCategories: Array.isArray(row?.record_categories) && row.record_categories.length > 0
            ? (row.record_categories as WorldwideSourceCategory[])
            : def.recordCategories,
          accessMethod: String(row?.access_method || def.accessMethod),
          authEnvVar: def.authEnvVar,
          hasApiKey,
          requiresApproval: def.requiresApproval,
          enabled,
          connectionStatus,
          lastSyncedAt: (row?.last_synced_at as string | null) || null,
          lastStatus: (row?.last_status as string | null) || null,
          recordsImported: Math.max(dbCount, liveCount),
          termsAndLicensing: String(row?.terms_and_licensing || def.termsAndLicensing),
          documentationUrl: String(row?.documentation_url || def.documentationUrl),
          supportsPagination: def.supportsPagination,
          supportsBulkDownload: def.supportsBulkDownload,
          supportsLiveConnector: true,
          isCustom: false,
          notes: String(row?.notes || def.notes),
        };
      });

      // Append any custom or catalog sources stored in api_integrations not already in CANONICAL_SOURCES
      for (const [key, row] of dbByKey.entries()) {
        if (SOURCE_DEF_MAP.has(key)) continue;
        const authVar = typeof row.auth_env_var === 'string' && row.auth_env_var.trim() ? row.auth_env_var.trim() : null;
        const hasApiKey = authVar ? Boolean((process.env[authVar] || '').trim()) : true;
        const enabled = row.enabled !== false;
        let connectionStatus: 'connected' | 'requires_key' | 'requires_approval' | 'disabled' | 'error' = 'connected';
        if (!enabled) connectionStatus = 'disabled';
        else if (authVar && !hasApiKey) connectionStatus = 'requires_key';
        else if (row.connection_status === 'error') connectionStatus = 'error';

        const dbCount = Number(row.records_imported ?? 0);
        const liveCount = liveCountByProvider.get(key) ?? 0;

        sources.push({
          providerKey: key,
          displayName: String(row.display_name || key),
          baseUrl: String(row.base_url || ''),
          country: String(row.country || 'International'),
          region: String(row.region || 'Global'),
          worldRegion: (row.world_region as string | null) || null,
          institutionType: (row.institution_type as string | null) || null,
          recordCategories: Array.isArray(row.record_categories) && row.record_categories.length > 0
            ? (row.record_categories as WorldwideSourceCategory[])
            : ['international_archives'],
          accessMethod: String(row.access_method || 'open_dataset'),
          authEnvVar: authVar,
          hasApiKey,
          requiresApproval: false,
          enabled,
          connectionStatus,
          lastSyncedAt: (row.last_synced_at as string | null) || null,
          lastStatus: (row.last_status as string | null) || null,
          recordsImported: Math.max(dbCount, liveCount),
          termsAndLicensing: String(row.terms_and_licensing || 'Public / Authorized Archive'),
          documentationUrl: String(row.documentation_url || row.base_url || ''),
          supportsPagination: Boolean(row.supports_pagination),
          supportsBulkDownload: Boolean(row.supports_bulk_download),
          supportsLiveConnector: false,
          isCustom: Boolean(row.is_custom),
          notes: String(row.notes || ''),
        });
      }

      const activeJobs = (jobsRes.data || []).map((j: Record<string, unknown>) => ({
        ...j,
        workerActive: activeJobWorkers.has(String(j.id)),
      }));

      return res.json({
        categories: WORLDWIDE_SOURCE_CATEGORIES,
        sources,
        jobs: activeJobs,
      });
    } catch (err) {
      console.error('Sources directory error:', err);
      return res.status(500).json({ error: 'Failed to load Historical Record Sources directory.' });
    }
  });

  // 2. Test Live Connection for a Specific Historical Source (supports built-in & custom catalog sources)
  app.post('/api/historical-db/sources/:providerKey/test', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const providerKey = deps.cleanStr(req.params.providerKey, 60);
    const def = SOURCE_DEF_MAP.get(providerKey);

    if (!def) {
      const { data: row } = await supabase
        .from('api_integrations')
        .select('*')
        .eq('provider_key', providerKey)
        .maybeSingle();
      if (!row) return res.status(404).json({ error: 'Unknown historical archive source.' });

      const authVar = typeof row.auth_env_var === 'string' && row.auth_env_var.trim() ? row.auth_env_var.trim() : null;
      if (authVar && !(process.env[authVar] || '').trim()) {
        return res.json({
          ok: false,
          connected: false,
          connectionStatus: 'requires_key',
          requiresSecret: authVar,
          message: `${row.display_name} requires server secret ${authVar} in Settings > Secrets.`,
        });
      }

      const targetUrl = deps.cleanSafeUrl(row.base_url);
      if (!targetUrl) {
        return res.status(400).json({ ok: false, connected: false, message: 'Source has an invalid URL.' });
      }
      const parsed = new URL(targetUrl);
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol !== 'https:' || host === 'localhost' || net.isIP(host) !== 0 || BLOCKED_PROPRIETARY_DOMAINS.some((b) => host === b || host.endsWith(`.${b}`))) {
        return res.status(400).json({ ok: false, connected: false, message: 'Source endpoint violates security policy.' });
      }

      const startedAt = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        let probe = await fetch(parsed.toString(), { method: 'HEAD', headers: ARCHIVE_HEADERS, signal: ctrl.signal });
        if (probe.status === 405 || probe.status === 403) {
          probe = await fetch(parsed.toString(), { method: 'GET', headers: ARCHIVE_HEADERS, signal: ctrl.signal });
        }
        const latencyMs = Date.now() - startedAt;
        const ok = probe.status < 400;
        const msg = ok
          ? `HTTPS endpoint reachable (HTTP ${probe.status} in ${latencyMs}ms).`
          : `Endpoint returned HTTP ${probe.status}.`;
        await supabase
          .from('api_integrations')
          .update({ connection_status: ok ? 'ready' : 'error', last_status: msg.slice(0, 140) })
          .eq('provider_key', providerKey);
        return res.json({ ok, connected: ok, connectionStatus: ok ? 'connected' : 'error', latencyMs, message: msg });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Endpoint probe failed.';
        await supabase
          .from('api_integrations')
          .update({ connection_status: 'error', last_status: `Probe failed: ${msg.slice(0, 120)}` })
          .eq('provider_key', providerKey);
        return res.json({ ok: false, connected: false, connectionStatus: 'error', latencyMs: Date.now() - startedAt, message: msg });
      } finally {
        clearTimeout(timer);
      }
    }

    const apiKey = def.authEnvVar ? (process.env[def.authEnvVar] || '').trim() : '';
    if (def.authEnvVar && !apiKey) {
      const msg = `${def.displayName} requires server secret ${def.authEnvVar}. Configure it in AI Studio Settings > Secrets.`;
      return res.json({
        ok: false,
        connected: false,
        connectionStatus: def.requiresApproval ? 'requires_approval' : 'requires_key',
        requiresSecret: def.authEnvVar,
        message: msg,
      });
    }

    const startedAt = Date.now();
    try {
      const page = await fetchConnectorPage(providerKey, def.sampleTestQuery, 1, null, def.recordCategories[0], deps);
      const latencyMs = Date.now() - startedAt;
      const msg = `Live HTTP connection verified (${page.items.length} sample item${page.items.length === 1 ? '' : 's'} returned in ${latencyMs}ms).`;

      await supabase
        .from('api_integrations')
        .update({ connection_status: 'ready', last_status: msg })
        .eq('provider_key', providerKey);

      return res.json({
        ok: true,
        connected: true,
        connectionStatus: 'connected',
        latencyMs,
        sampleCount: page.items.length,
        message: msg,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Live connection probe failed.';
      await supabase
        .from('api_integrations')
        .update({ connection_status: 'error', last_status: `Probe failed: ${msg.slice(0, 120)}` })
        .eq('provider_key', providerKey);

      return res.json({
        ok: false,
        connected: false,
        connectionStatus: 'error',
        latencyMs: Date.now() - startedAt,
        message: msg,
      });
    }
  });

  // 3. Start Paginated Background Import from an Official Source Connector
  app.post('/api/historical-db/sources/:providerKey/import', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const providerKey = deps.cleanStr(req.params.providerKey, 50);
    const def = SOURCE_DEF_MAP.get(providerKey);
    if (!def) return res.status(404).json({ error: 'Unsupported source provider.' });

    const queryTerm = deps.cleanStr(req.body?.query, 120);
    if (!queryTerm) return res.status(400).json({ error: 'Enter a search query (name, town, keyword) to import.' });

    const maxPages = Math.min(10, Math.max(1, Number(req.body?.maxPages ?? 3) || 3));
    const collectionId = deps.isUuid(req.body?.collectionId) ? String(req.body.collectionId) : null;
    const rawCat = deps.cleanStr(req.body?.sourceCategory, 40) as WorldwideSourceCategory;
    const sourceCategory: WorldwideSourceCategory = SOURCE_CAT_BY_ID.has(rawCat)
      ? rawCat
      : def.recordCategories[0];

    const { data: intRow } = await supabase
      .from('api_integrations')
      .select('enabled')
      .eq('provider_key', providerKey)
      .maybeSingle();
    if (intRow && intRow.enabled === false) {
      return res.status(400).json({ error: `${def.displayName} is currently disabled.` });
    }

    const apiKey = def.authEnvVar ? (process.env[def.authEnvVar] || '').trim() : '';
    if (def.authEnvVar && !apiKey) {
      return res.status(400).json({
        error: `${def.displayName} requires server secret ${def.authEnvVar} in AI Studio Settings > Secrets.`,
        requiresSecret: def.authEnvVar,
      });
    }

    const catMeta = SOURCE_CAT_BY_ID.get(sourceCategory)!;
    const jobPayload: Record<string, unknown> = {
      collection_id: collectionId,
      collection_category: catMeta.collectionCategory,
      provider_key: providerKey,
      source_format: 'api',
      source_name: `${def.displayName}: "${queryTerm}"`,
      source_url: def.baseUrl,
      status: 'running',
      current_page: 1,
      max_pages: maxPages,
      progress_pct: 5,
      query_params: { queryTerm, sourceCategory, collectionId },
      source_terms: def.termsAndLicensing,
      started_by: user.email || user.uid,
    };

    let jobRes = await supabase.from('import_jobs').insert(jobPayload).select('*').single();
    if (jobRes.error && deps.isMissingColumnError(jobRes.error)) {
      const legacy: Record<string, unknown> = {
        collection_id: collectionId,
        source_format: 'api',
        source_name: `${def.displayName}: "${queryTerm}"`,
        source_url: def.baseUrl,
        status: 'running',
        started_by: user.email || user.uid,
      };
      jobRes = await supabase.from('import_jobs').insert(legacy).select('*').single();
    }

    if (jobRes.error || !jobRes.data?.id) {
      return res.status(500).json({ error: 'Unable to initialize background import job.' });
    }

    const jobId = String(jobRes.data.id);
    await deps.writeAuditLog(supabase, user, 'start_source_connector_job', 'import_jobs', jobId, {
      providerKey,
      queryTerm,
      maxPages,
      sourceCategory,
    });

    setImmediate(() => {
      void runConnectorWorker(
        supabase,
        jobId,
        {
          providerKey,
          queryTerm,
          startPage: 1,
          maxPages,
          initialCursor: null,
          sourceCategory,
          collectionId,
          userId: user.uid,
        },
        deps
      );
    });

    return res.status(202).json({
      job: jobRes.data,
      message: `Started background import from ${def.displayName} (up to ${maxPages} pages).`,
    });
  });

  // 4. Authorized Bulk Dataset Download (allowlisted open archives only, background chunked worker)
  app.post('/api/historical-db/sources/bulk-download', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const rawUrl = deps.cleanStr(req.body?.datasetUrl, 500);
    const urlCheck = isAllowedPublicBulkUrl(rawUrl);
    if (!urlCheck.ok) {
      return res.status(400).json({ error: urlCheck.error });
    }

    const sourceName = deps.cleanStr(req.body?.sourceName, 200) || `Open Dataset (${urlCheck.url.hostname})`;
    const rawCat = deps.cleanStr(req.body?.sourceCategory, 40) as WorldwideSourceCategory;
    const sourceCategory: WorldwideSourceCategory = SOURCE_CAT_BY_ID.has(rawCat) ? rawCat : 'international_archives';
    const collectionId = deps.isUuid(req.body?.collectionId) ? String(req.body.collectionId) : null;
    const catMeta = SOURCE_CAT_BY_ID.get(sourceCategory)!;

    const jobPayload: Record<string, unknown> = {
      collection_id: collectionId,
      collection_category: catMeta.collectionCategory,
      provider_key: 'authorized_bulk_download',
      source_format: rawUrl.toLowerCase().includes('.csv') ? 'csv' : 'json',
      source_name: sourceName,
      source_url: urlCheck.url.toString(),
      status: 'running',
      current_page: 1,
      max_pages: 1,
      progress_pct: 5,
      query_params: { datasetUrl: urlCheck.url.toString(), sourceName, sourceCategory, collectionId },
      source_terms: `Authorized open archive dataset download from ${urlCheck.url.hostname}`,
      started_by: user.email || user.uid,
    };

    let jobRes = await supabase.from('import_jobs').insert(jobPayload).select('*').single();
    if (jobRes.error && deps.isMissingColumnError(jobRes.error)) {
      jobRes = await supabase
        .from('import_jobs')
        .insert({
          collection_id: collectionId,
          source_format: jobPayload.source_format,
          source_name: sourceName,
          source_url: urlCheck.url.toString(),
          status: 'running',
          started_by: user.email || user.uid,
        })
        .select('*')
        .single();
    }

    if (jobRes.error || !jobRes.data?.id) {
      return res.status(500).json({ error: 'Unable to initialize bulk download job.' });
    }

    const jobId = String(jobRes.data.id);
    await deps.writeAuditLog(supabase, user, 'start_bulk_download_job', 'import_jobs', jobId, {
      datasetUrl: urlCheck.url.toString(),
      sourceCategory,
    });

    setImmediate(() => {
      void runBulkDatasetDownloadWorker(
        supabase,
        jobId,
        {
          datasetUrl: urlCheck.url.toString(),
          sourceName,
          sourceCategory,
          collectionId,
          startBatchIndex: 0,
          userId: user.uid,
        },
        deps
      );
    });

    return res.status(202).json({
      job: jobRes.data,
      message: `Started authorized bulk download from ${urlCheck.url.hostname}.`,
    });
  });

  // 5. Pause Background Job
  app.post('/api/historical-db/import-jobs/:id/pause', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid job id.' });
    const { supabase } = ctx;

    const jobId = String(req.params.id);
    const worker = activeJobWorkers.get(jobId);
    if (worker) {
      worker.pauseRequested = true;
    }

    await supabase
      .from('import_jobs')
      .update({
        pause_requested: true,
        status: worker ? 'running' : 'paused',
        updated_at: new Date().toISOString(),
      })
      .eq('id', jobId);

    return res.json({ ok: true, pauseRequested: true });
  });

  // 6. Resume Paused Job from Saved Page/Cursor Checkpoint
  app.post('/api/historical-db/import-jobs/:id/resume', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid job id.' });
    const { supabase, user } = ctx;

    const jobId = String(req.params.id);
    if (activeJobWorkers.has(jobId)) {
      return res.status(409).json({ error: 'Job worker is already running.' });
    }

    const { data: job } = await supabase.from('import_jobs').select('*').eq('id', jobId).maybeSingle();
    if (!job) return res.status(404).json({ error: 'Import job not found.' });
    if (job.status !== 'paused') {
      return res.status(400).json({ error: `Only paused jobs can be resumed (current status: ${job.status}).` });
    }

    const qp = (job.query_params || {}) as Record<string, unknown>;
    const providerKey = String(job.provider_key || '');

    await supabase
      .from('import_jobs')
      .update({ status: 'running', pause_requested: false, updated_at: new Date().toISOString() })
      .eq('id', jobId);

    if (providerKey === 'authorized_bulk_download' && typeof qp.datasetUrl === 'string') {
      setImmediate(() => {
        void runBulkDatasetDownloadWorker(
          supabase,
          jobId,
          {
            datasetUrl: String(qp.datasetUrl),
            sourceName: String(qp.sourceName || job.source_name),
            sourceCategory: (qp.sourceCategory as WorldwideSourceCategory) || 'international_archives',
            collectionId: (job.collection_id as string | null) || null,
            startBatchIndex: Math.max(0, Number(job.current_page || 1) - 1),
            userId: user.uid,
          },
          deps
        );
      });
    } else if (SOURCE_DEF_MAP.has(providerKey) && typeof qp.queryTerm === 'string') {
      setImmediate(() => {
        void runConnectorWorker(
          supabase,
          jobId,
          {
            providerKey,
            queryTerm: String(qp.queryTerm),
            startPage: Math.max(1, Number(job.current_page || 1)),
            maxPages: Math.max(1, Number(job.max_pages || 3)),
            initialCursor: (job.next_cursor as string | null) || null,
            sourceCategory: (qp.sourceCategory as WorldwideSourceCategory | null) || null,
            collectionId: (job.collection_id as string | null) || null,
            userId: user.uid,
          },
          deps
        );
      });
    } else {
      return res.status(400).json({ error: 'Job lacks resumable checkpoint parameters.' });
    }

    return res.json({ ok: true, message: 'Resumed import job from checkpoint.' });
  });

  // 7. Retry Failed or Partial Connector Job
  app.post('/api/historical-db/import-jobs/:id/retry', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid job id.' });
    const { supabase, user } = ctx;

    const jobId = String(req.params.id);
    if (activeJobWorkers.has(jobId)) {
      return res.status(409).json({ error: 'Job worker is already running.' });
    }

    const { data: job } = await supabase.from('import_jobs').select('*').eq('id', jobId).maybeSingle();
    if (!job) return res.status(404).json({ error: 'Import job not found.' });
    if (!['failed', 'partial', 'paused'].includes(String(job.status))) {
      return res.status(400).json({ error: 'Only failed, partial, or paused connector jobs can be retried.' });
    }

    const qp = (job.query_params || {}) as Record<string, unknown>;
    const providerKey = String(job.provider_key || '');

    await supabase
      .from('import_jobs')
      .update({
        status: 'running',
        pause_requested: false,
        retry_count: Number(job.retry_count || 0) + 1,
        error_message: null,
        completed_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', jobId);

    if (providerKey === 'authorized_bulk_download' && typeof qp.datasetUrl === 'string') {
      setImmediate(() => {
        void runBulkDatasetDownloadWorker(
          supabase,
          jobId,
          {
            datasetUrl: String(qp.datasetUrl),
            sourceName: String(qp.sourceName || job.source_name),
            sourceCategory: (qp.sourceCategory as WorldwideSourceCategory) || 'international_archives',
            collectionId: (job.collection_id as string | null) || null,
            startBatchIndex: Math.max(0, Number(job.current_page || 1) - 1),
            userId: user.uid,
          },
          deps
        );
      });
    } else if (SOURCE_DEF_MAP.has(providerKey) && typeof qp.queryTerm === 'string') {
      setImmediate(() => {
        void runConnectorWorker(
          supabase,
          jobId,
          {
            providerKey,
            queryTerm: String(qp.queryTerm),
            startPage: Math.max(1, Number(job.current_page || 1)),
            maxPages: Math.max(1, Number(job.max_pages || 3)),
            initialCursor: (job.next_cursor as string | null) || null,
            sourceCategory: (qp.sourceCategory as WorldwideSourceCategory | null) || null,
            collectionId: (job.collection_id as string | null) || null,
            userId: user.uid,
          },
          deps
        );
      });
    } else {
      return res.status(400).json({ error: 'Only external source connector or bulk download jobs support server-side retry.' });
    }

    return res.json({ ok: true, message: 'Retrying connector job from checkpoint.' });
  });

  // 8. Poll Active & Recent Jobs Status
  app.get('/api/historical-db/sources/jobs', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const { data, error } = await supabase
      .from('import_jobs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(35);

    if (error) return res.status(500).json({ error: 'Failed to load job status.' });

    const jobs = (data || []).map((j: Record<string, unknown>) => ({
      ...j,
      workerActive: activeJobWorkers.has(String(j.id)),
    }));
    return res.json({ jobs });
  });
}
