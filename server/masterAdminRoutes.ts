import crypto from 'node:crypto';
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
import { validateCustomConnectorConfig } from './sourceConnectorRoutes.ts';

interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string | null;
}

export interface MasterAdminRouteDeps {
  getSupabaseClient: () => SupabaseClient | null;
  requireAdmin: (
    req: Request,
    res: Response
  ) => Promise<{ supabase: SupabaseClient; user: VerifiedUser } | null>;
  writeAuditLog: (
    supabase: SupabaseClient,
    user: VerifiedUser,
    action: string,
    entityType: string,
    entityId: string | null,
    metadata?: Record<string, unknown>
  ) => Promise<void>;
  isUuid: (val: string) => boolean;
  isMissingColumnError: (err?: { code?: string; message?: string } | null) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanSafeUrl: (val: unknown) => string | null;
}

const ALLOWED_MODULE_TYPES = new Set([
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
  'repository',
  'citation',
]);

const VALID_ACCESS_METHODS = new Set([
  'public_api',
  'government_api',
  'open_dataset',
  'bulk_download',
]);

function isMissingTableError(err: unknown): boolean {
  const e = err as { code?: string; message?: string } | null;
  if (!e) return false;
  const msg = String(e.message || '').toLowerCase();
  return (
    e.code === '42P01' ||
    e.code === 'PGRST205' ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

/**
 * Neutralize spreadsheet formula injection in exported CSV cells (CWE-1236).
 */
export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/**
 * Validate outbound external archive URLs (blocks non-HTTPS/HTTP, credentials, localhost, private IPs).
 */
export function validateConnectorUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: 'Base URL is required.' };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid absolute URL (e.g., https://archive.example.org).' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { ok: false, error: 'Only http:// and https:// URLs are allowed.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded credentials are not permitted in connector URLs.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    return { ok: false, error: 'Private, loopback, or metadata addresses are not permitted.' };
  }
  return { ok: true, url: parsed.toString() };
}

/**
 * Validate a backup JSON payload for non-destructive restore.
 */
export function validateBackupSnapshot(payload: unknown): {
  ok: boolean;
  error?: string;
  counts?: Record<string, number>;
  tables?: {
    repositories: Array<Record<string, unknown>>;
    collections: Array<Record<string, unknown>>;
    records: Array<Record<string, unknown>>;
    citations: Array<Record<string, unknown>>;
    apiIntegrations: Array<Record<string, unknown>>;
  };
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Backup payload must be a JSON object.' };
  }
  const obj = payload as Record<string, unknown>;
  const asArr = (val: unknown): Array<Record<string, unknown>> =>
    Array.isArray(val)
      ? val.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      : [];

  const repositories = asArr(obj.repositories);
  const collections = asArr(obj.collections);
  const records = asArr(obj.records);
  const citations = asArr(obj.citations);
  const apiIntegrations = asArr(obj.apiIntegrations);

  const totalRows =
    repositories.length + collections.length + records.length + citations.length + apiIntegrations.length;
  if (totalRows === 0) {
    return { ok: false, error: 'Backup file contains no recognized tables with rows to restore.' };
  }
  if (records.length > 5000 || citations.length > 5000 || repositories.length > 1000 || collections.length > 1000) {
    return { ok: false, error: 'Backup exceeds safe single-request restore limits (max 5,000 records per batch).' };
  }

  return {
    ok: true,
    counts: {
      repositories: repositories.length,
      collections: collections.length,
      records: records.length,
      citations: citations.length,
      apiIntegrations: apiIntegrations.length,
    },
    tables: { repositories, collections, records, citations, apiIntegrations },
  };
}

function splitFullName(fullName: string): {
  firstName: string | null;
  middleName: string | null;
  surname: string | null;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, middleName: null, surname: null };
  if (parts.length === 1) return { firstName: parts[0], middleName: null, surname: null };
  if (parts.length === 2) return { firstName: parts[0], middleName: null, surname: parts[1] };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    surname: parts[parts.length - 1],
  };
}

async function safeCount(
  supabase: SupabaseClient,
  table: string,
  apply?: (q: any) => any
): Promise<{ count: number; missing: boolean }> {
  try {
    let q = supabase.from(table).select('*', { count: 'exact', head: true });
    if (apply) q = apply(q);
    const { count, error } = await q;
    if (error) {
      return { count: 0, missing: isMissingTableError(error) };
    }
    return { count: count ?? 0, missing: false };
  } catch {
    return { count: 0, missing: true };
  }
}

