import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  CopyCheck,
  CreditCard,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  FileUp,
  Globe,
  HardDrive,
  History,
  KeyRound,
  Layers,
  LayoutDashboard,
  Loader2,
  Pause,
  Play,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Scale,
  Search,
  Shield,
  Trash2,
  Upload,
  Users,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { AdminCollectionImporter } from './AdminCollectionImporter';
import { CommunityContributionCenter } from './CommunityContributionCenter';
import { BusinessAdminPanel } from './BusinessAdminPanel';
import { DatabaseExpansionPanel } from './DatabaseExpansionPanel';
import { isSafeHttpUrl } from '../lib/deepSearch';
import {
  apiFetchJson,
  getAuthHeaders,
  moduleLabel,
  type AdminOverviewData,
  type HistoricalModuleType,
} from '../lib/historicalDbClient';

type MasterTab =
  | 'overview'
  | 'expansion'
  | 'connectors'
  | 'records'
  | 'duplicates'
  | 'submissions'
  | 'storage'
  | 'licenses'
  | 'jobs_errors'
  | 'backup'
  | 'collections'
  | 'business';

interface DashboardMetrics {
  totalRecords: number;
  totalPeopleRecords?: number;
  publicRecords: number;
  livingProtectedCount: number;
  privateRecords: number;
  collectionsCount: number;
  repositoriesCount: number;
  totalConnectedSources: number;
  untestedSources?: number;
  totalConfiguredSources: number;
  erroredSources: number;
  importedDocuments: number;
  totalStorageBytes: number;
  pendingContributions: number;
  totalContributions: number;
  contributionsSchemaMissing: boolean;
  pendingDuplicates: number;
  totalDuplicates: number;
  failedImports: number;
  activeImports: number;
  missingLicenseCount: number;
  aggregationTruncated: boolean;
  missingTables?: string[];
  lastSuccessfulBackup?: string | null;
}

interface SourceStatusRow {
  providerKey: string;
  displayName: string;
  baseUrl: string;
  documentationUrl: string | null;
  country: string | null;
  region: string | null;
  accessMethod: string;
  authEnvVar: string | null;
  keyConfigured: boolean;
  enabled: boolean;
  health: 'connected' | 'untested' | 'requires_key' | 'disabled' | 'error';
  lastSyncedAt: string | null;
  lastStatus: string | null;
  recordsImported: number;
  termsAndLicensing: string | null;
  isCustom: boolean;
  notes: string | null;
}

interface DashboardResponse {
  generatedAt: string;
  metrics: DashboardMetrics;
  recordsByCountry: Array<{ country: string; count: number }>;
  recordsByCategory: Array<{ category: string; count: number }>;
  sourceStatuses: SourceStatusRow[];
  recentJobs: Array<Record<string, unknown>>;
  recentActivity: Array<{
    id: string;
    actor_email?: string | null;
    actor_uid?: string | null;
    action: string;
    entity_type: string;
    entity_id?: string | null;
    metadata?: Record<string, unknown>;
    created_at: string;
  }>;
  backupHistory?: Array<Record<string, unknown>>;
}

interface EditableRecord {
  id: string;
  module_type: string;
  full_name: string;
  first_name?: string | null;
  middle_name?: string | null;
  surname?: string | null;
  maiden_name?: string | null;
  birth_date?: string | null;
  birth_year?: number | null;
  birth_place?: string | null;
  death_date?: string | null;
  death_year?: number | null;
  death_place?: string | null;
  event_date?: string | null;
  event_location?: string | null;
  country?: string | null;
  state_province?: string | null;
  county?: string | null;
  source_title?: string | null;
  source_url?: string | null;
  reference_code?: string | null;
  license_note?: string | null;
  transcript?: string | null;
  is_living?: boolean;
  is_private?: boolean;
  is_public?: boolean;
  updated_at?: string;
}

interface StorageResponse {
  mediaCount: number;
  totalBytes: number;
  missingStoragePathCount: number;
  unconfirmedRightsCount: number;
  breakdownByMime: Array<{ mimeType: string; count: number; bytes: number }>;
  breakdownByCategory: Array<{ category: string; count: number; bytes: number }>;
  largestFiles: Array<{
    recordId: string;
    filename: string;
    mimeType: string;
    category: string;
    sizeBytes: number;
    bucket: string;
    hasStoragePath: boolean;
    rightsConfirmed: boolean;
  }>;
  tables: Array<{ table: string; rowCount: number; missing: boolean }>;
}

interface LicensesResponse {
  sources: Array<{
    providerKey: string;
    displayName: string;
    baseUrl: string;
    documentationUrl: string | null;
    termsAndLicensing: string | null;
    enabled: boolean;
    authEnvVar: string | null;
    isCustom: boolean;
  }>;
  collections: Array<{
    id: string;
    title: string;
    category: string;
    approval_status: string;
    source_name?: string | null;
    source_url?: string | null;
    is_public: boolean;
    review_notes?: string | null;
  }>;
  recordLicenseDistribution: Array<{ license: string; count: number }>;
  missingRecordLicense: number;
  mediaTotal: number;
  unconfirmedMediaRights: number;
}

interface ErrorLogResponse {
  total: number;
  errorCount: number;
  warningCount: number;
  entries: Array<{
    id: string;
    source: 'import_job' | 'source_connector' | 'audit_log';
    severity: 'error' | 'warning';
    title: string;
    message: string;
    actor: string | null;
    timestamp: string;
    details?: unknown;
  }>;
}

interface MasterAdminDashboardProps {
  adminData: AdminOverviewData | null;
  adminLoading: boolean;
  migrationVersion: string | null;
  dupStatusFilter: string;
  onChangeDupStatusFilter: (next: string) => void;
  onRefresh: () => Promise<void>;
  onStatusRefresh: () => Promise<void>;
  onBannerError: (msg: string | null) => void;
  onBannerNotice: (msg: string | null) => void;
  userId?: string;
  treeId?: string;
}

const MODULE_OPTIONS: HistoricalModuleType[] = [
  'ancestor',
  'vital',
  'census',
  'military',
  'immigration',
  'burial',
  'newspaper',
  'church',
  'land_probate',
  'media',
];

