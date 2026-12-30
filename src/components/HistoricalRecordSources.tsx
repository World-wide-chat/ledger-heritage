import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Wifi,
} from 'lucide-react';
import { isSafeHttpUrl } from '../lib/deepSearch';
import {
  apiFetchJson,
  WORLDWIDE_SOURCE_CATEGORIES,
  worldwideCategoryLabel,
  type HistoricalCollection,
  type ImportJob,
  type SourceConnectorEntry,
  type WorldwideSourceCategory,
} from '../lib/historicalDbClient';

interface HistoricalRecordSourcesProps {
  collections: HistoricalCollection[];
  onRefreshOverview: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onBannerError: (msg: string | null) => void;
  onBannerNotice: (msg: string | null) => void;
}

const ACCESS_METHOD_LABELS: Record<string, string> = {
  public_api: 'Official Public API',
  government_api: 'Government Archive API',
  open_dataset: 'Open Dataset & Search API',
  bulk_download: 'Authorized Bulk Download',
};

const CONNECTION_STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  connected: {
    label: 'Connected / Ready',
    cls: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
  },
  requires_key: {
    label: 'Requires API Key',
    cls: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  },
  requires_approval: {
    label: 'Requires Key & Approval',
    cls: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  },
  disabled: {
    label: 'Disabled',
    cls: 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400',
  },
  error: {
    label: 'Connection Error',
    cls: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
  },
};

