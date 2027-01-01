import { auth } from './firebase';
import {
  fetchArchiveExportBlob,
  handleFirestoreApiRequest,
  invalidateArchiveCache,
  shouldHandleViaFirestore,
  uploadFirestoreMediaFormData,
} from './firestoreArchiveRouter';

export { fetchArchiveExportBlob, invalidateArchiveCache, uploadFirestoreMediaFormData };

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

export type CollectionApprovalStatus = 'pending_review' | 'approved' | 'rejected';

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

export function collectionCategoryLabel(id?: string | null): string {
  if (!id) return 'Uncategorized';
  return COLLECTION_CATEGORIES.find((c) => c.id === id)?.label || id;
}

export interface HistoricalModuleInfo {
  id: HistoricalModuleType;
  label: string;
  shortLabel: string;
  description: string;
  detailTable: string | null;
  count: number;
}

export interface ConnectedSourceSummary {
  providerKey: string;
  displayName: string;
  recordsImported: number;
  lastSyncedAt: string | null;
  requiresKey: boolean;
}

export interface HistoricalDbStatus {
  configured: boolean;
  schemaReady: boolean;
  migrationVersion: string | null;
  isAdmin: boolean;
  canBootstrapAdmin: boolean;
  totalRecords: number;
  totalCollections: number;
  totalRepositories: number;
  connectedSources?: ConnectedSourceSummary[];
  modules: HistoricalModuleInfo[];
  error?: string;
}

export interface HistoricalDbRecord {
  id: string;
  collection_id?: string | null;
  collection_category?: CollectionCategory | null;
  repository_id?: string | null;
  module_type: HistoricalModuleType;
  subtype?: string | null;
  full_name: string;
  first_name?: string | null;
  middle_name?: string | null;
  surname?: string | null;
  maiden_name?: string | null;
  name_variants?: string[];
  birth_date?: string | null;
  birth_year?: number | null;
  birth_place?: string | null;
  death_date?: string | null;
  death_year?: number | null;
  death_place?: string | null;
  event_date?: string | null;
  event_year?: number | null;
  event_location?: string | null;
  country?: string | null;
  state_province?: string | null;
  county?: string | null;
  city?: string | null;
  world_region?: WorldRegionId | string | null;
  original_name?: string | null;
  original_language?: string | null;
  normalized_name?: string | null;
  calendar_system?: CalendarSystemId | string | null;
  original_date_text?: string | null;
  normalized_year_start?: number | null;
  normalized_year_end?: number | null;
  historical_jurisdiction?: string | null;
  modern_country?: string | null;
  location_variants?: string[];
  family_summary?: string | null;
  related_names?: string[];
  reference_code?: string | null;
  source_title?: string | null;
  source_url?: string | null;
  source_provider_key?: string | null;
  license_note?: string | null;
  transcript?: string | null;
  is_living?: boolean;
  is_private?: boolean;
  is_public?: boolean;
  created_at?: string;
  primary_citation?: string | null;
  citation_confidence?: string | null;
  accessed_at?: string | null;
  media_url?: string | null;
  media_type?: string | null;
  media_mime_type?: string | null;
  media_caption?: string | null;
  media_rights?: string | null;
  collection_title?: string | null;
  repository_name?: string | null;
}

export interface HistoricalMediaRow {
  record_id: string;
  media_type: string;
  document_category?: DocumentCategory | null;
  file_url?: string | null;
  storage_path?: string | null;
  storage_bucket?: string | null;
  original_filename?: string | null;
  file_size_bytes?: number | null;
  sha256_checksum?: string | null;
  mime_type?: string | null;
  photographer_or_creator?: string | null;
  date_taken?: string | null;
  caption?: string | null;
  rights_statement?: string | null;
  license_type?: string | null;
  rights_confirmed?: boolean;
  allow_download?: boolean;
  tagged_people?: string[];
  tagged_places?: string[];
  tagged_dates?: string[];
  tagged_events?: string[];
}

export type DocumentCategory =
  | 'photograph'
  | 'scanned_document'
  | 'newspaper_page'
  | 'census_document'
  | 'vital_certificate'
  | 'military_record'
  | 'cemetery_photo'
  | 'land_probate_scan'
  | 'church_register'
  | 'map_letter'
  | 'other';

