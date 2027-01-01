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
]);

const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'text/csv',
  'text/plain',
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const MAX_DOCUMENT_DATA_CHARS = 2_000_000; // ~1.5MB binary base64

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

function validateDocumentUpload(
  documentData: unknown,
  documentMimeType: unknown,
  documentName: unknown,
  cleanStr: (val: unknown, maxLen: number) => string
): {
  ok: boolean;
  error?: string;
  data: string | null;
  mimeType: string | null;
  name: string | null;
  sizeBytes: number | null;
} {
  if (documentData === undefined || documentData === null || String(documentData).trim() === '') {
    return { ok: true, data: null, mimeType: null, name: null, sizeBytes: null };
  }
  if (typeof documentData !== 'string') {
    return { ok: false, error: 'Invalid document attachment format.', data: null, mimeType: null, name: null, sizeBytes: null };
  }
  const trimmed = documentData.trim();
  if (trimmed.length > MAX_DOCUMENT_DATA_CHARS) {
    return { ok: false, error: 'Uploaded document is too large (max ~1.5 MB).', data: null, mimeType: null, name: null, sizeBytes: null };
  }

  let detectedMime = cleanStr(documentMimeType, 80).toLowerCase();
  const dataUrlMatch = trimmed.match(/^data:([a-zA-Z0-9/+.\-]+);base64,/);
  if (dataUrlMatch) {
    detectedMime = dataUrlMatch[1].toLowerCase();
  }
  if (detectedMime === 'image/jpg') detectedMime = 'image/jpeg';

  if (detectedMime && !ALLOWED_DOCUMENT_MIME_TYPES.has(detectedMime)) {
    return {
      ok: false,
      error: 'Unsupported document type. Allowed formats: CSV, TXT, PDF, PNG, JPEG, and WebP.',
      data: null,
      mimeType: null,
      name: null,
      sizeBytes: null,
    };
  }
  if (!dataUrlMatch && !trimmed.startsWith('https://')) {
    return {
      ok: false,
      error: 'Uploaded documents must be valid base64 data URLs or HTTPS links.',
      data: null,
      mimeType: null,
      name: null,
      sizeBytes: null,
    };
  }

  // Verify magic bytes for binary document/image data URLs to block disguised payloads
  if (dataUrlMatch && ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(detectedMime)) {
    const b64Payload = trimmed.slice(dataUrlMatch[0].length).replace(/\s+/g, '');
    const headBuf = Buffer.from(b64Payload.slice(0, 32), 'base64');
    const isPdf = detectedMime === 'application/pdf' && /^\s*%PDF-/.test(headBuf.toString('latin1'));
    const isPng =
      detectedMime === 'image/png' &&
      headBuf.length >= 8 &&
      headBuf[0] === 0x89 && headBuf[1] === 0x50 && headBuf[2] === 0x4e && headBuf[3] === 0x47;
    const isJpeg =
      detectedMime === 'image/jpeg' &&
      headBuf.length >= 3 &&
      headBuf[0] === 0xff && headBuf[1] === 0xd8 && headBuf[2] === 0xff;
    const isWebp =
      detectedMime === 'image/webp' &&
      headBuf.length >= 12 &&
      headBuf.subarray(0, 4).toString('latin1') === 'RIFF' &&
      headBuf.subarray(8, 12).toString('latin1') === 'WEBP';
    if (!(isPdf || isPng || isJpeg || isWebp)) {
      return {
        ok: false,
        error: 'Uploaded file contents do not match the declared PDF or image format.',
        data: null,
        mimeType: null,
        name: null,
        sizeBytes: null,
      };
    }
  }

  const base64Body = dataUrlMatch ? trimmed.slice(dataUrlMatch[0].length) : '';
  const sizeBytes = base64Body ? Math.floor((base64Body.length * 3) / 4) : null;
  const safeName = cleanStr(documentName, 160) || null;

  return {
    ok: true,
    data: trimmed,
    mimeType: detectedMime || null,
    name: safeName,
    sizeBytes,
  };
}

export function buildContributionDedupeHash(input: {
  moduleType: string;
  fullName: string;
  birthDate?: string | null;
  eventDate?: string | null;
  originalLocation?: string | null;
  sourceTitle: string;
  sourceUrl?: string | null;
}): string {
  return computeRecordDedupeHash({
    moduleType: input.moduleType,
    fullName: input.fullName,
    birthYear: extractYear(input.birthDate),
    eventYear: extractYear(input.eventDate),
    location: input.originalLocation || undefined,
    referenceCode: normalizeText(input.sourceTitle),
    sourceUrl: input.sourceUrl || undefined,
  });
}

