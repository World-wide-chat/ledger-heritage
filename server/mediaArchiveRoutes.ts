import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  expandNameVariants,
  extractYear,
  redactLivingRecord,
  soundex,
  type RecordCandidateRow,
} from './genealogyMatching.ts';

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

export const VALID_DOCUMENT_CATEGORIES = new Set<DocumentCategory>([
  'photograph',
  'scanned_document',
  'newspaper_page',
  'census_document',
  'vital_certificate',
  'military_record',
  'cemetery_photo',
  'land_probate_scan',
  'church_register',
  'map_letter',
  'other',
]);

export const DOCUMENT_CATEGORY_TO_MEDIA_TYPE: Record<DocumentCategory, string> = {
  photograph: 'photograph',
  scanned_document: 'document',
  newspaper_page: 'clipping',
  census_document: 'document',
  vital_certificate: 'certificate_scan',
  military_record: 'document',
  cemetery_photo: 'headstone',
  land_probate_scan: 'document',
  church_register: 'document',
  map_letter: 'letter',
  other: 'other',
};

export const VALID_LICENSE_TYPES = new Set([
  'public_domain',
  'cc0',
  'cc_by',
  'cc_by_sa',
  'open_government',
  'authorized_permission',
  'fair_research_restricted',
]);

const RESTRICTED_COPYRIGHT_DOMAINS = [
  'ancestry.com',
  'ancestry.co.uk',
  'ancestry.ca',
  'ancestry.com.au',
  'myheritage.com',
  'findmypast.com',
  'findmypast.co.uk',
  'newspapers.com',
  'fold3.com',
  'genealogybank.com',
];

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB per archival scan/PDF

export interface VerifiedUserLike {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface MediaArchiveDeps {
  getSupabaseClient: () => SupabaseClient | null;
  verifyFirebaseUser: (req: Request) => Promise<VerifiedUserLike | null>;
  isAdminUser: (supabase: SupabaseClient | null, user: VerifiedUserLike | null) => Promise<boolean>;
  requireAdmin: (req: Request, res: Response) => Promise<{ supabase: SupabaseClient; user: VerifiedUserLike } | null>;
  writeAuditLog: (
    supabase: SupabaseClient,
    user: VerifiedUserLike,
    action: string,
    entityType: string,
    entityId: string | null,
    metadata?: Record<string, unknown>
  ) => Promise<void>;
  isUuid: (val: unknown) => boolean;
  isMissingColumnError: (err: { code?: string; message?: string } | null | undefined) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
  cleanNullableStr: (val: unknown, maxLen: number) => string | null;
  cleanFilterToken: (val: unknown, maxLen?: number) => string;
  cleanSafeUrl: (val: unknown, maxLen?: number) => string | null;
  cleanStrArray: (val: unknown, maxItems?: number, maxLen?: number) => string[];
}

export interface SafeMediaInfo {
  mimeType: 'image/jpeg' | 'image/png' | 'application/pdf' | 'image/webp' | 'image/gif' | 'image/tiff';
  ext: 'jpg' | 'png' | 'pdf' | 'webp' | 'gif' | 'tiff';
  isImage: boolean;
  isPdf: boolean;
}

const SAFE_INLINE_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'application/pdf',
  'image/webp',
  'image/gif',
  'image/tiff',
]);

/**
 * Verifies file content using actual magic bytes rather than trusting browser MIME headers or file extensions.
 * Blocks executable payloads, HTML, and SVG XML (which can embed scripts).
 */
export function detectSafeMediaType(buffer: Buffer, originalFilename = ''): SafeMediaInfo | null {
  if (!buffer || buffer.length < 8) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: 'jpg', isImage: true, isPdf: false };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: 'png', isImage: true, isPdf: false };
  }

  // PDF: %PDF- (allow up to 16 leading whitespace bytes per PDF spec tolerance)
  const headSlice = buffer.subarray(0, 32).toString('latin1');
  if (/^\s*%PDF-/.test(headSlice)) {
    return { mimeType: 'application/pdf', ext: 'pdf', isImage: false, isPdf: true };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: 'webp', isImage: true, isPdf: false };
  }

  // GIF: GIF87a / GIF89a
  const gifSig = buffer.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { mimeType: 'image/gif', ext: 'gif', isImage: true, isPdf: false };
  }

  // TIFF: II*\0 (little-endian) or MM\0* (big-endian)
  const isTiffLE = buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a && buffer[3] === 0x00;
  const isTiffBE = buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00 && buffer[3] === 0x2a;
  if (isTiffLE || isTiffBE) {
    return { mimeType: 'image/tiff', ext: 'tiff', isImage: true, isPdf: false };
  }

  // Fallback defense check: never infer SVG or text-based formats
  const lower = originalFilename.toLowerCase();
  if (lower.endsWith('.svg') || lower.endsWith('.html') || lower.endsWith('.htm')) {
    return null;
  }

  return null;
}

export interface ParsedMultipartResult {
  fields: Record<string, string>;
  file: {
    fieldName: string;
    filename: string;
    contentType: string;
    buffer: Buffer;
  } | null;
}

/**
 * Pure-Node bounded multipart/form-data parser so uploads require zero third-party middleware
 * and work identically in standard Express and worker-mode server configurations.
 */
