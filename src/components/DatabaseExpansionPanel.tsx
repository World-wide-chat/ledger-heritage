import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Database,
  Download,
  Gauge,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  apiFetchJson,
  COLLECTION_CATEGORIES,
  collectionCategoryLabel,
  WORLD_REGIONS_META,
  WORLDWIDE_SOURCE_CATEGORIES,
  worldRegionLabel,
  type AcquisitionStage,
  type BackupLogItem,
  type CollectionAcquisitionItem,
  type CollectionPriorityRecord,
  type CollectionPriorityTier,
  type DbPerformanceLive,
  type DbPerformanceSnapshotItem,
  type ImportCheckpointItem,
  type ImportJob,
  type LicensePermissionStatus,
  type MaintenanceRunItem,
  type QualityQueueRecord,
  type RecordQualityStatus,
  type SourceConnectorEntry,
  type SourceLicenseRegistryItem,
  type SourceSyncScheduleItem,
  type SyncFrequency,
} from '../lib/historicalDbClient';

type ExpansionSubTab =
  | 'collections'
  | 'acquisitions'
  | 'licensing'
  | 'quality'
  | 'sync_recovery'
  | 'maintenance_perf';

interface OverviewResponse {
  schemaReady: boolean;
  collections: CollectionPriorityRecord[];
  acquisitions: CollectionAcquisitionItem[];
  licenses: SourceLicenseRegistryItem[];
  schedules: SourceSyncScheduleItem[];
  checkpoints: ImportCheckpointItem[];
  maintenanceRuns: MaintenanceRunItem[];
  performanceSnapshots: DbPerformanceSnapshotItem[];
  backupLogs: BackupLogItem[];
  recoverableJobs: Array<ImportJob & { recoverable?: boolean }>;
  summary: {
    prioritizedCollectionsCount: number;
    acquisitionsTotal: number;
    acquisitionsAcquired: number;
    acquisitionsAuthorized: number;
    licensesAuthorized: number;
    licensesRestrictedOrRevoked: number;
    licensesPendingReview: number;
    qualityVerified: number;
    qualityNeedsCorrection: number;
    qualityQuarantined: number;
    qualityPendingReview: number;
    activeSchedules: number;
    dueSchedules: number;
    recoverableJobsCount: number;
    daysSinceLastBackup: number | null;
    apiLatency: {
      sampleCount: number;
      errorCount: number;
      errorRatePct: number;
      avgLatencyMs: number;
      p95LatencyMs: number;
      uptimeSeconds: number;
    } | null;
  };
}

interface Props {
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
  onDownloadBackup: () => void;
}

