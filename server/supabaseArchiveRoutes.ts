import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express, Request, Response } from 'express';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const serverDir =
  typeof import.meta?.url === 'string' && import.meta.url
    ? path.dirname(fileURLToPath(import.meta.url))
    : process.cwd();
const firebaseConfigPath = [
  path.resolve(serverDir, '../firebase-applet-config.json'),
  path.resolve(serverDir, 'firebase-applet-config.json'),
  path.resolve(process.cwd(), 'firebase-applet-config.json'),
].find((p) => fs.existsSync(p));
const firebaseConfig = firebaseConfigPath
  ? JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf8'))
  : { projectId: process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || 'gen-lang-client-0606401110' };

import {
  compareRecordWithProfile,
  computeRecordDedupeHash,
  expandNameVariants,
  extractYear,
  isLikelyLiving,
  normalizeText,
  redactLivingRecord,
  scoreRecordMatch,
  soundex,
  type ProfileQueryInput,
  type RecordCandidateRow,
} from './genealogyMatching.ts';
import { registerSourceConnectorRoutes } from './sourceConnectorRoutes.ts';
import { registerMediaArchiveRoutes } from './mediaArchiveRoutes.ts';
import { registerInternationalRoutes } from './internationalRoutes.ts';
import { registerCommunityContributionRoutes } from './communityContributionRoutes.ts';
import { registerMasterAdminRoutes } from './masterAdminRoutes.ts';
import { registerPublicDiscoveryRoutes } from './publicDiscoveryRoutes.ts';
import { registerMembershipRoutes } from './membershipRoutes.ts';
import { registerDatabaseExpansionRoutes, type ApiLatencyTracker } from './databaseExpansionRoutes.ts';
import { registerPgConnectorRoutes } from './supabasePgConnector.ts';
import {
  extractInternationalNameVariants,
  normalizeInternationalDate,
  resolveHistoricalLocation,
  VALID_WORLD_REGION_SET,
  type WorldRegionId,
} from './internationalGenealogy.ts';

export type HistoricalModuleType =
  | 'ancestor'
  | 'vital'
  | 'census'
  | 'military'
  | 'immigration'
  | 'burial'
  | 'newspaper'
  | 'church'
  | 'land_probate'
  | 'media'
  | 'repository'
  | 'citation';

export const HISTORICAL_MODULES: Array<{
  id: HistoricalModuleType;
  label: string;
  shortLabel: string;
  description: string;
  detailTable: string | null;
}> = [
  {
    id: 'ancestor',
    label: 'Historical Ancestor Records',
    shortLabel: 'Ancestors',
    description: 'Indexed historical profiles, biographies, parents, spouses, and occupations.',
    detailTable: 'historical_ancestors',
  },
  {
    id: 'vital',
    label: 'Birth, Marriage & Death Records',
    shortLabel: 'Vital Records',
    description: 'Civil birth, marriage, divorce, and death certificates and registry extracts.',
    detailTable: 'vital_records',
  },
  {
    id: 'census',
    label: 'Federal, State & International Census',
    shortLabel: 'Census',
    description: 'Household schedules, enumeration districts, ages, relationships, and occupations.',
    detailTable: 'census_records',
  },
  {
    id: 'military',
    label: 'Military & Veteran Records',
    shortLabel: 'Military',
    description: 'Draft registrations, service numbers, regiments, conflicts, pensions, and awards.',
    detailTable: 'military_records',
  },
  {
    id: 'immigration',
    label: 'Immigration & Passenger Records',
    shortLabel: 'Immigration',
    description: 'Ship manifests, arrival/departure ports, destinations, and naturalizations.',
    detailTable: 'immigration_records',
  },
  {
    id: 'burial',
    label: 'Cemetery & Burial Records',
    shortLabel: 'Cemeteries',
    description: 'Burial plots, cemetery locations, headstone inscriptions, and veteran markers.',
    detailTable: 'burial_records',
  },
  {
    id: 'newspaper',
    label: 'Historical Newspapers & Obituaries',
    shortLabel: 'Newspapers',
    description: 'Digitized newspaper notices, obituaries, marriage announcements, and articles.',
    detailTable: 'newspaper_records',
  },
  {
    id: 'church',
    label: 'Church & Baptism Records',
    shortLabel: 'Church',
    description: 'Parish baptisms, christenings, confirmations, marriages, burials, and godparents.',
    detailTable: 'church_records',
  },
  {
    id: 'land_probate',
    label: 'Land Deeds, Wills & Probate',
    shortLabel: 'Land & Probate',
    description: 'Wills, estate inventories, land grants, deeds, court dockets, and tax lists.',
    detailTable: 'land_probate_records',
  },
  {
    id: 'media',
    label: 'Historical Photographs & Documents',
    shortLabel: 'Photos & Docs',
    description: 'Indexed archival photo scans, maps, letters, certificates, and rights metadata.',
    detailTable: 'historical_media',
  },
  {
    id: 'repository',
    label: 'County, State, National & International Archives',
    shortLabel: 'Repositories',
    description: 'Directory of county courthouses, state archives, national libraries, and global holdings.',
    detailTable: null,
  },
  {
    id: 'citation',
    label: 'Source Citations & Record References',
    shortLabel: 'Citations',
    description: 'Formatted citations, confidence tiers, call numbers, and original URLs.',
    detailTable: null,
  },
];

const VALID_MODULE_SET = new Set<HistoricalModuleType>(HISTORICAL_MODULES.map((m) => m.id));

export type CollectionCategory =
  | 'us_census'
  | 'birth_death'
  | 'marriage'
  | 'military'
  | 'immigration'
  | 'cemetery'
  | 'historical_newspapers'
  | 'church'
  | 'land_probate'
  | 'international';

export const COLLECTION_CATEGORIES: Array<{
  id: CollectionCategory;
  label: string;
  defaultModule: HistoricalModuleType;
}> = [
  { id: 'us_census', label: 'U.S. Census', defaultModule: 'census' },
  { id: 'birth_death', label: 'Birth and death records', defaultModule: 'vital' },
  { id: 'marriage', label: 'Marriage records', defaultModule: 'vital' },
  { id: 'military', label: 'Military records', defaultModule: 'military' },
  { id: 'immigration', label: 'Immigration records', defaultModule: 'immigration' },
  { id: 'cemetery', label: 'Cemetery records', defaultModule: 'burial' },
  { id: 'historical_newspapers', label: 'Historical newspapers', defaultModule: 'newspaper' },
  { id: 'church', label: 'Church records', defaultModule: 'church' },
  { id: 'land_probate', label: 'Land and probate records', defaultModule: 'land_probate' },
  { id: 'international', label: 'International genealogy records', defaultModule: 'ancestor' },
];

const VALID_CATEGORY_SET = new Set<CollectionCategory>(COLLECTION_CATEGORIES.map((c) => c.id));
const CATEGORY_TO_DEFAULT_MODULE = new Map<CollectionCategory, HistoricalModuleType>(
  COLLECTION_CATEGORIES.map((c) => [c.id, c.defaultModule])
);
const VALID_APPROVAL_STATUSES = new Set(['pending_review', 'approved', 'rejected']);

const VALID_REPO_LEVELS = new Set([
  'county',
  'state',
  'national',
  'international',
  'university',
  'church',
  'private',
  'other',
]);
const VALID_DUP_STATUSES = new Set(['pending', 'confirmed_duplicate', 'not_duplicate', 'merged']);

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

const ARCHIVE_FETCH_HEADERS = {
  'User-Agent': 'HeritageLedger/1.0 (https://ledgerheritage.online; archival-database)',
  Accept: 'application/json',
};

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

import dotenv from 'dotenv';

function getSupabaseConfig(): { url: string; serviceKey: string } | null {
  try {
    dotenv.config({ override: true });
  } catch {}
  let url = (process.env.SUPABASE_URL || '').trim();
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!url && process.env.DATABASE_URL) {
    try {
      const parsedDbUrl = new URL(process.env.DATABASE_URL);
      if (parsedDbUrl.hostname.includes('supabase.co')) {
        const parts = parsedDbUrl.hostname.split('.');
        if (parts.length >= 3 && parts[0].startsWith('db.')) {
          const projectRef = parts[0].replace('db.', '');
          url = `https://${projectRef}.supabase.co`;
        }
      }
    } catch {}
  }

  if (!url || (!serviceKey && !process.env.DATABASE_URL)) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  } catch {
    return null;
  }
  return { url, serviceKey: serviceKey || process.env.SUPABASE_PUBLISHABLE_KEY || 'public' };
}