export const HistoricalRecordSources: React.FC<HistoricalRecordSourcesProps> = ({
  collections,
  onRefreshOverview,
  onRefreshStatus,
  onBannerError,
  onBannerNotice,
}) => {
  const [sources, setSources] = useState<SourceConnectorEntry[]>([]);
  const [jobs, setJobs] = useState<ImportJob[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | WorldwideSourceCategory>('all');
  const [regionFilter, setRegionFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Active interaction states
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testMessages, setTestMessages] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [togglingKey, setTogglingKey] = useState<string | null>(null);

  // Launch paginated background import panel
  const [activeImportSource, setActiveImportSource] = useState<SourceConnectorEntry | null>(null);
  const [jobQuery, setJobQuery] = useState('');
  const [jobCategory, setJobCategory] = useState<WorldwideSourceCategory>('international_archives');
  const [jobMaxPages, setJobMaxPages] = useState(3);
  const [jobCollectionId, setJobCollectionId] = useState('');
  const [startingJob, setStartingJob] = useState(false);

  // Authorized bulk dataset download form
  const [bulkUrl, setBulkUrl] = useState('');
  const [bulkName, setBulkName] = useState('');
  const [bulkCategory, setBulkCategory] = useState<WorldwideSourceCategory>('international_archives');
  const [bulkCollectionId, setBulkCollectionId] = useState('');
  const [startingBulk, setStartingBulk] = useState(false);

  // Job control states
  const [jobActionId, setJobActionId] = useState<string | null>(null);
  const [expandedJobErrors, setExpandedJobErrors] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    try {
      const data = await apiFetchJson<{
        sources: SourceConnectorEntry[];
        jobs: ImportJob[];
      }>('/api/historical-db/sources');
      setSources(data.sources || []);
      setJobs(data.jobs || []);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load Historical Record Sources directory.');
    } finally {
      setLoading(false);
    }
  }, [onBannerError]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  // Auto-poll while background jobs are running
  const hasRunningJobs = useMemo(
    () => jobs.some((j) => j.status === 'running' || j.workerActive),
    [jobs]
  );

  useEffect(() => {
    if (!hasRunningJobs) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetchJson<{ jobs: ImportJob[] }>('/api/historical-db/sources/jobs');
        setJobs(res.jobs || []);
        const stillRunning = (res.jobs || []).some((j) => j.status === 'running' || j.workerActive);
        if (!stillRunning) {
          await loadDirectory();
          await onRefreshOverview();
          await onRefreshStatus();
        }
      } catch {
        // Ignore transient poll error
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [hasRunningJobs, loadDirectory, onRefreshOverview, onRefreshStatus]);

  const regions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sources) set.add(s.region);
    return Array.from(set).sort();
  }, [sources]);

  const filteredSources = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sources.filter((s) => {
      if (categoryFilter !== 'all' && !s.recordCategories.includes(categoryFilter)) return false;
      if (regionFilter !== 'all' && s.region !== regionFilter) return false;
      if (statusFilter !== 'all' && s.connectionStatus !== statusFilter) return false;
      if (q) {
        const hay = `${s.displayName} ${s.country} ${s.region} ${s.termsAndLicensing} ${s.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [categoryFilter, regionFilter, searchTerm, sources, statusFilter]);

  const handleTestConnection = async (src: SourceConnectorEntry) => {
    setTestingKey(src.providerKey);
    onBannerError(null);
    try {
      const res = await apiFetchJson<{
        ok: boolean;
        connected: boolean;
        connectionStatus: string;
        message: string;
      }>(`/api/historical-db/sources/${src.providerKey}/test`, { method: 'POST' });
      setTestMessages((prev) => ({
        ...prev,
        [src.providerKey]: { ok: res.ok, msg: res.message },
      }));
      await loadDirectory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      setTestMessages((prev) => ({ ...prev, [src.providerKey]: { ok: false, msg } }));
    } finally {
      setTestingKey(null);
    }
  };

  const handleToggleEnabled = async (src: SourceConnectorEntry) => {
    setTogglingKey(src.providerKey);
    try {
      await apiFetchJson(`/api/historical-db/admin/integrations/${src.providerKey}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !src.enabled }),
      });
      await loadDirectory();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to update source state.');
    } finally {
      setTogglingKey(null);
    }
  };

  const openImportLauncher = (src: SourceConnectorEntry) => {
    setActiveImportSource(src);
    setJobCategory(src.recordCategories[0] || 'international_archives');
    setJobQuery('');
    setJobMaxPages(3);
  };

  const handleStartBackgroundImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeImportSource || !jobQuery.trim() || startingJob) return;
    setStartingJob(true);
    onBannerError(null);
    onBannerNotice(null);
    try {
      const res = await apiFetchJson<{ job: ImportJob; message: string }>(
        `/api/historical-db/sources/${activeImportSource.providerKey}/import`,
        {
          method: 'POST',
          body: JSON.stringify({
            query: jobQuery.trim(),
            maxPages: jobMaxPages,
            sourceCategory: jobCategory,
            collectionId: jobCollectionId || undefined,
          }),
        }
      );
      onBannerNotice(res.message);
      setActiveImportSource(null);
      await loadDirectory();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to start background import job.');
    } finally {
      setStartingJob(false);
    }
  };

  const handleStartBulkDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkUrl.trim() || startingBulk) return;
    setStartingBulk(true);
    onBannerError(null);
    onBannerNotice(null);
    try {
      const res = await apiFetchJson<{ job: ImportJob; message: string }>(
        '/api/historical-db/sources/bulk-download',
        {
          method: 'POST',
          body: JSON.stringify({
            datasetUrl: bulkUrl.trim(),
            sourceName: bulkName.trim() || undefined,
            sourceCategory: bulkCategory,
            collectionId: bulkCollectionId || undefined,
          }),
        }
      );
      onBannerNotice(res.message);
      setBulkUrl('');
      setBulkName('');
      await loadDirectory();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to start authorized bulk download.');
    } finally {
      setStartingBulk(false);
    }
  };

  const handleJobAction = async (jobId: string, action: 'pause' | 'resume' | 'retry') => {
    setJobActionId(jobId);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/import-jobs/${jobId}/${action}`, { method: 'POST' });
      await loadDirectory();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : `Failed to ${action} job.`);
    } finally {
      setJobActionId(null);
    }
  };

  if (loading && sources.length === 0) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading Historical Record Sources Directory...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header + Compliance Banner */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 max-w-3xl">
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Globe className="w-5 h-5 text-emerald-800 dark:text-emerald-400 shrink-0" />
              Historical Record Sources Directory
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Official public APIs, government archives, public-domain collections, and open historical datasets across 11 worldwide categories. Server secrets remain strictly server-side; private, copyrighted, and subscription databases (Ancestry, MyHeritage, restricted FamilySearch sets) are excluded.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadDirectory()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Status
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Ready / Connected</p>
            <p className="text-lg font-semibold tabular-nums text-emerald-800 dark:text-emerald-400">
              {sources.filter((s) => s.connectionStatus === 'connected').length}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Needs API Key / Approval</p>
            <p className="text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-300">
              {sources.filter((s) => s.connectionStatus === 'requires_key' || s.connectionStatus === 'requires_approval').length}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Connector Records Imported</p>
            <p className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {sources.reduce((sum, s) => sum + (s.recordsImported || 0), 0)}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Active / Paused Jobs</p>
            <p className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {jobs.filter((j) => j.status === 'running' || j.status === 'paused').length}
            </p>
          </div>
        </div>

        {/* Directory Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search sources, country, terms..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | WorldwideSourceCategory)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All 11 worldwide categories</option>
            {WORLDWIDE_SOURCE_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={regionFilter}
            onChange={(e) => setRegionFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All regions</option>
            {regions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All connection statuses</option>
            <option value="connected">Connected / Ready</option>
            <option value="requires_key">Requires API Key</option>
            <option value="requires_approval">Requires Key & Approval</option>
            <option value="error">Connection Error</option>
            <option value="disabled">Disabled</option>
          </select>
        </div>
      </div>

      {/* Paginated Background Job Monitor (with Progress, Pause, Resume, Retry) */}
      {jobs.length > 0 && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Background Import Queue & Checkpoints
            </h4>
            {hasRunningJobs && (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-800 dark:text-emerald-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Processing in background...
              </span>
            )}
          </div>
          <div className="space-y-2.5">
            {jobs.slice(0, 8).map((job) => {
              const pct = typeof job.progress_pct === 'number'
                ? job.progress_pct
                : job.status === 'completed'
                  ? 100
                  : 0;
              const rowErrors = Array.isArray(job.error_details) ? job.error_details : [];
              const hasErr = Boolean(job.error_message || rowErrors.length > 0);
              const busy = jobActionId === job.id;
              return (
                <div
                  key={job.id}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 p-3.5 space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {job.source_name}
                      </p>
                      <p className="text-[11px] text-zinc-500 font-mono">
                        Status: <span className="uppercase">{job.status}</span>
                        {job.max_pages && job.max_pages > 1
                          ? ` · Page ${job.current_page || 1}/${job.max_pages}`
                          : ''}
                        {' · '}Imported {job.imported_rows} · Dups {job.duplicate_rows} · Skipped {job.skipped_rows}
                        {(job.retry_count || 0) > 0 ? ` · Retries: ${job.retry_count}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {job.status === 'running' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'pause')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 cursor-pointer disabled:opacity-50"
                        >
                          <Pause className="w-3 h-3" />
                          Pause
                        </button>
                      )}
                      {job.status === 'paused' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'resume')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                        >
                          <Play className="w-3 h-3" />
                          Resume
                        </button>
                      )}
                      {(job.status === 'failed' || job.status === 'partial') && job.provider_key && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleJobAction(job.id, 'retry')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Retry
                        </button>
                      )}
                      {hasErr && (
                        <button
                          type="button"
                          onClick={() => setExpandedJobErrors(expandedJobErrors === job.id ? null : job.id)}
                          className="text-[11px] text-red-700 dark:text-red-400 underline cursor-pointer px-1"
                        >
                          {expandedJobErrors === job.id ? 'Hide errors' : 'Errors'}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        job.status === 'failed'
                          ? 'bg-red-600'
                          : job.status === 'paused'
                            ? 'bg-amber-500'
                            : 'bg-emerald-700'
                      }`}
                      style={{ width: `${Math.max(4, Math.min(100, pct))}%` }}
                    />
                  </div>
                  {expandedJobErrors === job.id && hasErr && (
                    <div className="rounded-lg bg-red-50/70 dark:bg-red-950/30 p-2.5 text-[11px] text-red-800 dark:text-red-300 space-y-0.5">
                      {job.error_message && <p className="font-medium">{job.error_message}</p>}
                      {rowErrors.slice(0, 8).map((er, i) => (
                        <p key={`${er.rowIndex}-${i}`}>
                          #{er.rowIndex} ({er.name}): {er.message}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Source Cards Grid (8 required metadata points per source) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {filteredSources.map((src) => {
          const st = CONNECTION_STATUS_STYLE[src.connectionStatus] || CONNECTION_STATUS_STYLE.connected;
          const testMsg = testMessages[src.providerKey];
          const canImport = src.enabled && src.hasApiKey;

          return (
            <div
              key={src.providerKey}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-5 flex flex-col justify-between gap-3.5"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                      {src.displayName}
                    </h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {src.country} · {src.region} · {ACCESS_METHOD_LABELS[src.accessMethod] || src.accessMethod}
                      {src.supportsPagination ? ' (Paginated)' : ''}
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 text-[10px] font-medium rounded uppercase tracking-wide shrink-0 ${st.cls}`}>
                    {st.label}
                  </span>
                </div>

                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  {src.notes}
                </p>

                {/* Record Categories */}
                <div className="flex flex-wrap gap-1.5">
                  {src.recordCategories.map((cat) => (
                    <span
                      key={cat}
                      className="px-2 py-0.5 text-[11px] rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                    >
                      {worldwideCategoryLabel(cat)}
                    </span>
                  ))}
                </div>

                {/* Stats + Credential Requirement + Terms */}
                <div className="rounded-lg border border-zinc-100 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 space-y-1.5 text-[11px]">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <span className="text-zinc-500">Records Imported:</span>{' '}
                      <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        {src.recordsImported}
                      </span>
                    </div>
                    <div>
                      <span className="text-zinc-500">Last Sync:</span>{' '}
                      <span className="text-zinc-800 dark:text-zinc-200">
                        {src.lastSyncedAt ? new Date(src.lastSyncedAt).toLocaleDateString() : 'Never'}
                      </span>
                    </div>
                  </div>
                  {src.lastStatus && (
                    <p className="text-zinc-500 truncate">Status Note: {src.lastStatus}</p>
                  )}
                  <p className="text-zinc-600 dark:text-zinc-400">
                    <ShieldCheck className="w-3 h-3 inline mr-1 text-emerald-700 dark:text-emerald-400" />
                    <strong>Terms & Licensing:</strong> {src.termsAndLicensing}
                  </p>
                  {src.authEnvVar && (
                    <p className={src.hasApiKey ? 'text-emerald-800 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300 font-medium'}>
                      <KeyRound className="w-3 h-3 inline mr-1" />
                      {src.hasApiKey
                        ? `Server secret ${src.authEnvVar} is configured in Environment Secrets.`
                        : `Required credential: Add ${src.authEnvVar} in AI Studio Settings > Secrets.`}
                    </p>
                  )}
                </div>

                {testMsg && (
                  <p
                    className={`text-[11px] flex items-center gap-1.5 ${
                      testMsg.ok ? 'text-emerald-800 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {testMsg.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                    {testMsg.msg}
                  </p>
                )}
              </div>

              <div className="pt-2.5 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={testingKey === src.providerKey}
                  onClick={() => void handleTestConnection(src)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  {testingKey === src.providerKey ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wifi className="w-3.5 h-3.5" />
                  )}
                  Test Connection
                </button>
                {src.supportsLiveConnector !== false ? (
                  <button
                    type="button"
                    disabled={!canImport}
                    onClick={() => openImportLauncher(src)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Paginated Import
                  </button>
                ) : (
                  <span className="px-2.5 py-1.5 text-[11px] rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                    {src.isCustom ? 'Admin Custom Source' : 'Catalog Source'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={togglingKey === src.providerKey}
                  onClick={() => void handleToggleEnabled(src)}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 cursor-pointer"
                >
                  {src.enabled ? 'Disable' : 'Enable'}
                </button>
                {isSafeHttpUrl(src.documentationUrl) && (
                  <a
                    href={src.documentationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                  >
                    Docs
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Authorized Bulk Open-Dataset Download */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
        <div>
          <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Download className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            Authorized Open Archive Bulk Dataset Download (CSV / JSON)
          </h4>
          <p className="text-xs text-zinc-500 mt-0.5">
            Download public-domain CSV or JSON datasets from approved official archives (<code className="font-mono">archive.org</code>, <code className="font-mono">loc.gov</code>, <code className="font-mono">data.gov</code>, <code className="font-mono">archives.gov</code>, <code className="font-mono">nationalarchives.gov.uk</code>). Runs asynchronously with pause, resume, and duplicate checking.
          </p>
        </div>
        <form onSubmit={(e) => void handleStartBulkDownload(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            type="url"
            required
            value={bulkUrl}
            onChange={(e) => setBulkUrl(e.target.value)}
            placeholder="https://archive.org/download/.../records.json"
            className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
          <input
            type="text"
            value={bulkName}
            onChange={(e) => setBulkName(e.target.value)}
            placeholder="Dataset name (optional)"
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
          <select
            value={bulkCategory}
            onChange={(e) => setBulkCategory(e.target.value as WorldwideSourceCategory)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            {WORLDWIDE_SOURCE_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={bulkCollectionId}
            onChange={(e) => setBulkCollectionId(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="">Target collection (optional)</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <div className="sm:col-span-2 lg:col-span-5 flex justify-end">
            <button
              type="submit"
              disabled={startingBulk}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
            >
              {startingBulk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Download & Import Dataset in Background
            </button>
          </div>
        </form>
      </div>

      {/* Modal: Launch Paginated Background Source Import */}
      {activeImportSource && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto">
            <div>
              <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                {activeImportSource.country} · {ACCESS_METHOD_LABELS[activeImportSource.accessMethod]}
              </p>
              <h4 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Import from {activeImportSource.displayName}
              </h4>
              <p className="text-xs text-zinc-500 mt-1">
                Fetches paginated pages asynchronously in the background. You can pause, resume, or retry at any time.
              </p>
            </div>
            <form onSubmit={(e) => void handleStartBackgroundImport(e)} className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Search Query (surname, parish, county, conflict)</span>
                <input
                  type="text"
                  required
                  value={jobQuery}
                  onChange={(e) => setJobQuery(e.target.value)}
                  placeholder="e.g. Ridlon Maine or 1880 Census"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Record Category</span>
                  <select
                    value={jobCategory}
                    onChange={(e) => setJobCategory(e.target.value as WorldwideSourceCategory)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    {WORLDWIDE_SOURCE_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Max Pages (up to ~20/page)</span>
                  <select
                    value={jobMaxPages}
                    onChange={(e) => setJobMaxPages(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    {[1, 2, 3, 5, 8, 10].map((n) => (
                      <option key={n} value={n}>
                        {n} page{n === 1 ? '' : 's'}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Assign to Collection (optional)</span>
                <select
                  value={jobCollectionId}
                  onChange={(e) => setJobCollectionId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  <option value="">Standalone historical records</option>
                  {collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveImportSource(null)}
                  className="px-4 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={startingJob}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                >
                  {startingJob && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Start Background Import
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
