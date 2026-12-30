import type { CookieOptions, Express, Request, Response } from 'express';
import {
  FAMILYSEARCH_SESSION_COOKIE_NAME,
  deleteFamilySearchSession,
  getFamilySearchApiBase,
  getFamilySearchSession,
  isAllowedRequestOrigin,
  parseCookies,
  type FamilySearchSessionEntry,
} from './oauthHelpers.ts';

const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_FS_HOST_RE = /(?:^|\.)(?:familysearch\.org|fscdn\.org)$/i;

const DEFAULT_ACCEPT =
  'application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json';
const FS_JSON_CONTENT_TYPE = 'application/x-fs-v1+json';
const GEDCOMX_JSON_CONTENT_TYPE = 'application/x-gedcomx-v1+json';

interface DiscoveryRouteOptions {
  workerMode?: boolean;
  sessionCookieBase: CookieOptions;
}

function isValidId(value: string): boolean {
  return SAFE_ID_RE.test(value) && !value.includes('..') && value.length <= 128;
}

function sanitizeReason(req: Request): string {
  const raw =
    typeof req.headers['x-reason'] === 'string'
      ? req.headers['x-reason']
      : typeof req.query['reason'] === 'string'
      ? req.query['reason']
      : '';
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);
}

function isAllowedFsHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && SAFE_FS_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}

function requireSession(
  req: Request,
  res: Response,
  opts: DiscoveryRouteOptions,
  requireOrigin = false
): { sid: string | undefined; session: FamilySearchSessionEntry } | null {
  if (requireOrigin && !isAllowedRequestOrigin(req.headers.origin, opts.workerMode)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return null;
  }
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
  const session = getFamilySearchSession(sid);
  if (!session) {
    res.status(401).json({ error: 'Not connected to FamilySearch.' });
    return null;
  }
  return { sid, session };
}

function clearExpiredSession(
  sid: string | undefined,
  res: Response,
  opts: DiscoveryRouteOptions
): void {
  deleteFamilySearchSession(sid);
  res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, opts.sessionCookieBase);
}

function appendAllowedQueryParams(
  target: URLSearchParams,
  query: Request['query'],
  allowedKeys: string[]
): void {
  for (const key of allowedKeys) {
    const value = query[key];
    if (typeof value === 'string' && value.trim()) {
      target.set(key, value.trim().slice(0, 500));
    }
  }
}