export const DOCUMENT_CATEGORIES: Array<{ id: DocumentCategory; label: string }> = [
  { id: 'photograph', label: 'Historical Photograph' },
  { id: 'scanned_document', label: 'Scanned Document' },
  { id: 'newspaper_page', label: 'Newspaper Page / Obituary' },
  { id: 'census_document', label: 'Census Document' },
  { id: 'vital_certificate', label: 'Vital Certificate (Birth/Marriage/Death)' },
  { id: 'military_record', label: 'Military Record' },
  { id: 'cemetery_photo', label: 'Cemetery / Headstone Photograph' },
  { id: 'land_probate_scan', label: 'Land Deed / Will / Probate' },
  { id: 'church_register', label: 'Church / Baptism Register' },
  { id: 'map_letter', label: 'Historical Map / Letter' },
  { id: 'other', label: 'Other Archival Material' },
];

export function documentCategoryLabel(id?: string | null): string {
  if (!id) return 'Archival Document';
  return DOCUMENT_CATEGORIES.find((c) => c.id === id)?.label || id;
}

export const LICENSE_TYPE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'public_domain', label: 'Public Domain (Expired Copyright / Pre-1929)' },
  { id: 'open_government', label: 'Open Government / Public Archive Record' },
  { id: 'cc0', label: 'Creative Commons CC0 (No Rights Reserved)' },
  { id: 'cc_by', label: 'Creative Commons CC-BY (Attribution)' },
  { id: 'cc_by_sa', label: 'Creative Commons CC-BY-SA (ShareAlike)' },
  { id: 'authorized_permission', label: 'Authorized Archive / Rights-Holder Permission' },
  { id: 'fair_research_restricted', label: 'Authorized View-Only (Download Disabled)' },
];

export interface HistoricalDocumentItem {
  recordId: string;
  title: string;
  documentCategory: DocumentCategory;
  mediaType: string;
  eventDate: string | null;
  eventYear: number | null;
  eventLocation: string | null;
  country: string | null;
  stateProvince: string | null;
  county: string | null;
  city: string | null;
  collectionId: string | null;
  collectionTitle: string | null;
  repositoryId: string | null;
  repositoryName: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  referenceCode: string | null;
  citationText: string | null;
  caption: string | null;
  photographerOrCreator: string | null;
  dateTaken: string | null;
  rightsStatement: string | null;
  licenseType: string | null;
  rightsConfirmed: boolean;
  allowDownload: boolean;
  isLiving: boolean;
  isPrivate: boolean;
  isPublic: boolean;
  masked: boolean;
  mimeType: string | null;
  originalFilename: string | null;
  fileSizeBytes: number | null;
  sha256Checksum: string | null;
  hasCloudFile: boolean;
  externalUrl: string | null;
  previewUrl: string | null;
  isImage: boolean;
  isPdf: boolean;
  taggedPeople: string[];
  taggedPlaces: string[];
  taggedDates: string[];
  taggedEvents: string[];
  createdAt: string | null;
}

export interface DocumentAccessInfo {
  recordId: string;
  mimeType: string;
  originalFilename: string;
  allowDownload: boolean;
  isImage: boolean;
  isPdf: boolean;
  previewUrl: string | null;
  downloadUrl: string | null;
}

export interface RecordComparisonResult {
  recordId: string;
  protected: boolean;
  score: number;
  confidenceLevel: 'high' | 'moderate' | 'low';
  evidence: string[];
  differences: string[];
  autoMerged: false;
}

export interface HistoricalCollection {
  id: string;
  repository_id?: string | null;
  slug: string;
  title: string;
  module_type: HistoricalModuleType;
  category?: CollectionCategory;
  approval_status?: CollectionApprovalStatus;
  approved_by?: string | null;
  approved_at?: string | null;
  review_notes?: string | null;
  description?: string | null;
  date_start_year?: number | null;
  date_end_year?: number | null;
  country?: string | null;
  state_province?: string | null;
  county?: string | null;
  source_url?: string | null;
  license_note?: string | null;
  record_count: number;
  is_public: boolean;
  protect_living: boolean;
  created_at: string;
}

export interface ArchiveRepository {
  id: string;
  name: string;
  repository_level: string;
  country?: string | null;
  state_province?: string | null;
  county?: string | null;
  city?: string | null;
  website_url?: string | null;
  contact_info?: string | null;
  holdings_summary?: string | null;
  api_endpoint?: string | null;
  is_public: boolean;
}