export function parseMultipartBuffer(contentTypeHeader: string, body: Buffer): ParsedMultipartResult {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader || '');
  if (!match) {
    throw new Error('Missing multipart boundary header.');
  }
  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`, 'latin1');
  const fields: Record<string, string> = {};
  let uploadedFile: ParsedMultipartResult['file'] = null;

  let cursor = body.indexOf(boundaryBuf);
  while (cursor !== -1) {
    cursor += boundaryBuf.length;
    // Check closing marker "--"
    if (body.subarray(cursor, cursor + 2).toString('latin1') === '--') break;
    // Skip CRLF after boundary
    if (body[cursor] === 0x0d && body[cursor + 1] === 0x0a) cursor += 2;

    const nextBoundary = body.indexOf(boundaryBuf, cursor);
    if (nextBoundary === -1) break;

    const part = body.subarray(cursor, nextBoundary);
    const headerEnd = part.indexOf(Buffer.from('\r\n\r\n', 'latin1'));
    if (headerEnd === -1) {
      cursor = nextBoundary;
      continue;
    }

    const headerStr = part.subarray(0, headerEnd).toString('utf8');
    // Trim trailing \r\n before the next boundary
    let payload = part.subarray(headerEnd + 4);
    if (payload.length >= 2 && payload[payload.length - 2] === 0x0d && payload[payload.length - 1] === 0x0a) {
      payload = payload.subarray(0, payload.length - 2);
    }

    const nameMatch = /name="([^"]+)"/i.exec(headerStr);
    const filenameMatch = /filename="([^"]*)"/i.exec(headerStr);
    const partTypeMatch = /content-type:\s*([^\r\n;]+)/i.exec(headerStr);

    if (nameMatch) {
      const fieldName = nameMatch[1];
      if (filenameMatch) {
        uploadedFile = {
          fieldName,
          filename: filenameMatch[1] || 'archival-document',
          contentType: (partTypeMatch?.[1] || 'application/octet-stream').trim().toLowerCase(),
          buffer: payload,
        };
      } else {
        fields[fieldName] = payload.toString('utf8');
      }
    }

    cursor = nextBoundary;
  }

  return { fields, file: uploadedFile };
}

async function readBoundedRequestBody(req: Request, maxBytes = MAX_UPLOAD_BYTES + 256 * 1024): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) throw new Error('PAYLOAD_TOO_LARGE');
    return req.body;
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;

    req.on('data', (chunk: Buffer | string) => {
      if (done) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > maxBytes) {
        done = true;
        req.pause();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

export function sanitizeStorageFilename(rawName: string, fallbackExt: string): string {
  const base = rawName.split(/[/\\]/).pop() || `document.${fallbackExt}`;
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
  if (!cleaned) return `document.${fallbackExt}`;
  return cleaned;
}

export function validateArchivalRights(params: {
  rightsConfirmed: boolean;
  licenseType: string;
  rightsStatement: string;
  sourceUrl?: string | null;
}): { ok: true } | { ok: false; error: string } {
  if (!params.rightsConfirmed) {
    return {
      ok: false,
      error:
        'Rights confirmation is required: confirm this photograph or document is public domain, openly licensed, or explicitly authorized before uploading.',
    };
  }
  if (!VALID_LICENSE_TYPES.has(params.licenseType)) {
    return {
      ok: false,
      error: 'Select a valid archival license or authorization basis.',
    };
  }
  if (!params.rightsStatement.trim()) {
    return {
      ok: false,
      error: 'Provide a clear rights / attribution statement preserving permission details.',
    };
  }
  if (params.sourceUrl) {
    try {
      const host = new URL(params.sourceUrl).hostname.toLowerCase();
      if (RESTRICTED_COPYRIGHT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
        return {
          ok: false,
          error: `Restricted or subscription source domain (${host}) cannot be mirrored into Heritage Ledger without an open/public-domain archive link.`,
        };
      }
    } catch {
      return { ok: false, error: 'Source URL must be a valid http:// or https:// address.' };
    }
  }
  return { ok: true };
}

function getStorageBucketName(): string {
  return (process.env.SUPABASE_STORAGE_BUCKET || 'historical-archives').trim() || 'historical-archives';
}

async function ensurePrivateStorageBucket(supabase: SupabaseClient, bucketName: string): Promise<void> {
  const existing = await supabase.storage.getBucket(bucketName);
  if (!existing.error && existing.data) return;

  const created = await supabase.storage.createBucket(bucketName, {
    public: false,
    fileSizeLimit: MAX_UPLOAD_BYTES,
    allowedMimeTypes: [
      'image/jpeg',
      'image/png',
      'application/pdf',
      'image/webp',
      'image/gif',
      'image/tiff',
    ],
  });
  if (created.error && !String(created.error.message || '').toLowerCase().includes('already exists')) {
    throw new Error(`Could not initialize cloud storage bucket "${bucketName}": ${created.error.message}`);
  }
}

function splitNameParts(fullName: string): { firstName: string | null; middleName: string | null; surname: string | null } {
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

export function registerMediaArchiveRoutes(app: Express, deps: MediaArchiveDeps): void {
  // 1. Search & Browse Historical Documents & Photographs Archive
  app.get('/api/historical-db/media', async (req: Request, res: Response) => {
    const supabase = deps.getSupabaseClient();
    if (!supabase) {
      return res.status(503).json({
        configured: false,
        error: 'Supabase PostgreSQL and cloud storage are not configured yet.',
      });
    }

    const user = await deps.verifyFirebaseUser(req);
    const admin = await deps.isAdminUser(supabase, user);

    const qText = deps.cleanFilterToken(req.query.q, 100);
    const documentCategory = deps.cleanStr(req.query.documentCategory, 40) as DocumentCategory;
    const taggedPerson = deps.cleanFilterToken(req.query.taggedPerson, 80);
    const taggedPlace = deps.cleanFilterToken(req.query.taggedPlace, 80);
    const taggedDate = deps.cleanFilterToken(req.query.taggedDate, 40);
    const taggedEvent = deps.cleanFilterToken(req.query.taggedEvent, 80);
    const collectionId = deps.isUuid(req.query.collectionId) ? String(req.query.collectionId) : '';
    const downloadOnly = req.query.allowDownload === 'true';
    const limit = Math.min(60, Math.max(1, Number(req.query.limit ?? 24) || 24));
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

      const runMediaQuery = async (withV5Cols: boolean) => {
        let mQuery = supabase
          .from('historical_media')
          .select('*', { count: 'exact' })
          .limit(500);

        if (withV5Cols) {
          if (documentCategory && documentCategory !== ('all' as string) && VALID_DOCUMENT_CATEGORIES.has(documentCategory)) {
            mQuery = mQuery.eq('document_category', documentCategory);
          }
          if (downloadOnly) {
            mQuery = mQuery.eq('allow_download', true);
          }
          if (taggedPerson) {
            mQuery = mQuery.contains('tagged_people', [taggedPerson]);
          }
          if (taggedPlace) {
            mQuery = mQuery.contains('tagged_places', [taggedPlace]);
          }
          if (taggedDate) {
            mQuery = mQuery.contains('tagged_dates', [taggedDate]);
          }
          if (taggedEvent) {
            mQuery = mQuery.contains('tagged_events', [taggedEvent]);
          }
        }
        return mQuery;
      };

      let mediaRes = await runMediaQuery(true);
      let usedV5 = true;
      if (mediaRes.error && deps.isMissingColumnError(mediaRes.error)) {
        usedV5 = false;
        mediaRes = await runMediaQuery(false);
      }

      if (mediaRes.error) {
        return res.status(500).json({ error: 'Failed to query archival documents.' });
      }

      const mediaRows = (mediaRes.data || []) as Array<Record<string, unknown>>;
      if (mediaRows.length === 0) {
        return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
      }

      const mediaByRecordId = new Map<string, Record<string, unknown>>();
      for (const row of mediaRows) {
        const recId = String(row.record_id || '');
        if (recId) mediaByRecordId.set(recId, row);
      }

      const recordIds = Array.from(mediaByRecordId.keys());
      let recQuery = supabase
        .from('historical_records')
        .select('*')
        .in('id', recordIds)
        .order('created_at', { ascending: false });

      if (!admin) {
        recQuery = recQuery.eq('is_public', true).eq('is_private', false);
        if (hiddenCollectionIds.length > 0 && hiddenCollectionIds.length <= 100) {
          recQuery = recQuery.or(`collection_id.is.null,collection_id.not.in.(${hiddenCollectionIds.join(',')})`);
        }
      }
      if (collectionId) {
        recQuery = recQuery.eq('collection_id', collectionId);
      }
      if (qText) {
        recQuery = recQuery.or(
          `full_name.ilike.%${qText}%,event_location.ilike.%${qText}%,source_title.ilike.%${qText}%,reference_code.ilike.%${qText}%,transcript.ilike.%${qText}%`
        );
      }

      const { data: recRows, error: recErr } = await recQuery;
      if (recErr) {
        return res.status(500).json({ error: 'Failed to load document metadata.' });
      }

      // Apply case-insensitive partial tag filtering in-memory too so partial person/place tags work seamlessly
      const lowerPerson = taggedPerson.toLowerCase();
      const lowerPlace = taggedPlace.toLowerCase();
      const lowerDate = taggedDate.toLowerCase();
      const lowerEvent = taggedEvent.toLowerCase();

      const hiddenSet = new Set(hiddenCollectionIds);
      const filteredRecords = (recRows || []).filter((rec: Record<string, unknown>) => {
        if (!admin && hiddenSet.size > 0 && rec.collection_id && hiddenSet.has(String(rec.collection_id))) {
          return false;
        }
        const m = mediaByRecordId.get(String(rec.id));
        if (!m) return false;
        if (!admin && !usedV5 && downloadOnly && m.allow_download === false) return false;

        const tPeople = Array.isArray(m.tagged_people) ? (m.tagged_people as string[]) : [];
        const tPlaces = Array.isArray(m.tagged_places) ? (m.tagged_places as string[]) : [];
        const tDates = Array.isArray(m.tagged_dates) ? (m.tagged_dates as string[]) : [];
        const tEvents = Array.isArray(m.tagged_events) ? (m.tagged_events as string[]) : [];

        if (lowerPerson && !tPeople.some((x) => x.toLowerCase().includes(lowerPerson)) && !String(rec.full_name || '').toLowerCase().includes(lowerPerson)) {
          return false;
        }
        if (lowerPlace && !tPlaces.some((x) => x.toLowerCase().includes(lowerPlace)) && !String(rec.event_location || '').toLowerCase().includes(lowerPlace)) {
          return false;
        }
        if (lowerDate && !tDates.some((x) => x.toLowerCase().includes(lowerDate)) && !String(rec.event_date || rec.event_year || '').toLowerCase().includes(lowerDate)) {
          return false;
        }
        if (lowerEvent && !tEvents.some((x) => x.toLowerCase().includes(lowerEvent)) && !String(rec.transcript || '').toLowerCase().includes(lowerEvent)) {
          return false;
        }
        return true;
      });

      const total = filteredRecords.length;
      const paged = filteredRecords.slice(offset, offset + limit);

      const colIds = Array.from(new Set(paged.map((r) => r.collection_id).filter((x): x is string => typeof x === 'string' && x.length > 0)));
      const repoIds = Array.from(new Set(paged.map((r) => r.repository_id).filter((x): x is string => typeof x === 'string' && x.length > 0)));
      const pageRecIds = paged.map((r) => String(r.id));

      const [colsRes, reposRes, citsRes] = await Promise.all([
        colIds.length > 0
          ? supabase.from('historical_collections').select('id, title').in('id', colIds)
          : Promise.resolve({ data: [] }),
        repoIds.length > 0
          ? supabase.from('archive_repositories').select('id, name').in('id', repoIds)
          : Promise.resolve({ data: [] }),
        pageRecIds.length > 0
          ? supabase.from('source_citations').select('record_id, citation_text, source_url, reference_code, confidence').in('record_id', pageRecIds)
          : Promise.resolve({ data: [] }),
      ]);

      const colNameMap = new Map<string, string>();
      for (const c of (colsRes.data || []) as Array<{ id: string; title: string }>) colNameMap.set(c.id, c.title);
      const repoNameMap = new Map<string, string>();
      for (const r of (reposRes.data || []) as Array<{ id: string; name: string }>) repoNameMap.set(r.id, r.name);
      const citMap = new Map<string, { citation_text: string; source_url?: string | null; reference_code?: string | null }>();
      for (const c of (citsRes.data || []) as Array<{ record_id: string; citation_text: string; source_url?: string | null; reference_code?: string | null }>) {
        if (!citMap.has(c.record_id)) citMap.set(c.record_id, c);
      }

      const items = paged.map((rawRec) => {
        const redacted = redactLivingRecord(rawRec as RecordCandidateRow, admin);
        const masked = !admin && (redacted.is_living || redacted.is_private);
        const m = mediaByRecordId.get(String(rawRec.id)) || {};
        const mimeType = typeof m.mime_type === 'string' ? m.mime_type : null;
        const hasCloudFile = Boolean(m.storage_path);
        const externalUrl = typeof m.file_url === 'string' ? deps.cleanSafeUrl(m.file_url) : null;
        const allowDownload = m.allow_download !== false;
        const cit = citMap.get(String(rawRec.id));

        return {
          recordId: redacted.id,
          title: redacted.full_name,
          documentCategory: (typeof m.document_category === 'string' ? m.document_category : 'photograph') as DocumentCategory,
          mediaType: typeof m.media_type === 'string' ? m.media_type : 'document',
          eventDate: redacted.event_date || (redacted.event_year ? String(redacted.event_year) : null),
          eventYear: redacted.event_year ?? null,
          eventLocation: redacted.event_location || null,
          country: redacted.country || null,
          stateProvince: redacted.state_province || null,
          county: redacted.county || null,
          city: redacted.city || null,
          collectionId: rawRec.collection_id ? String(rawRec.collection_id) : null,
          collectionTitle: rawRec.collection_id ? colNameMap.get(String(rawRec.collection_id)) || null : null,
          repositoryId: rawRec.repository_id ? String(rawRec.repository_id) : null,
          repositoryName: rawRec.repository_id ? repoNameMap.get(String(rawRec.repository_id)) || null : null,
          sourceTitle: masked ? 'Restricted' : redacted.source_title || null,
          sourceUrl: masked ? null : redacted.source_url || null,
          referenceCode: masked ? null : redacted.reference_code || null,
          citationText: masked ? null : cit?.citation_text || redacted.source_title || null,
          caption: masked ? 'Protected living-person material.' : (typeof m.caption === 'string' ? m.caption : null) || redacted.transcript || null,
          photographerOrCreator: masked ? null : (typeof m.photographer_or_creator === 'string' ? m.photographer_or_creator : null),
          dateTaken: typeof m.date_taken === 'string' ? m.date_taken : redacted.event_date || null,
          rightsStatement:
            typeof m.rights_statement === 'string'
              ? m.rights_statement
              : typeof rawRec.license_note === 'string'
                ? rawRec.license_note
                : null,
          licenseType: typeof m.license_type === 'string' ? m.license_type : null,
          rightsConfirmed: Boolean(m.rights_confirmed),
          allowDownload: masked ? false : allowDownload,
          isLiving: Boolean(redacted.is_living),
          isPrivate: Boolean(redacted.is_private),
          isPublic: rawRec.is_public !== false,
          masked,
          mimeType,
          originalFilename: typeof m.original_filename === 'string' ? m.original_filename : null,
          fileSizeBytes: typeof m.file_size_bytes === 'number' ? m.file_size_bytes : null,
          sha256Checksum: admin && typeof m.sha256_checksum === 'string' ? m.sha256_checksum : null,
          hasCloudFile,
          externalUrl: masked ? null : externalUrl,
          previewUrl: masked ? null : hasCloudFile ? `/api/historical-db/media/${redacted.id}/file` : externalUrl,
          isImage: mimeType ? mimeType.startsWith('image/') : String(m.media_type || '') !== 'document',
          isPdf: mimeType === 'application/pdf',
          taggedPeople: masked ? [] : (Array.isArray(m.tagged_people) ? (m.tagged_people as string[]) : []),
          taggedPlaces: masked ? [] : (Array.isArray(m.tagged_places) ? (m.tagged_places as string[]) : []),
          taggedDates: masked ? [] : (Array.isArray(m.tagged_dates) ? (m.tagged_dates as string[]) : []),
          taggedEvents: masked ? [] : (Array.isArray(m.tagged_events) ? (m.tagged_events as string[]) : []),
          createdAt: typeof rawRec.created_at === 'string' ? rawRec.created_at : null,
        };
      });

      const page = Math.floor(offset / limit) + 1;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      return res.json({ items, total, page, totalPages });
    } catch (err) {
      console.error('Historical media archive error:', err);
      return res.status(500).json({ error: 'Failed to load historical documents and photographs.' });
    }
  });

  // 2. Admin Multipart File Upload to Cloud Storage (Supabase Storage) + PostgreSQL Metadata
  app.post('/api/historical-db/media/upload', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;

    const contentType = String(req.headers['content-type'] || '');
    if (!contentType.toLowerCase().includes('multipart/form-data')) {
      return res.status(400).json({ error: 'Upload must be sent as multipart/form-data.' });
    }

    let rawBody: Buffer;
    try {
      rawBody = await readBoundedRequestBody(req);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'PAYLOAD_TOO_LARGE') {
        return res.status(413).json({ error: 'File exceeds the 20 MB maximum upload limit.' });
      }
      return res.status(400).json({ error: 'Failed to read uploaded file stream.' });
    }

    let parsed: ParsedMultipartResult;
    try {
      parsed = parseMultipartBuffer(contentType, rawBody);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid multipart form payload.',
      });
    }

    if (!parsed.file || parsed.file.buffer.length === 0) {
      return res.status(400).json({ error: 'Please select a document or photograph file to upload.' });
    }
    if (parsed.file.buffer.length > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: 'File exceeds the 20 MB maximum upload limit.' });
    }

    const detected = detectSafeMediaType(parsed.file.buffer, parsed.file.filename);
    if (!detected) {
      return res.status(400).json({
        error:
          'Unsupported or unsafe file format. Only verified JPG, PNG, PDF, WebP, GIF, and TIFF archival files are permitted.',
      });
    }

    const f = parsed.fields;
    const title = deps.cleanStr(f.title, 200);
    if (!title) {
      return res.status(400).json({ error: 'Document title is required.' });
    }

    const rawCat = deps.cleanStr(f.documentCategory || 'photograph', 40) as DocumentCategory;
    const documentCategory: DocumentCategory = VALID_DOCUMENT_CATEGORIES.has(rawCat) ? rawCat : 'photograph';
    const mediaType = DOCUMENT_CATEGORY_TO_MEDIA_TYPE[documentCategory] || 'document';
    const licenseType = deps.cleanStr(f.licenseType || 'public_domain', 50);
    const rightsStatement = deps.cleanStr(f.rightsStatement, 300);
    const rightsConfirmed = f.rightsConfirmed === 'true' || f.rightsConfirmed === '1' || f.rightsConfirmed === 'yes';
    const sourceUrl = deps.cleanSafeUrl(f.sourceUrl);

    const rightsCheck = validateArchivalRights({
      rightsConfirmed,
      licenseType,
      rightsStatement,
      sourceUrl,
    });
    if (!rightsCheck.ok) {
      return res.status(400).json({ error: rightsCheck.error });
    }

    const sha256Checksum = crypto.createHash('sha256').update(parsed.file.buffer).digest('hex');
    const forceDuplicate = f.allowDuplicate === 'true';
    if (!forceDuplicate) {
      const existingChecksum = await supabase
        .from('historical_media')
        .select('record_id')
        .eq('sha256_checksum', sha256Checksum)
        .limit(1)
        .maybeSingle();
      if (!existingChecksum.error && existingChecksum.data?.record_id) {
        return res.status(409).json({
          error: 'An identical file (matching SHA-256 checksum) is already stored in the archive.',
          duplicateRecordId: existingChecksum.data.record_id,
        });
      }
    }

    const bucket = getStorageBucketName();
    try {
      await ensurePrivateStorageBucket(supabase, bucket);
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to prepare Supabase Cloud Storage bucket.',
      });
    }

    const eventDate = deps.cleanNullableStr(f.eventDate || f.dateTaken, 60);
    const eventYear = extractYear(eventDate);
    const yearSegment = eventYear ? String(eventYear) : 'undated';
    const safeOrigName = sanitizeStorageFilename(parsed.file.filename, detected.ext);
    const objectUuid = crypto.randomUUID();
    const storagePath = `documents/${documentCategory}/${yearSegment}/${objectUuid}_${safeOrigName}`;

    // Upload raw archival binary to Supabase Cloud Storage (never stored inside PostgreSQL rows)
    const uploadRes = await supabase.storage.from(bucket).upload(storagePath, parsed.file.buffer, {
      contentType: detected.mimeType,
      cacheControl: '3600',
      upsert: false,
    });
    if (uploadRes.error) {
      return res.status(502).json({
        error: `Cloud storage upload failed: ${uploadRes.error.message}`,
      });
    }

    const taggedPeople = deps.cleanStrArray(f.taggedPeople, 30, 120);
    const taggedPlaces = deps.cleanStrArray(f.taggedPlaces, 30, 120);
    const taggedDates = deps.cleanStrArray(f.taggedDates, 20, 60);
    const taggedEvents = deps.cleanStrArray(f.taggedEvents, 20, 120);

    const collectionId = deps.isUuid(f.collectionId) ? f.collectionId : null;
    const repositoryId = deps.isUuid(f.repositoryId) ? f.repositoryId : null;
    const isLiving = f.isLiving === 'true' || f.isLiving === '1';
    const isPrivate = f.isPrivate === 'true' || f.isPrivate === '1' || isLiving;
    const isPublic = isPrivate ? false : f.isPublic !== 'false';
    const allowDownload = f.allowDownload !== 'false' && !isPrivate && !isLiving;

    const primaryPerson = taggedPeople[0] || title;
    const nameParts = splitNameParts(primaryPerson);
    const eventLocation = deps.cleanNullableStr(f.eventLocation, 200) || taggedPlaces[0] || null;
    const country = deps.cleanNullableStr(f.country, 100);
    const stateProvince = deps.cleanNullableStr(f.stateProvince, 100);
    const county = deps.cleanNullableStr(f.county, 100);
    const city = deps.cleanNullableStr(f.city, 100);
    const referenceCode = deps.cleanNullableStr(f.referenceCode, 140);
    const sourceTitle = deps.cleanNullableStr(f.sourceTitle, 220) || title;
    const caption = deps.cleanNullableStr(f.caption, 2000);
    const photographerOrCreator = deps.cleanNullableStr(f.photographerOrCreator, 160);

    const dedupeHash = crypto
      .createHash('sha256')
      .update(`${documentCategory}|${title.toLowerCase()}|${sha256Checksum}`)
      .digest('hex');

    const recordPayload: Record<string, unknown> = {
      collection_id: collectionId,
      repository_id: repositoryId,
      module_type: 'media',
      subtype: documentCategory,
      full_name: title,
      first_name: nameParts.firstName,
      middle_name: nameParts.middleName,
      surname: nameParts.surname,
      name_variants: expandNameVariants(nameParts.firstName, nameParts.middleName, nameParts.surname),
      surname_soundex: soundex(nameParts.surname),
      first_name_soundex: soundex(nameParts.firstName),
      event_date: eventDate,
      event_year: eventYear,
      event_location: eventLocation,
      country,
      state_province: stateProvince,
      county,
      city,
      related_names: taggedPeople,
      reference_code: referenceCode,
      source_title: sourceTitle,
      source_url: sourceUrl,
      license_note: `${licenseType}: ${rightsStatement}`.slice(0, 300),
      transcript: caption,
      is_living: isLiving,
      is_private: isPrivate,
      is_public: isPublic,
      dedupe_hash: dedupeHash,
      created_by: user.uid,
    };

    let insertedRec = await supabase.from('historical_records').insert(recordPayload).select('*').single();
    if (insertedRec.error && deps.isMissingColumnError(insertedRec.error)) {
      delete recordPayload.city;
      insertedRec = await supabase.from('historical_records').insert(recordPayload).select('*').single();
    }

    if (insertedRec.error || !insertedRec.data?.id) {
      // Clean up orphaned cloud storage file if DB insert fails
      await supabase.storage.from(bucket).remove([storagePath]);
      return res.status(500).json({ error: 'Uploaded file was rolled back because record metadata failed to save.' });
    }

    const recordId = String(insertedRec.data.id);
    const fullMediaPayload: Record<string, unknown> = {
      record_id: recordId,
      media_type: mediaType,
      document_category: documentCategory,
      file_url: null,
      storage_bucket: bucket,
      storage_path: storagePath,
      mime_type: detected.mimeType,
      original_filename: safeOrigName,
      file_size_bytes: parsed.file.buffer.length,
      sha256_checksum: sha256Checksum,
      photographer_or_creator: photographerOrCreator,
      date_taken: eventDate,
      caption,
      rights_statement: rightsStatement,
      license_type: licenseType,
      rights_confirmed: true,
      allow_download: allowDownload,
      tagged_people: taggedPeople,
      tagged_places: taggedPlaces,
      tagged_dates: taggedDates,
      tagged_events: taggedEvents,
      uploaded_by: user.email || user.uid,
      updated_at: new Date().toISOString(),
    };

    let mediaInsert = await supabase.from('historical_media').insert(fullMediaPayload);
    if (mediaInsert.error && deps.isMissingColumnError(mediaInsert.error)) {
      mediaInsert = await supabase.from('historical_media').insert({
        record_id: recordId,
        media_type: mediaType,
        file_url: null,
        storage_path: storagePath,
        mime_type: detected.mimeType,
        photographer_or_creator: photographerOrCreator,
        date_taken: eventDate,
        caption,
        rights_statement: `${licenseType}: ${rightsStatement}`.slice(0, 240),
      });
    }

    if (mediaInsert.error) {
      await supabase.from('historical_records').delete().eq('id', recordId);
      await supabase.storage.from(bucket).remove([storagePath]);
      return res.status(500).json({ error: 'Failed to save document storage metadata; upload rolled back.' });
    }

    await supabase.from('source_citations').insert({
      record_id: recordId,
      collection_id: collectionId,
      repository_id: repositoryId,
      citation_text: `${sourceTitle}${eventDate ? `, ${eventDate}` : ''}${eventLocation ? `, ${eventLocation}` : ''} (${rightsStatement})`.slice(0, 500),
      source_title: sourceTitle,
      source_url: sourceUrl,
      reference_code: referenceCode,
      confidence: 'primary',
      accessed_at: new Date().toISOString().slice(0, 10),
      created_by: user.uid,
    });

    if (collectionId) {
      const colCount = await supabase
        .from('historical_records')
        .select('id', { count: 'exact', head: true })
        .eq('collection_id', collectionId);
      await supabase
        .from('historical_collections')
        .update({ record_count: colCount.count ?? 0, updated_at: new Date().toISOString() })
        .eq('id', collectionId);
    }

    await deps.writeAuditLog(supabase, user, 'upload_archival_media', 'historical_media', recordId, {
      documentCategory,
      mimeType: detected.mimeType,
      fileSizeBytes: parsed.file.buffer.length,
      storagePath,
      sha256Checksum,
      licenseType,
    });

    return res.status(201).json({
      recordId,
      storageBucket: bucket,
      storagePath,
      mimeType: detected.mimeType,
      originalFilename: safeOrigName,
      fileSizeBytes: parsed.file.buffer.length,
      sha256Checksum,
      allowDownload,
      previewUrl: `/api/historical-db/media/${recordId}/file`,
    });
  });

  // 3. Access-Checked Signed URL / Permission Descriptor (keeps storage bucket private & respects allow_download)
  app.get('/api/historical-db/media/:id/access', async (req: Request, res: Response) => {
    const supabase = deps.getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid document id.' });

    const user = await deps.verifyFirebaseUser(req);
    const admin = await deps.isAdminUser(supabase, user);

    try {
      const [recRes, mediaRes] = await Promise.all([
        supabase.from('historical_records').select('*').eq('id', req.params.id).maybeSingle(),
        supabase.from('historical_media').select('*').eq('record_id', req.params.id).maybeSingle(),
      ]);

      if (recRes.error || !recRes.data || mediaRes.error || !mediaRes.data) {
        return res.status(404).json({ error: 'Archival document not found.' });
      }

      const rec = recRes.data as Record<string, unknown>;
      const media = mediaRes.data as Record<string, unknown>;
      const redacted = redactLivingRecord(rec as unknown as RecordCandidateRow, admin);

      if (!admin && (!rec.is_public || rec.is_private || redacted.is_living || media.rights_confirmed !== true)) {
        return res.status(403).json({ error: 'Access denied for private, living-individual, or rights-unconfirmed material.' });
      }

      if (!admin && rec.collection_id) {
        const col = await supabase
          .from('historical_collections')
          .select('is_public, approval_status')
          .eq('id', rec.collection_id)
          .maybeSingle();
        if (col.data && (!col.data.is_public || (col.data.approval_status && col.data.approval_status !== 'approved'))) {
          return res.status(403).json({ error: 'This collection has not yet been approved for member viewing.' });
        }
      }

      const allowDownload = admin || media.allow_download !== false;
      const mimeType = typeof media.mime_type === 'string' ? media.mime_type : 'application/octet-stream';
      const origName = typeof media.original_filename === 'string' ? media.original_filename : 'archival-document';
      const storagePath = typeof media.storage_path === 'string' ? media.storage_path : null;
      const bucket = typeof media.storage_bucket === 'string' ? media.storage_bucket : getStorageBucketName();
      const externalUrl = typeof media.file_url === 'string' ? deps.cleanSafeUrl(media.file_url) : null;

      let signedPreviewUrl: string | null = null;
      let signedDownloadUrl: string | null = null;

      if (storagePath) {
        const previewSigned = await supabase.storage.from(bucket).createSignedUrl(storagePath, 300);
        if (!previewSigned.error && previewSigned.data?.signedUrl) {
          signedPreviewUrl = previewSigned.data.signedUrl;
        }
        if (allowDownload) {
          const dlSigned = await supabase.storage.from(bucket).createSignedUrl(storagePath, 300, {
            download: origName,
          });
          if (!dlSigned.error && dlSigned.data?.signedUrl) {
            signedDownloadUrl = dlSigned.data.signedUrl;
          }
        }
      } else if (externalUrl) {
        signedPreviewUrl = externalUrl;
        signedDownloadUrl = allowDownload ? externalUrl : null;
      }

      return res.json({
        recordId: req.params.id,
        mimeType,
        originalFilename: origName,
        allowDownload,
        isImage: mimeType.startsWith('image/'),
        isPdf: mimeType === 'application/pdf',
        previewUrl: signedPreviewUrl || (storagePath ? `/api/historical-db/media/${req.params.id}/file` : externalUrl),
        downloadUrl: allowDownload
          ? signedDownloadUrl || (storagePath ? `/api/historical-db/media/${req.params.id}/file?download=1` : externalUrl)
          : null,
      });
    } catch (err) {
      console.error('Media access error:', err);
      return res.status(500).json({ error: 'Unable to authorize document viewing.' });
    }
  });

  // 4. Streaming Proxy Route from Cloud Storage (supports direct image/PDF rendering & enforced download permissions)
  app.get('/api/historical-db/media/:id/file', async (req: Request, res: Response) => {
    const supabase = deps.getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Supabase PostgreSQL is not configured.' });
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid document id.' });

    const user = await deps.verifyFirebaseUser(req);
    const admin = await deps.isAdminUser(supabase, user);
    const wantsDownload = req.query.download === '1' || req.query.download === 'true';

    try {
      const [recRes, mediaRes] = await Promise.all([
        supabase.from('historical_records').select('*').eq('id', req.params.id).maybeSingle(),
        supabase.from('historical_media').select('*').eq('record_id', req.params.id).maybeSingle(),
      ]);

      if (recRes.error || !recRes.data || mediaRes.error || !mediaRes.data) {
        return res.status(404).json({ error: 'Archival file not found.' });
      }

      const rec = recRes.data as Record<string, unknown>;
      const media = mediaRes.data as Record<string, unknown>;
      const redacted = redactLivingRecord(rec as unknown as RecordCandidateRow, admin);

      if (!admin && (!rec.is_public || rec.is_private || redacted.is_living || media.rights_confirmed !== true)) {
        return res.status(403).json({ error: 'Access denied for private, living-individual, or rights-unconfirmed material.' });
      }

      if (!admin && rec.collection_id) {
        const col = await supabase
          .from('historical_collections')
          .select('is_public, approval_status')
          .eq('id', rec.collection_id)
          .maybeSingle();
        if (col.data && (!col.data.is_public || (col.data.approval_status && col.data.approval_status !== 'approved'))) {
          return res.status(403).json({ error: 'This collection is pending approval.' });
        }
      }

      const allowDownload = admin || media.allow_download !== false;
      if (wantsDownload && !allowDownload) {
        return res.status(403).json({ error: 'Downloads are disabled by the rights holder for this document.' });
      }

      const storagePath = typeof media.storage_path === 'string' ? media.storage_path : null;
      const bucket = typeof media.storage_bucket === 'string' ? media.storage_bucket : getStorageBucketName();
      if (!storagePath) {
        const externalUrl = typeof media.file_url === 'string' ? deps.cleanSafeUrl(media.file_url) : null;
        if (externalUrl) return res.redirect(externalUrl);
        return res.status(404).json({ error: 'No stored file associated with this record.' });
      }

      const downloaded = await supabase.storage.from(bucket).download(storagePath);
      if (downloaded.error || !downloaded.data) {
        return res.status(404).json({ error: 'Cloud storage object could not be retrieved.' });
      }

      const arrBuf = await downloaded.data.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      const rawMime = typeof media.mime_type === 'string' ? media.mime_type.toLowerCase().trim() : '';
      const isSafeInline = SAFE_INLINE_MIME_TYPES.has(rawMime);
      const effectiveMime = isSafeInline ? rawMime : 'application/octet-stream';
      const origName = sanitizeStorageFilename(
        typeof media.original_filename === 'string' ? media.original_filename : 'archival-document',
        'bin'
      ).replace(/["\r\n]/g, '_');
      const disposition = wantsDownload || !isSafeInline ? 'attachment' : 'inline';

      res.setHeader('Content-Type', effectiveMime);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader(
        'Content-Disposition',
        `${disposition}; filename="${origName}"`
      );
      return res.send(buf);
    } catch (err) {
      console.error('Stream file error:', err);
      return res.status(500).json({ error: 'Failed to stream archival file.' });
    }
  });

  // 5. Admin Update / Organize / Correct Archival Document Metadata, Tags & Permissions
  app.patch('/api/historical-db/media/:id', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid document id.' });
    const { supabase, user } = ctx;

    const recordId = req.params.id;
    const { data: existingRec } = await supabase
      .from('historical_records')
      .select('id, collection_id, is_living, is_private, is_public')
      .eq('id', recordId)
      .maybeSingle();
    if (!existingRec) {
      return res.status(404).json({ error: 'Document record not found.' });
    }

    const title = typeof req.body?.title === 'string' ? deps.cleanStr(req.body.title, 200) : '';
    const rawCat = typeof req.body?.documentCategory === 'string' ? (deps.cleanStr(req.body.documentCategory, 40) as DocumentCategory) : null;
    const documentCategory = rawCat && VALID_DOCUMENT_CATEGORIES.has(rawCat) ? rawCat : null;

    const licenseType = typeof req.body?.licenseType === 'string' ? deps.cleanStr(req.body.licenseType, 50) : null;
    const rightsStatement = typeof req.body?.rightsStatement === 'string' ? deps.cleanStr(req.body.rightsStatement, 300) : null;
    const sourceUrl = req.body?.sourceUrl !== undefined ? deps.cleanSafeUrl(req.body.sourceUrl) : undefined;

    if (req.body?.rightsConfirmed === false) {
      return res.status(400).json({ error: 'Authorized rights confirmation cannot be revoked without removing the material.' });
    }
    if (licenseType && !VALID_LICENSE_TYPES.has(licenseType)) {
      return res.status(400).json({ error: 'Invalid license type.' });
    }
    if (sourceUrl) {
      try {
        const host = new URL(sourceUrl).hostname.toLowerCase();
        if (RESTRICTED_COPYRIGHT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
          return res.status(400).json({ error: `Restricted source domain (${host}) is not permitted.` });
        }
      } catch {
        return res.status(400).json({ error: 'Invalid source URL.' });
      }
    }

    const recPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const mediaPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (title) {
      recPatch.full_name = title;
      const parts = splitNameParts(title);
      recPatch.first_name = parts.firstName;
      recPatch.middle_name = parts.middleName;
      recPatch.surname = parts.surname;
    }
    if (documentCategory) {
      recPatch.subtype = documentCategory;
      mediaPatch.document_category = documentCategory;
      mediaPatch.media_type = DOCUMENT_CATEGORY_TO_MEDIA_TYPE[documentCategory] || 'document';
    }
    if (req.body?.eventDate !== undefined) {
      const ed = deps.cleanNullableStr(req.body.eventDate, 60);
      recPatch.event_date = ed;
      recPatch.event_year = extractYear(ed);
      mediaPatch.date_taken = ed;
    }
    if (req.body?.eventLocation !== undefined) recPatch.event_location = deps.cleanNullableStr(req.body.eventLocation, 200);
    if (req.body?.country !== undefined) recPatch.country = deps.cleanNullableStr(req.body.country, 100);
    if (req.body?.stateProvince !== undefined) recPatch.state_province = deps.cleanNullableStr(req.body.stateProvince, 100);
    if (req.body?.county !== undefined) recPatch.county = deps.cleanNullableStr(req.body.county, 100);
    if (req.body?.city !== undefined) recPatch.city = deps.cleanNullableStr(req.body.city, 100);
    if (req.body?.sourceTitle !== undefined) recPatch.source_title = deps.cleanNullableStr(req.body.sourceTitle, 220);
    if (sourceUrl !== undefined) recPatch.source_url = sourceUrl;
    if (req.body?.referenceCode !== undefined) recPatch.reference_code = deps.cleanNullableStr(req.body.referenceCode, 140);
    if (req.body?.caption !== undefined) {
      const cap = deps.cleanNullableStr(req.body.caption, 2000);
      recPatch.transcript = cap;
      mediaPatch.caption = cap;
    }
    if (req.body?.photographerOrCreator !== undefined) {
      mediaPatch.photographer_or_creator = deps.cleanNullableStr(req.body.photographerOrCreator, 160);
    }
    if (licenseType) mediaPatch.license_type = licenseType;
    if (rightsStatement !== null) mediaPatch.rights_statement = rightsStatement;
    if (licenseType || rightsStatement !== null) {
      recPatch.license_note = `${licenseType || ''} ${rightsStatement || ''}`.trim().slice(0, 300) || null;
    }
    if (typeof req.body?.allowDownload === 'boolean') mediaPatch.allow_download = req.body.allowDownload;
    if (typeof req.body?.isLiving === 'boolean') recPatch.is_living = req.body.isLiving;
    if (typeof req.body?.isPrivate === 'boolean') recPatch.is_private = req.body.isPrivate;
    if (typeof req.body?.isPublic === 'boolean') recPatch.is_public = req.body.isPublic;
    // Enforce living-person and privacy invariants so living/private records can never be marked public
    const effectiveLiving =
      typeof recPatch.is_living === 'boolean' ? recPatch.is_living : Boolean(existingRec.is_living);
    const effectivePrivate =
      typeof recPatch.is_private === 'boolean' ? recPatch.is_private : Boolean(existingRec.is_private);
    if (effectiveLiving || effectivePrivate) {
      recPatch.is_private = true;
      recPatch.is_public = false;
    }

    const newColId = req.body?.collectionId === '' ? null : deps.isUuid(req.body?.collectionId) ? req.body.collectionId : undefined;
    if (newColId !== undefined) recPatch.collection_id = newColId;
    const newRepoId = req.body?.repositoryId === '' ? null : deps.isUuid(req.body?.repositoryId) ? req.body.repositoryId : undefined;
    if (newRepoId !== undefined) recPatch.repository_id = newRepoId;

    if (req.body?.taggedPeople !== undefined) {
      const tp = deps.cleanStrArray(req.body.taggedPeople, 30, 120);
      mediaPatch.tagged_people = tp;
      recPatch.related_names = tp;
    }
    if (req.body?.taggedPlaces !== undefined) mediaPatch.tagged_places = deps.cleanStrArray(req.body.taggedPlaces, 30, 120);
    if (req.body?.taggedDates !== undefined) mediaPatch.tagged_dates = deps.cleanStrArray(req.body.taggedDates, 20, 60);
    if (req.body?.taggedEvents !== undefined) mediaPatch.tagged_events = deps.cleanStrArray(req.body.taggedEvents, 20, 120);

    let recUpd = await supabase.from('historical_records').update(recPatch).eq('id', recordId);
    if (recUpd.error && deps.isMissingColumnError(recUpd.error)) {
      delete recPatch.city;
      recUpd = await supabase.from('historical_records').update(recPatch).eq('id', recordId);
    }
    if (recUpd.error) return res.status(500).json({ error: 'Failed to update record metadata.' });

    const mediaUpd = await supabase.from('historical_media').update(mediaPatch).eq('record_id', recordId);
    if (mediaUpd.error) return res.status(500).json({ error: 'Failed to update media tags or permissions.' });

    // Sync collection record counts if collection moved
    const colIdsToSync = new Set<string>();
    if (existingRec.collection_id) colIdsToSync.add(String(existingRec.collection_id));
    if (typeof newColId === 'string') colIdsToSync.add(newColId);
    for (const cid of colIdsToSync) {
      const cRes = await supabase.from('historical_records').select('id', { count: 'exact', head: true }).eq('collection_id', cid);
      await supabase
        .from('historical_collections')
        .update({ record_count: cRes.count ?? 0, updated_at: new Date().toISOString() })
        .eq('id', cid);
    }

    await deps.writeAuditLog(supabase, user, 'update_archival_media', 'historical_media', recordId, {
      fieldsUpdated: Object.keys(mediaPatch),
    });

    return res.json({ ok: true, recordId });
  });

  // 6. Admin Delete Improperly Uploaded Material (deletes cloud storage object + database record/citations)
  app.delete('/api/historical-db/media/:id', async (req: Request, res: Response) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid document id.' });
    const { supabase, user } = ctx;

    const recordId = req.params.id;
    const reason = deps.cleanStr(req.query.reason || req.body?.reason, 300) || 'Removed by administrator';

    const [recRes, mediaRes] = await Promise.all([
      supabase.from('historical_records').select('id, collection_id, full_name').eq('id', recordId).maybeSingle(),
      supabase.from('historical_media').select('storage_bucket, storage_path, original_filename').eq('record_id', recordId).maybeSingle(),
    ]);

    if (!recRes.data) {
      return res.status(404).json({ error: 'Archival material not found.' });
    }

    // Delete binary object from Supabase Cloud Storage first
    const storagePath = mediaRes.data?.storage_path as string | undefined;
    const bucket = (mediaRes.data?.storage_bucket as string | undefined) || getStorageBucketName();
    if (storagePath) {
      const rmRes = await supabase.storage.from(bucket).remove([storagePath]);
      if (rmRes.error) {
        return res.status(502).json({
          error: `Could not delete cloud storage object (${rmRes.error.message}). Record preserved for consistency.`,
        });
      }
    }

    // Cascade delete database rows
    const { error: delErr } = await supabase.from('historical_records').delete().eq('id', recordId);
    if (delErr) {
      return res.status(500).json({ error: 'Failed to remove database record after storage cleanup.' });
    }

    if (recRes.data.collection_id) {
      const cRes = await supabase
        .from('historical_records')
        .select('id', { count: 'exact', head: true })
        .eq('collection_id', recRes.data.collection_id);
      await supabase
        .from('historical_collections')
        .update({ record_count: cRes.count ?? 0, updated_at: new Date().toISOString() })
        .eq('id', recRes.data.collection_id);
    }

    await deps.writeAuditLog(supabase, user, 'remove_archival_media', 'historical_media', recordId, {
      title: recRes.data.full_name,
      storagePath: storagePath || null,
      reason,
    });

    return res.json({ ok: true, removedRecordId: recordId });
  });
}