function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  return createClient(cfg.url, cfg.serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function cleanStr(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .trim()
    .slice(0, maxLen);
}

function cleanNullableStr(val: unknown, maxLen: number): string | null {
  const s = cleanStr(val, maxLen);
  return s.length > 0 ? s : null;
}

function cleanFilterToken(val: unknown, maxLen = 80): string {
  // Strip PostgREST .or() delimiter characters so user input cannot break filter syntax
  return String(val ?? '')
    .replace(/[,()%*\\"'`;.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function cleanSafeUrl(val: unknown, maxLen = 500): string | null {
  const raw = cleanStr(val, maxLen);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.toString().slice(0, maxLen);
  } catch {
    return null;
  }
}

function cleanStrArray(val: unknown, maxItems = 25, maxLen = 100): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => cleanStr(item, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  if (typeof val === 'string' && val.trim()) {
    return val
      .split(/[;|,]/)
      .map((item) => cleanStr(item, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  return [];
}

function isUuid(val: unknown): boolean {
  return typeof val === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

function getEnvAdminEmails(): string[] {
  return (process.env.HISTORICAL_ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 20 ? token : null;
}

async function verifyFirebaseUser(req: Request): Promise<VerifiedUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const projectId = firebaseConfig.projectId;
  if (!projectId) return null;
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    const uid = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
    const emailVerified = payload.email_verified === true;
    if (!uid) return null;
    return { uid, email, emailVerified };
  } catch {
    return null;
  }
}

async function isAdminUser(supabase: SupabaseClient | null, user: VerifiedUser | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  const envAdmins = getEnvAdminEmails();
  if (user.email && envAdmins.includes(user.email)) {
    return true;
  }
  if (!supabase || !user.email) return false;
  try {
    const { data, error } = await supabase
      .from('admin_users')
      .select('id')
      .eq('email', user.email)
      .eq('active', true)
      .maybeSingle();
    if (error) return false;
    return Boolean(data?.id);
  } catch {
    return false;
  }
}

async function writeAuditLog(
  supabase: SupabaseClient,
  user: VerifiedUser,
  action: string,
  entityType: string,
  entityId: string | null,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  try {
    await supabase.from('audit_logs').insert({
      actor_uid: user.uid,
      actor_email: user.email,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata,
    });
  } catch {
    // Non-fatal audit logging failure
  }
}

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = err.code || '';
  const msg = (err.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

function isMissingColumnError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = err.code || '';
  const msg = (err.message || '').toLowerCase();
  return code === '42703' || code === 'PGRST204' || msg.includes('column') && msg.includes('does not exist');
}

function splitFullName(fullName: string): {
  firstName: string | null;
  middleName: string | null;
  surname: string | null;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, middleName: null, surname: null };
  if (parts.length === 1) return { firstName: parts[0], middleName: null, surname: parts[0] };
  if (parts.length === 2) return { firstName: parts[0], middleName: null, surname: parts[1] };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    surname: parts[parts.length - 1],
  };
}

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base || 'collection'}-${suffix}`;
}

async function fetchJsonWithTimeout(
  url: string,
  ms = 12000,
  extraHeaders: Record<string, string> = {}
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, {
      headers: { ...ARCHIVE_FETCH_HEADERS, ...extraHeaders },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Archive responded with HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

interface IncomingImportRecord {
  moduleType?: string;
  collectionCategory?: string;
  subtype?: string;
  fullName?: string;
  firstName?: string;
  middleName?: string;
  surname?: string;
  maidenName?: string;
  birthDate?: string;
  birthYear?: number | string | null;
  birthPlace?: string;
  deathDate?: string;
  deathYear?: number | string | null;
  deathPlace?: string;
  eventDate?: string;
  eventYear?: number | string | null;
  eventLocation?: string;
  country?: string;
  stateProvince?: string;
  county?: string;
  city?: string;
  worldRegion?: string;
  originalName?: string;
  originalLanguage?: string;
  calendarSystem?: string;
  originalDateText?: string;
  historicalJurisdiction?: string;
  modernCountry?: string;
  locationVariants?: string[] | string;
  familySummary?: string;
  relatedNames?: string[] | string;
  referenceCode?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  transcript?: string;
  isLiving?: boolean;
  isPrivate?: boolean;
  isPublic?: boolean;
  details?: Record<string, unknown>;
}

async function insertModuleDetails(
  supabase: SupabaseClient,
  recordId: string,
  moduleType: HistoricalModuleType,
  details: Record<string, unknown> = {},
  base: { eventYear: number | null; eventDate: string | null; fullName: string }
): Promise<void> {
  switch (moduleType) {
    case 'ancestor':
      await supabase.from('historical_ancestors').upsert({
        record_id: recordId,
        gender: ['male', 'female', 'other', 'unknown'].includes(String(details.gender || '').toLowerCase())
          ? String(details.gender).toLowerCase()
          : 'unknown',
        occupation: cleanNullableStr(details.occupation, 160),
        father_name: cleanNullableStr(details.fatherName, 160),
        mother_name: cleanNullableStr(details.motherName, 160),
        spouse_names: cleanStrArray(details.spouseNames, 15, 160),
        biography: cleanNullableStr(details.biography, 4000),
      });
      return;
    case 'vital': {
      const vtRaw = String(details.vitalType || 'birth').toLowerCase();
      const vitalType = ['birth', 'marriage', 'death', 'divorce', 'stillbirth'].includes(vtRaw) ? vtRaw : 'birth';
      await supabase.from('vital_records').upsert({
        record_id: recordId,
        vital_type: vitalType,
        certificate_number: cleanNullableStr(details.certificateNumber, 120),
        spouse_name: cleanNullableStr(details.spouseName, 160),
        father_name: cleanNullableStr(details.fatherName, 160),
        mother_name: cleanNullableStr(details.motherName, 160),
        mother_maiden_name: cleanNullableStr(details.motherMaidenName, 120),
        cause_of_death: cleanNullableStr(details.causeOfDeath, 240),
        informant: cleanNullableStr(details.informant, 160),
        registrar_district: cleanNullableStr(details.registrarDistrict, 160),
      });
      return;
    }
    case 'census': {
      const scopeRaw = String(details.censusScope || 'federal').toLowerCase();
      const censusScope = ['federal', 'state', 'territorial', 'international', 'special'].includes(scopeRaw)
        ? scopeRaw
        : 'federal';
      await supabase.from('census_records').upsert({
        record_id: recordId,
        census_scope: censusScope,
        census_year: extractYear(details.censusYear as string | number) ?? base.eventYear,
        household_id: cleanNullableStr(details.householdId, 80),
        enumeration_district: cleanNullableStr(details.enumerationDistrict, 80),
        sheet_or_page: cleanNullableStr(details.sheetOrPage, 60),
        line_number: cleanNullableStr(details.lineNumber, 40),
        head_of_household: cleanNullableStr(details.headOfHousehold, 160),
        relation_to_head: cleanNullableStr(details.relationToHead, 80),
        age_listed: cleanNullableStr(details.ageListed, 40),
        marital_status: cleanNullableStr(details.maritalStatus, 60),
        occupation: cleanNullableStr(details.occupation, 140),
        birthplace_listed: cleanNullableStr(details.birthplaceListed, 140),
        race_or_ethnicity: cleanNullableStr(details.raceOrEthnicity, 80),
      });
      return;
    }
    case 'military':
      await supabase.from('military_records').upsert({
        record_id: recordId,
        conflict_name: cleanNullableStr(details.conflictName, 120),
        service_branch: cleanNullableStr(details.serviceBranch, 120),
        rank_title: cleanNullableStr(details.rankTitle, 100),
        unit_or_regiment: cleanNullableStr(details.unitOrRegiment, 160),
        service_number: cleanNullableStr(details.serviceNumber, 80),
        enlistment_date: cleanNullableStr(details.enlistmentDate, 60),
        discharge_date: cleanNullableStr(details.dischargeDate, 60),
        pension_number: cleanNullableStr(details.pensionNumber, 80),
        awards: cleanNullableStr(details.awards, 400),
        draft_board: cleanNullableStr(details.draftBoard, 160),
      });
      return;
    case 'immigration':
      await supabase.from('immigration_records').upsert({
        record_id: recordId,
        vessel_or_carrier: cleanNullableStr(details.vesselOrCarrier, 160),
        departure_port: cleanNullableStr(details.departurePort, 140),
        arrival_port: cleanNullableStr(details.arrivalPort, 140),
        departure_date: cleanNullableStr(details.departureDate, 60),
        arrival_date: cleanNullableStr(details.arrivalDate, 60) ?? base.eventDate,
        nationality: cleanNullableStr(details.nationality, 100),
        last_residence: cleanNullableStr(details.lastResidence, 160),
        destination: cleanNullableStr(details.destination, 160),
        naturalization_date: cleanNullableStr(details.naturalizationDate, 60),
        manifest_page: cleanNullableStr(details.manifestPage, 80),
      });
      return;
    case 'burial':
      await supabase.from('burial_records').upsert({
        record_id: recordId,
        cemetery_name: cleanStr(details.cemeteryName, 180) || `${base.fullName} Burial Record`,
        cemetery_city: cleanNullableStr(details.cemeteryCity, 120),
        cemetery_state: cleanNullableStr(details.cemeteryState, 120),
        cemetery_country: cleanNullableStr(details.cemeteryCountry, 120),
        section_lot_plot: cleanNullableStr(details.sectionLotPlot, 120),
        burial_date: cleanNullableStr(details.burialDate, 60) ?? base.eventDate,
        inscription: cleanNullableStr(details.inscription, 1500),
        is_veteran: Boolean(details.isVeteran),
        memorial_id: cleanNullableStr(details.memorialId, 80),
      });
      return;
    case 'newspaper': {
      const atRaw = String(details.articleType || 'obituary').toLowerCase();
      const articleType = [
        'obituary',
        'marriage_notice',
        'birth_notice',
        'news_article',
        'social_note',
        'legal_notice',
        'other',
      ].includes(atRaw)
        ? atRaw
        : 'obituary';
      await supabase.from('newspaper_records').upsert({
        record_id: recordId,
        article_type: articleType,
        publication_name: cleanNullableStr(details.publicationName, 180),
        publish_date: cleanNullableStr(details.publishDate, 60) ?? base.eventDate,
        headline: cleanNullableStr(details.headline, 240),
        page_column: cleanNullableStr(details.pageColumn, 60),
        excerpt: cleanNullableStr(details.excerpt, 3000),
      });
      return;
    }
    case 'church': {
      const stRaw = String(details.sacramentType || 'baptism').toLowerCase();
      const sacramentType = [
        'baptism',
        'christening',
        'confirmation',
        'marriage',
        'burial',
        'membership',
        'other',
      ].includes(stRaw)
        ? stRaw
        : 'baptism';
      await supabase.from('church_records').upsert({
        record_id: recordId,
        sacrament_type: sacramentType,
        parish_or_church: cleanNullableStr(details.parishOrChurch, 180),
        denomination: cleanNullableStr(details.denomination, 120),
        diocese: cleanNullableStr(details.diocese, 120),
        officiant: cleanNullableStr(details.officiant, 140),
        sponsors_or_godparents: cleanNullableStr(details.sponsorsOrGodparents, 240),
        register_volume_page: cleanNullableStr(details.registerVolumePage, 120),
      });
      return;
    }
    case 'land_probate': {
      const itRaw = String(details.instrumentType || 'will').toLowerCase();
      const instrumentType = [
        'will',
        'deed',
        'probate',
        'estate_inventory',
        'land_grant',
        'tax_list',
        'trust',
        'other',
      ].includes(itRaw)
        ? itRaw
        : 'will';
      await supabase.from('land_probate_records').upsert({
        record_id: recordId,
        instrument_type: instrumentType,
        grantor_or_testator: cleanNullableStr(details.grantorOrTestator, 180),
        grantee_or_heirs: cleanNullableStr(details.granteeOrHeirs, 300),
        book_volume: cleanNullableStr(details.bookVolume, 60),
        page_number: cleanNullableStr(details.pageNumber, 60),
        parcel_or_acreage: cleanNullableStr(details.parcelOrAcreage, 180),
        estate_value: cleanNullableStr(details.estateValue, 100),
        court_name: cleanNullableStr(details.courtName, 180),
      });
      return;
    }
    case 'media': {
      const mtRaw = String(details.mediaType || 'document').toLowerCase();
      const mediaType = [
        'photograph',
        'document',
        'certificate_scan',
        'map',
        'letter',
        'headstone',
        'clipping',
        'other',
      ].includes(mtRaw)
        ? mtRaw
        : 'document';
      await supabase.from('historical_media').upsert({
        record_id: recordId,
        media_type: mediaType,
        file_url: cleanSafeUrl(details.fileUrl),
        storage_path: cleanNullableStr(details.storagePath, 300),
        mime_type: cleanNullableStr(details.mimeType, 100),
        photographer_or_creator: cleanNullableStr(details.photographerOrCreator, 160),
        date_taken: cleanNullableStr(details.dateTaken, 60) ?? base.eventDate,
        caption: cleanNullableStr(details.caption, 1000),
        rights_statement: cleanNullableStr(details.rightsStatement, 240),
      });
      return;
    }
    default:
      return;
  }
}

export function registerSupabaseArchiveRoutes(app: Express, options: { latencyTracker?: ApiLatencyTracker } = {}): void {
  // 1. Status & Module Counts
  app.get('/api/historical-db/status', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    const supabase = getSupabaseClient();

    if (!supabase) {
      return res.json({
        configured: false,
        schemaReady: false,
        migrationVersion: null,
        isAdmin: false,
        canBootstrapAdmin: false,
        totalRecords: 0,
        totalCollections: 0,
        totalRepositories: 0,
        connectedSources: [],
        modules: HISTORICAL_MODULES.map((m) => ({ ...m, count: 0 })),
      });
    }

    try {
      const migrationRes = await supabase
        .from('schema_migrations')
        .select('version')
        .order('version', { ascending: false })
        .limit(1);

      if (migrationRes.error) {
        if (isMissingTableError(migrationRes.error)) {
          return res.json({
            configured: true,
            schemaReady: false,
            migrationVersion: null,
            isAdmin: false,
            canBootstrapAdmin: false,
            totalRecords: 0,
            totalCollections: 0,
            totalRepositories: 0,
            connectedSources: [],
            modules: HISTORICAL_MODULES.map((m) => ({ ...m, count: 0 })),
          });
        }
        return res.status(502).json({
          configured: true,
          schemaReady: false,
          error: 'Unable to reach Supabase PostgreSQL right now.',
        });
      }

      const [adminFlag, adminCountRes, recCountRes, colCountRes, repoCountRes, citCountRes, intRes] =
        await Promise.all([
          isAdminUser(supabase, user),
          supabase.from('admin_users').select('id', { count: 'exact', head: true }).eq('active', true),
          supabase.from('historical_records').select('id', { count: 'exact', head: true }),
          supabase.from('historical_collections').select('id', { count: 'exact', head: true }),
          supabase.from('archive_repositories').select('id', { count: 'exact', head: true }),
          supabase.from('source_citations').select('id', { count: 'exact', head: true }),
          supabase
            .from('api_integrations')
            .select('provider_key, display_name, auth_env_var, enabled, last_synced_at, last_status, records_imported')
            .order('display_name', { ascending: true }),
        ]);

      let totalRecs = recCountRes.count ?? 0;
      if (recCountRes.error) {
        const ancCountRes = await supabase.from('historical_ancestors').select('id', { count: 'exact', head: true });
        if (!ancCountRes.error) {
          totalRecs = ancCountRes.count ?? 0;
        }
      }

      let integrationRows = intRes.data as Array<{
        provider_key: string;
        display_name: string;
        auth_env_var?: string | null;
        enabled?: boolean;
        last_synced_at?: string | null;
        last_status?: string | null;
        records_imported?: number;
      }> | null;

      if (intRes.error && isMissingColumnError(intRes.error)) {
        const fallbackInt = await supabase
          .from('api_integrations')
          .select('provider_key, display_name, auth_env_var, enabled, last_synced_at, last_status')
          .order('display_name', { ascending: true });
        integrationRows = fallbackInt.data || [];
      }

      const connectedSources = (integrationRows || [])
        .filter((row) => {
          if (row.enabled === false) return false;
          if (!row.auth_env_var) return true;
          return Boolean((process.env[row.auth_env_var] || '').trim());
        })
        .map((row) => ({
          providerKey: row.provider_key,
          displayName: row.display_name,
          recordsImported: Number(row.records_imported || 0),
          lastSyncedAt: row.last_synced_at || null,
          requiresKey: Boolean(row.auth_env_var),
        }));

      const moduleCounts = await Promise.all(
        HISTORICAL_MODULES.map(async (m) => {
          if (m.id === 'repository') {
            return { ...m, count: repoCountRes.count ?? 0 };
          }
          if (m.id === 'citation') {
            return { ...m, count: citCountRes.count ?? 0 };
          }
          let c = await supabase
            .from('historical_records')
            .select('id', { count: 'exact', head: true })
            .eq('module_type', m.id);
          if (c.error) {
            c = await supabase
              .from('historical_ancestors')
              .select('id', { count: 'exact', head: true })
              .eq('module_type', m.id);
          }
          return { ...m, count: c.count ?? 0 };
        })
      );

      const envAdminsConfigured = getEnvAdminEmails().length > 0;
      const canBootstrapAdmin =
        Boolean(user && user.emailVerified) &&
        !adminFlag &&
        !envAdminsConfigured &&
        (adminCountRes.count ?? 0) === 0;

      return res.json({
        configured: true,
        schemaReady: true,
        migrationVersion: migrationRes.data?.[0]?.version || null,
        isAdmin: adminFlag,
        canBootstrapAdmin,
        totalRecords: totalRecs,
        totalCollections: colCountRes.count ?? 0,
        totalRepositories: repoCountRes.count ?? 0,
        connectedSources,
        modules: moduleCounts,
      });
    } catch (err) {
      console.error('Supabase status check error:', err);
      return res.status(500).json({ error: 'Failed to inspect historical records database status.' });
    }
  });

  // 2. Worldwide Search with Spelling Variations, Family/Place/Event Filters, Media/Citations & Living-Person Redaction
  app.get('/api/historical-db/search', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return res.status(503).json({
        configured: false,
        error: 'Supabase PostgreSQL is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets.',
      });
    }

    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);

    const firstName = cleanFilterToken(req.query.firstName, 60);
    const middleName = cleanFilterToken(req.query.middleName, 60);
    const surname = cleanFilterToken(req.query.surname, 60);
    const maidenName = cleanFilterToken(req.query.maidenName, 60);
    const qText = cleanFilterToken(req.query.q, 120);
    const birthPlace = cleanFilterToken(req.query.birthPlace, 100);
    const residence = cleanFilterToken(req.query.residence, 100);
    const location = cleanFilterToken(req.query.location, 100);
    const country = cleanFilterToken(req.query.country, 80);
    const stateProvince = cleanFilterToken(req.query.state, 80);
    const county = cleanFilterToken(req.query.county, 80);
    const city = cleanFilterToken(req.query.city, 80);
    const worldRegionRaw = cleanStr(req.query.worldRegion, 40) as WorldRegionId;
    const worldRegion = VALID_WORLD_REGION_SET.has(worldRegionRaw) ? worldRegionRaw : '';
    const historicalJurisdiction = cleanFilterToken(req.query.historicalJurisdiction, 80);
    const originalLanguage = cleanFilterToken(req.query.originalLanguage, 50);
    const calendarSystem = cleanFilterToken(req.query.calendarSystem, 40);
    const parentName = cleanFilterToken(req.query.parentName, 80);
    const spouseName = cleanFilterToken(req.query.spouseName, 80);
    const childName = cleanFilterToken(req.query.childName, 80);
    const eventKeyword = cleanFilterToken(req.query.eventKeyword, 100);
    const moduleType = cleanStr(req.query.moduleType, 30);
    const collectionCategory = cleanStr(req.query.collectionCategory, 40) as CollectionCategory;
    const collectionId = isUuid(req.query.collectionId) ? String(req.query.collectionId) : '';
    const sourceProviderKey = cleanFilterToken(req.query.sourceProviderKey, 60);
    const hasMediaOnly = req.query.hasMediaOnly === 'true';
    const birthYear = extractYear(req.query.birthYear as string);
    const deathYear = extractYear(req.query.deathYear as string);
    const eventYearFrom = extractYear(req.query.yearFrom as string);
    const eventYearTo = extractYear(req.query.yearTo as string);
    const includeVariants = req.query.includeVariants !== 'false';
    const rawTol = req.query.yearTolerance !== undefined ? Number(req.query.yearTolerance) : 2;
    const yearTolerance = Number.isFinite(rawTol) ? Math.min(15, Math.max(0, Math.trunc(rawTol))) : 2;
    const sortByRaw = cleanStr(req.query.sortBy, 30);
    const sortBy = ['newest', 'oldest_event', 'newest_event', 'name_asc', 'name_desc'].includes(sortByRaw)
      ? sortByRaw
      : 'newest';
    const pageLimit = Math.min(100, Math.max(1, Number(req.query.limit ?? 24) || 24));
    const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);

    try {
      let hiddenCollectionIds: string[] = [];
      if (!admin) {
        const colRes = await supabase
          .from('historical_collections')
          .select('id, is_public, approval_status')
          .limit(500);
        if (!colRes.error && colRes.data) {
          hiddenCollectionIds = colRes.data
            .filter(
              (c: { id: string; is_public?: boolean; approval_status?: string }) =>
                !c.is_public || (c.approval_status && c.approval_status !== 'approved')
            )
            .map((c: { id: string }) => c.id);
        }
      }

      let mediaRecordIds: string[] | null = null;
      if (hasMediaOnly) {
        const mediaRows = await supabase
          .from('historical_media')
          .select('record_id')
          .or('file_url.not.is.null,storage_path.not.is.null')
          .limit(1000);
        if (!mediaRows.error) {
          mediaRecordIds = (mediaRows.data || [])
            .map((m: { record_id: string }) => m.record_id)
            .filter(Boolean);
          if (mediaRecordIds.length === 0) {
            return res.json({
              records: [],
              total: 0,
              offset,
              limit: pageLimit,
              page: 1,
              totalPages: 1,
              includeVariants,
            });
          }
        }
      }

      const executeSearch = async (useV6Cols: boolean, useV4Cols: boolean, useV3Cols: boolean) => {
        let query = supabase
          .from('historical_records')
          .select('*', { count: 'exact' });

        if (!admin) {
          query = query.eq('is_public', true).eq('is_private', false);
          if (hiddenCollectionIds.length > 0 && hiddenCollectionIds.length <= 100) {
            const formatted = `(${hiddenCollectionIds.join(',')})`;
            query = query.or(`collection_id.is.null,collection_id.not.in.${formatted}`);
          }
        }

        if (mediaRecordIds) {
          query = query.in('id', mediaRecordIds);
        }

        if (moduleType && moduleType !== 'all' && VALID_MODULE_SET.has(moduleType as HistoricalModuleType)) {
          query = query.eq('module_type', moduleType);
        }

        if (collectionId) {
          query = query.eq('collection_id', collectionId);
        }

        if (collectionCategory && VALID_CATEGORY_SET.has(collectionCategory)) {
          query = query.eq('collection_category', collectionCategory);
        }

        if (sourceProviderKey && useV3Cols) {
          query = query.eq('source_provider_key', sourceProviderKey);
        }

        if (worldRegion && useV6Cols) {
          query = query.eq('world_region', worldRegion);
        }

        if (originalLanguage && useV6Cols) {
          query = query.ilike('original_language', `%${originalLanguage}%`);
        }

        if (calendarSystem && useV6Cols) {
          query = query.eq('calendar_system', calendarSystem);
        }

        if (historicalJurisdiction) {
          if (useV6Cols) {
            const resolvedH = resolveHistoricalLocation({ historicalJurisdiction });
            const hOrs = [
              `historical_jurisdiction.ilike.%${historicalJurisdiction}%`,
              `event_location.ilike.%${historicalJurisdiction}%`,
              `country.ilike.%${historicalJurisdiction}%`,
              `modern_country.ilike.%${historicalJurisdiction}%`,
            ];
            if (resolvedH.historicalJurisdiction) {
              const safeHJ = cleanFilterToken(resolvedH.historicalJurisdiction, 60);
              if (safeHJ) hOrs.push(`historical_jurisdiction.ilike.%${safeHJ}%`);
            }
            for (const lv of resolvedH.locationVariants.slice(0, 4)) {
              const safeLv = cleanFilterToken(lv, 50);
              if (safeLv) {
                hOrs.push(`country.ilike.%${safeLv}%`, `event_location.ilike.%${safeLv}%`);
              }
            }
            query = query.or(hOrs.join(','));
          } else {
            query = query.or(`event_location.ilike.%${historicalJurisdiction}%,country.ilike.%${historicalJurisdiction}%`);
          }
        }

        if (firstName) {
          if (includeVariants) {
            const sx = soundex(firstName);
            const variants = expandNameVariants(firstName).slice(0, 6);
            const ors = [`first_name.ilike.%${firstName}%`, `full_name.ilike.%${firstName}%`];
            if (useV6Cols) ors.push(`original_name.ilike.%${firstName}%`, `normalized_name.ilike.%${normalizeText(firstName)}%`);
            if (sx) ors.push(`first_name_soundex.eq.${sx}`);
            for (const v of variants) {
              const safeV = cleanFilterToken(v, 40);
              if (safeV) ors.push(`first_name.ilike.%${safeV}%`);
            }
            query = query.or(ors.join(','));
          } else {
            query = query.ilike('first_name', `%${firstName}%`);
          }
        }

        if (middleName) {
          query = query.ilike('middle_name', `%${middleName}%`);
        }

        if (surname) {
          if (includeVariants) {
            const sx = soundex(surname);
            const ors = [`surname.ilike.%${surname}%`, `maiden_name.ilike.%${surname}%`, `full_name.ilike.%${surname}%`];
            if (useV6Cols) {
              const normSur = normalizeText(surname);
              ors.push(`original_name.ilike.%${surname}%`);
              if (normSur) ors.push(`normalized_name.ilike.%${normSur}%`);
            }
            if (sx) ors.push(`surname_soundex.eq.${sx}`);
            query = query.or(ors.join(','));
          } else {
            query = query.or(`surname.ilike.%${surname}%,maiden_name.ilike.%${surname}%`);
          }
        }

        if (maidenName) {
          const sx = soundex(maidenName);
          if (includeVariants && sx) {
            query = query.or(`maiden_name.ilike.%${maidenName}%,surname.ilike.%${maidenName}%,surname_soundex.eq.${sx}`);
          } else {
            query = query.ilike('maiden_name', `%${maidenName}%`);
          }
        }

        if (qText) {
          const qOrs = [
            `full_name.ilike.%${qText}%`,
            `event_location.ilike.%${qText}%`,
            `source_title.ilike.%${qText}%`,
            `reference_code.ilike.%${qText}%`,
            `transcript.ilike.%${qText}%`,
          ];
          if (useV6Cols) {
            const normQ = normalizeText(qText);
            qOrs.push(`original_name.ilike.%${qText}%`, `historical_jurisdiction.ilike.%${qText}%`);
            if (normQ) qOrs.push(`normalized_name.ilike.%${normQ}%`);
          }
          query = query.or(qOrs.join(','));
        }

        if (birthPlace) {
          query = query.ilike('birth_place', `%${birthPlace}%`);
        }
        if (residence) {
          const resOrs = [
            `event_location.ilike.%${residence}%`,
            `death_place.ilike.%${residence}%`,
            `county.ilike.%${residence}%`,
            `state_province.ilike.%${residence}%`,
          ];
          if (useV4Cols) resOrs.push(`city.ilike.%${residence}%`);
          if (useV6Cols) resOrs.push(`historical_jurisdiction.ilike.%${residence}%`, `modern_country.ilike.%${residence}%`);
          query = query.or(resOrs.join(','));
        }
        if (location) {
          const locOrs = [
            `event_location.ilike.%${location}%`,
            `birth_place.ilike.%${location}%`,
            `death_place.ilike.%${location}%`,
            `county.ilike.%${location}%`,
            `state_province.ilike.%${location}%`,
            `country.ilike.%${location}%`,
          ];
          if (useV4Cols) locOrs.push(`city.ilike.%${location}%`);
          if (useV6Cols) locOrs.push(`historical_jurisdiction.ilike.%${location}%`, `modern_country.ilike.%${location}%`);
          query = query.or(locOrs.join(','));
        }
        if (country) {
          if (useV6Cols) {
            const resolvedC = resolveHistoricalLocation({ country });
            const cOrs = [`country.ilike.%${country}%`, `modern_country.ilike.%${country}%`, `historical_jurisdiction.ilike.%${country}%`];
            for (const lv of resolvedC.locationVariants.slice(0, 3)) {
              const safeLv = cleanFilterToken(lv, 45);
              if (safeLv) cOrs.push(`event_location.ilike.%${safeLv}%`);
            }
            query = query.or(cOrs.join(','));
          } else {
            query = query.ilike('country', `%${country}%`);
          }
        }
        if (stateProvince) query = query.ilike('state_province', `%${stateProvince}%`);
        if (county) query = query.ilike('county', `%${county}%`);
        if (city) {
          if (useV4Cols) {
            query = query.or(`city.ilike.%${city}%,event_location.ilike.%${city}%,birth_place.ilike.%${city}%`);
          } else {
            query = query.or(`event_location.ilike.%${city}%,birth_place.ilike.%${city}%`);
          }
        }

        for (const relTerm of [parentName, spouseName, childName].filter(Boolean)) {
          const relOrs = [`transcript.ilike.%${relTerm}%`, `related_names.cs.{${relTerm}}`];
          if (useV4Cols) relOrs.push(`family_summary.ilike.%${relTerm}%`);
          query = query.or(relOrs.join(','));
        }

        if (eventKeyword) {
          query = query.or(
            `subtype.ilike.%${eventKeyword}%,source_title.ilike.%${eventKeyword}%,transcript.ilike.%${eventKeyword}%,event_location.ilike.%${eventKeyword}%`
          );
        }

        if (birthYear !== null) {
          query = query.gte('birth_year', birthYear - yearTolerance).lte('birth_year', birthYear + yearTolerance);
        }
        if (deathYear !== null) {
          query = query.gte('death_year', deathYear - yearTolerance).lte('death_year', deathYear + yearTolerance);
        }
        if (eventYearFrom !== null) query = query.gte('event_year', eventYearFrom);
        if (eventYearTo !== null) query = query.lte('event_year', eventYearTo);

        if (sortBy === 'oldest_event') {
          query = query.order('event_year', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false });
        } else if (sortBy === 'newest_event') {
          query = query.order('event_year', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
        } else if (sortBy === 'name_asc') {
          query = query.order('full_name', { ascending: true });
        } else if (sortBy === 'name_desc') {
          query = query.order('full_name', { ascending: false });
        } else {
          query = query.order('created_at', { ascending: false });
        }

        return query.range(offset, offset + pageLimit - 1);
      };

      let result = await executeSearch(true, true, true);
      if (result.error && isMissingColumnError(result.error)) {
        result = await executeSearch(false, true, true);
        if (result.error && isMissingColumnError(result.error)) {
          result = await executeSearch(false, false, true);
          if (result.error && isMissingColumnError(result.error)) {
            result = await executeSearch(false, false, false);
          }
        }
      }

      const { data, error, count } = result;
      if (error) {
        if (isMissingTableError(error)) {
          return res.status(503).json({
            configured: true,
            schemaReady: false,
            error: 'Run supabase/migrations/001_historical_records_schema.sql in your Supabase SQL Editor first.',
          });
        }
        console.error('Supabase search error:', error);
        return res.status(500).json({ error: 'Failed to search historical records.' });
      }

      const hiddenSet = new Set(hiddenCollectionIds);
      const visibleRows = (data || []).filter((row: Record<string, unknown>) => {
        if (admin || hiddenSet.size === 0 || !row.collection_id) return true;
        return !hiddenSet.has(String(row.collection_id));
      });
      const redactedRecords = visibleRows.map((row) => redactLivingRecord(row as RecordCandidateRow, admin));

      // Batch-fetch citations, legal media thumbnails, collections & repositories for returned page
      const unmaskedIds = redactedRecords
        .filter((r) => admin || (!r.is_living && !r.is_private))
        .map((r) => r.id);
      const collectionIds = Array.from(
        new Set(visibleRows.map((r) => r.collection_id).filter((v): v is string => typeof v === 'string' && v.length > 0))
      );
      const repositoryIds = Array.from(
        new Set(visibleRows.map((r) => r.repository_id).filter((v): v is string => typeof v === 'string' && v.length > 0))
      );

      const [citRes, medRes, colMetaRes, repoMetaRes] = await Promise.all([
        unmaskedIds.length > 0
          ? supabase
              .from('source_citations')
              .select('record_id, citation_text, confidence, accessed_at')
              .in('record_id', unmaskedIds)
          : Promise.resolve({ data: [] }),
        unmaskedIds.length > 0
          ? supabase
              .from('historical_media')
              .select('record_id, media_type, file_url, storage_path, mime_type, caption, rights_statement')
              .in('record_id', unmaskedIds)
          : Promise.resolve({ data: [] }),
        collectionIds.length > 0
          ? supabase
              .from('historical_collections')
              .select('id, title')
              .in('id', collectionIds)
          : Promise.resolve({ data: [] }),
        repositoryIds.length > 0
          ? supabase
              .from('archive_repositories')
              .select('id, name')
              .in('id', repositoryIds)
          : Promise.resolve({ data: [] }),
      ]);

      const citByRec = new Map<string, { citation_text: string; confidence?: string; accessed_at?: string | null }>();
      for (const c of (citRes.data || []) as Array<{ record_id: string; citation_text: string; confidence?: string; accessed_at?: string | null }>) {
        if (!citByRec.has(c.record_id)) citByRec.set(c.record_id, c);
      }

      const medByRec = new Map<
        string,
        {
          media_type?: string;
          file_url?: string | null;
          storage_path?: string | null;
          mime_type?: string | null;
          caption?: string | null;
          rights_statement?: string | null;
        }
      >();
      for (const m of (medRes.data || []) as Array<{
        record_id: string;
        media_type?: string;
        file_url?: string | null;
        storage_path?: string | null;
        mime_type?: string | null;
        caption?: string | null;
        rights_statement?: string | null;
      }>) {
        if (!medByRec.has(m.record_id)) medByRec.set(m.record_id, m);
      }

      const colById = new Map<string, string>();
      for (const c of (colMetaRes.data || []) as Array<{ id: string; title: string }>) {
        colById.set(c.id, c.title);
      }

      const repoById = new Map<string, string>();
      for (const r of (repoMetaRes.data || []) as Array<{ id: string; name: string }>) {
        repoById.set(r.id, r.name);
      }

      const enriched = redactedRecords.map((rec) => {
        const masked = !admin && (rec.is_living || rec.is_private);
        const cit = masked ? undefined : citByRec.get(rec.id);
        const med = masked ? undefined : medByRec.get(rec.id);
        const colId = typeof rec.collection_id === 'string' ? rec.collection_id : '';
        const repoId = typeof rec.repository_id === 'string' ? rec.repository_id : '';
        const resolvedMediaUrl = med?.storage_path
          ? `/api/historical-db/media/${rec.id}/file`
          : med?.file_url
            ? cleanSafeUrl(med.file_url)
            : null;
        return {
          ...rec,
          primary_citation: cit?.citation_text || null,
          citation_confidence: cit?.confidence || null,
          accessed_at: cit?.accessed_at || (typeof rec.created_at === 'string' ? rec.created_at : null),
          media_url: resolvedMediaUrl,
          media_type: med?.media_type || null,
          media_mime_type: med?.mime_type || null,
          media_caption: med?.caption || null,
          media_rights: med?.rights_statement || null,
          collection_title: colId ? colById.get(colId) || null : null,
          repository_name: repoId ? repoById.get(repoId) || null : null,
        };
      });

      const totalCount = typeof count === 'number' ? count : enriched.length;
      const totalPages = Math.max(1, Math.ceil(totalCount / pageLimit));
      const page = Math.floor(offset / pageLimit) + 1;

      return res.json({
        records: enriched,
        total: totalCount,
        offset,
        limit: pageLimit,
        page,
        totalPages,
        includeVariants,
      });
    } catch (err) {
      console.error('Historical search error:', err);
      return res.status(500).json({ error: 'Historical records search encountered an error.' });
    }
  });

  // 3. Record Detail (with linked module-specific table, legal media, citations & collection/repository)
  app.get('/api/historical-db/records/:id', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record id.' });

    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);

    try {
      const { data: rec, error } = await supabase
        .from('historical_records')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (error || !rec) return res.status(404).json({ error: 'Record not found.' });
      if (!admin && (!rec.is_public || rec.is_private)) {
        return res.status(403).json({ error: 'Access denied.' });
      }

      const moduleMeta = HISTORICAL_MODULES.find((m) => m.id === rec.module_type);
      const [detailRes, mediaRes, citationsRes, collectionRes, repoRes] = await Promise.all([
        moduleMeta?.detailTable
          ? supabase.from(moduleMeta.detailTable).select('*').eq('record_id', rec.id).maybeSingle()
          : Promise.resolve({ data: null }),
        supabase.from('historical_media').select('*').eq('record_id', rec.id).maybeSingle(),
        supabase.from('source_citations').select('*').eq('record_id', rec.id).limit(20),
        rec.collection_id
          ? supabase.from('historical_collections').select('*').eq('id', rec.collection_id).maybeSingle()
          : Promise.resolve({ data: null }),
        rec.repository_id
          ? supabase.from('archive_repositories').select('*').eq('id', rec.repository_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

      const redacted = redactLivingRecord(rec as RecordCandidateRow, admin);
      const isMasked = !admin && (redacted.is_living || redacted.is_private);
      const citations = isMasked ? [] : citationsRes.data || [];
      const accessedAt = citations[0]?.accessed_at || rec.created_at || null;
      const rawMedia = !isMasked ? (mediaRes.data as Record<string, unknown> | null) : null;
      const enrichedMedia = rawMedia
        ? {
            ...rawMedia,
            file_url:
              typeof rawMedia.storage_path === 'string' && rawMedia.storage_path
                ? `/api/historical-db/media/${rec.id}/file`
                : rawMedia.file_url || null,
          }
        : null;

      return res.json({
        record: redacted,
        details: isMasked ? null : detailRes.data || null,
        media: enrichedMedia,
        citations,
        collection: collectionRes.data || null,
        repository: repoRes.data || null,
        accessedAt,
      });
    } catch (err) {
      console.error('Record detail error:', err);
      return res.status(500).json({ error: 'Failed to load record details.' });
    }
  });

  // 3b. Single Record vs. Family Tree Person Comparison (NEVER auto-merges or auto-attaches)
  app.post('/api/historical-db/records/:id/compare', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record id.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to compare against your family tree.' });
    const admin = await isAdminUser(supabase, user);

    const raw = req.body?.profile;
    if (!raw || typeof raw !== 'object') {
      return res.status(400).json({ error: 'Provide a tree person profile to compare.' });
    }

    try {
      const { data: rec, error } = await supabase
        .from('historical_records')
        .select('*')
        .eq('id', req.params.id)
        .maybeSingle();
      if (error || !rec) return res.status(404).json({ error: 'Record not found.' });
      if (!admin && (!rec.is_public || rec.is_private)) {
        return res.status(403).json({ error: 'Access denied.' });
      }

      const living = isLikelyLiving({
        isLiving: rec.is_living,
        birthYear: rec.birth_year,
        birthDate: rec.birth_date,
        deathYear: rec.death_year,
        deathDate: rec.death_date,
      });
      if (!admin && living) {
        return res.json({
          recordId: rec.id,
          protected: true,
          score: 0,
          confidenceLevel: 'low',
          evidence: [],
          differences: ['This record refers to a living individual and is protected from comparison.'],
          autoMerged: false,
        });
      }

      const moduleMeta = HISTORICAL_MODULES.find((m) => m.id === rec.module_type);
      const detailRes = moduleMeta?.detailTable
        ? await supabase.from(moduleMeta.detailTable).select('*').eq('record_id', rec.id).maybeSingle()
        : { data: null };

      const profile: ProfileQueryInput = {
        id: cleanStr(raw.id, 128),
        firstName: cleanFilterToken(raw.firstName, 60),
        middleName: cleanFilterToken(raw.middleName, 60),
        lastName: cleanFilterToken(raw.lastName, 60),
        maidenName: cleanFilterToken(raw.maidenName, 60),
        alternateNames: cleanStrArray(raw.alternateNames, 12, 100),
        birthDate: cleanStr(raw.birthDate, 40),
        deathDate: cleanStr(raw.deathDate, 40),
        birthPlace: cleanStr(raw.birthPlace, 120),
        deathPlace: cleanStr(raw.deathPlace, 120),
        location: cleanStr(raw.location, 120),
        placesOfResidence: cleanStrArray(raw.placesOfResidence, 12, 120),
        parentNames: cleanStrArray(raw.parentNames, 6, 100),
        spouseNames: cleanStrArray(raw.spouseNames, 8, 100),
        childrenNames: cleanStrArray(raw.childrenNames, 16, 100),
        otherRelationships: cleanStrArray(raw.otherRelationships, 16, 100),
        relatedNames: cleanStrArray(raw.relatedNames, 24, 120),
        eventHints: cleanStrArray(raw.eventHints, 16, 120),
      };

      const comparison = compareRecordWithProfile(
        profile,
        rec as RecordCandidateRow,
        detailRes.data as Record<string, unknown> | null
      );

      return res.json({
        recordId: rec.id,
        protected: false,
        ...comparison,
      });
    } catch (err) {
      console.error('Record compare error:', err);
      return res.status(500).json({ error: 'Failed to compare record with family tree person.' });
    }
  });

  // 4. Match Existing Family Tree Profiles against Supabase Historical Records (NEVER auto-merges)
  app.post('/api/historical-db/match', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Sign in to match your family tree profiles.' });
    }
    const admin = await isAdminUser(supabase, user);

    const rawProfiles = Array.isArray(req.body?.profiles) ? req.body.profiles.slice(0, 20) : [];
    if (rawProfiles.length === 0) {
      return res.status(400).json({ error: 'Provide at least one tree profile to match.' });
    }

    try {
      const results: Array<{
        profileId: string;
        profileName: string;
        matches: Array<{
          record: RecordCandidateRow & { collection_title?: string | null; repository_name?: string | null };
          score: number;
          confidenceLevel: 'high' | 'moderate' | 'low';
          evidence: string[];
          differences: string[];
          autoMerged: false;
        }>;
      }> = [];

      const collectionTitleCache = new Map<string, string>();
      const repositoryNameCache = new Map<string, string>();

      for (const raw of rawProfiles) {
        const profile: ProfileQueryInput = {
          id: cleanStr(raw.id, 128),
          firstName: cleanFilterToken(raw.firstName, 60),
          middleName: cleanFilterToken(raw.middleName, 60),
          lastName: cleanFilterToken(raw.lastName, 60),
          maidenName: cleanFilterToken(raw.maidenName, 60),
          alternateNames: cleanStrArray(raw.alternateNames, 12, 100),
          birthDate: cleanStr(raw.birthDate, 40),
          deathDate: cleanStr(raw.deathDate, 40),
          birthPlace: cleanStr(raw.birthPlace, 120),
          deathPlace: cleanStr(raw.deathPlace, 120),
          location: cleanStr(raw.location, 120),
          placesOfResidence: cleanStrArray(raw.placesOfResidence, 12, 120),
          parentNames: cleanStrArray(raw.parentNames, 6, 100),
          spouseNames: cleanStrArray(raw.spouseNames, 8, 100),
          childrenNames: cleanStrArray(raw.childrenNames, 16, 100),
          otherRelationships: cleanStrArray(raw.otherRelationships, 16, 100),
          relatedNames: cleanStrArray(raw.relatedNames, 24, 120),
          eventHints: cleanStrArray(raw.eventHints, 16, 120),
        };
        const displayName = [profile.firstName, profile.lastName].filter(Boolean).join(' ') || 'Unnamed Profile';
        if (!profile.firstName && !profile.lastName && !profile.maidenName && (profile.alternateNames || []).length === 0) {
          continue;
        }

        const ors = new Set<string>();
        const addSurnameOrs = (rawSurname?: string) => {
          const clean = cleanFilterToken(rawSurname, 50);
          if (!clean) return;
          ors.add(`surname.ilike.%${clean}%`);
          ors.add(`maiden_name.ilike.%${clean}%`);
          ors.add(`full_name.ilike.%${clean}%`);
          const sx = soundex(clean);
          if (sx) ors.add(`surname_soundex.eq.${sx}`);
        };
        const addFirstOrs = (rawFirst?: string) => {
          const clean = cleanFilterToken(rawFirst, 50);
          if (!clean) return;
          ors.add(`first_name.ilike.%${clean}%`);
          ors.add(`full_name.ilike.%${clean}%`);
          const sx = soundex(clean);
          if (sx) ors.add(`first_name_soundex.eq.${sx}`);
        };

        if (profile.lastName) addSurnameOrs(profile.lastName);
        if (profile.maidenName) addSurnameOrs(profile.maidenName);
        for (const alt of (profile.alternateNames || []).slice(0, 5)) {
          const tokens = alt.split(/\s+/).filter((t) => t.length >= 2);
          if (tokens.length > 1) {
            addSurnameOrs(tokens[tokens.length - 1]);
          } else if (tokens.length === 1) {
            addFirstOrs(tokens[0]);
            addSurnameOrs(tokens[0]);
          }
        }
        if (ors.size === 0 && profile.firstName) {
          addFirstOrs(profile.firstName);
        }
        if (ors.size === 0) continue;

        let dbQuery = supabase
          .from('historical_records')
          .select('*')
          .or(Array.from(ors).slice(0, 20).join(','))
          .limit(80);

        if (!admin) {
          dbQuery = dbQuery.eq('is_public', true).eq('is_private', false).eq('is_living', false);
        }

        const { data: candidates, error } = await dbQuery;
        if (error || !candidates) continue;

        const eligible = (candidates as RecordCandidateRow[]).filter(
          (c) =>
            admin ||
            !isLikelyLiving({
              isLiving: c.is_living,
              birthYear: c.birth_year,
              birthDate: c.birth_date,
              deathYear: c.death_year,
              deathDate: c.death_date,
            })
        );

        // Fetch collection/repository labels in bulk for top candidates
        const prelim = eligible
          .map((c) => {
            const compared = compareRecordWithProfile(profile, c);
            return { raw: c, compared };
          })
          .filter((item) => item.compared.score >= 28)
          .sort((a, b) => b.compared.score - a.compared.score)
          .slice(0, 10);

        const missingColIds = Array.from(
          new Set(
            prelim
              .map((p) => p.raw.collection_id)
              .filter((id): id is string => Boolean(id && !collectionTitleCache.has(id)))
          )
        );
        const missingRepoIds = Array.from(
          new Set(
            prelim
              .map((p) => p.raw.repository_id)
              .filter((id): id is string => Boolean(id && !repositoryNameCache.has(id)))
          )
        );

        if (missingColIds.length > 0) {
          const { data: cols } = await supabase
            .from('historical_collections')
            .select('id, title')
            .in('id', missingColIds);
          for (const col of cols || []) {
            if (col.id && col.title) collectionTitleCache.set(col.id, col.title);
          }
        }
        if (missingRepoIds.length > 0) {
          const { data: repos } = await supabase
            .from('archive_repositories')
            .select('id, name')
            .in('id', missingRepoIds);
          for (const repo of repos || []) {
            if (repo.id && repo.name) repositoryNameCache.set(repo.id, repo.name);
          }
        }

        // Enrich top matches with module details (vital/census/church/land_probate) when available for spouse/parent conflict checks
        const scored = await Promise.all(
          prelim.map(async ({ raw: c, compared }) => {
            let finalCompare = compared;
            const moduleMeta = HISTORICAL_MODULES.find((m) => m.id === c.module_type);
            if (moduleMeta?.detailTable) {
              try {
                const detailRes = await supabase
                  .from(moduleMeta.detailTable)
                  .select('*')
                  .eq('record_id', c.id)
                  .maybeSingle();
                if (detailRes.data) {
                  finalCompare = compareRecordWithProfile(
                    profile,
                    c,
                    detailRes.data as Record<string, unknown>
                  );
                }
              } catch {
                // Keep record-level comparison if detail table is missing/empty
              }
            }
            const redacted = redactLivingRecord(c, admin);
            return {
              record: {
                ...redacted,
                collection_title: c.collection_id ? collectionTitleCache.get(c.collection_id) || null : null,
                repository_name: c.repository_id ? repositoryNameCache.get(c.repository_id) || null : null,
              },
              score: finalCompare.score,
              confidenceLevel: finalCompare.confidenceLevel,
              evidence: finalCompare.evidence,
              differences: finalCompare.differences,
              autoMerged: false as const,
            };
          })
        );

        scored.sort((a, b) => b.score - a.score);

        results.push({
          profileId: profile.id || displayName,
          profileName: displayName,
          matches: scored,
        });
      }

      return res.json({
        results,
        autoMerged: false,
        note: 'Matches are never automatically merged or applied to your family tree. Review matching details, conflicts, and original sources before saving a citation.',
      });
    } catch (err) {
      console.error('Matching error:', err);
      return res.status(500).json({ error: 'Failed to match family tree profiles.' });
    }
  });

  // 5. Collections & Repositories
  app.get('/api/historical-db/collections', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });

    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);

    try {
      let query = supabase
        .from('historical_collections')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);
      if (!admin) query = query.eq('is_public', true);
      const { data, error } = await query;
      if (error) return res.status(500).json({ error: 'Failed to load collections.' });
      const filtered = (data || []).filter(
        (c: { is_public?: boolean; approval_status?: string }) =>
          admin || (c.is_public && (!c.approval_status || c.approval_status === 'approved'))
      );
      return res.json({ collections: filtered });
    } catch {
      return res.status(500).json({ error: 'Failed to load collections.' });
    }
  });

  app.get('/api/historical-db/repositories', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);
    try {
      let query = supabase
        .from('archive_repositories')
        .select('*')
        .order('name', { ascending: true })
        .limit(200);
      if (!admin) query = query.eq('is_public', true);
      const { data, error } = await query;
      if (error) return res.status(500).json({ error: 'Failed to load archive repositories.' });
      return res.json({ repositories: data || [] });
    } catch {
      return res.status(500).json({ error: 'Failed to load archive repositories.' });
    }
  });

  // 6. Admin Bootstrap (strictly only works if admin_users is empty & HISTORICAL_ADMIN_EMAILS is unset)
  app.post('/api/historical-db/admin/bootstrap', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
    const user = await verifyFirebaseUser(req);
    if (!user || !user.emailVerified || !user.email) {
      return res.status(401).json({ error: 'Verified sign-in required to claim administrator access.' });
    }
    if (getEnvAdminEmails().length > 0) {
      return res.status(403).json({ error: 'Administrator access is managed by HISTORICAL_ADMIN_EMAILS.' });
    }

    try {
      const { count } = await supabase
        .from('admin_users')
        .select('id', { count: 'exact', head: true })
        .eq('active', true);
      if ((count ?? 0) > 0) {
        return res.status(409).json({ error: 'An administrator has already been claimed for this database.' });
      }
      const { error } = await supabase.from('admin_users').insert({
        firebase_uid: user.uid,
        email: user.email,
        role: 'super_admin',
        active: true,
      });
      if (error) return res.status(500).json({ error: 'Unable to claim administrator access.' });
      await writeAuditLog(supabase, user, 'bootstrap_admin', 'admin_users', user.uid, { email: user.email });
      return res.json({ ok: true, isAdmin: true });
    } catch {
      return res.status(500).json({ error: 'Unable to claim administrator access.' });
    }
  });

  // --- Admin-only middleware helper ---
  async function requireAdmin(req: Request, res: Response): Promise<{ supabase: SupabaseClient; user: VerifiedUser } | null> {
    const supabase = getSupabaseClient();
    if (!supabase) {
      res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
      return null;
    }
    const user = await verifyFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    const admin = await isAdminUser(supabase, user);
    if (!admin) {
      res.status(403).json({ error: 'Authorized administrator access required.' });
      return null;
    }
    return { supabase, user };
  }

  // 7. Admin Collections CRUD + Approval Workflow & Collection Records Inspection
  app.post('/api/historical-db/collections', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const title = cleanStr(req.body?.title, 200);
    const rawCat = cleanStr(req.body?.category, 40) as CollectionCategory;
    const category: CollectionCategory = VALID_CATEGORY_SET.has(rawCat) ? rawCat : 'us_census';
    const rawMod = cleanStr(req.body?.moduleType, 30) as HistoricalModuleType;
    const moduleType: HistoricalModuleType = VALID_MODULE_SET.has(rawMod)
      ? rawMod
      : CATEGORY_TO_DEFAULT_MODULE.get(category) || 'census';

    if (!title) {
      return res.status(400).json({ error: 'Collection title is required.' });
    }

    const approvalRaw = cleanStr(req.body?.approvalStatus || 'pending_review', 30);
    const approvalStatus = VALID_APPROVAL_STATUSES.has(approvalRaw) ? approvalRaw : 'pending_review';

    const payload: Record<string, unknown> = {
      repository_id: isUuid(req.body?.repositoryId) ? req.body.repositoryId : null,
      slug: slugify(title),
      title,
      module_type: moduleType,
      category,
      approval_status: approvalStatus,
      approved_by: approvalStatus === 'approved' ? user.email || user.uid : null,
      approved_at: approvalStatus === 'approved' ? new Date().toISOString() : null,
      review_notes: cleanNullableStr(req.body?.reviewNotes, 1000),
      description: cleanNullableStr(req.body?.description, 2000),
      date_start_year: extractYear(req.body?.dateStartYear),
      date_end_year: extractYear(req.body?.dateEndYear),
      country: cleanNullableStr(req.body?.country, 100),
      state_province: cleanNullableStr(req.body?.stateProvince, 100),
      county: cleanNullableStr(req.body?.county, 100),
      source_url: cleanSafeUrl(req.body?.sourceUrl),
      license_note: cleanNullableStr(req.body?.licenseNote, 400),
      is_public: req.body?.isPublic !== false,
      protect_living: req.body?.protectLiving !== false,
      created_by: user.uid,
    };

    let { data, error } = await supabase.from('historical_collections').insert(payload).select('*').single();
    if (error && isMissingColumnError(error)) {
      // Fallback if migration 002 hasn't been applied yet
      const legacyPayload = { ...payload };
      delete legacyPayload.category;
      delete legacyPayload.approval_status;
      delete legacyPayload.approved_by;
      delete legacyPayload.approved_at;
      delete legacyPayload.review_notes;
      const retry = await supabase.from('historical_collections').insert(legacyPayload).select('*').single();
      data = retry.data;
      error = retry.error;
    }
    if (error || !data) return res.status(500).json({ error: 'Failed to create collection.' });
    await writeAuditLog(supabase, user, 'create_collection', 'historical_collections', data.id, {
      title,
      moduleType,
      category,
      approvalStatus,
    });
    return res.status(201).json({ collection: data });
  });

  app.get('/api/historical-db/admin/collections/:id/records', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid collection id.' });
    const { supabase } = ctx;

    const qText = cleanFilterToken(req.query.q, 100);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50) || 50));

    let query = supabase
      .from('historical_records')
      .select('*', { count: 'exact' })
      .eq('collection_id', req.params.id)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (qText) {
      query = query.or(
        `full_name.ilike.%${qText}%,event_location.ilike.%${qText}%,source_title.ilike.%${qText}%,reference_code.ilike.%${qText}%`
      );
    }

    const { data, error, count } = await query;
    if (error) return res.status(500).json({ error: 'Failed to load collection records.' });
    return res.json({ records: data || [], total: count ?? (data?.length || 0) });
  });

  app.patch('/api/historical-db/collections/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid collection id.' });
    const { supabase, user } = ctx;

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (typeof req.body?.isPublic === 'boolean') patch.is_public = req.body.isPublic;
    if (typeof req.body?.protectLiving === 'boolean') patch.protect_living = req.body.protectLiving;
    if (typeof req.body?.title === 'string' && req.body.title.trim()) patch.title = cleanStr(req.body.title, 200);
    if (typeof req.body?.description === 'string') patch.description = cleanNullableStr(req.body.description, 2000);
    if (typeof req.body?.sourceUrl === 'string') patch.source_url = cleanSafeUrl(req.body.sourceUrl);
    if (typeof req.body?.country === 'string') patch.country = cleanNullableStr(req.body.country, 100);
    if (typeof req.body?.stateProvince === 'string') patch.state_province = cleanNullableStr(req.body.stateProvince, 100);
    if (typeof req.body?.county === 'string') patch.county = cleanNullableStr(req.body.county, 100);
    if (req.body?.dateStartYear !== undefined) patch.date_start_year = extractYear(req.body.dateStartYear);
    if (req.body?.dateEndYear !== undefined) patch.date_end_year = extractYear(req.body.dateEndYear);
    if (req.body?.repositoryId !== undefined) {
      patch.repository_id = isUuid(req.body.repositoryId) ? req.body.repositoryId : null;
    }
    if (typeof req.body?.category === 'string' && VALID_CATEGORY_SET.has(req.body.category as CollectionCategory)) {
      patch.category = req.body.category;
    }
    if (typeof req.body?.reviewNotes === 'string') {
      patch.review_notes = cleanNullableStr(req.body.reviewNotes, 1000);
    }
    if (typeof req.body?.approvalStatus === 'string' && VALID_APPROVAL_STATUSES.has(req.body.approvalStatus)) {
      patch.approval_status = req.body.approvalStatus;
      if (req.body.approvalStatus === 'approved') {
        patch.approved_by = user.email || user.uid;
        patch.approved_at = new Date().toISOString();
      } else if (req.body.approvalStatus === 'rejected') {
        patch.is_public = false;
      }
    }

    const { data, error } = await supabase
      .from('historical_collections')
      .update(patch)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: 'Failed to update collection.' });
    await writeAuditLog(supabase, user, 'update_collection', 'historical_collections', req.params.id, patch);
    return res.json({ collection: data });
  });

  app.delete('/api/historical-db/collections/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid collection id.' });
    const { supabase, user } = ctx;

    const { error } = await supabase.from('historical_collections').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: 'Failed to delete collection.' });
    await writeAuditLog(supabase, user, 'delete_collection', 'historical_collections', req.params.id);
    return res.json({ ok: true });
  });

  // 8. Admin Repositories & Manage Sources CRUD
  app.post('/api/historical-db/repositories', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const name = cleanStr(req.body?.name, 200);
    const levelRaw = cleanStr(req.body?.repositoryLevel || 'national', 30).toLowerCase();
    if (!name) return res.status(400).json({ error: 'Repository name is required.' });
    const repositoryLevel = VALID_REPO_LEVELS.has(levelRaw) ? levelRaw : 'other';

    const { data, error } = await supabase
      .from('archive_repositories')
      .insert({
        name,
        repository_level: repositoryLevel,
        country: cleanNullableStr(req.body?.country, 100),
        state_province: cleanNullableStr(req.body?.stateProvince, 100),
        county: cleanNullableStr(req.body?.county, 100),
        city: cleanNullableStr(req.body?.city, 100),
        website_url: cleanSafeUrl(req.body?.websiteUrl),
        contact_info: cleanNullableStr(req.body?.contactInfo, 300),
        holdings_summary: cleanNullableStr(req.body?.holdingsSummary, 2000),
        api_endpoint: cleanSafeUrl(req.body?.apiEndpoint),
        is_public: req.body?.isPublic !== false,
        created_by: user.uid,
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: 'Failed to create repository.' });
    await writeAuditLog(supabase, user, 'create_repository', 'archive_repositories', data.id, { name });
    return res.status(201).json({ repository: data });
  });

  app.patch('/api/historical-db/admin/repositories/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid repository id.' });
    const { supabase, user } = ctx;

    const patch: Record<string, unknown> = {};
    if (typeof req.body?.name === 'string' && req.body.name.trim()) patch.name = cleanStr(req.body.name, 200);
    if (typeof req.body?.repositoryLevel === 'string') {
      const lvl = req.body.repositoryLevel.trim().toLowerCase();
      if (VALID_REPO_LEVELS.has(lvl)) patch.repository_level = lvl;
    }
    if (typeof req.body?.country === 'string') patch.country = cleanNullableStr(req.body.country, 100);
    if (typeof req.body?.stateProvince === 'string') patch.state_province = cleanNullableStr(req.body.stateProvince, 100);
    if (typeof req.body?.county === 'string') patch.county = cleanNullableStr(req.body.county, 100);
    if (typeof req.body?.city === 'string') patch.city = cleanNullableStr(req.body.city, 100);
    if (typeof req.body?.websiteUrl === 'string') patch.website_url = cleanSafeUrl(req.body.websiteUrl);
    if (typeof req.body?.holdingsSummary === 'string') patch.holdings_summary = cleanNullableStr(req.body.holdingsSummary, 2000);
    if (typeof req.body?.isPublic === 'boolean') patch.is_public = req.body.isPublic;

    const { data, error } = await supabase
      .from('archive_repositories')
      .update(patch)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: 'Failed to update repository.' });
    await writeAuditLog(supabase, user, 'update_repository', 'archive_repositories', req.params.id, patch);
    return res.json({ repository: data });
  });

  app.delete('/api/historical-db/admin/repositories/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid repository id.' });
    const { supabase, user } = ctx;

    const { error } = await supabase.from('archive_repositories').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: 'Failed to delete repository.' });
    await writeAuditLog(supabase, user, 'delete_repository', 'archive_repositories', req.params.id);
    return res.json({ ok: true });
  });

  app.patch('/api/historical-db/admin/integrations/:providerKey', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const providerKey = cleanStr(req.params.providerKey, 50);
    if (!providerKey) return res.status(400).json({ error: 'Invalid provider key.' });
    const { supabase, user } = ctx;

    const patch: Record<string, unknown> = {};
    if (typeof req.body?.enabled === 'boolean') patch.enabled = req.body.enabled;
    if (typeof req.body?.notes === 'string') patch.notes = cleanNullableStr(req.body.notes, 400);

    const { data, error } = await supabase
      .from('api_integrations')
      .update(patch)
      .eq('provider_key', providerKey)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: 'Failed to update source integration.' });
    await writeAuditLog(supabase, user, 'update_integration', 'api_integrations', providerKey, patch);
    return res.json({ integration: data });
  });

  app.get('/api/historical-db/admin/citations', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    const qText = cleanFilterToken(req.query.q, 100);
    let query = supabase.from('source_citations').select('*').order('created_at', { ascending: false }).limit(120);
    if (qText) {
      query = query.or(
        `citation_text.ilike.%${qText}%,source_title.ilike.%${qText}%,reference_code.ilike.%${qText}%,source_url.ilike.%${qText}%`
      );
    }
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: 'Failed to load citations.' });
    return res.json({ citations: data || [] });
  });

  app.delete('/api/historical-db/admin/citations/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid citation id.' });
    const { supabase, user } = ctx;
    const { error } = await supabase.from('source_citations').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: 'Failed to delete citation.' });
    await writeAuditLog(supabase, user, 'delete_citation', 'source_citations', req.params.id);
    return res.json({ ok: true });
  });

  // 9. Admin Bulk Import (GEDCOM / CSV / JSON) with Collection Categories, Duplicate Detection & Per-Row Errors
  app.post('/api/historical-db/import', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const sourceFormatRaw = cleanStr(req.body?.sourceFormat || 'csv', 20).toLowerCase();
    const sourceFormat = ['gedcom', 'csv', 'json', 'api', 'manual'].includes(sourceFormatRaw)
      ? sourceFormatRaw
      : 'csv';
    const sourceName = cleanStr(req.body?.sourceName || 'Bulk Import', 200);
    const sourceUrl = cleanSafeUrl(req.body?.sourceUrl);
    const collectionId = isUuid(req.body?.collectionId) ? req.body.collectionId : null;
    const repositoryId = isUuid(req.body?.repositoryId) ? req.body.repositoryId : null;

    const rawCat = cleanStr(req.body?.collectionCategory, 40) as CollectionCategory;
    const defaultCategory: CollectionCategory | null = VALID_CATEGORY_SET.has(rawCat) ? rawCat : null;

    const defaultModuleRaw = cleanStr(req.body?.defaultModuleType || '', 30) as HistoricalModuleType;
    const defaultModule: HistoricalModuleType = VALID_MODULE_SET.has(defaultModuleRaw)
      ? defaultModuleRaw
      : (defaultCategory ? CATEGORY_TO_DEFAULT_MODULE.get(defaultCategory) || 'ancestor' : 'ancestor');

    const incomingRecords: IncomingImportRecord[] = Array.isArray(req.body?.records)
      ? req.body.records.slice(0, 150)
      : [];

    if (incomingRecords.length === 0) {
      return res.status(400).json({ error: 'Provide between 1 and 150 records per import batch.' });
    }

    const rowOffset = Math.max(0, Number(req.body?.rowOffset ?? 0) || 0);
    let jobId: string | null = isUuid(req.body?.jobId) ? req.body.jobId : null;
    if (!jobId) {
      const jobPayload: Record<string, unknown> = {
        collection_id: collectionId,
        collection_category: defaultCategory,
        source_format: sourceFormat,
        source_name: sourceName,
        source_url: sourceUrl,
        status: 'running',
        total_rows: Number(req.body?.totalRowsHint) || incomingRecords.length,
        started_by: user.email || user.uid,
      };
      let jobRes = await supabase.from('import_jobs').insert(jobPayload).select('id').single();
      if (jobRes.error && isMissingColumnError(jobRes.error)) {
        delete jobPayload.collection_category;
        jobRes = await supabase.from('import_jobs').insert(jobPayload).select('id').single();
      }
      if (!jobRes.error && jobRes.data?.id) jobId = jobRes.data.id;
    }

    let importedCount = 0;
    let duplicateCount = 0;
    let skippedCount = 0;
    const errors: string[] = [];
    const errorDetails: Array<{ rowIndex: number; name: string; message: string }> = [];

    for (let idx = 0; idx < incomingRecords.length; idx++) {
      const raw = incomingRecords[idx];
      const globalRowNumber = rowOffset + idx + 1;
      try {
        const rowCatRaw = cleanStr(raw.collectionCategory || defaultCategory || '', 40) as CollectionCategory;
        const rowCategory: CollectionCategory | null = VALID_CATEGORY_SET.has(rowCatRaw) ? rowCatRaw : defaultCategory;
        const modRaw = cleanStr(raw.moduleType || defaultModule, 30) as HistoricalModuleType;
        const moduleType: HistoricalModuleType = VALID_MODULE_SET.has(modRaw) ? modRaw : defaultModule;
        const combinedName =
          cleanStr(raw.fullName, 180) ||
          [cleanStr(raw.firstName, 80), cleanStr(raw.middleName, 80), cleanStr(raw.surname, 80)]
            .filter(Boolean)
            .join(' ');
        if (!combinedName) {
          skippedCount++;
          if (errorDetails.length < 50) {
            errorDetails.push({
              rowIndex: globalRowNumber,
              name: '(blank row)',
              message: 'Skipped: missing person/subject full name.',
            });
          }
          continue;
        }

        const split = splitFullName(combinedName);
        const firstName = cleanNullableStr(raw.firstName, 80) ?? split.firstName;
        const middleName = cleanNullableStr(raw.middleName, 80) ?? split.middleName;
        const surname = cleanNullableStr(raw.surname, 80) ?? split.surname;
        const maidenName = cleanNullableStr(raw.maidenName, 80);

        const birthDate = cleanNullableStr(raw.birthDate, 60);
        const deathDate = cleanNullableStr(raw.deathDate, 60);
        const eventDate = cleanNullableStr(raw.eventDate, 60);
        const parsedBirth = normalizeInternationalDate(raw.birthYear ?? birthDate, raw.calendarSystem);
        const parsedDeath = normalizeInternationalDate(raw.deathYear ?? deathDate, raw.calendarSystem);
        const parsedEvent = normalizeInternationalDate(raw.eventYear ?? eventDate, raw.calendarSystem);
        const birthYear = parsedBirth.eventYear;
        const deathYear = parsedDeath.eventYear;
        const eventYear = parsedEvent.eventYear ?? birthYear ?? deathYear;
        const eventLocation = cleanNullableStr(raw.eventLocation, 200);
        const referenceCode = cleanNullableStr(raw.referenceCode, 140);
        const recSourceUrl = cleanSafeUrl(raw.sourceUrl) ?? sourceUrl;
        const living = isLikelyLiving({
          isLiving: raw.isLiving,
          birthYear,
          birthDate,
          deathYear,
          deathDate,
        });

        const intlNames = extractInternationalNameVariants({
          fullName: combinedName,
          originalName: cleanNullableStr(raw.originalName, 180) || combinedName,
          firstName,
          middleName,
          surname,
          maidenName,
        });
        const resolvedLoc = resolveHistoricalLocation({
          country: cleanNullableStr(raw.country, 100),
          stateProvince: cleanNullableStr(raw.stateProvince, 100),
          county: cleanNullableStr(raw.county, 100),
          city: cleanNullableStr(raw.city, 100),
          eventLocation,
          birthPlace: cleanNullableStr(raw.birthPlace, 180),
          deathPlace: cleanNullableStr(raw.deathPlace, 180),
          historicalJurisdiction: cleanNullableStr(raw.historicalJurisdiction, 120),
          modernCountry: cleanNullableStr(raw.modernCountry, 100),
          worldRegion: cleanNullableStr(raw.worldRegion, 40),
        });
        const extraLocVariants = cleanStrArray(raw.locationVariants, 15, 80);
        const mergedLocVariants = Array.from(new Set([...resolvedLoc.locationVariants, ...extraLocVariants])).slice(0, 20);

        const dedupeHash = computeRecordDedupeHash({
          moduleType,
          fullName: combinedName,
          birthYear,
          eventYear,
          location: eventLocation || raw.birthPlace || raw.deathPlace || null,
          referenceCode,
          sourceUrl: recSourceUrl,
        });

        // 1) Exact dedupe hash match
        const existingExact = await supabase
          .from('historical_records')
          .select('id')
          .eq('dedupe_hash', dedupeHash)
          .limit(1)
          .maybeSingle();

        // 2) Secondary fuzzy duplicate check (names + surname soundex + close years)
        let fuzzyDupId: string | null = null;
        let fuzzyReason = '';
        let fuzzyConfidence = 0.8;
        if (!existingExact.data?.id && surname && firstName) {
          const surnameSx = soundex(surname);
          if (surnameSx) {
            const nearRes = await supabase
              .from('historical_records')
              .select('id, full_name, first_name, surname, birth_year, event_year, event_location, birth_place, source_url, reference_code')
              .eq('module_type', moduleType)
              .eq('surname_soundex', surnameSx)
              .limit(12);
            if (!nearRes.error && nearRes.data) {
              const normTargetFirst = normalizeText(firstName);
              const targetLoc = normalizeText(eventLocation || raw.birthPlace || '');
              for (const cand of nearRes.data as Array<{
                id: string;
                full_name: string;
                first_name?: string | null;
                birth_year?: number | null;
                event_year?: number | null;
                event_location?: string | null;
                birth_place?: string | null;
                source_url?: string | null;
                reference_code?: string | null;
              }>) {
                const candFirst = normalizeText(cand.first_name || cand.full_name.split(' ')[0]);
                const firstMatches = candFirst === normTargetFirst || (soundex(candFirst) !== '' && soundex(candFirst) === soundex(normTargetFirst));
                if (!firstMatches) continue;
                const yrA = birthYear ?? eventYear ?? null;
                const yrB = cand.birth_year ?? cand.event_year ?? null;
                const yearClose = yrA !== null && yrB !== null ? Math.abs(yrA - yrB) <= 2 : yrA === null && yrB === null;
                const sameRef = Boolean(referenceCode && cand.reference_code && normalizeText(referenceCode) === normalizeText(cand.reference_code));
                const sameUrl = Boolean(recSourceUrl && cand.source_url && recSourceUrl === cand.source_url);
                const candLoc = normalizeText(cand.event_location || cand.birth_place || '');
                const locOverlap = Boolean(targetLoc && candLoc && (targetLoc.includes(candLoc) || candLoc.includes(targetLoc)));

                if (sameRef || sameUrl || (yearClose && locOverlap)) {
                  fuzzyDupId = cand.id;
                  fuzzyConfidence = sameRef || sameUrl ? 0.9 : 0.82;
                  fuzzyReason = sameRef || sameUrl
                    ? `Matching name, phonetic surname (${surnameSx}), and source identifier/URL.`
                    : `Matching given name, surname (${surnameSx}), nearby year (${yrB ?? 'n/a'}), and overlapping location.`;
                  break;
                }
              }
            }
          }
        }

        const relatedArr = cleanStrArray(raw.relatedNames, 20, 120);
        const detailObj = (raw.details && typeof raw.details === 'object' ? raw.details : {}) as Record<string, unknown>;
        const extraFamilyNames: string[] = [];
        for (const fk of ['fatherName', 'motherName', 'spouseName', 'headOfHousehold']) {
          if (typeof detailObj[fk] === 'string' && detailObj[fk].trim()) extraFamilyNames.push(detailObj[fk].trim());
        }
        if (Array.isArray(detailObj.spouseNames)) {
          for (const s of detailObj.spouseNames) {
            if (typeof s === 'string' && s.trim()) extraFamilyNames.push(s.trim());
          }
        }
        const mergedRelated = Array.from(new Set([...relatedArr, ...extraFamilyNames])).slice(0, 20);
        const familySummary = cleanNullableStr(
          raw.familySummary || mergedRelated.join('; '),
          500
        );

        const recordPayload: Record<string, unknown> = {
          collection_id: collectionId,
          repository_id: repositoryId,
          collection_category: rowCategory,
          module_type: moduleType,
          subtype: cleanNullableStr(raw.subtype, 80),
          full_name: combinedName,
          first_name: firstName,
          middle_name: middleName,
          surname,
          maiden_name: maidenName,
          name_variants: Array.from(
            new Set([...expandNameVariants(firstName, middleName, surname, maidenName), ...intlNames.variants])
          ).slice(0, 32),
          surname_soundex: soundex(surname || maidenName),
          first_name_soundex: soundex(firstName),
          birth_date: birthDate,
          birth_year: birthYear,
          birth_place: cleanNullableStr(raw.birthPlace, 180),
          death_date: deathDate,
          death_year: deathYear,
          death_place: cleanNullableStr(raw.deathPlace, 180),
          event_date: eventDate,
          event_year: eventYear,
          event_location: eventLocation,
          country: cleanNullableStr(raw.country, 100) || resolvedLoc.modernCountry,
          state_province: cleanNullableStr(raw.stateProvince, 100),
          county: cleanNullableStr(raw.county, 100),
          city: cleanNullableStr(raw.city, 100),
          world_region: resolvedLoc.worldRegion,
          original_name: intlNames.originalName,
          original_language: cleanNullableStr(raw.originalLanguage, 60),
          normalized_name: intlNames.normalizedName,
          calendar_system: parsedEvent.calendarSystem || 'gregorian',
          original_date_text: cleanNullableStr(raw.originalDateText, 120) ?? parsedEvent.originalDateText ?? parsedBirth.originalDateText,
          normalized_year_start: parsedEvent.yearStart ?? parsedBirth.yearStart,
          normalized_year_end: parsedEvent.yearEnd ?? parsedBirth.yearEnd,
          historical_jurisdiction: resolvedLoc.historicalJurisdiction,
          modern_country: resolvedLoc.modernCountry,
          location_variants: mergedLocVariants,
          family_summary: familySummary,
          related_names: mergedRelated,
          reference_code: referenceCode,
          source_title: cleanNullableStr(raw.sourceTitle, 220) ?? sourceName,
          source_url: recSourceUrl,
          transcript: cleanNullableStr(raw.transcript, 6000),
          is_living: living,
          is_private: Boolean(raw.isPrivate),
          is_public: raw.isPublic !== false,
          dedupe_hash: dedupeHash,
          created_by: user.uid,
        };

        let insertRes = await supabase.from('historical_records').insert(recordPayload).select('id').single();
        if (insertRes.error && isMissingColumnError(insertRes.error)) {
          delete recordPayload.world_region;
          delete recordPayload.original_name;
          delete recordPayload.original_language;
          delete recordPayload.normalized_name;
          delete recordPayload.calendar_system;
          delete recordPayload.original_date_text;
          delete recordPayload.normalized_year_start;
          delete recordPayload.normalized_year_end;
          delete recordPayload.historical_jurisdiction;
          delete recordPayload.modern_country;
          delete recordPayload.location_variants;
          insertRes = await supabase.from('historical_records').insert(recordPayload).select('id').single();
          if (insertRes.error && isMissingColumnError(insertRes.error)) {
            delete recordPayload.city;
            delete recordPayload.family_summary;
            insertRes = await supabase.from('historical_records').insert(recordPayload).select('id').single();
            if (insertRes.error && isMissingColumnError(insertRes.error)) {
              delete recordPayload.collection_category;
              insertRes = await supabase.from('historical_records').insert(recordPayload).select('id').single();
            }
          }
        }

        if (insertRes.error || !insertRes.data?.id) {
          skippedCount++;
          const msg = insertRes.error?.message || 'Database rejected row.';
          if (errors.length < 10) errors.push(`Row #${globalRowNumber} (${combinedName}): ${msg}`);
          if (errorDetails.length < 50) {
            errorDetails.push({ rowIndex: globalRowNumber, name: combinedName, message: msg });
          }
          continue;
        }

        const newId = insertRes.data.id as string;
        importedCount++;

        await insertModuleDetails(supabase, newId, moduleType, raw.details || {}, {
          eventYear,
          eventDate,
          fullName: combinedName,
        });

        if (recordPayload.source_title || recSourceUrl || referenceCode) {
          await supabase.from('source_citations').insert({
            record_id: newId,
            collection_id: collectionId,
            repository_id: repositoryId,
            citation_text: [
              recordPayload.source_title,
              referenceCode ? `Ref: ${referenceCode}` : '',
              eventLocation || '',
              eventDate || (eventYear ? String(eventYear) : ''),
            ]
              .filter(Boolean)
              .join(', '),
            source_title: recordPayload.source_title,
            source_url: recSourceUrl,
            reference_code: referenceCode,
            confidence: 'secondary',
            created_by: user.uid,
          });
        }

        const dupTargetId = (existingExact.data?.id as string | undefined) || fuzzyDupId;
        if (dupTargetId) {
          duplicateCount++;
          await supabase.from('record_duplicates').insert({
            primary_record_id: dupTargetId,
            duplicate_record_id: newId,
            dedupe_hash: dedupeHash,
            reason: existingExact.data?.id
              ? `Exact identity, module (${moduleType}), year, location & source hash match.`
              : fuzzyReason,
            confidence: existingExact.data?.id ? 0.95 : fuzzyConfidence,
            status: 'pending',
          });
        }
      } catch (rowErr) {
        skippedCount++;
        const msg = rowErr instanceof Error ? rowErr.message : 'Unexpected row processing error.';
        if (errorDetails.length < 50) {
          errorDetails.push({
            rowIndex: globalRowNumber,
            name: cleanStr(raw.fullName, 100) || `Row ${globalRowNumber}`,
            message: msg,
          });
        }
      }
    }

    if (collectionId && importedCount > 0) {
      const colCount = await supabase
        .from('historical_records')
        .select('id', { count: 'exact', head: true })
        .eq('collection_id', collectionId);
      await supabase
        .from('historical_collections')
        .update({ record_count: colCount.count ?? 0, updated_at: new Date().toISOString() })
        .eq('id', collectionId);
    }

    if (jobId) {
      const isFinal = req.body?.isFinalBatch !== false;
      const existingJob = await supabase.from('import_jobs').select('*').eq('id', jobId).maybeSingle();
      const prevDetails = Array.isArray(existingJob.data?.error_details) ? existingJob.data.error_details : [];
      const mergedDetails = [...prevDetails, ...errorDetails].slice(0, 100);
      const totalImp = (existingJob.data?.imported_rows || 0) + importedCount;
      const totalSkip = (existingJob.data?.skipped_rows || 0) + skippedCount;

      const jobUpdate: Record<string, unknown> = {
        imported_rows: totalImp,
        duplicate_rows: (existingJob.data?.duplicate_rows || 0) + duplicateCount,
        skipped_rows: totalSkip,
        status: isFinal ? (totalSkip > 0 && totalImp === 0 ? 'failed' : totalSkip > 0 ? 'partial' : 'completed') : 'running',
        error_message: errors.length > 0 ? errors.join(' | ') : existingJob.data?.error_message || null,
        error_details: mergedDetails,
        completed_at: isFinal ? new Date().toISOString() : null,
      };
      const upRes = await supabase.from('import_jobs').update(jobUpdate).eq('id', jobId);
      if (upRes.error && isMissingColumnError(upRes.error)) {
        delete jobUpdate.error_details;
        await supabase.from('import_jobs').update(jobUpdate).eq('id', jobId);
      }
    }

    await writeAuditLog(supabase, user, 'bulk_import', 'import_jobs', jobId, {
      sourceFormat,
      sourceName,
      collectionCategory: defaultCategory,
      importedCount,
      duplicateCount,
      skippedCount,
    });

    return res.json({
      jobId,
      importedCount,
      duplicateCount,
      skippedCount,
      errors,
      errorDetails,
    });
  });

  // 10. Authorized External Open-Archive API Sync (strict allowlisted public APIs — zero fake records)
  app.post('/api/historical-db/integrations/sync', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const providerKey = cleanStr(req.body?.providerKey, 40);
    const queryTerm = cleanStr(req.body?.query, 120);
    const collectionId = isUuid(req.body?.collectionId) ? req.body.collectionId : null;
    const rawCat = cleanStr(req.body?.collectionCategory, 40) as CollectionCategory;
    const collectionCategory: CollectionCategory | null = VALID_CATEGORY_SET.has(rawCat) ? rawCat : null;

    if (!queryTerm) return res.status(400).json({ error: 'Search query is required for archive sync.' });

    const allowedProviders = new Set([
      'chronicling_america',
      'loc_collections',
      'internet_archive',
      'open_library',
      'wikidata',
      'nara_catalog',
      'dpla_archive',
      'europeana',
    ]);
    if (!allowedProviders.has(providerKey)) {
      return res.status(400).json({ error: 'Unsupported external archive provider.' });
    }

    const { data: intConfig } = await supabase
      .from('api_integrations')
      .select('provider_key, display_name, auth_env_var, enabled')
      .eq('provider_key', providerKey)
      .maybeSingle();

    if (intConfig && intConfig.enabled === false) {
      return res.status(400).json({
        error: `${intConfig.display_name || providerKey} is currently disabled in Manage Sources.`,
      });
    }

    const authEnvMap: Record<string, string> = {
      nara_catalog: 'NARA_API_KEY',
      dpla_archive: 'DPLA_API_KEY',
      europeana: 'EUROPEANA_API_KEY',
    };
    const requiredEnv = intConfig?.auth_env_var || authEnvMap[providerKey] || '';
    const apiSecret = requiredEnv ? (process.env[requiredEnv] || '').trim() : '';
    if (requiredEnv && !apiSecret) {
      return res.status(400).json({
        error: `${intConfig?.display_name || providerKey} requires server secret ${requiredEnv}. Add it in AI Studio Settings > Secrets before syncing.`,
        requiresSecret: requiredEnv,
      });
    }

    try {
      const encoded = encodeURIComponent(queryTerm);
      const recordsToInsert: IncomingImportRecord[] = [];
      let sourceLabel = intConfig?.display_name || providerKey;
      let providerUrl = '';

      if (providerKey === 'chronicling_america') {
        sourceLabel = 'Chronicling America (Library of Congress)';
        providerUrl = `https://www.loc.gov/collections/chronicling-america/?q=${encoded}&fo=json&c=15`;
        const data = (await fetchJsonWithTimeout(providerUrl)) as {
          results?: Array<{
            title?: string;
            date?: string;
            location?: string[];
            description?: string[];
            url?: string;
          }>;
        };
        for (const item of (data.results || []).slice(0, 15)) {
          if (!item.title) continue;
          const desc = (item.description || []).join(' ');
          recordsToInsert.push({
            moduleType: 'newspaper',
            collectionCategory: collectionCategory || 'historical_newspapers',
            fullName: cleanStr(item.title || queryTerm, 180),
            eventDate: cleanStr(item.date, 60),
            eventYear: extractYear(item.date),
            eventLocation: (item.location || []).join(', ').slice(0, 180),
            country: 'United States',
            sourceTitle: `${item.title || 'Historic Newspaper'}${item.date ? ` (${item.date})` : ''}`.slice(0, 200),
            sourceUrl: cleanSafeUrl(item.url) || '',
            transcript: cleanStr(desc, 2000),
            details: {
              articleType: 'news_article',
              publicationName: item.title,
              publishDate: item.date,
              excerpt: cleanStr(desc, 1500),
            },
          });
        }
      } else if (providerKey === 'loc_collections') {
        sourceLabel = 'Library of Congress Digital Collections';
        providerUrl = `https://www.loc.gov/search/?q=${encoded}&fo=json&c=15`;
        const data = (await fetchJsonWithTimeout(providerUrl)) as {
          results?: Array<{
            title?: string;
            date?: string;
            location?: string[];
            description?: string[];
            url?: string;
          }>;
        };
        for (const item of (data.results || []).slice(0, 15)) {
          if (!item.title) continue;
          recordsToInsert.push({
            moduleType: 'media',
            collectionCategory: collectionCategory || undefined,
            fullName: cleanStr(item.title, 180),
            eventDate: cleanStr(item.date, 60),
            eventYear: extractYear(item.date),
            eventLocation: (item.location || []).join(', ').slice(0, 180),
            sourceTitle: cleanStr(item.title, 200),
            sourceUrl: cleanSafeUrl(item.url) || '',
            transcript: (item.description || []).join(' ').slice(0, 2000),
            details: {
              mediaType: 'document',
              caption: (item.description || []).join(' ').slice(0, 900),
            },
          });
        }
      } else if (providerKey === 'internet_archive') {
        sourceLabel = 'Internet Archive Historical Texts';
        providerUrl = `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype%3Atexts&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&fl%5B%5D=creator&fl%5B%5D=description&rows=15&output=json`;
        const data = (await fetchJsonWithTimeout(providerUrl)) as {
          response?: {
            docs?: Array<{
              identifier?: string;
              title?: string;
              year?: string | number;
              creator?: string | string[];
              description?: string | string[];
            }>;
          };
        };
        for (const docItem of (data.response?.docs || []).slice(0, 15)) {
          if (!docItem.identifier || !docItem.title) continue;
          const desc = Array.isArray(docItem.description) ? docItem.description.join(' ') : docItem.description || '';
          recordsToInsert.push({
            moduleType: 'ancestor',
            collectionCategory: collectionCategory || undefined,
            fullName: cleanStr(docItem.title, 180),
            eventYear: extractYear(docItem.year),
            sourceTitle: cleanStr(docItem.title, 200),
            sourceUrl: `https://archive.org/details/${encodeURIComponent(docItem.identifier)}`,
            referenceCode: docItem.identifier,
            transcript: cleanStr(desc, 2000),
            details: { biography: cleanStr(desc, 1500) },
          });
        }
      } else if (providerKey === 'open_library') {
        sourceLabel = 'Open Library Historical Catalog';
        providerUrl = `https://openlibrary.org/search.json?q=${encoded}&limit=15`;
        const data = (await fetchJsonWithTimeout(providerUrl)) as {
          docs?: Array<{
            key?: string;
            title?: string;
            author_name?: string[];
            first_publish_year?: number;
          }>;
        };
        for (const docItem of (data.docs || []).slice(0, 15)) {
          if (!docItem.title) continue;
          recordsToInsert.push({
            moduleType: 'ancestor',
            collectionCategory: collectionCategory || undefined,
            fullName: cleanStr(docItem.title, 180),
            eventYear: extractYear(docItem.first_publish_year),
            sourceTitle: `${docItem.title}${docItem.author_name?.[0] ? ` — ${docItem.author_name[0]}` : ''}`.slice(0, 200),
            sourceUrl: docItem.key ? `https://openlibrary.org${docItem.key}` : '',
            referenceCode: docItem.key || '',
            transcript: docItem.author_name ? `Author(s): ${docItem.author_name.join(', ')}` : '',
          });
        }
      } else if (providerKey === 'wikidata') {
        sourceLabel = 'Wikidata Historical Entities';
        providerUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&limit=12&format=json`;
        const data = (await fetchJsonWithTimeout(providerUrl)) as {
          search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string }>;
        };
        for (const ent of (data.search || []).slice(0, 12)) {
          if (!ent.label) continue;
          recordsToInsert.push({
            moduleType: 'ancestor',
            collectionCategory: collectionCategory || 'international',
            fullName: cleanStr(ent.label, 180),
            sourceTitle: `Wikidata: ${ent.label} (${ent.id || ''})`,
            sourceUrl: ent.id ? `https://www.wikidata.org/wiki/${encodeURIComponent(ent.id)}` : '',
            referenceCode: ent.id || '',
            transcript: cleanStr(ent.description, 1000),
            details: { biography: cleanStr(ent.description, 1000) },
          });
        }
      } else if (providerKey === 'nara_catalog') {
        sourceLabel = 'U.S. National Archives (NARA) Catalog API';
        providerUrl = `https://catalog.archives.gov/api/v2/records/search?q=${encoded}&limit=15`;
        const data = (await fetchJsonWithTimeout(providerUrl, 12000, { 'x-api-key': apiSecret })) as {
          body?: {
            hits?: {
              hits?: Array<{
                _id?: string;
                _source?: {
                  record?: {
                    title?: string;
                    naId?: string | number;
                    scopeAndContentNote?: string;
                    productionDates?: Array<{ logicalDate?: string }>;
                  };
                };
              }>;
            };
          };
        };
        for (const hit of (data.body?.hits?.hits || []).slice(0, 15)) {
          const rec = hit._source?.record;
          const naId = String(rec?.naId || hit._id || '');
          if (!rec?.title) continue;
          const rawDate = rec.productionDates?.[0]?.logicalDate || '';
          recordsToInsert.push({
            moduleType: collectionCategory ? CATEGORY_TO_DEFAULT_MODULE.get(collectionCategory) || 'media' : 'media',
            collectionCategory: collectionCategory || undefined,
            fullName: cleanStr(rec.title, 180),
            eventDate: cleanStr(rawDate, 60),
            eventYear: extractYear(rawDate),
            country: 'United States',
            sourceTitle: cleanStr(rec.title, 200),
            sourceUrl: naId ? `https://catalog.archives.gov/id/${encodeURIComponent(naId)}` : '',
            referenceCode: naId ? `NARA-${naId}` : '',
            transcript: cleanStr(rec.scopeAndContentNote, 2000),
          });
        }
      } else if (providerKey === 'dpla_archive') {
        sourceLabel = 'Digital Public Library of America (DPLA)';
        providerUrl = `https://api.dp.la/v2/items?q=${encoded}&page_size=15`;
        const fetchUrl = `${providerUrl}&api_key=${encodeURIComponent(apiSecret)}`;
        const data = (await fetchJsonWithTimeout(fetchUrl)) as {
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
        for (const docItem of (data.docs || []).slice(0, 15)) {
          const sr = docItem.sourceResource;
          const title = Array.isArray(sr?.title) ? sr?.title[0] : sr?.title;
          if (!title) continue;
          const rawDate = Array.isArray(sr?.date) ? sr?.date[0]?.displayDate || '' : sr?.date?.displayDate || '';
          const desc = Array.isArray(sr?.description) ? sr?.description.join(' ') : sr?.description || '';
          const sp = sr?.spatial?.[0];
          recordsToInsert.push({
            moduleType: collectionCategory ? CATEGORY_TO_DEFAULT_MODULE.get(collectionCategory) || 'media' : 'media',
            collectionCategory: collectionCategory || undefined,
            fullName: cleanStr(title, 180),
            eventDate: cleanStr(rawDate, 60),
            eventYear: extractYear(rawDate),
            eventLocation: cleanStr(sp?.name, 160),
            stateProvince: cleanStr(sp?.state, 100),
            country: cleanStr(sp?.country || 'United States', 100),
            sourceTitle: cleanStr(title, 200),
            sourceUrl: cleanSafeUrl(docItem.isShownAt) || (docItem.id ? `https://dp.la/item/${encodeURIComponent(docItem.id)}` : ''),
            referenceCode: docItem.id || '',
            transcript: cleanStr(desc, 2000),
          });
        }
      } else if (providerKey === 'europeana') {
        sourceLabel = 'Europeana — European Cultural & Historical Collections';
        providerUrl = `https://api.europeana.eu/record/v2/search.json?query=${encoded}&rows=15`;
        const fetchUrl = `${providerUrl}&wskey=${encodeURIComponent(apiSecret)}`;
        const data = (await fetchJsonWithTimeout(fetchUrl)) as {
          items?: Array<{
            id?: string;
            title?: string[];
            year?: string[];
            country?: string[];
            guid?: string;
            dcDescription?: string[];
          }>;
        };
        for (const item of (data.items || []).slice(0, 15)) {
          const title = item.title?.[0];
          if (!title) continue;
          recordsToInsert.push({
            moduleType: 'ancestor',
            collectionCategory: collectionCategory || 'international',
            fullName: cleanStr(title, 180),
            eventYear: extractYear(item.year?.[0]),
            country: cleanStr(item.country?.[0], 100),
            sourceTitle: cleanStr(title, 200),
            sourceUrl: cleanSafeUrl(item.guid) || (item.id ? `https://www.europeana.eu/item${item.id}` : ''),
            referenceCode: item.id || '',
            transcript: cleanStr((item.dcDescription || []).join(' '), 2000),
          });
        }
      }

      if (recordsToInsert.length === 0) {
        await supabase
          .from('api_integrations')
          .update({ last_synced_at: new Date().toISOString(), last_status: '0 results returned' })
          .eq('provider_key', providerKey);
        return res.json({
          providerKey,
          fetchedCount: 0,
          importedCount: 0,
          duplicateCount: 0,
          message: `${sourceLabel} returned 0 matching records for "${queryTerm}".`,
        });
      }

      const jobInsert: Record<string, unknown> = {
        collection_id: collectionId,
        collection_category: collectionCategory || recordsToInsert[0]?.collectionCategory || null,
        source_format: 'api',
        source_name: `${sourceLabel}: "${queryTerm}"`,
        source_url: providerUrl,
        status: 'running',
        total_rows: recordsToInsert.length,
        started_by: user.email || user.uid,
      };
      let jobRes = await supabase.from('import_jobs').insert(jobInsert).select('id').single();
      if (jobRes.error && isMissingColumnError(jobRes.error)) {
        delete jobInsert.collection_category;
        jobRes = await supabase.from('import_jobs').insert(jobInsert).select('id').single();
      }

      let importedCount = 0;
      let duplicateCount = 0;
      for (const r of recordsToInsert) {
        const modType: HistoricalModuleType = VALID_MODULE_SET.has(r.moduleType as HistoricalModuleType)
          ? (r.moduleType as HistoricalModuleType)
          : 'ancestor';
        const fullName = cleanStr(r.fullName, 180);
        if (!fullName) continue;
        const split = splitFullName(fullName);
        const eventYear = extractYear(r.eventYear);
        const dedupeHash = computeRecordDedupeHash({
          moduleType: modType,
          fullName,
          eventYear,
          location: r.eventLocation || null,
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
          collection_id: collectionId,
          collection_category: r.collectionCategory || collectionCategory || null,
          module_type: modType,
          full_name: fullName,
          first_name: split.firstName,
          middle_name: split.middleName,
          surname: split.surname,
          name_variants: expandNameVariants(split.firstName, split.middleName, split.surname),
          surname_soundex: soundex(split.surname),
          first_name_soundex: soundex(split.firstName),
          event_date: cleanNullableStr(r.eventDate, 60),
          event_year: eventYear,
          event_location: cleanNullableStr(r.eventLocation, 200),
          country: cleanNullableStr(r.country, 100),
          state_province: cleanNullableStr(r.stateProvince, 100),
          reference_code: cleanNullableStr(r.referenceCode, 140),
          source_title: cleanNullableStr(r.sourceTitle, 220) ?? sourceLabel,
          source_url: cleanSafeUrl(r.sourceUrl),
          transcript: cleanNullableStr(r.transcript, 6000),
          is_living: false,
          is_private: false,
          is_public: true,
          dedupe_hash: dedupeHash,
          created_by: user.uid,
        };
        let inserted = await supabase.from('historical_records').insert(recPayload).select('id').single();
        if (inserted.error && isMissingColumnError(inserted.error)) {
          delete recPayload.collection_category;
          inserted = await supabase.from('historical_records').insert(recPayload).select('id').single();
        }

        if (!inserted.error && inserted.data?.id) {
          importedCount++;
          await insertModuleDetails(supabase, inserted.data.id, modType, r.details || {}, {
            eventYear,
            eventDate: r.eventDate || null,
            fullName,
          });
          if (recPayload.source_title || recPayload.source_url || recPayload.reference_code) {
            await supabase.from('source_citations').insert({
              record_id: inserted.data.id,
              collection_id: collectionId,
              citation_text: String(recPayload.source_title || sourceLabel),
              source_title: String(recPayload.source_title || sourceLabel),
              source_url: recPayload.source_url as string | null,
              reference_code: recPayload.reference_code as string | null,
              confidence: 'secondary',
              created_by: user.uid,
            });
          }
          if (existingDup.data?.id) {
            duplicateCount++;
            await supabase.from('record_duplicates').insert({
              primary_record_id: existingDup.data.id,
              duplicate_record_id: inserted.data.id,
              dedupe_hash: dedupeHash,
              reason: `Matching ${sourceLabel} sync entry.`,
              confidence: 0.9,
              status: 'pending',
            });
          }
        }
      }

      if (collectionId && importedCount > 0) {
        const colCount = await supabase
          .from('historical_records')
          .select('id', { count: 'exact', head: true })
          .eq('collection_id', collectionId);
        await supabase
          .from('historical_collections')
          .update({ record_count: colCount.count ?? 0, updated_at: new Date().toISOString() })
          .eq('id', collectionId);
      }

      if (jobRes.data?.id) {
        await supabase
          .from('import_jobs')
          .update({
            imported_rows: importedCount,
            duplicate_rows: duplicateCount,
            status: 'completed',
            completed_at: new Date().toISOString(),
          })
          .eq('id', jobRes.data.id);
      }

      await supabase
        .from('api_integrations')
        .update({
          last_synced_at: new Date().toISOString(),
          last_status: `Imported ${importedCount} record(s) for "${queryTerm}"`,
        })
        .eq('provider_key', providerKey);

      await writeAuditLog(supabase, user, 'api_sync', 'api_integrations', providerKey, {
        queryTerm,
        importedCount,
        duplicateCount,
      });

      return res.json({
        providerKey,
        fetchedCount: recordsToInsert.length,
        importedCount,
        duplicateCount,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'External archive sync failed.';
      await supabase
        .from('api_integrations')
        .update({ last_synced_at: new Date().toISOString(), last_status: `Error: ${msg.slice(0, 120)}` })
        .eq('provider_key', providerKey);
      return res.status(502).json({ error: msg });
    }
  });

  // 11. Admin Overview Dashboard
  app.get('/api/historical-db/admin/overview', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const dupFilter = cleanStr(req.query.dupStatus || 'pending', 30);

    try {
      let dupsQuery = supabase
        .from('record_duplicates')
        .select(
          '*, primary:primary_record_id(id, full_name, module_type, birth_year, death_year, event_year, event_location, birth_place, source_title, source_url, reference_code), duplicate:duplicate_record_id(id, full_name, module_type, birth_year, death_year, event_year, event_location, birth_place, source_title, source_url, reference_code)'
        )
        .order('created_at', { ascending: false })
        .limit(80);
      if (dupFilter && dupFilter !== 'all' && VALID_DUP_STATUSES.has(dupFilter)) {
        dupsQuery = dupsQuery.eq('status', dupFilter);
      }

      const [
        collectionsRes,
        reposRes,
        jobsRes,
        dupsRes,
        pendingDupCountRes,
        integrationsRes,
        citationsRes,
        auditRes,
        livingCountRes,
        privateCountRes,
        totalCountRes,
      ] = await Promise.all([
        supabase.from('historical_collections').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('archive_repositories').select('*').order('name', { ascending: true }).limit(200),
        supabase.from('import_jobs').select('*').order('started_at', { ascending: false }).limit(80),
        dupsQuery,
        supabase.from('record_duplicates').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
        supabase.from('api_integrations').select('*').order('display_name', { ascending: true }),
        supabase.from('source_citations').select('*').order('created_at', { ascending: false }).limit(80),
        supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(40),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('is_living', true),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('is_private', true),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }),
      ]);

      const integrationKeyStatus: Record<string, boolean> = {};
      for (const item of integrationsRes.data || []) {
        const envName = (item as { auth_env_var?: string | null }).auth_env_var;
        integrationKeyStatus[(item as { provider_key: string }).provider_key] = envName
          ? Boolean((process.env[envName] || '').trim())
          : true;
      }

      return res.json({
        stats: {
          totalRecords: totalCountRes.count ?? 0,
          livingProtectedCount: livingCountRes.count ?? 0,
          privateCount: privateCountRes.count ?? 0,
          collectionsCount: collectionsRes.data?.length ?? 0,
          pendingDuplicatesCount: pendingDupCountRes.count ?? 0,
        },
        collections: collectionsRes.data || [],
        repositories: reposRes.data || [],
        importJobs: jobsRes.data || [],
        duplicates: dupsRes.data || [],
        integrations: integrationsRes.data || [],
        integrationKeyStatus,
        citations: citationsRes.data || [],
        auditLogs: auditRes.data || [],
      });
    } catch (err) {
      console.error('Admin overview error:', err);
      return res.status(500).json({ error: 'Failed to load administrator overview.' });
    }
  });

  // 12. Admin Duplicate Resolution (including safe duplicate removal)
  app.patch('/api/historical-db/admin/duplicates/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid duplicate id.' });
    const status = cleanStr(req.body?.status, 30);
    if (!VALID_DUP_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid status.' });
    const deleteDuplicateRecord = Boolean(req.body?.deleteDuplicateRecord);

    const { supabase, user } = ctx;
    const { data: existingDup } = await supabase
      .from('record_duplicates')
      .select('id, duplicate_record_id, primary_record_id')
      .eq('id', req.params.id)
      .maybeSingle();

    const { data, error } = await supabase
      .from('record_duplicates')
      .update({
        status: deleteDuplicateRecord ? 'merged' : status,
        reviewed_by: user.email || user.uid,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: 'Failed to update duplicate status.' });

    if (deleteDuplicateRecord && existingDup?.duplicate_record_id && existingDup.duplicate_record_id !== existingDup.primary_record_id) {
      await supabase.from('historical_records').delete().eq('id', existingDup.duplicate_record_id);
    }

    await writeAuditLog(supabase, user, 'review_duplicate', 'record_duplicates', req.params.id, {
      status,
      deleteDuplicateRecord,
    });
    return res.json({ duplicate: data });
  });

  // 13. Admin Delete Record
  app.delete('/api/historical-db/admin/records/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record id.' });
    const { supabase, user } = ctx;

    const { error } = await supabase.from('historical_records').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: 'Failed to delete record.' });
    await writeAuditLog(supabase, user, 'delete_record', 'historical_records', req.params.id);
    return res.json({ ok: true });
  });

  // 14. Admin Full Database Backup Export (JSON snapshot)
  app.get('/api/historical-db/admin/backup', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    try {
      const [migrations, repositories, collections, records, citations, importJobs, apiIntegrations, duplicates, contributions] = await Promise.all([
        supabase.from('schema_migrations').select('*'),
        supabase.from('archive_repositories').select('*').limit(1000),
        supabase.from('historical_collections').select('*').limit(1000),
        supabase.from('historical_records').select('*').limit(5000),
        supabase.from('source_citations').select('*').limit(5000),
        supabase.from('import_jobs').select('*').order('started_at', { ascending: false }).limit(500),
        supabase.from('api_integrations').select('provider_key, display_name, base_url, documentation_url, auth_env_var, enabled, country, region, access_method, terms_and_licensing, notes').limit(500),
        supabase.from('record_duplicates').select('*').limit(1000),
        supabase.from('historical_contributions').select('id, contributor_user_id, contributor_name, module_type, full_name, birth_date, death_date, source_title, original_location, description, licensing_info, status, published_record_id, created_at').limit(1000),
      ]);

      await writeAuditLog(supabase, user, 'export_backup', 'database', null, {
        recordsCount: records.data?.length ?? 0,
      });

      const snapshot = {
        formatVersion: 'heritage-ledger-backup-v2',
        exportedAt: new Date().toISOString(),
        exportedBy: user.email || user.uid,
        schemaMigrations: migrations.data || [],
        repositories: repositories.data || [],
        collections: collections.data || [],
        records: records.data || [],
        citations: citations.data || [],
        importJobs: importJobs.data || [],
        apiIntegrations: apiIntegrations.data || [],
        recordDuplicates: duplicates.data || [],
        contributions: contributions.error ? [] : (contributions.data || []),
      };

      const serializedSnapshot = JSON.stringify(snapshot, null, 2);
      const checksum = crypto.createHash('sha256').update(serializedSnapshot).digest('hex');
      await supabase.from('backup_snapshots_log').insert({
        operation: 'export',
        format_version: 'heritage-ledger-backup-v2',
        record_count: records.data?.length ?? 0,
        collection_count: collections.data?.length ?? 0,
        size_bytes: Buffer.byteLength(serializedSnapshot, 'utf8'),
        sha256_checksum: checksum,
        verified: true,
        performed_by: user.email || user.uid,
        notes: `Exported ${records.data?.length ?? 0} records and ${collections.data?.length ?? 0} collections.`,
      });

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="heritage-ledger-supabase-backup-${new Date().toISOString().slice(0, 10)}.json"`
      );
      return res.send(serializedSnapshot);
    } catch {
      return res.status(500).json({ error: 'Failed to export database backup.' });
    }
  });

  // 15. Step 3 Historical Record Source Connector System (directory, testing, paginated background imports, pause/resume/retry)
  registerSourceConnectorRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  });

  // 16. Step 5 Historical Documents & Photographs Cloud Storage Archive
  registerMediaArchiveRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanFilterToken,
    cleanSafeUrl,
    cleanStrArray,
  });

  // 17. Step 6 International Genealogy Database (10-Region Catalog, Multi-Calendar, Multilingual, & Admin Custom Sources)
  registerInternationalRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanStrArray,
  });

  // 18. Step 8 Community Record Contribution Center
  registerCommunityContributionRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  });

  // 19. Step 9 Master Database Administration
  registerMasterAdminRoutes(app, {
    getSupabaseClient,
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  });

  // 20. Step 10 Public Genealogy Discovery (public pages, sitemap.xml, robots.txt)
  registerPublicDiscoveryRoutes(app, {
    getSupabaseClient,
    isUuid,
    cleanStr,
  });

  // 21. Step 13 Membership, Billing, Family Research Groups & Business Admin System
  registerMembershipRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    writeAuditLog,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  });

  // 22. Step 15 Historical Database Expansion & Long-Term Growth System
  registerDatabaseExpansionRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
    latencyTracker: options.latencyTracker,
  });

  // 23. Direct PostgreSQL Connection & Migration Routes
  registerPgConnectorRoutes(app, {
    requireAdmin,
  });
}
