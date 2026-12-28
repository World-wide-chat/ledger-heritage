import crypto from 'node:crypto';

export const FAMILYSEARCH_DEFAULT_AUTH_URL =
  'https://identbeta.familysearch.org/cis-web/oauth2/v3/authorization';
export const FAMILYSEARCH_DEFAULT_TOKEN_URL =
  'https://identbeta.familysearch.org/cis-web/oauth2/v3/token';
export const FAMILYSEARCH_CALLBACK_PATH = '/auth/familysearch/callback';
export const FAMILYSEARCH_STATE_COOKIE_NAME = 'fs_oauth_state_nonce';
export const FAMILYSEARCH_SESSION_COOKIE_NAME = 'fs_oauth_session';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export interface FamilySearchUserSummary {
  id?: string;
  contactName?: string;
  displayName?: string;
  email?: string;
  personId?: string;
  treeUserId?: string;
}

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface FamilySearchSessionEntry {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  user?: FamilySearchUserSummary;
}

const globalStore = globalThis as typeof globalThis & {
  __fsOAuthPendingStates?: Map<string, PendingStateEntry>;
  __fsOAuthSessions?: Map<string, FamilySearchSessionEntry>;
};

const pendingStates = (globalStore.__fsOAuthPendingStates ??= new Map());
const sessions = (globalStore.__fsOAuthSessions ??= new Map());

export function getFamilySearchAuthUrl(): string {
  return (process.env['FAMILYSEARCH_AUTH_URL'] || FAMILYSEARCH_DEFAULT_AUTH_URL).trim();
}

export function getFamilySearchTokenUrl(): string {
  const explicit = process.env['FAMILYSEARCH_TOKEN_URL']?.trim();
  if (explicit) return explicit;
  const authUrl = getFamilySearchAuthUrl();
  if (authUrl.includes('ident.familysearch.org')) {
    return 'https://ident.familysearch.org/cis-web/oauth2/v3/token';
  }
  return FAMILYSEARCH_DEFAULT_TOKEN_URL;
}

export function getFamilySearchApiBase(): string {
  const explicit = process.env['FAMILYSEARCH_API_BASE']?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const authUrl = getFamilySearchAuthUrl();
  if (authUrl.includes('ident.familysearch.org')) {
    return 'https://api.familysearch.org';
  }
  return 'https://apibeta.familysearch.org';
}

export function getFamilySearchEnvironment(): 'beta' | 'production' {
  return getFamilySearchAuthUrl().includes('ident.familysearch.org') ? 'production' : 'beta';
}

export function getAppUrl(workerMode = false): string {
  const raw =
    process.env['APP_URL'] ||
    (workerMode ? 'https://ledgerheritage.online' : 'http://localhost:3000');
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(workerMode = false): string {
  return new URL(getAppUrl(workerMode)).origin;
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  workerMode = false
): boolean {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin(workerMode);
}

export function getFamilySearchRedirectUri(workerMode = false): string {
  return `${getAppUrl(workerMode)}${FAMILYSEARCH_CALLBACK_PATH}`;
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto
    .createHash('sha256')
    .update(value, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function createOAuthState(): {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, codeVerifier, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: true; codeVerifier: string } | { valid: false } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    return { valid: false };
  }
  return { valid: true, codeVerifier: entry.codeVerifier };
}

export function saveFamilySearchSession(
  sessionId: string,
  entry: Omit<FamilySearchSessionEntry, 'expiresAt'> & { ttlMs?: number }
): void {
  const now = Date.now();
  for (const [key, existing] of sessions.entries()) {
    if (existing.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const ttl = Math.min(entry.ttlMs ?? SESSION_TTL_MS, SESSION_TTL_MS);
  sessions.set(sessionId, {
    accessToken: entry.accessToken,
    refreshToken: entry.refreshToken,
    user: entry.user,
    expiresAt: now + ttl,
  });
}

export function getFamilySearchSession(
  sessionId: string | undefined
): FamilySearchSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function updateFamilySearchSessionUser(
  sessionId: string,
  user: FamilySearchUserSummary
): void {
  const entry = getFamilySearchSession(sessionId);
  if (!entry) return;
  entry.user = user;
}

export function deleteFamilySearchSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'FamilySearch connection successful. This window will close automatically.'
    : 'FamilySearch connection did not complete. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>FamilySearch OAuth Callback</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 2rem; color: #18181b;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