async function forwardJsonRequest(
  req: Request,
  res: Response,
  opts: DiscoveryRouteOptions,
  config: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    upstreamPath: string;
    query?: URLSearchParams;
    accept?: string;
    contentType?: string;
    includeBody?: boolean;
    includeReason?: boolean;
    requireOrigin?: boolean;
    emptyOkPayload?: Record<string, unknown>;
    errorLabel: string;
  }
): Promise<void> {
  const auth = requireSession(req, res, opts, Boolean(config.requireOrigin));
  if (!auth) return;

  const qs = config.query?.toString();
  const url = `${getFamilySearchApiBase()}${config.upstreamPath}${qs ? `?${qs}` : ''}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.session.accessToken}`,
    Accept: config.accept ?? DEFAULT_ACCEPT,
  };

  const rawAcceptLang = req.headers['accept-language'];
  if (typeof rawAcceptLang === 'string') {
    const cleanLang = rawAcceptLang.replace(/[\r\n]+/g, ' ').trim().slice(0, 64);
    if (cleanLang && /^[A-Za-z0-9,.;=\-\s]+$/.test(cleanLang)) {
      headers['Accept-Language'] = cleanLang;
    }
  }

  if (config.includeReason) {
    const reason = sanitizeReason(req);
    if (reason) headers['X-Reason'] = reason;
  }

  let body: string | undefined;
  if (config.includeBody) {
    let parsedBody: unknown = req.body;
    if (parsedBody === undefined) {
      const jsonChunks: Buffer[] = [];
      let jsonBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        jsonBytes += buf.length;
        if (jsonBytes > 2 * 1024 * 1024) {
          res.status(413).json({ error: 'JSON request payload exceeds 2MB limit.' });
          return;
        }
        jsonChunks.push(buf);
      }
      if (jsonBytes > 0) {
        try {
          parsedBody = JSON.parse(Buffer.concat(jsonChunks).toString('utf8'));
        } catch {
          res.status(400).json({ error: 'Invalid JSON request body.' });
          return;
        }
      }
    }
    if (parsedBody !== undefined) {
      if (typeof parsedBody !== 'object' || parsedBody === null || Array.isArray(parsedBody)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }
      headers['Content-Type'] = config.contentType ?? FS_JSON_CONTENT_TYPE;
      body = JSON.stringify(parsedBody);
    }
  }

  try {
    const upstream = await fetch(url, {
      method: config.method,
      headers,
      body,
      signal: AbortSignal.timeout(12000),
    });

    if (upstream.status === 401) {
      clearExpiredSession(auth.sid, res, opts);
      res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      return;
    }

    if (upstream.status === 404 || upstream.status === 410) {
      res.status(upstream.status).json({ error: `${config.errorLabel} was not found.` });
      return;
    }

    if (upstream.status === 204) {
      res.status(200).json(config.emptyOkPayload ?? { ok: true });
      return;
    }

    const rawText = await upstream.text();
    let parsed: Record<string, unknown> | null = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (!upstream.ok) {
      const upstreamError =
        (parsed?.['error_description'] as string | undefined) ||
        (parsed?.['error'] as string | undefined) ||
        `FamilySearch ${config.errorLabel} returned HTTP ${upstream.status}.`;
      res.status(upstream.status === 403 ? 403 : 400).json({ error: upstreamError });
      return;
    }

    const rawLocation = upstream.headers.get('location') || '';
    const location = rawLocation && isAllowedFsHttpsUrl(rawLocation) ? rawLocation : '';
    const entityId =
      upstream.headers.get('x-entity-id') || upstream.headers.get('x-entity-forwarded-id') || '';
    if (location) {
      res.setHeader('X-FS-Location', location);
    }
    if (entityId) {
      res.setHeader('X-Entity-Id', entityId);
    }
    if (parsed) {
      res.status(upstream.status).json(parsed);
      return;
    }

    res.status(upstream.status).json({
      ...(config.emptyOkPayload ?? { ok: true }),
      ...(entityId ? { entityId } : {}),
      ...(location ? { location } : {}),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : `Failed to call FamilySearch ${config.errorLabel}.`,
    });
  }
}