export function validateContributionSubmission(raw: Record<string, unknown>, helpers: {
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanSafeUrl: (val: unknown) => string | null;
}): {
  ok: boolean;
  error?: string;
  normalized?: {
    moduleType: string;
    fullName: string;
    firstName: string | null;
    middleName: string | null;
    surname: string | null;
    maidenName: string | null;
    birthDate: string | null;
    birthPlace: string | null;
    deathDate: string | null;
    deathPlace: string | null;
    eventDate: string | null;
    eventLocation: string | null;
    sourceTitle: string;
    sourceUrl: string | null;
    originalLocation: string;
    description: string;
    licensingInfo: string;
    rightsConfirmed: boolean;
    privacyConfirmed: boolean;
    transcript: string | null;
    doc: { data: string | null; mimeType: string | null; name: string | null; sizeBytes: number | null };
    dedupeHash: string;
  };
} {
  const { cleanStr, cleanNullableStr, cleanSafeUrl } = helpers;

  const rawModule = cleanStr(raw.moduleType, 50) || 'ancestor';
  const moduleType = ALLOWED_MODULE_TYPES.has(rawModule) ? rawModule : 'ancestor';
  const fullName = cleanStr(raw.fullName, 140);
  const sourceTitle = cleanStr(raw.sourceTitle, 200);
  const originalLocation = cleanStr(raw.originalLocation, 200);
  const description = cleanStr(raw.description, 1500);
  const licensingInfo = cleanStr(raw.licensingInfo, 200);
  const rightsConfirmed = raw.rightsConfirmed === true;
  const privacyConfirmed = raw.privacyConfirmed === true;

  if (!fullName) {
    return { ok: false, error: 'Full name on record is required.' };
  }
  if (!sourceTitle) {
    return { ok: false, error: 'Source name / collection title is required.' };
  }
  if (!originalLocation) {
    return { ok: false, error: 'Original location or archive reference is required.' };
  }
  if (!description) {
    return { ok: false, error: 'Source/record description is required.' };
  }
  if (!licensingInfo) {
    return { ok: false, error: 'Licensing and authorization information is required.' };
  }
  if (!rightsConfirmed) {
    return {
      ok: false,
      error: 'You must confirm that you own this material or are authorized to share it.',
    };
  }
  if (!privacyConfirmed) {
    return {
      ok: false,
      error: 'You must confirm this submission does not contain private family tree information or unauthorized living-person data.',
    };
  }

  const birthDate = cleanNullableStr(raw.birthDate, 40);
  const deathDate = cleanNullableStr(raw.deathDate, 40);
  const eventDate = cleanNullableStr(raw.eventDate, 40);

  if (isLikelyLiving({ birthDate, deathDate })) {
    return {
      ok: false,
      error: 'This record appears to describe a potentially living person (born within 110 years with no death date). Private living-person records cannot be submitted to the public archive.',
    };
  }

  const docCheck = validateDocumentUpload(
    raw.documentData,
    raw.documentMimeType,
    raw.documentName,
    cleanStr
  );
  if (!docCheck.ok) {
    return { ok: false, error: docCheck.error };
  }

  const split = splitFullName(fullName);
  const sourceUrl = cleanSafeUrl(raw.sourceUrl);
  const dedupeHash = buildContributionDedupeHash({
    moduleType,
    fullName,
    birthDate,
    eventDate,
    originalLocation,
    sourceTitle,
    sourceUrl,
  });

  return {
    ok: true,
    normalized: {
      moduleType,
      fullName,
      firstName: cleanNullableStr(raw.firstName, 60) || split.firstName,
      middleName: cleanNullableStr(raw.middleName, 60) || split.middleName,
      surname: cleanNullableStr(raw.surname, 60) || split.surname,
      maidenName: cleanNullableStr(raw.maidenName, 60),
      birthDate,
      birthPlace: cleanNullableStr(raw.birthPlace, 120),
      deathDate,
      deathPlace: cleanNullableStr(raw.deathPlace, 120),
      eventDate,
      eventLocation: cleanNullableStr(raw.eventLocation, 120),
      sourceTitle,
      sourceUrl,
      originalLocation,
      description,
      licensingInfo,
      rightsConfirmed,
      privacyConfirmed,
      transcript: cleanNullableStr(raw.transcript, 8000),
      doc: {
        data: docCheck.data,
        mimeType: docCheck.mimeType,
        name: docCheck.name,
        sizeBytes: docCheck.sizeBytes,
      },
      dedupeHash,
    },
  };
}

