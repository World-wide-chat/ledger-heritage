import { auth } from './firebase';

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
  media_caption?: string | null;
  media_rights?: string | null;
  collection_title?: string | null;
  repository_name?: string | null;
}

export interface HistoricalMediaRow {
  record_id: string;
  media_type: string;
  file_url?: string | null;
  storage_path?: string | null;
  mime_type?: string | null;
  photographer_or_creator?: string | null;
  date_taken?: string | null;
  caption?: string | null;
  rights_statement?: string | null;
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

export interface ProfileMatchGroup {
  profileId: string;
  profileName: string;
  matches: Array<{
    record: HistoricalDbRecord;
    score: number;
    confidenceLevel: 'high' | 'moderate' | 'low';
    evidence: string[];
  }>;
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