export function registerFamilySearchDiscoveryRoutes(
  app: Express,
  opts: DiscoveryRouteOptions
): void {
  // ── Couple Relationships ────────────────────────────────────────────────────

  // Register HEAD before GET so Express routes HEAD requests here.
  app.head('/api/familysearch/couple-relationships/:crid', async (req, res) => {
    const auth = requireSession(req, res, opts);
    if (!auth) return;

    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).end();
      return;
    }

    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['persons']);
    const queryStr = qs.toString();

    try {
      const upstream = await fetch(
        `${getFamilySearchApiBase()}/platform/tree/couple-relationships/${encodeURIComponent(crid)}${queryStr ? `?${queryStr}` : ''}`,
        {
          method: 'HEAD',
          headers: {
            Authorization: `Bearer ${auth.session.accessToken}`,
            Accept: DEFAULT_ACCEPT,
          },
          signal: AbortSignal.timeout(8000),
        }
      );

      if (upstream.status === 401) {
        clearExpiredSession(auth.sid, res, opts);
        res.status(401).end();
        return;
      }

      const passHeaders = ['etag', 'last-modified', 'allow', 'x-entity-id', 'content-type'];
      for (const name of passHeaders) {
        const val = upstream.headers.get(name);
        if (val) res.setHeader(name, val);
      }
      res.status(upstream.status).end();
    } catch {
      res.status(500).end();
    }
  });

  app.get('/api/familysearch/couple-relationships/:crid', async (req, res) => {
    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: 'Invalid Couple Relationship ID.' });
      return;
    }
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['persons']);
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}`,
      query: qs,
      errorLabel: `couple relationship ${crid}`,
    });
  });

  app.post('/api/familysearch/couple-relationships/:crid', async (req, res) => {
    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: 'Invalid Couple Relationship ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'POST',
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}`,
      contentType: FS_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, coupleRelationshipId: crid },
      errorLabel: `couple relationship ${crid}`,
    });
  });

  app.delete('/api/familysearch/couple-relationships/:crid', async (req, res) => {
    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: 'Invalid Couple Relationship ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'DELETE',
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}`,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, coupleRelationshipId: crid, deleted: true },
      errorLabel: `couple relationship ${crid}`,
    });
  });

  app.delete(
    '/api/familysearch/couple-relationships/:crid/conclusions/:cid',
    async (req, res) => {
      const crid = String(req.params['crid'] ?? '').trim();
      const cid = String(req.params['cid'] ?? '').trim();
      if (!isValidId(crid) || !isValidId(cid)) {
        res.status(400).json({ error: 'Invalid Couple Relationship or Conclusion ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'DELETE',
        upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/conclusions/${encodeURIComponent(cid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, coupleRelationshipId: crid, conclusionId: cid, deleted: true },
        errorLabel: `couple relationship conclusion ${cid}`,
      });
    }
  );

  app.get('/api/familysearch/couple-relationships/:crid/source-references', async (req, res) => {
    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: 'Invalid Couple Relationship ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/source-references`,
      errorLabel: `couple relationship source references for ${crid}`,
    });
  });

  app.post('/api/familysearch/couple-relationships/:crid/source-references', async (req, res) => {
    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: 'Invalid Couple Relationship ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'POST',
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/source-references`,
      contentType: GEDCOMX_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, coupleRelationshipId: crid },
      errorLabel: `couple relationship source reference for ${crid}`,
    });
  });

  app.delete(
    '/api/familysearch/couple-relationships/:crid/source-references/:srid',
    async (req, res) => {
      const crid = String(req.params['crid'] ?? '').trim();
      const srid = String(req.params['srid'] ?? '').trim();
      if (!isValidId(crid) || !isValidId(srid)) {
        res.status(400).json({ error: 'Invalid Couple Relationship or Source Reference ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'DELETE',
        upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/source-references/${encodeURIComponent(srid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: {
          ok: true,
          coupleRelationshipId: crid,
          sourceReferenceId: srid,
          deleted: true,
        },
        errorLabel: `couple relationship source reference ${srid}`,
      });
    }
  );

  app.get('/api/familysearch/couple-relationships/:crid/sources', async (req, res) => {
    const crid = String(req.params['crid'] ?? '').trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: 'Invalid Couple Relationship ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/sources`,
      errorLabel: `couple relationship sources for ${crid}`,
    });
  });

  // ── Child-and-Parents Sources ───────────────────────────────────────────────

  app.get(
    '/api/familysearch/child-and-parents-relationships/:caprid/sources',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'GET',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/sources`,
        errorLabel: `child-and-parents sources for ${caprid}`,
      });
    }
  );

  app.get(
    '/api/familysearch/child-and-parents-relationships/:caprid/notes',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'GET',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes`,
        errorLabel: `child-and-parents notes for ${caprid}`,
      });
    }
  );

  app.post(
    '/api/familysearch/child-and-parents-relationships/:caprid/notes',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'POST',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes`,
        contentType: FS_JSON_CONTENT_TYPE,
        includeBody: true,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, childAndParentsRelationshipId: caprid },
        errorLabel: `child-and-parents note creation for ${caprid}`,
      });
    }
  );

  app.get(
    '/api/familysearch/child-and-parents-relationships/:caprid/notes/:nid',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      const nid = String(req.params['nid'] ?? '').trim();
      if (!isValidId(caprid) || !isValidId(nid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship or Note ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'GET',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes/${encodeURIComponent(nid)}`,
        errorLabel: `child-and-parents note ${nid}`,
      });
    }
  );

  app.delete(
    '/api/familysearch/child-and-parents-relationships/:caprid/notes/:nid',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      const nid = String(req.params['nid'] ?? '').trim();
      if (!isValidId(caprid) || !isValidId(nid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship or Note ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'DELETE',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes/${encodeURIComponent(nid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, childAndParentsRelationshipId: caprid, noteId: nid, deleted: true },
        errorLabel: `child-and-parents note ${nid}`,
      });
    }
  );

  app.get(
    '/api/familysearch/child-and-parents-relationships/:caprid/source-references',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'GET',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/source-references`,
        errorLabel: `child-and-parents source references for ${caprid}`,
      });
    }
  );

  app.post(
    '/api/familysearch/child-and-parents-relationships/:caprid/source-references',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'POST',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/source-references`,
        contentType: FS_JSON_CONTENT_TYPE,
        includeBody: true,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, childAndParentsRelationshipId: caprid },
        errorLabel: `child-and-parents source reference creation for ${caprid}`,
      });
    }
  );

  app.delete(
    '/api/familysearch/child-and-parents-relationships/:caprid/source-references/:srid',
    async (req, res) => {
      const caprid = String(req.params['caprid'] ?? '').trim();
      const srid = String(req.params['srid'] ?? '').trim();
      if (!isValidId(caprid) || !isValidId(srid)) {
        res.status(400).json({ error: 'Invalid Child-and-Parents Relationship or Source Reference ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'DELETE',
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/source-references/${encodeURIComponent(srid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: {
          ok: true,
          childAndParentsRelationshipId: caprid,
          sourceReferenceId: srid,
          deleted: true,
        },
        errorLabel: `child-and-parents source reference ${srid}`,
      });
    }
  );

  // ── Person Portrait & Sources ───────────────────────────────────────────────

  app.get('/api/familysearch/persons/:pid/portrait', async (req, res) => {
    const auth = requireSession(req, res, opts);
    if (!auth) return;

    const pid = String(req.params['pid'] ?? '').trim();
    if (!isValidId(pid)) {
      res.status(400).json({ error: 'Invalid Person ID.' });
      return;
    }

    const qs = new URLSearchParams();
    const rawDefault = typeof req.query['default'] === 'string' ? req.query['default'].trim() : '';
    if (rawDefault) {
      if (!isAllowedFsHttpsUrl(rawDefault)) {
        res.status(400).json({ error: 'Invalid default portrait URL.' });
        return;
      }
      qs.set('default', rawDefault);
    }

    try {
      const queryStr = qs.toString();
      const upstream = await fetch(
        `${getFamilySearchApiBase()}/platform/tree/persons/${encodeURIComponent(pid)}/portrait${queryStr ? `?${queryStr}` : ''}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${auth.session.accessToken}`,
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(10000),
        }
      );

      if (upstream.status === 401) {
        clearExpiredSession(auth.sid, res, opts);
        res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
        return;
      }

      if (upstream.status === 204 || upstream.status === 404) {
        res.status(upstream.status).end();
        return;
      }

      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location') || '';
        if (!isAllowedFsHttpsUrl(location)) {
          res.status(502).json({ error: 'Unexpected portrait redirect target.' });
          return;
        }
        res.json({ personId: pid, portraitUrl: location });
        return;
      }

      if (!upstream.ok) {
        res.status(upstream.status === 403 ? 403 : 400).json({
          error: `FamilySearch portrait lookup returned HTTP ${upstream.status}.`,
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      if (!/^image\//i.test(contentType)) {
        res.status(502).json({ error: 'Unexpected portrait content type.' });
        return;
      }
      const bytes = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(bytes);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to fetch person portrait.',
      });
    }
  });

  app.delete('/api/familysearch/persons/:pid/portrait', async (req, res) => {
    const pid = String(req.params['pid'] ?? '').trim();
    if (!isValidId(pid)) {
      res.status(400).json({ error: 'Invalid Person ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'DELETE',
      upstreamPath: `/platform/tree/persons/${encodeURIComponent(pid)}/portrait`,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, personId: pid, portraitDeleted: true },
      errorLabel: `portrait for ${pid}`,
    });
  });

  app.get('/api/familysearch/persons/:pid/sources', async (req, res) => {
    const pid = String(req.params['pid'] ?? '').trim();
    if (!isValidId(pid)) {
      res.status(400).json({ error: 'Invalid Person ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: `/platform/tree/persons/${encodeURIComponent(pid)}/sources`,
      errorLabel: `sources for ${pid}`,
    });
  });

  app.get('/api/familysearch/source-references', async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['description', 'source']);
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/tree/source-references',
      query: qs,
      errorLabel: 'source references query',
    });
  });

  // ── Preferred Parent & Spouse Relationships ─────────────────────────────────

  for (const kind of ['parent', 'spouse'] as const) {
    const routePath = `/api/familysearch/users/:uid/preferred-${kind}-relationships/:pid`;
    const upstreamKind = `preferred-${kind}-relationships`;

    app.get(routePath, async (req, res) => {
      const uid = String(req.params['uid'] ?? '').trim();
      const pid = String(req.params['pid'] ?? '').trim();
      if (!isValidId(uid) || !isValidId(pid)) {
        res.status(400).json({ error: 'Invalid User ID or Person ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'GET',
        upstreamPath: `/platform/tree/users/${encodeURIComponent(uid)}/${upstreamKind}/${encodeURIComponent(pid)}`,
        errorLabel: `preferred ${kind} relationship`,
      });
    });

    app.put(routePath, async (req, res) => {
      const uid = String(req.params['uid'] ?? '').trim();
      const pid = String(req.params['pid'] ?? '').trim();
      if (!isValidId(uid) || !isValidId(pid)) {
        res.status(400).json({ error: 'Invalid User ID or Person ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'PUT',
        upstreamPath: `/platform/tree/users/${encodeURIComponent(uid)}/${upstreamKind}/${encodeURIComponent(pid)}`,
        contentType: FS_JSON_CONTENT_TYPE,
        includeBody: req.body !== undefined && Object.keys(req.body ?? {}).length > 0,
        requireOrigin: true,
        emptyOkPayload: { ok: true, userId: uid, personId: pid, kind },
        errorLabel: `preferred ${kind} relationship`,
      });
    });

    app.delete(routePath, async (req, res) => {
      const uid = String(req.params['uid'] ?? '').trim();
      const pid = String(req.params['pid'] ?? '').trim();
      if (!isValidId(uid) || !isValidId(pid)) {
        res.status(400).json({ error: 'Invalid User ID or Person ID.' });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: 'DELETE',
        upstreamPath: `/platform/tree/users/${encodeURIComponent(uid)}/${upstreamKind}/${encodeURIComponent(pid)}`,
        requireOrigin: true,
        emptyOkPayload: { ok: true, userId: uid, personId: pid, kind, deleted: true },
        errorLabel: `preferred ${kind} relationship`,
      });
    });
  }

  // ── Agents, User History & Collection Resources ─────────────────────────────

  app.get('/api/familysearch/users/agents/:uid', async (req, res) => {
    const uid = String(req.params['uid'] ?? '').trim();
    if (!isValidId(uid)) {
      res.status(400).json({ error: 'Invalid Agent/User ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: `/platform/users/agents/${encodeURIComponent(uid)}`,
      errorLabel: `agent ${uid}`,
    });
  });

  app.get('/api/familysearch/users/:uid/history', async (req, res) => {
    const uid = String(req.params['uid'] ?? '').trim();
    if (!isValidId(uid)) {
      res.status(400).json({ error: 'Invalid User ID.' });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: `/platform/users/${encodeURIComponent(uid)}/history`,
      errorLabel: `user history for ${uid}`,
    });
  });

  app.post('/api/familysearch/tree/relationships', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'POST',
      upstreamPath: '/platform/tree/relationships',
      contentType: FS_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: 'relationship creation',
    });
  });

  app.get('/api/familysearch/memories', async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['start', 'count', 'type']);
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/memories/memories',
      query: qs,
      errorLabel: 'memories collection',
    });
  });

  app.post('/api/familysearch/memories', async (req, res) => {
    const auth = requireSession(req, res, opts, true);
    if (!auth) return;

    const ALLOWED_MEMORY_CONTENT_TYPES = new Set([
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/tiff',
      'image/webp',
      'image/bmp',
      'application/pdf',
      'text/plain',
      'text/html',
      'application/json',
      'application/x-fs-v1+json',
      'application/x-gedcomx-v1+json',
      'multipart/form-data',
      'multipart/mixed',
    ]);

    const fullContentTypeHeader = String(req.headers['content-type'] || 'application/octet-stream');
    const rawContentType = fullContentTypeHeader.split(';')[0].trim().toLowerCase();
    if (!ALLOWED_MEMORY_CONTENT_TYPES.has(rawContentType)) {
      res.status(400).json({ error: 'Unsupported memory upload content type.' });
      return;
    }

    let outgoingContentType = rawContentType;
    if (rawContentType === 'multipart/form-data' || rawContentType === 'multipart/mixed') {
      const boundaryMatch = fullContentTypeHeader.match(/;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i);
      const boundary = (boundaryMatch?.[1] || boundaryMatch?.[2] || '').trim();
      if (!boundary || boundary.length > 70 || !/^[A-Za-z0-9'()+_,-./:=?]+$/.test(boundary)) {
        res.status(400).json({ error: 'Invalid or missing multipart boundary.' });
        return;
      }
      outgoingContentType = `${rawContentType}; boundary=${boundary}`;
    }

    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['title', 'description', 'filename', 'type']);
    const queryStr = qs.toString();

    const ALLOWED_ACCEPT_TYPES = new Set([
      'application/json',
      'application/x-fs-v1+json',
      'application/x-gedcomx-v1+json',
      'application/x-fs-v1+xml',
      'application/x-gedcomx-v1+xml',
      'application/xml',
    ]);
    const requestedAccept = String(req.headers['accept'] || '').trim().toLowerCase();
    const outgoingAccept = ALLOWED_ACCEPT_TYPES.has(requestedAccept)
      ? requestedAccept
      : 'application/x-fs-v1+json, application/json';

    const headers: Record<string, string> = {
      Authorization: `Bearer ${auth.session.accessToken}`,
      Accept: outgoingAccept,
      'Content-Type': outgoingContentType,
    };

    const rawDisposition =
      typeof req.headers['content-disposition'] === 'string'
        ? req.headers['content-disposition']
        : '';
    const fnMatch = rawDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)["']?/i);
    const rawFilename =
      fnMatch?.[1]?.trim() ||
      (typeof req.query['filename'] === 'string' ? req.query['filename'].trim() : '');
    if (rawFilename) {
      const safeFilename = rawFilename
        .replace(/^.*[\\/]/, '')
        .replace(/["\\\r\n;]+/g, '')
        .trim()
        .slice(0, 120);
      if (safeFilename) {
        headers['Content-Disposition'] = `attachment; filename="${safeFilename}"`;
      }
    }

    const reason = sanitizeReason(req);
    if (reason) {
      headers['X-Reason'] = reason;
    }

    let outgoingBody: string | Buffer;
    if (
      rawContentType === 'application/json' ||
      rawContentType === 'application/x-fs-v1+json' ||
      rawContentType === 'application/x-gedcomx-v1+json'
    ) {
      let jsonBody: unknown = req.body;
      if (jsonBody === undefined) {
        const jsonChunks: Buffer[] = [];
        let jsonBytes = 0;
        for await (const chunk of req) {
          const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
          jsonBytes += buf.length;
          if (jsonBytes > 2 * 1024 * 1024) {
            res.status(413).json({ error: 'JSON memory payload exceeds 2MB limit.' });
            return;
          }
          jsonChunks.push(buf);
        }
        try {
          jsonBody = JSON.parse(Buffer.concat(jsonChunks).toString('utf8'));
        } catch {
          res.status(400).json({ error: 'Invalid JSON request body.' });
          return;
        }
      }
      if (typeof jsonBody !== 'object' || jsonBody === null || Array.isArray(jsonBody)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }
      outgoingBody = JSON.stringify(jsonBody);
    } else {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxUploadBytes = 15 * 1024 * 1024;
      for await (const chunk of req) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > maxUploadBytes) {
          res.status(413).json({ error: 'Memory file upload exceeds 15MB limit.' });
          return;
        }
        chunks.push(buf);
      }
      if (totalBytes === 0) {
        res.status(400).json({ error: 'Memory file upload body is empty.' });
        return;
      }
      outgoingBody = Buffer.concat(chunks);
    }

    try {
      const upstream = await fetch(
        `${getFamilySearchApiBase()}/platform/memories/memories${queryStr ? `?${queryStr}` : ''}`,
        {
          method: 'POST',
          headers,
          body: outgoingBody as unknown as BodyInit,
          signal: AbortSignal.timeout(30000),
        }
      );

      if (upstream.status === 401) {
        clearExpiredSession(auth.sid, res, opts);
        res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
        return;
      }

      const rawText = await upstream.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!upstream.ok) {
        const upstreamError =
          (parsed?.['error_description'] as string | undefined) ||
          (parsed?.['error'] as string | undefined) ||
          `FamilySearch memory upload returned HTTP ${upstream.status}.`;
        res.status(upstream.status === 403 ? 403 : 400).json({ error: upstreamError });
        return;
      }

      const rawLocation = upstream.headers.get('location') || '';
      const location = rawLocation && isAllowedFsHttpsUrl(rawLocation) ? rawLocation : '';
      const entityId =
        upstream.headers.get('x-entity-id') || upstream.headers.get('x-entity-forwarded-id') || '';
      const entityIds = entityId
        ? entityId
            .split(',')
            .map((id) => id.trim())
            .filter(Boolean)
        : [];
      const upstreamContentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const rawXml =
        !parsed && upstreamContentType.includes('xml') && rawText.trim() ? rawText : undefined;

      res.status(upstream.status === 204 ? 200 : upstream.status).json({
        ok: true,
        uploaded: true,
        ...(location ? { location } : {}),
        ...(entityId ? { entityId } : {}),
        ...(entityIds.length > 0 ? { entityIds } : {}),
        data: parsed,
        ...(rawXml ? { rawXml } : {}),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to upload FamilySearch memory.',
      });
    }
  });

  app.get('/api/familysearch/users/current', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/users/current',
      errorLabel: 'current user',
    });
  });

  app.get('/api/familysearch/discussions', async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['start', 'count']);
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/discussions/discussions',
      query: qs,
      errorLabel: 'discussions collection',
    });
  });

  app.post('/api/familysearch/discussions', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'POST',
      upstreamPath: '/platform/discussions/discussions',
      contentType: FS_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: 'discussion creation',
    });
  });

  app.get('/api/familysearch/sources/descriptions', async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ['start', 'count']);
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/sources/descriptions',
      query: qs,
      errorLabel: 'source descriptions',
    });
  });

  app.post('/api/familysearch/sources/descriptions', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'POST',
      upstreamPath: '/platform/sources/descriptions',
      contentType: GEDCOMX_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: 'source description creation',
    });
  });

  app.get('/api/familysearch/collections/tree', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/collections/tree',
      errorLabel: 'tree collection discovery',
    });
  });

  app.get('/api/familysearch/collection', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/collection',
      errorLabel: 'platform collection discovery',
    });
  });

  app.get('/api/familysearch/names/segments', async (req, res) => {
    const fullName = typeof req.query['fullName'] === 'string' ? req.query['fullName'].trim() : '';
    if (!fullName) {
      res.status(400).json({ error: 'Missing required query parameter: fullName.' });
      return;
    }
    const qs = new URLSearchParams();
    qs.set('fullName', fullName.slice(0, 500));
    appendAllowedQueryParams(qs, req.query, ['lang']);
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/names/segments',
      query: qs,
      accept: GEDCOMX_JSON_CONTENT_TYPE,
      errorLabel: 'name segments lookup',
    });
  });

  app.post('/api/familysearch/names/segments', async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: 'POST',
      upstreamPath: '/platform/names/segments',
      contentType: GEDCOMX_JSON_CONTENT_TYPE,
      includeBody: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: 'name segments',
    });
  });

  app.get('/api/familysearch/names/script', async (req, res) => {
    const text = typeof req.query['text'] === 'string' ? req.query['text'].trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Missing required query parameter: text.' });
      return;
    }
    const qs = new URLSearchParams();
    qs.set('text', text.slice(0, 500));
    await forwardJsonRequest(req, res, opts, {
      method: 'GET',
      upstreamPath: '/platform/names/script',
      query: qs,
      accept: 'application/json',
      errorLabel: 'name script',
    });
  });
}
