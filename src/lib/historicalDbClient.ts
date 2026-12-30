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

export interface HistoricalModuleInfo {
  id: HistoricalModuleType;
  label: string;
  shortLabel: string;
  description: string;
  detailTable: string | null;
  count: number;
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
  modules: HistoricalModuleInfo[];
  error?: string;
}

export interface HistoricalDbRecord {
  id: string;
  collection_id?: string | null;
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
  related_names?: string[];
  reference_code?: string | null;
  source_title?: string | null;
  source_url?: string | null;
  transcript?: string | null;
  is_living?: boolean;
  is_private?: boolean;
  is_public?: boolean;
  created_at?: string;
}

export interface HistoricalCollection {
  id: string;
  repository_id?: string | null;
  slug: string;
  title: string;
  module_type: HistoricalModuleType;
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
  holdings_summary?: string | null;
  is_public: boolean;
}

export interface ImportJob {
  id: string;
  collection_id?: string | null;
  source_format: string;
  source_name: string;
  source_url?: string | null;
  status: string;
  total_rows: number;
  imported_rows: number;
  duplicate_rows: number;
  skipped_rows: number;
  error_message?: string | null;
  started_by?: string | null;
  started_at: string;
  completed_at?: string | null;
}

export interface DuplicateCandidate {
  id: string;
  reason: string;
  confidence: number;
  status: string;
  created_at: string;
  primary?: { id: string; full_name: string; module_type: string; event_year?: number | null; source_title?: string | null } | null;
  duplicate?: { id: string; full_name: string; module_type: string; event_year?: number | null; source_title?: string | null } | null;
}

export interface ApiIntegrationItem {
  id: string;
  provider_key: string;
  display_name: string;
  base_url: string;
  enabled: boolean;
  last_synced_at?: string | null;
  last_status?: string | null;
  notes?: string | null;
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