export interface ImportRowError {
  rowIndex: number;
  name: string;
  message: string;
}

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
}> = [
  { id: 'census_population', label: 'Census and population records' },
  { id: 'vital_records', label: 'Birth, death, and marriage records' },
  { id: 'immigration_passenger', label: 'Immigration and passenger records' },
  { id: 'military', label: 'Military records' },
  { id: 'cemetery_burial', label: 'Cemetery and burial records' },
  { id: 'newspapers_obituaries', label: 'Newspapers and obituaries' },
  { id: 'church_religious', label: 'Church and religious records' },
  { id: 'land_property', label: 'Land and property records' },
  { id: 'probate_wills', label: 'Probate and wills' },
  { id: 'historical_photographs', label: 'Historical photographs' },
  { id: 'international_archives', label: 'International archives' },
];

export function worldwideCategoryLabel(id: string): string {
  return WORLDWIDE_SOURCE_CATEGORIES.find((c) => c.id === id)?.label || id;
}

export interface SourceConnectorEntry {
  providerKey: string;
  displayName: string;
  baseUrl: string;
  country: string;
  region: string;
  recordCategories: WorldwideSourceCategory[];
  accessMethod: 'public_api' | 'government_api' | 'open_dataset' | 'bulk_download';
  authEnvVar: string | null;
  hasApiKey: boolean;
  requiresApproval: boolean;
  enabled: boolean;
  connectionStatus: 'connected' | 'requires_key' | 'requires_approval' | 'disabled' | 'error';
  lastSyncedAt: string | null;
  lastStatus: string | null;
  recordsImported: number;
  termsAndLicensing: string;
  documentationUrl: string;
  supportsPagination: boolean;
  supportsBulkDownload: boolean;
  supportsLiveConnector?: boolean;
  isCustom?: boolean;
  worldRegion?: string | null;
  institutionType?: string | null;
  notes: string;
}

export interface ImportJob {
  id: string;
  collection_id?: string | null;
  collection_category?: string | null;
  provider_key?: string | null;
  source_format: string;
  source_name: string;
  source_url?: string | null;
  status: string;
  total_rows: number;
  imported_rows: number;
  duplicate_rows: number;
  skipped_rows: number;
  current_page?: number;
  max_pages?: number;
  next_cursor?: string | null;
  progress_pct?: number;
  retry_count?: number;
  pause_requested?: boolean;
  source_terms?: string | null;
  workerActive?: boolean;
  error_message?: string | null;
  error_details?: ImportRowError[];
  started_by?: string | null;
  started_at: string;
  completed_at?: string | null;
}

export interface DuplicateRecordPreview {
  id: string;
  full_name: string;
  module_type: string;
  birth_year?: number | null;
  death_year?: number | null;
  event_year?: number | null;
  event_location?: string | null;
  birth_place?: string | null;
  source_title?: string | null;
  source_url?: string | null;
  reference_code?: string | null;
}

export interface DuplicateCandidate {
  id: string;
  reason: string;
  confidence: number;
  status: string;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  created_at: string;
  primary?: DuplicateRecordPreview | null;
  duplicate?: DuplicateRecordPreview | null;
}

export interface ApiIntegrationItem {
  id: string;
  provider_key: string;
  display_name: string;
  base_url: string;
  auth_env_var?: string | null;
  enabled: boolean;
  last_synced_at?: string | null;
  last_status?: string | null;
  notes?: string | null;
}

export interface AdminCitationItem {
  id: string;
  record_id?: string | null;
  collection_id?: string | null;
  repository_id?: string | null;
  citation_text: string;
  source_title?: string | null;
  source_url?: string | null;
  reference_code?: string | null;
  confidence?: string;
  created_at: string;
}

export interface AuditLogItem {
  id: string;
  actor_email?: string | null;
  action: string;
  entity_type: string;
  created_at: string;
}

export interface AdminOverviewData {
  stats: {
    totalRecords: number;
    livingProtectedCount: number;
    privateCount: number;
    collectionsCount: number;
    pendingDuplicatesCount: number;
  };
  collections: HistoricalCollection[];
  repositories: ArchiveRepository[];
  importJobs: ImportJob[];
  duplicates: DuplicateCandidate[];
  integrations: ApiIntegrationItem[];
  integrationKeyStatus?: Record<string, boolean>;
  citations?: AdminCitationItem[];
  auditLogs: AuditLogItem[];
}

export interface ProfileMatchItem {
  record: HistoricalDbRecord;
  score: number;
  confidenceLevel: 'high' | 'moderate' | 'low';
  evidence: string[];
  differences?: string[];
  autoMerged?: boolean;
}

