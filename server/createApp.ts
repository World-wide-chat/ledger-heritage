import crypto from 'node:crypto';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import {
  FAMILYSEARCH_CALLBACK_PATH,
  FAMILYSEARCH_SESSION_COOKIE_NAME,
  FAMILYSEARCH_STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteFamilySearchSession,
  getFamilySearchApiBase,
  getFamilySearchAuthUrl,
  getFamilySearchEnvironment,
  getFamilySearchRedirectUri,
  getFamilySearchSession,
  getFamilySearchTokenUrl,
  isAllowedRequestOrigin,
  parseCookies,
  renderOAuthCallbackHtml,
  saveFamilySearchSession,
  updateFamilySearchSessionUser,
  type FamilySearchUserSummary,
} from './oauthHelpers.ts';
import { registerFamilySearchDiscoveryRoutes } from './familySearchDiscoveryRoutes.ts';
import { registerSupabaseArchiveRoutes, verifyFirebaseUser } from './supabaseArchiveRoutes.ts';
import { createApiLatencyTracker } from './databaseExpansionRoutes.ts';

function getAi(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Audio transcription requires v1beta (SDK 3.0+ defaults to v1).
function getAudioAi(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: 'v1beta',
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/mp3',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/flac',
]);

function isExcludedFamilySearchUrl(url?: string): boolean {
  if (!url) return false;
  return url.toLowerCase().includes('familysearch.org');
}

const ARCHIVE_HEADERS = {
  'User-Agent': 'HeritageLedger/1.0 (https://heritage-ledger.app; archival-research)',
  Accept: 'application/json',
};

const FAST_MODEL = 'gemini-3.5-flash-lite';
const COOLDOWN_MS = 10 * 60 * 1000;
let searchGroundingCooldownUntil = 0;
let heliumCooldownUntil = 0;

function isQuotaErrorMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return lower.includes('429') || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted');
}

function formatGeminiError(err: unknown, fallback: string): { message: string; status: number; isQuota: boolean; isTimeout: boolean } {
  const raw = err instanceof Error ? err.message : fallback;
  const lower = raw.toLowerCase();
  const isTimeout = lower.includes('timed out') || lower.includes('timeout') || lower.includes('abort');
  const isQuota = isQuotaErrorMessage(raw);

  if (isQuota) {
    return {
      message:
        'AI synthesis is temporarily paused because the Gemini free-tier quota limit was reached. You can select a billing-enabled key in Settings > Secrets to restore AI summaries.',
      status: 429,
      isQuota: true,
      isTimeout: false,
    };
  }
  if (isTimeout) {
    return {
      message: 'AI research took too long to respond and timed out. Please try again in a moment.',
      status: 504,
      isQuota: false,
      isTimeout: true,
    };
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied') || lower.includes('403')) {
    return {
      message: 'Please check your Gemini API key configuration in Settings > Secrets.',
      status: 403,
      isQuota: false,
      isTimeout: false,
    };
  }
  return {
    message: raw || fallback,
    status: 502,
    isQuota: false,
    isTimeout: false,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s.`));
    }, ms);
  });
  // Ensure late rejections from the underlying SDK promise never crash Node
  promise.catch(() => {});
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

interface SearchCandidate {
  candidateName: string;
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  occupation: string;
  spouseName: string;
  parentNames: string;
  summary: string;
  sourceTitle: string;
  sourceUrl: string;
  recordType: string;
  confidence: 'primary' | 'secondary' | 'unverified';
}

type SearchCategory =
  | 'all'
  | 'census'
  | 'military'
  | 'obituary'
  | 'cemetery'
  | 'immigration'
  | 'newspaper'
  | 'probate'
  | 'surname'
  | 'vital'
  | 'place';

const CATEGORY_PROMPT_GUIDES: Record<SearchCategory, string> = {
  all: 'census indexes, newspapers, obituaries, Find a Grave, WikiTree, Wikidata, Library of Congress, Internet Archive, and National Archives',
  census: 'historical federal and state census records (1790–1950), enumeration districts, household listings, city directories, and residency records',
  military: 'military service records, draft registration cards (WWI/WWII), enlistment rolls, pension files, unit histories, medals, and veteran burial registries',
  obituary: 'obituaries, death notices, funeral home records, memorial tributes, and local newspaper death announcements',
  cemetery: 'Find a Grave, BillionGraves, cemetery burial indexes, headstone inscriptions, plot records, and veteran markers',
  immigration: 'ship passenger manifests, Ellis Island / Castle Garden / port arrival lists, naturalization declarations, petitions, and passport applications',
  newspaper: 'Chronicling America, historic newspapers, marriage announcements, birth notices, society pages, and local news articles',
  probate: 'wills, probate court dockets, estate inventories, land deeds, tax rolls, and property transfers',
  surname: 'surname etymology, linguistic origins, historical geographic distribution, earliest documented bearers, and variant spellings',
  vital: 'birth certificates/indexes, marriage licenses/bonds, divorce decrees, death certificates, and parish/church registers',
  place: 'historical town/county chronicles, historic landmarks, old street maps, parish boundaries, and local archival repositories',
};

async function fetchPublicWebApis(
  queryText: string,
  options: { deepMode?: boolean; category?: SearchCategory } = {}
): Promise<SearchCandidate[]> {
  const results: SearchCandidate[] = [];
  const encoded = encodeURIComponent(queryText);
  const { deepMode = false, category = 'all' } = options;
  const timeoutMs = deepMode ? 6500 : 4500;
  const maxRows = deepMode ? 6 : 4;

  const tasks = [
    // 1. Wikipedia REST / Action Search API
    (async () => {
      try {
        const res = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=${maxRows}&format=json&origin=*&srsearch=${encoded}`,
          { headers: ARCHIVE_HEADERS, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          query?: { search?: Array<{ title: string; snippet: string; pageid: number }> };
        };
        for (const item of data.query?.search ?? []) {
          const cleanSnippet = item.snippet.replace(/<[^>]+>/g, '').trim();
          const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`;
          if (!isExcludedFamilySearchUrl(url)) {
            results.push({
              candidateName: item.title,
              birthDate: '',
              birthPlace: '',
              deathDate: '',
              deathPlace: '',
              occupation: '',
              spouseName: '',
              parentNames: '',
              summary: cleanSnippet,
              sourceTitle: `Wikipedia Biographical Index: ${item.title}`,
              sourceUrl: url,
              recordType: 'Biographical Archive',
              confidence: 'secondary',
            });
          }
        }
      } catch {
        // Non-fatal external API timeout
      }
    })(),

    // 2. Library of Congress Modern JSON Search API
    (async () => {
      try {
        const res = await fetch(
          `https://www.loc.gov/search/?fo=json&c=${maxRows}&q=${encoded}`,
          { headers: ARCHIVE_HEADERS, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          results?: Array<{
            title?: string;
            date?: string;
            url?: string;
            description?: string[];
            subject?: string[];
          }>;
        };
        for (const item of data.results ?? []) {
          const url = item.url || '';
          if (url && !isExcludedFamilySearchUrl(url)) {
            results.push({
              candidateName: item.title || queryText,
              birthDate: item.date || '',
              birthPlace: '',
              deathDate: '',
              deathPlace: '',
              occupation: '',
              spouseName: '',
              parentNames: '',
              summary: (item.description && item.description[0]) || 'Library of Congress digitized historical record.',
              sourceTitle: `Library of Congress: ${item.title || 'Archival Record'}`,
              sourceUrl: url,
              recordType: 'National Archive (LOC)',
              confidence: 'primary',
            });
          }
        }
      } catch {
        // Non-fatal external API timeout
      }
    })(),

    // 3. Internet Archive Advanced Search JSON API
    (async () => {
      try {
        const res = await fetch(
          `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype:(texts)&fl[]=identifier,title,date,description&rows=${maxRows}&output=json`,
          { headers: ARCHIVE_HEADERS, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          response?: {
            docs?: Array<{
              identifier?: string;
              title?: string;
              date?: string;
              description?: string | string[];
            }>;
          };
        };
        for (const doc of data.response?.docs ?? []) {
          if (!doc.identifier) continue;
          const url = `https://archive.org/details/${encodeURIComponent(doc.identifier)}`;
          const desc = Array.isArray(doc.description) ? doc.description[0] : doc.description;
          results.push({
            candidateName: doc.title || queryText,
            birthDate: doc.date || '',
            birthPlace: '',
            deathDate: '',
            deathPlace: '',
            occupation: '',
            spouseName: '',
            parentNames: '',
            summary: (desc || 'Digitized archival text or city directory on Internet Archive.').slice(0, 320),
            sourceTitle: `Internet Archive: ${doc.title || doc.identifier}`,
            sourceUrl: url,
            recordType: 'Digitized Directory / Book',
            confidence: 'secondary',
          });
        }
      } catch {
        // Non-fatal external API timeout
      }
    })(),
  ];

  // 4. Chronicling America Historic Newspapers (Deep mode or newspaper/obituary/military)
  if (deepMode || category === 'newspaper' || category === 'obituary' || category === 'military') {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://chroniclingamerica.loc.gov/search/pages/results/?andtext=${encoded}&format=json&rows=4`,
            { headers: ARCHIVE_HEADERS, signal: AbortSignal.timeout(timeoutMs) }
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            items?: Array<{
              title?: string;
              date?: string;
              city?: string[];
              state?: string[];
              id?: string;
              ocr_eng?: string;
            }>;
          };
          for (const item of data.items ?? []) {
            if (!item.id) continue;
            const url = `https://chroniclingamerica.loc.gov${item.id.startsWith('/') ? '' : '/'}${item.id}`;
            if (isExcludedFamilySearchUrl(url)) continue;
            const place = [...(item.city ?? []), ...(item.state ?? [])].filter(Boolean).join(', ');
            const rawDate = item.date || '';
            const prettyDate =
              rawDate.length === 8
                ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
                : rawDate;
            results.push({
              candidateName: item.title || queryText,
              birthDate: prettyDate,
              birthPlace: place,
              deathDate: '',
              deathPlace: '',
              occupation: '',
              spouseName: '',
              parentNames: '',
              summary: (item.ocr_eng || 'Historic newspaper page indexed by Chronicling America.')
                .replace(/\s+/g, ' ')
                .trim()
                .slice(0, 320),
              sourceTitle: `Historic Newspaper: ${item.title || 'Chronicling America'}${prettyDate ? ` (${prettyDate})` : ''}`,
              sourceUrl: url,
              recordType: 'Historic Newspaper',
              confidence: 'primary',
            });
          }
        } catch {
          // Non-fatal external API timeout
        }
      })()
    );
  }

  // 5. Open Library Genealogical & Local History Books (Deep mode)
  if (deepMode) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://openlibrary.org/search.json?q=${encoded}&limit=4`,
            { headers: ARCHIVE_HEADERS, signal: AbortSignal.timeout(timeoutMs) }
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            docs?: Array<{
              key?: string;
              title?: string;
              author_name?: string[];
              first_publish_year?: number;
              subject?: string[];
            }>;
          };
          for (const doc of data.docs ?? []) {
            if (!doc.key || !doc.title) continue;
            const url = `https://openlibrary.org${doc.key}`;
            const authors = (doc.author_name ?? []).slice(0, 2).join(', ');
            const subjects = (doc.subject ?? []).slice(0, 4).join(', ');
            results.push({
              candidateName: doc.title,
              birthDate: doc.first_publish_year ? String(doc.first_publish_year) : '',
              birthPlace: '',
              deathDate: '',
              deathPlace: '',
              occupation: '',
              spouseName: '',
              parentNames: '',
              summary: [
                authors ? `Author: ${authors}.` : '',
                subjects ? `Topics: ${subjects}.` : 'Published historical or genealogical volume indexed in Open Library.',
              ]
                .filter(Boolean)
                .join(' ')
                .slice(0, 320),
              sourceTitle: `Open Library: ${doc.title}`,
              sourceUrl: url,
              recordType: 'Historical Publication',
              confidence: 'secondary',
            });
          }
        } catch {
          // Non-fatal external API timeout
        }
      })()
    );

    // 6. Wikidata Structured Knowledge Entities (Deep mode)
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&format=json&limit=4`,
            { headers: ARCHIVE_HEADERS, signal: AbortSignal.timeout(timeoutMs) }
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            search?: Array<{ id?: string; label?: string; description?: string; concepturi?: string }>;
          };
          for (const item of data.search ?? []) {
            if (!item.id || !item.label) continue;
            const url = `https://www.wikidata.org/wiki/${encodeURIComponent(item.id)}`;
            results.push({
              candidateName: item.label,
              birthDate: '',
              birthPlace: '',
              deathDate: '',
              deathPlace: '',
              occupation: '',
              spouseName: '',
              parentNames: '',
              summary: item.description || 'Structured historical entity recorded in Wikidata.',
              sourceTitle: `Wikidata Entity: ${item.label} (${item.id})`,
              sourceUrl: url,
              recordType: 'Wikidata Index',
              confidence: 'secondary',
            });
          }
        } catch {
          // Non-fatal external API timeout
        }
      })()
    );
  }

  await Promise.all(tasks);
  return results;
}

