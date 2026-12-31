import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeRecordDedupeHash,
  extractYear,
  isLikelyLiving,
  normalizeText,
  soundex,
} from './genealogyMatching.ts';
import {
  activeJobWorkers,
  CANONICAL_SOURCES,
  checkSourceAuthorization,
  runConnectorWorker,
  type ConnectorRouteDeps,
  type WorldwideSourceCategory,
} from './sourceConnectorRoutes.ts';

export interface VerifiedActor {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string | null;
}

export interface ApiLatencyTracker {
  middleware: (req: Request, res: Response, next: NextFunction) => void;
  getStats: () => {
    sampleCount: number;
    errorCount: number;
    errorRatePct: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
    uptimeSeconds: number;
  };
}

export function createApiLatencyTracker(): ApiLatencyTracker {
  const startedAt = Date.now();
  const samples: number[] = [];
  let totalRequests = 0;
  let errorCount = 0;

  return {
    middleware: (req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith('/api/')) {
        next();
        return;
      }
      const t0 = Date.now();
      res.on('finish', () => {
        const dt = Math.max(0, Date.now() - t0);
        totalRequests += 1;
        if (res.statusCode >= 500) errorCount += 1;
        samples.push(dt);
        if (samples.length > 250) samples.shift();
      });
      next();
    },
    getStats: () => {
      const sorted = [...samples].sort((a, b) => a - b);
      const sum = samples.reduce((acc, v) => acc + v, 0);
      const avg = samples.length > 0 ? Math.round(sum / samples.length) : 0;
      const p95 = sorted.length > 0
        ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]
        : 0;
      const errPct = totalRequests > 0 ? Number(((errorCount / totalRequests) * 100).toFixed(2)) : 0;
      return {
        sampleCount: samples.length,
        errorCount,
        errorRatePct: errPct,
        avgLatencyMs: avg,
        p95LatencyMs: p95,
        uptimeSeconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)),
      };
    },
  };
}

export interface ExpansionRouteDeps {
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
  isMissingColumnError: (err?: { code?: string; message?: string } | null) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanSafeUrl: (val: unknown, maxLen?: number) => string | null;
  latencyTracker?: ApiLatencyTracker;
}

const VALID_PRIORITY_TIERS = new Set(['critical', 'high', 'standard', 'low']);
const VALID_ACQUISITION_STAGES = new Set([
  'proposed',
  'licensing_review',
  'authorized',
  'ingesting',
  'quality_review',
  'acquired',
  'paused',
  'restricted',
  'failed',
]);
const STAGES_REQUIRING_AUTH = new Set(['authorized', 'ingesting', 'quality_review', 'acquired']);
const VALID_PERMISSION_STATUSES = new Set(['authorized', 'pending_review', 'restricted', 'revoked']);
const VALID_LICENSE_CODES = new Set([
  'public_domain',
  'open_government',
  'cc0',
  'cc_by',
  'cc_by_sa',
  'authorized_permission',
  'fair_research_restricted',
]);
const VALID_QUALITY_STATUSES = new Set(['pending_review', 'verified', 'needs_correction', 'quarantined']);
const VALID_SYNC_FREQUENCIES = new Set(['daily', 'weekly', 'monthly']);
const VALID_COLLECTION_SYNC_FREQUENCIES = new Set(['manual', 'daily', 'weekly', 'monthly']);

function isMissingTableOrColumn(err?: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === '42P01'
    || code === '42703'
    || code === 'PGRST204'
    || code === 'PGRST205'
    || msg.includes('does not exist')
    || msg.includes('could not find the table')
    || msg.includes('could not find')
  );
}

function addFrequencyDays(from: Date, frequency: string): string {
  const next = new Date(from.getTime());
  if (frequency === 'daily') next.setUTCDate(next.getUTCDate() + 1);
  else if (frequency === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1);
  else next.setUTCDate(next.getUTCDate() + 7);
  return next.toISOString();
}

function evaluateRecordQuality(r: Record<string, unknown>): {
  score: number;
  status: 'verified' | 'pending_review' | 'needs_correction' | 'quarantined';
  issues: Array<{ code: string; severity: 'high' | 'medium' | 'low'; message: string }>;
  protectLivingTriggered: boolean;
} {
  const issues: Array<{ code: string; severity: 'high' | 'medium' | 'low'; message: string }> = [];
  let score = 100;

  const birthYear = typeof r.birth_year === 'number' ? r.birth_year : extractYear(r.birth_date as string | null);
  const deathYear = typeof r.death_year === 'number' ? r.death_year : extractYear(r.death_date as string | null);
  const eventYear = typeof r.event_year === 'number' ? r.event_year : extractYear(r.event_date as string | null);

  if (!birthYear && !deathYear && !eventYear) {
    score -= 20;
    issues.push({ code: 'missing_dates', severity: 'medium', message: 'Record has no birth, death, or event year.' });
  }

  if (birthYear && deathYear) {
    if (deathYear < birthYear) {
      score -= 40;
      issues.push({ code: 'death_before_birth', severity: 'high', message: `Death year (${deathYear}) precedes birth year (${birthYear}).` });
    } else if (deathYear - birthYear > 115) {
      score -= 30;
      issues.push({ code: 'implausible_lifespan', severity: 'high', message: `Recorded lifespan exceeds 115 years (${birthYear}–${deathYear}).` });
    }
  }
  if (birthYear && eventYear && eventYear < birthYear - 1) {
    score -= 25;
    issues.push({ code: 'event_before_birth', severity: 'high', message: `Event year (${eventYear}) precedes birth year (${birthYear}).` });
  }

  const hasLocation = Boolean(r.country || r.event_location || r.birth_place || r.death_place);
  if (!hasLocation) {
    score -= 15;
    issues.push({ code: 'missing_location', severity: 'low', message: 'Missing country, birth place, or event location.' });
  }

  const hasCitationMeta = Boolean(r.source_title || r.source_url || r.reference_code);
  if (!hasCitationMeta) {
    score -= 20;
    issues.push({ code: 'missing_source_citation', severity: 'medium', message: 'Missing source title, archival URL, or reference code.' });
  }

  if (!r.license_note) {
    score -= 10;
    issues.push({ code: 'missing_license', severity: 'low', message: 'Record does not specify a source licensing note.' });
  }

  const likelyLiving = isLikelyLiving({
    isLiving: Boolean(r.is_living),
    birthYear,
    birthDate: r.birth_date as string | null,
    deathYear,
    deathDate: r.death_date as string | null,
  });
  const protectLivingTriggered = likelyLiving && Boolean(r.is_public);
  if (protectLivingTriggered) {
    score -= 40;
    issues.push({
      code: 'living_exposure_risk',
      severity: 'high',
      message: 'Likely living person was flagged public; quarantined and redacted automatically.',
    });
  }

  score = Math.max(0, Math.min(100, score));
  let status: 'verified' | 'pending_review' | 'needs_correction' | 'quarantined' = 'pending_review';
  if (protectLivingTriggered) {
    status = 'quarantined';
  } else if (issues.some((i) => i.severity === 'high') || score < 70) {
    status = 'needs_correction';
  } else if (score >= 85) {
    status = 'verified';
  }

  return { score, status, issues, protectLivingTriggered };
}

function tokenSimilarity(a?: string | null, b?: string | null): number {
  const s1 = normalizeText(a || '');
  const s2 = normalizeText(b || '');
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;
  const t1 = new Set(s1.split(' ').filter(Boolean));
  const t2 = new Set(s2.split(' ').filter(Boolean));
  if (t1.size === 0 || t2.size === 0) return 0;
  let inter = 0;
  for (const w of t1) {
    if (t2.has(w)) inter += 1;
  }
  return inter / Math.max(t1.size, t2.size);
}