const WORLD_REGION_OPTIONS = [
  { id: 'north_america', label: 'North America' },
  { id: 'united_kingdom_ireland', label: 'UK & Ireland' },
  { id: 'western_europe', label: 'Western Europe' },
  { id: 'eastern_europe', label: 'Eastern Europe' },
  { id: 'latin_america_caribbean', label: 'Latin America & Caribbean' },
  { id: 'africa', label: 'Africa' },
  { id: 'middle_east', label: 'Middle East' },
  { id: 'south_asia', label: 'South Asia' },
  { id: 'east_southeast_asia', label: 'East & Southeast Asia' },
  { id: 'oceania', label: 'Oceania' },
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

function formatDate(iso?: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

const HEALTH_STYLES: Record<SourceStatusRow['health'], { label: string; cls: string }> = {
  connected: { label: 'Verified', cls: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300' },
  untested: { label: 'Untested', cls: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' },
  requires_key: { label: 'Key Required', cls: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300' },
  disabled: { label: 'Disabled', cls: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400' },
  error: { label: 'Error', cls: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300' },
};

export const MasterAdminDashboard: React.FC<MasterAdminDashboardProps> = ({
  adminData,
  adminLoading,
  migrationVersion,
  dupStatusFilter,
  onChangeDupStatusFilter,
  onRefresh,
  onStatusRefresh,
  onBannerError,
  onBannerNotice,
  userId,
  treeId,
}) => {
  const [tab, setTab] = useState<MasterTab>('overview');
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [dashLoading, setDashLoading] = useState(true);

  // Records Editor & Export
  const [recQuery, setRecQuery] = useState('');
  const [recModule, setRecModule] = useState('');
  const [recCountry, setRecCountry] = useState('');
  const [recMissingLic, setRecMissingLic] = useState(false);
  const [records, setRecords] = useState<EditableRecord[]>([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [editingRecord, setEditingRecord] = useState<EditableRecord | null>(null);
  const [savingRecord, setSavingRecord] = useState(false);
  const [confirmDeleteRecId, setConfirmDeleteRecId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Connectors: Add & Edit
  const [showAddConnector, setShowAddConnector] = useState(false);
  const [addConnForm, setAddConnForm] = useState({
    displayName: '',
    country: '',
    worldRegion: 'north_america',
    baseUrl: '',
    documentationUrl: '',
    authEnvVar: '',
    accessMethod: 'open_dataset',
    termsAndLicensing: 'Public Archive / Authorized Access',
    notes: '',
  });
  const [savingConnector, setSavingConnector] = useState(false);
  const [editingSource, setEditingSource] = useState<SourceStatusRow | null>(null);
  const [confirmDeleteSourceKey, setConfirmDeleteSourceKey] = useState<string | null>(null);

  // Duplicate Scanner
  const [scanningDups, setScanningDups] = useState(false);

  // Storage, Licenses, Error Logs
  const [storage, setStorage] = useState<StorageResponse | null>(null);
  const [storageLoading, setStorageLoading] = useState(false);
  const [licenses, setLicenses] = useState<LicensesResponse | null>(null);
  const [licensesLoading, setLicensesLoading] = useState(false);
  const [errorLogs, setErrorLogs] = useState<ErrorLogResponse | null>(null);
  const [errorsLoading, setErrorsLoading] = useState(false);
  const [deletingMediaId, setDeletingMediaId] = useState<string | null>(null);

  // Jobs control
  const [jobActionId, setJobActionId] = useState<string | null>(null);

  // Backup & Restore
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoreSnapshot, setRestoreSnapshot] = useState<Record<string, unknown> | null>(null);
  const [restoreFilename, setRestoreFilename] = useState('');
  const [restoreDryRunResult, setRestoreDryRunResult] = useState<{
    valid: boolean;
    counts?: Record<string, number>;
    livingRecordsProtected?: number;
    message?: string;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    try {
      const data = await apiFetchJson<DashboardResponse>('/api/historical-db/admin/dashboard');
      setDashboard(data);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load master admin dashboard.');
    } finally {
      setDashLoading(false);
    }
  }, [onBannerError]);

  const loadRecords = useCallback(async () => {
    setRecordsLoading(true);
    try {
      const params = new URLSearchParams();
      if (recQuery.trim()) params.set('q', recQuery.trim());
      if (recModule) params.set('moduleType', recModule);
      if (recCountry.trim()) params.set('country', recCountry.trim());
      if (recMissingLic) params.set('missingLicense', 'true');
      params.set('limit', '40');
      const data = await apiFetchJson<{ records: EditableRecord[]; total: number }>(
        `/api/historical-db/admin/records?${params.toString()}`
      );
      setRecords(data.records || []);
      setRecordsTotal(data.total || 0);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load historical records.');
    } finally {
      setRecordsLoading(false);
    }
  }, [recCountry, recMissingLic, recModule, recQuery, onBannerError]);

  const loadStorage = useCallback(async () => {
    setStorageLoading(true);
    try {
      const data = await apiFetchJson<StorageResponse>('/api/historical-db/admin/storage');
      setStorage(data);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load storage metrics.');
    } finally {
      setStorageLoading(false);
    }
  }, [onBannerError]);

  const loadLicenses = useCallback(async () => {
    setLicensesLoading(true);
    try {
      const data = await apiFetchJson<LicensesResponse>('/api/historical-db/admin/licenses');
      setLicenses(data);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load license report.');
    } finally {
      setLicensesLoading(false);
    }
  }, [onBannerError]);

  const loadErrorLogs = useCallback(async () => {
    setErrorsLoading(true);
    try {
      const data = await apiFetchJson<ErrorLogResponse>('/api/historical-db/admin/errors');
      setErrorLogs(data);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load error logs.');
    } finally {
      setErrorsLoading(false);
    }
  }, [onBannerError]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (tab === 'records') void loadRecords();
    if (tab === 'storage') void loadStorage();
    if (tab === 'licenses') void loadLicenses();
    if (tab === 'jobs_errors') void loadErrorLogs();
  }, [tab, loadRecords, loadStorage, loadLicenses, loadErrorLogs]);

  const refreshAll = async () => {
    await Promise.all([loadDashboard(), onRefresh(), onStatusRefresh()]);
    if (tab === 'records') await loadRecords();
    if (tab === 'storage') await loadStorage();
    if (tab === 'licenses') await loadLicenses();
    if (tab === 'jobs_errors') await loadErrorLogs();
  };

  // Actions: Connectors
  const handleAddConnector = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConnector(true);
    onBannerError(null);
    try {
      await apiFetchJson('/api/historical-db/sources', {
        method: 'POST',
        body: JSON.stringify(addConnForm),
      });
      onBannerNotice(`Added source connector "${addConnForm.displayName}".`);
      setAddConnForm({
        displayName: '',
        country: '',
        worldRegion: 'north_america',
        baseUrl: '',
        documentationUrl: '',
        authEnvVar: '',
        accessMethod: 'open_dataset',
        termsAndLicensing: 'Public Archive / Authorized Access',
        notes: '',
      });
      setShowAddConnector(false);
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to add connector.');
    } finally {
      setSavingConnector(false);
    }
  };

  const handleSaveSourceEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSource) return;
    setSavingConnector(true);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/admin/sources/${encodeURIComponent(editingSource.providerKey)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: editingSource.displayName,
          baseUrl: editingSource.baseUrl,
          documentationUrl: editingSource.documentationUrl || '',
          country: editingSource.country || '',
          region: editingSource.region || '',
          accessMethod: editingSource.accessMethod,
          authEnvVar: editingSource.authEnvVar || '',
          termsAndLicensing: editingSource.termsAndLicensing || '',
          notes: editingSource.notes || '',
          enabled: editingSource.enabled,
        }),
      });
      onBannerNotice(`Updated source connector "${editingSource.displayName}".`);
      setEditingSource(null);
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to update connector.');
    } finally {
      setSavingConnector(false);
    }
  };

  const handleToggleConnector = async (src: SourceStatusRow) => {
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/admin/sources/${encodeURIComponent(src.providerKey)}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !src.enabled }),
      });
      onBannerNotice(`${src.displayName} ${!src.enabled ? 'enabled' : 'disabled'}.`);
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to toggle connector.');
    }
  };

  const handleRemoveConnector = async (providerKey: string) => {
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/sources/${encodeURIComponent(providerKey)}`, {
        method: 'DELETE',
      });
      onBannerNotice(`Removed custom source connector "${providerKey}".`);
      setConfirmDeleteSourceKey(null);
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to remove source connector.');
    }
  };

  // Actions: Record Edit / Delete / Export
  const handleSaveRecordEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;
    setSavingRecord(true);
    onBannerError(null);
    try {
      const res = await apiFetchJson<{ livingGuardApplied?: boolean }>(
        `/api/historical-db/admin/records/${encodeURIComponent(editingRecord.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            moduleType: editingRecord.module_type,
            fullName: editingRecord.full_name,
            firstName: editingRecord.first_name,
            middleName: editingRecord.middle_name,
            surname: editingRecord.surname,
            maidenName: editingRecord.maiden_name,
            birthDate: editingRecord.birth_date,
            birthPlace: editingRecord.birth_place,
            deathDate: editingRecord.death_date,
            deathPlace: editingRecord.death_place,
            eventDate: editingRecord.event_date,
            eventLocation: editingRecord.event_location,
            country: editingRecord.country,
            stateProvince: editingRecord.state_province,
            county: editingRecord.county,
            sourceTitle: editingRecord.source_title,
            sourceUrl: editingRecord.source_url,
            referenceCode: editingRecord.reference_code,
            licenseNote: editingRecord.license_note,
            transcript: editingRecord.transcript,
            isLiving: editingRecord.is_living,
            isPrivate: editingRecord.is_private,
            isPublic: editingRecord.is_public,
          }),
        }
      );
      onBannerNotice(
        res.livingGuardApplied
          ? 'Record updated. Living/private protection kept this record non-public.'
          : 'Record updated successfully.'
      );
      setEditingRecord(null);
      await loadRecords();
      await loadDashboard();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to update record.');
    } finally {
      setSavingRecord(false);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/admin/records/${encodeURIComponent(recordId)}`, {
        method: 'DELETE',
      });
      onBannerNotice('Record deleted permanently.');
      setConfirmDeleteRecId(null);
      await loadRecords();
      await loadDashboard();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to delete record.');
    }
  };

  const handleExportRecords = async (format: 'csv' | 'json') => {
    setExporting(true);
    onBannerError(null);
    try {
      const params = new URLSearchParams({ format });
      if (recModule) params.set('moduleType', recModule);
      if (recCountry.trim()) params.set('country', recCountry.trim());
      const headers = await getAuthHeaders();
      const resp = await fetch(`/api/historical-db/admin/export?${params.toString()}`, { headers });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(body.error || 'Export failed.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `heritage-ledger-authorized-records-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onBannerNotice(`Exported authorized historical records (${format.toUpperCase()}).`);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  // Actions: Duplicate Scan & Resolve
  const handleScanDuplicates = async () => {
    setScanningDups(true);
    onBannerError(null);
    try {
      const res = await apiFetchJson<{ scannedRecords: number; foundPairs: number; queuedCandidates: number }>(
        '/api/historical-db/admin/duplicates/scan',
        { method: 'POST' }
      );
      onBannerNotice(
        `Scanned ${res.scannedRecords} records: found ${res.foundPairs} potential duplicate pair(s) (${res.queuedCandidates} queued for review).`
      );
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Duplicate scan failed.');
    } finally {
      setScanningDups(false);
    }
  };

  const handleResolveDuplicate = async (dupId: string, status: string, deleteDuplicateRecord = false) => {
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/admin/duplicates/${encodeURIComponent(dupId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, deleteDuplicateRecord }),
      });
      onBannerNotice(deleteDuplicateRecord ? 'Duplicate record removed and logged.' : 'Duplicate status updated.');
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to resolve duplicate.');
    }
  };

  // Actions: Media cleanup
  const handleDeleteMedia = async (recordId: string) => {
    setDeletingMediaId(recordId);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/media/${encodeURIComponent(recordId)}`, { method: 'DELETE' });
      onBannerNotice('Stored document removed.');
      await loadStorage();
      await loadDashboard();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to delete stored media.');
    } finally {
      setDeletingMediaId(null);
    }
  };

  // Actions: Import Job Control
  const handleJobAction = async (jobId: string, action: 'pause' | 'resume' | 'retry') => {
    setJobActionId(jobId);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/import-jobs/${encodeURIComponent(jobId)}/${action}`, {
        method: 'POST',
      });
      onBannerNotice(`Job action "${action}" sent.`);
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : `Failed to ${action} job.`);
    } finally {
      setJobActionId(null);
    }
  };

  // Actions: Backup & Restore
  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    onBannerError(null);
    try {
      const headers = await getAuthHeaders();
      const resp = await fetch('/api/historical-db/admin/backup', { headers });
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        throw new Error(body.error || 'Backup export failed.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `heritage-ledger-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onBannerNotice('Full database JSON backup downloaded.');
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Backup export failed.');
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onBannerError(null);
    setRestoreDryRunResult(null);
    if (file.size > 1_900_000) {
      onBannerError('Backup file exceeds the 1.9 MB single-request upload limit. Split larger archives before restoring.');
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Backup must be a JSON object.');
      }
      setRestoreSnapshot(parsed as Record<string, unknown>);
      setRestoreFilename(file.name);
      // Run automatic dry-run validation immediately
      const preview = await apiFetchJson<{
        valid: boolean;
        counts?: Record<string, number>;
        livingRecordsProtected?: number;
        message?: string;
      }>('/api/historical-db/admin/restore', {
        method: 'POST',
        body: JSON.stringify({ snapshot: parsed, dryRun: true }),
      });
      setRestoreDryRunResult(preview);
    } catch (err) {
      setRestoreSnapshot(null);
      setRestoreFilename('');
      onBannerError(err instanceof Error ? err.message : 'Invalid backup JSON file.');
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = '';
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreSnapshot) return;
    setRestoring(true);
    onBannerError(null);
    try {
      const res = await apiFetchJson<{
        results: Record<string, { restored: number; skipped: number; error: string | null }>;
        message: string;
      }>('/api/historical-db/admin/restore', {
        method: 'POST',
        body: JSON.stringify({ snapshot: restoreSnapshot, dryRun: false }),
      });
      const totalRestored = Object.values(res.results).reduce((sum, r) => sum + (r.restored || 0), 0);
      onBannerNotice(`Restore complete: ${totalRestored} row(s) merged safely by ID.`);
      setRestoreSnapshot(null);
      setRestoreFilename('');
      setRestoreDryRunResult(null);
      await refreshAll();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  const m = dashboard?.metrics;
  const maxCountryCount = useMemo(
    () => Math.max(1, ...(dashboard?.recordsByCountry || []).map((c) => c.count)),
    [dashboard?.recordsByCountry]
  );
  const maxCatCount = useMemo(
    () => Math.max(1, ...(dashboard?.recordsByCategory || []).map((c) => c.count)),
    [dashboard?.recordsByCategory]
  );

  const navItems: Array<{ id: MasterTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'expansion', label: 'Long-Term Growth', icon: Layers },
    { id: 'connectors', label: 'Connectors', icon: Wifi, badge: m?.erroredSources || undefined },
    { id: 'records', label: 'Records & Export', icon: FileText },
    { id: 'duplicates', label: 'Duplicates', icon: CopyCheck, badge: m?.pendingDuplicates || undefined },
    { id: 'submissions', label: 'Submissions', icon: Users, badge: m?.pendingContributions || undefined },
    { id: 'storage', label: 'Storage', icon: HardDrive },
    { id: 'licenses', label: 'Licenses', icon: Scale },
    { id: 'jobs_errors', label: 'Jobs & Errors', icon: Activity, badge: m?.failedImports || undefined },
    { id: 'backup', label: 'Backup & Restore', icon: Archive },
    { id: 'collections', label: 'Collections & Import', icon: Database },
    { id: 'business', label: 'Business & Members', icon: CreditCard },
  ];

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-400">
            <Shield className="w-4 h-4" />
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              Server-Verified Administrator Console
            </span>
          </div>
          <h2 className="text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
            Master Database Administration
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Manage connectors, authorized imports/exports, record accuracy, duplicates, member submissions, storage, licenses, jobs, logs, and backups.
            {migrationVersion ? ` Schema v${migrationVersion}.` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refreshAll()}
            disabled={dashLoading || adminLoading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18202c] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${dashLoading ? 'animate-spin' : ''}`} />
            Refresh All
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadBackup()}
            disabled={downloadingBackup}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
          >
            {downloadingBackup ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            Quick Backup
          </button>
        </div>
      </div>

      {/* Horizontal Scrollable Admin Navigation */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-zinc-200 dark:border-zinc-800">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-emerald-900 text-emerald-900 dark:border-emerald-400 dark:text-emerald-300'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span className="ml-0.5 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300 tabular-nums">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 1. OVERVIEW TAB */}
      {tab === 'overview' && (
        <div className="space-y-5">
          {dashLoading && !dashboard ? (
            <div className="py-12 text-center text-xs text-zinc-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading live database metrics...
            </div>
          ) : m ? (
            <>
              {/* Honest Schema Health Notice */}
              {Array.isArray(m.missingTables) && m.missingTables.length > 0 && (
                <div className="p-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    Missing Supabase tables detected ({m.missingTables.length})
                  </p>
                  <p className="leading-relaxed">
                    Apply pending SQL migrations in the Supabase SQL Editor to activate these tables:{' '}
                    <span className="font-mono">{m.missingTables.join(', ')}</span>.
                  </p>
                </div>
              )}

              {/* KPI Grid (6 Primary Metrics) */}
              <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Total Records</p>
                  <p className="mt-1 text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {m.totalRecords.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">
                    {m.publicRecords.toLocaleString()} public · {m.livingProtectedCount.toLocaleString()} protected
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Connected Sources</p>
                  <p className="mt-1 text-2xl font-serif font-medium text-emerald-900 dark:text-emerald-400 tabular-nums">
                    {m.totalConnectedSources}/{m.totalConfiguredSources}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {m.totalConfiguredSources === 0
                      ? 'No connectors installed'
                      : m.erroredSources > 0
                      ? `${m.erroredSources} error(s)`
                      : (m.untestedSources || 0) > 0
                      ? `${m.untestedSources} untested`
                      : 'All verified'}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Imported Docs</p>
                  <p className="mt-1 text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {m.importedDocuments.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">{formatBytes(m.totalStorageBytes)} stored</p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('submissions')}
                  className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-amber-400 transition-colors cursor-pointer"
                >
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Pending Contrib.</p>
                  <p className="mt-1 text-2xl font-serif font-medium text-amber-700 dark:text-amber-400 tabular-nums">
                    {m.pendingContributions.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {m.contributionsSchemaMissing ? 'Apply migration 007' : `${m.totalContributions} total`}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('duplicates')}
                  className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-amber-400 transition-colors cursor-pointer"
                >
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Duplicate Queue</p>
                  <p className="mt-1 text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {m.pendingDuplicates.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">{m.totalDuplicates} total tracked</p>
                </button>
                <button
                  type="button"
                  onClick={() => setTab('jobs_errors')}
                  className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-red-400 transition-colors cursor-pointer"
                >
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Failed Imports</p>
                  <p className={`mt-1 text-2xl font-serif font-medium tabular-nums ${m.failedImports > 0 ? 'text-red-700 dark:text-red-400' : 'text-zinc-900 dark:text-zinc-100'}`}>
                    {m.failedImports.toLocaleString()}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500 tabular-nums">{m.activeImports} active</p>
                </button>
              </div>

              {/* Secondary Live Inventory & Backup Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[10px] uppercase tracking-wider text-zinc-500">People &amp; Ancestor Rows</p>
                  <p className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {(m.totalPeopleRecords ?? 0).toLocaleString()}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[10px] uppercase tracking-wider text-zinc-500">Archive Collections</p>
                  <p className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {m.collectionsCount.toLocaleString()}
                  </p>
                </div>
                <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[10px] uppercase tracking-wider text-zinc-500">Archive Repositories</p>
                  <p className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {m.repositoriesCount.toLocaleString()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('backup')}
                  className="text-left p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-400 transition-colors cursor-pointer"
                >
                  <p className="text-[10px] uppercase tracking-wider text-zinc-500">Last Verified Backup</p>
                  <p className="mt-1 text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {m.lastSuccessfulBackup ? formatDate(m.lastSuccessfulBackup) : 'No backup logged'}
                  </p>
                </button>
              </div>

              {/* Records by Country & Category */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                      Records by Country
                    </h3>
                    {m.aggregationTruncated && (
                      <span className="text-[10px] text-amber-700 dark:text-amber-400">Sampled (10k cap)</span>
                    )}
                  </div>
                  {(dashboard?.recordsByCountry || []).length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">No records indexed yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {(dashboard?.recordsByCountry || []).map((item) => (
                        <div key={item.country} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-700 dark:text-zinc-300 truncate">{item.country}</span>
                            <span className="font-mono text-zinc-500 tabular-nums">{item.count.toLocaleString()}</span>
                          </div>
                          <div className="h-1.5 w-full rounded bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full bg-emerald-800 dark:bg-emerald-500 rounded"
                              style={{ width: `${Math.max(4, Math.round((item.count / maxCountryCount) * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Database className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                      Records by Category
                    </h3>
                    <span className="text-[11px] text-zinc-500 tabular-nums">
                      {m.missingLicenseCount > 0 ? `${m.missingLicenseCount} missing license` : 'Licenses tracked'}
                    </span>
                  </div>
                  {(dashboard?.recordsByCategory || []).length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">No categorized records yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {(dashboard?.recordsByCategory || []).map((item) => (
                        <div key={item.category} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-zinc-700 dark:text-zinc-300">
                              {moduleLabel(item.category as HistoricalModuleType)}
                            </span>
                            <span className="font-mono text-zinc-500 tabular-nums">{item.count.toLocaleString()}</span>
                          </div>
                          <div className="h-1.5 w-full rounded bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full bg-slate-700 dark:bg-slate-400 rounded"
                              style={{ width: `${Math.max(4, Math.round((item.count / maxCatCount) * 100))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Source Connection Status + Recent Database Activity */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                      <Wifi className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                      Source Connection Status
                    </h3>
                    <button
                      type="button"
                      onClick={() => setTab('connectors')}
                      className="text-xs text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Manage all
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-zinc-100 dark:border-zinc-800 text-left text-[11px] text-zinc-500">
                          <th className="py-1.5 pr-2 font-medium">Source</th>
                          <th className="py-1.5 px-2 font-medium">Status</th>
                          <th className="py-1.5 pl-2 font-medium text-right">Imported</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {(dashboard?.sourceStatuses || []).slice(0, 10).map((src) => {
                          const st = HEALTH_STYLES[src.health];
                          return (
                            <tr key={src.providerKey}>
                              <td className="py-2 pr-2">
                                <p className="font-medium text-zinc-800 dark:text-zinc-200 truncate max-w-[180px]">
                                  {src.displayName}
                                </p>
                                <p className="text-[10px] text-zinc-500">{src.lastSyncedAt ? `Synced ${formatDate(src.lastSyncedAt)}` : 'Not synced yet'}</p>
                              </td>
                              <td className="py-2 px-2">
                                <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${st.cls}`}>
                                  {st.label}
                                </span>
                              </td>
                              <td className="py-2 pl-2 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                                {src.recordsImported.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {(dashboard?.sourceStatuses || []).length === 0 && (
                      <p className="text-xs text-zinc-500 py-4">No source connectors registered.</p>
                    )}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <History className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                    Recent Database Activity
                  </h3>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {(dashboard?.recentActivity || []).length === 0 ? (
                      <p className="text-xs text-zinc-500 py-4">No administrator activity logged yet.</p>
                    ) : (
                      (dashboard?.recentActivity || []).map((log) => (
                        <div
                          key={log.id}
                          className="flex items-start justify-between gap-2 pb-2 border-b border-zinc-100 dark:border-zinc-800/70 last:border-b-0"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                              {log.action.replace(/_/g, ' ')}
                              <span className="font-normal text-zinc-500"> · {log.entity_type}</span>
                            </p>
                            <p className="text-[11px] text-zinc-500 truncate">
                              {log.actor_email || log.actor_uid || 'System'}
                              {log.entity_id ? ` · ${log.entity_id}` : ''}
                            </p>
                          </div>
                          <span className="shrink-0 text-[10px] text-zinc-400 whitespace-nowrap">
                            {formatDate(log.created_at)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="p-6 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200">
              Dashboard data could not be loaded. Confirm PostgreSQL credentials and administrator authorization.
            </div>
          )}
        </div>
      )}

      {/* 2. SOURCE CONNECTORS TAB (Add / Edit / Disable / Remove) */}
      {tab === 'connectors' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Configure authorized external archive connectors. API credentials are referenced strictly by server environment variable name — never stored in the database.
            </p>
            <button
              type="button"
              onClick={() => setShowAddConnector((v) => !v)}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Connector
            </button>
          </div>

          {showAddConnector && (
            <form
              onSubmit={handleAddConnector}
              className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/15 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Add Authorized Source Connector</h3>
                <button type="button" onClick={() => setShowAddConnector(false)} className="text-zinc-400 hover:text-zinc-600 cursor-pointer">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <input
                  required
                  placeholder="Display name *"
                  value={addConnForm.displayName}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, displayName: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
                />
                <input
                  required
                  placeholder="Country *"
                  value={addConnForm.country}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, country: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
                />
                <select
                  value={addConnForm.worldRegion}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, worldRegion: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
                >
                  {WORLD_REGION_OPTIONS.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
                <input
                  required
                  type="url"
                  placeholder="Base HTTPS URL *"
                  value={addConnForm.baseUrl}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, baseUrl: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
                />
                <input
                  type="url"
                  placeholder="Documentation URL (optional)"
                  value={addConnForm.documentationUrl}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, documentationUrl: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
                />
                <input
                  placeholder="Auth Env Var Name (e.g. ARCHIVE_API_KEY)"
                  value={addConnForm.authEnvVar}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, authEnvVar: e.target.value.toUpperCase() }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821] font-mono"
                />
                <select
                  value={addConnForm.accessMethod}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, accessMethod: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
                >
                  <option value="open_dataset">Open Dataset / API</option>
                  <option value="public_api">Official Public API</option>
                  <option value="government_api">Government Archive API</option>
                  <option value="bulk_download">Authorized Bulk Download</option>
                </select>
                <input
                  placeholder="Terms & Licensing"
                  value={addConnForm.termsAndLicensing}
                  onChange={(e) => setAddConnForm((p) => ({ ...p, termsAndLicensing: e.target.value }))}
                  className="px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821] sm:col-span-2"
                />
              </div>
              <textarea
                rows={2}
                placeholder="Notes & access permissions"
                value={addConnForm.notes}
                onChange={(e) => setAddConnForm((p) => ({ ...p, notes: e.target.value }))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddConnector(false)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingConnector}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
                >
                  {savingConnector && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Connector
                </button>
              </div>
            </form>
          )}

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] overflow-x-auto">
            <table className="w-full text-xs min-w-[720px]">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-left text-[11px] text-zinc-500">
                  <th className="py-2.5 px-3 font-medium">Connector</th>
                  <th className="py-2.5 px-3 font-medium">Status / Key</th>
                  <th className="py-2.5 px-3 font-medium">License / Terms</th>
                  <th className="py-2.5 px-3 font-medium text-right">Imported</th>
                  <th className="py-2.5 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {(dashboard?.sourceStatuses || []).map((src) => {
                  const st = HEALTH_STYLES[src.health];
                  return (
                    <tr key={src.providerKey} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30">
                      <td className="py-2.5 px-3">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100">{src.displayName}</p>
                        <div className="flex items-center gap-2 text-[10px] text-zinc-500">
                          <span className="font-mono">{src.providerKey}</span>
                          {isSafeHttpUrl(src.baseUrl) && (
                            <a href={src.baseUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-emerald-800 dark:text-emerald-400 hover:underline">
                              Endpoint <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${st.cls}`}>
                          {st.label}
                        </span>
                        {src.authEnvVar && (
                          <p className="mt-1 text-[10px] text-zinc-500 flex items-center gap-1 font-mono">
                            <KeyRound className="w-3 h-3" />
                            {src.authEnvVar} ({src.keyConfigured ? 'set' : 'missing'})
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-zinc-600 dark:text-zinc-400 max-w-[200px] truncate">
                        {src.termsAndLicensing || 'Not specified'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {src.recordsImported.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingSource({ ...src })}
                            className="p-1.5 rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            title="Edit connector"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleConnector(src)}
                            className="p-1.5 rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            title={src.enabled ? 'Disable connector' : 'Enable connector'}
                          >
                            <Power className={`w-3.5 h-3.5 ${src.enabled ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-400'}`} />
                          </button>
                          {src.isCustom && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSourceKey(src.providerKey)}
                              className="p-1.5 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              title="Remove custom connector"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-zinc-500">
            Need to run live connection tests or paginated background API imports? Open the <button type="button" onClick={() => setTab('collections')} className="underline text-emerald-800 dark:text-emerald-400 cursor-pointer">Collections &amp; Import</button> tab.
          </p>
        </div>
      )}

      {/* 3. RECORDS EDITOR & AUTHORIZED EXPORT TAB */}
      {tab === 'records' && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={recQuery}
                  onChange={(e) => setRecQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void loadRecords(); }}
                  placeholder="Search full name..."
                  className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </div>
              <select
                value={recModule}
                onChange={(e) => setRecModule(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                <option value="">All Categories</option>
                {MODULE_OPTIONS.map((mod) => (
                  <option key={mod} value={mod}>{moduleLabel(mod)}</option>
                ))}
              </select>
              <input
                value={recCountry}
                onChange={(e) => setRecCountry(e.target.value)}
                placeholder="Country filter"
                className="w-32 px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={recMissingLic}
                  onChange={(e) => setRecMissingLic(e.target.checked)}
                />
                Missing license
              </label>
              <button
                type="button"
                onClick={() => void loadRecords()}
                className="px-3 py-2 text-xs font-medium rounded-lg bg-zinc-900 text-white dark:bg-zinc-200 dark:text-zinc-900 cursor-pointer"
              >
                Search
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExportRecords('csv')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export CSV
              </button>
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleExportRecords('json')}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export JSON
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] overflow-x-auto">
            <div className="px-4 py-2 border-b border-zinc-100 dark:border-zinc-800 text-[11px] text-zinc-500 flex items-center justify-between">
              <span>{recordsTotal.toLocaleString()} matching record(s) (showing up to 40)</span>
              <span>Exports strictly include authorized non-living public records</span>
            </div>
            <table className="w-full text-xs min-w-[760px]">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-left text-[11px] text-zinc-500">
                  <th className="py-2 px-3 font-medium">Person / Title</th>
                  <th className="py-2 px-3 font-medium">Category</th>
                  <th className="py-2 px-3 font-medium">Dates / Place</th>
                  <th className="py-2 px-3 font-medium">Source &amp; License</th>
                  <th className="py-2 px-3 font-medium">Visibility</th>
                  <th className="py-2 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {recordsLoading ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-zinc-500">
                      <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                      Loading records...
                    </td>
                  </tr>
                ) : records.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-zinc-500">No records matched your filter.</td>
                  </tr>
                ) : (
                  records.map((rec) => (
                    <tr key={rec.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30">
                      <td className="py-2.5 px-3 font-medium text-zinc-900 dark:text-zinc-100">{rec.full_name}</td>
                      <td className="py-2.5 px-3 text-zinc-600 dark:text-zinc-400">
                        {moduleLabel(rec.module_type as HistoricalModuleType)}
                      </td>
                      <td className="py-2.5 px-3 text-zinc-600 dark:text-zinc-400">
                        {[rec.birth_year ? `b. ${rec.birth_year}` : null, rec.death_year ? `d. ${rec.death_year}` : null, rec.country || rec.event_location]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                      <td className="py-2.5 px-3 max-w-[200px]">
                        <p className="truncate text-zinc-700 dark:text-zinc-300">{rec.source_title || 'No source'}</p>
                        <p className={`text-[10px] truncate ${rec.license_note ? 'text-zinc-500' : 'text-amber-700 dark:text-amber-400'}`}>
                          {rec.license_note || 'Missing license note'}
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            rec.is_living || rec.is_private
                              ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300'
                              : rec.is_public
                                ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          {rec.is_living ? 'Living' : rec.is_private ? 'Private' : rec.is_public ? 'Public' : 'Hidden'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingRecord({ ...rec })}
                            className="p-1.5 rounded border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            title="Correct record"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteRecId(rec.id)}
                            className="p-1.5 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                            title="Delete record"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. DUPLICATES TAB */}
      {tab === 'duplicates' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Duplicate Record Review Queue</h3>
              <p className="text-xs text-zinc-500">
                Records are never automatically merged. Scan for fingerprint collisions and approve every action manually.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={dupStatusFilter}
                onChange={(e) => onChangeDupStatusFilter(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                <option value="pending">Pending Review</option>
                <option value="confirmed_duplicate">Confirmed Duplicate</option>
                <option value="not_duplicate">Not Duplicate</option>
                <option value="merged">Removed / Merged</option>
                <option value="all">All Statuses</option>
              </select>
              <button
                type="button"
                disabled={scanningDups}
                onClick={() => void handleScanDuplicates()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                {scanningDups ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CopyCheck className="w-3.5 h-3.5" />}
                Scan Exact Hashes
              </button>
              <button
                type="button"
                disabled={scanningDups}
                onClick={async () => {
                  try {
                    const out = await apiFetchJson<{ message: string }>('/api/historical-db/admin/expansion/duplicates/scan-fuzzy', { method: 'POST' });
                    onBannerNotice(out.message);
                    await refreshAll();
                  } catch (err) {
                    onBannerError(err instanceof Error ? err.message : 'Fuzzy scan failed.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5" />
                Fuzzy Phonetic Scan
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {(adminData?.duplicates || []).length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-500">
                No duplicate candidates in this filter. Click &ldquo;Scan for Duplicates&rdquo; to inspect records.
              </div>
            ) : (
              (adminData?.duplicates || []).map((dup) => (
                <div
                  key={dup.id}
                  className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">{dup.reason}</span>
                    <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[10px] font-medium capitalize">
                      {dup.status.replace(/_/g, ' ')} · {Math.round(Number(dup.confidence || 0) * 100)}%
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {[
                      { label: 'Primary Record (Keep)', rec: dup.primary },
                      { label: 'Candidate Duplicate', rec: dup.duplicate },
                    ].map(({ label, rec }) => (
                      <div key={label} className="p-3 rounded-lg border border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18202c]">
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500 mb-1">{label}</p>
                        <p className="font-semibold text-zinc-900 dark:text-zinc-100">{rec?.full_name || 'Deleted record'}</p>
                        <p className="text-zinc-600 dark:text-zinc-400">
                          {rec ? `${rec.module_type} · ${rec.birth_year || '?'}–${rec.death_year || '?'} · ${rec.source_title || 'No source'}` : '—'}
                        </p>
                      </div>
                    ))}
                  </div>
                  {dup.status === 'pending' && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleResolveDuplicate(dup.id, 'not_duplicate', false)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Keep Both (Not Duplicate)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveDuplicate(dup.id, 'confirmed_duplicate', false)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-amber-300 text-amber-900 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                      >
                        Confirm Duplicate
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResolveDuplicate(dup.id, 'merged', true)}
                        className="px-3 py-1.5 text-xs rounded-lg bg-red-700 text-white hover:bg-red-600 cursor-pointer"
                      >
                        Remove Duplicate Record
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 5. MEMBER SUBMISSIONS TAB */}
      {tab === 'submissions' && (
        <CommunityContributionCenter
          treeId={treeId || ''}
          userId={userId || ''}
          userName={userId || ''}
          canEdit={true}
        />
      )}

      {/* 6. STORAGE USAGE TAB */}
      {tab === 'storage' && (
        <div className="space-y-4">
          {storageLoading && !storage ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
              Calculating storage usage...
            </div>
          ) : storage ? (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Cloud Media Files</p>
                  <p className="mt-1 text-2xl font-serif font-medium tabular-nums">{storage.mediaCount.toLocaleString()}</p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Total Storage Used</p>
                  <p className="mt-1 text-2xl font-serif font-medium tabular-nums">{formatBytes(storage.totalBytes)}</p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Missing Storage Path</p>
                  <p className="mt-1 text-2xl font-serif font-medium tabular-nums">{storage.missingStoragePathCount}</p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Unconfirmed Rights</p>
                  <p className={`mt-1 text-2xl font-serif font-medium tabular-nums ${storage.unconfirmedRightsCount > 0 ? 'text-amber-700 dark:text-amber-400' : ''}`}>
                    {storage.unconfirmedRightsCount}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Database Table Inventory</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-zinc-100 dark:border-zinc-800 text-left text-[11px] text-zinc-500">
                          <th className="py-1.5 font-medium">Table</th>
                          <th className="py-1.5 text-right font-medium">Rows</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {storage.tables.map((t) => (
                          <tr key={t.table}>
                            <td className="py-1.5 font-mono text-zinc-700 dark:text-zinc-300">{t.table}</td>
                            <td className="py-1.5 text-right font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                              {t.missing ? 'Not migrated' : t.rowCount.toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Largest Stored Documents</h3>
                  {storage.largestFiles.length === 0 ? (
                    <p className="text-xs text-zinc-500 py-4">No uploaded documents in storage yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {storage.largestFiles.map((file) => (
                        <div key={file.recordId} className="flex items-center justify-between gap-2 text-xs pb-2 border-b border-zinc-100 dark:border-zinc-800/70 last:border-b-0">
                          <div className="min-w-0">
                            <p className="font-medium truncate text-zinc-800 dark:text-zinc-200">{file.filename}</p>
                            <p className="text-[10px] text-zinc-500">
                              {file.mimeType} · {formatBytes(file.sizeBytes)} · {file.rightsConfirmed ? 'Rights confirmed' : 'Rights unconfirmed'}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={deletingMediaId === file.recordId}
                            onClick={() => void handleDeleteMedia(file.recordId)}
                            className="shrink-0 p-1.5 rounded border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-400 hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                            title="Delete stored file"
                          >
                            {deletingMediaId === file.recordId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* 7. SOURCE LICENSES & PERMISSIONS TAB */}
      {tab === 'licenses' && (
        <div className="space-y-4">
          {licensesLoading && !licenses ? (
            <div className="py-12 text-center text-xs text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
              Loading license compliance report...
            </div>
          ) : licenses ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Records Missing License</p>
                  <p className={`mt-1 text-2xl font-serif font-medium tabular-nums ${licenses.missingRecordLicense > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-800 dark:text-emerald-400'}`}>
                    {licenses.missingRecordLicense.toLocaleString()}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Media Unconfirmed Rights</p>
                  <p className={`mt-1 text-2xl font-serif font-medium tabular-nums ${licenses.unconfirmedMediaRights > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-800 dark:text-emerald-400'}`}>
                    {licenses.unconfirmedMediaRights} / {licenses.mediaTotal}
                  </p>
                </div>
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">Tracked Source Policies</p>
                  <p className="mt-1 text-2xl font-serif font-medium tabular-nums">{licenses.sources.length}</p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3 overflow-x-auto">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Source Connector Terms &amp; Licensing</h3>
                <table className="w-full text-xs min-w-[640px]">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 text-left text-[11px] text-zinc-500">
                      <th className="py-2 pr-3 font-medium">Source</th>
                      <th className="py-2 px-3 font-medium">Licensing &amp; Permissions</th>
                      <th className="py-2 px-3 font-medium">Enabled</th>
                      <th className="py-2 pl-3 text-right font-medium">Edit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {licenses.sources.map((s) => (
                      <tr key={s.providerKey}>
                        <td className="py-2 pr-3 font-medium text-zinc-800 dark:text-zinc-200">{s.displayName}</td>
                        <td className="py-2 px-3 text-zinc-600 dark:text-zinc-400">
                          {s.termsAndLicensing || <span className="text-amber-700 dark:text-amber-400">Needs review</span>}
                        </td>
                        <td className="py-2 px-3">{s.enabled ? 'Active' : 'Disabled'}</td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              const full = dashboard?.sourceStatuses.find((x) => x.providerKey === s.providerKey);
                              if (full) setEditingSource({ ...full });
                            }}
                            className="text-xs text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                          >
                            Update terms
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Record License Distribution</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                  {licenses.recordLicenseDistribution.map((row) => (
                    <div key={row.license} className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18202c]">
                      <span className="truncate text-zinc-700 dark:text-zinc-300">{row.license}</span>
                      <span className="font-mono tabular-nums text-zinc-500">{row.count.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* 8. IMPORT JOBS & ERROR LOGS TAB */}
      {tab === 'jobs_errors' && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                Import Jobs Monitor
              </h3>
              <button
                type="button"
                onClick={() => void refreshAll()}
                className="text-xs text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Refresh
              </button>
            </div>
            <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
              {(dashboard?.recentJobs || []).length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No import jobs recorded yet.</p>
              ) : (
                (dashboard?.recentJobs || []).map((raw) => {
                  const id = String(raw.id || '');
                  const status = String(raw.status || 'unknown');
                  const sourceName = String(raw.source_name || 'Unnamed job');
                  const format = String(raw.source_format || 'unknown');
                  const imported = Number(raw.imported_rows || 0);
                  const total = Number(raw.total_rows || 0);
                  const dupes = Number(raw.duplicate_rows || 0);
                  const errMsg = raw.error_message ? String(raw.error_message) : null;
                  return (
                    <div key={id} className="p-3 rounded-lg border border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18202c] space-y-1.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{sourceName}</p>
                          <p className="text-[11px] text-zinc-500">
                            {format.toUpperCase()} · {imported}/{total} imported · {dupes} duplicates
                          </p>
                        </div>
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-medium capitalize ${
                            status === 'completed'
                              ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300'
                              : status === 'failed'
                                ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300'
                                : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300'
                          }`}
                        >
                          {status}
                        </span>
                      </div>
                      {errMsg && <p className="text-[11px] text-red-700 dark:text-red-400">{errMsg}</p>}
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {status === 'running' && (
                          <button
                            type="button"
                            disabled={jobActionId === id}
                            onClick={() => void handleJobAction(id, 'pause')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] rounded border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                          >
                            <Pause className="w-3 h-3" /> Pause
                          </button>
                        )}
                        {status === 'paused' && (
                          <button
                            type="button"
                            disabled={jobActionId === id}
                            onClick={() => void handleJobAction(id, 'resume')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] rounded border border-emerald-300 text-emerald-900 dark:text-emerald-300 cursor-pointer"
                          >
                            <Play className="w-3 h-3" /> Resume
                          </button>
                        )}
                        {(status === 'failed' || status === 'partial') && (
                          <button
                            type="button"
                            disabled={jobActionId === id}
                            onClick={() => void handleJobAction(id, 'retry')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] rounded border border-amber-300 text-amber-900 dark:text-amber-300 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" /> Retry
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-red-700 dark:text-red-400" />
                Unified Error Logs
              </h3>
              {errorLogs && (
                <span className="text-[11px] text-zinc-500 tabular-nums">
                  {errorLogs.errorCount} error(s) · {errorLogs.warningCount} warning(s)
                </span>
              )}
            </div>
            {errorsLoading && !errorLogs ? (
              <p className="text-xs text-zinc-500 py-4">Loading error logs...</p>
            ) : !errorLogs || errorLogs.entries.length === 0 ? (
              <div className="py-8 text-center text-xs text-emerald-800 dark:text-emerald-400 flex items-center justify-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                No database, import, or connector errors logged.
              </div>
            ) : (
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {errorLogs.entries.map((entry) => (
                  <div
                    key={entry.id}
                    className={`p-3 rounded-lg border text-xs space-y-1 ${
                      entry.severity === 'error'
                        ? 'border-red-200 bg-red-50/50 dark:border-red-900/50 dark:bg-red-950/20'
                        : 'border-amber-200 bg-amber-50/50 dark:border-amber-900/50 dark:bg-amber-950/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">{entry.title}</span>
                      <span className="text-[10px] text-zinc-500 whitespace-nowrap">{formatDate(entry.timestamp)}</span>
                    </div>
                    <p className="text-zinc-700 dark:text-zinc-300">{entry.message}</p>
                    <p className="text-[10px] text-zinc-500">
                      Source: {entry.source.replace(/_/g, ' ')}{entry.actor ? ` · ${entry.actor}` : ''}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 9. BACKUP & RESTORE TAB */}
      {tab === 'backup' && (
        <div className="space-y-4">
          {/* Database Connection & Schema Health */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Database Connection &amp; Schema Health
                </h3>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-medium rounded-full border ${
                  !dashboard
                    ? 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700'
                    : (m?.missingTables?.length || 0) > 0
                      ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/50'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50'
                }`}
              >
                {!dashboard
                  ? 'Not Loaded'
                  : (m?.missingTables?.length || 0) > 0
                    ? `Connected · ${m?.missingTables?.length} table(s) missing`
                    : 'Connected · Monitored tables present'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                <p className="text-[11px] text-zinc-500">Last Verified Backup</p>
                <p className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {m?.lastSuccessfulBackup ? formatDate(m.lastSuccessfulBackup) : 'No verified backup logged'}
                </p>
              </div>
              <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                <p className="text-[11px] text-zinc-500">Tracked Media Storage</p>
                <p className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {m ? `${formatBytes(m.totalStorageBytes)} (${m.importedDocuments} file(s))` : '—'}
                </p>
              </div>
              <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                <p className="text-[11px] text-zinc-500">Failed Imports / Jobs</p>
                <p className="mt-0.5 font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {m ? `${m.failedImports} failed · ${m.activeImports} active` : '—'}
                </p>
              </div>
            </div>

            {(m?.missingTables?.length || 0) > 0 && (
              <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                <p className="font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Missing Supabase table(s) in schema cache:
                </p>
                <p className="font-mono text-[11px] break-words">
                  {m?.missingTables?.join(', ')}
                </p>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
              <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-400">
                <Download className="w-5 h-5" />
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Export Full Database Backup
                </h3>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Downloads a structured JSON snapshot containing repositories, collections, historical records, source citations, import jobs, source connector metadata (no API keys), duplicate queue items, and contribution metadata.
              </p>
              <button
                type="button"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackup()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                {downloadingBackup ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Download JSON Backup
              </button>
            </div>

            <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
              <div className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
                <Upload className="w-5 h-5" />
                <h3 className="text-base font-serif font-medium">Restore From JSON Backup</h3>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">
                Performs a safe, non-destructive merge by record ID. Every backup is validated with a dry-run preview before writing any rows, and living-person privacy flags are re-applied automatically. Max upload: 1.9 MB.
              </p>
              <input
                ref={restoreInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(e) => void handleRestoreFileChange(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => restoreInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <FileUp className="w-4 h-4" />
                Select Backup File &amp; Validate
              </button>

              {restoreDryRunResult && restoreDryRunResult.valid && (
                <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20 space-y-2 text-xs">
                  <p className="font-semibold text-emerald-900 dark:text-emerald-300">
                    Validated: {restoreFilename}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 tabular-nums">
                    {Object.entries(restoreDryRunResult.counts || {}).map(([k, v]) => (
                      <div key={k} className="bg-white dark:bg-[#121821] px-2 py-1 rounded border border-zinc-200 dark:border-zinc-800">
                        <span className="text-zinc-500">{k}:</span> <strong>{v}</strong>
                      </div>
                    ))}
                  </div>
                  {(restoreDryRunResult.livingRecordsProtected || 0) > 0 && (
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      {restoreDryRunResult.livingRecordsProtected} potentially living record(s) will be forced non-public during restore.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      disabled={restoring}
                      onClick={() => void handleConfirmRestore()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
                    >
                      {restoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                      Confirm Non-Destructive Restore
                    </button>
                    <button
                      type="button"
                      onClick={() => { setRestoreSnapshot(null); setRestoreDryRunResult(null); setRestoreFilename(''); }}
                      className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Backup History Log */}
          <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-zinc-600 dark:text-zinc-400 shrink-0" />
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Backup &amp; Restore History
                </h3>
              </div>
              <span className="text-[11px] text-zinc-500 tabular-nums">
                {(dashboard?.backupHistory || []).length} recent entries
              </span>
            </div>

            {m?.missingTables?.includes('backup_snapshots_log') ? (
              <div className="p-3 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200">
                The <code className="font-mono">backup_snapshots_log</code> table is not yet installed in Supabase. Run migration <code className="font-mono">010_long_term_database_expansion.sql</code> in the Supabase SQL Editor to enable persistent backup and restore history logging.
              </div>
            ) : (dashboard?.backupHistory || []).length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">
                No verified backups or dry-runs logged yet. Run migration <code className="font-mono">010_long_term_database_expansion.sql</code> if not yet applied, then export a backup or run a restore dry-run.
              </p>
            ) : (
              <div className="overflow-x-auto -mx-4 sm:mx-0">
                <table className="w-full min-w-[640px] text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500">
                      <th className="py-2 px-3 font-medium">Operation</th>
                      <th className="py-2 px-3 font-medium text-right">Records</th>
                      <th className="py-2 px-3 font-medium text-right">Collections</th>
                      <th className="py-2 px-3 font-medium text-right">Size</th>
                      <th className="py-2 px-3 font-medium">Verified</th>
                      <th className="py-2 px-3 font-medium">Performed By</th>
                      <th className="py-2 px-3 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {(dashboard?.backupHistory || []).map((entry, idx) => {
                      const op = String(entry.operation || 'unknown').replace(/_/g, ' ');
                      const verified = Boolean(entry.verified);
                      const recCount = Number(entry.record_count ?? 0);
                      const colCount = Number(entry.collection_count ?? 0);
                      const sizeBytes = Number(entry.size_bytes ?? 0);
                      const performedBy = entry.performed_by ? String(entry.performed_by) : '—';
                      const createdAt = entry.created_at ? String(entry.created_at) : null;
                      return (
                        <tr key={String(entry.id || idx)} className="hover:bg-zinc-50/60 dark:hover:bg-[#18202c]">
                          <td className="py-2 px-3 font-medium capitalize text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                            {op}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-zinc-700 dark:text-zinc-300">
                            {Number.isFinite(recCount) ? recCount.toLocaleString() : '0'}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-zinc-700 dark:text-zinc-300">
                            {Number.isFinite(colCount) ? colCount.toLocaleString() : '0'}
                          </td>
                          <td className="py-2 px-3 text-right tabular-nums text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                            {Number.isFinite(sizeBytes) && sizeBytes > 0 ? formatBytes(sizeBytes) : '—'}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-[10px] font-medium rounded-full border ${
                                verified
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/50'
                                  : 'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/50'
                              }`}
                            >
                              {verified ? 'Verified' : 'Unverified'}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-zinc-600 dark:text-zinc-400 max-w-[180px] truncate" title={performedBy}>
                            {performedBy}
                          </td>
                          <td className="py-2 px-3 text-zinc-500 whitespace-nowrap tabular-nums">
                            {createdAt ? formatDate(createdAt) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 10. EXISTING COLLECTIONS, BATCH IMPORTER & CONNECTOR JOBS */}
      {tab === 'collections' && (
        <AdminCollectionImporter
          adminData={adminData}
          adminLoading={adminLoading}
          migrationVersion={migrationVersion}
          dupStatusFilter={dupStatusFilter}
          onChangeDupStatusFilter={onChangeDupStatusFilter}
          onRefresh={onRefresh}
          onStatusRefresh={onStatusRefresh}
          onBannerError={onBannerError}
          onBannerNotice={onBannerNotice}
        />
      )}

      {/* 11. STEP 13 MEMBERSHIP & BUSINESS ANALYTICS */}
      {tab === 'business' && <BusinessAdminPanel />}

      {/* 12. STEP 15 LONG-TERM DATABASE EXPANSION & GOVERNANCE */}
      {tab === 'expansion' && (
        <DatabaseExpansionPanel
          onSuccess={onBannerNotice}
          onError={onBannerError}
          onDownloadBackup={() => void handleDownloadBackup()}
        />
      )}

      {/* MODAL: Edit Source Connector */}
      {editingSource && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveSourceEdit}
            className="w-full max-w-lg rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-5 space-y-3 my-auto"
          >
            <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-2">
              <h3 className="text-base font-serif font-medium">Edit Connector: {editingSource.providerKey}</h3>
              <button type="button" onClick={() => setEditingSource(null)} className="text-zinc-400 hover:text-zinc-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <label className="block space-y-1">
                <span className="text-zinc-500">Display Name</span>
                <input
                  required
                  value={editingSource.displayName}
                  onChange={(e) => setEditingSource({ ...editingSource, displayName: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-zinc-500">Base URL</span>
                <input
                  required
                  type="url"
                  value={editingSource.baseUrl}
                  onChange={(e) => setEditingSource({ ...editingSource, baseUrl: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-zinc-500">Terms &amp; Licensing</span>
                <input
                  value={editingSource.termsAndLicensing || ''}
                  onChange={(e) => setEditingSource({ ...editingSource, termsAndLicensing: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-zinc-500">Env Var Name (never paste secret keys)</span>
                <input
                  value={editingSource.authEnvVar || ''}
                  onChange={(e) => setEditingSource({ ...editingSource, authEnvVar: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c] font-mono"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-zinc-500">Notes</span>
                <textarea
                  rows={2}
                  value={editingSource.notes || ''}
                  onChange={(e) => setEditingSource({ ...editingSource, notes: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingSource.enabled}
                  onChange={(e) => setEditingSource({ ...editingSource, enabled: e.target.checked })}
                />
                Connector Enabled
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingSource(null)} className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingConnector}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Edit / Correct Historical Record */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveRecordEdit}
            className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-5 space-y-3 my-auto max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-2">
              <h3 className="text-base font-serif font-medium">Correct Historical Record</h3>
              <button type="button" onClick={() => setEditingRecord(null)} className="text-zinc-400 hover:text-zinc-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1 sm:col-span-2">
                <span className="text-zinc-500">Full Name *</span>
                <input
                  required
                  value={editingRecord.full_name}
                  onChange={(e) => setEditingRecord({ ...editingRecord, full_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Category</span>
                <select
                  value={editingRecord.module_type}
                  onChange={(e) => setEditingRecord({ ...editingRecord, module_type: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                >
                  {MODULE_OPTIONS.map((mod) => (
                    <option key={mod} value={mod}>{moduleLabel(mod)}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Country</span>
                <input
                  value={editingRecord.country || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, country: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Birth Date</span>
                <input
                  value={editingRecord.birth_date || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, birth_date: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Birth Place</span>
                <input
                  value={editingRecord.birth_place || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, birth_place: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Death Date</span>
                <input
                  value={editingRecord.death_date || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, death_date: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Death Place</span>
                <input
                  value={editingRecord.death_place || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, death_place: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">Source Title</span>
                <input
                  value={editingRecord.source_title || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, source_title: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-zinc-500">License Note</span>
                <input
                  value={editingRecord.license_note || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, license_note: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-zinc-500">Source URL</span>
                <input
                  value={editingRecord.source_url || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, source_url: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <label className="space-y-1 sm:col-span-2">
                <span className="text-zinc-500">Transcript / Correction Notes</span>
                <textarea
                  rows={3}
                  value={editingRecord.transcript || ''}
                  onChange={(e) => setEditingRecord({ ...editingRecord, transcript: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </label>
              <div className="sm:col-span-2 flex flex-wrap gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingRecord.is_public)}
                    onChange={(e) => setEditingRecord({ ...editingRecord, is_public: e.target.checked })}
                  />
                  Public
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingRecord.is_living)}
                    onChange={(e) => setEditingRecord({ ...editingRecord, is_living: e.target.checked })}
                  />
                  Living Protected
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editingRecord.is_private)}
                    onChange={(e) => setEditingRecord({ ...editingRecord, is_private: e.target.checked })}
                  />
                  Private
                </label>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingRecord(null)} className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingRecord}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                Save Corrections
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Record Modal */}
      {confirmDeleteRecId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Delete Historical Record?</h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              This permanently removes the record from the historical records database and writes an audit log entry.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDeleteRecId(null)} className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteRecord(confirmDeleteRecId)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-700 text-white hover:bg-red-600 cursor-pointer"
              >
                Delete Record
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Remove Custom Source Modal */}
      {confirmDeleteSourceKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Remove Custom Connector?</h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              Remove <code className="font-mono">{confirmDeleteSourceKey}</code> from the source registry? Previously imported records will remain intact.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirmDeleteSourceKey(null)} className="px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleRemoveConnector(confirmDeleteSourceKey)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-700 text-white hover:bg-red-600 cursor-pointer"
              >
                Remove Connector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