export interface ProfileMatchGroup {
  profileId: string;
  profileName: string;
  matches: ProfileMatchItem[];
}

export async function getAuthHeaders(includeJson = true): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    // Proceed unauthenticated; server enforces auth where required.
  }
  return headers;
}

export async function apiFetchJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  if (shouldHandleViaFirestore(url)) {
    return handleFirestoreApiRequest<T>(url, init);
  }
  const headers = {
    ...(await getAuthHeaders(Boolean(init.body))),
    ...(init.headers as Record<string, string> | undefined),
  };
  const res = await fetch(url, { ...init, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Unexpected response from server (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (HTTP ${res.status}).`);
  }
  return data as T;
}

export type WorldRegionId =
  | 'us_territories'
  | 'canada'
  | 'uk_ireland'
  | 'europe'
  | 'africa'
  | 'caribbean'
  | 'central_south_america'
  | 'asia'
  | 'middle_east'
  | 'australia_new_zealand';

export type InstitutionType =
  | 'national_archive'
  | 'government_archive'
  | 'public_library'
  | 'historical_society'
  | 'open_collection';

export type CalendarSystemId =
  | 'gregorian'
  | 'julian_os'
  | 'french_republican'
  | 'hebrew'
  | 'islamic_hijri'
  | 'japanese_era'
  | 'lunar_other';

export const WORLD_REGIONS_META: Array<{
  id: WorldRegionId;
  label: string;
  shortLabel: string;
  description: string;
  countries: string[];
}> = [
  {
    id: 'us_territories',
    label: 'United States and territories',
    shortLabel: 'United States',
    description: 'Federal states, District of Columbia, colonial charters, Puerto Rico, U.S. Virgin Islands, Guam, American Samoa, and territorial archives.',
    countries: ['United States', 'Puerto Rico', 'U.S. Virgin Islands', 'Guam', 'American Samoa'],
  },
  {
    id: 'canada',
    label: 'Canada',
    shortLabel: 'Canada',
    description: 'Canadian provinces and territories, pre-Confederation colonies, Acadian parishes, and Dominion registers.',
    countries: ['Canada'],
  },
  {
    id: 'uk_ireland',
    label: 'United Kingdom and Ireland',
    shortLabel: 'UK & Ireland',
    description: 'England, Scotland, Wales, Northern Ireland, Republic of Ireland, Channel Islands, and the Isle of Man.',
    countries: ['United Kingdom', 'England', 'Scotland', 'Wales', 'Northern Ireland', 'Ireland'],
  },
  {
    id: 'europe',
    label: 'Europe',
    shortLabel: 'Europe',
    description: 'Continental European civil registries, church metrical books, and historical national archives.',
    countries: ['Germany', 'France', 'Italy', 'Spain', 'Poland', 'Netherlands', 'Sweden', 'Norway', 'Denmark', 'Switzerland', 'Austria', 'Czech Republic', 'Hungary', 'Ukraine'],
  },
  {
    id: 'africa',
    label: 'Africa',
    shortLabel: 'Africa',
    description: 'African national archives, civil registers, probate estates, and historical regional collections.',
    countries: ['South Africa', 'Nigeria', 'Ghana', 'Kenya', 'Egypt', 'Ethiopia', 'Morocco'],
  },
  {
    id: 'caribbean',
    label: 'Caribbean',
    shortLabel: 'Caribbean',
    description: 'Island civil registrations, parish baptisms, shipping manifests, and regional digital archives.',
    countries: ['Jamaica', 'Barbados', 'Bahamas', 'Trinidad and Tobago', 'Cuba', 'Dominican Republic', 'Haiti'],
  },
  {
    id: 'central_south_america',
    label: 'Central and South America',
    shortLabel: 'Central & South America',
    description: 'Latin American national archives, diocesan sacramental books, notary deeds, and immigration ports.',
    countries: ['Mexico', 'Brazil', 'Argentina', 'Chile', 'Colombia', 'Peru'],
  },
  {
    id: 'asia',
    label: 'Asia',
    shortLabel: 'Asia',
    description: 'South, East, and Southeast Asian civil, immigration, military, and historical family archives.',
    countries: ['India', 'Pakistan', 'China', 'Japan', 'South Korea', 'Philippines', 'Vietnam'],
  },
  {
    id: 'middle_east',
    label: 'Middle East',
    shortLabel: 'Middle East',
    description: 'Regional population registers, archival correspondence, and multi-calendar historical holdings.',
    countries: ['Israel', 'Palestine', 'Turkey', 'Lebanon', 'Syria', 'Iraq', 'Iran', 'Jordan'],
  },
  {
    id: 'australia_new_zealand',
    label: 'Australia and New Zealand',
    shortLabel: 'Australia & NZ',
    description: 'Australian colonial and federal archives, passenger arrivals, naturalization files, and New Zealand probates.',
    countries: ['Australia', 'New Zealand'],
  },
];

export const INSTITUTION_TYPE_OPTIONS: Array<{ id: InstitutionType; label: string }> = [
  { id: 'national_archive', label: 'National Archive' },
  { id: 'government_archive', label: 'Government Archive' },
  { id: 'public_library', label: 'Public Library' },
  { id: 'historical_society', label: 'Historical Society' },
  { id: 'open_collection', label: 'Authorized Open Collection' },
];

export const CALENDAR_SYSTEM_OPTIONS: Array<{ id: CalendarSystemId; label: string }> = [
  { id: 'gregorian', label: 'Gregorian (Standard)' },
  { id: 'julian_os', label: 'Julian / Old Style (Double-Dating)' },
  { id: 'french_republican', label: 'French Republican (An I–XIV)' },
  { id: 'hebrew', label: 'Hebrew Calendar (AM)' },
  { id: 'islamic_hijri', label: 'Islamic Hijri (AH)' },
  { id: 'japanese_era', label: 'Japanese Imperial Era (Meiji–Reiwa)' },
  { id: 'lunar_other', label: 'Traditional / Lunar Calendar' },
];

export function worldRegionLabel(id?: string | null): string {
  if (!id) return 'International';
  return WORLD_REGIONS_META.find((r) => r.id === id)?.label || id;
}

export function institutionTypeLabel(id?: string | null): string {
  if (!id) return 'Open Collection';
  return INSTITUTION_TYPE_OPTIONS.find((t) => t.id === id)?.label || id;
}

export function calendarSystemLabel(id?: string | null): string {
  if (!id) return 'Gregorian';
  return CALENDAR_SYSTEM_OPTIONS.find((c) => c.id === id)?.label || id;
}

export interface CountryCoverageEntry {
  name: string;
  actualRecordCount: number;
  covered: boolean;
}

export interface WorldRegionOverview {
  id: WorldRegionId;
  label: string;
  shortLabel: string;
  description: string;
  countries: CountryCoverageEntry[];
  historicalTerritories: string[];
  languages: string[];
  calendars: CalendarSystemId[];
  actualRecordCount: number;
  covered: boolean;
  coveredCountriesCount: number;
  catalogSourceCount: number;
}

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

export interface InternationalOverviewData {
  configured: boolean;
  schemaReady: boolean;
  totalIndexedRecords: number;
  regions: WorldRegionOverview[];
  institutionTypes: Array<{ id: InstitutionType; label: string }>;
  catalog: InternationalCatalogEntry[];
  additionalImportedCountries: Array<{ country: string; actualRecordCount: number }>;
  observedJurisdictions: Array<{ name: string; count: number }>;
  observedLanguages: Array<{ name: string; count: number }>;
  observedCalendars: Array<{ name: string; count: number }>;
}

export function moduleLabel(id: string): string {
  const map: Record<string, string> = {
    ancestor: 'Ancestor',
    vital: 'Vital Record',
    census: 'Census',
    military: 'Military',
    immigration: 'Immigration',
    burial: 'Cemetery & Burial',
    newspaper: 'Newspaper / Obit',
    church: 'Church & Baptism',
    land_probate: 'Land & Probate',
    media: 'Photo / Document',
    repository: 'Archive Repository',
    citation: 'Source Citation',
  };
  return map[id] || id;
}

export type CollectionPriorityTier = 'critical' | 'high' | 'standard' | 'low';
export type AcquisitionStage =
  | 'proposed'
  | 'licensing_review'
  | 'authorized'
  | 'ingesting'
  | 'quality_review'
  | 'acquired'
  | 'paused'
  | 'restricted'
  | 'failed';
export type LicensePermissionStatus = 'authorized' | 'pending_review' | 'restricted' | 'revoked';
export type RecordQualityStatus = 'pending_review' | 'verified' | 'needs_correction' | 'quarantined';
export type SyncFrequency = 'daily' | 'weekly' | 'monthly';

export interface CollectionPriorityRecord extends HistoricalCollection {
  priority_tier?: CollectionPriorityTier;
  priority_score?: number;
  historical_period?: string | null;
  acquisition_status?: AcquisitionStage;
  imported_record_count?: number;
  target_record_estimate?: number | null;
  last_successful_update_at?: string | null;
  sync_frequency?: 'manual' | SyncFrequency;
  world_region?: string | null;
}

export interface CollectionAcquisitionItem {
  id: string;
  collection_id?: string | null;
  provider_key?: string | null;
  title: string;
  country?: string | null;
  world_region?: string | null;
  record_category?: string | null;
  historical_period?: string | null;
  priority_tier: CollectionPriorityTier;
  priority_score: number;
  stage: AcquisitionStage;
  source_url?: string | null;
  access_method: string;
  license_type?: string | null;
  license_verified: boolean;
  authorization_confirmed: boolean;
  target_record_estimate?: number | null;
  actual_records_imported: number;
  last_successful_update_at?: string | null;
  blocking_reason?: string | null;
  notes?: string | null;
  assigned_to?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SourceLicenseRegistryItem {
  id: string;
  provider_key: string;
  source_name: string;
  rights_holder?: string | null;
  license_code: string;
  permission_status: LicensePermissionStatus;
  redistribution_allowed: boolean;
  commercial_use_allowed: boolean;
  attribution_required: boolean;
  attribution_text?: string | null;
  living_person_restriction: string;
  rate_limit_rpm: number;
  terms_url?: string | null;
  verified_by?: string | null;
  verified_at?: string | null;
  next_review_due_at?: string | null;
  notes?: string | null;
  updated_at: string;
}

export interface RecordQualityIssue {
  code: string;
  severity: 'high' | 'medium' | 'low';
  message: string;
}

export interface QualityQueueRecord extends HistoricalDbRecord {
  quality_status?: RecordQualityStatus;
  quality_score?: number | null;
  quality_issues?: RecordQualityIssue[];
  quarantined_reason?: string | null;
  quality_reviewed_at?: string | null;
}

export interface SourceSyncScheduleItem {
  id: string;
  provider_key: string;
  collection_id?: string | null;
  acquisition_id?: string | null;
  query_term: string;
  source_category?: string | null;
  max_pages: number;
  frequency: SyncFrequency;
  enabled: boolean;
  last_run_at?: string | null;
  last_run_status?: 'running' | 'completed' | 'partial' | 'failed' | 'blocked' | null;
  last_job_id?: string | null;
  last_imported_count: number;
  last_error?: string | null;
  consecutive_failures: number;
  next_run_at: string;
  created_at: string;
}

export interface ImportCheckpointItem {
  id: string;
  job_id: string;
  checkpoint_seq: number;
  page_number: number;
  cursor_token?: string | null;
  batch_hash?: string | null;
  rows_processed: number;
  rows_imported: number;
  rows_duplicate: number;
  rows_failed: number;
  status: 'committed' | 'failed' | 'paused' | 'recovered';
  error_summary?: string | null;
  created_at: string;
}

export interface MaintenanceRunItem {
  id: string;
  task_type: string;
  status: 'running' | 'completed' | 'failed';
  affected_rows: number;
  details: Record<string, unknown>;
  duration_ms?: number | null;
  triggered_by?: string | null;
  started_at: string;
  completed_at?: string | null;
}

export interface DbPerformanceLive {
  measuredAt: string;
  pingMs: number;
  countScanMs: number;
  indexedSearchMs: number;
  totalRecords: number;
  totalCollections: number;
  addedLast24h: number;
  addedLast30d: number;
  activeJobs: number;
  apiLatency?: {
    sampleCount: number;
    errorCount: number;
    errorRatePct: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    uptimeSeconds: number;
  } | null;
}

export interface DbPerformanceSnapshotItem {
  id: string;
  ping_ms: number;
  count_scan_ms: number;
  indexed_search_ms: number;
  avg_api_latency_ms?: number | null;
  p95_api_latency_ms?: number | null;
  api_error_rate_pct?: number | null;
  total_records: number;
  total_collections: number;
  active_jobs: number;
  notes?: string | null;
  captured_by?: string | null;
  created_at: string;
}

export interface BackupLogItem {
  id: string;
  operation: 'export' | 'restore_dry_run' | 'restore_executed' | 'integrity_check';
  format_version: string;
  record_count: number;
  collection_count: number;
  media_count: number;
  size_bytes: number;
  sha256_checksum?: string | null;
  verified: boolean;
  performed_by?: string | null;
  notes?: string | null;
  created_at: string;
}