export function registerMasterAdminRoutes(app: Express, deps: MasterAdminRouteDeps): void {
  const {
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  } = deps;

  // 1. Master Database Administration Dashboard Summary
  app.get('/api/historical-db/admin/dashboard', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [
        totalRecordsRes,
        publicRecordsRes,
        livingRecordsRes,
        privateRecordsRes,
        collectionsCountRes,
        repositoriesCountRes,
        mediaRowsRes,
        pendingContribRes,
        totalContribRes,
        pendingDupRes,
        totalDupRes,
        failedJobsCountRes,
        runningJobsCountRes,
        integrationsRes,
        recentJobsRes,
        auditLogsRes,
        recordsSampleRes,
        peopleRecordsRes,
        backupLogsRes,
      ] = await Promise.all([
        safeCount(supabase, 'historical_records'),
        safeCount(supabase, 'historical_records', (q) => q.eq('is_public', true).eq('is_private', false)),
        safeCount(supabase, 'historical_records', (q) => q.eq('is_living', true)),
        safeCount(supabase, 'historical_records', (q) => q.eq('is_private', true)),
        safeCount(supabase, 'historical_collections'),
        safeCount(supabase, 'archive_repositories'),
        supabase.from('historical_media').select('file_size_bytes, document_category, mime_type').limit(5000),
        safeCount(supabase, 'historical_contributions', (q) => q.eq('status', 'pending')),
        safeCount(supabase, 'historical_contributions'),
        safeCount(supabase, 'record_duplicates', (q) => q.eq('status', 'pending')),
        safeCount(supabase, 'record_duplicates'),
        safeCount(supabase, 'import_jobs', (q) => q.eq('status', 'failed')),
        safeCount(supabase, 'import_jobs', (q) => q.in('status', ['running', 'queued'])),
        supabase.from('api_integrations').select('*').order('display_name', { ascending: true }),
        supabase.from('import_jobs').select('*').order('started_at', { ascending: false }).limit(20),
        supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50),
        supabase
          .from('historical_records')
          .select('country, modern_country, module_type, license_note, is_public')
          .limit(10000),
        safeCount(supabase, 'historical_ancestors'),
        supabase.from('backup_snapshots_log').select('*').order('created_at', { ascending: false }).limit(15),
      ]);

      // Records by country & category (computed from real rows)
      const countryCounts = new Map<string, number>();
      const categoryCounts = new Map<string, number>();
      let missingLicenseCount = 0;
      const sampleRows = (recordsSampleRes.data || []) as Array<Record<string, unknown>>;
      for (const row of sampleRows) {
        const rawCountry = String(row.modern_country || row.country || 'Unspecified').trim() || 'Unspecified';
        countryCounts.set(rawCountry, (countryCounts.get(rawCountry) || 0) + 1);
        const mod = String(row.module_type || 'other').trim() || 'other';
        categoryCounts.set(mod, (categoryCounts.get(mod) || 0) + 1);
        if (!row.license_note || !String(row.license_note).trim()) {
          missingLicenseCount++;
        }
      }

      const recordsByCountry = Array.from(countryCounts.entries())
        .map(([country, count]) => ({ country, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 20);

      const recordsByCategory = Array.from(categoryCounts.entries())
        .map(([category, count]) => ({ category, count }))
        .sort((a, b) => b.count - a.count);

      // Imported documents & storage bytes
      let importedDocuments = 0;
      let totalStorageBytes = 0;
      if (!mediaRowsRes.error && Array.isArray(mediaRowsRes.data)) {
        importedDocuments = mediaRowsRes.data.length;
        for (const m of mediaRowsRes.data as Array<{ file_size_bytes?: number | null }>) {
          if (typeof m.file_size_bytes === 'number' && Number.isFinite(m.file_size_bytes)) {
            totalStorageBytes += m.file_size_bytes;
          }
        }
      }

      // Source connector statuses (never expose env var values — only boolean configured flag)
      const integrations = (integrationsRes.data || []) as Array<Record<string, unknown>>;
      const sourceStatuses = integrations.map((item) => {
        const envName = typeof item.auth_env_var === 'string' && item.auth_env_var.trim()
          ? item.auth_env_var.trim()
          : null;
        const keyConfigured = envName ? Boolean((process.env[envName] || '').trim()) : true;
        const enabled = item.enabled !== false;
        const rawStatus = String(item.connection_status || item.last_status || '').toLowerCase().trim();
        const explicitlyConnected =
          /(^|\b)(connected|ok|healthy|verified|success|succeeded|synced)(\b|$)/.test(rawStatus) &&
          !rawStatus.includes('error') &&
          !rawStatus.includes('fail') &&
          !rawStatus.includes('untested');
        let health: 'connected' | 'untested' | 'requires_key' | 'disabled' | 'error' = 'untested';
        if (!enabled) health = 'disabled';
        else if (!keyConfigured) health = 'requires_key';
        else if (rawStatus.includes('error') || rawStatus.includes('fail')) health = 'error';
        else if (explicitlyConnected) health = 'connected';

        return {
          providerKey: String(item.provider_key || ''),
          displayName: String(item.display_name || item.provider_key || ''),
          baseUrl: String(item.base_url || ''),
          documentationUrl: item.documentation_url ? String(item.documentation_url) : null,
          country: item.country ? String(item.country) : null,
          region: item.region ? String(item.region) : null,
          accessMethod: item.access_method ? String(item.access_method) : 'public_api',
          authEnvVar: envName,
          keyConfigured,
          enabled,
          health,
          lastSyncedAt: item.last_synced_at ? String(item.last_synced_at) : null,
          lastStatus: item.last_status ? String(item.last_status) : null,
          recordsImported: typeof item.records_imported === 'number' ? item.records_imported : 0,
          termsAndLicensing: item.terms_and_licensing ? String(item.terms_and_licensing) : null,
          isCustom: Boolean(item.is_custom),
          notes: item.notes ? String(item.notes) : null,
        };
      });

      const connectedSourcesCount = sourceStatuses.filter((s) => s.health === 'connected').length;
      const untestedSourcesCount = sourceStatuses.filter((s) => s.health === 'untested').length;
      const erroredSourcesCount = sourceStatuses.filter((s) => s.health === 'error').length;

      const missingTables: string[] = [];
      if (totalRecordsRes.missing) missingTables.push('historical_records');
      if (collectionsCountRes.missing) missingTables.push('historical_collections');
      if (repositoriesCountRes.missing) missingTables.push('archive_repositories');
      if (pendingContribRes.missing) missingTables.push('historical_contributions');
      if (pendingDupRes.missing) missingTables.push('record_duplicates');
      if (failedJobsCountRes.missing) missingTables.push('import_jobs');
      if (peopleRecordsRes.missing) missingTables.push('historical_ancestors');
      if (integrationsRes.error && isMissingTableError(integrationsRes.error)) missingTables.push('api_integrations');
      if (auditLogsRes.error && isMissingTableError(auditLogsRes.error)) missingTables.push('audit_logs');
      if (backupLogsRes.error && isMissingTableError(backupLogsRes.error)) missingTables.push('backup_snapshots_log');

      const backupHistory = (!backupLogsRes.error && Array.isArray(backupLogsRes.data) ? backupLogsRes.data : []) as Array<
        Record<string, unknown>
      >;
      const lastSuccessfulBackupEntry =
        backupHistory.find(
          (b) => b.verified === true && String(b.operation || '') === 'export'
        ) ||
        backupHistory.find(
          (b) => b.verified === true && ['restore_executed', 'integrity_check'].includes(String(b.operation || ''))
        ) ||
        null;
      const lastSuccessfulBackup = lastSuccessfulBackupEntry?.created_at
        ? String(lastSuccessfulBackupEntry.created_at)
        : null;

      return res.json({
        generatedAt: new Date().toISOString(),
        metrics: {
          totalRecords: totalRecordsRes.count,
          totalPeopleRecords: peopleRecordsRes.count,
          publicRecords: publicRecordsRes.count,
          livingProtectedCount: livingRecordsRes.count,
          privateRecords: privateRecordsRes.count,
          collectionsCount: collectionsCountRes.count,
          repositoriesCount: repositoriesCountRes.count,
          totalConnectedSources: connectedSourcesCount,
          untestedSources: untestedSourcesCount,
          totalConfiguredSources: sourceStatuses.length,
          erroredSources: erroredSourcesCount,
          importedDocuments,
          totalStorageBytes,
          pendingContributions: pendingContribRes.count,
          totalContributions: totalContribRes.count,
          contributionsSchemaMissing: pendingContribRes.missing,
          pendingDuplicates: pendingDupRes.count,
          totalDuplicates: totalDupRes.count,
          failedImports: failedJobsCountRes.count,
          activeImports: runningJobsCountRes.count,
          missingLicenseCount,
          aggregationTruncated: sampleRows.length >= 10000,
          missingTables,
          lastSuccessfulBackup,
        },
        recordsByCountry,
        recordsByCategory,
        sourceStatuses,
        recentJobs: recentJobsRes.data || [],
        recentActivity: auditLogsRes.data || [],
        backupHistory,
      });
    } catch (err) {
      console.error('Master admin dashboard error:', err);
      return res.status(500).json({ error: 'Failed to load master administrator dashboard.' });
    }
  });

  // 2. Edit Source Connector Metadata & License (never stores raw API secrets)
  app.patch('/api/historical-db/admin/sources/:providerKey', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const providerKey = cleanStr(req.params.providerKey, 60).replace(/[^a-z0-9_]/gi, '');
    if (!providerKey) return res.status(400).json({ error: 'Invalid provider key.' });

    const { data: existing, error: fetchErr } = await supabase
      .from('api_integrations')
      .select('*')
      .eq('provider_key', providerKey)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Source connector not found.' });
    }

    const body = req.body || {};
    const updates: Record<string, unknown> = {};

    if (body.displayName !== undefined) {
      const displayName = cleanStr(body.displayName, 160);
      if (!displayName) return res.status(400).json({ error: 'Display name cannot be empty.' });
      updates.display_name = displayName;
    }

    if (body.baseUrl !== undefined) {
      const check = validateConnectorUrl(String(body.baseUrl || ''));
      if (!check.ok) return res.status(400).json({ error: check.error });
      updates.base_url = check.url;
    }

    if (body.documentationUrl !== undefined) {
      const rawDoc = String(body.documentationUrl || '').trim();
      if (!rawDoc) {
        updates.documentation_url = null;
      } else {
        const check = validateConnectorUrl(rawDoc);
        if (!check.ok) return res.status(400).json({ error: `Documentation URL: ${check.error}` });
        updates.documentation_url = check.url;
      }
    }

    if (body.authEnvVar !== undefined) {
      const rawEnv = String(body.authEnvVar || '').trim().toUpperCase();
      if (!rawEnv) {
        updates.auth_env_var = null;
      } else if (!/^[A-Z0-9_]{3,64}$/.test(rawEnv)) {
        return res.status(400).json({
          error: 'Environment variable name must use uppercase letters, digits, and underscores only (never paste API keys).',
        });
      } else {
        updates.auth_env_var = rawEnv;
      }
    }

    if (body.enabled !== undefined) updates.enabled = Boolean(body.enabled);
    if (body.notes !== undefined) updates.notes = cleanNullableStr(body.notes, 800);
    if (body.country !== undefined) updates.country = cleanNullableStr(body.country, 100);
    if (body.region !== undefined) updates.region = cleanNullableStr(body.region, 100);
    if (body.termsAndLicensing !== undefined) {
      updates.terms_and_licensing = cleanNullableStr(body.termsAndLicensing, 500);
    }
    if (body.accessMethod !== undefined && VALID_ACCESS_METHODS.has(String(body.accessMethod))) {
      updates.access_method = String(body.accessMethod);
    }
    if (body.syncEnabled !== undefined) {
      updates.sync_enabled = Boolean(body.syncEnabled);
    }
    if (body.customConnectorConfig !== undefined) {
      if (body.customConnectorConfig === null) {
        updates.custom_connector_config = null;
      } else {
        const cfgCheck = validateCustomConnectorConfig(body.customConnectorConfig, cleanStr);
        if (!cfgCheck.ok) return res.status(400).json({ error: cfgCheck.error });
        updates.custom_connector_config = cfgCheck.config;
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No valid fields provided to update.' });
    }

    let updateRes = await supabase
      .from('api_integrations')
      .update(updates)
      .eq('provider_key', providerKey)
      .select('*')
      .single();

    if (updateRes.error && isMissingColumnError(updateRes.error)) {
      const fallback = { ...updates };
      delete fallback.custom_connector_config;
      delete fallback.sync_enabled;
      delete fallback.documentation_url;
      delete fallback.country;
      delete fallback.region;
      delete fallback.terms_and_licensing;
      delete fallback.access_method;
      updateRes = await supabase
        .from('api_integrations')
        .update(fallback)
        .eq('provider_key', providerKey)
        .select('*')
        .single();
    }

    if (updateRes.error) {
      return res.status(500).json({ error: 'Failed to update source connector.' });
    }

    await writeAuditLog(supabase, user, 'update_source_connector', 'api_integrations', providerKey, {
      fields: Object.keys(updates),
    });

    return res.json({ source: updateRes.data });
  });

  // 3. Admin Searchable Record Listing (for correcting inaccurate records)
  app.get('/api/historical-db/admin/records', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    const q = cleanStr(req.query.q, 120);
    const moduleType = cleanStr(req.query.moduleType, 40);
    const country = cleanStr(req.query.country, 80);
    const missingLicenseOnly = req.query.missingLicense === 'true';
    const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    try {
      let query = supabase
        .from('historical_records')
        .select(
          'id, module_type, full_name, first_name, middle_name, surname, maiden_name, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, state_province, county, source_title, source_url, reference_code, license_note, transcript, is_living, is_private, is_public, created_at, updated_at',
          { count: 'exact' }
        )
        .order('updated_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (moduleType && ALLOWED_MODULE_TYPES.has(moduleType)) {
        query = query.eq('module_type', moduleType);
      }
      if (country) {
        query = query.ilike('country', `%${country}%`);
      }
      if (missingLicenseOnly) {
        query = query.or('license_note.is.null,license_note.eq.');
      }
      if (q) {
        // Use safe single-column ilike/textSearch without raw user punctuation in PostgREST .or()
        const safeToken = q.replace(/[%_,()]/g, ' ').trim();
        if (safeToken) {
          query = query.ilike('full_name', `%${safeToken}%`);
        }
      }

      const { data, count, error } = await query;
      if (error) {
        return res.status(500).json({ error: 'Failed to load historical records for editing.' });
      }
      return res.json({
        records: data || [],
        total: count ?? 0,
        limit,
        offset,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to load historical records.' });
    }
  });

  // 4. Correct / Update Inaccurate Historical Record
  app.patch('/api/historical-db/admin/records/:id', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record ID.' });

    const { data: existing, error: fetchErr } = await supabase
      .from('historical_records')
      .select('*')
      .eq('id', req.params.id)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Record not found.' });
    }

    const body = req.body || {};
    const fullName = cleanStr(body.fullName ?? existing.full_name, 160);
    if (!fullName) return res.status(400).json({ error: 'Full name is required.' });

    const rawModule = cleanStr(body.moduleType ?? existing.module_type, 40);
    const moduleType = ALLOWED_MODULE_TYPES.has(rawModule) ? rawModule : existing.module_type;

    const split = splitFullName(fullName);
    const firstName = cleanNullableStr(body.firstName !== undefined ? body.firstName : existing.first_name, 80) || split.firstName;
    const middleName = cleanNullableStr(body.middleName !== undefined ? body.middleName : existing.middle_name, 80) || split.middleName;
    const surname = cleanNullableStr(body.surname !== undefined ? body.surname : existing.surname, 80) || split.surname;
    const maidenName = cleanNullableStr(body.maidenName !== undefined ? body.maidenName : existing.maiden_name, 80);

    const birthDate = cleanNullableStr(body.birthDate !== undefined ? body.birthDate : existing.birth_date, 50);
    const deathDate = cleanNullableStr(body.deathDate !== undefined ? body.deathDate : existing.death_date, 50);
    const eventDate = cleanNullableStr(body.eventDate !== undefined ? body.eventDate : existing.event_date, 50);
    const birthYear = extractYear(birthDate);
    const deathYear = extractYear(deathDate);
    const eventYear = extractYear(eventDate) || birthYear || deathYear;

    const birthPlace = cleanNullableStr(body.birthPlace !== undefined ? body.birthPlace : existing.birth_place, 160);
    const deathPlace = cleanNullableStr(body.deathPlace !== undefined ? body.deathPlace : existing.death_place, 160);
    const eventLocation = cleanNullableStr(body.eventLocation !== undefined ? body.eventLocation : existing.event_location, 160);
    const country = cleanNullableStr(body.country !== undefined ? body.country : existing.country, 100);
    const stateProvince = cleanNullableStr(body.stateProvince !== undefined ? body.stateProvince : existing.state_province, 100);
    const county = cleanNullableStr(body.county !== undefined ? body.county : existing.county, 100);

    const sourceTitle = cleanNullableStr(body.sourceTitle !== undefined ? body.sourceTitle : existing.source_title, 200);
    const sourceUrl = cleanSafeUrl(body.sourceUrl !== undefined ? body.sourceUrl : existing.source_url);
    const referenceCode = cleanNullableStr(body.referenceCode !== undefined ? body.referenceCode : existing.reference_code, 120);
    const licenseNote = cleanNullableStr(body.licenseNote !== undefined ? body.licenseNote : existing.license_note, 300);
    const transcript = cleanNullableStr(body.transcript !== undefined ? body.transcript : existing.transcript, 10000);

    const isLivingDetected = isLikelyLiving({ birthDate, deathDate });
    const isLiving = body.isLiving !== undefined ? Boolean(body.isLiving) : isLivingDetected;
    const isPrivate = body.isPrivate !== undefined ? Boolean(body.isPrivate) : Boolean(existing.is_private);
    // Safety invariant: living or private records cannot be forced public
    const requestedPublic = body.isPublic !== undefined ? Boolean(body.isPublic) : Boolean(existing.is_public);
    const isPublic = requestedPublic && !isLiving && !isPrivate;

    const dedupeHash = computeRecordDedupeHash({
      moduleType,
      fullName,
      birthYear,
      eventYear,
      location: eventLocation,
      referenceCode,
      sourceUrl,
    });

    const updatePayload: Record<string, unknown> = {
      module_type: moduleType,
      full_name: fullName,
      first_name: firstName,
      middle_name: middleName,
      surname,
      maiden_name: maidenName,
      name_variants: expandNameVariants(firstName, middleName, surname, maidenName),
      normalized_name: normalizeText(fullName),
      first_name_soundex: soundex(firstName),
      surname_soundex: soundex(surname || maidenName),
      birth_date: birthDate,
      birth_year: birthYear,
      birth_place: birthPlace,
      death_date: deathDate,
      death_year: deathYear,
      death_place: deathPlace,
      event_date: eventDate,
      event_year: eventYear,
      event_location: eventLocation,
      country,
      state_province: stateProvince,
      county,
      source_title: sourceTitle,
      source_url: sourceUrl,
      reference_code: referenceCode,
      license_note: licenseNote,
      transcript,
      dedupe_hash: dedupeHash,
      is_living: isLiving,
      is_private: isPrivate,
      is_public: isPublic,
      updated_at: new Date().toISOString(),
    };

    let updateRes = await supabase
      .from('historical_records')
      .update(updatePayload)
      .eq('id', req.params.id)
      .select('*')
      .single();

    if (updateRes.error && isMissingColumnError(updateRes.error)) {
      const legacy = { ...updatePayload };
      delete legacy.normalized_name;
      delete legacy.license_note;
      updateRes = await supabase
        .from('historical_records')
        .update(legacy)
        .eq('id', req.params.id)
        .select('*')
        .single();
    }

    if (updateRes.error) {
      return res.status(500).json({ error: 'Failed to update historical record.' });
    }

    await writeAuditLog(supabase, user, 'correct_record', 'historical_records', req.params.id, {
      fullName,
      moduleType,
      isPublic,
    });

    return res.json({
      record: updateRes.data,
      livingGuardApplied: requestedPublic && (isLiving || isPrivate),
    });
  });

  // 5. Export Authorized Historical Records (CSV or JSON)
  app.get('/api/historical-db/admin/export', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const format = cleanStr(req.query.format || 'csv', 10).toLowerCase() === 'json' ? 'json' : 'csv';
    const moduleType = cleanStr(req.query.moduleType, 40);
    const country = cleanStr(req.query.country, 80);
    const authorizedOnly = req.query.includePrivate !== 'true';
    const limit = Math.min(Math.max(Number(req.query.limit) || 2000, 1), 5000);

    try {
      let query = supabase
        .from('historical_records')
        .select(
          'id, module_type, full_name, first_name, middle_name, surname, maiden_name, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, state_province, county, source_title, source_url, reference_code, license_note, transcript, is_living, is_private, is_public, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(limit);

      if (authorizedOnly) {
        query = query.eq('is_public', true).eq('is_private', false).eq('is_living', false);
      }
      if (moduleType && ALLOWED_MODULE_TYPES.has(moduleType)) {
        query = query.eq('module_type', moduleType);
      }
      if (country) {
        query = query.ilike('country', `%${country}%`);
      }

      const { data, error } = await query;
      if (error) return res.status(500).json({ error: 'Failed to export historical records.' });
      const rows = (data || []) as Array<Record<string, unknown>>;

      await writeAuditLog(supabase, user, 'export_records', 'historical_records', null, {
        format,
        count: rows.length,
        authorizedOnly,
        moduleType: moduleType || 'all',
        country: country || 'all',
      });

      const dateTag = new Date().toISOString().slice(0, 10);

      if (format === 'json') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="heritage-ledger-authorized-records-${dateTag}.json"`
        );
        return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), count: rows.length, records: rows }, null, 2));
      }

      const columns = [
        'id',
        'module_type',
        'full_name',
        'first_name',
        'middle_name',
        'surname',
        'maiden_name',
        'birth_date',
        'birth_year',
        'birth_place',
        'death_date',
        'death_year',
        'death_place',
        'event_date',
        'event_year',
        'event_location',
        'country',
        'state_province',
        'county',
        'source_title',
        'source_url',
        'reference_code',
        'license_note',
        'transcript',
      ];
      const csvLines = [
        columns.join(','),
        ...rows.map((r) => columns.map((col) => escapeCsvCell(r[col])).join(',')),
      ];

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="heritage-ledger-authorized-records-${dateTag}.csv"`
      );
      return res.send(csvLines.join('\r\n'));
    } catch {
      return res.status(500).json({ error: 'Failed to export historical records.' });
    }
  });

  // 6. Scan Historical Records for Duplicate Candidates (never auto-merges)
  app.post('/api/historical-db/admin/duplicates/scan', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    try {
      const { data, error } = await supabase
        .from('historical_records')
        .select('id, dedupe_hash, full_name, module_type, birth_year, event_year, event_location, source_title')
        .order('created_at', { ascending: true })
        .limit(5000);

      if (error) return res.status(500).json({ error: 'Failed to scan records for duplicates.' });

      const byKey = new Map<string, Array<Record<string, unknown>>>();
      for (const row of (data || []) as Array<Record<string, unknown>>) {
        const key = row.dedupe_hash
          ? `hash:${String(row.dedupe_hash)}`
          : `name:${normalizeText(String(row.full_name || ''))}|${String(row.birth_year || '')}|${normalizeText(String(row.source_title || ''))}`;
        if (!key || key === 'name:||') continue;
        const bucket = byKey.get(key) || [];
        bucket.push(row);
        byKey.set(key, bucket);
      }

      let foundPairs = 0;
      let insertedPairs = 0;

      for (const [key, group] of byKey.entries()) {
        if (group.length < 2) continue;
        const primary = group[0];
        for (let i = 1; i < group.length && insertedPairs < 200; i++) {
          const dup = group[i];
          foundPairs++;
          const reason = key.startsWith('hash:')
            ? 'Identical record fingerprint (dedupe_hash)'
            : 'Matching normalized name, birth year, and source title';
          const { error: upsertErr } = await supabase.from('record_duplicates').upsert(
            {
              primary_record_id: primary.id,
              duplicate_record_id: dup.id,
              dedupe_hash: dup.dedupe_hash ? String(dup.dedupe_hash) : null,
              reason,
              confidence: key.startsWith('hash:') ? 0.96 : 0.85,
              status: 'pending',
            },
            { onConflict: 'primary_record_id,duplicate_record_id', ignoreDuplicates: true }
          );
          if (!upsertErr) insertedPairs++;
        }
      }

      await writeAuditLog(supabase, user, 'scan_duplicates', 'record_duplicates', null, {
        scannedRecords: (data || []).length,
        foundPairs,
        insertedPairs,
      });

      return res.json({
        scannedRecords: (data || []).length,
        foundPairs,
        queuedCandidates: insertedPairs,
      });
    } catch {
      return res.status(500).json({ error: 'Duplicate scan failed.' });
    }
  });

  // 7. Storage Usage & Table Inventory
  app.get('/api/historical-db/admin/storage', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const tableNames = [
        'historical_records',
        'historical_media',
        'historical_collections',
        'archive_repositories',
        'source_citations',
        'import_jobs',
        'record_duplicates',
        'api_integrations',
        'audit_logs',
        'admin_users',
        'historical_contributions',
      ];

      const [tableCountsArr, mediaRes] = await Promise.all([
        Promise.all(
          tableNames.map(async (table) => {
            const resCount = await safeCount(supabase, table);
            return { table, rowCount: resCount.count, missing: resCount.missing };
          })
        ),
        supabase
          .from('historical_media')
          .select(
            'record_id, media_type, document_category, original_filename, mime_type, file_size_bytes, storage_bucket, storage_path, license_type, rights_confirmed'
          )
          .limit(5000),
      ]);

      const mediaRows = (!mediaRes.error && Array.isArray(mediaRes.data) ? mediaRes.data : []) as Array<
        Record<string, unknown>
      >;
      let totalBytes = 0;
      let missingFileCount = 0;
      let unconfirmedRightsCount = 0;
      const byMime = new Map<string, { count: number; bytes: number }>();
      const byCategory = new Map<string, { count: number; bytes: number }>();

      for (const m of mediaRows) {
        const size = typeof m.file_size_bytes === 'number' && Number.isFinite(m.file_size_bytes) ? m.file_size_bytes : 0;
        totalBytes += size;
        if (!m.storage_path) missingFileCount++;
        if (m.rights_confirmed === false) unconfirmedRightsCount++;

        const mime = String(m.mime_type || 'unknown');
        const mimeEntry = byMime.get(mime) || { count: 0, bytes: 0 };
        mimeEntry.count++;
        mimeEntry.bytes += size;
        byMime.set(mime, mimeEntry);

        const cat = String(m.document_category || m.media_type || 'other');
        const catEntry = byCategory.get(cat) || { count: 0, bytes: 0 };
        catEntry.count++;
        catEntry.bytes += size;
        byCategory.set(cat, catEntry);
      }

      const largestFiles = [...mediaRows]
        .sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0))
        .slice(0, 15)
        .map((m) => ({
          recordId: String(m.record_id || ''),
          filename: String(m.original_filename || 'Untitled document'),
          mimeType: String(m.mime_type || 'unknown'),
          category: String(m.document_category || m.media_type || 'other'),
          sizeBytes: Number(m.file_size_bytes || 0),
          bucket: String(m.storage_bucket || 'historical-archives'),
          hasStoragePath: Boolean(m.storage_path),
          rightsConfirmed: Boolean(m.rights_confirmed),
        }));

      return res.json({
        mediaCount: mediaRows.length,
        totalBytes,
        missingStoragePathCount: missingFileCount,
        unconfirmedRightsCount,
        breakdownByMime: Array.from(byMime.entries())
          .map(([mimeType, stats]) => ({ mimeType, ...stats }))
          .sort((a, b) => b.bytes - a.bytes),
        breakdownByCategory: Array.from(byCategory.entries())
          .map(([category, stats]) => ({ category, ...stats }))
          .sort((a, b) => b.bytes - a.bytes),
        largestFiles,
        tables: tableCountsArr,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to load storage usage metrics.' });
    }
  });

  // 8. Source Licenses & Permissions Review
  app.get('/api/historical-db/admin/licenses', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [integrationsRes, collectionsRes, recordsRes, mediaRes] = await Promise.all([
        supabase.from('api_integrations').select('*').order('display_name', { ascending: true }),
        supabase
          .from('historical_collections')
          .select('id, title, category, approval_status, source_name, source_url, is_public, review_notes, created_at')
          .order('created_at', { ascending: false })
          .limit(300),
        supabase.from('historical_records').select('license_note, is_public').limit(10000),
        supabase.from('historical_media').select('license_type, rights_confirmed').limit(5000),
      ]);

      const licenseCounts = new Map<string, number>();
      let missingRecordLicense = 0;
      for (const r of (recordsRes.data || []) as Array<Record<string, unknown>>) {
        const note = String(r.license_note || '').trim();
        if (!note) {
          missingRecordLicense++;
          licenseCounts.set('Unspecified / Needs Review', (licenseCounts.get('Unspecified / Needs Review') || 0) + 1);
        } else {
          licenseCounts.set(note, (licenseCounts.get(note) || 0) + 1);
        }
      }

      const mediaRows = (!mediaRes.error && Array.isArray(mediaRes.data) ? mediaRes.data : []) as Array<
        Record<string, unknown>
      >;
      const unconfirmedMediaRights = mediaRows.filter((m) => m.rights_confirmed === false).length;

      return res.json({
        sources: ((integrationsRes.data || []) as Array<Record<string, unknown>>).map((s) => ({
          providerKey: String(s.provider_key || ''),
          displayName: String(s.display_name || ''),
          baseUrl: String(s.base_url || ''),
          documentationUrl: s.documentation_url ? String(s.documentation_url) : null,
          termsAndLicensing: s.terms_and_licensing ? String(s.terms_and_licensing) : null,
          enabled: s.enabled !== false,
          authEnvVar: s.auth_env_var ? String(s.auth_env_var) : null,
          isCustom: Boolean(s.is_custom),
        })),
        collections: collectionsRes.data || [],
        recordLicenseDistribution: Array.from(licenseCounts.entries())
          .map(([license, count]) => ({ license, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 20),
        missingRecordLicense,
        mediaTotal: mediaRows.length,
        unconfirmedMediaRights,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to load license compliance report.' });
    }
  });

  // 9. Unified Error Logs (failed import jobs, connector errors, rejected/error audit entries)
  app.get('/api/historical-db/admin/errors', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;

    try {
      const [jobsRes, integrationsRes, auditRes] = await Promise.all([
        supabase
          .from('import_jobs')
          .select('id, source_name, source_format, status, error_message, error_details, started_by, started_at, completed_at, skipped_rows')
          .or('status.eq.failed,status.eq.partial,error_message.not.is.null')
          .order('started_at', { ascending: false })
          .limit(60),
        supabase
          .from('api_integrations')
          .select('provider_key, display_name, connection_status, last_status, last_synced_at, enabled')
          .order('display_name', { ascending: true }),
        supabase
          .from('audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
      ]);

      const entries: Array<{
        id: string;
        source: 'import_job' | 'source_connector' | 'audit_log';
        severity: 'error' | 'warning';
        title: string;
        message: string;
        actor: string | null;
        timestamp: string;
        details?: unknown;
      }> = [];

      for (const job of (jobsRes.data || []) as Array<Record<string, unknown>>) {
        entries.push({
          id: `job:${String(job.id)}`,
          source: 'import_job',
          severity: job.status === 'failed' ? 'error' : 'warning',
          title: `Import job (${String(job.source_format || 'unknown')}): ${String(job.source_name || 'Unnamed')}`,
          message: String(job.error_message || `Job finished with status "${String(job.status)}" (${Number(job.skipped_rows || 0)} skipped rows).`),
          actor: job.started_by ? String(job.started_by) : null,
          timestamp: String(job.completed_at || job.started_at || new Date().toISOString()),
          details: job.error_details,
        });
      }

      for (const src of (integrationsRes.data || []) as Array<Record<string, unknown>>) {
        const statusStr = String(src.connection_status || src.last_status || '').toLowerCase();
        if (statusStr.includes('error') || statusStr.includes('fail')) {
          entries.push({
            id: `src:${String(src.provider_key)}`,
            source: 'source_connector',
            severity: 'error',
            title: `Connector error: ${String(src.display_name || src.provider_key)}`,
            message: String(src.last_status || src.connection_status || 'Connector reported a failure.'),
            actor: null,
            timestamp: String(src.last_synced_at || new Date().toISOString()),
          });
        }
      }

      for (const log of (auditRes.data || []) as Array<Record<string, unknown>>) {
        const act = String(log.action || '').toLowerCase();
        const meta = log.metadata && typeof log.metadata === 'object' ? (log.metadata as Record<string, unknown>) : {};
        if (act.includes('fail') || act.includes('error') || act.includes('reject') || meta.error) {
          entries.push({
            id: `audit:${String(log.id)}`,
            source: 'audit_log',
            severity: act.includes('fail') || act.includes('error') ? 'error' : 'warning',
            title: `Admin event: ${String(log.action || 'event')}`,
            message: meta.error ? String(meta.error) : `Entity: ${String(log.entity_type || 'system')}${log.entity_id ? ` (${String(log.entity_id)})` : ''}`,
            actor: log.actor_email ? String(log.actor_email) : log.actor_uid ? String(log.actor_uid) : null,
            timestamp: String(log.created_at || new Date().toISOString()),
            details: meta,
          });
        }
      }

      entries.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      return res.json({
        total: entries.length,
        errorCount: entries.filter((e) => e.severity === 'error').length,
        warningCount: entries.filter((e) => e.severity === 'warning').length,
        entries: entries.slice(0, 100),
      });
    } catch {
      return res.status(500).json({ error: 'Failed to load error logs.' });
    }
  });

  // 10. Non-Destructive Backup Restore (supports dryRun preview first)
  app.post('/api/historical-db/admin/restore', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const dryRun = req.body?.dryRun !== false; // default to safe dry-run preview
    const snapshotCheck = validateBackupSnapshot(req.body?.snapshot);
    if (!snapshotCheck.ok || !snapshotCheck.tables || !snapshotCheck.counts) {
      return res.status(400).json({ error: snapshotCheck.error || 'Invalid backup file.' });
    }

    const { repositories, collections, records, citations, apiIntegrations } = snapshotCheck.tables;

    if (dryRun) {
      const livingSkipped = records.filter((r) =>
        Boolean(r.is_living) || isLikelyLiving({ birthDate: r.birth_date as string | null, deathDate: r.death_date as string | null })
      ).length;
      const serialized = JSON.stringify(req.body?.snapshot || {});
      const checksum = crypto.createHash('sha256').update(serialized).digest('hex');
      await supabase.from('backup_snapshots_log').insert({
        operation: 'restore_dry_run',
        record_count: snapshotCheck.counts.records,
        collection_count: snapshotCheck.counts.collections,
        size_bytes: Buffer.byteLength(serialized, 'utf8'),
        sha256_checksum: checksum,
        verified: true,
        performed_by: user.email || user.uid,
        notes: `Dry-run validated (${livingSkipped} living-person records protected).`,
      });
      return res.json({
        dryRun: true,
        valid: true,
        counts: snapshotCheck.counts,
        livingRecordsProtected: livingSkipped,
        checksum,
        message: 'Backup validated. No changes were written yet — click Confirm Restore to merge records safely by ID.',
      });
    }

    const results: Record<string, { restored: number; skipped: number; error: string | null }> = {
      repositories: { restored: 0, skipped: 0, error: null },
      collections: { restored: 0, skipped: 0, error: null },
      records: { restored: 0, skipped: 0, error: null },
      citations: { restored: 0, skipped: 0, error: null },
      apiIntegrations: { restored: 0, skipped: 0, error: null },
    };

    const pickAllowed = (
      row: Record<string, unknown>,
      allowed: string[]
    ): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const col of allowed) {
        if (row[col] !== undefined) out[col] = row[col];
      }
      return out;
    };

    const REPO_COLS = [
      'id', 'name', 'repository_level', 'country', 'state_province', 'county',
      'city', 'website_url', 'contact_info', 'holdings_summary', 'api_endpoint', 'is_public',
    ];
    const COL_COLS = [
      'id', 'repository_id', 'slug', 'module_type', 'title', 'description', 'category',
      'source_url', 'license_note', 'date_start_year', 'date_end_year',
      'country', 'state_province', 'county', 'world_region', 'historical_period',
      'priority_tier', 'priority_score', 'approval_status', 'is_public', 'protect_living',
    ];
    const REC_COLS = [
      'id', 'collection_id', 'repository_id', 'module_type', 'subtype', 'full_name',
      'first_name', 'middle_name', 'surname', 'maiden_name', 'name_variants',
      'surname_soundex', 'first_name_soundex', 'normalized_name',
      'birth_date', 'birth_year', 'birth_place', 'death_date', 'death_year', 'death_place',
      'event_date', 'event_year', 'event_location', 'country', 'modern_country',
      'state_province', 'county', 'city', 'world_region', 'original_name', 'original_language',
      'calendar_system', 'original_date_text', 'historical_jurisdiction',
      'related_names', 'reference_code', 'source_title', 'source_url', 'source_provider_key',
      'license_note', 'transcript', 'metadata', 'is_living', 'is_private', 'is_public', 'dedupe_hash',
    ];
    const CITE_COLS = [
      'id', 'record_id', 'collection_id', 'repository_id', 'citation_text',
      'source_title', 'source_url', 'reference_code', 'confidence', 'page_or_item', 'accessed_at',
    ];

    const chunkUpsert = async (
      table: string,
      rows: Array<Record<string, unknown>>,
      conflictCol: string,
      key: keyof typeof results
    ) => {
      if (rows.length === 0) return;
      const chunkSize = 100;
      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        const { error } = await supabase.from(table).upsert(chunk, { onConflict: conflictCol });
        if (error) {
          console.error(`Backup restore error on ${table}:`, error.message);
          results[key].error = `Failed to restore ${chunk.length} row(s) in ${table}. Verify schema migrations and column constraints.`;
          results[key].skipped += chunk.length;
        } else {
          results[key].restored += chunk.length;
        }
      }
    };

    const safeRepositories = repositories
      .map((r) => {
        const out = pickAllowed(r, REPO_COLS);
        if (out.website_url !== undefined) out.website_url = cleanSafeUrl(out.website_url);
        if (out.api_endpoint !== undefined) out.api_endpoint = cleanSafeUrl(out.api_endpoint);
        return out;
      })
      .filter((r) => typeof r.id === 'string' && typeof r.name === 'string' && r.name.trim());

    const safeCollections = collections
      .map((c) => {
        const out = pickAllowed(c, COL_COLS);
        if (out.source_url !== undefined) out.source_url = cleanSafeUrl(out.source_url);
        return out;
      })
      .filter((c) => typeof c.id === 'string' && typeof c.title === 'string' && c.title.trim());

    // Explicit allowlist + living-person safety invariant on restored records
    const safeRecords = records
      .map((r) => {
        const copy = pickAllowed(r, REC_COLS);
        if (copy.source_url !== undefined) copy.source_url = cleanSafeUrl(copy.source_url);
        const likelyLiving = isLikelyLiving({
          birthDate: copy.birth_date as string | null,
          deathDate: copy.death_date as string | null,
        });
        if (likelyLiving) {
          copy.is_living = true;
          copy.is_public = false;
        }
        return copy;
      })
      .filter((r) => typeof r.id === 'string' && typeof r.full_name === 'string' && r.full_name.trim());

    const safeCitations = citations
      .map((c) => {
        const out = pickAllowed(c, CITE_COLS);
        if (out.source_url !== undefined) out.source_url = cleanSafeUrl(out.source_url);
        return out;
      })
      .filter((c) => typeof c.id === 'string' && typeof c.citation_text === 'string');

    // Only allow safe metadata keys on api_integrations (never credentials)
    const safeIntegrations = apiIntegrations
      .filter((s) => typeof s.provider_key === 'string' && s.provider_key.trim())
      .map((s) => ({
        provider_key: cleanStr(s.provider_key, 60),
        display_name: cleanStr(s.display_name, 160),
        base_url: cleanStr(s.base_url, 400),
        auth_env_var: s.auth_env_var ? cleanStr(s.auth_env_var, 64).toUpperCase() : null,
        enabled: s.enabled !== false,
        notes: cleanNullableStr(s.notes, 800),
      }))
      .filter((s) => {
        const u = validateConnectorUrl(s.base_url);
        return Boolean(s.provider_key && s.display_name && u.ok);
      });

    await chunkUpsert('archive_repositories', safeRepositories, 'id', 'repositories');
    await chunkUpsert('historical_collections', safeCollections, 'id', 'collections');
    await chunkUpsert('historical_records', safeRecords, 'id', 'records');
    await chunkUpsert('source_citations', safeCitations, 'id', 'citations');
    await chunkUpsert('api_integrations', safeIntegrations, 'provider_key', 'apiIntegrations');

    await writeAuditLog(supabase, user, 'restore_backup', 'database', null, {
      results,
    });

    const serialized = JSON.stringify(req.body?.snapshot || {});
    const checksum = crypto.createHash('sha256').update(serialized).digest('hex');
    await supabase.from('backup_snapshots_log').insert({
      operation: 'restore_executed',
      record_count: results.records.restored,
      collection_count: results.collections.restored,
      size_bytes: Buffer.byteLength(serialized, 'utf8'),
      sha256_checksum: checksum,
      verified: results.records.error === null && results.collections.error === null,
      performed_by: user.email || user.uid,
      notes: `Restored ${results.records.restored} records, ${results.collections.restored} collections.`,
    });

    return res.json({
      dryRun: false,
      results,
      message: 'Backup restore completed.',
    });
  });
}