const PRIORITY_BADGE: Record<CollectionPriorityTier, string> = {
  critical: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
  high: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  standard: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
  low: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

const STAGE_BADGE: Record<AcquisitionStage, string> = {
  proposed: 'bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300',
  licensing_review: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  authorized: 'bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-300',
  ingesting: 'bg-indigo-100 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-300',
  quality_review: 'bg-purple-100 text-purple-900 dark:bg-purple-900/40 dark:text-purple-300',
  acquired: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
  paused: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-400',
  restricted: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
  failed: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
};

const PERMISSION_BADGE: Record<LicensePermissionStatus, string> = {
  authorized: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
  pending_review: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  restricted: 'bg-orange-100 text-orange-900 dark:bg-orange-900/40 dark:text-orange-300',
  revoked: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
};

function fmtDate(val?: string | null): string {
  if (!val) return '—';
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? val : d.toLocaleString();
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export const DatabaseExpansionPanel: React.FC<Props> = ({
  onSuccess,
  onError,
  onDownloadBackup,
}) => {
  const [subTab, setSubTab] = useState<ExpansionSubTab>('collections');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [sourcesList, setSourcesList] = useState<SourceConnectorEntry[]>([]);

  // 1. Collection prioritization filters & draft edits
  const [colCountryFilter, setColCountryFilter] = useState('');
  const [colRegionFilter, setColRegionFilter] = useState('all');
  const [colCategoryFilter, setColCategoryFilter] = useState('all');
  const [colPeriodFilter, setColPeriodFilter] = useState('');
  const [colPriorityFilter, setColPriorityFilter] = useState('all');
  const [savingColId, setSavingColId] = useState<string | null>(null);
  const [colDrafts, setColDrafts] = useState<
    Record<string, { priorityTier: CollectionPriorityTier; priorityScore: number; historicalPeriod: string; syncFrequency: string }>
  >({});

  // 2. Acquisitions creation state
  const [newAcqTitle, setNewAcqTitle] = useState('');
  const [newAcqCountry, setNewAcqCountry] = useState('United States');
  const [newAcqRegion, setNewAcqRegion] = useState('us_territories');
  const [newAcqCategory, setNewAcqCategory] = useState('us_census');
  const [newAcqPeriod, setNewAcqPeriod] = useState('1850–1940');
  const [newAcqPriority, setNewAcqPriority] = useState<CollectionPriorityTier>('high');
  const [newAcqProviderKey, setNewAcqProviderKey] = useState('');
  const [newAcqSourceUrl, setNewAcqSourceUrl] = useState('');
  const [newAcqEst, setNewAcqEst] = useState('');
  const [newAcqLicenseType, setNewAcqLicenseType] = useState('public_domain');
  const [newAcqLicenseVerified, setNewAcqLicenseVerified] = useState(false);
  const [newAcqAuthConfirmed, setNewAcqAuthConfirmed] = useState(false);
  const [creatingAcq, setCreatingAcq] = useState(false);
  const [updatingAcqId, setUpdatingAcqId] = useState<string | null>(null);

  // 3. Dynamic custom archival source form (no site rebuild required)
  const [showCustomSourceForm, setShowCustomSourceForm] = useState(false);
  const [dynName, setDynName] = useState('');
  const [dynCountry, setDynCountry] = useState('');
  const [dynWorldRegion, setDynWorldRegion] = useState('europe');
  const [dynBaseUrl, setDynBaseUrl] = useState('');
  const [dynSearchTemplate, setDynSearchTemplate] = useState('');
  const [dynResultsPath, setDynResultsPath] = useState('results');
  const [dynTitleField, setDynTitleField] = useState('title');
  const [dynDateField, setDynDateField] = useState('date');
  const [dynLocationField, setDynLocationField] = useState('place');
  const [dynRefField, setDynRefField] = useState('id');
  const [dynUrlField, setDynUrlField] = useState('url');
  const [dynAuthEnvVar, setDynAuthEnvVar] = useState('');
  const [dynLicenseTerms, setDynLicenseTerms] = useState('Public Domain / Open Archive JSON API');
  const [savingDynamicSource, setSavingDynamicSource] = useState(false);
  const [updatingLicenseKey, setUpdatingLicenseKey] = useState<string | null>(null);

  // 4. Quality review & Fuzzy duplicates
  const [qualityFilter, setQualityFilter] = useState<RecordQualityStatus | 'all'>('needs_correction');
  const [qualityQueue, setQualityQueue] = useState<QualityQueueRecord[]>([]);
  const [qualityLoading, setQualityLoading] = useState(false);
  const [scanningQuality, setScanningQuality] = useState(false);
  const [scanningFuzzyDups, setScanningFuzzyDups] = useState(false);
  const [updatingRecordQualityId, setUpdatingRecordQualityId] = useState<string | null>(null);

  // 5. Scheduled syncs & checkpoint recovery
  const [schedProviderKey, setSchedProviderKey] = useState('chronicling_america');
  const [schedQueryTerm, setSchedQueryTerm] = useState('');
  const [schedCategory, setSchedCategory] = useState('newspapers_obituaries');
  const [schedCollectionId, setSchedCollectionId] = useState('');
  const [schedFreq, setSchedFreq] = useState<SyncFrequency>('weekly');
  const [schedMaxPages, setSchedMaxPages] = useState(3);
  const [creatingSched, setCreatingSched] = useState(false);
  const [runningDueSyncs, setRunningDueSyncs] = useState(false);
  const [scheduleActionId, setScheduleActionId] = useState<string | null>(null);
  const [recoveringJobId, setRecoveringJobId] = useState<string | null>(null);

  // 6. Maintenance, Performance, Backup Monitor
  const [runningMaintTask, setRunningMaintTask] = useState<string | null>(null);
  const [livePerf, setLivePerf] = useState<DbPerformanceLive | null>(null);
  const [benchmarking, setBenchmarking] = useState(false);
  const [backupMonitor, setBackupMonitor] = useState<{
    storage: {
      mediaBytes: number;
      estimatedStructuredBytes: number;
      totalEstimatedBytes: number;
      counts: Record<string, number>;
    };
    backupHealth: {
      daysSinceLastBackup: number | null;
      backupOverdue: boolean;
      lastExportAt: string | null;
      lastVerifiedAt: string | null;
      lastChecksum: string | null;
    };
    logs: BackupLogItem[];
  } | null>(null);
  const [verifyingIntegrity, setVerifyingIntegrity] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, dir] = await Promise.all([
        apiFetchJson<OverviewResponse>('/api/historical-db/admin/expansion/overview'),
        apiFetchJson<{ sources: SourceConnectorEntry[] }>('/api/historical-db/sources'),
      ]);
      setOverview(ov);
      setSourcesList(dir.sources || []);
      const drafts: Record<
        string,
        { priorityTier: CollectionPriorityTier; priorityScore: number; historicalPeriod: string; syncFrequency: string }
      > = {};
      for (const c of ov.collections || []) {
        drafts[c.id] = {
          priorityTier: (c.priority_tier || 'standard') as CollectionPriorityTier,
          priorityScore: Number(c.priority_score ?? 50),
          historicalPeriod: c.historical_period || (c.date_start_year ? `${c.date_start_year}–${c.date_end_year || ''}` : ''),
          syncFrequency: c.sync_frequency || 'manual',
        };
      }
      setColDrafts(drafts);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load expansion overview.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  const loadQualityQueue = useCallback(async () => {
    setQualityLoading(true);
    try {
      const res = await apiFetchJson<{ records: QualityQueueRecord[] }>(
        `/api/historical-db/admin/expansion/quality/queue?status=${encodeURIComponent(qualityFilter)}&limit=50`
      );
      setQualityQueue(res.records || []);
    } catch {
      setQualityQueue([]);
    } finally {
      setQualityLoading(false);
    }
  }, [qualityFilter]);

  const loadPerfAndBackups = useCallback(async () => {
    try {
      const [p, b] = await Promise.all([
        apiFetchJson<{ live: DbPerformanceLive }>('/api/historical-db/admin/expansion/performance'),
        apiFetchJson<{
          storage: {
            mediaBytes: number;
            estimatedStructuredBytes: number;
            totalEstimatedBytes: number;
            counts: Record<string, number>;
          };
          backupHealth: {
            daysSinceLastBackup: number | null;
            backupOverdue: boolean;
            lastExportAt: string | null;
            lastVerifiedAt: string | null;
            lastChecksum: string | null;
          };
          logs: BackupLogItem[];
        }>('/api/historical-db/admin/expansion/backups/monitor'),
      ]);
      setLivePerf(p.live);
      setBackupMonitor(b);
    } catch {
      // ignore initial error when unconfigured
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (subTab === 'quality') {
      void loadQualityQueue();
    } else if (subTab === 'maintenance_perf') {
      void loadPerfAndBackups();
    }
  }, [subTab, loadQualityQueue, loadPerfAndBackups]);

  const filteredCollections = useMemo(() => {
    const cols = overview?.collections || [];
    return cols
      .filter((c) => {
        if (colPriorityFilter !== 'all' && (c.priority_tier || 'standard') !== colPriorityFilter) return false;
        if (colCategoryFilter !== 'all' && c.category !== colCategoryFilter) return false;
        if (colRegionFilter !== 'all' && (c.world_region || '') !== colRegionFilter) return false;
        if (colCountryFilter.trim() && !(c.country || '').toLowerCase().includes(colCountryFilter.trim().toLowerCase())) {
          return false;
        }
        if (colPeriodFilter.trim()) {
          const periodTxt = `${c.historical_period || ''} ${c.date_start_year || ''}-${c.date_end_year || ''}`.toLowerCase();
          if (!periodTxt.includes(colPeriodFilter.trim().toLowerCase())) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b.priority_score ?? 50) - Number(a.priority_score ?? 50));
  }, [overview?.collections, colPriorityFilter, colCategoryFilter, colRegionFilter, colCountryFilter, colPeriodFilter]);

  const handleSaveCollectionPriority = async (collectionId: string) => {
    const draft = colDrafts[collectionId];
    if (!draft) return;
    setSavingColId(collectionId);
    try {
      await apiFetchJson(`/api/historical-db/admin/expansion/collections/${collectionId}/priority`, {
        method: 'PATCH',
        body: JSON.stringify(draft),
      });
      onSuccess('Saved collection priority and synchronized real record count.');
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save collection priority.');
    } finally {
      setSavingColId(null);
    }
  };

  const handleCreateAcquisition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAcqTitle.trim()) return;
    setCreatingAcq(true);
    try {
      await apiFetchJson('/api/historical-db/admin/expansion/acquisitions', {
        method: 'POST',
        body: JSON.stringify({
          title: newAcqTitle,
          country: newAcqCountry,
          worldRegion: newAcqRegion,
          recordCategory: newAcqCategory,
          historicalPeriod: newAcqPeriod,
          priorityTier: newAcqPriority,
          priorityScore: newAcqPriority === 'critical' ? 95 : newAcqPriority === 'high' ? 75 : newAcqPriority === 'standard' ? 50 : 25,
          providerKey: newAcqProviderKey || null,
          sourceUrl: newAcqSourceUrl || null,
          targetRecordEstimate: newAcqEst ? Number(newAcqEst) : null,
          licenseType: newAcqLicenseType,
          licenseVerified: newAcqLicenseVerified,
          authorizationConfirmed: newAcqAuthConfirmed,
          stage: newAcqLicenseVerified && newAcqAuthConfirmed ? 'authorized' : 'proposed',
        }),
      });
      onSuccess('Added historical collection to acquisition workflow.');
      setNewAcqTitle('');
      setNewAcqSourceUrl('');
      setNewAcqEst('');
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create acquisition plan.');
    } finally {
      setCreatingAcq(false);
    }
  };

  const handleUpdateAcquisitionStage = async (
    acq: CollectionAcquisitionItem,
    patch: { stage?: AcquisitionStage; licenseVerified?: boolean; authorizationConfirmed?: boolean }
  ) => {
    setUpdatingAcqId(acq.id);
    try {
      await apiFetchJson(`/api/historical-db/admin/expansion/acquisitions/${acq.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onSuccess('Updated acquisition workflow state.');
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to transition acquisition stage.');
    } finally {
      setUpdatingAcqId(null);
    }
  };

  const handleUpdateLicensePermission = async (
    lic: SourceLicenseRegistryItem,
    permissionStatus: LicensePermissionStatus
  ) => {
    setUpdatingLicenseKey(lic.provider_key);
    try {
      await apiFetchJson('/api/historical-db/admin/expansion/licenses', {
        method: 'POST',
        body: JSON.stringify({
          providerKey: lic.provider_key,
          sourceName: lic.source_name,
          licenseCode: lic.license_code,
          permissionStatus,
          redistributionAllowed: lic.redistribution_allowed,
          commercialUseAllowed: lic.commercial_use_allowed,
          attributionRequired: lic.attribution_required,
          attributionText: lic.attribution_text,
          rateLimitRpm: lic.rate_limit_rpm,
          termsUrl: lic.terms_url,
          notes: lic.notes,
        }),
      });
      onSuccess(`Updated license permission for ${lic.source_name} to "${permissionStatus}".`);
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update source license permission.');
    } finally {
      setUpdatingLicenseKey(null);
    }
  };

  const handleAddDynamicSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingDynamicSource(true);
    try {
      await apiFetchJson('/api/historical-db/sources', {
        method: 'POST',
        body: JSON.stringify({
          displayName: dynName,
          country: dynCountry,
          worldRegion: dynWorldRegion,
          institutionType: 'open_collection',
          accessMethod: 'public_api',
          baseUrl: dynBaseUrl,
          documentationUrl: dynBaseUrl,
          authEnvVar: dynAuthEnvVar || null,
          termsAndLicensing: dynLicenseTerms,
          supportsPagination: dynSearchTemplate.includes('{page}'),
          customConnectorConfig: {
            searchUrlTemplate: dynSearchTemplate,
            resultsPath: dynResultsPath,
            titleField: dynTitleField,
            dateField: dynDateField || null,
            locationField: dynLocationField || null,
            countryDefault: dynCountry || null,
            referenceField: dynRefField || null,
            urlField: dynUrlField || null,
          },
        }),
      });
      onSuccess('Added dynamic archival connector without rebuilding the website. Verify its license in Source Licensing before running automated syncs.');
      setShowCustomSourceForm(false);
      setDynName('');
      setDynCountry('');
      setDynBaseUrl('');
      setDynSearchTemplate('');
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to register dynamic archive connector.');
    } finally {
      setSavingDynamicSource(false);
    }
  };

  const handleRunQualityScan = async (rescanAll = false) => {
    setScanningQuality(true);
    try {
      const res = await apiFetchJson<{ message: string }>('/api/historical-db/admin/expansion/quality/scan', {
        method: 'POST',
        body: JSON.stringify({ rescanAll, limit: 150 }),
      });
      onSuccess(res.message);
      await Promise.all([loadQualityQueue(), loadOverview()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Quality scan failed.');
    } finally {
      setScanningQuality(false);
    }
  };

  const handleUpdateRecordQuality = async (recordId: string, qualityStatus: RecordQualityStatus) => {
    setUpdatingRecordQualityId(recordId);
    try {
      await apiFetchJson(`/api/historical-db/admin/expansion/quality/${recordId}`, {
        method: 'PATCH',
        body: JSON.stringify({ qualityStatus }),
      });
      onSuccess(`Updated record quality review status to "${qualityStatus}".`);
      await Promise.all([loadQualityQueue(), loadOverview()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update record quality status.');
    } finally {
      setUpdatingRecordQualityId(null);
    }
  };

  const handleRunFuzzyDuplicateScan = async () => {
    setScanningFuzzyDups(true);
    try {
      const res = await apiFetchJson<{ message: string }>('/api/historical-db/admin/expansion/duplicates/scan-fuzzy', {
        method: 'POST',
      });
      onSuccess(res.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Fuzzy duplicate scan failed.');
    } finally {
      setScanningFuzzyDups(false);
    }
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedQueryTerm.trim()) return;
    setCreatingSched(true);
    try {
      await apiFetchJson('/api/historical-db/admin/expansion/schedules', {
        method: 'POST',
        body: JSON.stringify({
          providerKey: schedProviderKey,
          queryTerm: schedQueryTerm,
          sourceCategory: schedCategory,
          collectionId: schedCollectionId || null,
          frequency: schedFreq,
          maxPages: schedMaxPages,
          enabled: true,
        }),
      });
      onSuccess('Created authorized recurring sync schedule.');
      setSchedQueryTerm('');
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to create sync schedule.');
    } finally {
      setCreatingSched(false);
    }
  };

  const handleRunScheduleNow = async (id: string) => {
    setScheduleActionId(id);
    try {
      const res = await apiFetchJson<{ message: string }>(`/api/historical-db/admin/expansion/schedules/${id}/run`, {
        method: 'POST',
      });
      onSuccess(res.message);
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to run scheduled sync.');
    } finally {
      setScheduleActionId(null);
    }
  };

  const handleToggleSchedule = async (sched: SourceSyncScheduleItem) => {
    setScheduleActionId(sched.id);
    try {
      await apiFetchJson(`/api/historical-db/admin/expansion/schedules/${sched.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !sched.enabled }),
      });
      onSuccess(sched.enabled ? 'Paused scheduled sync.' : 'Enabled scheduled sync.');
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update schedule.');
    } finally {
      setScheduleActionId(null);
    }
  };

  const handleRunAllDue = async () => {
    setRunningDueSyncs(true);
    try {
      const res = await apiFetchJson<{ dueChecked: number; startedCount: number; blockedCount: number }>(
        '/api/historical-db/admin/expansion/schedules/run-due',
        { method: 'POST' }
      );
      onSuccess(`Checked ${res.dueChecked} due schedule(s): started ${res.startedCount}, blocked ${res.blockedCount}.`);
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to execute due sync schedules.');
    } finally {
      setRunningDueSyncs(false);
    }
  };

  const handleRecoverJob = async (jobId: string) => {
    setRecoveringJobId(jobId);
    try {
      const res = await apiFetchJson<{ message: string }>(`/api/historical-db/admin/expansion/checkpoints/${jobId}/recover`, {
        method: 'POST',
      });
      onSuccess(res.message);
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to recover job from checkpoint.');
    } finally {
      setRecoveringJobId(null);
    }
  };

  const handleRunMaintenance = async (taskType: string) => {
    setRunningMaintTask(taskType);
    try {
      const res = await apiFetchJson<{ message: string }>('/api/historical-db/admin/expansion/maintenance/run', {
        method: 'POST',
        body: JSON.stringify({ taskType }),
      });
      onSuccess(res.message);
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Database maintenance task failed.');
    } finally {
      setRunningMaintTask(null);
    }
  };

  const handleBenchmarkPerf = async () => {
    setBenchmarking(true);
    try {
      const res = await apiFetchJson<{ live: DbPerformanceLive }>(
        '/api/historical-db/admin/expansion/performance/benchmark',
        { method: 'POST' }
      );
      setLivePerf(res.live);
      onSuccess(`Captured real DB benchmark (Ping ${res.live.pingMs}ms, Indexed Search ${res.live.indexedSearchMs}ms).`);
      await loadOverview();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Performance benchmark failed.');
    } finally {
      setBenchmarking(false);
    }
  };

  const handleVerifyIntegrity = async () => {
    setVerifyingIntegrity(true);
    try {
      const res = await apiFetchJson<{ message: string; verified: boolean }>(
        '/api/historical-db/admin/expansion/backups/verify-live',
        { method: 'POST' }
      );
      if (res.verified) onSuccess(res.message);
      else onError(res.message);
      await Promise.all([loadPerfAndBackups(), loadOverview()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Integrity verification failed.');
    } finally {
      setVerifyingIntegrity(false);
    }
  };

  const s = overview?.summary;

  return (
    <div className="space-y-5">
      {/* Header & Migration Readiness Notice */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
        <div className="space-y-1">
          <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Layers className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            Long-Term Historical Database Expansion &amp; Governance
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Prioritize collections, track licensing &amp; acquisitions, audit record quality, schedule authorized syncs, recover checkpoints, and monitor database health.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadOverview()}
          disabled={loading}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Growth Console
        </button>
      </div>

      {overview && !overview.schemaReady && (
        <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Migration 010 Not Yet Applied in PostgreSQL / Supabase</p>
            <p>
              Run <code className="px-1 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50">supabase/migrations/010_long_term_database_expansion.sql</code> in your Supabase SQL Editor to activate collection prioritization columns, acquisition workflow tables, source licensing registry, checkpoint recovery logs, maintenance logs, and performance/backup tracking.
            </p>
          </div>
        </div>
      )}

      {/* KPI Strip */}
      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Acquisitions</p>
            <p className="mt-1 text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
              {s.acquisitionsAcquired}/{s.acquisitionsTotal}
            </p>
            <p className="text-[11px] text-zinc-500">{s.acquisitionsAuthorized} authorized</p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Licensed Sources</p>
            <p className="mt-1 text-xl font-serif font-medium text-emerald-900 dark:text-emerald-400 tabular-nums">
              {s.licensesAuthorized}
            </p>
            <p className="text-[11px] text-zinc-500">
              {s.licensesPendingReview} pending · {s.licensesRestrictedOrRevoked} blocked
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Quality Verified</p>
            <p className="mt-1 text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
              {s.qualityVerified.toLocaleString()}
            </p>
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {s.qualityNeedsCorrection} flagged · {s.qualityQuarantined} quarantined
            </p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Scheduled Syncs</p>
            <p className="mt-1 text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 tabular-nums">
              {s.activeSchedules}
            </p>
            <p className="text-[11px] text-zinc-500">{s.dueSchedules} due now</p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Recoverable Jobs</p>
            <p className={`mt-1 text-xl font-serif font-medium tabular-nums ${s.recoverableJobsCount > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-zinc-900 dark:text-zinc-100'}`}>
              {s.recoverableJobsCount}
            </p>
            <p className="text-[11px] text-zinc-500">Checkpointed imports</p>
          </div>
          <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500">Backup Age</p>
            <p className={`mt-1 text-xl font-serif font-medium tabular-nums ${s.daysSinceLastBackup === null || s.daysSinceLastBackup >= 7 ? 'text-red-700 dark:text-red-400' : 'text-emerald-900 dark:text-emerald-400'}`}>
              {s.daysSinceLastBackup === null ? 'None' : `${s.daysSinceLastBackup}d`}
            </p>
            <p className="text-[11px] text-zinc-500">
              {s.apiLatency ? `API avg ${s.apiLatency.avgLatencyMs}ms` : 'Health monitored'}
            </p>
          </div>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-zinc-200 dark:border-zinc-800">
        {[
          { id: 'collections', label: 'Collection Priority', icon: Database },
          { id: 'acquisitions', label: 'Acquisition Pipeline', icon: Globe },
          { id: 'licensing', label: 'Licensing & Dynamic Sources', icon: Scale },
          { id: 'quality', label: 'Quality & Fuzzy Dupes', icon: ShieldCheck },
          { id: 'sync_recovery', label: 'Syncs & Checkpoints', icon: CalendarClock },
          { id: 'maintenance_perf', label: 'Maintenance, Perf & Backups', icon: Gauge },
        ].map((item) => {
          const Icon = item.icon;
          const active = subTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSubTab(item.id as ExpansionSubTab)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                active
                  ? 'border-emerald-900 text-emerald-900 dark:border-emerald-400 dark:text-emerald-300'
                  : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* SUB-TAB 1: COLLECTION MANAGEMENT & PRIORITIZATION */}
      {subTab === 'collections' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
            <input
              value={colCountryFilter}
              onChange={(e) => setColCountryFilter(e.target.value)}
              placeholder="Filter by country..."
              className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
            />
            <select
              value={colRegionFilter}
              onChange={(e) => setColRegionFilter(e.target.value)}
              className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
            >
              <option value="all">All world regions</option>
              {WORLD_REGIONS_META.map((r) => (
                <option key={r.id} value={r.id}>{r.shortLabel}</option>
              ))}
            </select>
            <select
              value={colCategoryFilter}
              onChange={(e) => setColCategoryFilter(e.target.value)}
              className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
            >
              <option value="all">All record categories</option>
              {COLLECTION_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
            <input
              value={colPeriodFilter}
              onChange={(e) => setColPeriodFilter(e.target.value)}
              placeholder="Historical period (e.g. 1850)..."
              className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
            />
            <select
              value={colPriorityFilter}
              onChange={(e) => setColPriorityFilter(e.target.value)}
              className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
            >
              <option value="all">All priority tiers</option>
              <option value="critical">Critical priority</option>
              <option value="high">High priority</option>
              <option value="standard">Standard priority</option>
              <option value="low">Low priority</option>
            </select>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] overflow-x-auto">
            <table className="w-full text-xs min-w-[820px]">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-left text-[11px] text-zinc-500">
                  <th className="py-2 px-3 font-medium">Collection</th>
                  <th className="py-2 px-3 font-medium">Country / Region</th>
                  <th className="py-2 px-3 font-medium">Category &amp; Period</th>
                  <th className="py-2 px-3 font-medium">Real Imported</th>
                  <th className="py-2 px-3 font-medium">Priority Tier &amp; Score</th>
                  <th className="py-2 px-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {filteredCollections.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-zinc-500">
                      No historical collections matched these filters.
                    </td>
                  </tr>
                ) : (
                  filteredCollections.map((c) => {
                    const draft = colDrafts[c.id] || {
                      priorityTier: (c.priority_tier || 'standard') as CollectionPriorityTier,
                      priorityScore: Number(c.priority_score ?? 50),
                      historicalPeriod: c.historical_period || '',
                      syncFrequency: c.sync_frequency || 'manual',
                    };
                    const importedReal = Number(c.imported_record_count ?? c.record_count ?? 0);
                    return (
                      <tr key={c.id} className="hover:bg-zinc-50/60 dark:hover:bg-zinc-900/30">
                        <td className="py-2.5 px-3">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100">{c.title}</p>
                          <p className="text-[10px] text-zinc-500">
                            Updated: {fmtDate(c.last_successful_update_at || c.created_at)}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-zinc-700 dark:text-zinc-300">
                          <p>{c.country || 'Unspecified'}</p>
                          <p className="text-[10px] text-zinc-500">{c.world_region ? worldRegionLabel(c.world_region) : 'Region not set'}</p>
                        </td>
                        <td className="py-2.5 px-3 space-y-1">
                          <p className="text-zinc-700 dark:text-zinc-300">{collectionCategoryLabel(c.category)}</p>
                          <input
                            value={draft.historicalPeriod}
                            onChange={(e) =>
                              setColDrafts((prev) => ({
                                ...prev,
                                [c.id]: { ...draft, historicalPeriod: e.target.value },
                              }))
                            }
                            placeholder="Period (e.g. 1880-1920)"
                            className="w-36 px-2 py-1 text-[11px] rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums">
                          <span className={importedReal > 0 ? 'text-emerald-800 dark:text-emerald-400 font-semibold' : 'text-zinc-400'}>
                            {importedReal.toLocaleString()}
                          </span>
                          {c.target_record_estimate ? (
                            <span className="text-[10px] text-zinc-400"> / {c.target_record_estimate.toLocaleString()}</span>
                          ) : null}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5">
                            <select
                              value={draft.priorityTier}
                              onChange={(e) =>
                                setColDrafts((prev) => ({
                                  ...prev,
                                  [c.id]: { ...draft, priorityTier: e.target.value as CollectionPriorityTier },
                                }))
                              }
                              className="px-2 py-1 text-[11px] rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                            >
                              <option value="critical">Critical</option>
                              <option value="high">High</option>
                              <option value="standard">Standard</option>
                              <option value="low">Low</option>
                            </select>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              value={draft.priorityScore}
                              onChange={(e) =>
                                setColDrafts((prev) => ({
                                  ...prev,
                                  [c.id]: { ...draft, priorityScore: Math.max(0, Math.min(100, Number(e.target.value) || 0)) },
                                }))
                              }
                              className="w-14 px-2 py-1 text-[11px] font-mono rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                            />
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            disabled={savingColId === c.id}
                            onClick={() => void handleSaveCollectionPriority(c.id)}
                            className="px-2.5 py-1.5 text-[11px] font-medium rounded bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
                          >
                            {savingColId === c.id ? 'Saving...' : 'Save'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: ACQUISITION WORKFLOW */}
      {subTab === 'acquisitions' && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => void handleCreateAcquisition(e)}
            className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3"
          >
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Plus className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              Propose New Historical Record Acquisition
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <input
                required
                value={newAcqTitle}
                onChange={(e) => setNewAcqTitle(e.target.value)}
                placeholder="Collection title (e.g. 1911 Ireland Census)"
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              />
              <input
                value={newAcqCountry}
                onChange={(e) => setNewAcqCountry(e.target.value)}
                placeholder="Country"
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              />
              <select
                value={newAcqRegion}
                onChange={(e) => setNewAcqRegion(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                {WORLD_REGIONS_META.map((r) => (
                  <option key={r.id} value={r.id}>{r.shortLabel}</option>
                ))}
              </select>
              <select
                value={newAcqCategory}
                onChange={(e) => setNewAcqCategory(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                {COLLECTION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
              <input
                value={newAcqPeriod}
                onChange={(e) => setNewAcqPeriod(e.target.value)}
                placeholder="Period (e.g. 1850-1930)"
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              />
              <select
                value={newAcqPriority}
                onChange={(e) => setNewAcqPriority(e.target.value as CollectionPriorityTier)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                <option value="critical">Priority: Critical</option>
                <option value="high">Priority: High</option>
                <option value="standard">Priority: Standard</option>
                <option value="low">Priority: Low</option>
              </select>
              <select
                value={newAcqProviderKey}
                onChange={(e) => setNewAcqProviderKey(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                <option value="">Linked source connector (optional)</option>
                {sourcesList.map((src) => (
                  <option key={src.providerKey} value={src.providerKey}>{src.displayName}</option>
                ))}
              </select>
              <input
                type="number"
                value={newAcqEst}
                onChange={(e) => setNewAcqEst(e.target.value)}
                placeholder="Target record estimate"
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAcqLicenseVerified}
                    onChange={(e) => setNewAcqLicenseVerified(e.target.checked)}
                  />
                  License terms verified
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAcqAuthConfirmed}
                    onChange={(e) => setNewAcqAuthConfirmed(e.target.checked)}
                  />
                  Archive authorization confirmed
                </label>
              </div>
              <button
                type="submit"
                disabled={creatingAcq}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                {creatingAcq ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Add to Pipeline
              </button>
            </div>
          </form>

          <div className="space-y-2.5">
            {(overview?.acquisitions || []).length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-500">
                No historical acquisitions tracked yet. Add your first planned collection above.
              </div>
            ) : (
              (overview?.acquisitions || []).map((acq) => (
                <div
                  key={acq.id}
                  className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{acq.title}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${PRIORITY_BADGE[acq.priority_tier]}`}>
                        {acq.priority_tier} ({acq.priority_score})
                      </span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${STAGE_BADGE[acq.stage]}`}>
                        {acq.stage.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {[acq.country, acq.world_region ? worldRegionLabel(acq.world_region) : null, acq.record_category ? collectionCategoryLabel(acq.record_category) : null, acq.historical_period]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                      Real imported: <strong className="font-mono">{acq.actual_records_imported.toLocaleString()}</strong>
                      {acq.target_record_estimate ? ` / est. ${acq.target_record_estimate.toLocaleString()}` : ''}
                      {' · '}
                      License verified: <strong>{acq.license_verified ? 'Yes' : 'No'}</strong>
                      {' · '}
                      Authorized: <strong>{acq.authorization_confirmed ? 'Yes' : 'No'}</strong>
                      {acq.last_successful_update_at ? ` · Updated ${fmtDate(acq.last_successful_update_at)}` : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!acq.license_verified || !acq.authorization_confirmed ? (
                      <button
                        type="button"
                        disabled={updatingAcqId === acq.id}
                        onClick={() =>
                          void handleUpdateAcquisitionStage(acq, {
                            licenseVerified: true,
                            authorizationConfirmed: true,
                            stage: 'authorized',
                          })
                        }
                        className="px-2.5 py-1.5 text-[11px] font-medium rounded border border-blue-300 text-blue-900 dark:border-blue-800 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/30 cursor-pointer"
                      >
                        Verify License &amp; Authorize
                      </button>
                    ) : null}
                    <select
                      disabled={updatingAcqId === acq.id}
                      value={acq.stage}
                      onChange={(e) => void handleUpdateAcquisitionStage(acq, { stage: e.target.value as AcquisitionStage })}
                      className="px-2 py-1.5 text-[11px] rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                    >
                      <option value="proposed">proposed</option>
                      <option value="licensing_review">licensing review</option>
                      <option value="authorized">authorized</option>
                      <option value="ingesting">ingesting</option>
                      <option value="quality_review">quality review</option>
                      <option value="acquired">acquired (requires data)</option>
                      <option value="paused">paused</option>
                      <option value="restricted">restricted</option>
                      <option value="failed">failed</option>
                    </select>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 3: SOURCE LICENSING REGISTRY & ADD DYNAMIC SOURCE WITHOUT REBUILD */}
      {subTab === 'licensing' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Add New Archival JSON/REST Source Without Rebuilding Website
                </h4>
                <p className="text-xs text-zinc-500">
                  Register a legal, authorized public archive API using a parameterized HTTPS endpoint and JSON field paths. Once authorized in the Licensing Registry, it can be probed and imported immediately.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomSourceForm((v) => !v)}
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {showCustomSourceForm ? 'Close Form' : 'Add Live Archive Source'}
              </button>
            </div>

            {showCustomSourceForm && (
              <form onSubmit={(e) => void handleAddDynamicSource(e)} className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-2.5 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  <input
                    required
                    value={dynName}
                    onChange={(e) => setDynName(e.target.value)}
                    placeholder="Archive name (e.g. National Library of Scotland)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    required
                    value={dynCountry}
                    onChange={(e) => setDynCountry(e.target.value)}
                    placeholder="Country (e.g. Scotland / United Kingdom)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <select
                    value={dynWorldRegion}
                    onChange={(e) => setDynWorldRegion(e.target.value)}
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  >
                    {WORLD_REGIONS_META.map((r) => (
                      <option key={r.id} value={r.id}>{r.shortLabel}</option>
                    ))}
                  </select>
                  <input
                    required
                    value={dynBaseUrl}
                    onChange={(e) => setDynBaseUrl(e.target.value)}
                    placeholder="Archive homepage HTTPS URL"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    required
                    value={dynSearchTemplate}
                    onChange={(e) => setDynSearchTemplate(e.target.value)}
                    placeholder="HTTPS API template (use {query} and optional {page})"
                    className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynResultsPath}
                    onChange={(e) => setDynResultsPath(e.target.value)}
                    placeholder="Results array JSON path (e.g. response.docs)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynTitleField}
                    onChange={(e) => setDynTitleField(e.target.value)}
                    placeholder="Name/Title field path (e.g. title)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynDateField}
                    onChange={(e) => setDynDateField(e.target.value)}
                    placeholder="Date field path (e.g. date)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynLocationField}
                    onChange={(e) => setDynLocationField(e.target.value)}
                    placeholder="Location field path (e.g. location)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynRefField}
                    onChange={(e) => setDynRefField(e.target.value)}
                    placeholder="Reference ID path (e.g. id)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynUrlField}
                    onChange={(e) => setDynUrlField(e.target.value)}
                    placeholder="Record URL path (e.g. url)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynAuthEnvVar}
                    onChange={(e) => setDynAuthEnvVar(e.target.value)}
                    placeholder="Server env var name (optional, e.g. NLS_KEY)"
                    className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    value={dynLicenseTerms}
                    onChange={(e) => setDynLicenseTerms(e.target.value)}
                    placeholder="Licensing & attribution terms"
                    className="sm:col-span-2 px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingDynamicSource}
                    className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
                  >
                    {savingDynamicSource ? 'Registering...' : 'Save Live Archive Source'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] overflow-x-auto">
            <table className="w-full text-xs min-w-[780px]">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-left text-[11px] text-zinc-500">
                  <th className="py-2 px-3 font-medium">Archive Source</th>
                  <th className="py-2 px-3 font-medium">License Code &amp; Attribution</th>
                  <th className="py-2 px-3 font-medium">Restrictions &amp; Rate</th>
                  <th className="py-2 px-3 font-medium">Permission Status</th>
                  <th className="py-2 px-3 font-medium text-right">Update Gate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {(overview?.licenses || []).map((lic) => (
                  <tr key={lic.id} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30">
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">{lic.source_name}</p>
                      <p className="text-[10px] font-mono text-zinc-500">{lic.provider_key}</p>
                    </td>
                    <td className="py-2.5 px-3 max-w-[240px]">
                      <p className="font-medium text-zinc-700 dark:text-zinc-300">{lic.license_code}</p>
                      <p className="text-[10px] text-zinc-500 truncate">{lic.attribution_text || 'Attribution tracked'}</p>
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-zinc-600 dark:text-zinc-400">
                      <p>{lic.rate_limit_rpm} req/min · Living: {lic.living_person_restriction}</p>
                      <p className="text-[10px] text-zinc-500">
                        Redistribute: {lic.redistribution_allowed ? 'Yes' : 'No'} · Commercial: {lic.commercial_use_allowed ? 'Yes' : 'No'}
                      </p>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-medium ${PERMISSION_BADGE[lic.permission_status]}`}>
                        {lic.permission_status.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <select
                        disabled={updatingLicenseKey === lic.provider_key}
                        value={lic.permission_status}
                        onChange={(e) => void handleUpdateLicensePermission(lic, e.target.value as LicensePermissionStatus)}
                        className="px-2 py-1 text-[11px] rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                      >
                        <option value="authorized">authorized</option>
                        <option value="pending_review">pending review</option>
                        <option value="restricted">restricted (blocks sync)</option>
                        <option value="revoked">revoked (blocks sync)</option>
                      </select>
                    </td>
                  </tr>
                ))}
                {(overview?.licenses || []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-zinc-500">
                      No license registry entries found yet. Apply migration 010 to seed all archive sources automatically.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: RECORD QUALITY REVIEW & FUZZY DUPLICATE IDENTIFICATION */}
      {subTab === 'quality' && (
        <div className="space-y-4">
          <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Record Accuracy, Citation Audit &amp; Fuzzy Duplicate Detection
              </h4>
              <p className="text-xs text-zinc-500">
                Scans real records for chronology errors, missing citations, living-person exposure, and phonetic near-duplicates without altering historical truth or auto-merging.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={qualityFilter}
                onChange={(e) => setQualityFilter(e.target.value as RecordQualityStatus | 'all')}
                className="px-2.5 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                <option value="needs_correction">Needs Correction</option>
                <option value="quarantined">Quarantined</option>
                <option value="pending_review">Pending Review</option>
                <option value="verified">Verified</option>
                <option value="all">All Statuses</option>
              </select>
              <button
                type="button"
                disabled={scanningQuality}
                onClick={() => void handleRunQualityScan(false)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                {scanningQuality ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                Run Quality Scan
              </button>
              <button
                type="button"
                disabled={scanningFuzzyDups}
                onClick={() => void handleRunFuzzyDuplicateScan()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 cursor-pointer"
              >
                {scanningFuzzyDups ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                Fuzzy Phonetic Dupes
              </button>
            </div>
          </div>

          <div className="space-y-2.5">
            {qualityLoading ? (
              <div className="p-8 text-center text-xs text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                Loading quality review queue...
              </div>
            ) : qualityQueue.length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-500">
                No records in this quality filter. Run a quality scan above to audit unreviewed records.
              </div>
            ) : (
              qualityQueue.map((rec) => (
                <div
                  key={rec.id}
                  className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{rec.full_name}</span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-zinc-100 dark:bg-zinc-800">
                        Score: {rec.quality_score ?? '—'}/100
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300">
                        {(rec.quality_status || 'pending_review').replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500">
                      {[rec.birth_year ? `b. ${rec.birth_year}` : null, rec.death_year ? `d. ${rec.death_year}` : null, rec.country || rec.event_location, rec.source_title]
                        .filter(Boolean)
                        .join(' · ') || 'Minimal metadata'}
                    </p>
                    {Array.isArray(rec.quality_issues) && rec.quality_issues.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {rec.quality_issues.map((iss, idx) => (
                          <span
                            key={`${rec.id}-${idx}`}
                            className={`px-2 py-0.5 rounded text-[10px] ${
                              iss.severity === 'high'
                                ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300'
                                : 'bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-300'
                            }`}
                          >
                            {iss.message}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={updatingRecordQualityId === rec.id}
                      onClick={() => void handleUpdateRecordQuality(rec.id, 'verified')}
                      className="px-2.5 py-1.5 text-[11px] font-medium rounded border border-emerald-300 text-emerald-900 dark:border-emerald-800 dark:text-emerald-300 cursor-pointer"
                    >
                      Verify
                    </button>
                    <button
                      type="button"
                      disabled={updatingRecordQualityId === rec.id}
                      onClick={() => void handleUpdateRecordQuality(rec.id, 'quarantined')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded border border-red-300 text-red-800 dark:border-red-900 dark:text-red-300 cursor-pointer"
                    >
                      <ShieldAlert className="w-3 h-3" />
                      Quarantine
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 5: SCHEDULED SYNCS & CHECKPOINT RECOVERY */}
      {subTab === 'sync_recovery' && (
        <div className="space-y-5">
          {/* Scheduled Sync Creator */}
          <form
            onSubmit={(e) => void handleCreateSchedule(e)}
            className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  Scheduled Synchronization for Authorized Sources
                </h4>
                <p className="text-xs text-zinc-500">
                  Recurring syncs execute only if the source license status is &ldquo;authorized&rdquo; and required API keys are present.
                </p>
              </div>
              <button
                type="button"
                disabled={runningDueSyncs}
                onClick={() => void handleRunAllDue()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-emerald-300 text-emerald-900 dark:border-emerald-800 dark:text-emerald-300 cursor-pointer"
              >
                {runningDueSyncs ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run All Due Syncs
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              <select
                value={schedProviderKey}
                onChange={(e) => setSchedProviderKey(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                {sourcesList
                  .filter((src) => src.supportsLiveConnector !== false)
                  .map((src) => (
                    <option key={src.providerKey} value={src.providerKey}>{src.displayName}</option>
                  ))}
              </select>
              <input
                required
                value={schedQueryTerm}
                onChange={(e) => setSchedQueryTerm(e.target.value)}
                placeholder="Archive query term (e.g. parish 1880)"
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              />
              <select
                value={schedCategory}
                onChange={(e) => setSchedCategory(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                {WORLDWIDE_SOURCE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
                ))}
              </select>
              <select
                value={schedCollectionId}
                onChange={(e) => setSchedCollectionId(e.target.value)}
                className="px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
              >
                <option value="">Target collection (optional)</option>
                {(overview?.collections || []).map((c) => (
                  <option key={c.id} value={c.id}>{c.title}</option>
                ))}
              </select>
              <div className="flex items-center gap-2">
                <select
                  value={schedFreq}
                  onChange={(e) => setSchedFreq(e.target.value as SyncFrequency)}
                  className="flex-1 px-2.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={schedMaxPages}
                  onChange={(e) => setSchedMaxPages(Math.max(1, Math.min(10, Number(e.target.value) || 3)))}
                  title="Max pages per run"
                  className="w-16 px-2 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
                <button
                  type="submit"
                  disabled={creatingSched}
                  className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  {creatingSched ? '...' : 'Schedule'}
                </button>
              </div>
            </div>
          </form>

          {/* Schedules Table */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] overflow-x-auto">
            <table className="w-full text-xs min-w-[740px]">
              <thead>
                <tr className="border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 text-left text-[11px] text-zinc-500">
                  <th className="py-2 px-3 font-medium">Source &amp; Query</th>
                  <th className="py-2 px-3 font-medium">Frequency &amp; Next Run</th>
                  <th className="py-2 px-3 font-medium">Last Status</th>
                  <th className="py-2 px-3 font-medium text-right">Imported</th>
                  <th className="py-2 px-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {(overview?.schedules || []).map((sched) => (
                  <tr key={sched.id}>
                    <td className="py-2.5 px-3">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">{sched.provider_key}</p>
                      <p className="text-[11px] text-zinc-500">Query: &ldquo;{sched.query_term}&rdquo; ({sched.max_pages}p)</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p className="capitalize">{sched.frequency} · {sched.enabled ? 'Enabled' : 'Paused'}</p>
                      <p className="text-[10px] text-zinc-500">Next: {fmtDate(sched.next_run_at)}</p>
                    </td>
                    <td className="py-2.5 px-3">
                      <p>{sched.last_run_status || 'never run'}</p>
                      {sched.last_error && <p className="text-[10px] text-red-600 truncate max-w-[200px]">{sched.last_error}</p>}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {sched.last_imported_count.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3 text-right space-x-1.5">
                      <button
                        type="button"
                        disabled={scheduleActionId === sched.id}
                        onClick={() => void handleRunScheduleNow(sched.id)}
                        className="px-2 py-1 text-[11px] rounded bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                      >
                        Run Now
                      </button>
                      <button
                        type="button"
                        disabled={scheduleActionId === sched.id}
                        onClick={() => void handleToggleSchedule(sched)}
                        className="px-2 py-1 text-[11px] rounded border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                      >
                        {sched.enabled ? 'Pause' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
                {(overview?.schedules || []).length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-zinc-500">No recurring schedules created yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Checkpoints & Recovery */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
              <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <RotateCcw className="w-4 h-4 text-amber-700 dark:text-amber-400" />
                Recoverable &amp; Interrupted Import Jobs
              </h4>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(overview?.recoverableJobs || []).length === 0 ? (
                  <p className="text-xs text-zinc-500 py-4">No interrupted or paused jobs awaiting checkpoint recovery.</p>
                ) : (
                  (overview?.recoverableJobs || []).map((job) => (
                    <div
                      key={job.id}
                      className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{job.source_name}</p>
                        <p className="text-[11px] text-zinc-500">
                          Status: {job.status} · Page {job.current_page || 1}/{job.max_pages || 1} · {job.imported_rows} imported
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={recoveringJobId === job.id}
                        onClick={() => void handleRecoverJob(job.id)}
                        className="shrink-0 px-2.5 py-1.5 text-[11px] font-medium rounded bg-amber-600 text-white hover:bg-amber-700 cursor-pointer"
                      >
                        {recoveringJobId === job.id ? 'Recovering...' : 'Recover'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
              <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Recent Commit Checkpoints
              </h4>
              <div className="space-y-2 max-h-80 overflow-y-auto">
                {(overview?.checkpoints || []).length === 0 ? (
                  <p className="text-xs text-zinc-500 py-4">No checkpoints logged yet. Connector imports record per-page checkpoints automatically.</p>
                ) : (
                  (overview?.checkpoints || []).slice(0, 20).map((cp) => (
                    <div key={cp.id} className="p-2.5 rounded-lg border border-zinc-100 dark:border-zinc-800 text-xs flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] text-zinc-800 dark:text-zinc-200">
                          Seq #{cp.checkpoint_seq} · Page {cp.page_number} · {cp.status}
                        </p>
                        <p className="text-[10px] text-zinc-500 truncate">
                          +{cp.rows_imported} imported, {cp.rows_duplicate} dupes · Hash {cp.batch_hash?.slice(0, 12) || '—'}
                        </p>
                      </div>
                      <span className="text-[10px] text-zinc-400 shrink-0">{fmtDate(cp.created_at)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 6: DATABASE MAINTENANCE, PERFORMANCE & BACKUP MONITORING */}
      {subTab === 'maintenance_perf' && (
        <div className="space-y-5">
          {/* Maintenance Tasks */}
          <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Wrench className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              Database Maintenance Tasks
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              {[
                { id: 'recompute_collection_counts', label: 'Sync Collection Counts', desc: 'Recomputes real record counts & update dates.' },
                { id: 'backfill_search_indexes', label: 'Backfill Search & Soundex', desc: 'Fills missing hashes & phonetic tokens.' },
                { id: 'enforce_living_protection', label: 'Enforce Living Privacy', desc: 'Redacts any likely living record marked public.' },
                { id: 'audit_orphans', label: 'Audit Orphan Metadata', desc: 'Checks missing citations & empty collections.' },
                { id: 'cleanup_stale_jobs', label: 'Recover Stale Jobs', desc: 'Marks orphaned running jobs recoverable.' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  disabled={runningMaintTask === t.id}
                  onClick={() => void handleRunMaintenance(t.id)}
                  className="text-left p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-700 dark:hover:border-emerald-500 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center justify-between">
                    <span>{t.label}</span>
                    {runningMaintTask === t.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  </p>
                  <p className="mt-1 text-[11px] text-zinc-500">{t.desc}</p>
                </button>
              ))}
            </div>
            {(overview?.maintenanceRuns || []).length > 0 && (
              <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Recent Maintenance Runs</p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {(overview?.maintenanceRuns || []).slice(0, 6).map((run) => (
                    <div key={run.id} className="p-2.5 rounded border border-zinc-100 dark:border-zinc-800 text-xs">
                      <p className="font-medium text-zinc-800 dark:text-zinc-200">{run.task_type.replace(/_/g, ' ')}</p>
                      <p className="text-[11px] text-zinc-500">
                        {run.affected_rows} row(s) · {run.duration_ms ?? 0}ms · {fmtDate(run.started_at)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Performance & Backup Monitoring Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* DB Performance */}
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                  Database Performance Monitor
                </h4>
                <button
                  type="button"
                  disabled={benchmarking}
                  onClick={() => void handleBenchmarkPerf()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                >
                  {benchmarking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
                  Run Live Benchmark
                </button>
              </div>
              {livePerf && (
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900/50">
                    <p className="text-[10px] text-zinc-500">DB Ping</p>
                    <p className="font-mono text-sm font-semibold">{livePerf.pingMs} ms</p>
                  </div>
                  <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900/50">
                    <p className="text-[10px] text-zinc-500">Count Scan</p>
                    <p className="font-mono text-sm font-semibold">{livePerf.countScanMs} ms</p>
                  </div>
                  <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900/50">
                    <p className="text-[10px] text-zinc-500">Indexed Search</p>
                    <p className="font-mono text-sm font-semibold">{livePerf.indexedSearchMs} ms</p>
                  </div>
                </div>
              )}
              <p className="text-[11px] text-zinc-500">
                Growth velocity: <strong>{livePerf?.addedLast24h ?? 0}</strong> records (24h) · <strong>{livePerf?.addedLast30d ?? 0}</strong> records (30d)
                {livePerf?.apiLatency ? ` · API P95: ${livePerf.apiLatency.p95LatencyMs}ms (${livePerf.apiLatency.errorRatePct}% err)` : ''}
              </p>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(overview?.performanceSnapshots || []).slice(0, 8).map((snap) => (
                  <div key={snap.id} className="flex items-center justify-between text-[11px] py-1 border-b border-zinc-100 dark:border-zinc-800/70">
                    <span className="font-mono">
                      Ping {snap.ping_ms}ms · Search {snap.indexed_search_ms}ms · {snap.total_records.toLocaleString()} recs
                    </span>
                    <span className="text-zinc-400">{fmtDate(snap.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Storage & Backup Monitor */}
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                  <HardDrive className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                  Storage &amp; Backup Health
                </h4>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={verifyingIntegrity}
                    onClick={() => void handleVerifyIntegrity()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                  >
                    {verifyingIntegrity ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                    Verify Integrity
                  </button>
                  <button
                    type="button"
                    onClick={onDownloadBackup}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Export Backup
                  </button>
                </div>
              </div>
              {backupMonitor && (
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900/50">
                    <p className="text-[10px] text-zinc-500">Est. Structured DB</p>
                    <p className="font-mono text-sm font-semibold">{fmtBytes(backupMonitor.storage.estimatedStructuredBytes)}</p>
                  </div>
                  <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900/50">
                    <p className="text-[10px] text-zinc-500">Cloud Media Docs</p>
                    <p className="font-mono text-sm font-semibold">{fmtBytes(backupMonitor.storage.mediaBytes)}</p>
                  </div>
                  <div className="p-2.5 rounded bg-zinc-50 dark:bg-zinc-900/50">
                    <p className="text-[10px] text-zinc-500">Backup Policy</p>
                    <p className={`text-xs font-semibold ${backupMonitor.backupHealth.backupOverdue ? 'text-red-700 dark:text-red-400' : 'text-emerald-800 dark:text-emerald-400'}`}>
                      {backupMonitor.backupHealth.backupOverdue ? 'Overdue (>7d)' : 'Up to date'}
                    </p>
                  </div>
                </div>
              )}
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {(backupMonitor?.logs || overview?.backupLogs || []).slice(0, 10).map((log) => (
                  <div key={log.id} className="flex items-center justify-between text-[11px] py-1 border-b border-zinc-100 dark:border-zinc-800/70">
                    <span className="truncate max-w-[260px]">
                      <Archive className="w-3 h-3 inline mr-1 text-zinc-400" />
                      {log.operation.replace(/_/g, ' ')} · {log.record_count.toLocaleString()} recs
                      {log.sha256_checksum ? ` · #${log.sha256_checksum.slice(0, 8)}` : ''}
                    </span>
                    <span className="text-zinc-400 shrink-0">{fmtDate(log.created_at)}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