function workerJsonParser(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (req.body !== undefined) return next();
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'DELETE') return next();
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.includes('application/json') && !contentType.includes('+json')) return next();

  const maxBytes = 2 * 1024 * 1024;
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let aborted = false;

  req.on('data', (chunk: Buffer | string) => {
    if (aborted) return;
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      aborted = true;
      res.status(413).json({ error: 'Request payload too large.' });
      return;
    }
    chunks.push(buf);
  });

  req.on('end', () => {
    if (aborted) return;
    const rawOriginal = Buffer.concat(chunks).toString('utf8');
    (req as unknown as { rawBody?: string }).rawBody = rawOriginal;
    const raw = rawOriginal.trim();
    if (!raw) {
      req.body = {};
      return next();
    }
    try {
      req.body = JSON.parse(raw);
      return next();
    } catch {
      return res.status(400).json({ error: 'Invalid JSON request body.' });
    }
  });

  req.on('error', (err) => {
    if (!aborted) next(err);
  });
}

export function createApp(options: { workerMode?: boolean } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const latencyTracker = createApiLatencyTracker();
  app.use(latencyTracker.middleware);

  // Baseline iframe-safe HTTP security headers (do not set X-Frame-Options)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    next();
  });

  // Lightweight in-memory sliding-window rate limiter for public & sensitive routes
  const rateBuckets = new Map<string, { count: number; resetAt: number }>();
  const checkRateLimit = (key: string, maxRequests: number, windowMs: number): boolean => {
    const now = Date.now();
    const existing = rateBuckets.get(key);
    if (!existing || now >= existing.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets.entries()) {
          if (now >= v.resetAt) rateBuckets.delete(k);
        }
      }
      return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
  };
  app.use((req, res, next) => {
    const ip = String(req.ip || req.socket?.remoteAddress || 'unknown');
    if (req.path.startsWith('/api/public/')) {
      if (!checkRateLimit(`pub:${ip}`, 120, 60_000)) {
        return res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
      }
    } else if (req.path.startsWith('/api/ai/') || req.path === '/api/records/search') {
      if (!checkRateLimit(`ai:${ip}`, 30, 60_000)) {
        return res.status(429).json({ error: 'Too many search or AI requests in a short window. Please wait a minute and retry.' });
      }
    } else if (
      req.method === 'POST' &&
      (req.path === '/api/historical-db/admin/restore' ||
        req.path === '/api/historical-db/contributions' ||
        req.path === '/api/historical-db/contributions/batch')
    ) {
      if (!checkRateLimit(`write:${ip}:${req.path}`, 25, 60_000)) {
        return res.status(429).json({ error: 'Too many submissions in a short window. Please wait a minute and retry.' });
      }
    }
    next();
  });

  if (options.workerMode) {
    app.use(workerJsonParser);
  } else {
    app.use(
      express.json({
        limit: '2mb',
        type: ['application/json', 'application/*+json'],
        verify: (req, _res, buf) => {
          (req as unknown as { rawBody?: string }).rawBody = buf.toString('utf8');
        },
      })
    );
  }

  const fsSessionCookieBase = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  const fsStateCookieBase = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: FAMILYSEARCH_CALLBACK_PATH,
  };

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // FamilySearch OAuth 2.0: return authorization URL with CSRF state + PKCE + browser-bound nonce cookie
  app.get('/api/familysearch/auth/url', (_req, res) => {
    const clientId = process.env['FAMILYSEARCH_CLIENT_ID']?.trim();
    if (!clientId) {
      return res.status(500).json({
        error: 'FAMILYSEARCH_CLIENT_ID is not configured in Settings > Secrets.',
      });
    }
    if (clientId.length < 8) {
      return res.status(400).json({
        error: `FAMILYSEARCH_CLIENT_ID looks incomplete (${clientId.length} characters). Replace it in Settings > Secrets with your full registered FamilySearch App Key from developers.familysearch.org.`,
      });
    }
    if (/^[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/.test(clientId)) {
      return res.status(400).json({
        error:
          'FAMILYSEARCH_CLIENT_ID looks like a 7-character Person ID (XXXX-XXX), not an OAuth App Key. Replace it in Settings > Secrets with your registered App Key from developers.familysearch.org.',
      });
    }

    const { state, nonce, codeChallenge } = createOAuthState();
    res.cookie(FAMILYSEARCH_STATE_COOKIE_NAME, nonce, {
      ...fsStateCookieBase,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getFamilySearchRedirectUri(options.workerMode),
      response_type: 'code',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });
    const customScope = process.env['FAMILYSEARCH_SCOPE']?.trim();
    if (customScope) {
      params.set('scope', customScope);
    }

    return res.json({
      url: `${getFamilySearchAuthUrl()}?${params.toString()}`,
    });
  });

  // FamilySearch OAuth 2.0 callback - register both with and without trailing slash
  app.get(
    [FAMILYSEARCH_CALLBACK_PATH, `${FAMILYSEARCH_CALLBACK_PATH}/`],
    async (req, res) => {
      const error =
        typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
      const errorDescription =
        typeof req.query['error_description'] === 'string'
          ? req.query['error_description']
          : undefined;
      const code =
        typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
      const state =
        typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
      const cookies = parseCookies(req.headers.cookie);
      const stateNonce = cookies[FAMILYSEARCH_STATE_COOKIE_NAME];

      res.clearCookie(FAMILYSEARCH_STATE_COOKIE_NAME, fsStateCookieBase);

      if (error) {
        const msg =
          error === 'access_denied'
            ? 'FamilySearch sign-in was cancelled.'
            : errorDescription || error;
        return res.status(400).type('html').send(renderOAuthCallbackHtml(false, msg));
      }

      const stateCheck = consumeOAuthState(state, stateNonce);
      if (!code || !stateCheck.valid) {
        return res
          .status(400)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              'Invalid or expired FamilySearch OAuth state. Please try again.'
            )
          );
      }

      const clientId = process.env['FAMILYSEARCH_CLIENT_ID']?.trim() || '';
      const clientSecret = process.env['FAMILYSEARCH_CLIENT_SECRET']?.trim() || '';
      if (!clientId) {
        return res
          .status(500)
          .type('html')
          .send(renderOAuthCallbackHtml(false, 'FAMILYSEARCH_CLIENT_ID is missing.'));
      }

      try {
        const tokenBody = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code,
          redirect_uri: getFamilySearchRedirectUri(options.workerMode),
          code_verifier: stateCheck.codeVerifier,
        });
        if (clientSecret) {
          tokenBody.set('client_secret', clientSecret);
        }

        const tokenResp = await fetch(getFamilySearchTokenUrl(), {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: tokenBody.toString(),
          signal: AbortSignal.timeout(12000),
        });

        const rawText = await tokenResp.text();
        let tokenData: {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          error?: string;
          error_description?: string;
        } = {};
        try {
          tokenData = JSON.parse(rawText) as typeof tokenData;
        } catch {
          tokenData = {};
        }

        if (!tokenResp.ok || !tokenData.access_token) {
          throw new Error(
            tokenData.error_description ||
              tokenData.error ||
              `Token exchange failed (HTTP ${tokenResp.status})`
          );
        }

        const sessionId = crypto.randomBytes(32).toString('hex');
        const expiresInMs =
          typeof tokenData.expires_in === 'number' && tokenData.expires_in > 0
            ? tokenData.expires_in * 1000
            : undefined;

        saveFamilySearchSession(sessionId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          ttlMs: expiresInMs,
        });

        res.cookie(FAMILYSEARCH_SESSION_COOKIE_NAME, sessionId, {
          ...fsSessionCookieBase,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        return res.type('html').send(renderOAuthCallbackHtml(true));
      } catch (err) {
        console.error('FamilySearch OAuth callback error:', err);
        const msg =
          err instanceof Error ? err.message : 'FamilySearch token exchange failed.';
        // Avoid 502/503/504 (AI Studio Nginx intercepts them with warmup.html)
        return res.status(500).type('html').send(renderOAuthCallbackHtml(false, msg));
      }
    }
  );

  async function resolveCurrentTreePersonId(
    apiBase: string,
    accessToken: string
  ): Promise<{ personId: string; unauthorized?: boolean }> {
    const curResp = await fetch(`${apiBase}/platform/tree/current-person`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/x-gedcomx-v1+json, application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });

    if (curResp.status === 401) {
      return { personId: '', unauthorized: true };
    }

    const entityIdHeader =
      curResp.headers.get('x-entity-id') || curResp.headers.get('x-entity-forwarded-id');
    if (entityIdHeader && entityIdHeader.trim()) {
      return { personId: entityIdHeader.trim() };
    }

    const locationHeader = curResp.headers.get('location') || '';
    const locMatch = locationHeader.match(/\/persons\/([^/?#]+)/i);
    if (locMatch?.[1]) {
      return { personId: decodeURIComponent(locMatch[1]) };
    }

    if (curResp.ok) {
      const curData = (await curResp.json()) as {
        persons?: Array<{ id?: string }>;
      };
      const id = curData.persons?.[0]?.id || '';
      if (id) return { personId: id };
    }

    return { personId: '' };
  }

  // FamilySearch OAuth 2.0 connection status & user profile lookup
  app.get('/api/familysearch/auth/status', async (req, res) => {
    const rawClientId = process.env['FAMILYSEARCH_CLIENT_ID']?.trim() || '';
    const clientIdTooShort = rawClientId.length > 0 && rawClientId.length < 8;
    const clientIdLooksLikePid = /^[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/.test(rawClientId);
    const configured = Boolean(rawClientId) && !clientIdTooShort && !clientIdLooksLikePid;
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    let session = getFamilySearchSession(sid);

    if (session && (!session.user || !session.user.personId)) {
      const apiBase = getFamilySearchApiBase();
      let summary: FamilySearchUserSummary = { ...(session.user ?? {}) };
      try {
        if (!session.user) {
          const userResp = await fetch(`${apiBase}/platform/users/current`, {
            headers: {
              Authorization: `Bearer ${session.accessToken}`,
              Accept: 'application/x-fs-v1+json, application/json',
            },
            signal: AbortSignal.timeout(7000),
          });
          if (userResp.status === 401) {
            deleteFamilySearchSession(sid);
            res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
            session = null;
          } else if (userResp.ok) {
            const userData = (await userResp.json()) as {
              users?: Array<{
                id?: string;
                contactName?: string;
                displayName?: string;
                email?: string;
                personId?: string;
                treeUserId?: string;
              }>;
            };
            const u = userData.users?.[0];
            if (u) {
              summary = {
                id: u.id,
                contactName: u.contactName,
                displayName: u.displayName || u.contactName,
                email: u.email,
                personId: u.personId,
                treeUserId: u.treeUserId,
              };
            }
          }
        }

        if (session && !summary.personId) {
          const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
          if (resolved.unauthorized) {
            deleteFamilySearchSession(sid);
            res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
            session = null;
          } else if (resolved.personId) {
            summary.personId = resolved.personId;
          }
        }

        if (session && sid && Object.keys(summary).length > 0) {
          updateFamilySearchSessionUser(sid, summary);
        }
      } catch {
        // Keep session active if profile lookup briefly times out
      }
    }

    return res.json({
      configured,
      connected: Boolean(session),
      environment: getFamilySearchEnvironment(),
      authUrl: getFamilySearchAuthUrl(),
      redirectUri: getFamilySearchRedirectUri(options.workerMode),
      user: session?.user ?? null,
    });
  });

  // FamilySearch Read API: resolve authenticated user's current Tree person profile
  app.get('/api/familysearch/current-person', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
      if (resolved.unauthorized) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (!resolved.personId) {
        return res.status(404).json({
          error: 'No FamilySearch Tree person profile was returned for this account.',
        });
      }

      if (sid && session.user?.personId !== resolved.personId) {
        updateFamilySearchSessionUser(sid, {
          ...(session.user ?? {}),
          personId: resolved.personId,
        });
      }

      const personResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(resolved.personId)}`,
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json',
          },
          signal: AbortSignal.timeout(8000),
        }
      );

      if (personResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (!personResp.ok) {
        return res.status(personResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch person lookup returned HTTP ${personResp.status}.`,
        });
      }

      const data = (await personResp.json()) as { persons?: unknown[] };
      return res.json({
        personId: resolved.personId,
        person: data.persons?.[0] ?? null,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to resolve FamilySearch current person.',
      });
    }
  });

  // FamilySearch Read API: read persons via /platform/tree/persons with application/x-fs-v1+json
  app.get('/api/familysearch/persons', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const rawPids = typeof req.query['pids'] === 'string' ? req.query['pids'] : '';
    const pidList = rawPids
      .split(',')
      .map((id) => id.trim())
      .filter((id) => /^[A-Za-z0-9-]+$/.test(id))
      .slice(0, 25);

    const apiBase = getFamilySearchApiBase();
    const targetUrl =
      pidList.length > 0
        ? `${apiBase}/platform/tree/persons?pids=${encodeURIComponent(pidList.join(','))}`
        : `${apiBase}/platform/tree/persons`;

    try {
      const personsResp = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          Accept: 'application/x-fs-v1+json',
        },
        signal: AbortSignal.timeout(10000),
      });

      if (personsResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (!personsResp.ok) {
        return res.status(personsResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch persons lookup returned HTTP ${personsResp.status}.`,
        });
      }

      const data = (await personsResp.json()) as {
        persons?: unknown[];
        relationships?: unknown[];
        sourceDescriptions?: unknown[];
      };
      return res.json({
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to read FamilySearch tree persons.',
      });
    }
  });

  function sanitizeGedcomXPerson(raw: unknown): Record<string, unknown> | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const living = typeof obj['living'] === 'boolean' ? obj['living'] : true;
    const out: Record<string, unknown> = { living };

    if (typeof obj['id'] === 'string' && /^[A-Za-z0-9-]+$/.test(obj['id'].trim())) {
      out['id'] = obj['id'].trim().slice(0, 64);
    }

    const genderObj = obj['gender'] as { type?: unknown } | undefined;
    if (genderObj && typeof genderObj.type === 'string') {
      const gt = genderObj.type.trim();
      if (
        gt === 'http://gedcomx.org/Male' ||
        gt === 'http://gedcomx.org/Female' ||
        gt === 'http://gedcomx.org/Unknown'
      ) {
        out['gender'] = { type: gt };
      }
    }

    if (Array.isArray(obj['names']) && obj['names'].length > 0) {
      const firstNameEntry = obj['names'][0] as {
        type?: unknown;
        nameForms?: Array<{ fullText?: unknown }>;
      };
      const fullText = String(firstNameEntry?.nameForms?.[0]?.fullText ?? '').trim().slice(0, 160);
      if (fullText) {
        out['names'] = [
          {
            type: 'http://gedcomx.org/BirthName',
            nameForms: [{ fullText }],
          },
        ];
      }
    }

    if (Array.isArray(obj['facts']) && obj['facts'].length > 0) {
      const cleanFacts: Array<Record<string, unknown>> = [];
      for (const f of obj['facts'].slice(0, 4)) {
        if (!f || typeof f !== 'object') continue;
        const fObj = f as {
          type?: unknown;
          date?: { original?: unknown };
          place?: { original?: unknown };
        };
        const fType = String(fObj.type ?? '').trim();
        if (
          fType !== 'http://gedcomx.org/Birth' &&
          fType !== 'http://gedcomx.org/Death'
        ) {
          continue;
        }
        const factPayload: Record<string, unknown> = { type: fType };
        const dateOrig = String(fObj.date?.original ?? '').trim().slice(0, 60);
        const placeOrig = String(fObj.place?.original ?? '').trim().slice(0, 160);
        if (dateOrig) factPayload['date'] = { original: dateOrig };
        if (placeOrig) factPayload['place'] = { original: placeOrig };
        if (dateOrig || placeOrig) cleanFacts.push(factPayload);
      }
      if (cleanFacts.length > 0) out['facts'] = cleanFacts;
    }

    const attrObj = obj['attribution'] as { changeMessage?: unknown } | undefined;
    if (attrObj && typeof attrObj.changeMessage === 'string' && attrObj.changeMessage.trim()) {
      out['attribution'] = { changeMessage: attrObj.changeMessage.trim().slice(0, 500) };
    }

    return out;
  }

  function buildSanitizedPersonsList(
    body: Record<string, unknown>,
    forcedPid?: string
  ): Array<Record<string, unknown>> {
    let personsPayload: Array<Record<string, unknown>> = [];
    if (Array.isArray(body['persons'])) {
      personsPayload = body['persons']
        .slice(0, 5)
        .map(sanitizeGedcomXPerson)
        .filter((p): p is Record<string, unknown> => p !== null);
    } else if (typeof body['living'] === 'boolean' || typeof body['firstName'] === 'string') {
      const living = typeof body['living'] === 'boolean' ? body['living'] : true;
      const fullName = `${String(body['firstName'] ?? '').trim()} ${String(body['lastName'] ?? '').trim()}`.trim();
      const genderStr = String(body['gender'] ?? '').toLowerCase();
      const genderType =
        genderStr === 'male'
          ? 'http://gedcomx.org/Male'
          : genderStr === 'female'
          ? 'http://gedcomx.org/Female'
          : 'http://gedcomx.org/Unknown';

      const built: Record<string, unknown> = {
        living,
        gender: { type: genderType },
      };
      if (fullName) {
        built['names'] = [
          {
            type: 'http://gedcomx.org/BirthName',
            nameForms: [{ fullText: fullName.slice(0, 160) }],
          },
        ];
      }
      const reason = String(body['reason'] ?? '').trim().slice(0, 500);
      if (reason) {
        built['attribution'] = { changeMessage: reason };
      }
      personsPayload = [built];
    }

    if (forcedPid && personsPayload.length > 0) {
      personsPayload[0] = { ...personsPayload[0], id: forcedPid };
    }
    return personsPayload;
  }

  // FamilySearch Write API: create person(s) via POST /platform/tree/persons (Origin + cookie session protected)
  app.post('/api/familysearch/persons', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const personsPayload = buildSanitizedPersonsList(body);

    if (personsPayload.length === 0) {
      return res.status(400).json({
        error: 'Provide a valid persons array or living/name fields.',
      });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const createResp = await fetch(`${apiBase}/platform/tree/persons`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          'Content-Type': 'application/x-gedcomx-v1+json',
          Accept: 'application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json',
        },
        body: JSON.stringify({ persons: personsPayload }),
        signal: AbortSignal.timeout(12000),
      });

      if (createResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }

      const rawText = await createResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!createResp.ok) {
        return res.status(createResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch person creation returned HTTP ${createResp.status}.`,
        });
      }

      const location = createResp.headers.get('location') || '';
      const entityId =
        createResp.headers.get('x-entity-id') ||
        location.match(/\/persons\/([^/?#]+)/i)?.[1] ||
        '';

      return res.status(createResp.status === 201 ? 201 : 200).json({
        ok: true,
        personId: entityId,
        location,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to create FamilySearch tree person.',
      });
    }
  });

  // FamilySearch Read API: check person existence & cache headers via HEAD /platform/tree/persons/:pid
  // Must be registered BEFORE app.get('/api/familysearch/persons/:pid') so Express routes HEAD here.
  app.head('/api/familysearch/persons/:pid', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).end();
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).end();
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json',
    };
    const ifNoneMatch =
      typeof req.headers['if-none-match'] === 'string'
        ? req.headers['if-none-match'].replace(/[\r\n]+/g, '').trim().slice(0, 200)
        : '';
    const ifModifiedSince =
      typeof req.headers['if-modified-since'] === 'string'
        ? req.headers['if-modified-since'].replace(/[\r\n]+/g, '').trim().slice(0, 100)
        : '';
    if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
    if (ifModifiedSince) headers['If-Modified-Since'] = ifModifiedSince;

    const apiBase = getFamilySearchApiBase();
    try {
      const headResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: 'HEAD',
          headers,
          signal: AbortSignal.timeout(8000),
        }
      );

      if (headResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).end();
      }

      const safeHeaderNames: Array<[string, string]> = [
        ['etag', 'ETag'],
        ['last-modified', 'Last-Modified'],
        ['cache-control', 'Cache-Control'],
        ['allow', 'Allow'],
        ['x-entity-id', 'X-Entity-Id'],
        ['content-type', 'Content-Type'],
        ['vary', 'Vary'],
      ];
      for (const [srcName, dstName] of safeHeaderNames) {
        const val = headResp.headers.get(srcName);
        if (val) {
          res.setHeader(dstName, val.replace(/[\r\n]+/g, '').slice(0, 500));
        }
      }

      if (
        headResp.status === 304 ||
        headResp.status === 403 ||
        headResp.status === 404 ||
        headResp.status === 410
      ) {
        return res.status(headResp.status).end();
      }
      if (!headResp.ok) {
        return res.status(400).end();
      }

      return res.status(headResp.status === 204 ? 204 : 200).end();
    } catch {
      return res.status(500).end();
    }
  });

  // FamilySearch Read API: fetch single person by PID with Accept: application/x-fs-v1+json
  app.get('/api/familysearch/persons/:pid', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const personResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (personResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (personResp.status === 404 || personResp.status === 410) {
        return res.status(personResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }
      if (!personResp.ok) {
        return res.status(personResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch person lookup returned HTTP ${personResp.status}.`,
        });
      }

      const data = (await personResp.json()) as {
        persons?: unknown[];
        relationships?: unknown[];
        sourceDescriptions?: unknown[];
      };
      return res.json({
        personId: pid,
        person: data.persons?.[0] ?? null,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch tree person.',
      });
    }
  });

  // FamilySearch Write API: update person by PID via POST /platform/tree/persons/:pid
  app.post('/api/familysearch/persons/:pid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const personsPayload = buildSanitizedPersonsList(body, pid);
    const outgoingBody =
      personsPayload.length > 0 ? JSON.stringify({ persons: personsPayload }) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const updateResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
            'Content-Type': 'application/x-gedcomx-v1+json',
          },
          body: outgoingBody,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (updateResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (updateResp.status === 404 || updateResp.status === 410) {
        return res.status(updateResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await updateResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!updateResp.ok) {
        return res.status(updateResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch person update returned HTTP ${updateResp.status}.`,
        });
      }

      const location = updateResp.headers.get('location') || '';
      const entityId =
        updateResp.headers.get('x-entity-id') ||
        location.match(/\/persons\/([^/?#]+)/i)?.[1] ||
        pid;

      return res.status(updateResp.status === 204 ? 200 : updateResp.status).json({
        ok: true,
        personId: entityId,
        location,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update FamilySearch tree person.',
      });
    }
  });

  // FamilySearch Write API: delete person by PID via DELETE /platform/tree/persons/:pid
  app.delete('/api/familysearch/persons/:pid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const deleteResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (deleteResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (deleteResp.status === 404 || deleteResp.status === 410) {
        return res.status(deleteResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await deleteResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!deleteResp.ok) {
        return res.status(deleteResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch person deletion returned HTTP ${deleteResp.status}.`,
        });
      }

      return res.status(deleteResp.status === 204 ? 200 : deleteResp.status).json({
        ok: true,
        personId: pid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch tree person.',
      });
    }
  });

  // FamilySearch Read API: fetch a person's children via GET /platform/tree/persons/:pid/children
  app.get('/api/familysearch/persons/:pid/children', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const childrenResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/children`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (childrenResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (childrenResp.status === 404 || childrenResp.status === 410) {
        return res.status(childrenResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }
      if (childrenResp.status === 204) {
        return res.json({
          personId: pid,
          children: [],
          persons: [],
          childAndParentsRelationships: [],
          relationships: [],
          sourceDescriptions: [],
        });
      }
      if (!childrenResp.ok) {
        return res.status(childrenResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch children lookup returned HTTP ${childrenResp.status}.`,
        });
      }

      const rawText = await childrenResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            childAndParentsRelationships?: unknown[];
            relationships?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      const persons = data.persons ?? [];
      return res.json({
        personId: pid,
        children: persons,
        persons,
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person children.',
      });
    }
  });

  // FamilySearch Write API: delete tree-person-reference via DELETE /platform/tree/persons/:pid/tree-person-reference/:tprid
  app.delete('/api/familysearch/persons/:pid/tree-person-reference/:tprid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const tprid = String(req.params['tprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(tprid) || tprid.includes('..') || tprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Tree Person Reference ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/tree-person-reference/${encodeURIComponent(tprid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Tree person reference ${tprid} for person ${pid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch tree-person-reference deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        treePersonReferenceId: tprid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch tree person reference.',
      });
    }
  });

  // FamilySearch Write API: delete person conclusion via DELETE /platform/tree/persons/:pid/conclusions/:cid
  app.delete('/api/familysearch/persons/:pid/conclusions/:cid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const cid = String(req.params['cid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(cid) || cid.includes('..') || cid.length > 128) {
      return res.status(400).json({ error: 'Invalid FamilySearch Conclusion ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/conclusions/${encodeURIComponent(cid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Conclusion ${cid} for person ${pid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch conclusion deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        conclusionId: cid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch person conclusion.',
      });
    }
  });

  // FamilySearch Read API: fetch a person's families (parents, spouses, children) via GET /platform/tree/persons/:pid/families
  app.get('/api/familysearch/persons/:pid/families', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const familiesResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/families`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (familiesResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (familiesResp.status === 404 || familiesResp.status === 410) {
        return res.status(familiesResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }
      if (familiesResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          relationships: [],
          childAndParentsRelationships: [],
          sourceDescriptions: [],
        });
      }
      if (!familiesResp.ok) {
        return res.status(familiesResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch families lookup returned HTTP ${familiesResp.status}.`,
        });
      }

      const rawText = await familiesResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            relationships?: unknown[];
            childAndParentsRelationships?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person families.',
      });
    }
  });

  // FamilySearch Read API: fetch merge analysis / person merge options via GET /platform/tree/persons/:pid/merges/:dpid
  app.get('/api/familysearch/persons/:pid/merges/:dpid', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const dpid = String(req.params['dpid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(dpid) || dpid.length > 64) {
      return res.status(400).json({ error: 'Invalid Duplicate FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const mergeResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/merges/${encodeURIComponent(dpid)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );

      if (mergeResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (mergeResp.status === 404 || mergeResp.status === 410) {
        return res.status(mergeResp.status).json({
          error: `Merge analysis for person ${pid} and duplicate ${dpid} was not found.`,
        });
      }
      if (mergeResp.status === 204) {
        return res.json({
          personId: pid,
          duplicatePersonId: dpid,
          persons: [],
          mergeAnalysis: null,
        });
      }
      if (!mergeResp.ok) {
        return res.status(mergeResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch merge analysis returned HTTP ${mergeResp.status}.`,
        });
      }

      const rawText = await mergeResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as Record<string, unknown>)
        : {};

      return res.json({
        personId: pid,
        duplicatePersonId: dpid,
        ...data,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person merge analysis.',
      });
    }
  });

  // FamilySearch Write API: execute or update person merge via POST /platform/tree/persons/:pid/merges/:dpid
  app.post('/api/familysearch/persons/:pid/merges/:dpid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const dpid = String(req.params['dpid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(dpid) || dpid.length > 64) {
      return res.status(400).json({ error: 'Invalid Duplicate FamilySearch Person ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-fs-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const mergeResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/merges/${encodeURIComponent(dpid)}`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(15000),
        }
      );

      if (mergeResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (mergeResp.status === 404 || mergeResp.status === 410) {
        return res.status(mergeResp.status).json({
          error: `Merge for person ${pid} and duplicate ${dpid} was not found.`,
        });
      }

      const rawText = await mergeResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!mergeResp.ok) {
        return res.status(mergeResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch person merge returned HTTP ${mergeResp.status}.`,
        });
      }

      const location = mergeResp.headers.get('location') || '';
      return res.status(mergeResp.status === 204 ? 200 : mergeResp.status).json({
        ok: true,
        personId: pid,
        duplicatePersonId: dpid,
        location,
        merged: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to execute FamilySearch person merge.',
      });
    }
  });

  // FamilySearch API: OPTIONS preflight for merges endpoint
  app.options('/api/familysearch/persons/:pid/merges/:dpid', (req, res) => {
    const pid = String(req.params['pid'] ?? '').trim();
    const dpid = String(req.params['dpid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || !/^[A-Za-z0-9-]+$/.test(dpid)) {
      return res.status(400).end();
    }
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Reason');
    return res.status(204).end();
  });

  // FamilySearch Read API: fetch a person's parents via GET /platform/tree/persons/:pid/parents
  app.get('/api/familysearch/persons/:pid/parents', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const parentsResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/parents`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (parentsResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (parentsResp.status === 404 || parentsResp.status === 410) {
        return res.status(parentsResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }
      if (parentsResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          relationships: [],
          childAndParentsRelationships: [],
          sourceDescriptions: [],
        });
      }
      if (!parentsResp.ok) {
        return res.status(parentsResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch parents lookup returned HTTP ${parentsResp.status}.`,
        });
      }

      const rawText = await parentsResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            relationships?: unknown[];
            childAndParentsRelationships?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person parents.',
      });
    }
  });

  // FamilySearch Write API: restore a deleted person via POST /platform/tree/persons/:pid/restore
  app.post('/api/familysearch/persons/:pid/restore', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-fs-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const restoreResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/restore`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (restoreResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (restoreResp.status === 404 || restoreResp.status === 410) {
        return res.status(restoreResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await restoreResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!restoreResp.ok) {
        return res.status(restoreResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch person restore returned HTTP ${restoreResp.status}.`,
        });
      }

      const location = restoreResp.headers.get('location') || '';
      return res.status(restoreResp.status === 204 ? 200 : restoreResp.status).json({
        ok: true,
        personId: pid,
        location,
        restored: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to restore FamilySearch tree person.',
      });
    }
  });

  // FamilySearch Read API: fetch a person's spouses via GET /platform/tree/persons/:pid/spouses
  app.get('/api/familysearch/persons/:pid/spouses', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const spousesResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/spouses`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (spousesResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (spousesResp.status === 404 || spousesResp.status === 410) {
        return res.status(spousesResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }
      if (spousesResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          relationships: [],
          sourceDescriptions: [],
        });
      }
      if (!spousesResp.ok) {
        return res.status(spousesResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch spouses lookup returned HTTP ${spousesResp.status}.`,
        });
      }

      const rawText = await spousesResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            relationships?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person spouses.',
      });
    }
  });

  // FamilySearch Write API: delete discussion reference via DELETE /platform/tree/persons/:pid/discussion-references/:drid
  app.delete('/api/familysearch/persons/:pid/discussion-references/:drid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const drid = String(req.params['drid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(drid) || drid.includes('..') || drid.length > 128) {
      return res.status(400).json({ error: 'Invalid Discussion Reference ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/discussion-references/${encodeURIComponent(drid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Discussion reference ${drid} for person ${pid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch discussion-reference deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        discussionReferenceId: drid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch discussion reference.',
      });
    }
  });

  // FamilySearch Read API: fetch a person's memories via GET /platform/tree/persons/:pid/memories
  app.get('/api/familysearch/persons/:pid/memories', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const startRaw = Number(req.query['start'] || 0);
    const start = Number.isFinite(startRaw) ? Math.max(0, Math.floor(startRaw)) : 0;
    const countRaw = Number(req.query['count'] || 25);
    const count = Number.isFinite(countRaw) ? Math.max(1, Math.min(100, Math.floor(countRaw))) : 25;

    const apiBase = getFamilySearchApiBase();
    try {
      const memoriesResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/memories?start=${start}&count=${count}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );

      if (memoriesResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (memoriesResp.status === 404 || memoriesResp.status === 410) {
        return res.status(memoriesResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }
      if (memoriesResp.status === 204) {
        return res.json({
          personId: pid,
          sourceDescriptions: [],
          persons: [],
          memories: [],
        });
      }
      if (!memoriesResp.ok) {
        return res.status(memoriesResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch memories lookup returned HTTP ${memoriesResp.status}.`,
        });
      }

      const rawText = await memoriesResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            sourceDescriptions?: unknown[];
            persons?: unknown[];
            memories?: unknown[];
          })
        : {};

      return res.json({
        personId: pid,
        start,
        count,
        sourceDescriptions: data.sourceDescriptions ?? [],
        persons: data.persons ?? [],
        memories: data.memories ?? data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person memories.',
      });
    }
  });

  // FamilySearch Write API: upload/attach memory or memory reference via POST /platform/tree/persons/:pid/memories
  app.post('/api/familysearch/persons/:pid/memories', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const contentType = String(req.headers['content-type'] || 'application/json').trim();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': contentType,
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    let outgoingBody: string | Buffer = '';
    if (contentType.includes('application/json')) {
      const body = (req.body ?? {}) as Record<string, unknown>;
      outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';
    } else {
      // Binary upload (e.g. image/jpeg, image/png, application/pdf)
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxUploadBytes = 15 * 1024 * 1024; // 15MB limit
      for await (const chunk of req) {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > maxUploadBytes) {
          return res.status(413).json({ error: 'Memory file upload exceeds 15MB limit.' });
        }
        chunks.push(buf);
      }
      outgoingBody = Buffer.concat(chunks);
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const uploadResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/memories`,
        {
          method: 'POST',
          headers,
          body: outgoingBody as unknown as BodyInit,
          signal: AbortSignal.timeout(30000),
        }
      );

      if (uploadResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (uploadResp.status === 404 || uploadResp.status === 410) {
        return res.status(uploadResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await uploadResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!uploadResp.ok) {
        return res.status(uploadResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch memory upload returned HTTP ${uploadResp.status}.`,
        });
      }

      const location = uploadResp.headers.get('location') || '';
      return res.status(uploadResp.status === 204 ? 200 : uploadResp.status).json({
        ok: true,
        personId: pid,
        location,
        uploaded: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to upload FamilySearch person memory.',
      });
    }
  });

  // FamilySearch Write API: delete memory reference via DELETE /platform/tree/persons/:pid/memory-references/:erid
  app.delete('/api/familysearch/persons/:pid/memory-references/:erid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const erid = String(req.params['erid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(erid) || erid.includes('..') || erid.length > 128) {
      return res.status(400).json({ error: 'Invalid Memory Reference ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/memory-references/${encodeURIComponent(erid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Memory reference ${erid} for person ${pid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch memory-reference deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        memoryReferenceId: erid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch memory reference.',
      });
    }
  });

  // FamilySearch Write API: publish or unpublish person via POST /platform/tree/persons/:pid/published?published=true|false
  app.post('/api/familysearch/persons/:pid/published', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const rawPublished = typeof req.query['published'] === 'string' ? req.query['published'] : 'true';
    const isPublished = rawPublished.toLowerCase() !== 'false';

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-fs-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const pubResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/published?published=${isPublished}`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (pubResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (pubResp.status === 404 || pubResp.status === 410) {
        return res.status(pubResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await pubResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!pubResp.ok) {
        return res.status(pubResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch person published status update returned HTTP ${pubResp.status}.`,
        });
      }

      const location = pubResp.headers.get('location') || '';
      return res.status(pubResp.status === 204 ? 200 : pubResp.status).json({
        ok: true,
        personId: pid,
        published: isPublished,
        location,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update FamilySearch person published status.',
      });
    }
  });

  // FamilySearch Read API: proxy ancestry via GET /platform/tree/ancestry
  app.get('/api/familysearch/tree/ancestry', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const person = typeof req.query['person'] === 'string' ? req.query['person'].trim() : '';
    const generationsRaw = Number(req.query['generations'] || 4);
    const generations = Number.isFinite(generationsRaw)
      ? Math.max(1, Math.min(8, Math.round(generationsRaw)))
      : 4;

    const apiBase = getFamilySearchApiBase();
    try {
      let targetPerson = person;
      if (!targetPerson) {
        const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
        if (resolved.unauthorized) {
          deleteFamilySearchSession(sid);
          res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
          return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
        }
        targetPerson = resolved.personId;
      }

      const queryParams = new URLSearchParams();
      if (targetPerson) queryParams.set('person', targetPerson);
      queryParams.set('generations', String(generations));

      const ancResp = await fetch(
        `${apiBase}/platform/tree/ancestry?${queryParams.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );

      if (ancResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (ancResp.status === 404 || ancResp.status === 410) {
        return res.status(ancResp.status).json({
          error: 'Ancestry data was not found.',
        });
      }
      if (!ancResp.ok) {
        return res.status(ancResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch ancestry lookup returned HTTP ${ancResp.status}.`,
        });
      }

      const rawText = await ancResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            relationships?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      return res.json({
        person: targetPerson,
        generations,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch ancestry graph.',
      });
    }
  });

  // FamilySearch Read API: proxy descendancy via GET /platform/tree/descendancy
  app.get('/api/familysearch/tree/descendancy', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const person = typeof req.query['person'] === 'string' ? req.query['person'].trim() : '';
    const generationsRaw = Number(req.query['generations'] || 2);
    const generations = Number.isFinite(generationsRaw)
      ? Math.max(1, Math.min(8, Math.round(generationsRaw)))
      : 2;

    const apiBase = getFamilySearchApiBase();
    try {
      let targetPerson = person;
      if (!targetPerson) {
        const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
        if (resolved.unauthorized) {
          deleteFamilySearchSession(sid);
          res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
          return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
        }
        targetPerson = resolved.personId;
      }

      const queryParams = new URLSearchParams();
      if (targetPerson) queryParams.set('person', targetPerson);
      queryParams.set('generations', String(generations));

      const descResp = await fetch(
        `${apiBase}/platform/tree/descendancy?${queryParams.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );

      if (descResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (descResp.status === 404 || descResp.status === 410) {
        return res.status(descResp.status).json({
          error: 'Descendancy data was not found.',
        });
      }
      if (!descResp.ok) {
        return res.status(descResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch descendancy lookup returned HTTP ${descResp.status}.`,
        });
      }

      const rawText = await descResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            relationships?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      return res.json({
        person: targetPerson,
        generations,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch descendancy graph.',
      });
    }
  });

  // FamilySearch Read API: proxy person search via GET /platform/tree/search
  app.get('/api/familysearch/tree/search', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === 'string' && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const searchResp = await fetch(
        `${apiBase}/platform/tree/search?${queryParams.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-gedcomx-atom+json, application/json',
          },
          signal: AbortSignal.timeout(15000),
        }
      );

      if (searchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (searchResp.status === 404 || searchResp.status === 410) {
        return res.status(searchResp.status).json({
          error: 'No matching tree search results were found.',
        });
      }
      if (!searchResp.ok) {
        return res.status(searchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch tree search returned HTTP ${searchResp.status}.`,
        });
      }

      const rawText = await searchResp.text();
      let parsedData: unknown = {};
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { rawAtom: rawText };
      }

      return res.json({
        query: Object.fromEntries(queryParams.entries()),
        results: parsedData,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to search FamilySearch tree persons.',
      });
    }
  });

  // FamilySearch API: query potential person matches via POST /platform/tree/matches
  app.post('/api/familysearch/tree/matches', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === 'string' && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-gedcomx-atom+json, application/json',
      'Content-Type': 'application/x-gedcomx-v1+json',
    };

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const matchResp = await fetch(
        `${apiBase}/platform/tree/matches?${queryParams.toString()}`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(15000),
        }
      );

      if (matchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (matchResp.status === 404 || matchResp.status === 410) {
        return res.status(matchResp.status).json({
          error: 'No tree matches found.',
        });
      }
      if (!matchResp.ok) {
        return res.status(matchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch tree matches query returned HTTP ${matchResp.status}.`,
        });
      }

      const rawText = await matchResp.text();
      let parsedData: unknown = {};
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { rawAtom: rawText };
      }

      return res.status(matchResp.status === 204 ? 200 : matchResp.status).json({
        query: Object.fromEntries(queryParams.entries()),
        results: parsedData,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to query FamilySearch tree matches.',
      });
    }
  });

  // FamilySearch Read API: check person record matches existence & cache headers via HEAD /platform/tree/persons/:pid/matches
  app.head('/api/familysearch/persons/:pid/matches', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).end();
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).end();
    }

    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === 'string' && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-gedcomx-atom+json, application/json',
    };
    const ifNoneMatch =
      typeof req.headers['if-none-match'] === 'string'
        ? req.headers['if-none-match'].replace(/[\r\n]+/g, '').trim().slice(0, 200)
        : '';
    const ifModifiedSince =
      typeof req.headers['if-modified-since'] === 'string'
        ? req.headers['if-modified-since'].replace(/[\r\n]+/g, '').trim().slice(0, 100)
        : '';
    if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
    if (ifModifiedSince) headers['If-Modified-Since'] = ifModifiedSince;

    const apiBase = getFamilySearchApiBase();
    try {
      const headResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/matches?${queryParams.toString()}`,
        {
          method: 'HEAD',
          headers,
          signal: AbortSignal.timeout(10000),
        }
      );

      if (headResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).end();
      }

      const safeHeaderNames: Array<[string, string]> = [
        ['etag', 'ETag'],
        ['last-modified', 'Last-Modified'],
        ['cache-control', 'Cache-Control'],
        ['allow', 'Allow'],
        ['content-type', 'Content-Type'],
        ['vary', 'Vary'],
      ];
      for (const [srcName, dstName] of safeHeaderNames) {
        const val = headResp.headers.get(srcName);
        if (val) {
          res.setHeader(dstName, val.replace(/[\r\n]+/g, '').slice(0, 500));
        }
      }

      if (
        headResp.status === 304 ||
        headResp.status === 403 ||
        headResp.status === 404 ||
        headResp.status === 410
      ) {
        return res.status(headResp.status).end();
      }
      if (!headResp.ok) {
        return res.status(400).end();
      }

      return res.status(headResp.status === 204 ? 204 : 200).end();
    } catch {
      return res.status(500).end();
    }
  });

  // FamilySearch Read API: fetch person record matches / hinting via GET /platform/tree/persons/:pid/matches
  app.get('/api/familysearch/persons/:pid/matches', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === 'string' && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const matchResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/matches?${queryParams.toString()}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-gedcomx-atom+json, application/json',
          },
          signal: AbortSignal.timeout(15000),
        }
      );

      if (matchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (matchResp.status === 404 || matchResp.status === 410) {
        return res.status(matchResp.status).json({
          error: `No record matches or hints were found for person ${pid}.`,
        });
      }
      if (!matchResp.ok) {
        return res.status(matchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch person matches lookup returned HTTP ${matchResp.status}.`,
        });
      }

      const rawText = await matchResp.text();
      let parsedData: unknown = {};
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { rawAtom: rawText };
      }

      return res.json({
        personId: pid,
        query: Object.fromEntries(queryParams.entries()),
        matches: parsedData,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person matches.',
      });
    }
  });

  // FamilySearch Write API: create or update match review status via POST /platform/tree/persons/:pid/matches
  app.post('/api/familysearch/persons/:pid/matches', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === 'string' && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-gedcomx-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const matchResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/matches?${queryParams.toString()}`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(15000),
        }
      );

      if (matchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (matchResp.status === 404 || matchResp.status === 410) {
        return res.status(matchResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await matchResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!matchResp.ok) {
        return res.status(matchResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch match review status update returned HTTP ${matchResp.status}.`,
        });
      }

      const location = matchResp.headers.get('location') || '';
      return res.status(matchResp.status === 204 ? 200 : matchResp.status).json({
        ok: true,
        personId: pid,
        location,
        updated: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update FamilySearch match review status.',
      });
    }
  });

  // FamilySearch Read API: fetch a person's non-matches via GET /platform/tree/persons/:pid/not-a-match
  app.get('/api/familysearch/persons/:pid/not-a-match', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const notAMatchResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );

      if (notAMatchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (notAMatchResp.status === 404 || notAMatchResp.status === 410) {
        return res.status(notAMatchResp.status).json({
          error: `Non-match records for person ${pid} were not found.`,
        });
      }
      if (notAMatchResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          notAMatches: [],
        });
      }
      if (!notAMatchResp.ok) {
        return res.status(notAMatchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch not-a-match lookup returned HTTP ${notAMatchResp.status}.`,
        });
      }

      const rawText = await notAMatchResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            persons?: unknown[];
            notAMatches?: unknown[];
          })
        : {};

      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        notAMatches: data.notAMatches ?? data.persons ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch person non-matches.',
      });
    }
  });

  // FamilySearch Write API: declare/mark a person as not-a-match via POST /platform/tree/persons/:pid/not-a-match
  app.post('/api/familysearch/persons/:pid/not-a-match', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-gedcomx-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const postResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (postResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (postResp.status === 404 || postResp.status === 410) {
        return res.status(postResp.status).json({
          error: `FamilySearch person ${pid} was not found.`,
        });
      }

      const rawText = await postResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!postResp.ok) {
        return res.status(postResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch not-a-match update returned HTTP ${postResp.status}.`,
        });
      }

      const location = postResp.headers.get('location') || '';
      return res.status(postResp.status === 204 ? 200 : postResp.status).json({
        ok: true,
        personId: pid,
        location,
        markedNotAMatch: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update FamilySearch person not-a-match status.',
      });
    }
  });

  // FamilySearch Write API: delete/remove not-a-match assertion via DELETE /platform/tree/persons/:pid/not-a-match
  app.delete('/api/familysearch/persons/:pid/not-a-match', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Not-a-match assertion for person ${pid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch not-a-match deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch person not-a-match assertion.',
      });
    }
  });

  // FamilySearch Write API: delete specific not-a-match assertion by ID via DELETE /platform/tree/persons/:pid/not-a-match/:nmid
  app.delete('/api/familysearch/persons/:pid/not-a-match/:nmid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const pid = String(req.params['pid'] ?? '').trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: 'Invalid FamilySearch Person ID.' });
    }

    const nmid = String(req.params['nmid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(nmid) || nmid.includes('..') || nmid.length > 128) {
      return res.status(400).json({ error: 'Invalid Not-a-Match ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match/${encodeURIComponent(nmid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Not-a-match assertion ${nmid} for person ${pid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch not-a-match deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        notAMatchId: nmid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch person not-a-match assertion by ID.',
      });
    }
  });

  // FamilySearch Write API: delete child-and-parents-relationship role conclusion via DELETE /platform/tree/child-and-parents-relationships/:caprid/:role/conclusions/:cid
  app.delete('/api/familysearch/child-and-parents-relationships/:caprid/:role/conclusions/:cid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
    }

    const role = String(req.params['role'] ?? '').trim();
    if (!/^[A-Za-z0-9_-]+$/.test(role) || role.length > 64) {
      return res.status(400).json({ error: 'Invalid Relationship Role.' });
    }

    const cid = String(req.params['cid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(cid) || cid.includes('..') || cid.length > 128) {
      return res.status(400).json({ error: 'Invalid Conclusion ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/${encodeURIComponent(role)}/conclusions/${encodeURIComponent(cid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Conclusion ${cid} for role ${role} in relationship ${caprid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch child-and-parents relationship conclusion deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        role,
        conclusionId: cid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch child-and-parents relationship conclusion.',
      });
    }
  });

  // FamilySearch Write API: delete child-and-parents-relationship role via DELETE /platform/tree/child-and-parents-relationships/:caprid/:role
  app.delete('/api/familysearch/child-and-parents-relationships/:caprid/:role', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
    }

    const role = String(req.params['role'] ?? '').trim();
    if (!/^[A-Za-z0-9_-]+$/.test(role) || role.length > 64) {
      return res.status(400).json({ error: 'Invalid Relationship Role.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/${encodeURIComponent(role)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Role ${role} in child-and-parents relationship ${caprid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch child-and-parents relationship role deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        role,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch child-and-parents relationship role.',
      });
    }
  });

  // FamilySearch Write API: order parents in child-and-parents relationship via POST /platform/tree/child-and-parents-relationships/:caprid/parents/order
  app.post('/api/familysearch/child-and-parents-relationships/:caprid/parents/order', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-fs-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const orderResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/parents/order`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (orderResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (orderResp.status === 404 || orderResp.status === 410) {
        return res.status(orderResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`,
        });
      }

      const rawText = await orderResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!orderResp.ok) {
        return res.status(orderResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch parents order update returned HTTP ${orderResp.status}.`,
        });
      }

      const location = orderResp.headers.get('location') || '';
      return res.status(orderResp.status === 204 ? 200 : orderResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        location,
        updated: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to order parents in FamilySearch child-and-parents relationship.',
      });
    }
  });

  // FamilySearch Read API: check child-and-parents relationship existence & cache headers via HEAD /platform/tree/child-and-parents-relationships/:caprid
  app.head('/api/familysearch/child-and-parents-relationships/:caprid', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).end();
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).end();
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json',
    };
    const ifNoneMatch =
      typeof req.headers['if-none-match'] === 'string'
        ? req.headers['if-none-match'].replace(/[\r\n]+/g, '').trim().slice(0, 200)
        : '';
    const ifModifiedSince =
      typeof req.headers['if-modified-since'] === 'string'
        ? req.headers['if-modified-since'].replace(/[\r\n]+/g, '').trim().slice(0, 100)
        : '';
    if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;
    if (ifModifiedSince) headers['If-Modified-Since'] = ifModifiedSince;

    const apiBase = getFamilySearchApiBase();
    try {
      const headResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: 'HEAD',
          headers,
          signal: AbortSignal.timeout(10000),
        }
      );

      if (headResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).end();
      }

      const safeHeaderNames: Array<[string, string]> = [
        ['etag', 'ETag'],
        ['last-modified', 'Last-Modified'],
        ['cache-control', 'Cache-Control'],
        ['allow', 'Allow'],
        ['content-type', 'Content-Type'],
        ['vary', 'Vary'],
      ];
      for (const [srcName, dstName] of safeHeaderNames) {
        const val = headResp.headers.get(srcName);
        if (val) {
          res.setHeader(dstName, val.replace(/[\r\n]+/g, '').slice(0, 500));
        }
      }

      if (
        headResp.status === 304 ||
        headResp.status === 403 ||
        headResp.status === 404 ||
        headResp.status === 410
      ) {
        return res.status(headResp.status).end();
      }
      if (!headResp.ok) {
        return res.status(400).end();
      }

      return res.status(headResp.status === 204 ? 204 : 200).end();
    } catch {
      return res.status(500).end();
    }
  });

  // FamilySearch Read API: fetch child-and-parents relationship details via GET /platform/tree/child-and-parents-relationships/:caprid
  app.get('/api/familysearch/child-and-parents-relationships/:caprid', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const caprResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );

      if (caprResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (caprResp.status === 404 || caprResp.status === 410) {
        return res.status(caprResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`,
        });
      }
      if (!caprResp.ok) {
        return res.status(caprResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch child-and-parents relationship lookup returned HTTP ${caprResp.status}.`,
        });
      }

      const rawText = await caprResp.text();
      const data = rawText.trim()
        ? (JSON.parse(rawText) as {
            childAndParentsRelationships?: unknown[];
            persons?: unknown[];
            sourceDescriptions?: unknown[];
          })
        : {};

      return res.json({
        childAndParentsRelationshipId: caprid,
        childAndParentsRelationship: data.childAndParentsRelationships?.[0] ?? null,
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        persons: data.persons ?? [],
        sourceDescriptions: data.sourceDescriptions ?? [],
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to fetch FamilySearch child-and-parents relationship.',
      });
    }
  });

  // FamilySearch Write API: update child-and-parents relationship via POST /platform/tree/child-and-parents-relationships/:caprid
  app.post('/api/familysearch/child-and-parents-relationships/:caprid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
      'Content-Type': 'application/x-fs-v1+json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : '{}';

    const apiBase = getFamilySearchApiBase();
    try {
      const postResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: 'POST',
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (postResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (postResp.status === 404 || postResp.status === 410) {
        return res.status(postResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`,
        });
      }

      const rawText = await postResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!postResp.ok) {
        return res.status(postResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch child-and-parents relationship update returned HTTP ${postResp.status}.`,
        });
      }

      const location = postResp.headers.get('location') || '';
      return res.status(postResp.status === 204 ? 200 : postResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        location,
        updated: true,
        data: parsed,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to update FamilySearch child-and-parents relationship.',
      });
    }
  });

  // FamilySearch Write API: delete child-and-parents relationship via DELETE /platform/tree/child-and-parents-relationships/:caprid
  app.delete('/api/familysearch/child-and-parents-relationships/:caprid', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }

    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const caprid = String(req.params['caprid'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes('..') || caprid.length > 128) {
      return res.status(400).json({ error: 'Invalid Child-and-Parents Relationship ID.' });
    }

    const rawReason =
      typeof req.headers['x-reason'] === 'string'
        ? req.headers['x-reason']
        : typeof req.query['reason'] === 'string'
        ? req.query['reason']
        : '';
    const cleanReason = rawReason.replace(/[\r\n]+/g, ' ').trim().slice(0, 500);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/x-fs-v1+json, application/json',
    };
    if (cleanReason) {
      headers['X-Reason'] = cleanReason;
    }

    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: 'DELETE',
          headers,
          signal: AbortSignal.timeout(12000),
        }
      );

      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`,
        });
      }

      const rawText = await delResp.text();
      let parsed: Record<string, unknown> | null = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          parsed = null;
        }
      }

      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error:
            (parsed?.['error_description'] as string) ||
            (parsed?.['error'] as string) ||
            `FamilySearch child-and-parents relationship deletion returned HTTP ${delResp.status}.`,
        });
      }

      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        deleted: true,
      });
    } catch (err) {
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to delete FamilySearch child-and-parents relationship.',
      });
    }
  });

  // FamilySearch Read API: fetch authenticated user's 4-generation ancestry pedigree
  app.get('/api/familysearch/ancestry', async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: 'Not connected to FamilySearch.' });
    }

    const generationsRaw = Number(req.query['generations'] || 4);
    const generations = Number.isFinite(generationsRaw)
      ? Math.max(1, Math.min(8, Math.round(generationsRaw)))
      : 4;
    const apiBase = getFamilySearchApiBase();

    try {
      let personId = session.user?.personId || '';
      if (!personId) {
        const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
        if (resolved.unauthorized) {
          deleteFamilySearchSession(sid);
          res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
          return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
        }
        personId = resolved.personId;
        if (personId && sid) {
          updateFamilySearchSessionUser(sid, { ...(session.user ?? {}), personId });
        }
      }

      if (!personId) {
        return res.status(404).json({
          error: 'No FamilySearch Tree person profile was returned for this account.',
        });
      }

      const ancResp = await fetch(
        `${apiBase}/platform/tree/ancestry?person=${encodeURIComponent(personId)}&generations=${generations}`,
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: 'application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json',
          },
          signal: AbortSignal.timeout(12000),
        }
      );

      if (ancResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: 'FamilySearch session expired. Please reconnect.' });
      }
      if (!ancResp.ok) {
        return res.status(ancResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch ancestry lookup returned HTTP ${ancResp.status}.`,
        });
      }

      interface GedcomXPerson {
        id?: string;
        living?: boolean;
        gender?: { type?: string };
        names?: Array<{
          nameForms?: Array<{
            fullText?: string;
            parts?: Array<{ type?: string; value?: string }>;
          }>;
        }>;
        facts?: Array<{
          type?: string;
          date?: { original?: string };
          place?: { original?: string };
        }>;
        display?: {
          name?: string;
          gender?: string;
          birthDate?: string;
          birthPlace?: string;
          deathDate?: string;
          deathPlace?: string;
          ascendancyNumber?: string;
        };
      }

      interface GedcomXRel {
        type?: string;
        person1?: { resourceId?: string; resource?: string };
        person2?: { resourceId?: string; resource?: string };
      }

      const gedcomx = (await ancResp.json()) as {
        persons?: GedcomXPerson[];
        relationships?: GedcomXRel[];
      };

      const extractRelId = (ref?: { resourceId?: string; resource?: string }) => {
        if (ref?.resourceId) return ref.resourceId;
        if (ref?.resource) return ref.resource.replace(/^#/, '').split('/').pop() || '';
        return '';
      };

      const ancestors = (gedcomx.persons ?? [])
        .filter((p): p is GedcomXPerson & { id: string } => Boolean(p.id))
        .map((p) => {
          const nameForm = p.names?.[0]?.nameForms?.[0];
          const givenPart =
            nameForm?.parts?.find((pt) => pt.type?.includes('Given'))?.value || '';
          const surnamePart =
            nameForm?.parts?.find((pt) => pt.type?.includes('Surname'))?.value || '';
          const fullName = (
            p.display?.name ||
            nameForm?.fullText ||
            `${givenPart} ${surnamePart}`.trim() ||
            'Unknown Ancestor'
          ).trim();

          const birthFact = p.facts?.find((f) => f.type?.includes('Birth'));
          const deathFact = p.facts?.find((f) => f.type?.includes('Death'));
          const rawGender = (p.display?.gender || p.gender?.type || '').toLowerCase();
          const gender: 'male' | 'female' | 'unknown' = rawGender.includes('female')
            ? 'female'
            : rawGender.includes('male')
            ? 'male'
            : 'unknown';

          return {
            fsId: p.id,
            fullName,
            givenName: givenPart,
            surname: surnamePart,
            gender,
            living: Boolean(p.living),
            birthDate: p.display?.birthDate || birthFact?.date?.original || '',
            birthPlace: p.display?.birthPlace || birthFact?.place?.original || '',
            deathDate: p.display?.deathDate || deathFact?.date?.original || '',
            deathPlace: p.display?.deathPlace || deathFact?.place?.original || '',
            ascendancyNumber: p.display?.ascendancyNumber || '',
          };
        });

      const relationships = (gedcomx.relationships ?? [])
        .map((r) => ({
          type: r.type?.includes('Couple')
            ? ('couple' as const)
            : r.type?.includes('ParentChild')
            ? ('parent-child' as const)
            : null,
          person1Id: extractRelId(r.person1),
          person2Id: extractRelId(r.person2),
        }))
        .filter(
          (
            r
          ): r is {
            type: 'couple' | 'parent-child';
            person1Id: string;
            person2Id: string;
          } => Boolean(r.type && r.person1Id && r.person2Id)
        );

      return res.json({
        rootPersonId: personId,
        environment: getFamilySearchEnvironment(),
        ancestors,
        relationships,
      });
    } catch (err) {
      console.error('FamilySearch ancestry error:', err);
      return res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load FamilySearch ancestry.',
      });
    }
  });

  registerFamilySearchDiscoveryRoutes(app, {
    workerMode: options.workerMode,
    sessionCookieBase: fsSessionCookieBase,
  });

  registerSupabaseArchiveRoutes(app, { latencyTracker });

  // FamilySearch OAuth 2.0 logout - enforce strict Origin check on cookie mutation
  app.post('/api/familysearch/auth/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: 'Forbidden origin' });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    deleteFamilySearchSession(sid);
    res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
    return res.json({ ok: true });
  });

  // Search internet for existing genealogical records using modern web APIs + Gemini Search Grounding (excluding familysearch.org)
  app.post('/api/records/search', async (req, res) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in to search external historical records.' });
    }
    const {
      firstName = '',
      lastName = '',
      birthYear = '',
      birthPlace = '',
      deathYear = '',
      deathPlace = '',
      spouseName = '',
      parentNames = '',
      occupation = '',
      extraContext = '',
      query = '',
      category = 'all',
      deepMode = false,
    } = req.body ?? {};

    const validCategory: SearchCategory =
      category && category in CATEGORY_PROMPT_GUIDES ? (category as SearchCategory) : 'all';
    const isDeep = Boolean(deepMode);

    const fullName = `${String(firstName).trim()} ${String(lastName).trim()}`.trim();
    const searchSubject = String(query || fullName).trim();

    if (!searchSubject) {
      return res.status(400).json({ error: 'Provide a name or search query to look up historical records.' });
    }

    const combinedQuery = [
      searchSubject,
      birthYear ? `${birthYear}` : '',
      birthPlace ? `${birthPlace}` : '',
      deathYear ? `${deathYear}` : '',
      deathPlace ? `${deathPlace}` : '',
      extraContext ? String(extraContext).trim() : '',
    ]
      .filter(Boolean)
      .join(' ');

    const apiQuery = [
      searchSubject,
      birthYear ? `${birthYear}` : '',
      birthPlace ? `${birthPlace}` : '',
    ]
      .filter(Boolean)
      .join(' ');

    // Run modern public APIs in parallel with Gemini Google Search grounding
    const publicApiPromise = fetchPublicWebApis(apiQuery, {
      deepMode: isDeep,
      category: validCategory,
    });

    let groundedFindings = '';
    const groundedSources: Array<{ url: string; title?: string }> = [];
    let geminiError: string | null = null;
    let skipParseStep = false;

    const categoryGuide = CATEGORY_PROMPT_GUIDES[validCategory];
    const richContextLines = [
      fullName ? `Name: ${fullName}` : `Subject: ${searchSubject}`,
      birthYear || birthPlace ? `Birth: ${[birthYear, birthPlace].filter(Boolean).join(', ')}` : '',
      deathYear || deathPlace ? `Death: ${[deathYear, deathPlace].filter(Boolean).join(', ')}` : '',
      spouseName ? `Spouse: ${String(spouseName).trim()}` : '',
      parentNames ? `Parents: ${String(parentNames).trim()}` : '',
      occupation ? `Occupation / Unit: ${String(occupation).trim()}` : '',
      extraContext ? `Additional Clues: ${String(extraContext).trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    if (!process.env.GEMINI_API_KEY) {
      geminiError =
        'AI web search is paused because GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets (or your host environment variables) to enable live AI search summaries. Open historical archives are still searched below.';
      skipParseStep = true;
    } else if (Date.now() < searchGroundingCooldownUntil) {
      geminiError =
        'Live Google Search grounding is temporarily paused (free-tier daily limit reached). Showing open historical archives with fast AI synthesis.';
    } else {
      try {
        const searchInteraction = await withTimeout(
          getAi().interactions.create({
            model: 'gemini-helium',
            input: isDeep
              ? `Search public historical archives (${categoryGuide}) for:
${richContextLines}
Cover likely spelling variants, vital dates/places, relatives, and primary repository URLs.
STRICT EXCLUSION: Do NOT query, cite, or include familysearch.org.
Return concise bulleted matches with verified dates, places, relatives, and URLs, plus 2–3 follow-up search queries.`
              : `Search modern public historical archives (${categoryGuide}) for genealogical data about: "${combinedQuery}".
${richContextLines}
STRICT EXCLUSION: Do NOT query, cite, or include any URLs or data from familysearch.org.
Find concrete vital dates (birth date/place, death date/place), occupations, spouses, parents, and verifiable archive source URLs.`,
            system_instruction:
              'You are a senior archival research engine. Never use or cite familysearch.org under any circumstances. Only report verified historical facts found in search results.',
            tools: [{ type: 'google_search' }],
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }),
          isDeep ? 22000 : 12000,
          'Gemini Search Grounding'
        );

        groundedFindings = searchInteraction.output_text ?? '';

        for (const step of searchInteraction.steps ?? []) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url && !isExcludedFamilySearchUrl(ann.url)) {
                    if (!groundedSources.some((s) => s.url === ann.url)) {
                      groundedSources.push({ url: ann.url, title: ann.title });
                    }
                  }
                }
              }
            }
          }
        }
      } catch (err) {
        const formatted = formatGeminiError(err, 'Failed to run Gemini Search Grounding.');
        if (formatted.isQuota) {
          searchGroundingCooldownUntil = Date.now() + COOLDOWN_MS;
          geminiError =
            'Live Google Search grounding is temporarily paused (free-tier daily limit reached). Showing open historical archives with fast AI synthesis.';
        } else if (formatted.isTimeout) {
          geminiError =
            'Live Google Search grounding timed out for this query. Showing open historical archives with fast AI synthesis.';
        } else {
          geminiError = formatted.message;
          if (formatted.status === 403) {
            skipParseStep = true;
          }
        }
      }
    }

    let publicRecords = await publicApiPromise;

    // If full query (name + year + place) returned 0 hits from open archives, retry with name only
    if (publicRecords.length === 0 && apiQuery.toLowerCase() !== searchSubject.toLowerCase()) {
      publicRecords = await fetchPublicWebApis(searchSubject, {
        deepMode: isDeep,
        category: validCategory,
      });
    }

    let structuredCandidates: SearchCandidate[] = [];
    let researchBrief = '';
    let suggestedQueries: string[] = [];

    if (!skipParseStep && process.env.GEMINI_API_KEY && (groundedFindings || publicRecords.length > 0)) {
      try {
        const parseInteraction = await withTimeout(
          getAi().interactions.create({
            model: FAST_MODEL,
            generation_config: { thinking_level: 'minimal' },
            input: `Convert these genealogical search findings and modern web API hits into a JSON object containing:
- "researchBrief": a concise 2–4 sentence synthesis of the strongest findings, name/date clues, or gaps found (or what to try next).
- "suggestedQueries": an array of 3–4 focused follow-up search strings to dig deeper (e.g., spelling variants, county archives, spouse/parent queries).
- "candidates": an array of structured person/record entries ready for family tree import or citation.

Query: "${combinedQuery}"
Focus Category: ${validCategory}
Deep Mode: ${isDeep ? 'Yes' : 'No'}

Web Search Grounded Findings:
${groundedFindings || 'None'}

Grounded URLs:
${groundedSources.map((s) => `- ${s.title || 'Source'}: ${s.url}`).join('\n') || 'None'}

Public Web API Hits (Wikipedia / LOC / Internet Archive / Chronicling America / Open Library / Wikidata):
${JSON.stringify(publicRecords.slice(0, isDeep ? 16 : 8))}

STRICT RULE: Exclude any record whose sourceUrl contains "familysearch.org". Only include real findings from the context above.`,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                researchBrief: { type: 'string' },
                suggestedQueries: {
                  type: 'array',
                  items: { type: 'string' },
                },
                candidates: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      candidateName: { type: 'string' },
                      birthDate: { type: 'string' },
                      birthPlace: { type: 'string' },
                      deathDate: { type: 'string' },
                      deathPlace: { type: 'string' },
                      occupation: { type: 'string' },
                      spouseName: { type: 'string' },
                      parentNames: { type: 'string' },
                      summary: { type: 'string' },
                      sourceTitle: { type: 'string' },
                      sourceUrl: { type: 'string' },
                      recordType: { type: 'string' },
                      confidence: { type: 'string', enum: ['primary', 'secondary', 'unverified'] },
                    },
                    required: [
                      'candidateName',
                      'birthDate',
                      'birthPlace',
                      'deathDate',
                      'deathPlace',
                      'occupation',
                      'spouseName',
                      'parentNames',
                      'summary',
                      'sourceTitle',
                      'sourceUrl',
                      'recordType',
                      'confidence',
                    ],
                  },
                },
              },
              required: ['researchBrief', 'suggestedQueries', 'candidates'],
            },
          },
          }),
          10000,
          'Gemini Structuring'
        );

        const parsed = JSON.parse(parseInteraction.output_text?.trim() || '{}') as {
          researchBrief?: string;
          suggestedQueries?: string[];
          candidates?: SearchCandidate[];
        };
        researchBrief = (parsed.researchBrief || '').trim();
        suggestedQueries = Array.isArray(parsed.suggestedQueries)
          ? parsed.suggestedQueries.filter((q) => typeof q === 'string' && q.trim()).slice(0, 5)
          : [];
        structuredCandidates = Array.isArray(parsed.candidates)
          ? parsed.candidates.filter((c) => !isExcludedFamilySearchUrl(c.sourceUrl))
          : [];
      } catch {
        structuredCandidates = publicRecords;
        researchBrief = groundedFindings ? groundedFindings.slice(0, 500) : '';
      }
    } else {
      structuredCandidates = publicRecords;
    }

    if (structuredCandidates.length === 0 && publicRecords.length > 0) {
      structuredCandidates = publicRecords;
    }

    if (geminiError && structuredCandidates.length === 0 && process.env.GEMINI_API_KEY) {
      return res.status(isQuotaErrorMessage(geminiError) ? 429 : 502).json({
        error: geminiError,
        candidates: [],
        sources: [],
      });
    }

    const maxOut = isDeep ? 16 : 10;
    return res.json({
      candidates: structuredCandidates.filter((c) => !isExcludedFamilySearchUrl(c.sourceUrl)).slice(0, maxOut),
      sources: groundedSources.filter((s) => !isExcludedFamilySearchUrl(s.url)),
      researchBrief,
      suggestedQueries,
      publicApiCount: publicRecords.length,
      deepMode: isDeep,
      category: validCategory,
      warning: geminiError,
    });
  });

  // Dedicated Genealogy & DNA Interpretation AI Chat Assistant
  app.post('/api/ai/genealogy-chat', async (req, res) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in to use the Genealogy & DNA Assistant.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets or your host environment variables.',
      });
    }

    const { messages = [], treeContext = '', dnaContext = '' } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Messages array is required.' });
    }

    const systemInstruction = `You are a senior genetic genealogist and archival historian inside the Heritage Ledger workspace.
Help users interpret DNA centimorgan (cM) match results, predict relationship pathways (e.g., 1st cousin, 2nd cousin once removed, half-sibling possibilities using Shared cM Project intervals), explain mtDNA / Y-DNA haplogroups and regional ancestry, and suggest next archival research steps.
NEVER recommend or link to familysearch.org. Instead recommend Library of Congress, National Archives, state vital registries, Chronicling America, Wikidata, WikiTree, Find a Grave, and DNA triangulation.

Current User Family Tree Context:
${String(treeContext).slice(0, 3500)}

Current User DNA Profile & Matches Context:
${String(dnaContext).slice(0, 2500)}`;

    const formattedTranscript = messages
      .slice(-12)
      .map((m: { role: string; text: string }) => `${m.role === 'user' ? 'User' : 'Genealogy Assistant'}: ${m.text}`)
      .join('\n\n');

    const useHelium = Date.now() >= heliumCooldownUntil;
    try {
      let interaction;
      if (useHelium) {
        try {
          interaction = await withTimeout(
            getAi().interactions.create({
              model: 'gemini-helium',
              input: formattedTranscript,
              system_instruction: systemInstruction,
              tools: [{ type: 'google_search' }],
              generation_config: { thinking_level: 'low' },
              store: false,
            }),
            8000,
            'Genealogy Assistant'
          );
        } catch (primaryErr) {
          const fmt = formatGeminiError(primaryErr, 'Primary assistant unavailable.');
          if (fmt.isQuota || fmt.isTimeout) {
            heliumCooldownUntil = Date.now() + COOLDOWN_MS;
          }
          interaction = await withTimeout(
            getAi().interactions.create({
              model: FAST_MODEL,
              input: formattedTranscript,
              system_instruction: systemInstruction,
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
            12000,
            'Fast Genealogy Assistant'
          );
        }
      } else {
        interaction = await withTimeout(
          getAi().interactions.create({
            model: FAST_MODEL,
            input: formattedTranscript,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }),
          12000,
          'Fast Genealogy Assistant'
        );
      }

      const citations: Array<{ url: string; title?: string }> = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url && !isExcludedFamilySearchUrl(ann.url)) {
                  if (!citations.some((c) => c.url === ann.url)) {
                    citations.push({ url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      }

      return res.json({
        reply: interaction.output_text || 'I could not generate an interpretation right now.',
        citations,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Genealogy assistant request failed.');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Family Story Narrative Drafter (turns verified tree facts into editorial chronicle prose)
  app.post('/api/ai/draft-story', async (req, res) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in to draft family stories.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets or your host environment variables.',
      });
    }

    const { title = '', year = '', location = '', peopleFacts = '' } = req.body ?? {};
    if (!title && !peopleFacts) {
      return res.status(400).json({ error: 'Provide a story title or linked relative facts.' });
    }

    const storyPrompt = `Write a refined, historically grounded editorial family chronicle (250–380 words) based ONLY on these verified facts and historical era context:
Title: ${title}
Year: ${year}
Location: ${location}
Verified Family Facts:
${String(peopleFacts).slice(0, 2500)}

Keep the tone documentary, literary, and warm without inventing unverified relatives.`;
    const storySystem =
      'You are an editorial family historian. Craft vivid, factual prose anchored in the provided dates, places, and occupations without fabricating genealogical claims.';

    try {
      let interaction;
      if (Date.now() >= heliumCooldownUntil) {
        try {
          interaction = await withTimeout(
            getAi().interactions.create({
              model: 'gemini-helium',
              input: storyPrompt,
              system_instruction: storySystem,
              generation_config: { thinking_level: 'low' },
              store: false,
            }),
            8000,
            'Story Drafter'
          );
        } catch (primaryErr) {
          const fmt = formatGeminiError(primaryErr, 'Primary drafter unavailable.');
          if (fmt.isQuota || fmt.isTimeout) {
            heliumCooldownUntil = Date.now() + COOLDOWN_MS;
          }
          interaction = await withTimeout(
            getAi().interactions.create({
              model: FAST_MODEL,
              input: storyPrompt,
              system_instruction: storySystem,
              generation_config: { thinking_level: 'minimal' },
              store: false,
            }),
            12000,
            'Fast Story Drafter'
          );
        }
      } else {
        interaction = await withTimeout(
          getAi().interactions.create({
            model: FAST_MODEL,
            input: storyPrompt,
            system_instruction: storySystem,
            generation_config: { thinking_level: 'minimal' },
            store: false,
          }),
          12000,
          'Fast Story Drafter'
        );
      }

      return res.json({ draft: interaction.output_text || '' });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Failed to draft story.');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Oral History Audio Transcription using gemini-3.5-transcribe on v1beta
  app.post('/api/ai/transcribe-audio', async (req, res) => {
    const authUser = await verifyFirebaseUser(req);
    if (!authUser) {
      return res.status(401).json({ error: 'Sign in to transcribe oral history recordings.' });
    }
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error:
          'GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets or your host environment variables.',
      });
    }

    const { audioBase64 = '', mimeType = '' } = req.body ?? {};
    const rawStr = String(audioBase64 || '').trim();
    if (!rawStr) {
      return res.status(400).json({ error: 'Audio data is required.' });
    }

    // Strip optional data URL prefix and normalize MIME type (drop codecs suffix e.g. ";codecs=opus")
    let cleanBase64 = rawStr;
    let detectedMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const dataUrlMatch = rawStr.match(/^data:([^;,]+)(?:;[^,]+)?;base64,(.+)$/i);
    if (dataUrlMatch) {
      detectedMime = dataUrlMatch[1].trim().toLowerCase();
      cleanBase64 = dataUrlMatch[2].trim();
    }

    if (!detectedMime || !ALLOWED_AUDIO_MIME_TYPES.has(detectedMime)) {
      return res.status(400).json({
        error: `Unsupported audio format (${detectedMime || 'unknown'}). Use webm, mp3, wav, ogg, m4a, or aac.`,
      });
    }

    if (cleanBase64.length > 1_000_000) {
      return res.status(413).json({
        error: 'Audio clip is too large to transcribe. Please record or upload a shorter clip (under ~500 KB).',
      });
    }

    // Normalize common browser aliases for the API
    const apiMime =
      detectedMime === 'audio/m4a' || detectedMime === 'audio/x-m4a'
        ? 'audio/mp4'
        : detectedMime === 'audio/x-wav'
        ? 'audio/wav'
        : detectedMime === 'audio/mp3'
        ? 'audio/mpeg'
        : detectedMime;

    try {
      const interaction = await withTimeout(
        getAudioAi().interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              data: cleanBase64,
              mime_type: apiMime,
            },
            {
              type: 'text',
              text: 'Transcribe this oral history recording accurately and cleanly with natural punctuation.',
            },
          ],
          store: false,
        }),
        25000,
        'Audio Transcription'
      );

      return res.json({ transcript: (interaction.output_text || '').trim() });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Failed to transcribe audio.');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Ensure unknown /api/* routes always return JSON instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Ensure Express body-parser / unexpected errors on /api/* return sanitized JSON
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) {
      const typedErr = err as { status?: number; type?: string; message?: string } | null;
      if (typedErr?.type === 'entity.too.large' || typedErr?.status === 413) {
        return res.status(413).json({ error: 'Request payload is too large.' });
      }
      if (typedErr?.type === 'entity.parse.failed' || (err instanceof SyntaxError && typedErr?.status === 400)) {
        return res.status(400).json({ error: 'Invalid JSON request body.' });
      }
      console.error('Unhandled API error on', req.method, req.path, typedErr?.type || typedErr?.status || 'Error');
      return res.status(500).json({ error: 'Unexpected server error.' });
    }
    return next(err);
  });

  return app;
}