export function registerDatabaseExpansionRoutes(app: Express, deps: ExpansionRouteDeps): void {
  const buildConnectorDeps = (): ConnectorRouteDeps => ({
    getSupabaseClient: deps.getSupabaseClient,
    verifyFirebaseUser: deps.verifyFirebaseUser,
    isAdminUser: deps.isAdminUser,
    requireAdmin: deps.requireAdmin,
    writeAuditLog: deps.writeAuditLog,
    isUuid: deps.isUuid,
    isMissingColumnError: deps.isMissingColumnError,
    cleanStr: deps.cleanStr,
    cleanNullableStr: deps.cleanNullableStr,
    cleanSafeUrl: deps.cleanSafeUrl,
  });

  // Helper to execute one scheduled sync safely with license + config verification
  async function executeSingleSchedule(
    supabase: SupabaseClient,
    user: VerifiedActor,
    schedule: Record<string, unknown>
  ): Promise<{ ok: true; job: Record<string, unknown> } | { ok: false; statusCode: number; error: string }> {
    const scheduleId = String(schedule.id);
    const providerKey = deps.cleanStr(schedule.provider_key, 60);
    const queryTerm = deps.cleanStr(schedule.query_term, 120);
    const maxPages = Math.min(10, Math.max(1, Number(schedule.max_pages || 3)));
    const collectionId = deps.isUuid(schedule.collection_id) ? String(schedule.collection_id) : null;
    const rawCat = deps.cleanStr(schedule.source_category, 40) as WorldwideSourceCategory;

    const canonicalDef = CANONICAL_SOURCES.find((c) => c.providerKey === providerKey);
    const { data: intRow } = await supabase
      .from('api_integrations')
      .select('*')
      .eq('provider_key', providerKey)
      .maybeSingle();

    const hasCustomConnector = Boolean(intRow?.custom_connector_config);
    if (!canonicalDef && !hasCustomConnector) {
      const errMsg = `Source "${providerKey}" does not have a live API connector configuration.`;
      await supabase
        .from('source_sync_schedules')
        .update({
          last_run_at: new Date().toISOString(),
          last_run_status: 'blocked',
          last_error: errMsg,
          consecutive_failures: Number(schedule.consecutive_failures || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', scheduleId);
      return { ok: false, statusCode: 400, error: errMsg };
    }

    if (intRow && intRow.enabled === false) {
      const errMsg = `Source "${providerKey}" is currently disabled in Source Connectors.`;
      await supabase
        .from('source_sync_schedules')
        .update({
          last_run_at: new Date().toISOString(),
          last_run_status: 'blocked',
          last_error: errMsg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', scheduleId);
      return { ok: false, statusCode: 400, error: errMsg };
    }

    const perm = await checkSourceAuthorization(supabase, providerKey);
    if (!perm.allowed) {
      const errMsg = perm.reason || `Source "${providerKey}" is not authorized in Source Licensing Registry.`;
      await supabase
        .from('source_sync_schedules')
        .update({
          last_run_at: new Date().toISOString(),
          last_run_status: 'blocked',
          last_error: errMsg,
          consecutive_failures: Number(schedule.consecutive_failures || 0) + 1,
          updated_at: new Date().toISOString(),
        })
        .eq('id', scheduleId);
      return { ok: false, statusCode: 403, error: errMsg };
    }

    const authEnvVar = canonicalDef
      ? canonicalDef.authEnvVar
      : (typeof intRow?.auth_env_var === 'string' && intRow.auth_env_var.trim() ? intRow.auth_env_var.trim() : null);
    if (authEnvVar && !(process.env[authEnvVar] || '').trim()) {
      const errMsg = `Missing required server environment key ${authEnvVar}.`;
      await supabase
        .from('source_sync_schedules')
        .update({
          last_run_at: new Date().toISOString(),
          last_run_status: 'blocked',
          last_error: errMsg,
          updated_at: new Date().toISOString(),
        })
        .eq('id', scheduleId);
      return { ok: false, statusCode: 400, error: errMsg };
    }

    const displayName = canonicalDef ? canonicalDef.displayName : String(intRow?.display_name || providerKey);
    const baseUrl = canonicalDef ? canonicalDef.baseUrl : String(intRow?.base_url || '');
    const sourceCategory: WorldwideSourceCategory | null = rawCat || canonicalDef?.recordCategories[0] || 'international_archives';

    const jobRes = await supabase
      .from('import_jobs')
      .insert({
        collection_id: collectionId,
        provider_key: providerKey,
        source_format: 'api',
        source_name: `[Scheduled] ${displayName}: "${queryTerm}"`,
        source_url: baseUrl,
        status: 'running',
        current_page: 1,
        max_pages: maxPages,
        progress_pct: 5,
        query_params: { queryTerm, sourceCategory, collectionId, scheduleId },
        source_terms: canonicalDef?.termsAndLicensing || String(intRow?.terms_and_licensing || 'Authorized Scheduled Sync'),
        started_by: `schedule:${user.email || user.uid}`,
      })
      .select('*')
      .single();

    if (jobRes.error || !jobRes.data?.id) {
      return { ok: false, statusCode: 500, error: 'Failed to create scheduled import job.' };
    }

    const now = new Date();
    const freq = String(schedule.frequency || 'weekly');
    await supabase
      .from('source_sync_schedules')
      .update({
        last_run_at: now.toISOString(),
        last_run_status: 'running',
        last_job_id: jobRes.data.id,
        last_error: null,
        next_run_at: addFrequencyDays(now, freq),
        updated_at: now.toISOString(),
      })
      .eq('id', scheduleId);

    const connDeps = buildConnectorDeps();
    setImmediate(() => {
      void runConnectorWorker(
        supabase,
        String(jobRes.data.id),
        {
          providerKey,
          queryTerm,
          startPage: 1,
          maxPages,
          initialCursor: null,
          sourceCategory,
          collectionId,
          userId: user.uid,
          scheduleId,
        },
        connDeps
      );
    });

    await deps.writeAuditLog(supabase, user, 'run_scheduled_sync', 'source_sync_schedules', scheduleId, {
      providerKey,
      queryTerm,
      jobId: jobRes.data.id,
    });

    return { ok: true, job: jobRes.data as Record<string, unknown> };
  }

  // 1. Unified Step 15 Expansion Overview
  app.get('/api/historical-db/admin/expansion/overview', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [
        collectionsRes,
        acquisitionsRes,
        licensesRes,
        schedulesRes,
        checkpointsRes,
        maintenanceRes,
        perfRes,
        backupsRes,
        verifiedQRes,
        needsFixQRes,
        quarantinedQRes,
        pendingQRes,
        jobsRes,
      ] = await Promise.all([
        supabase.from('historical_collections').select('*').order('created_at', { ascending: false }).limit(200),
        supabase.from('collection_acquisitions').select('*').order('priority_score', { ascending: false }).limit(150),
        supabase.from('source_license_registry').select('*').order('source_name', { ascending: true }).limit(200),
        supabase.from('source_sync_schedules').select('*').order('next_run_at', { ascending: true }).limit(100),
        supabase.from('import_checkpoints').select('*').order('created_at', { ascending: false }).limit(80),
        supabase.from('database_maintenance_runs').select('*').order('started_at', { ascending: false }).limit(25),
        supabase.from('db_performance_snapshots').select('*').order('created_at', { ascending: false }).limit(20),
        supabase.from('backup_snapshots_log').select('*').order('created_at', { ascending: false }).limit(20),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('quality_status', 'verified'),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('quality_status', 'needs_correction'),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('quality_status', 'quarantined'),
        supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('quality_status', 'pending_review'),
        supabase.from('import_jobs').select('*').order('started_at', { ascending: false }).limit(40),
      ]);

      const schemaReady = !isMissingTableOrColumn(acquisitionsRes.error)
        && !isMissingTableOrColumn(licensesRes.error)
        && !isMissingTableOrColumn(schedulesRes.error)
        && !isMissingTableOrColumn(checkpointsRes.error);

      const acquisitions = acquisitionsRes.error ? [] : (acquisitionsRes.data || []);
      const licenses = licensesRes.error ? [] : (licensesRes.data || []);
      const schedules = schedulesRes.error ? [] : (schedulesRes.data || []);
      const jobs = (jobsRes.data || []).map((j: Record<string, unknown>) => ({
        ...j,
        workerActive: activeJobWorkers.has(String(j.id)),
        recoverable: ['paused', 'failed', 'partial'].includes(String(j.status))
          || (String(j.status) === 'running' && !activeJobWorkers.has(String(j.id))),
      }));

      const backups = backupsRes.error ? [] : (backupsRes.data || []);
      const lastVerifiedBackup = backups.find((b: { verified?: boolean }) => Boolean(b.verified)) || null;
      const daysSinceLastBackup = lastVerifiedBackup?.created_at
        ? Math.floor((Date.now() - new Date(String(lastVerifiedBackup.created_at)).getTime()) / (24 * 60 * 60 * 1000))
        : null;

      return res.json({
        schemaReady,
        collections: collectionsRes.data || [],
        acquisitions,
        licenses,
        schedules,
        checkpoints: checkpointsRes.error ? [] : (checkpointsRes.data || []),
        maintenanceRuns: maintenanceRes.error ? [] : (maintenanceRes.data || []),
        performanceSnapshots: perfRes.error ? [] : (perfRes.data || []),
        backupLogs: backups,
        recoverableJobs: jobs.filter((j) => j.recoverable),
        summary: {
          prioritizedCollectionsCount: (collectionsRes.data || []).length,
          acquisitionsTotal: acquisitions.length,
          acquisitionsAcquired: acquisitions.filter((a: { stage?: string }) => a.stage === 'acquired').length,
          acquisitionsAuthorized: acquisitions.filter((a: { stage?: string }) => ['authorized', 'ingesting', 'quality_review'].includes(String(a.stage))).length,
          licensesAuthorized: licenses.filter((l: { permission_status?: string }) => l.permission_status === 'authorized').length,
          licensesRestrictedOrRevoked: licenses.filter((l: { permission_status?: string }) => ['restricted', 'revoked'].includes(String(l.permission_status))).length,
          licensesPendingReview: licenses.filter((l: { permission_status?: string }) => l.permission_status === 'pending_review').length,
          qualityVerified: verifiedQRes.error ? 0 : (verifiedQRes.count ?? 0),
          qualityNeedsCorrection: needsFixQRes.error ? 0 : (needsFixQRes.count ?? 0),
          qualityQuarantined: quarantinedQRes.error ? 0 : (quarantinedQRes.count ?? 0),
          qualityPendingReview: pendingQRes.error ? 0 : (pendingQRes.count ?? 0),
          activeSchedules: schedules.filter((s: { enabled?: boolean }) => Boolean(s.enabled)).length,
          dueSchedules: schedules.filter((s: { enabled?: boolean; next_run_at?: string }) => Boolean(s.enabled) && s.next_run_at && new Date(s.next_run_at) <= new Date()).length,
          recoverableJobsCount: jobs.filter((j) => j.recoverable).length,
          daysSinceLastBackup,
          apiLatency: deps.latencyTracker ? deps.latencyTracker.getStats() : null,
        },
      });
    } catch (err) {
      console.error('Expansion overview error:', err);
      return res.status(500).json({ error: 'Failed to load long-term database expansion overview.' });
    }
  });

  // 2. Collection Management System: Update prioritization & sync metadata (country, region, category, period)
  app.patch('/api/historical-db/admin/expansion/collections/:id/priority', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid collection id.' });
    const { supabase, user } = ctx;

    const body = req.body || {};
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (body.priorityTier !== undefined && VALID_PRIORITY_TIERS.has(String(body.priorityTier))) {
      updates.priority_tier = String(body.priorityTier);
    }
    if (body.priorityScore !== undefined) {
      const n = Math.round(Number(body.priorityScore));
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return res.status(400).json({ error: 'priorityScore must be an integer between 0 and 100.' });
      }
      updates.priority_score = n;
    }
    if (body.historicalPeriod !== undefined) {
      updates.historical_period = deps.cleanNullableStr(body.historicalPeriod, 120);
    }
    if (body.country !== undefined) updates.country = deps.cleanNullableStr(body.country, 100);
    if (body.worldRegion !== undefined) updates.world_region = deps.cleanNullableStr(body.worldRegion, 50);
    if (body.category !== undefined) updates.category = deps.cleanStr(body.category, 40);
    if (body.dateStartYear !== undefined) {
      const y = body.dateStartYear === null || body.dateStartYear === '' ? null : Number(body.dateStartYear);
      updates.date_start_year = y !== null && y >= 1000 && y <= 2100 ? y : null;
    }
    if (body.dateEndYear !== undefined) {
      const y = body.dateEndYear === null || body.dateEndYear === '' ? null : Number(body.dateEndYear);
      updates.date_end_year = y !== null && y >= 1000 && y <= 2100 ? y : null;
    }
    if (body.targetRecordEstimate !== undefined) {
      const est = body.targetRecordEstimate === null || body.targetRecordEstimate === '' ? null : Math.max(0, Math.round(Number(body.targetRecordEstimate)));
      updates.target_record_estimate = est;
    }
    if (body.syncFrequency !== undefined && VALID_COLLECTION_SYNC_FREQUENCIES.has(String(body.syncFrequency))) {
      updates.sync_frequency = String(body.syncFrequency);
    }

    // Recompute authentic record count from historical_records
    const countRes = await supabase
      .from('historical_records')
      .select('id', { count: 'exact', head: true })
      .eq('collection_id', req.params.id);
    const realCount = countRes.count ?? 0;
    updates.record_count = realCount;
    updates.imported_record_count = realCount;

    if (body.acquisitionStatus !== undefined && VALID_ACQUISITION_STAGES.has(String(body.acquisitionStatus))) {
      const targetStage = String(body.acquisitionStatus);
      if (targetStage === 'acquired' && realCount === 0) {
        return res.status(400).json({ error: 'Cannot mark a collection as "acquired" when 0 real records are imported.' });
      }
      updates.acquisition_status = targetStage;
    }

    let updRes = await supabase
      .from('historical_collections')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (updRes.error && deps.isMissingColumnError(updRes.error)) {
      return res.status(400).json({ error: 'Apply Supabase migration 010_long_term_database_expansion.sql to enable collection prioritization fields.' });
    }
    if (updRes.error || !updRes.data) {
      return res.status(500).json({ error: 'Failed to update collection prioritization.' });
    }

    await deps.writeAuditLog(supabase, user, 'update_collection_priority', 'historical_collections', req.params.id, {
      priorityTier: updates.priority_tier,
      priorityScore: updates.priority_score,
      realCount,
    });

    return res.json({ collection: updRes.data });
  });

  // 3. Historical Records Acquisition Workflow (GET / POST / PATCH)
  app.get('/api/historical-db/admin/expansion/acquisitions', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const { data, error } = await supabase
      .from('collection_acquisitions')
      .select('*')
      .order('priority_score', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(200);

    if (error) {
      if (isMissingTableOrColumn(error)) return res.json({ acquisitions: [], schemaReady: false });
      return res.status(500).json({ error: 'Failed to load acquisitions.' });
    }
    return res.json({ acquisitions: data || [], schemaReady: true });
  });

  app.post('/api/historical-db/admin/expansion/acquisitions', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const body = req.body || {};
    const title = deps.cleanStr(body.title, 200);
    if (!title) return res.status(400).json({ error: 'Collection acquisition title is required.' });

    const stage = VALID_ACQUISITION_STAGES.has(String(body.stage || 'proposed'))
      ? String(body.stage || 'proposed')
      : 'proposed';
    const licenseVerified = Boolean(body.licenseVerified);
    const authorizationConfirmed = Boolean(body.authorizationConfirmed);

    if (STAGES_REQUIRING_AUTH.has(stage) && (!licenseVerified || !authorizationConfirmed)) {
      return res.status(400).json({
        error: `Cannot create acquisition in "${stage}" stage until both license verification and source authorization are confirmed.`,
      });
    }

    const collectionId = deps.isUuid(body.collectionId) ? String(body.collectionId) : null;
    let realImportedCount = 0;
    if (collectionId) {
      const cnt = await supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('collection_id', collectionId);
      realImportedCount = cnt.count ?? 0;
    } else if (body.providerKey) {
      const cnt = await supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('source_provider_key', deps.cleanStr(body.providerKey, 60));
      realImportedCount = cnt.count ?? 0;
    }

    if (stage === 'acquired' && realImportedCount <= 0) {
      return res.status(400).json({
        error: 'Cannot mark a collection "acquired" unless real authorized records have actually been imported into the database.',
      });
    }

    const priorityTier = VALID_PRIORITY_TIERS.has(String(body.priorityTier || 'standard'))
      ? String(body.priorityTier || 'standard')
      : 'standard';
    const priorityScore = Math.min(100, Math.max(0, Math.round(Number(body.priorityScore ?? 60))));

    const { data, error } = await supabase
      .from('collection_acquisitions')
      .insert({
        collection_id: collectionId,
        provider_key: deps.cleanNullableStr(body.providerKey, 60),
        title,
        country: deps.cleanNullableStr(body.country, 100),
        world_region: deps.cleanNullableStr(body.worldRegion, 50),
        record_category: deps.cleanNullableStr(body.recordCategory, 50),
        historical_period: deps.cleanNullableStr(body.historicalPeriod, 120),
        priority_tier: priorityTier,
        priority_score: priorityScore,
        stage,
        source_url: deps.cleanSafeUrl(body.sourceUrl),
        access_method: deps.cleanStr(body.accessMethod || 'open_dataset', 40),
        license_type: deps.cleanNullableStr(body.licenseType, 80),
        license_verified: licenseVerified,
        authorization_confirmed: authorizationConfirmed,
        target_record_estimate: body.targetRecordEstimate ? Math.max(0, Math.round(Number(body.targetRecordEstimate))) : null,
        actual_records_imported: realImportedCount,
        blocking_reason: deps.cleanNullableStr(body.blockingReason, 400),
        notes: deps.cleanNullableStr(body.notes, 1000),
        assigned_to: deps.cleanNullableStr(body.assignedTo, 120),
        created_by: user.email || user.uid,
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingTableOrColumn(error)) {
        return res.status(400).json({ error: 'Apply Supabase migration 010_long_term_database_expansion.sql first.' });
      }
      return res.status(500).json({ error: 'Failed to create collection acquisition plan.' });
    }

    await deps.writeAuditLog(supabase, user, 'create_acquisition', 'collection_acquisitions', data.id, { title, stage, priorityTier });
    return res.status(201).json({ acquisition: data });
  });

  app.patch('/api/historical-db/admin/expansion/acquisitions/:id', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid acquisition id.' });
    const { supabase, user } = ctx;

    const { data: existing, error: fetchErr } = await supabase
      .from('collection_acquisitions')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();

    if (fetchErr || !existing) return res.status(404).json({ error: 'Acquisition item not found.' });

    const body = req.body || {};
    const nextStage = body.stage !== undefined && VALID_ACQUISITION_STAGES.has(String(body.stage))
      ? String(body.stage)
      : String(existing.stage);
    const nextLicenseVerified = body.licenseVerified !== undefined ? Boolean(body.licenseVerified) : Boolean(existing.license_verified);
    const nextAuthConfirmed = body.authorizationConfirmed !== undefined ? Boolean(body.authorizationConfirmed) : Boolean(existing.authorization_confirmed);
    const providerKey = body.providerKey !== undefined ? deps.cleanNullableStr(body.providerKey, 60) : (existing.provider_key as string | null);
    const collectionId = body.collectionId !== undefined
      ? (deps.isUuid(body.collectionId) ? String(body.collectionId) : null)
      : (existing.collection_id as string | null);

    if (STAGES_REQUIRING_AUTH.has(nextStage)) {
      if (!nextLicenseVerified || !nextAuthConfirmed) {
        return res.status(400).json({
          error: `Stage "${nextStage}" requires verified licensing and confirmed archival authorization.`,
        });
      }
      if (providerKey) {
        const perm = await checkSourceAuthorization(supabase, providerKey);
        if (!perm.allowed) {
          return res.status(403).json({
            error: perm.reason || `Source "${providerKey}" is not authorized in Source Licensing & Permissions.`,
          });
        }
      }
    }

    // Always recalculate real imported record count (never accept fabricated numbers)
    let realCount = Number(existing.actual_records_imported || 0);
    if (collectionId) {
      const cnt = await supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('collection_id', collectionId);
      realCount = cnt.count ?? 0;
    } else if (providerKey) {
      const cnt = await supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('source_provider_key', providerKey);
      realCount = cnt.count ?? 0;
    }

    if (nextStage === 'acquired' && realCount <= 0) {
      return res.status(400).json({
        error: 'Cannot transition to "acquired" with 0 real imported records. Run an authorized import or dataset ingest first.',
      });
    }

    const updates: Record<string, unknown> = {
      stage: nextStage,
      license_verified: nextLicenseVerified,
      authorization_confirmed: nextAuthConfirmed,
      provider_key: providerKey,
      collection_id: collectionId,
      actual_records_imported: realCount,
      updated_at: new Date().toISOString(),
    };
    if (body.priorityTier !== undefined && VALID_PRIORITY_TIERS.has(String(body.priorityTier))) {
      updates.priority_tier = String(body.priorityTier);
    }
    if (body.priorityScore !== undefined) {
      updates.priority_score = Math.min(100, Math.max(0, Math.round(Number(body.priorityScore))));
    }
    if (body.blockingReason !== undefined) updates.blocking_reason = deps.cleanNullableStr(body.blockingReason, 400);
    if (body.notes !== undefined) updates.notes = deps.cleanNullableStr(body.notes, 1000);
    if (body.licenseType !== undefined) updates.license_type = deps.cleanNullableStr(body.licenseType, 80);

    const { data, error } = await supabase
      .from('collection_acquisitions')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: 'Failed to update acquisition.' });

    if (collectionId) {
      await supabase
        .from('historical_collections')
        .update({ acquisition_status: nextStage, updated_at: new Date().toISOString() })
        .eq('id', collectionId);
    }

    await deps.writeAuditLog(supabase, user, 'update_acquisition', 'collection_acquisitions', req.params.id, {
      stage: nextStage,
      realCount,
    });
    return res.json({ acquisition: data });
  });

  // 4. Source Licensing & Permissions Registry
  app.get('/api/historical-db/admin/expansion/licenses', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const { data, error } = await supabase
      .from('source_license_registry')
      .select('*')
      .order('source_name', { ascending: true })
      .limit(200);

    if (error) {
      if (isMissingTableOrColumn(error)) return res.json({ licenses: [], schemaReady: false });
      return res.status(500).json({ error: 'Failed to load license registry.' });
    }
    return res.json({ licenses: data || [], schemaReady: true });
  });

  app.post('/api/historical-db/admin/expansion/licenses', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const body = req.body || {};
    const providerKey = deps.cleanStr(body.providerKey, 60).toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const sourceName = deps.cleanStr(body.sourceName, 160);
    if (!providerKey || !sourceName) {
      return res.status(400).json({ error: 'Provider key and source name are required.' });
    }

    const permissionStatus = VALID_PERMISSION_STATUSES.has(String(body.permissionStatus))
      ? String(body.permissionStatus)
      : 'pending_review';
    const licenseCode = VALID_LICENSE_CODES.has(String(body.licenseCode))
      ? String(body.licenseCode)
      : 'authorized_permission';

    const rateLimitRpm = Math.min(6000, Math.max(1, Math.round(Number(body.rateLimitRpm ?? 30))));

    const payload = {
      provider_key: providerKey,
      source_name: sourceName,
      rights_holder: deps.cleanNullableStr(body.rightsHolder, 160),
      license_code: licenseCode,
      permission_status: permissionStatus,
      redistribution_allowed: body.redistributionAllowed !== false,
      commercial_use_allowed: Boolean(body.commercialUseAllowed),
      attribution_required: body.attributionRequired !== false,
      attribution_text: deps.cleanNullableStr(body.attributionText, 500),
      living_person_restriction: deps.cleanStr(body.livingPersonRestriction || 'strict_redact', 60),
      rate_limit_rpm: rateLimitRpm,
      terms_url: deps.cleanSafeUrl(body.termsUrl),
      verified_by: permissionStatus === 'authorized' ? (user.email || user.uid) : null,
      verified_at: permissionStatus === 'authorized' ? new Date().toISOString() : null,
      next_review_due_at: deps.cleanNullableStr(body.nextReviewDueAt, 40),
      notes: deps.cleanNullableStr(body.notes, 800),
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('source_license_registry')
      .upsert(payload, { onConflict: 'provider_key' })
      .select('*')
      .single();

    if (error) {
      if (isMissingTableOrColumn(error)) {
        return res.status(400).json({ error: 'Apply Supabase migration 010_long_term_database_expansion.sql first.' });
      }
      return res.status(500).json({ error: 'Failed to save source license record.' });
    }

    // If revoked or restricted, pause any active schedules for this provider automatically
    if (permissionStatus === 'revoked' || permissionStatus === 'restricted') {
      await supabase
        .from('source_sync_schedules')
        .update({ enabled: false, last_run_status: 'blocked', last_error: `Paused: source permission status set to ${permissionStatus}.` })
        .eq('provider_key', providerKey);
    }

    await deps.writeAuditLog(supabase, user, 'upsert_source_license', 'source_license_registry', providerKey, {
      permissionStatus,
      licenseCode,
    });
    return res.status(201).json({ license: data });
  });

  // 5. Record Quality Review System (Scan / Queue / Resolve or Quarantine)
  app.post('/api/historical-db/admin/expansion/quality/scan', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const rescanAll = Boolean(req.body?.rescanAll);
    const batchLimit = Math.min(250, Math.max(20, Number(req.body?.limit ?? 120)));

    try {
      let query = supabase
        .from('historical_records')
        .select('id, full_name, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, source_title, source_url, reference_code, license_note, is_living, is_private, is_public, quality_status')
        .order('updated_at', { ascending: false })
        .limit(batchLimit);

      if (!rescanAll) {
        query = query.or('quality_status.eq.pending_review,quality_score.is.null');
      }

      const { data: rows, error } = await query;
      if (error) {
        if (isMissingTableOrColumn(error)) {
          return res.status(400).json({ error: 'Apply Supabase migration 010_long_term_database_expansion.sql to enable record quality scoring.' });
        }
        return res.status(500).json({ error: 'Failed to load records for quality scan.' });
      }

      let scanned = 0;
      let verified = 0;
      let needsCorrection = 0;
      let quarantined = 0;

      for (const r of rows || []) {
        scanned += 1;
        const evalRes = evaluateRecordQuality(r as Record<string, unknown>);
        const prevStatus = String((r as { quality_status?: string }).quality_status || 'pending_review');
        // Never silently overwrite an explicit admin quarantine unless it passed
        const nextStatus = prevStatus === 'quarantined' && !evalRes.protectLivingTriggered ? 'quarantined' : evalRes.status;

        const updateFields: Record<string, unknown> = {
          quality_score: evalRes.score,
          quality_status: nextStatus,
          quality_issues: evalRes.issues,
          quality_reviewed_at: new Date().toISOString(),
          quality_reviewed_by: `scan:${user.email || user.uid}`,
        };

        if (evalRes.protectLivingTriggered) {
          updateFields.is_living = true;
          updateFields.is_public = false;
          updateFields.quarantined_reason = 'Automatically quarantined: potential living individual marked public.';
        }

        await supabase.from('historical_records').update(updateFields).eq('id', r.id);

        if (nextStatus === 'verified') verified += 1;
        else if (nextStatus === 'quarantined') quarantined += 1;
        else needsCorrection += 1;
      }

      await deps.writeAuditLog(supabase, user, 'run_quality_scan', 'historical_records', null, {
        scanned,
        verified,
        needsCorrection,
        quarantined,
      });

      return res.json({
        scanned,
        verified,
        needsCorrection,
        quarantined,
        message: `Scanned ${scanned} record(s): ${verified} verified, ${needsCorrection} flagged for review, ${quarantined} quarantined.`,
      });
    } catch {
      return res.status(500).json({ error: 'Record quality scan failed.' });
    }
  });

  app.get('/api/historical-db/admin/expansion/quality/queue', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const statusFilter = deps.cleanStr(req.query.status || 'needs_correction', 30);
    const limit = Math.min(100, Math.max(10, Number(req.query.limit ?? 50)));

    let query = supabase
      .from('historical_records')
      .select('id, module_type, full_name, birth_date, birth_year, death_date, death_year, event_date, event_year, event_location, country, source_title, source_url, reference_code, license_note, is_living, is_private, is_public, quality_status, quality_score, quality_issues, quarantined_reason, quality_reviewed_at')
      .order('quality_score', { ascending: true, nullsFirst: true })
      .order('updated_at', { ascending: false })
      .limit(limit);

    if (statusFilter !== 'all' && VALID_QUALITY_STATUSES.has(statusFilter)) {
      query = query.eq('quality_status', statusFilter);
    }

    const { data, error } = await query;
    if (error) {
      if (isMissingTableOrColumn(error)) return res.json({ records: [], schemaReady: false });
      return res.status(500).json({ error: 'Failed to load record quality queue.' });
    }
    return res.json({ records: data || [], schemaReady: true });
  });

  app.patch('/api/historical-db/admin/expansion/quality/:recordId', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.recordId)) return res.status(400).json({ error: 'Invalid record id.' });
    const { supabase, user } = ctx;

    const status = deps.cleanStr(req.body?.qualityStatus, 30);
    if (!VALID_QUALITY_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid qualityStatus value.' });
    }

    const { data: existing } = await supabase
      .from('historical_records')
      .select('*')
      .eq('id', req.params.recordId)
      .maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Record not found.' });

    const note = deps.cleanNullableStr(req.body?.resolutionNote, 400);
    const evalRes = evaluateRecordQuality(existing as Record<string, unknown>);
    const updates: Record<string, unknown> = {
      quality_status: status,
      quality_score: evalRes.score,
      quality_issues: evalRes.issues,
      quality_reviewed_at: new Date().toISOString(),
      quality_reviewed_by: user.email || user.uid,
      updated_at: new Date().toISOString(),
    };

    if (status === 'quarantined') {
      updates.is_public = false;
      updates.quarantined_reason = note || 'Quarantined during admin quality review.';
    } else if (status === 'verified') {
      updates.quarantined_reason = null;
      // Preserve living-person safety invariant always
      if (!Boolean(existing.is_living) && !Boolean(existing.is_private)) {
        updates.is_public = true;
      }
    }

    const { data, error } = await supabase
      .from('historical_records')
      .update(updates)
      .eq('id', req.params.recordId)
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: 'Failed to update record quality status.' });

    await supabase.from('record_quality_reviews').insert({
      record_id: req.params.recordId,
      quality_score: evalRes.score,
      previous_status: String(existing.quality_status || 'pending_review'),
      new_status: status,
      issues_json: evalRes.issues,
      resolution_note: note,
      reviewed_by: user.email || user.uid,
    });

    await deps.writeAuditLog(supabase, user, 'review_record_quality', 'historical_records', req.params.recordId, {
      newStatus: status,
      score: evalRes.score,
    });

    return res.json({ record: data });
  });

  // 6. Enhanced Fuzzy / Phonetic Duplicate Identification System (never auto-merges!)
  app.post('/api/historical-db/admin/expansion/duplicates/scan-fuzzy', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    try {
      const { data: rows, error } = await supabase
        .from('historical_records')
        .select('id, full_name, first_name, surname, surname_soundex, first_name_soundex, birth_year, event_year, event_location, birth_place, country, module_type')
        .order('created_at', { ascending: false })
        .limit(1200);

      if (error) return res.status(500).json({ error: 'Failed to scan records for phonetic duplicates.' });

      const buckets = new Map<string, Array<Record<string, unknown>>>();
      for (const r of rows || []) {
        const sx = String(r.surname_soundex || soundex(String(r.surname || r.full_name || '')) || '');
        const fx = String(r.first_name_soundex || soundex(String(r.first_name || r.full_name || '')) || '');
        if (!sx || !fx) continue;
        const key = `${sx}:${fx}`;
        const list = buckets.get(key) || [];
        list.push(r as Record<string, unknown>);
        buckets.set(key, list);
      }

      const candidates: Array<{
        primary_record_id: string;
        duplicate_record_id: string;
        reason: string;
        confidence: number;
        status: string;
      }> = [];

      for (const group of buckets.values()) {
        if (group.length < 2) continue;
        const capped = group.slice(0, 12);
        for (let i = 0; i < capped.length; i++) {
          for (let j = i + 1; j < capped.length; j++) {
            const a = capped[i];
            const b = capped[j];
            if (String(a.id) === String(b.id)) continue;

            const yearA = (a.birth_year ?? a.event_year) as number | null;
            const yearB = (b.birth_year ?? b.event_year) as number | null;
            if (yearA && yearB && Math.abs(yearA - yearB) > 2) continue;

            const nameSim = tokenSimilarity(String(a.full_name), String(b.full_name));
            const locSim = tokenSimilarity(
              String(a.event_location || a.birth_place || a.country || ''),
              String(b.event_location || b.birth_place || b.country || '')
            );

            let score = 0.62 + nameSim * 0.18 + locSim * 0.12;
            if (yearA && yearB && yearA === yearB) score += 0.08;
            if (score < 0.74) continue;

            const sortedIds = [String(a.id), String(b.id)].sort();
            candidates.push({
              primary_record_id: sortedIds[0],
              duplicate_record_id: sortedIds[1],
              reason: `Phonetic name match (${Math.round(nameSim * 100)}% name, ${Math.round(locSim * 100)}% place${yearA && yearB ? `, years ${yearA}/${yearB}` : ''})`,
              confidence: Number(Math.min(0.98, score).toFixed(3)),
              status: 'pending',
            });
          }
        }
        if (candidates.length >= 120) break;
      }

      let newlyQueued = 0;
      if (candidates.length > 0) {
        const up = await supabase
          .from('record_duplicates')
          .upsert(candidates.slice(0, 120), { onConflict: 'primary_record_id,duplicate_record_id', ignoreDuplicates: true })
          .select('id');
        newlyQueued = up.data?.length ?? candidates.length;
      }

      await deps.writeAuditLog(supabase, user, 'fuzzy_duplicate_scan', 'record_duplicates', null, {
        scannedRecords: (rows || []).length,
        candidatesFound: candidates.length,
        newlyQueued,
      });

      return res.json({
        scannedRecords: (rows || []).length,
        candidatesFound: candidates.length,
        newlyQueued,
        message: `Fuzzy phonetic scan inspected ${(rows || []).length} records and found ${candidates.length} candidate pair(s) for manual review (never auto-merged).`,
      });
    } catch {
      return res.status(500).json({ error: 'Fuzzy duplicate scan failed.' });
    }
  });

  // 7. Database Maintenance System (GET runs / POST run task)
  app.get('/api/historical-db/admin/expansion/maintenance', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const { data, error } = await supabase
      .from('database_maintenance_runs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(30);

    if (error) {
      if (isMissingTableOrColumn(error)) return res.json({ runs: [], schemaReady: false });
      return res.status(500).json({ error: 'Failed to load maintenance runs.' });
    }
    return res.json({ runs: data || [], schemaReady: true });
  });

  app.post('/api/historical-db/admin/expansion/maintenance/run', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const taskType = deps.cleanStr(req.body?.taskType, 60);
    const allowedTasks = new Set([
      'recompute_collection_counts',
      'backfill_search_indexes',
      'enforce_living_protection',
      'audit_orphans',
      'cleanup_stale_jobs',
    ]);
    if (!allowedTasks.has(taskType)) {
      return res.status(400).json({ error: 'Unsupported database maintenance taskType.' });
    }

    const startedMs = Date.now();
    let affectedRows = 0;
    const details: Record<string, unknown> = {};

    try {
      if (taskType === 'recompute_collection_counts') {
        const { data: cols } = await supabase.from('historical_collections').select('id').limit(300);
        for (const c of cols || []) {
          const [cntRes, lastJobRes] = await Promise.all([
            supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('collection_id', c.id),
            supabase
              .from('import_jobs')
              .select('completed_at')
              .eq('collection_id', c.id)
              .in('status', ['completed', 'partial'])
              .gt('imported_rows', 0)
              .order('completed_at', { ascending: false })
              .limit(1)
              .maybeSingle(),
          ]);
          const realCount = cntRes.count ?? 0;
          const upd: Record<string, unknown> = {
            record_count: realCount,
            imported_record_count: realCount,
            updated_at: new Date().toISOString(),
          };
          if (lastJobRes.data?.completed_at) upd.last_successful_update_at = lastJobRes.data.completed_at;
          await supabase.from('historical_collections').update(upd).eq('id', c.id);
          await supabase
            .from('collection_acquisitions')
            .update({ actual_records_imported: realCount, updated_at: new Date().toISOString() })
            .eq('collection_id', c.id);
          affectedRows += 1;
        }
        details.collectionsSynchronized = affectedRows;
      } else if (taskType === 'backfill_search_indexes') {
        const { data: missingRows } = await supabase
          .from('historical_records')
          .select('id, module_type, full_name, first_name, surname, maiden_name, middle_name, birth_year, event_year, event_location, reference_code, source_url, dedupe_hash, surname_soundex, first_name_soundex, normalized_name')
          .or('dedupe_hash.is.null,surname_soundex.is.null,normalized_name.is.null')
          .limit(250);

        for (const r of missingRows || []) {
          const fullName = deps.cleanStr(r.full_name, 180);
          if (!fullName) continue;
          const hash = computeRecordDedupeHash({
            moduleType: String(r.module_type || 'ancestor'),
            fullName,
            birthYear: r.birth_year as number | null,
            eventYear: r.event_year as number | null,
            location: r.event_location as string | null,
            referenceCode: r.reference_code as string | null,
            sourceUrl: r.source_url as string | null,
          });
          await supabase
            .from('historical_records')
            .update({
              dedupe_hash: r.dedupe_hash || hash,
              normalized_name: r.normalized_name || normalizeText(fullName),
              first_name_soundex: r.first_name_soundex || soundex(r.first_name as string | null),
              surname_soundex: r.surname_soundex || soundex((r.surname || r.maiden_name || fullName) as string | null),
            })
            .eq('id', r.id);
          affectedRows += 1;
        }
        details.recordsBackfilled = affectedRows;
      } else if (taskType === 'enforce_living_protection') {
        const { data: recent } = await supabase
          .from('historical_records')
          .select('id, birth_date, birth_year, death_date, death_year, is_living, is_public')
          .eq('is_public', true)
          .order('created_at', { ascending: false })
          .limit(500);

        for (const r of recent || []) {
          if (isLikelyLiving({
            isLiving: Boolean(r.is_living),
            birthDate: r.birth_date as string | null,
            birthYear: r.birth_year as number | null,
            deathDate: r.death_date as string | null,
            deathYear: r.death_year as number | null,
          })) {
            await supabase
              .from('historical_records')
              .update({ is_living: true, is_public: false, updated_at: new Date().toISOString() })
              .eq('id', r.id);
            affectedRows += 1;
          }
        }
        details.livingRecordsRedacted = affectedRows;
      } else if (taskType === 'audit_orphans') {
        const [noCitRecs, noDateRecs, emptyCols] = await Promise.all([
          supabase.from('historical_records').select('id', { count: 'exact', head: true }).is('source_title', null).is('source_url', null),
          supabase.from('historical_records').select('id', { count: 'exact', head: true }).is('birth_year', null).is('death_year', null).is('event_year', null),
          supabase.from('historical_collections').select('id', { count: 'exact', head: true }).eq('record_count', 0),
        ]);
        const missingSource = noCitRecs.count ?? 0;
        const missingDates = noDateRecs.count ?? 0;
        const zeroCountCols = emptyCols.count ?? 0;
        affectedRows = missingSource + missingDates + zeroCountCols;
        details.recordsMissingSourceMetadata = missingSource;
        details.recordsMissingAllDates = missingDates;
        details.emptyCollections = zeroCountCols;
      } else if (taskType === 'cleanup_stale_jobs') {
        const cutoff = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
        const { data: stalled } = await supabase
          .from('import_jobs')
          .select('id')
          .eq('status', 'running')
          .lt('updated_at', cutoff)
          .limit(50);

        for (const j of stalled || []) {
          if (activeJobWorkers.has(String(j.id))) continue;
          await supabase
            .from('import_jobs')
            .update({
              status: 'partial',
              error_message: 'Marked partial after server restart / timeout — recoverable via Checkpoints & Recovery.',
              updated_at: new Date().toISOString(),
            })
            .eq('id', j.id);
          affectedRows += 1;
        }
        details.stalledJobsRecoveredReady = affectedRows;
      }

      const durationMs = Math.max(1, Date.now() - startedMs);
      const logRes = await supabase
        .from('database_maintenance_runs')
        .insert({
          task_type: taskType,
          status: 'completed',
          affected_rows: affectedRows,
          details,
          duration_ms: durationMs,
          triggered_by: user.email || user.uid,
          started_at: new Date(startedMs).toISOString(),
          completed_at: new Date().toISOString(),
        })
        .select('*')
        .maybeSingle();

      await deps.writeAuditLog(supabase, user, 'run_database_maintenance', 'database_maintenance_runs', logRes.data?.id || null, {
        taskType,
        affectedRows,
        durationMs,
      });

      return res.json({
        run: logRes.data || { task_type: taskType, status: 'completed', affected_rows: affectedRows, details, duration_ms: durationMs },
        message: `Completed "${taskType}" in ${durationMs}ms (${affectedRows} item(s) processed).`,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Database maintenance task failed.' });
    }
  });

  // 8. Scheduled Synchronization for Authorized Sources
  app.get('/api/historical-db/admin/expansion/schedules', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const { data, error } = await supabase
      .from('source_sync_schedules')
      .select('*')
      .order('next_run_at', { ascending: true })
      .limit(100);

    if (error) {
      if (isMissingTableOrColumn(error)) return res.json({ schedules: [], schemaReady: false });
      return res.status(500).json({ error: 'Failed to load scheduled syncs.' });
    }
    return res.json({ schedules: data || [], schemaReady: true });
  });

  app.post('/api/historical-db/admin/expansion/schedules', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const body = req.body || {};
    const providerKey = deps.cleanStr(body.providerKey, 60);
    const queryTerm = deps.cleanStr(body.queryTerm, 120);
    if (!providerKey || !queryTerm) {
      return res.status(400).json({ error: 'Source provider key and sync query term are required.' });
    }

    const perm = await checkSourceAuthorization(supabase, providerKey);
    if (!perm.allowed) {
      return res.status(403).json({
        error: perm.reason || `Source "${providerKey}" must be authorized in Source Licensing before creating a sync schedule.`,
      });
    }

    const frequency = VALID_SYNC_FREQUENCIES.has(String(body.frequency)) ? String(body.frequency) : 'weekly';
    const maxPages = Math.min(10, Math.max(1, Math.round(Number(body.maxPages ?? 3))));
    const collectionId = deps.isUuid(body.collectionId) ? String(body.collectionId) : null;
    const acquisitionId = deps.isUuid(body.acquisitionId) ? String(body.acquisitionId) : null;
    const enabled = body.enabled !== false;

    const { data, error } = await supabase
      .from('source_sync_schedules')
      .insert({
        provider_key: providerKey,
        collection_id: collectionId,
        acquisition_id: acquisitionId,
        query_term: queryTerm,
        source_category: deps.cleanNullableStr(body.sourceCategory, 50),
        max_pages: maxPages,
        frequency,
        enabled,
        next_run_at: new Date().toISOString(),
        created_by: user.email || user.uid,
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingTableOrColumn(error)) {
        return res.status(400).json({ error: 'Apply Supabase migration 010_long_term_database_expansion.sql first.' });
      }
      return res.status(500).json({ error: 'Failed to create sync schedule.' });
    }

    await deps.writeAuditLog(supabase, user, 'create_sync_schedule', 'source_sync_schedules', data.id, {
      providerKey,
      frequency,
      enabled,
    });
    return res.status(201).json({ schedule: data });
  });

  app.patch('/api/historical-db/admin/expansion/schedules/:id', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
    const { supabase, user } = ctx;

    const { data: existing } = await supabase
      .from('source_sync_schedules')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Schedule not found.' });

    const body = req.body || {};
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.enabled !== undefined) {
      if (body.enabled === true) {
        const perm = await checkSourceAuthorization(supabase, String(existing.provider_key));
        if (!perm.allowed) {
          return res.status(403).json({ error: perm.reason || 'Source license must be authorized before enabling sync.' });
        }
      }
      updates.enabled = Boolean(body.enabled);
    }
    if (body.frequency !== undefined && VALID_SYNC_FREQUENCIES.has(String(body.frequency))) {
      updates.frequency = String(body.frequency);
    }
    if (body.queryTerm !== undefined) {
      const qt = deps.cleanStr(body.queryTerm, 120);
      if (qt) updates.query_term = qt;
    }
    if (body.maxPages !== undefined) {
      updates.max_pages = Math.min(10, Math.max(1, Math.round(Number(body.maxPages))));
    }

    const { data, error } = await supabase
      .from('source_sync_schedules')
      .update(updates)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: 'Failed to update schedule.' });
    await deps.writeAuditLog(supabase, user, 'update_sync_schedule', 'source_sync_schedules', req.params.id, updates);
    return res.json({ schedule: data });
  });

  app.delete('/api/historical-db/admin/expansion/schedules/:id', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
    const { supabase, user } = ctx;

    const { error } = await supabase.from('source_sync_schedules').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: 'Failed to delete schedule.' });
    await deps.writeAuditLog(supabase, user, 'delete_sync_schedule', 'source_sync_schedules', req.params.id);
    return res.json({ ok: true });
  });

  app.post('/api/historical-db/admin/expansion/schedules/:id/run', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid schedule id.' });
    const { supabase, user } = ctx;

    const { data: schedule } = await supabase
      .from('source_sync_schedules')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();
    if (!schedule) return res.status(404).json({ error: 'Sync schedule not found.' });

    const out = await executeSingleSchedule(supabase, user, schedule as Record<string, unknown>);
    if (!out.ok) return res.status(out.statusCode).json({ error: out.error });
    return res.status(202).json({ job: out.job, message: 'Authorized scheduled sync started.' });
  });

  app.post('/api/historical-db/admin/expansion/schedules/run-due', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const { data: dueList, error } = await supabase
      .from('source_sync_schedules')
      .select('*')
      .eq('enabled', true)
      .lte('next_run_at', new Date().toISOString())
      .limit(10);

    if (error) {
      if (isMissingTableOrColumn(error)) return res.status(400).json({ error: 'Apply migration 010 first.' });
      return res.status(500).json({ error: 'Failed to query due schedules.' });
    }

    const started: Array<Record<string, unknown>> = [];
    const blocked: Array<{ id: string; providerKey: string; reason: string }> = [];

    for (const sched of dueList || []) {
      const resRun = await executeSingleSchedule(supabase, user, sched as Record<string, unknown>);
      if (resRun.ok) started.push(resRun.job);
      else blocked.push({ id: String(sched.id), providerKey: String(sched.provider_key), reason: resRun.error });
    }

    return res.json({
      dueChecked: (dueList || []).length,
      startedCount: started.length,
      blockedCount: blocked.length,
      startedJobs: started,
      blocked,
    });
  });

  // 9. Import Checkpoints & Recovery
  app.get('/api/historical-db/admin/expansion/checkpoints', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const [cpRes, jobsRes] = await Promise.all([
      supabase.from('import_checkpoints').select('*').order('created_at', { ascending: false }).limit(100),
      supabase.from('import_jobs').select('*').order('started_at', { ascending: false }).limit(50),
    ]);

    if (cpRes.error && isMissingTableOrColumn(cpRes.error)) {
      return res.json({ checkpoints: [], jobs: jobsRes.data || [], schemaReady: false });
    }

    const jobs = (jobsRes.data || []).map((j: Record<string, unknown>) => ({
      ...j,
      workerActive: activeJobWorkers.has(String(j.id)),
      recoverable: ['paused', 'failed', 'partial'].includes(String(j.status))
        || (String(j.status) === 'running' && !activeJobWorkers.has(String(j.id))),
    }));

    return res.json({
      checkpoints: cpRes.data || [],
      jobs,
      schemaReady: true,
    });
  });

  app.post('/api/historical-db/admin/expansion/checkpoints/:jobId/recover', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.jobId)) return res.status(400).json({ error: 'Invalid job id.' });
    const { supabase, user } = ctx;

    const jobId = String(req.params.jobId);
    if (activeJobWorkers.has(jobId)) {
      return res.status(409).json({ error: 'A background worker is already actively running this job.' });
    }

    const { data: job } = await supabase.from('import_jobs').select('*').eq('id', jobId).maybeSingle();
    if (!job) return res.status(404).json({ error: 'Import job not found.' });

    const providerKey = String(job.provider_key || '');
    const qp = (job.query_params || {}) as Record<string, unknown>;
    if (!providerKey || typeof qp.queryTerm !== 'string') {
      return res.status(400).json({ error: 'Job lacks resumable query parameters (manual CSV/JSON uploads are recovered by re-uploading).' });
    }

    const perm = await checkSourceAuthorization(supabase, providerKey);
    if (!perm.allowed) {
      return res.status(403).json({ error: perm.reason || 'Source license is not authorized.' });
    }

    // Consult latest checkpoint if present
    const cpRes = await supabase
      .from('import_checkpoints')
      .select('*')
      .eq('job_id', jobId)
      .order('checkpoint_seq', { ascending: false })
      .limit(1)
      .maybeSingle();

    const lastCp = cpRes.data;
    const resumePage = lastCp
      ? (lastCp.status === 'committed' ? Number(lastCp.page_number || 1) + 1 : Number(lastCp.page_number || 1))
      : Math.max(1, Number(job.current_page || 1));
    const maxPages = Math.max(resumePage, Number(job.max_pages || 3));
    const cursorToken = (lastCp?.cursor_token as string | null) ?? (job.next_cursor as string | null) ?? null;

    await supabase
      .from('import_jobs')
      .update({
        status: 'running',
        pause_requested: false,
        current_page: resumePage,
        max_pages: maxPages,
        next_cursor: cursorToken,
        retry_count: Number(job.retry_count || 0) + 1,
        error_message: null,
        completed_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', jobId);

    if (!cpRes.error) {
      await supabase.from('import_checkpoints').insert({
        job_id: jobId,
        checkpoint_seq: Number(lastCp?.checkpoint_seq || 0) + 1,
        page_number: resumePage,
        cursor_token: cursorToken,
        status: 'recovered',
        error_summary: `Recovered at page ${resumePage} by ${user.email || user.uid}`,
      });
    }

    const connDeps = buildConnectorDeps();
    setImmediate(() => {
      void runConnectorWorker(
        supabase,
        jobId,
        {
          providerKey,
          queryTerm: String(qp.queryTerm),
          startPage: resumePage,
          maxPages,
          initialCursor: cursorToken,
          sourceCategory: (qp.sourceCategory as WorldwideSourceCategory | null) || null,
          collectionId: (job.collection_id as string | null) || null,
          userId: user.uid,
        },
        connDeps
      );
    });

    await deps.writeAuditLog(supabase, user, 'recover_import_job', 'import_jobs', jobId, {
      resumePage,
      providerKey,
    });

    return res.json({
      ok: true,
      resumePage,
      message: `Recovered import job "${job.source_name}" starting at page ${resumePage}.`,
    });
  });

  // 10. Database Performance Monitoring (real measured query timings & API latency)
  async function measureLivePerformance(supabase: SupabaseClient) {
    const t0 = Date.now();
    const colHead = await supabase.from('historical_collections').select('id', { count: 'exact', head: true });
    const pingMs = Math.max(1, Date.now() - t0);

    const t1 = Date.now();
    const recHead = await supabase.from('historical_records').select('id', { count: 'exact', head: true });
    const countScanMs = Math.max(1, Date.now() - t1);

    const t2 = Date.now();
    await supabase
      .from('historical_records')
      .select('id, full_name, birth_year')
      .eq('is_public', true)
      .eq('surname_soundex', 'S530')
      .limit(20);
    const indexedSearchMs = Math.max(1, Date.now() - t2);

    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const since30d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const [g24, g30, activeJobsRes] = await Promise.all([
      supabase.from('historical_records').select('id', { count: 'exact', head: true }).gte('created_at', since24h),
      supabase.from('historical_records').select('id', { count: 'exact', head: true }).gte('created_at', since30d),
      supabase.from('import_jobs').select('id', { count: 'exact', head: true }).eq('status', 'running'),
    ]);

    const apiStats = deps.latencyTracker ? deps.latencyTracker.getStats() : null;
    return {
      measuredAt: new Date().toISOString(),
      pingMs,
      countScanMs,
      indexedSearchMs,
      totalRecords: recHead.count ?? 0,
      totalCollections: colHead.count ?? 0,
      addedLast24h: g24.count ?? 0,
      addedLast30d: g30.count ?? 0,
      activeJobs: activeJobsRes.count ?? 0,
      apiLatency: apiStats,
    };
  }

  app.get('/api/historical-db/admin/expansion/performance', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [live, snapshotsRes] = await Promise.all([
        measureLivePerformance(supabase),
        supabase.from('db_performance_snapshots').select('*').order('created_at', { ascending: false }).limit(24),
      ]);

      return res.json({
        live,
        snapshots: snapshotsRes.error ? [] : (snapshotsRes.data || []),
        schemaReady: !isMissingTableOrColumn(snapshotsRes.error),
      });
    } catch {
      return res.status(500).json({ error: 'Failed to collect live database performance metrics.' });
    }
  });

  app.post('/api/historical-db/admin/expansion/performance/benchmark', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    try {
      const live = await measureLivePerformance(supabase);
      const { data, error } = await supabase
        .from('db_performance_snapshots')
        .insert({
          ping_ms: live.pingMs,
          count_scan_ms: live.countScanMs,
          indexed_search_ms: live.indexedSearchMs,
          avg_api_latency_ms: live.apiLatency?.avgLatencyMs ?? null,
          p95_api_latency_ms: live.apiLatency?.p95LatencyMs ?? null,
          api_error_rate_pct: live.apiLatency?.errorRatePct ?? null,
          total_records: live.totalRecords,
          total_collections: live.totalCollections,
          active_jobs: live.activeJobs,
          notes: deps.cleanNullableStr(req.body?.notes, 200),
          captured_by: user.email || user.uid,
        })
        .select('*')
        .single();

      if (error && isMissingTableOrColumn(error)) {
        return res.json({ live, snapshot: null, message: 'Live benchmark measured (apply migration 010 to persist historical trend snapshots).' });
      }
      if (error) return res.status(500).json({ error: 'Failed to save performance benchmark snapshot.' });

      await deps.writeAuditLog(supabase, user, 'benchmark_db_performance', 'db_performance_snapshots', data.id, {
        pingMs: live.pingMs,
        indexedSearchMs: live.indexedSearchMs,
      });

      return res.status(201).json({ live, snapshot: data });
    } catch {
      return res.status(500).json({ error: 'Performance benchmark failed.' });
    }
  });

  // 11. Storage & Backup Monitoring
  app.get('/api/historical-db/admin/expansion/backups/monitor', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [
        recCount,
        colCount,
        repoCount,
        citeCount,
        mediaRes,
        jobsCount,
        logsRes,
      ] = await Promise.all([
        supabase.from('historical_records').select('id', { count: 'exact', head: true }),
        supabase.from('historical_collections').select('id', { count: 'exact', head: true }),
        supabase.from('archive_repositories').select('id', { count: 'exact', head: true }),
        supabase.from('source_citations').select('id', { count: 'exact', head: true }),
        supabase.from('historical_media').select('file_size_bytes').limit(2000),
        supabase.from('import_jobs').select('id', { count: 'exact', head: true }),
        supabase.from('backup_snapshots_log').select('*').order('created_at', { ascending: false }).limit(25),
      ]);

      const mediaRows = (mediaRes.data || []) as Array<{ file_size_bytes?: number | null }>;
      const mediaBytes = mediaRows.reduce((sum, r) => sum + Number(r.file_size_bytes || 0), 0);
      // Conservative estimate of structured database JSON/row footprint (~1.4 KB/record + ~0.5 KB/citation)
      const estimatedStructuredBytes =
        (recCount.count ?? 0) * 1400
        + (citeCount.count ?? 0) * 500
        + (colCount.count ?? 0) * 900
        + (jobsCount.count ?? 0) * 600;
      const totalEstimatedBytes = mediaBytes + estimatedStructuredBytes;

      const logs = logsRes.error ? [] : (logsRes.data || []);
      const lastExport = logs.find((l: { operation?: string }) => l.operation === 'export') || null;
      const lastVerified = logs.find((l: { verified?: boolean }) => Boolean(l.verified)) || null;
      const daysSinceLastBackup = lastExport?.created_at
        ? Math.floor((Date.now() - new Date(String(lastExport.created_at)).getTime()) / (24 * 60 * 60 * 1000))
        : null;

      return res.json({
        schemaReady: !isMissingTableOrColumn(logsRes.error),
        storage: {
          mediaBytes,
          estimatedStructuredBytes,
          totalEstimatedBytes,
          counts: {
            records: recCount.count ?? 0,
            collections: colCount.count ?? 0,
            repositories: repoCount.count ?? 0,
            citations: citeCount.count ?? 0,
            mediaFiles: mediaRows.length,
            importJobs: jobsCount.count ?? 0,
          },
        },
        backupHealth: {
          daysSinceLastBackup,
          backupOverdue: daysSinceLastBackup === null || daysSinceLastBackup >= 7,
          lastExportAt: lastExport?.created_at || null,
          lastVerifiedAt: lastVerified?.created_at || null,
          lastChecksum: lastExport?.sha256_checksum || null,
        },
        logs,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to inspect storage and backup status.' });
    }
  });

  app.post('/api/historical-db/admin/expansion/backups/verify-live', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    try {
      const [recRes, colRes, leakedLivingRes] = await Promise.all([
        supabase.from('historical_records').select('id', { count: 'exact', head: true }),
        supabase.from('historical_collections').select('id', { count: 'exact', head: true }),
        supabase
          .from('historical_records')
          .select('id', { count: 'exact', head: true })
          .eq('is_living', true)
          .eq('is_public', true),
      ]);

      const recordCount = recRes.count ?? 0;
      const collectionCount = colRes.count ?? 0;
      const livingExposureCount = leakedLivingRes.count ?? 0;
      const verified = livingExposureCount === 0 && !recRes.error && !colRes.error;
      const digest = crypto
        .createHash('sha256')
        .update(`${recordCount}:${collectionCount}:${livingExposureCount}:${new Date().toISOString().slice(0, 13)}`)
        .digest('hex');

      const logRes = await supabase
        .from('backup_snapshots_log')
        .insert({
          operation: 'integrity_check',
          record_count: recordCount,
          collection_count: collectionCount,
          sha256_checksum: digest,
          verified,
          performed_by: user.email || user.uid,
          notes: verified
            ? `Live archive integrity verified (${recordCount} records, 0 living exposures).`
            : `Integrity warning: ${livingExposureCount} living record(s) still marked public.`,
        })
        .select('*')
        .maybeSingle();

      await deps.writeAuditLog(supabase, user, 'verify_archive_integrity', 'backup_snapshots_log', logRes.data?.id || null, {
        recordCount,
        collectionCount,
        livingExposureCount,
        verified,
      });

      return res.json({
        verified,
        recordCount,
        collectionCount,
        livingExposureCount,
        digest,
        log: logRes.data || null,
        message: verified
          ? `Integrity check passed (${recordCount.toLocaleString()} records across ${collectionCount} collections, 0 living-person leaks).`
          : `Integrity check flagged ${livingExposureCount} living record(s) marked public. Run Living-Person Protection maintenance.`,
      });
    } catch {
      return res.status(500).json({ error: 'Live integrity verification failed.' });
    }
  });
}