export function registerCommunityContributionRoutes(
  app: Express,
  deps: {
    getSupabaseClient: () => SupabaseClient | null;
    verifyFirebaseUser: (req: Request) => Promise<any | null>;
    isAdminUser: (supabase: SupabaseClient, user: any) => Promise<boolean>;
    requireAdmin: (req: Request, res: Response) => Promise<{ supabase: SupabaseClient; user: any } | null>;
    writeAuditLog: (supabase: SupabaseClient, user: any, action: string, entityType: string, entityId: string | null, metadata?: Record<string, unknown>) => Promise<void>;
    cleanStr: (val: unknown, maxLen: number) => string;
    cleanNullableStr: (val: unknown, maxLen: number) => string | null;
    cleanSafeUrl: (val: unknown) => string | null;
  }
) {
  const {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl,
  } = deps;

  async function findDuplicateContribution(
    supabase: SupabaseClient,
    input: {
      fullName: string;
      sourceTitle: string;
      dedupeHash: string;
      excludeId?: string;
    }
  ): Promise<{ source: 'queue' | 'database'; status: string } | null> {
    // 1. Check existing contributions by dedupe_hash or case-insensitive name + source
    let q1 = supabase
      .from('historical_contributions')
      .select('id, status')
      .in('status', ['pending', 'approved', 'needs_correction'])
      .eq('dedupe_hash', input.dedupeHash);
    if (input.excludeId) q1 = q1.neq('id', input.excludeId);
    const { data: hashMatch } = await q1.maybeSingle();
    if (hashMatch) return { source: 'queue', status: hashMatch.status };

    let q2 = supabase
      .from('historical_contributions')
      .select('id, status')
      .in('status', ['pending', 'approved', 'needs_correction'])
      .ilike('full_name', input.fullName)
      .ilike('source_title', input.sourceTitle);
    if (input.excludeId) q2 = q2.neq('id', input.excludeId);
    const { data: nameMatch } = await q2.maybeSingle();
    if (nameMatch) return { source: 'queue', status: nameMatch.status };

    // 2. Check already-published historical_records
    const { data: dbMatch } = await supabase
      .from('historical_records')
      .select('id')
      .eq('dedupe_hash', input.dedupeHash)
      .maybeSingle();
    if (dbMatch) return { source: 'database', status: 'published' };

    return null;
  }

  // 1. List contributions (members see strictly their own; admins see all)
  app.get('/api/historical-db/contributions', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Historical records database is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to view contributions.' });

    const admin = await isAdminUser(supabase, user);

    let query = supabase
      .from('historical_contributions')
      .select('*')
      .order('created_at', { ascending: false });
    if (!admin) {
      query = query.eq('contributor_user_id', user.uid);
    }

    const { data, error } = await query.limit(200);
    if (error) {
      return res.json({ contributions: [], admin, schemaMissing: true });
    }

    const rows = data || [];
    const myRows = rows.filter((r: any) => r.contributor_user_id === user.uid);
    const myStats = {
      total: myRows.length,
      approved: myRows.filter((r: any) => r.status === 'approved').length,
      pending: myRows.filter((r: any) => r.status === 'pending').length,
      needsCorrection: myRows.filter((r: any) => r.status === 'needs_correction').length,
      rejected: myRows.filter((r: any) => r.status === 'rejected').length,
    };

    const contributorActivity = admin
      ? Object.values(
          rows.reduce((acc: Record<string, {
            contributorUserId: string;
            contributorName: string;
            total: number;
            approved: number;
            pending: number;
            needsCorrection: number;
            rejected: number;
            lastSubmitted: string;
          }>, r: any) => {
            const uid = String(r.contributor_user_id || 'unknown');
            if (!acc[uid]) {
              acc[uid] = {
                contributorUserId: uid,
                contributorName: r.contributor_name || 'Member',
                total: 0,
                approved: 0,
                pending: 0,
                needsCorrection: 0,
                rejected: 0,
                lastSubmitted: r.created_at,
              };
            }
            acc[uid].total += 1;
            if (r.status === 'approved') acc[uid].approved += 1;
            else if (r.status === 'pending') acc[uid].pending += 1;
            else if (r.status === 'needs_correction') acc[uid].needsCorrection += 1;
            else if (r.status === 'rejected') acc[uid].rejected += 1;
            if (r.created_at && r.created_at > acc[uid].lastSubmitted) {
              acc[uid].lastSubmitted = r.created_at;
            }
            return acc;
          }, {})
        ).sort((a, b) => b.total - a.total)
      : undefined;

    return res.json({ contributions: rows, admin, myStats, contributorActivity });
  });

  // 2. Submit a single historical record, document, or transcription
  app.post('/api/historical-db/contributions', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Historical records database is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to submit historical records.' });

    const checked = validateContributionSubmission(req.body || {}, {
      cleanStr,
      cleanNullableStr,
      cleanSafeUrl,
    });
    if (!checked.ok || !checked.normalized) {
      return res.status(400).json({ error: checked.error || 'Invalid contribution submission.' });
    }
    const n = checked.normalized;

    const dup = await findDuplicateContribution(supabase, {
      fullName: n.fullName,
      sourceTitle: n.sourceTitle,
      dedupeHash: n.dedupeHash,
    });
    if (dup) {
      return res.status(409).json({
        error:
          dup.source === 'database'
            ? `Duplicate prevented: "${n.fullName}" from "${n.sourceTitle}" already exists in the searchable historical records database.`
            : `Duplicate prevented: "${n.fullName}" with source "${n.sourceTitle}" is already in the contribution system (status: ${dup.status}).`,
      });
    }

    const now = new Date().toISOString();
    const payload = {
      contributor_user_id: user.uid,
      contributor_name: cleanStr(user.name || user.email || 'Heritage Ledger Member', 100),
      module_type: n.moduleType,
      full_name: n.fullName,
      first_name: n.firstName,
      middle_name: n.middleName,
      surname: n.surname,
      maiden_name: n.maidenName,
      birth_date: n.birthDate,
      birth_place: n.birthPlace,
      death_date: n.deathDate,
      death_place: n.deathPlace,
      event_date: n.eventDate,
      event_location: n.eventLocation,
      source_title: n.sourceTitle,
      source_url: n.sourceUrl,
      original_location: n.originalLocation,
      description: n.description,
      licensing_info: n.licensingInfo,
      rights_confirmed: true,
      privacy_confirmed: true,
      transcript: n.transcript,
      document_data: n.doc.data,
      document_name: n.doc.name,
      document_mime_type: n.doc.mimeType,
      document_size_bytes: n.doc.sizeBytes,
      dedupe_hash: n.dedupeHash,
      status: 'pending',
      created_at: now,
      updated_at: now,
    };

    const { data, error } = await supabase
      .from('historical_contributions')
      .insert(payload)
      .select('*')
      .single();

    if (error) {
      return res.status(500).json({
        error: 'Failed to save contribution. Run supabase/migrations/012_safe_live_schema_repair.sql in the Supabase SQL Editor and retry.',
      });
    }

    await writeAuditLog(supabase, user, 'submit_contribution', 'historical_contributions', data.id, {
      fullName: n.fullName,
      sourceTitle: n.sourceTitle,
    });

    return res.status(201).json({
      contribution: data,
      message: 'Contribution submitted to the administrator review queue (not yet published).',
    });
  });

  // 2b. Batch CSV contribution submission (every row validated & placed into pending review queue)
  app.post('/api/historical-db/contributions/batch', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Historical records database is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to submit CSV contributions.' });

    const rawItems = Array.isArray(req.body?.items) ? req.body.items.slice(0, 50) : [];
    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'Provide at least one record row to submit.' });
    }

    let submitted = 0;
    let duplicates = 0;
    const errors: Array<{ row: number; name: string; error: string }> = [];
    const seenHashes = new Set<string>();
    const contributorName = cleanStr(user.name || user.email || 'Heritage Ledger Member', 100);
    const now = new Date().toISOString();

    for (let i = 0; i < rawItems.length; i++) {
      const row = rawItems[i] || {};
      const checked = validateContributionSubmission(row, { cleanStr, cleanNullableStr, cleanSafeUrl });
      if (!checked.ok || !checked.normalized) {
        errors.push({ row: i + 1, name: cleanStr(row.fullName, 80) || 'Unnamed', error: checked.error || 'Invalid row.' });
        continue;
      }
      const n = checked.normalized;
      if (seenHashes.has(n.dedupeHash)) {
        duplicates++;
        continue;
      }
      const dup = await findDuplicateContribution(supabase, {
        fullName: n.fullName,
        sourceTitle: n.sourceTitle,
        dedupeHash: n.dedupeHash,
      });
      if (dup) {
        duplicates++;
        continue;
      }
      seenHashes.add(n.dedupeHash);

      const { error } = await supabase.from('historical_contributions').insert({
        contributor_user_id: user.uid,
        contributor_name: contributorName,
        module_type: n.moduleType,
        full_name: n.fullName,
        first_name: n.firstName,
        middle_name: n.middleName,
        surname: n.surname,
        maiden_name: n.maidenName,
        birth_date: n.birthDate,
        birth_place: n.birthPlace,
        death_date: n.deathDate,
        death_place: n.deathPlace,
        event_date: n.eventDate,
        event_location: n.eventLocation,
        source_title: n.sourceTitle,
        source_url: n.sourceUrl,
        original_location: n.originalLocation,
        description: n.description,
        licensing_info: n.licensingInfo,
        rights_confirmed: true,
        privacy_confirmed: true,
        transcript: n.transcript,
        dedupe_hash: n.dedupeHash,
        status: 'pending',
        created_at: now,
        updated_at: now,
      });

      if (error) {
        errors.push({ row: i + 1, name: n.fullName, error: 'Database insert failed.' });
      } else {
        submitted++;
      }
    }

    await writeAuditLog(supabase, user, 'batch_submit_contributions', 'historical_contributions', null, {
      submitted,
      duplicates,
      errorsCount: errors.length,
    });

    return res.status(201).json({
      submitted,
      duplicates,
      errors,
      message: `Submitted ${submitted} record${submitted === 1 ? '' : 's'} to the admin review queue (${duplicates} duplicate${duplicates === 1 ? '' : 's'} skipped${errors.length ? `, ${errors.length} failed` : ''}).`,
    });
  });

  // 3. Edit Contribution (members can edit ONLY their own pending/needs_correction records; admins can edit any)
  app.put('/api/historical-db/contributions/:id', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Historical records database is not configured.' });

    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to edit contributions.' });

    const admin = await isAdminUser(supabase, user);
    const contributionId = req.params.id;

    const { data: existing, error: fetchErr } = await supabase
      .from('historical_contributions')
      .select('*')
      .eq('id', contributionId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Contribution not found.' });
    }

    if (!admin && existing.contributor_user_id !== user.uid) {
      return res.status(403).json({ error: 'You can only edit your own contributions.' });
    }

    if (!admin && !['pending', 'needs_correction'].includes(existing.status)) {
      return res.status(403).json({
        error: `You cannot edit a contribution after it has been ${existing.status}.`,
      });
    }

    const body = req.body || {};
    const rawModule = cleanStr(body.moduleType ?? existing.module_type, 50) || 'ancestor';
    const moduleType = ALLOWED_MODULE_TYPES.has(rawModule) ? rawModule : existing.module_type;
    const cleanFullName = cleanStr(body.fullName ?? existing.full_name, 140);
    const cleanSourceTitle = cleanStr(body.sourceTitle ?? existing.source_title, 200);
    const cleanOriginalLocation = cleanStr(body.originalLocation ?? existing.original_location, 200);
    const cleanDescription = cleanStr(body.description ?? existing.description, 1500);
    const cleanLicensing = cleanStr(body.licensingInfo ?? existing.licensing_info, 200);

    if (!cleanFullName || !cleanSourceTitle || !cleanOriginalLocation || !cleanLicensing) {
      return res.status(400).json({
        error: 'Full Name, Source Name, Original Location, and Licensing Information are required.',
      });
    }

    const birthDate = cleanNullableStr(body.birthDate !== undefined ? body.birthDate : existing.birth_date, 40);
    const deathDate = cleanNullableStr(body.deathDate !== undefined ? body.deathDate : existing.death_date, 40);
    const eventDate = cleanNullableStr(body.eventDate !== undefined ? body.eventDate : existing.event_date, 40);

    if (isLikelyLiving({ birthDate, deathDate })) {
      return res.status(400).json({
        error: 'Cannot save a record for a potentially living individual.',
      });
    }

    const sourceUrl = cleanSafeUrl(body.sourceUrl !== undefined ? body.sourceUrl : existing.source_url);
    const split = splitFullName(cleanFullName);
    const dedupeHash = buildContributionDedupeHash({
      moduleType,
      fullName: cleanFullName,
      birthDate,
      eventDate,
      originalLocation: cleanOriginalLocation,
      sourceTitle: cleanSourceTitle,
      sourceUrl,
    });

    const dup = await findDuplicateContribution(supabase, {
      fullName: cleanFullName,
      sourceTitle: cleanSourceTitle,
      dedupeHash,
      excludeId: contributionId,
    });
    if (dup) {
      return res.status(409).json({
        error: `Another ${dup.source === 'database' ? 'published record' : `submission (${dup.status})`} already matches "${cleanFullName}" from "${cleanSourceTitle}".`,
      });
    }

    const updatePayload: Record<string, unknown> = {
      module_type: moduleType,
      full_name: cleanFullName,
      first_name: split.firstName,
      middle_name: split.middleName,
      surname: split.surname,
      birth_date: birthDate,
      birth_place: cleanNullableStr(body.birthPlace !== undefined ? body.birthPlace : existing.birth_place, 120),
      death_date: deathDate,
      death_place: cleanNullableStr(body.deathPlace !== undefined ? body.deathPlace : existing.death_place, 120),
      event_date: eventDate,
      event_location: cleanNullableStr(body.eventLocation !== undefined ? body.eventLocation : existing.event_location, 120),
      source_title: cleanSourceTitle,
      source_url: sourceUrl,
      original_location: cleanOriginalLocation,
      description: cleanDescription || null,
      licensing_info: cleanLicensing,
      transcript: cleanNullableStr(body.transcript !== undefined ? body.transcript : existing.transcript, 8000),
      dedupe_hash: dedupeHash,
      updated_at: new Date().toISOString(),
    };

    if (existing.status === 'needs_correction' && !admin) {
      updatePayload.status = 'pending'; // re-submit for admin review
    }

    const { data: updated, error: updateErr } = await supabase
      .from('historical_contributions')
      .update(updatePayload)
      .eq('id', contributionId)
      .select('*')
      .single();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to update contribution.' });
    }

    await writeAuditLog(supabase, user, 'edit_contribution', 'historical_contributions', contributionId, {
      fullName: cleanFullName,
      sourceTitle: cleanSourceTitle,
      resubmitted: updatePayload.status === 'pending',
    });

    return res.json({
      contribution: updated,
      message:
        updatePayload.status === 'pending'
          ? 'Corrections saved and resubmitted to the administrator review queue.'
          : 'Contribution updated successfully.',
    });
  });

  // 4. Admin Review (Approve & Publish, Reject, Request Correction)
  app.patch('/api/historical-db/contributions/:id/review', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const contributionId = req.params.id;

    const { status, adminNotes, publishToDatabase } = req.body || {};
    if (!['approved', 'rejected', 'needs_correction'].includes(status)) {
      return res.status(400).json({ error: 'Invalid review status.' });
    }

    const { data: existing, error: fetchErr } = await supabase
      .from('historical_contributions')
      .select('*')
      .eq('id', contributionId)
      .maybeSingle();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Contribution not found.' });
    }

    if (status === 'approved') {
      if (existing.rights_confirmed === false) {
        return res.status(400).json({
          error: 'Cannot approve a contribution without contributor rights/authorization confirmation.',
        });
      }
      if (isLikelyLiving({ birthDate: existing.birth_date, deathDate: existing.death_date })) {
        return res.status(400).json({
          error: 'Cannot publish a record for a potentially living individual.',
        });
      }
    }

    let publishedRecordId: string | null = existing.published_record_id || null;

    // If approved and publish requested, insert indexed record into historical_records
    if (status === 'approved' && publishToDatabase !== false) {
      const split = splitFullName(existing.full_name);
      const firstName = existing.first_name || split.firstName;
      const middleName = existing.middle_name || split.middleName;
      const surname = existing.surname || split.surname;
      const birthYear = extractYear(existing.birth_date);
      const deathYear = extractYear(existing.death_date);
      const eventYear = extractYear(existing.event_date) || birthYear || deathYear;
      const attributedSource = `${existing.source_title} (Contributed by ${existing.contributor_name})`;
      const dedupeHash =
        existing.dedupe_hash ||
        buildContributionDedupeHash({
          moduleType: existing.module_type,
          fullName: existing.full_name,
          birthDate: existing.birth_date,
          eventDate: existing.event_date,
          originalLocation: existing.original_location,
          sourceTitle: existing.source_title,
          sourceUrl: existing.source_url,
        });

      const { data: existingByHash } = await supabase
        .from('historical_records')
        .select('id')
        .eq('dedupe_hash', dedupeHash)
        .maybeSingle();

      const { data: existingByName } = existingByHash
        ? { data: null }
        : await supabase
            .from('historical_records')
            .select('id')
            .ilike('full_name', existing.full_name)
            .ilike('source_title', attributedSource)
            .maybeSingle();

      const existingRec = existingByHash || existingByName;

      if (existingRec) {
        publishedRecordId = existingRec.id;
      } else {
        const recordPayload: Record<string, unknown> = {
          module_type: existing.module_type,
          subtype: 'community_contribution',
          full_name: existing.full_name,
          first_name: firstName,
          middle_name: middleName,
          surname,
          maiden_name: existing.maiden_name,
          name_variants: expandNameVariants(firstName, middleName, surname, existing.maiden_name),
          normalized_name: normalizeText(existing.full_name),
          first_name_soundex: soundex(firstName),
          surname_soundex: soundex(surname || existing.maiden_name),
          birth_date: existing.birth_date,
          birth_year: birthYear,
          birth_place: existing.birth_place,
          death_date: existing.death_date,
          death_year: deathYear,
          death_place: existing.death_place,
          event_date: existing.event_date,
          event_year: eventYear,
          event_location: existing.event_location || existing.original_location,
          source_title: attributedSource,
          source_url: existing.source_url,
          license_note: existing.licensing_info,
          reference_code: `CONTRIB-${String(existing.id).slice(0, 8).toUpperCase()}`,
          transcript: [
            existing.description ? `Description: ${existing.description}` : '',
            existing.transcript || '',
            `Original location: ${existing.original_location}. Contributed by ${existing.contributor_name} under license: ${existing.licensing_info}.`,
          ]
            .filter(Boolean)
            .join('\n\n'),
          dedupe_hash: dedupeHash,
          is_public: true,
          is_living: false,
          is_private: false,
        };

        const { data: insertedRec, error: insertRecErr } = await supabase
          .from('historical_records')
          .insert(recordPayload)
          .select('id')
          .single();

        if (insertRecErr) {
          return res.status(500).json({
            error: `Approved check passed, but publishing into historical_records failed: ${insertRecErr.message}`,
          });
        }
        if (insertedRec) {
          publishedRecordId = insertedRec.id;
        }
      }
    }

    const now = new Date().toISOString();
    const { data: updated, error: updateErr } = await supabase
      .from('historical_contributions')
      .update({
        status,
        admin_notes: cleanNullableStr(adminNotes, 500),
        published_record_id: publishedRecordId,
        reviewed_by: cleanStr(user.email || user.uid, 120),
        reviewed_at: now,
        updated_at: now,
      })
      .eq('id', contributionId)
      .select('*')
      .single();

    if (updateErr) {
      return res.status(500).json({ error: 'Failed to update contribution status.' });
    }

    await writeAuditLog(supabase, user, 'review_contribution', 'historical_contributions', contributionId, {
      status,
      publishedRecordId,
    });

    return res.json({ contribution: updated, publishedRecordId });
  });

  // 4b. Admin live duplicate check across queue and published historical_records
  app.get('/api/historical-db/contributions/:id/duplicates', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    const contributionId = req.params.id;

    const { data: target, error: targetErr } = await supabase
      .from('historical_contributions')
      .select('id, full_name, source_title, module_type, birth_date, event_date, original_location, source_url, dedupe_hash')
      .eq('id', contributionId)
      .maybeSingle();

    if (targetErr || !target) {
      return res.status(404).json({ error: 'Contribution not found.' });
    }

    const dedupeHash =
      target.dedupe_hash ||
      buildContributionDedupeHash({
        moduleType: target.module_type,
        fullName: target.full_name,
        birthDate: target.birth_date,
        eventDate: target.event_date,
        originalLocation: target.original_location,
        sourceTitle: target.source_title,
        sourceUrl: target.source_url,
      });

    const normalizedTargetName = normalizeText(target.full_name);
    const [queueByHash, queueByName, publishedByHash, publishedByName] = await Promise.all([
      supabase
        .from('historical_contributions')
        .select('id, full_name, source_title, status, contributor_name, created_at')
        .neq('id', contributionId)
        .eq('dedupe_hash', dedupeHash)
        .limit(10),
      supabase
        .from('historical_contributions')
        .select('id, full_name, source_title, status, contributor_name, created_at')
        .neq('id', contributionId)
        .ilike('full_name', target.full_name)
        .limit(10),
      supabase
        .from('historical_records')
        .select('id, full_name, source_title, event_year, reference_code')
        .eq('dedupe_hash', dedupeHash)
        .limit(10),
      normalizedTargetName
        ? supabase
            .from('historical_records')
            .select('id, full_name, source_title, event_year, reference_code')
            .eq('normalized_name', normalizedTargetName)
            .limit(10)
        : Promise.resolve({ data: [], error: null }),
    ]);

    const seenQueueIds = new Set<string>();
    const queueMatches = [...(queueByHash.data || []), ...(queueByName.data || [])]
      .filter((row: any) => {
        if (!row?.id || seenQueueIds.has(row.id)) return false;
        seenQueueIds.add(row.id);
        return true;
      })
      .map((row: any) => ({
        id: row.id,
        fullName: row.full_name,
        sourceTitle: row.source_title,
        status: row.status,
        contributorName: row.contributor_name,
        createdAt: row.created_at,
        reason: queueByHash.data?.some((h: any) => h.id === row.id) ? 'Exact hash match' : 'Same full name',
      }));

    const publishedError = publishedByHash.error || publishedByName.error;
    const publishedWarning = publishedError
      ? 'Published historical_records table is not available yet (run migration 001_historical_records_schema.sql).'
      : null;

    const seenPublishedIds = new Set<string>();
    const publishedMatches = [...(publishedByHash.data || []), ...(publishedByName.data || [])]
      .filter((rec: any) => {
        if (!rec?.id || seenPublishedIds.has(rec.id)) return false;
        seenPublishedIds.add(rec.id);
        return true;
      })
      .map((rec: any) => ({
        id: rec.id,
        fullName: rec.full_name,
        sourceTitle: rec.source_title,
        eventYear: rec.event_year,
        referenceCode: rec.reference_code,
      }));

    return res.json({
      hasDuplicates: queueMatches.length > 0 || publishedMatches.length > 0,
      queueMatches,
      publishedMatches,
      publishedWarning,
    });
  });

  // 4c. Admin source citation verification toggle
  app.patch('/api/historical-db/contributions/:id/verify-source', async (req: Request, res: Response) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const contributionId = req.params.id;
    const verified = req.body?.verified === true;
    const now = new Date().toISOString();

    const { data: updated, error } = await supabase
      .from('historical_contributions')
      .update({
        source_verified: verified,
        source_verified_by: verified ? cleanStr(user.email || user.uid, 120) : null,
        source_verified_at: verified ? now : null,
        updated_at: now,
      })
      .eq('id', contributionId)
      .select('*')
      .maybeSingle();

    if (error) {
      return res.status(500).json({
        error:
          'Could not save source verification status. Run supabase/migrations/012_safe_live_schema_repair.sql (or 007_community_contributions.sql) to add the source_verified columns.',
      });
    }
    if (!updated) {
      return res.status(404).json({ error: 'Contribution not found.' });
    }

    await writeAuditLog(supabase, user, 'verify_contribution_source', 'historical_contributions', contributionId, {
      verified,
    });

    return res.json({
      contribution: updated,
      message: verified ? 'Source citation marked as verified.' : 'Source verification cleared.',
    });
  });

  // 5. Contributor Leaderboard / Credits (approved public credits only — no private tree data)
  app.get('/api/historical-db/contributors/leaderboard', async (req: Request, res: Response) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Historical records database is not configured.' });

    const { data, error } = await supabase
      .from('historical_contributions')
      .select('contributor_name, contributor_user_id, status, created_at')
      .eq('status', 'approved');

    if (error || !data) {
      return res.json({ leaderboard: [] });
    }

    const counts: Record<string, { name: string; approvedCount: number; lastSubmitted: string }> = {};
    for (const row of data) {
      const uid = row.contributor_user_id;
      if (!counts[uid]) {
        counts[uid] = { name: row.contributor_name || 'Member', approvedCount: 0, lastSubmitted: row.created_at };
      }
      counts[uid].approvedCount++;
      if (row.created_at > counts[uid].lastSubmitted) {
        counts[uid].lastSubmitted = row.created_at;
      }
    }

    const leaderboard = Object.values(counts).sort((a, b) => b.approvedCount - a.approvedCount);
    return res.json({ leaderboard });
  });
}
