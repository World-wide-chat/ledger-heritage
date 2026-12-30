// server.ts
import crypto4 from "node:crypto";
import express from "express";
import { GoogleGenAI } from "@google/genai";

// server/oauthHelpers.ts
import crypto from "node:crypto";
var FAMILYSEARCH_DEFAULT_AUTH_URL = "https://identbeta.familysearch.org/cis-web/oauth2/v3/authorization";
var FAMILYSEARCH_DEFAULT_TOKEN_URL = "https://identbeta.familysearch.org/cis-web/oauth2/v3/token";
var FAMILYSEARCH_CALLBACK_PATH = "/auth/familysearch/callback";
var FAMILYSEARCH_STATE_COOKIE_NAME = "fs_oauth_state_nonce";
var FAMILYSEARCH_SESSION_COOKIE_NAME = "fs_oauth_session";
var STATE_TTL_MS = 10 * 60 * 1e3;
var MAX_PENDING_STATES = 1e3;
var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1e3;
var MAX_SESSIONS = 5e3;
var globalStore = globalThis;
var pendingStates = globalStore.__fsOAuthPendingStates ??= /* @__PURE__ */ new Map();
var sessions = globalStore.__fsOAuthSessions ??= /* @__PURE__ */ new Map();
function getFamilySearchAuthUrl() {
  return (process.env["FAMILYSEARCH_AUTH_URL"] || FAMILYSEARCH_DEFAULT_AUTH_URL).trim();
}
function getFamilySearchTokenUrl() {
  const explicit = process.env["FAMILYSEARCH_TOKEN_URL"]?.trim();
  if (explicit) return explicit;
  const authUrl = getFamilySearchAuthUrl();
  if (authUrl.includes("ident.familysearch.org")) {
    return "https://ident.familysearch.org/cis-web/oauth2/v3/token";
  }
  return FAMILYSEARCH_DEFAULT_TOKEN_URL;
}
function getFamilySearchApiBase() {
  const explicit = process.env["FAMILYSEARCH_API_BASE"]?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const authUrl = getFamilySearchAuthUrl();
  if (authUrl.includes("ident.familysearch.org")) {
    return "https://api.familysearch.org";
  }
  return "https://apibeta.familysearch.org";
}
function getFamilySearchEnvironment() {
  return getFamilySearchAuthUrl().includes("ident.familysearch.org") ? "production" : "beta";
}
function getAppUrl(workerMode = false) {
  const raw = process.env["APP_URL"] || (workerMode ? "https://ledgerheritage.online" : "http://localhost:3000");
  return raw.replace(/\/+$/, "");
}
function getExpectedOrigin(workerMode = false) {
  return new URL(getAppUrl(workerMode)).origin;
}
function isAllowedRequestOrigin(originHeader, workerMode = false) {
  if (!originHeader) return false;
  return originHeader === getExpectedOrigin(workerMode);
}
function getFamilySearchRedirectUri(workerMode = false) {
  return `${getAppUrl(workerMode)}${FAMILYSEARCH_CALLBACK_PATH}`;
}
function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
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
function sha256Hex(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}
function sha256Base64Url(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function createOAuthState() {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = sha256Base64Url(codeVerifier);
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS
  });
  return { state, nonce, codeVerifier, codeChallenge };
}
function consumeOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };
  const expectedBuf = Buffer.from(entry.nonceHash, "utf8");
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), "utf8");
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return { valid: false };
  }
  return { valid: true, codeVerifier: entry.codeVerifier };
}
function saveFamilySearchSession(sessionId, entry) {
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
    expiresAt: now + ttl
  });
}
function getFamilySearchSession(sessionId) {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}
function updateFamilySearchSessionUser(sessionId, user) {
  const entry = getFamilySearchSession(sessionId);
  if (!entry) return;
  entry.user = user;
}
function deleteFamilySearchSession(sessionId) {
  if (sessionId) sessions.delete(sessionId);
}
function renderOAuthCallbackHtml(success, errorMessage) {
  const payload = success ? { type: "OAUTH_AUTH_SUCCESS" } : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success ? "FamilySearch connection successful. This window will close automatically." : "FamilySearch connection did not complete. You can close this window and try again.";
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

// server/familySearchDiscoveryRoutes.ts
var SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;
var SAFE_FS_HOST_RE = /(?:^|\.)(?:familysearch\.org|fscdn\.org)$/i;
var DEFAULT_ACCEPT = "application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json";
var FS_JSON_CONTENT_TYPE = "application/x-fs-v1+json";
var GEDCOMX_JSON_CONTENT_TYPE = "application/x-gedcomx-v1+json";
function isValidId(value) {
  return SAFE_ID_RE.test(value) && !value.includes("..") && value.length <= 128;
}
function sanitizeReason(req) {
  const raw = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
  return raw.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
}
function isAllowedFsHttpsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && SAFE_FS_HOST_RE.test(parsed.hostname);
  } catch {
    return false;
  }
}
function requireSession(req, res, opts, requireOrigin = false) {
  if (requireOrigin && !isAllowedRequestOrigin(req.headers.origin, opts.workerMode)) {
    res.status(403).json({ error: "Forbidden origin" });
    return null;
  }
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
  const session = getFamilySearchSession(sid);
  if (!session) {
    res.status(401).json({ error: "Not connected to FamilySearch." });
    return null;
  }
  return { sid, session };
}
function clearExpiredSession(sid, res, opts) {
  deleteFamilySearchSession(sid);
  res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, opts.sessionCookieBase);
}
function appendAllowedQueryParams(target, query, allowedKeys) {
  for (const key of allowedKeys) {
    const value = query[key];
    if (typeof value === "string" && value.trim()) {
      target.set(key, value.trim().slice(0, 500));
    }
  }
}
async function forwardJsonRequest(req, res, opts, config) {
  const auth = requireSession(req, res, opts, Boolean(config.requireOrigin));
  if (!auth) return;
  const qs = config.query?.toString();
  const url = `${getFamilySearchApiBase()}${config.upstreamPath}${qs ? `?${qs}` : ""}`;
  const headers = {
    Authorization: `Bearer ${auth.session.accessToken}`,
    Accept: config.accept ?? DEFAULT_ACCEPT
  };
  const rawAcceptLang = req.headers["accept-language"];
  if (typeof rawAcceptLang === "string") {
    const cleanLang = rawAcceptLang.replace(/[\r\n]+/g, " ").trim().slice(0, 64);
    if (cleanLang && /^[A-Za-z0-9,.;=\-\s]+$/.test(cleanLang)) {
      headers["Accept-Language"] = cleanLang;
    }
  }
  if (config.includeReason) {
    const reason = sanitizeReason(req);
    if (reason) headers["X-Reason"] = reason;
  }
  let body;
  if (config.includeBody) {
    let parsedBody = req.body;
    if (parsedBody === void 0) {
      const jsonChunks = [];
      let jsonBytes = 0;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        jsonBytes += buf.length;
        if (jsonBytes > 2 * 1024 * 1024) {
          res.status(413).json({ error: "JSON request payload exceeds 2MB limit." });
          return;
        }
        jsonChunks.push(buf);
      }
      if (jsonBytes > 0) {
        try {
          parsedBody = JSON.parse(Buffer.concat(jsonChunks).toString("utf8"));
        } catch {
          res.status(400).json({ error: "Invalid JSON request body." });
          return;
        }
      }
    }
    if (parsedBody !== void 0) {
      if (typeof parsedBody !== "object" || parsedBody === null || Array.isArray(parsedBody)) {
        res.status(400).json({ error: "Request body must be a JSON object." });
        return;
      }
      headers["Content-Type"] = config.contentType ?? FS_JSON_CONTENT_TYPE;
      body = JSON.stringify(parsedBody);
    }
  }
  try {
    const upstream = await fetch(url, {
      method: config.method,
      headers,
      body,
      signal: AbortSignal.timeout(12e3)
    });
    if (upstream.status === 401) {
      clearExpiredSession(auth.sid, res, opts);
      res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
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
    let parsed = null;
    if (rawText.trim()) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }
    }
    if (!upstream.ok) {
      const upstreamError = parsed?.["error_description"] || parsed?.["error"] || `FamilySearch ${config.errorLabel} returned HTTP ${upstream.status}.`;
      res.status(upstream.status === 403 ? 403 : 400).json({ error: upstreamError });
      return;
    }
    const rawLocation = upstream.headers.get("location") || "";
    const location = rawLocation && isAllowedFsHttpsUrl(rawLocation) ? rawLocation : "";
    const entityId = upstream.headers.get("x-entity-id") || upstream.headers.get("x-entity-forwarded-id") || "";
    if (location) {
      res.setHeader("X-FS-Location", location);
    }
    if (entityId) {
      res.setHeader("X-Entity-Id", entityId);
    }
    if (parsed) {
      res.status(upstream.status).json(parsed);
      return;
    }
    res.status(upstream.status).json({
      ...config.emptyOkPayload ?? { ok: true },
      ...entityId ? { entityId } : {},
      ...location ? { location } : {}
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : `Failed to call FamilySearch ${config.errorLabel}.`
    });
  }
}
function registerFamilySearchDiscoveryRoutes(app, opts) {
  app.head("/api/familysearch/couple-relationships/:crid", async (req, res) => {
    const auth = requireSession(req, res, opts);
    if (!auth) return;
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).end();
      return;
    }
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["persons"]);
    const queryStr = qs.toString();
    try {
      const upstream = await fetch(
        `${getFamilySearchApiBase()}/platform/tree/couple-relationships/${encodeURIComponent(crid)}${queryStr ? `?${queryStr}` : ""}`,
        {
          method: "HEAD",
          headers: {
            Authorization: `Bearer ${auth.session.accessToken}`,
            Accept: DEFAULT_ACCEPT
          },
          signal: AbortSignal.timeout(8e3)
        }
      );
      if (upstream.status === 401) {
        clearExpiredSession(auth.sid, res, opts);
        res.status(401).end();
        return;
      }
      const passHeaders = ["etag", "last-modified", "allow", "x-entity-id", "content-type"];
      for (const name of passHeaders) {
        const val = upstream.headers.get(name);
        if (val) res.setHeader(name, val);
      }
      res.status(upstream.status).end();
    } catch {
      res.status(500).end();
    }
  });
  app.get("/api/familysearch/couple-relationships/:crid", async (req, res) => {
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: "Invalid Couple Relationship ID." });
      return;
    }
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["persons"]);
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}`,
      query: qs,
      errorLabel: `couple relationship ${crid}`
    });
  });
  app.post("/api/familysearch/couple-relationships/:crid", async (req, res) => {
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: "Invalid Couple Relationship ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "POST",
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}`,
      contentType: FS_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, coupleRelationshipId: crid },
      errorLabel: `couple relationship ${crid}`
    });
  });
  app.delete("/api/familysearch/couple-relationships/:crid", async (req, res) => {
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: "Invalid Couple Relationship ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "DELETE",
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}`,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, coupleRelationshipId: crid, deleted: true },
      errorLabel: `couple relationship ${crid}`
    });
  });
  app.delete(
    "/api/familysearch/couple-relationships/:crid/conclusions/:cid",
    async (req, res) => {
      const crid = String(req.params["crid"] ?? "").trim();
      const cid = String(req.params["cid"] ?? "").trim();
      if (!isValidId(crid) || !isValidId(cid)) {
        res.status(400).json({ error: "Invalid Couple Relationship or Conclusion ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "DELETE",
        upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/conclusions/${encodeURIComponent(cid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, coupleRelationshipId: crid, conclusionId: cid, deleted: true },
        errorLabel: `couple relationship conclusion ${cid}`
      });
    }
  );
  app.get("/api/familysearch/couple-relationships/:crid/source-references", async (req, res) => {
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: "Invalid Couple Relationship ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/source-references`,
      errorLabel: `couple relationship source references for ${crid}`
    });
  });
  app.post("/api/familysearch/couple-relationships/:crid/source-references", async (req, res) => {
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: "Invalid Couple Relationship ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "POST",
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/source-references`,
      contentType: GEDCOMX_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, coupleRelationshipId: crid },
      errorLabel: `couple relationship source reference for ${crid}`
    });
  });
  app.delete(
    "/api/familysearch/couple-relationships/:crid/source-references/:srid",
    async (req, res) => {
      const crid = String(req.params["crid"] ?? "").trim();
      const srid = String(req.params["srid"] ?? "").trim();
      if (!isValidId(crid) || !isValidId(srid)) {
        res.status(400).json({ error: "Invalid Couple Relationship or Source Reference ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "DELETE",
        upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/source-references/${encodeURIComponent(srid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: {
          ok: true,
          coupleRelationshipId: crid,
          sourceReferenceId: srid,
          deleted: true
        },
        errorLabel: `couple relationship source reference ${srid}`
      });
    }
  );
  app.get("/api/familysearch/couple-relationships/:crid/sources", async (req, res) => {
    const crid = String(req.params["crid"] ?? "").trim();
    if (!isValidId(crid)) {
      res.status(400).json({ error: "Invalid Couple Relationship ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: `/platform/tree/couple-relationships/${encodeURIComponent(crid)}/sources`,
      errorLabel: `couple relationship sources for ${crid}`
    });
  });
  app.get(
    "/api/familysearch/child-and-parents-relationships/:caprid/sources",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "GET",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/sources`,
        errorLabel: `child-and-parents sources for ${caprid}`
      });
    }
  );
  app.get(
    "/api/familysearch/child-and-parents-relationships/:caprid/notes",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "GET",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes`,
        errorLabel: `child-and-parents notes for ${caprid}`
      });
    }
  );
  app.post(
    "/api/familysearch/child-and-parents-relationships/:caprid/notes",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "POST",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes`,
        contentType: FS_JSON_CONTENT_TYPE,
        includeBody: true,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, childAndParentsRelationshipId: caprid },
        errorLabel: `child-and-parents note creation for ${caprid}`
      });
    }
  );
  app.get(
    "/api/familysearch/child-and-parents-relationships/:caprid/notes/:nid",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      const nid = String(req.params["nid"] ?? "").trim();
      if (!isValidId(caprid) || !isValidId(nid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship or Note ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "GET",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes/${encodeURIComponent(nid)}`,
        errorLabel: `child-and-parents note ${nid}`
      });
    }
  );
  app.delete(
    "/api/familysearch/child-and-parents-relationships/:caprid/notes/:nid",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      const nid = String(req.params["nid"] ?? "").trim();
      if (!isValidId(caprid) || !isValidId(nid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship or Note ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "DELETE",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/notes/${encodeURIComponent(nid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, childAndParentsRelationshipId: caprid, noteId: nid, deleted: true },
        errorLabel: `child-and-parents note ${nid}`
      });
    }
  );
  app.get(
    "/api/familysearch/child-and-parents-relationships/:caprid/source-references",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "GET",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/source-references`,
        errorLabel: `child-and-parents source references for ${caprid}`
      });
    }
  );
  app.post(
    "/api/familysearch/child-and-parents-relationships/:caprid/source-references",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      if (!isValidId(caprid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "POST",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/source-references`,
        contentType: FS_JSON_CONTENT_TYPE,
        includeBody: true,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: { ok: true, childAndParentsRelationshipId: caprid },
        errorLabel: `child-and-parents source reference creation for ${caprid}`
      });
    }
  );
  app.delete(
    "/api/familysearch/child-and-parents-relationships/:caprid/source-references/:srid",
    async (req, res) => {
      const caprid = String(req.params["caprid"] ?? "").trim();
      const srid = String(req.params["srid"] ?? "").trim();
      if (!isValidId(caprid) || !isValidId(srid)) {
        res.status(400).json({ error: "Invalid Child-and-Parents Relationship or Source Reference ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "DELETE",
        upstreamPath: `/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/source-references/${encodeURIComponent(srid)}`,
        includeReason: true,
        requireOrigin: true,
        emptyOkPayload: {
          ok: true,
          childAndParentsRelationshipId: caprid,
          sourceReferenceId: srid,
          deleted: true
        },
        errorLabel: `child-and-parents source reference ${srid}`
      });
    }
  );
  app.get("/api/familysearch/persons/:pid/portrait", async (req, res) => {
    const auth = requireSession(req, res, opts);
    if (!auth) return;
    const pid = String(req.params["pid"] ?? "").trim();
    if (!isValidId(pid)) {
      res.status(400).json({ error: "Invalid Person ID." });
      return;
    }
    const qs = new URLSearchParams();
    const rawDefault = typeof req.query["default"] === "string" ? req.query["default"].trim() : "";
    if (rawDefault) {
      if (!isAllowedFsHttpsUrl(rawDefault)) {
        res.status(400).json({ error: "Invalid default portrait URL." });
        return;
      }
      qs.set("default", rawDefault);
    }
    try {
      const queryStr = qs.toString();
      const upstream = await fetch(
        `${getFamilySearchApiBase()}/platform/tree/persons/${encodeURIComponent(pid)}/portrait${queryStr ? `?${queryStr}` : ""}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${auth.session.accessToken}`
          },
          redirect: "manual",
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (upstream.status === 401) {
        clearExpiredSession(auth.sid, res, opts);
        res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
        return;
      }
      if (upstream.status === 204 || upstream.status === 404) {
        res.status(upstream.status).end();
        return;
      }
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get("location") || "";
        if (!isAllowedFsHttpsUrl(location)) {
          res.status(502).json({ error: "Unexpected portrait redirect target." });
          return;
        }
        res.json({ personId: pid, portraitUrl: location });
        return;
      }
      if (!upstream.ok) {
        res.status(upstream.status === 403 ? 403 : 400).json({
          error: `FamilySearch portrait lookup returned HTTP ${upstream.status}.`
        });
        return;
      }
      const contentType = upstream.headers.get("content-type") || "application/octet-stream";
      if (!/^image\//i.test(contentType)) {
        res.status(502).json({ error: "Unexpected portrait content type." });
        return;
      }
      const bytes = Buffer.from(await upstream.arrayBuffer());
      res.setHeader("Content-Type", contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(bytes);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch person portrait."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/portrait", async (req, res) => {
    const pid = String(req.params["pid"] ?? "").trim();
    if (!isValidId(pid)) {
      res.status(400).json({ error: "Invalid Person ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "DELETE",
      upstreamPath: `/platform/tree/persons/${encodeURIComponent(pid)}/portrait`,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true, personId: pid, portraitDeleted: true },
      errorLabel: `portrait for ${pid}`
    });
  });
  app.get("/api/familysearch/persons/:pid/sources", async (req, res) => {
    const pid = String(req.params["pid"] ?? "").trim();
    if (!isValidId(pid)) {
      res.status(400).json({ error: "Invalid Person ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: `/platform/tree/persons/${encodeURIComponent(pid)}/sources`,
      errorLabel: `sources for ${pid}`
    });
  });
  app.get("/api/familysearch/source-references", async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["description", "source"]);
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/tree/source-references",
      query: qs,
      errorLabel: "source references query"
    });
  });
  for (const kind of ["parent", "spouse"]) {
    const routePath = `/api/familysearch/users/:uid/preferred-${kind}-relationships/:pid`;
    const upstreamKind = `preferred-${kind}-relationships`;
    app.get(routePath, async (req, res) => {
      const uid = String(req.params["uid"] ?? "").trim();
      const pid = String(req.params["pid"] ?? "").trim();
      if (!isValidId(uid) || !isValidId(pid)) {
        res.status(400).json({ error: "Invalid User ID or Person ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "GET",
        upstreamPath: `/platform/tree/users/${encodeURIComponent(uid)}/${upstreamKind}/${encodeURIComponent(pid)}`,
        errorLabel: `preferred ${kind} relationship`
      });
    });
    app.put(routePath, async (req, res) => {
      const uid = String(req.params["uid"] ?? "").trim();
      const pid = String(req.params["pid"] ?? "").trim();
      if (!isValidId(uid) || !isValidId(pid)) {
        res.status(400).json({ error: "Invalid User ID or Person ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "PUT",
        upstreamPath: `/platform/tree/users/${encodeURIComponent(uid)}/${upstreamKind}/${encodeURIComponent(pid)}`,
        contentType: FS_JSON_CONTENT_TYPE,
        includeBody: req.body !== void 0 && Object.keys(req.body ?? {}).length > 0,
        requireOrigin: true,
        emptyOkPayload: { ok: true, userId: uid, personId: pid, kind },
        errorLabel: `preferred ${kind} relationship`
      });
    });
    app.delete(routePath, async (req, res) => {
      const uid = String(req.params["uid"] ?? "").trim();
      const pid = String(req.params["pid"] ?? "").trim();
      if (!isValidId(uid) || !isValidId(pid)) {
        res.status(400).json({ error: "Invalid User ID or Person ID." });
        return;
      }
      await forwardJsonRequest(req, res, opts, {
        method: "DELETE",
        upstreamPath: `/platform/tree/users/${encodeURIComponent(uid)}/${upstreamKind}/${encodeURIComponent(pid)}`,
        requireOrigin: true,
        emptyOkPayload: { ok: true, userId: uid, personId: pid, kind, deleted: true },
        errorLabel: `preferred ${kind} relationship`
      });
    });
  }
  app.get("/api/familysearch/users/agents/:uid", async (req, res) => {
    const uid = String(req.params["uid"] ?? "").trim();
    if (!isValidId(uid)) {
      res.status(400).json({ error: "Invalid Agent/User ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: `/platform/users/agents/${encodeURIComponent(uid)}`,
      errorLabel: `agent ${uid}`
    });
  });
  app.get("/api/familysearch/users/:uid/history", async (req, res) => {
    const uid = String(req.params["uid"] ?? "").trim();
    if (!isValidId(uid)) {
      res.status(400).json({ error: "Invalid User ID." });
      return;
    }
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: `/platform/users/${encodeURIComponent(uid)}/history`,
      errorLabel: `user history for ${uid}`
    });
  });
  app.post("/api/familysearch/tree/relationships", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "POST",
      upstreamPath: "/platform/tree/relationships",
      contentType: FS_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: "relationship creation"
    });
  });
  app.get("/api/familysearch/memories", async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["start", "count", "type"]);
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/memories/memories",
      query: qs,
      errorLabel: "memories collection"
    });
  });
  app.post("/api/familysearch/memories", async (req, res) => {
    const auth = requireSession(req, res, opts, true);
    if (!auth) return;
    const ALLOWED_MEMORY_CONTENT_TYPES = /* @__PURE__ */ new Set([
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/tiff",
      "image/webp",
      "image/bmp",
      "application/pdf",
      "text/plain",
      "text/html",
      "application/json",
      "application/x-fs-v1+json",
      "application/x-gedcomx-v1+json",
      "multipart/form-data",
      "multipart/mixed"
    ]);
    const fullContentTypeHeader = String(req.headers["content-type"] || "application/octet-stream");
    const rawContentType = fullContentTypeHeader.split(";")[0].trim().toLowerCase();
    if (!ALLOWED_MEMORY_CONTENT_TYPES.has(rawContentType)) {
      res.status(400).json({ error: "Unsupported memory upload content type." });
      return;
    }
    let outgoingContentType = rawContentType;
    if (rawContentType === "multipart/form-data" || rawContentType === "multipart/mixed") {
      const boundaryMatch = fullContentTypeHeader.match(/;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i);
      const boundary = (boundaryMatch?.[1] || boundaryMatch?.[2] || "").trim();
      if (!boundary || boundary.length > 70 || !/^[A-Za-z0-9'()+_,-./:=?]+$/.test(boundary)) {
        res.status(400).json({ error: "Invalid or missing multipart boundary." });
        return;
      }
      outgoingContentType = `${rawContentType}; boundary=${boundary}`;
    }
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["title", "description", "filename", "type"]);
    const queryStr = qs.toString();
    const ALLOWED_ACCEPT_TYPES = /* @__PURE__ */ new Set([
      "application/json",
      "application/x-fs-v1+json",
      "application/x-gedcomx-v1+json",
      "application/x-fs-v1+xml",
      "application/x-gedcomx-v1+xml",
      "application/xml"
    ]);
    const requestedAccept = String(req.headers["accept"] || "").trim().toLowerCase();
    const outgoingAccept = ALLOWED_ACCEPT_TYPES.has(requestedAccept) ? requestedAccept : "application/x-fs-v1+json, application/json";
    const headers = {
      Authorization: `Bearer ${auth.session.accessToken}`,
      Accept: outgoingAccept,
      "Content-Type": outgoingContentType
    };
    const rawDisposition = typeof req.headers["content-disposition"] === "string" ? req.headers["content-disposition"] : "";
    const fnMatch = rawDisposition.match(/filename\*?=(?:UTF-8'')?["']?([^"';\r\n]+)["']?/i);
    const rawFilename = fnMatch?.[1]?.trim() || (typeof req.query["filename"] === "string" ? req.query["filename"].trim() : "");
    if (rawFilename) {
      const safeFilename = rawFilename.replace(/^.*[\\/]/, "").replace(/["\\\r\n;]+/g, "").trim().slice(0, 120);
      if (safeFilename) {
        headers["Content-Disposition"] = `attachment; filename="${safeFilename}"`;
      }
    }
    const reason = sanitizeReason(req);
    if (reason) {
      headers["X-Reason"] = reason;
    }
    let outgoingBody;
    if (rawContentType === "application/json" || rawContentType === "application/x-fs-v1+json" || rawContentType === "application/x-gedcomx-v1+json") {
      let jsonBody = req.body;
      if (jsonBody === void 0) {
        const jsonChunks = [];
        let jsonBytes = 0;
        for await (const chunk of req) {
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          jsonBytes += buf.length;
          if (jsonBytes > 2 * 1024 * 1024) {
            res.status(413).json({ error: "JSON memory payload exceeds 2MB limit." });
            return;
          }
          jsonChunks.push(buf);
        }
        try {
          jsonBody = JSON.parse(Buffer.concat(jsonChunks).toString("utf8"));
        } catch {
          res.status(400).json({ error: "Invalid JSON request body." });
          return;
        }
      }
      if (typeof jsonBody !== "object" || jsonBody === null || Array.isArray(jsonBody)) {
        res.status(400).json({ error: "Request body must be a JSON object." });
        return;
      }
      outgoingBody = JSON.stringify(jsonBody);
    } else {
      const chunks = [];
      let totalBytes = 0;
      const maxUploadBytes = 15 * 1024 * 1024;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > maxUploadBytes) {
          res.status(413).json({ error: "Memory file upload exceeds 15MB limit." });
          return;
        }
        chunks.push(buf);
      }
      if (totalBytes === 0) {
        res.status(400).json({ error: "Memory file upload body is empty." });
        return;
      }
      outgoingBody = Buffer.concat(chunks);
    }
    try {
      const upstream = await fetch(
        `${getFamilySearchApiBase()}/platform/memories/memories${queryStr ? `?${queryStr}` : ""}`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(3e4)
        }
      );
      if (upstream.status === 401) {
        clearExpiredSession(auth.sid, res, opts);
        res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
        return;
      }
      const rawText = await upstream.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!upstream.ok) {
        const upstreamError = parsed?.["error_description"] || parsed?.["error"] || `FamilySearch memory upload returned HTTP ${upstream.status}.`;
        res.status(upstream.status === 403 ? 403 : 400).json({ error: upstreamError });
        return;
      }
      const rawLocation = upstream.headers.get("location") || "";
      const location = rawLocation && isAllowedFsHttpsUrl(rawLocation) ? rawLocation : "";
      const entityId = upstream.headers.get("x-entity-id") || upstream.headers.get("x-entity-forwarded-id") || "";
      const entityIds = entityId ? entityId.split(",").map((id) => id.trim()).filter(Boolean) : [];
      const upstreamContentType = (upstream.headers.get("content-type") || "").toLowerCase();
      const rawXml = !parsed && upstreamContentType.includes("xml") && rawText.trim() ? rawText : void 0;
      res.status(upstream.status === 204 ? 200 : upstream.status).json({
        ok: true,
        uploaded: true,
        ...location ? { location } : {},
        ...entityId ? { entityId } : {},
        ...entityIds.length > 0 ? { entityIds } : {},
        data: parsed,
        ...rawXml ? { rawXml } : {}
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to upload FamilySearch memory."
      });
    }
  });
  app.get("/api/familysearch/users/current", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/users/current",
      errorLabel: "current user"
    });
  });
  app.get("/api/familysearch/discussions", async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["start", "count"]);
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/discussions/discussions",
      query: qs,
      errorLabel: "discussions collection"
    });
  });
  app.post("/api/familysearch/discussions", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "POST",
      upstreamPath: "/platform/discussions/discussions",
      contentType: FS_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: "discussion creation"
    });
  });
  app.get("/api/familysearch/sources/descriptions", async (req, res) => {
    const qs = new URLSearchParams();
    appendAllowedQueryParams(qs, req.query, ["start", "count"]);
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/sources/descriptions",
      query: qs,
      errorLabel: "source descriptions"
    });
  });
  app.post("/api/familysearch/sources/descriptions", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "POST",
      upstreamPath: "/platform/sources/descriptions",
      contentType: GEDCOMX_JSON_CONTENT_TYPE,
      includeBody: true,
      includeReason: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: "source description creation"
    });
  });
  app.get("/api/familysearch/collections/tree", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/collections/tree",
      errorLabel: "tree collection discovery"
    });
  });
  app.get("/api/familysearch/collection", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/collection",
      errorLabel: "platform collection discovery"
    });
  });
  app.get("/api/familysearch/names/segments", async (req, res) => {
    const fullName = typeof req.query["fullName"] === "string" ? req.query["fullName"].trim() : "";
    if (!fullName) {
      res.status(400).json({ error: "Missing required query parameter: fullName." });
      return;
    }
    const qs = new URLSearchParams();
    qs.set("fullName", fullName.slice(0, 500));
    appendAllowedQueryParams(qs, req.query, ["lang"]);
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/names/segments",
      query: qs,
      accept: GEDCOMX_JSON_CONTENT_TYPE,
      errorLabel: "name segments lookup"
    });
  });
  app.post("/api/familysearch/names/segments", async (req, res) => {
    await forwardJsonRequest(req, res, opts, {
      method: "POST",
      upstreamPath: "/platform/names/segments",
      contentType: GEDCOMX_JSON_CONTENT_TYPE,
      includeBody: true,
      requireOrigin: true,
      emptyOkPayload: { ok: true },
      errorLabel: "name segments"
    });
  });
  app.get("/api/familysearch/names/script", async (req, res) => {
    const text = typeof req.query["text"] === "string" ? req.query["text"].trim() : "";
    if (!text) {
      res.status(400).json({ error: "Missing required query parameter: text." });
      return;
    }
    const qs = new URLSearchParams();
    qs.set("text", text.slice(0, 500));
    await forwardJsonRequest(req, res, opts, {
      method: "GET",
      upstreamPath: "/platform/names/script",
      query: qs,
      accept: "application/json",
      errorLabel: "name script"
    });
  });
}

// server/supabaseArchiveRoutes.ts
import { createClient } from "@supabase/supabase-js";
import { createRemoteJWKSet, jwtVerify } from "jose";

// firebase-applet-config.json
var firebase_applet_config_default = {
  projectId: "gen-lang-client-0606401110",
  appId: "1:964814088226:web:03c696496b47b2705d427b",
  apiKey: "AIzaSyCg9ws-LK09bUaHyBs3UNOMFZbxQ-reqmM",
  authDomain: "gen-lang-client-0606401110.firebaseapp.com",
  firestoreDatabaseId: "ai-studio-0f6ce8a5-2b75-4047-ab9a-3b3872c3bbbf",
  storageBucket: "gen-lang-client-0606401110.firebasestorage.app",
  messagingSenderId: "964814088226",
  measurementId: "",
  oAuthClientId: "964814088226-cc7qiohoj80dk0eljpgv72rnl2i0v3qn.apps.googleusercontent.com",
  recaptchaSiteKey: ""
};

// server/genealogyMatching.ts
import crypto2 from "node:crypto";

// server/internationalGenealogy.ts
var WORLD_REGIONS = [
  {
    id: "us_territories",
    label: "United States and territories",
    shortLabel: "United States",
    description: "Federal states, District of Columbia, colonial charters, Puerto Rico, U.S. Virgin Islands, Guam, American Samoa, and territorial archives.",
    countries: ["United States", "Puerto Rico", "U.S. Virgin Islands", "Guam", "American Samoa", "Northern Mariana Islands"],
    historicalTerritories: ["Thirteen Colonies", "Northwest Territory", "Louisiana Purchase", "Indian Territory", "Hawaii Territory", "Dakota Territory"],
    languages: ["English", "Spanish", "French", "German", "Hawaiian"],
    calendars: ["gregorian", "julian_os"]
  },
  {
    id: "canada",
    label: "Canada",
    shortLabel: "Canada",
    description: "All Canadian provinces and territories plus pre-Confederation colonies, Acadian parishes, and Hudson\u2019s Bay Company jurisdictions.",
    countries: ["Canada"],
    historicalTerritories: ["Upper Canada", "Lower Canada", "New France", "Acadia", "Dominion of Newfoundland", "Rupert's Land", "Province of Canada"],
    languages: ["English", "French", "Scottish Gaelic", "Latin"],
    calendars: ["gregorian", "julian_os"]
  },
  {
    id: "uk_ireland",
    label: "United Kingdom and Ireland",
    shortLabel: "UK & Ireland",
    description: "England, Scotland, Wales, Northern Ireland, Republic of Ireland, Channel Islands, and the Isle of Man, including pre-1752 Old Style registers.",
    countries: ["United Kingdom", "England", "Scotland", "Wales", "Northern Ireland", "Ireland", "Channel Islands", "Isle of Man"],
    historicalTerritories: ["Kingdom of England", "Kingdom of Scotland", "Kingdom of Ireland", "Irish Free State", "Great Britain"],
    languages: ["English", "Irish", "Scottish Gaelic", "Welsh", "Latin", "Scots"],
    calendars: ["gregorian", "julian_os"]
  },
  {
    id: "europe",
    label: "Europe",
    shortLabel: "Europe",
    description: "Continental European civil registries, church metrical books, and historical empires across shifting 18th\u201320th century borders.",
    countries: [
      "Germany",
      "France",
      "Italy",
      "Spain",
      "Portugal",
      "Poland",
      "Netherlands",
      "Belgium",
      "Switzerland",
      "Sweden",
      "Norway",
      "Denmark",
      "Finland",
      "Austria",
      "Czech Republic",
      "Slovakia",
      "Hungary",
      "Ukraine",
      "Russia",
      "Greece",
      "Romania",
      "Lithuania",
      "Latvia",
      "Estonia",
      "Croatia"
    ],
    historicalTerritories: [
      "Prussia",
      "Kingdom of Prussia",
      "Austria-Hungary",
      "Galicia",
      "Russian Empire",
      "Congress Poland",
      "Bavaria",
      "W\xFCrttemberg",
      "Alsace-Lorraine",
      "Bohemia",
      "Moravia",
      "Pomerania",
      "Silesia",
      "Yugoslavia",
      "Czechoslovakia",
      "Ottoman Balkans"
    ],
    languages: ["German", "French", "Italian", "Spanish", "Portuguese", "Polish", "Dutch", "Swedish", "Norwegian", "Danish", "Russian", "Ukrainian", "Czech", "Hungarian", "Greek", "Latin"],
    calendars: ["gregorian", "julian_os", "french_republican"]
  },
  {
    id: "africa",
    label: "Africa",
    shortLabel: "Africa",
    description: "African national archives, colonial civil registers, probate estates, oral and mission collections across North, West, East, and Southern Africa.",
    countries: [
      "South Africa",
      "Nigeria",
      "Ghana",
      "Kenya",
      "Egypt",
      "Ethiopia",
      "Morocco",
      "Algeria",
      "Tunisia",
      "Senegal",
      "Sierra Leone",
      "Liberia",
      "Tanzania",
      "Zimbabwe",
      "Namibia",
      "Mauritius"
    ],
    historicalTerritories: ["Cape Colony", "Natal Colony", "Transvaal", "Orange Free State", "Gold Coast", "Rhodesia", "French West Africa", "Anglo-Egyptian Sudan"],
    languages: ["English", "French", "Arabic", "Afrikaans", "Dutch", "Portuguese", "Swahili", "Amharic"],
    calendars: ["gregorian", "islamic_hijri", "julian_os"]
  },
  {
    id: "caribbean",
    label: "Caribbean",
    shortLabel: "Caribbean",
    description: "Island civil registrations, parish baptisms, estate & manumission schedules, shipping manifests, and regional digital libraries.",
    countries: [
      "Jamaica",
      "Barbados",
      "Bahamas",
      "Trinidad and Tobago",
      "Cuba",
      "Dominican Republic",
      "Haiti",
      "Saint Lucia",
      "Grenada",
      "Saint Kitts and Nevis",
      "Antigua and Barbuda",
      "Cura\xE7ao"
    ],
    historicalTerritories: ["British West Indies", "French West Indies", "Spanish Caribbean", "Danish West Indies", "Leeward Islands", "Windward Islands"],
    languages: ["English", "Spanish", "French", "Dutch", "Haitian Creole"],
    calendars: ["gregorian", "julian_os"]
  },
  {
    id: "central_south_america",
    label: "Central and South America",
    shortLabel: "Central & South America",
    description: "Latin American national archives, diocesan sacramental books, notary deeds, immigration ports, and historic press collections.",
    countries: [
      "Mexico",
      "Guatemala",
      "Honduras",
      "El Salvador",
      "Nicaragua",
      "Costa Rica",
      "Panama",
      "Colombia",
      "Venezuela",
      "Brazil",
      "Argentina",
      "Chile",
      "Peru",
      "Ecuador",
      "Bolivia",
      "Uruguay",
      "Paraguay"
    ],
    historicalTerritories: ["New Spain", "Viceroyalty of Peru", "Viceroyalty of the Rio de la Plata", "New Granada", "Empire of Brazil", "Captaincy General of Guatemala"],
    languages: ["Spanish", "Portuguese", "Latin", "Italian", "German"],
    calendars: ["gregorian"]
  },
  {
    id: "asia",
    label: "Asia",
    shortLabel: "Asia",
    description: "South, East, and Southeast Asian civil, colonial presidency, passport, military, and lineage archives across multiple scripts and eras.",
    countries: [
      "India",
      "Pakistan",
      "Bangladesh",
      "Sri Lanka",
      "China",
      "Japan",
      "South Korea",
      "Taiwan",
      "Philippines",
      "Vietnam",
      "Indonesia",
      "Thailand",
      "Malaysia",
      "Singapore"
    ],
    historicalTerritories: ["British India", "Bengal Presidency", "Madras Presidency", "Bombay Presidency", "Empire of Japan", "Formosa", "Dutch East Indies", "Straits Settlements", "French Indochina", "Ceylon"],
    languages: ["English", "Hindi", "Urdu", "Bengali", "Tamil", "Japanese", "Chinese", "Korean", "Malay", "Dutch", "Spanish"],
    calendars: ["gregorian", "japanese_era", "islamic_hijri", "lunar_other"]
  },
  {
    id: "middle_east",
    label: "Middle East",
    shortLabel: "Middle East",
    description: "Ottoman population registers, Mandatory files, Gulf archival correspondence, community vital registers, and multi-calendar holdings.",
    countries: [
      "Israel",
      "Palestine",
      "Turkey",
      "Lebanon",
      "Syria",
      "Jordan",
      "Iraq",
      "Iran",
      "Saudi Arabia",
      "Yemen",
      "United Arab Emirates",
      "Qatar",
      "Oman",
      "Kuwait",
      "Bahrain",
      "Armenia",
      "Cyprus"
    ],
    historicalTerritories: ["Ottoman Empire", "Ottoman Syria", "Mandatory Palestine", "Transjordan", "Persia", "Mesopotamia", "Persian Gulf Residencies"],
    languages: ["Arabic", "Hebrew", "Turkish", "Persian", "English", "French", "Armenian", "Greek"],
    calendars: ["gregorian", "islamic_hijri", "hebrew", "julian_os"]
  },
  {
    id: "australia_new_zealand",
    label: "Australia and New Zealand",
    shortLabel: "Australia & NZ",
    description: "Australian colonial & federal records, convict/free settler manifests, newspapers, New Zealand probates, M\u0101ori land records, and gazettes.",
    countries: ["Australia", "New Zealand"],
    historicalTerritories: ["New South Wales Colony", "Victoria Colony", "Van Diemen's Land", "Queensland Colony", "South Australia Colony", "Colony of New Zealand"],
    languages: ["English", "M\u0101ori"],
    calendars: ["gregorian"]
  }
];
var WORLD_REGION_MAP = new Map(
  WORLD_REGIONS.map((r) => [r.id, r])
);
var VALID_WORLD_REGION_SET = new Set(WORLD_REGIONS.map((r) => r.id));
var INSTITUTION_TYPES = [
  { id: "national_archive", label: "National Archive" },
  { id: "government_archive", label: "Government Archive" },
  { id: "public_library", label: "Public Library" },
  { id: "historical_society", label: "Historical Society" },
  { id: "open_collection", label: "Authorized Open Collection" }
];
var VALID_INSTITUTION_TYPES = new Set(INSTITUTION_TYPES.map((i) => i.id));
var HISTORICAL_BOUNDARIES = [
  { key: "prussia", canonicalJurisdiction: "Prussia", modernCountries: ["Germany", "Poland", "Russia"], worldRegion: "europe", aliases: ["kingdom of prussia", "preussen", "east prussia", "west prussia", "ostpreussen", "westpreussen", "brandenburg"] },
  { key: "pommern", canonicalJurisdiction: "Pomerania (Pommern)", modernCountries: ["Germany", "Poland"], worldRegion: "europe", aliases: ["pomerania", "pommern", "pomorze", "stettin", "szczecin"] },
  { key: "silesia", canonicalJurisdiction: "Silesia (Schlesien)", modernCountries: ["Poland", "Germany", "Czech Republic"], worldRegion: "europe", aliases: ["silesia", "schlesien", "slask", "breslau", "wroclaw"] },
  { key: "galicia", canonicalJurisdiction: "Galicia (Galizien)", modernCountries: ["Poland", "Ukraine"], worldRegion: "europe", aliases: ["galicia", "galizien", "kingdom of galicia", "halychyna", "lemberg", "lviv", "krakow"] },
  { key: "austria-hungary", canonicalJurisdiction: "Austria-Hungary", modernCountries: ["Austria", "Hungary", "Czech Republic", "Slovakia", "Croatia", "Poland", "Ukraine", "Romania"], worldRegion: "europe", aliases: ["austria hungary", "austro hungarian empire", "habsburg", "k.u.k."] },
  { key: "bohemia", canonicalJurisdiction: "Bohemia & Moravia", modernCountries: ["Czech Republic"], worldRegion: "europe", aliases: ["bohemia", "moravia", "bohmen", "mahren", "cechy"] },
  { key: "czechoslovakia", canonicalJurisdiction: "Czechoslovakia", modernCountries: ["Czech Republic", "Slovakia"], worldRegion: "europe", aliases: ["czechoslovakia"] },
  { key: "yugoslavia", canonicalJurisdiction: "Yugoslavia", modernCountries: ["Croatia", "Serbia", "Slovenia", "Bosnia and Herzegovina"], worldRegion: "europe", aliases: ["yugoslavia", "jugoslavija"] },
  { key: "russian empire", canonicalJurisdiction: "Russian Empire", modernCountries: ["Russia", "Ukraine", "Belarus", "Poland", "Lithuania", "Latvia", "Estonia", "Finland"], worldRegion: "europe", aliases: ["russian empire", "imperial russia", "congress poland", "pale of settlement"] },
  { key: "alsace-lorraine", canonicalJurisdiction: "Alsace-Lorraine", modernCountries: ["France", "Germany"], worldRegion: "europe", aliases: ["alsace lorraine", "elsass lothringen", "alsace", "lorraine"] },
  { key: "bavaria", canonicalJurisdiction: "Kingdom of Bavaria", modernCountries: ["Germany"], worldRegion: "europe", aliases: ["bavaria", "bayern", "pfalz", "palatinate", "wurttemberg", "baden", "hanover", "saxony"] },
  { key: "upper canada", canonicalJurisdiction: "Upper Canada", modernCountries: ["Canada"], worldRegion: "canada", aliases: ["upper canada", "canada west", "ontario"] },
  { key: "lower canada", canonicalJurisdiction: "Lower Canada", modernCountries: ["Canada"], worldRegion: "canada", aliases: ["lower canada", "canada east", "new france", "quebec"] },
  { key: "acadia", canonicalJurisdiction: "Acadia", modernCountries: ["Canada"], worldRegion: "canada", aliases: ["acadia", "acadie", "nova scotia", "new brunswick"] },
  { key: "ruperts land", canonicalJurisdiction: "Rupert's Land", modernCountries: ["Canada"], worldRegion: "canada", aliases: ["ruperts land", "rupert's land", "newfoundland colony", "dominion of newfoundland"] },
  { key: "british west indies", canonicalJurisdiction: "British West Indies", modernCountries: ["Jamaica", "Barbados", "Trinidad and Tobago", "Bahamas"], worldRegion: "caribbean", aliases: ["british west indies", "west indies", "french west indies", "danish west indies", "colony of jamaica"] },
  { key: "new spain", canonicalJurisdiction: "New Spain", modernCountries: ["Mexico", "Guatemala"], worldRegion: "central_south_america", aliases: ["new spain", "nueva espana", "viceroyalty of peru", "new granada", "rio de la plata", "empire of brazil"] },
  { key: "cape colony", canonicalJurisdiction: "Cape Colony", modernCountries: ["South Africa"], worldRegion: "africa", aliases: ["cape colony", "natal colony", "transvaal", "orange free state"] },
  { key: "gold coast", canonicalJurisdiction: "Gold Coast", modernCountries: ["Ghana"], worldRegion: "africa", aliases: ["gold coast", "rhodesia"] },
  { key: "ottoman empire", canonicalJurisdiction: "Ottoman Empire", modernCountries: ["Turkey", "Syria", "Lebanon", "Iraq", "Israel", "Palestine", "Jordan"], worldRegion: "middle_east", aliases: ["ottoman empire", "ottoman syria", "sublime porte", "anatolia"] },
  { key: "mandatory palestine", canonicalJurisdiction: "Mandatory Palestine", modernCountries: ["Israel", "Palestine"], worldRegion: "middle_east", aliases: ["mandatory palestine", "british mandate of palestine", "palestine"] },
  { key: "persia", canonicalJurisdiction: "Persia", modernCountries: ["Iran"], worldRegion: "middle_east", aliases: ["persia"] },
  { key: "british india", canonicalJurisdiction: "British India", modernCountries: ["India", "Pakistan", "Bangladesh"], worldRegion: "asia", aliases: ["british india", "bengal presidency", "madras presidency", "bombay presidency"] },
  { key: "ceylon", canonicalJurisdiction: "Ceylon", modernCountries: ["Sri Lanka"], worldRegion: "asia", aliases: ["ceylon"] },
  { key: "dutch east indies", canonicalJurisdiction: "Dutch East Indies", modernCountries: ["Indonesia"], worldRegion: "asia", aliases: ["dutch east indies", "netherlands east indies"] },
  { key: "formosa", canonicalJurisdiction: "Formosa (Taiwan)", modernCountries: ["Taiwan"], worldRegion: "asia", aliases: ["formosa", "empire of japan", "straits settlements"] },
  { key: "van diemens land", canonicalJurisdiction: "Van Diemen's Land", modernCountries: ["Australia"], worldRegion: "australia_new_zealand", aliases: ["van diemens land", "van diemen's land", "new south wales colony", "victoria colony"] },
  { key: "thirteen colonies", canonicalJurisdiction: "Thirteen Colonies / Early U.S.", modernCountries: ["United States"], worldRegion: "us_territories", aliases: ["thirteen colonies", "indian territory", "hawaii territory", "louisiana purchase", "northwest territory"] }
];
var CHAR_TRANSLIT_MAP = {
  \u0142: "l",
  \u0141: "l",
  \u00F8: "o",
  \u00D8: "o",
  \u00E6: "ae",
  \u00C6: "ae",
  \u0153: "oe",
  \u0152: "oe",
  \u00DF: "ss",
  \u00FE: "th",
  \u00DE: "th",
  \u00F0: "d",
  \u00D0: "d",
  \u0111: "d",
  \u0110: "d"
};
var CYRILLIC_MAP = {
  \u0430: "a",
  \u0431: "b",
  \u0432: "v",
  \u0433: "g",
  \u0434: "d",
  \u0435: "e",
  \u0451: "yo",
  \u0436: "zh",
  \u0437: "z",
  \u0438: "i",
  \u0439: "y",
  \u043A: "k",
  \u043B: "l",
  \u043C: "m",
  \u043D: "n",
  \u043E: "o",
  \u043F: "p",
  \u0440: "r",
  \u0441: "s",
  \u0442: "t",
  \u0443: "u",
  \u0444: "f",
  \u0445: "kh",
  \u0446: "ts",
  \u0447: "ch",
  \u0448: "sh",
  \u0449: "shch",
  \u044A: "",
  \u044B: "y",
  \u044C: "",
  \u044D: "e",
  \u044E: "yu",
  \u044F: "ya",
  \u0456: "i",
  \u0457: "yi",
  \u0454: "ye",
  \u0491: "g"
};
var GREEK_MAP = {
  \u03B1: "a",
  \u03B2: "b",
  \u03B3: "g",
  \u03B4: "d",
  \u03B5: "e",
  \u03B6: "z",
  \u03B7: "i",
  \u03B8: "th",
  \u03B9: "i",
  \u03BA: "k",
  \u03BB: "l",
  \u03BC: "m",
  \u03BD: "n",
  \u03BE: "x",
  \u03BF: "o",
  \u03C0: "p",
  \u03C1: "r",
  \u03C3: "s",
  \u03C2: "s",
  \u03C4: "t",
  \u03C5: "y",
  \u03C6: "f",
  \u03C7: "ch",
  \u03C8: "ps",
  \u03C9: "o"
};
function transliterateToLatin(raw) {
  const input = String(raw || "");
  if (!input) return "";
  let out = "";
  for (const ch of input) {
    if (CHAR_TRANSLIT_MAP[ch]) {
      out += CHAR_TRANSLIT_MAP[ch];
      continue;
    }
    const lower = ch.toLowerCase();
    if (CYRILLIC_MAP[lower] !== void 0) {
      out += CYRILLIC_MAP[lower];
      continue;
    }
    if (GREEK_MAP[lower] !== void 0) {
      out += GREEK_MAP[lower];
      continue;
    }
    out += ch;
  }
  return out;
}
function normalizeInternationalText(raw) {
  const translit = transliterateToLatin(raw);
  return translit.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}
function expandGermanicUmlauts(raw) {
  const src = String(raw || "");
  if (!src) return [];
  const expanded = src.replace(/ä/gi, "ae").replace(/ö/gi, "oe").replace(/ü/gi, "ue").replace(/ß/g, "ss");
  const normA = normalizeInternationalText(src);
  const normB = normalizeInternationalText(expanded);
  return Array.from(new Set([normA, normB].filter(Boolean)));
}
var SURNAME_PARTICLES = /* @__PURE__ */ new Set([
  "van",
  "von",
  "zu",
  "der",
  "den",
  "de",
  "del",
  "della",
  "di",
  "da",
  "dos",
  "das",
  "du",
  "la",
  "le",
  "al",
  "el",
  "bin",
  "ibn",
  "ben",
  "abu",
  "ap"
]);
function extractInternationalNameVariants(input) {
  const rawOriginal = (input.originalName || input.fullName || "").trim() || null;
  const normalizedFull = normalizeInternationalText(rawOriginal) || null;
  const out = /* @__PURE__ */ new Set();
  if (rawOriginal) out.add(rawOriginal);
  if (normalizedFull) out.add(normalizedFull);
  for (const part of [input.firstName, input.middleName, input.surname, input.maidenName, rawOriginal]) {
    if (!part) continue;
    for (const v of expandGermanicUmlauts(part)) out.add(v);
  }
  const normSur = normalizeInternationalText(input.surname);
  if (normSur) {
    const tokens = normSur.split(" ").filter(Boolean);
    if (tokens.length > 1) {
      const stripped = tokens.filter((t) => !SURNAME_PARTICLES.has(t)).join(" ");
      if (stripped) out.add(stripped);
      out.add(tokens.join(""));
    }
    if (normSur.endsWith("owicz") || normSur.endsWith("ewicz")) {
      out.add(normSur.slice(0, -3) + "its");
      out.add(normSur.slice(0, -2) + "ch");
    }
    if (normSur.endsWith("ova")) out.add(normSur.slice(0, -1));
    if (normSur.endsWith("eva")) out.add(normSur.slice(0, -1));
    if (normSur.endsWith("dotter")) out.add(normSur.slice(0, -6) + "son");
    if (normSur.endsWith("datter")) out.add(normSur.slice(0, -6) + "sen");
  }
  return {
    originalName: rawOriginal,
    normalizedName: normalizedFull,
    variants: Array.from(out).slice(0, 28)
  };
}
var JAPANESE_ERA_BASES = [
  { regex: /\b(?:meiji|明治)\s*(\d{1,2})\b/i, name: "Meiji", baseYear: 1867 },
  { regex: /\b(?:taisho|taishō|大正)\s*(\d{1,2})\b/i, name: "Taish\u014D", baseYear: 1911 },
  { regex: /\b(?:showa|shōwa|昭和)\s*(\d{1,2})\b/i, name: "Sh\u014Dwa", baseYear: 1925 },
  { regex: /\b(?:heisei|平成)\s*(\d{1,2})\b/i, name: "Heisei", baseYear: 1988 },
  { regex: /\b(?:reiwa|令和)\s*(\d{1,2})\b/i, name: "Reiwa", baseYear: 2018 }
];
var ROMAN_MAP = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
  XIII: 13,
  XIV: 14
};
function normalizeInternationalDate(rawDate, calendarHint) {
  const hintRaw = String(calendarHint || "").trim().toLowerCase();
  const validHint = hintRaw === "julian_os" || hintRaw === "french_republican" || hintRaw === "hebrew" || hintRaw === "islamic_hijri" || hintRaw === "japanese_era" || hintRaw === "gregorian" || hintRaw === "lunar_other" ? hintRaw : null;
  if (rawDate === null || rawDate === void 0 || String(rawDate).trim() === "") {
    return {
      originalDateText: null,
      calendarSystem: validHint || "gregorian",
      eventYear: null,
      yearStart: null,
      yearEnd: null,
      note: null
    };
  }
  if (typeof rawDate === "number" && Number.isFinite(rawDate)) {
    const y = Math.trunc(rawDate);
    const valid = y >= 1e3 && y <= 2100 ? y : null;
    return {
      originalDateText: String(rawDate),
      calendarSystem: validHint || "gregorian",
      eventYear: valid,
      yearStart: valid,
      yearEnd: valid,
      note: null
    };
  }
  const text = String(rawDate).trim();
  const doubleMatch = text.match(/\b(1[0-9]{3})\s*\/\s*([0-9]{1,4})\b/);
  if (doubleMatch) {
    const y1 = parseInt(doubleMatch[1], 10);
    const tail = doubleMatch[2];
    const y2 = tail.length === 4 ? parseInt(tail, 10) : parseInt(String(y1).slice(0, 4 - tail.length) + tail, 10);
    const yrEnd = Number.isFinite(y2) && y2 >= y1 ? y2 : y1 + 1;
    return {
      originalDateText: text,
      calendarSystem: "julian_os",
      eventYear: yrEnd,
      yearStart: y1,
      yearEnd: yrEnd,
      note: `Julian Old Style double-date (${y1} O.S. / ${yrEnd} N.S.)`
    };
  }
  if (/\b(?:o\.?\s*s\.?|julian)\b/i.test(text) || validHint === "julian_os") {
    const ym = text.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
    const y = ym ? parseInt(ym[1], 10) : null;
    return {
      originalDateText: text,
      calendarSystem: "julian_os",
      eventYear: y,
      yearStart: y,
      yearEnd: y,
      note: "Julian (Old Style) calendar date"
    };
  }
  const repMatch = text.match(/\bAn\s+(XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I|\d{1,2})\b/i) || (validHint === "french_republican" ? text.match(/\b(\d{1,2})\b/) : null);
  if (repMatch || /\b(vendemiaire|brumaire|frimaire|nivose|pluviose|ventose|germinal|floreal|prairial|messidor|thermidor|fructidor)\b/i.test(normalizeInternationalText(text))) {
    if (repMatch) {
      const tok = repMatch[1].toUpperCase();
      const an = ROMAN_MAP[tok] || parseInt(tok, 10);
      if (Number.isFinite(an) && an >= 1 && an <= 14) {
        const startY = 1791 + an;
        const endY = startY + 1;
        return {
          originalDateText: text,
          calendarSystem: "french_republican",
          eventYear: startY,
          yearStart: startY,
          yearEnd: endY,
          note: `French Republican Year ${tok} (spans ${startY}\u2013${endY})`
        };
      }
    }
  }
  for (const era of JAPANESE_ERA_BASES) {
    const em = text.match(era.regex);
    if (em) {
      const n = parseInt(em[1], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 70) {
        const greg = era.baseYear + n;
        return {
          originalDateText: text,
          calendarSystem: "japanese_era",
          eventYear: greg,
          yearStart: greg,
          yearEnd: greg,
          note: `Japanese Imperial Era (${era.name} ${n} = ${greg} CE)`
        };
      }
    }
  }
  const hijriMatch = text.match(/\b(1[0-4][0-9]{2}|[5-9][0-9]{2})\s*(?:A\.?\s*H\.?|H\b|Hijri)\b/i) || (validHint === "islamic_hijri" ? text.match(/\b(\d{3,4})\b/) : null);
  if (hijriMatch) {
    const ah = parseInt(hijriMatch[1], 10);
    if (Number.isFinite(ah) && ah >= 500 && ah <= 1550) {
      const approx = Math.round(ah * 0.970224 + 621.5774);
      return {
        originalDateText: text,
        calendarSystem: "islamic_hijri",
        eventYear: approx,
        yearStart: approx - 1,
        yearEnd: approx + 1,
        note: `Islamic Hijri year ${ah} AH (~${approx} CE)`
      };
    }
  }
  const hebrewMatch = text.match(/\b(5[0-9]{3})\b/) || (validHint === "hebrew" ? text.match(/\b(\d{4})\b/) : null);
  if (hebrewMatch && (/\b(A\.?\s*M\.?|tishrei|cheshvan|kislev|tevet|shevat|adar|nisan|iyar|sivan|tammuz|av|elul|hebrew)\b/i.test(text) || parseInt(hebrewMatch[1], 10) >= 5e3)) {
    const am = parseInt(hebrewMatch[1], 10);
    if (am >= 4800 && am <= 5900) {
      const gEnd = am - 3760;
      const gStart = gEnd - 1;
      return {
        originalDateText: text,
        calendarSystem: "hebrew",
        eventYear: gEnd,
        yearStart: gStart,
        yearEnd: gEnd,
        note: `Hebrew year ${am} AM (spans ${gStart}\u2013${gEnd} CE)`
      };
    }
  }
  const gMatch = text.match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  const gregYear = gMatch ? parseInt(gMatch[1], 10) : null;
  return {
    originalDateText: text,
    calendarSystem: validHint || "gregorian",
    eventYear: gregYear,
    yearStart: gregYear,
    yearEnd: gregYear,
    note: null
  };
}
function resolveHistoricalLocation(input) {
  const combinedNorm = normalizeInternationalText(
    [
      input.historicalJurisdiction,
      input.modernCountry,
      input.country,
      input.stateProvince,
      input.county,
      input.city,
      input.eventLocation,
      input.birthPlace,
      input.deathPlace
    ].filter(Boolean).join(" ")
  );
  let worldRegion = input.worldRegion && VALID_WORLD_REGION_SET.has(input.worldRegion) ? input.worldRegion : null;
  let historicalJurisdiction = input.historicalJurisdiction?.trim() || null;
  let modernCountry = input.modernCountry?.trim() || input.country?.trim() || null;
  const variants = /* @__PURE__ */ new Set();
  for (const field of [
    input.country,
    input.stateProvince,
    input.county,
    input.city,
    input.historicalJurisdiction,
    input.modernCountry
  ]) {
    if (field && field.trim()) variants.add(field.trim());
  }
  for (const entry of HISTORICAL_BOUNDARIES) {
    const candidates = [entry.key, ...entry.aliases];
    const matched = candidates.some((al) => combinedNorm.includes(normalizeInternationalText(al)));
    if (matched) {
      if (!historicalJurisdiction) historicalJurisdiction = entry.canonicalJurisdiction;
      if (!worldRegion) worldRegion = entry.worldRegion;
      for (const mc of entry.modernCountries) variants.add(mc);
      for (const al of entry.aliases.slice(0, 4)) variants.add(al);
      if (!modernCountry && entry.modernCountries.length === 1) {
        modernCountry = entry.modernCountries[0];
      }
      break;
    }
  }
  if (!worldRegion && combinedNorm) {
    for (const region of WORLD_REGIONS) {
      if (region.countries.some((c) => {
        const nc = normalizeInternationalText(c);
        return nc.length >= 4 && combinedNorm.includes(nc);
      })) {
        worldRegion = region.id;
        if (!modernCountry) {
          const matchedCountry = region.countries.find(
            (c) => combinedNorm.includes(normalizeInternationalText(c))
          );
          if (matchedCountry) modernCountry = matchedCountry;
        }
        break;
      }
    }
    if (!worldRegion && /\b(usa|u s a|united states)\b/.test(combinedNorm)) {
      worldRegion = "us_territories";
      if (!modernCountry) modernCountry = "United States";
    }
  }
  return {
    worldRegion,
    modernCountry: modernCountry || null,
    historicalJurisdiction: historicalJurisdiction || null,
    locationVariants: Array.from(variants).slice(0, 20)
  };
}

// server/genealogyMatching.ts
var NAME_EQUIVALENTS = {
  william: ["wm", "will", "willy", "willie", "bill", "billy", "liam", "wilhelm"],
  john: ["jno", "jack", "johnny", "johan", "johann", "jonathan", "jehan"],
  james: ["jas", "jim", "jimmy", "jamie", "jacob", "jacobus"],
  robert: ["robt", "bob", "bobby", "rob", "robbie", "rupert"],
  thomas: ["thos", "tom", "tommy", "thom"],
  charles: ["chas", "charlie", "charley", "carl", "karl"],
  george: ["geo", "georgie", "jorge", "georg"],
  richard: ["rich", "rick", "dick", "ricardo"],
  henry: ["hy", "harry", "hank", "heinrich", "henri"],
  edward: ["ed", "eddie", "edwin", "ned", "ted", "eduard"],
  joseph: ["jos", "joe", "joey", "josef", "jose"],
  samuel: ["sam", "sammy", "saml"],
  benjamin: ["ben", "benj", "benny"],
  alexander: ["alex", "alec", "sandy", "xander"],
  elizabeth: ["eliza", "liz", "lizzie", "betsy", "betty", "beth", "lisa", "elisabeth", "libby"],
  margaret: ["maggie", "peggy", "marge", "margie", "meg", "gretchen", "marguerite"],
  catherine: ["katherine", "katharine", "kate", "katie", "cathy", "kathy", "kitty", "catalina"],
  katherine: ["catherine", "katharine", "kate", "katie", "cathy", "kathy", "kitty"],
  mary: ["marie", "maria", "polly", "molly", "mae", "may", "mamie"],
  ann: ["anne", "anna", "annie", "nancy", "nan"],
  anne: ["ann", "anna", "annie", "nancy", "nan"],
  sarah: ["sally", "sadie", "sara"],
  jane: ["jennie", "jenny", "janet", "jean", "joan"],
  rebecca: ["becky", "becca", "rebekah"],
  abigail: ["abby", "abbie", "gail"],
  francis: ["frank", "frances", "fanny"],
  frances: ["fanny", "fannie", "fran", "francis"],
  dorothy: ["dot", "dottie", "dolly", "dorothea"],
  eleanor: ["ellen", "nell", "nellie", "nora", "eleanora"],
  helen: ["helena", "ellen", "nell", "nellie", "lena"],
  susannah: ["susan", "susie", "sue", "sukey"],
  susan: ["susannah", "susie", "sue", "sukey"],
  patrick: ["pat", "paddy", "patsy"],
  michael: ["mike", "mick", "mickey", "miguel"],
  daniel: ["dan", "danny"],
  david: ["dave", "davey"],
  peter: ["pete", "pietro", "pedro"],
  andrew: ["andy", "drew", "andreas"],
  frederick: ["fred", "freddie", "friedrich"],
  nicholas: ["nick", "nico", "nicolas"],
  christopher: ["chris", "kit", "kristopher"],
  jacob: ["jake", "jakob", "james"],
  stephen: ["steven", "steve", "stefan"],
  steven: ["stephen", "steve", "stefan"],
  philip: ["phillip", "phil", "felipe"],
  phillip: ["philip", "phil", "felipe"],
  mathilda: ["matilda", "tillie", "mattie", "maud"],
  matilda: ["mathilda", "tillie", "mattie", "maud"],
  amanda: ["mandy"],
  caroline: ["carrie", "carol", "carolina", "lina"],
  charlotte: ["lottie", "charlie"],
  emily: ["emma", "emmie", "emilia"],
  hannah: ["anna", "annie", "hannah"],
  harriet: ["hattie", "henrietta"],
  julia: ["julie", "juliet"],
  laura: ["laurie", "lora"],
  lucy: ["lucia", "lucille"],
  martha: ["mattie", "patsy", "patty"],
  rachel: ["racheal", "rachael"],
  theresa: ["teresa", "tess", "tessie", "tracy"]
};
function normalizeText(raw) {
  return normalizeInternationalText(raw);
}
function soundex(raw) {
  const cleaned = normalizeText(raw).replace(/[^a-z]/g, "");
  if (!cleaned) return "";
  const first = cleaned[0].toUpperCase();
  const map = {
    b: "1",
    f: "1",
    p: "1",
    v: "1",
    c: "2",
    g: "2",
    j: "2",
    k: "2",
    q: "2",
    s: "2",
    x: "2",
    z: "2",
    d: "3",
    t: "3",
    l: "4",
    m: "5",
    n: "5",
    r: "6"
  };
  let code = first;
  let prev = map[cleaned[0]] || "";
  for (let i = 1; i < cleaned.length && code.length < 4; i++) {
    const ch = cleaned[i];
    const digit = map[ch] || "";
    if (digit && digit !== prev) {
      code += digit;
    }
    prev = digit;
  }
  return code.padEnd(4, "0");
}
function expandNameVariants(firstName, middleName, surname, maidenName) {
  const out = /* @__PURE__ */ new Set();
  const f = normalizeText(firstName);
  const m = normalizeText(middleName);
  const s = normalizeText(surname);
  const mn = normalizeText(maidenName);
  if (f) {
    out.add(f);
    for (const v of NAME_EQUIVALENTS[f] || []) out.add(v);
    for (const [canon, alts] of Object.entries(NAME_EQUIVALENTS)) {
      if (alts.includes(f)) {
        out.add(canon);
        for (const a of alts) out.add(a);
      }
    }
  }
  if (m) out.add(m);
  if (s) {
    out.add(s);
    if (s.startsWith("mac") && s.length > 4) out.add(`mc${s.slice(3)}`);
    if (s.startsWith("mc") && s.length > 3) out.add(`mac${s.slice(2)}`);
    if (s.endsWith("son")) out.add(`${s.slice(0, -3)}sen`);
    if (s.endsWith("sen")) out.add(`${s.slice(0, -3)}son`);
    if (s.includes("y")) out.add(s.replace(/y/g, "i"));
    if (s.includes("i")) out.add(s.replace(/i/g, "y"));
    if (s.endsWith("e") && s.length > 3) out.add(s.slice(0, -1));
  }
  if (mn) {
    out.add(mn);
    if (mn.startsWith("mac") && mn.length > 4) out.add(`mc${mn.slice(3)}`);
    if (mn.startsWith("mc") && mn.length > 3) out.add(`mac${mn.slice(2)}`);
  }
  const intl = extractInternationalNameVariants({
    firstName,
    middleName,
    surname,
    maidenName
  });
  for (const v of intl.variants) {
    const nv = normalizeText(v);
    if (nv) out.add(nv);
  }
  return Array.from(out).slice(0, 32);
}
function extractYear(raw) {
  return normalizeInternationalDate(raw).eventYear;
}
function isLikelyLiving(input) {
  if (input.isLiving === true) return true;
  if (input.deathYear || input.deathDate && input.deathDate.trim().length > 0) return false;
  const bYear = input.birthYear ?? extractYear(input.birthDate);
  const currentYear = (/* @__PURE__ */ new Date()).getUTCFullYear();
  if (bYear !== null && bYear >= currentYear - 110) {
    return true;
  }
  return false;
}
function computeRecordDedupeHash(input) {
  const sourceIdent = normalizeText(input.referenceCode) || normalizeText(input.sourceUrl);
  const key = [
    normalizeText(input.moduleType),
    normalizeText(input.fullName),
    input.birthYear ?? "",
    input.eventYear ?? "",
    normalizeText(input.location),
    sourceIdent
  ].join("|");
  return crypto2.createHash("sha256").update(key).digest("hex").slice(0, 32);
}
function tokenOverlapScore(a, b) {
  const ta = new Set(normalizeText(a).split(" ").filter((t) => t.length >= 2));
  const tb = new Set(normalizeText(b).split(" ").filter((t) => t.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const t of ta) {
    if (tb.has(t)) hits++;
  }
  return hits / Math.min(ta.size, tb.size);
}
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}
function scoreRecordMatch(profile, record) {
  let score = 0;
  const evidence = [];
  const pf = normalizeText(profile.firstName);
  const pm = normalizeText(profile.middleName);
  const ps = normalizeText(profile.lastName);
  const pmn = normalizeText(profile.maidenName);
  const rf = normalizeText(record.first_name || record.full_name.split(" ")[0]);
  const rm = normalizeText(record.middle_name);
  const rs = normalizeText(record.surname || record.full_name.split(" ").slice(-1)[0]);
  const rmn = normalizeText(record.maiden_name);
  const pFirstVariants = expandNameVariants(pf, pm, ps, pmn);
  const rVariants = new Set((record.name_variants || []).map(normalizeText));
  if (pf && rf) {
    if (pf === rf) {
      score += 24;
      evidence.push("Exact given name match");
    } else if (pFirstVariants.includes(rf) || rVariants.has(pf)) {
      score += 18;
      evidence.push(`Historical given name variation (${profile.firstName} \u2248 ${record.first_name || rf})`);
    } else if (soundex(pf) && soundex(pf) === soundex(rf)) {
      score += 14;
      evidence.push(`Phonetic given name match (${soundex(pf)})`);
    } else if (levenshtein(pf, rf) <= 2 && Math.max(pf.length, rf.length) >= 4) {
      score += 12;
      evidence.push("Close spelling match on given name");
    }
  }
  if (pm && rm) {
    if (pm === rm || pm[0] === rm[0]) {
      score += pm === rm ? 8 : 4;
      evidence.push(pm === rm ? "Exact middle name match" : "Matching middle initial");
    }
  }
  const pSurnames = [ps, pmn].filter(Boolean);
  const rSurnames = [rs, rmn].filter(Boolean);
  let surnameBest = 0;
  let surnameNote = "";
  for (const a of pSurnames) {
    for (const b of rSurnames) {
      if (a === b && surnameBest < 32) {
        surnameBest = 32;
        surnameNote = a === pmn || b === rmn ? "Exact maiden/surname match" : "Exact surname match";
      } else if (soundex(a) && soundex(a) === soundex(b) && surnameBest < 22) {
        surnameBest = 22;
        surnameNote = `Phonetic surname match (${soundex(a)})`;
      } else if (levenshtein(a, b) <= 2 && Math.max(a.length, b.length) >= 4 && surnameBest < 20) {
        surnameBest = 20;
        surnameNote = "Spelling variation match on surname";
      }
    }
  }
  if (surnameBest > 0) {
    score += surnameBest;
    evidence.push(surnameNote);
  }
  const pBirthYear = extractYear(profile.birthDate);
  const rBirthYear = record.birth_year ?? extractYear(record.birth_date);
  if (pBirthYear !== null && rBirthYear !== null) {
    const diff = Math.abs(pBirthYear - rBirthYear);
    if (diff === 0) {
      score += 20;
      evidence.push(`Exact birth year match (${rBirthYear})`);
    } else if (diff <= 2) {
      score += 14;
      evidence.push(`Birth year within ${diff} year${diff === 1 ? "" : "s"} (${rBirthYear})`);
    } else if (diff <= 5) {
      score += 7;
      evidence.push(`Approximate birth year (${rBirthYear})`);
    }
  }
  const pDeathYear = extractYear(profile.deathDate);
  const rDeathYear = record.death_year ?? extractYear(record.death_date);
  if (pDeathYear !== null && rDeathYear !== null) {
    const diff = Math.abs(pDeathYear - rDeathYear);
    if (diff === 0) {
      score += 16;
      evidence.push(`Exact death year match (${rDeathYear})`);
    } else if (diff <= 2) {
      score += 10;
      evidence.push(`Death year within ${diff} year${diff === 1 ? "" : "s"} (${rDeathYear})`);
    }
  }
  const pLoc = [profile.birthPlace, profile.deathPlace, profile.location].filter(Boolean).join(" ");
  const rLoc = [
    record.birth_place,
    record.death_place,
    record.event_location,
    record.city,
    record.county,
    record.state_province,
    record.country
  ].filter(Boolean).join(" ");
  const locScore = tokenOverlapScore(pLoc, rLoc);
  if (locScore >= 0.6) {
    score += 16;
    evidence.push("Strong geographic location match");
  } else if (locScore >= 0.3) {
    score += 9;
    evidence.push("Partial location match");
  }
  const pRelatives = (profile.relatedNames || []).map((n) => normalizeText(n)).filter((n) => n.length >= 3);
  if (pRelatives.length > 0) {
    const recordRelText = normalizeText([
      ...record.related_names || [],
      record.transcript || ""
    ].join(" "));
    const matchedRelatives = [];
    for (const rel of profile.relatedNames || []) {
      const normRel = normalizeText(rel);
      if (normRel.length < 3) continue;
      if (recordRelText.includes(normRel)) {
        matchedRelatives.push(rel.trim());
      } else {
        const tokens = normRel.split(" ").filter((t) => t.length >= 3);
        if (tokens.length >= 2 && tokens.every((t) => recordRelText.includes(t))) {
          matchedRelatives.push(rel.trim());
        }
      }
    }
    if (matchedRelatives.length > 0) {
      score += Math.min(18, matchedRelatives.length * 10);
      evidence.push(`Family relationship overlap (${matchedRelatives.slice(0, 3).join(", ")})`);
    }
  }
  const eventTerms = (profile.eventHints || []).map((h) => normalizeText(h)).filter((h) => h.length >= 3);
  if (eventTerms.length > 0) {
    const rEventContext = normalizeText([
      record.subtype || "",
      record.event_location || "",
      record.event_date || "",
      record.event_year ? String(record.event_year) : "",
      record.source_title || "",
      record.transcript || ""
    ].join(" "));
    const matchedEvents = [];
    for (const hint of profile.eventHints || []) {
      const normHint = normalizeText(hint);
      if (normHint.length >= 3 && rEventContext.includes(normHint)) {
        matchedEvents.push(hint.trim());
      }
    }
    if (matchedEvents.length > 0) {
      score += Math.min(12, matchedEvents.length * 6);
      evidence.push(`Historical event context match (${matchedEvents.slice(0, 2).join(", ")})`);
    }
  }
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const confidenceLevel = clamped >= 72 ? "high" : clamped >= 45 ? "moderate" : "low";
  return { score: clamped, confidenceLevel, evidence };
}
function compareRecordWithProfile(profile, record, details) {
  const extraRelated = [...record.related_names || []];
  if (record.family_summary) extraRelated.push(record.family_summary);
  if (details) {
    for (const key of [
      "father_name",
      "mother_name",
      "mother_maiden_name",
      "spouse_name",
      "head_of_household",
      "grantor_or_testator",
      "grantee_or_heirs",
      "sponsors_or_godparents"
    ]) {
      const val = details[key];
      if (typeof val === "string" && val.trim()) extraRelated.push(val.trim());
    }
    if (Array.isArray(details.spouse_names)) {
      for (const s of details.spouse_names) {
        if (typeof s === "string" && s.trim()) extraRelated.push(s.trim());
      }
    }
  }
  const enrichedRecord = {
    ...record,
    related_names: Array.from(new Set(extraRelated)).slice(0, 25)
  };
  const base = scoreRecordMatch(profile, enrichedRecord);
  const differences = [];
  const pf = normalizeText(profile.firstName);
  const ps = normalizeText(profile.lastName);
  const pmn = normalizeText(profile.maidenName);
  const rf = normalizeText(record.first_name || record.full_name.split(" ")[0]);
  const rs = normalizeText(record.surname || record.full_name.split(" ").slice(-1)[0]);
  const rmn = normalizeText(record.maiden_name);
  if (pf && rf && pf !== rf && !expandNameVariants(pf).includes(rf) && soundex(pf) !== soundex(rf)) {
    differences.push(`Given name differs: tree "${profile.firstName}" vs. record "${record.first_name || rf}"`);
  }
  const pSurnames = [ps, pmn].filter(Boolean);
  const rSurnames = [rs, rmn].filter(Boolean);
  if (pSurnames.length > 0 && rSurnames.length > 0) {
    const anySurnameCompatible = pSurnames.some(
      (a) => rSurnames.some((b) => a === b || soundex(a) && soundex(a) === soundex(b) || levenshtein(a, b) <= 2)
    );
    if (!anySurnameCompatible) {
      differences.push(`Surname differs: tree "${profile.lastName || profile.maidenName}" vs. record "${record.surname || record.maiden_name || rs}"`);
    }
  }
  const pBirthYear = extractYear(profile.birthDate);
  const rBirthYear = record.birth_year ?? extractYear(record.birth_date);
  if (pBirthYear !== null && rBirthYear !== null && Math.abs(pBirthYear - rBirthYear) > 5) {
    differences.push(`Birth year differs by ${Math.abs(pBirthYear - rBirthYear)} years: tree ${pBirthYear} vs. record ${rBirthYear}`);
  }
  const pDeathYear = extractYear(profile.deathDate);
  const rDeathYear = record.death_year ?? extractYear(record.death_date);
  if (pDeathYear !== null && rDeathYear !== null && Math.abs(pDeathYear - rDeathYear) > 5) {
    differences.push(`Death year differs by ${Math.abs(pDeathYear - rDeathYear)} years: tree ${pDeathYear} vs. record ${rDeathYear}`);
  }
  const pLoc = [profile.birthPlace, profile.deathPlace, profile.location].filter(Boolean).join(" ").trim();
  const rLoc = [record.birth_place, record.death_place, record.event_location, record.city, record.county, record.state_province, record.country].filter(Boolean).join(" ").trim();
  if (pLoc && rLoc && tokenOverlapScore(pLoc, rLoc) === 0) {
    differences.push(`Locations do not overlap: tree "${pLoc}" vs. record "${rLoc}"`);
  }
  return {
    ...base,
    differences,
    autoMerged: false
  };
}
function redactLivingRecord(record, viewerIsAdmin) {
  const living = isLikelyLiving({
    isLiving: record.is_living,
    birthYear: record.birth_year,
    birthDate: record.birth_date,
    deathYear: record.death_year,
    deathDate: record.death_date
  });
  if (viewerIsAdmin || !living && !record.is_private) {
    return { ...record, is_living: living };
  }
  return {
    ...record,
    full_name: record.is_private ? "Private Record" : "Living Individual (Protected)",
    first_name: null,
    middle_name: null,
    surname: null,
    maiden_name: null,
    name_variants: [],
    birth_date: null,
    birth_year: null,
    birth_place: null,
    death_date: null,
    death_year: null,
    death_place: null,
    event_date: null,
    transcript: null,
    source_url: null,
    is_living: living
  };
}

// server/sourceConnectorRoutes.ts
import net from "node:net";
var WORLDWIDE_SOURCE_CATEGORIES = [
  { id: "census_population", label: "Census and population records", collectionCategory: "us_census", defaultModule: "census" },
  { id: "vital_records", label: "Birth, death, and marriage records", collectionCategory: "birth_death", defaultModule: "vital" },
  { id: "immigration_passenger", label: "Immigration and passenger records", collectionCategory: "immigration", defaultModule: "immigration" },
  { id: "military", label: "Military records", collectionCategory: "military", defaultModule: "military" },
  { id: "cemetery_burial", label: "Cemetery and burial records", collectionCategory: "cemetery", defaultModule: "burial" },
  { id: "newspapers_obituaries", label: "Newspapers and obituaries", collectionCategory: "historical_newspapers", defaultModule: "newspaper" },
  { id: "church_religious", label: "Church and religious records", collectionCategory: "church", defaultModule: "church" },
  { id: "land_property", label: "Land and property records", collectionCategory: "land_probate", defaultModule: "land_probate" },
  { id: "probate_wills", label: "Probate and wills", collectionCategory: "land_probate", defaultModule: "land_probate" },
  { id: "historical_photographs", label: "Historical photographs", collectionCategory: "historical_newspapers", defaultModule: "media" },
  { id: "international_archives", label: "International archives", collectionCategory: "international", defaultModule: "ancestor" }
];
var SOURCE_CAT_BY_ID = new Map(WORLDWIDE_SOURCE_CATEGORIES.map((c) => [c.id, c]));
var CANONICAL_SOURCES = [
  {
    providerKey: "chronicling_america",
    displayName: "Library of Congress \u2014 Chronicling America Newspapers",
    baseUrl: "https://chroniclingamerica.loc.gov",
    country: "United States",
    region: "North America",
    recordCategories: ["newspapers_obituaries", "vital_records", "census_population"],
    accessMethod: "public_api",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: "Public Domain \u2014 U.S. Library of Congress & NEH (No API key required; rate-limited public access).",
    documentationUrl: "https://chroniclingamerica.loc.gov/about/api/",
    notes: "Historic U.S. newspapers (1756\u20131963) with searchable OCR transcripts, obituaries, and marriage notices.",
    sampleTestQuery: "smith"
  },
  {
    providerKey: "loc_collections",
    displayName: "Library of Congress \u2014 Digital Collections",
    baseUrl: "https://www.loc.gov",
    country: "United States",
    region: "North America",
    recordCategories: ["historical_photographs", "land_property", "military", "immigration_passenger", "international_archives"],
    accessMethod: "public_api",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: "Public Domain / Open Archive Rights Metadata \u2014 U.S. Library of Congress JSON API.",
    documentationUrl: "https://www.loc.gov/apis/json-and-yaml/",
    notes: "Historic photographs, land maps, manuscripts, city directories, and archival documents.",
    sampleTestQuery: "census"
  },
  {
    providerKey: "uk_national_archives",
    displayName: "The National Archives (UK) \u2014 Discovery API",
    baseUrl: "https://discovery.nationalarchives.gov.uk",
    country: "United Kingdom",
    region: "Europe",
    recordCategories: ["census_population", "military", "probate_wills", "immigration_passenger", "land_property", "church_religious", "international_archives"],
    accessMethod: "government_api",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "Open Government Licence v3.0 \u2014 The National Archives, Kew (UK official public Discovery catalog API).",
    documentationUrl: "https://discovery.nationalarchives.gov.uk/API/sandbox/index",
    notes: "UK government archival catalog covering census returns, wills, military dossiers, passenger lists, and parish holdings.",
    sampleTestQuery: "will"
  },
  {
    providerKey: "internet_archive",
    displayName: "Internet Archive \u2014 Genealogy & Historical Texts",
    baseUrl: "https://archive.org",
    country: "Worldwide",
    region: "Global",
    recordCategories: ["census_population", "church_religious", "cemetery_burial", "probate_wills", "land_property", "international_archives"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: "Public Domain / Open Content \u2014 Internet Archive public metadata & bulk dataset downloads.",
    documentationUrl: "https://archive.org/services/docs/api/",
    notes: "Digitized county histories, parish registers, city directories, census transcriptions, and cemetery surveys.",
    sampleTestQuery: "vital records"
  },
  {
    providerKey: "wikimedia_commons",
    displayName: "Wikimedia Commons \u2014 Historical Photographs & Documents",
    baseUrl: "https://commons.wikimedia.org",
    country: "Worldwide",
    region: "Global",
    recordCategories: ["historical_photographs", "cemetery_burial", "international_archives"],
    accessMethod: "public_api",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "Public Domain / Creative Commons (CC-BY / CC-BY-SA) \u2014 Wikimedia Commons MediaWiki API.",
    documentationUrl: "https://commons.wikimedia.org/wiki/Commons:API",
    notes: "Public-domain archival photographs, grave markers, portraits, and historical maps with license metadata.",
    sampleTestQuery: "gravestone 1900"
  },
  {
    providerKey: "open_library",
    displayName: "Open Library \u2014 Historical Directories & Biographies",
    baseUrl: "https://openlibrary.org",
    country: "Worldwide",
    region: "Global",
    recordCategories: ["church_religious", "land_property", "probate_wills", "international_archives"],
    accessMethod: "public_api",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "Public Domain / CC0 Metadata \u2014 Open Library public search API.",
    documentationUrl: "https://openlibrary.org/developers/api",
    notes: "Catalog of public-domain genealogical compendiums, town vital record volumes, and biographies.",
    sampleTestQuery: "genealogy"
  },
  {
    providerKey: "wikidata",
    displayName: "Wikidata \u2014 Structured Historical People & Vital Graph",
    baseUrl: "https://www.wikidata.org",
    country: "Worldwide",
    region: "Global",
    recordCategories: ["vital_records", "international_archives", "military"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "CC0 1.0 Universal Public Domain Dedication \u2014 Wikimedia Foundation.",
    documentationUrl: "https://www.wikidata.org/wiki/Wikidata:Data_access",
    notes: "Structured multilingual historical person entries, vital dates, and cross-archive identifiers.",
    sampleTestQuery: "Lincoln"
  },
  {
    providerKey: "nara_catalog",
    displayName: "U.S. National Archives (NARA) Catalog API v2",
    baseUrl: "https://catalog.archives.gov/api/v2",
    country: "United States",
    region: "North America",
    recordCategories: ["census_population", "military", "immigration_passenger", "land_property", "historical_photographs"],
    accessMethod: "government_api",
    authEnvVar: "NARA_API_KEY",
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: true,
    termsAndLicensing: "U.S. Federal Public Domain Works \u2014 NARA Developer Agreement (Requires free NARA_API_KEY).",
    documentationUrl: "https://www.archives.gov/developer",
    notes: "Federal census descriptions, Freedmen\u2019s Bureau records, military pensions, ship manifests, and federal land patents.",
    sampleTestQuery: "pension"
  },
  {
    providerKey: "dpla_archive",
    displayName: "Digital Public Library of America (DPLA)",
    baseUrl: "https://api.dp.la/v2",
    country: "United States",
    region: "North America",
    recordCategories: ["historical_photographs", "newspapers_obituaries", "church_religious", "land_property", "vital_records"],
    accessMethod: "public_api",
    authEnvVar: "DPLA_API_KEY",
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "DPLA Standardized Rights Statements (Public Domain / CC / Educational Research \u2014 Requires free DPLA_API_KEY).",
    documentationUrl: "https://pro.dp.la/developers/policies",
    notes: "Aggregates state archives, university special collections, and local historical societies across the U.S.",
    sampleTestQuery: "parish"
  },
  {
    providerKey: "europeana",
    displayName: "Europeana \u2014 European Cultural & Archival Heritage",
    baseUrl: "https://api.europeana.eu/record/v2",
    country: "European Union",
    region: "Europe",
    recordCategories: ["international_archives", "historical_photographs", "church_religious", "vital_records", "newspapers_obituaries"],
    accessMethod: "public_api",
    authEnvVar: "EUROPEANA_API_KEY",
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "Europeana Data Exchange Agreement / Public Domain & CC Rights (Requires free EUROPEANA_API_KEY).",
    documentationUrl: "https://pro.europeana.eu/page/apis",
    notes: "National libraries and regional archives across 27+ European countries.",
    sampleTestQuery: "parish"
  },
  {
    providerKey: "trove_australia",
    displayName: "Trove \u2014 National Library of Australia",
    baseUrl: "https://api.trove.nla.gov.au/v3",
    country: "Australia",
    region: "Oceania",
    recordCategories: ["newspapers_obituaries", "historical_photographs", "military", "immigration_passenger", "international_archives"],
    accessMethod: "government_api",
    authEnvVar: "TROVE_API_KEY",
    requiresApproval: true,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "National Library of Australia Trove API Terms (Requires application approval & TROVE_API_KEY).",
    documentationUrl: "https://trove.nla.gov.au/about/create-something/using-api",
    notes: "Historic Australian newspapers, gazettes, shipping notices, war diaries, and biographical photographs.",
    sampleTestQuery: "obituary"
  },
  {
    providerKey: "digitalnz",
    displayName: "DigitalNZ \u2014 National Library of New Zealand",
    baseUrl: "https://api.digitalnz.org/v3",
    country: "New Zealand",
    region: "Oceania",
    recordCategories: ["newspapers_obituaries", "historical_photographs", "cemetery_burial", "international_archives"],
    accessMethod: "government_api",
    authEnvVar: "DIGITALNZ_API_KEY",
    requiresApproval: false,
    supportsPagination: true,
    supportsBulkDownload: false,
    termsAndLicensing: "DigitalNZ Developer Terms & Content Partner Rights (Requires free DIGITALNZ_API_KEY).",
    documentationUrl: "https://digitalnz.org/developers",
    notes: "Papers Past historic newspapers, Auckland War Memorial Museum cenotaph records, and New Zealand archives.",
    sampleTestQuery: "cemetery"
  }
];
var SOURCE_DEF_MAP = new Map(CANONICAL_SOURCES.map((s) => [s.providerKey, s]));
var ALLOWLISTED_BULK_DOMAINS = [
  "archive.org",
  "loc.gov",
  "chroniclingamerica.loc.gov",
  "data.gov",
  "archives.gov",
  "discovery.nationalarchives.gov.uk",
  "nationalarchives.gov.uk",
  "commons.wikimedia.org",
  "wikidata.org",
  "openlibrary.org"
];
var BLOCKED_PROPRIETARY_DOMAINS = ["ancestry.com", "myheritage.com", "familysearch.org", "findmypast.com", "newspapers.com", "fold3.com"];
var ARCHIVE_HEADERS = {
  "User-Agent": "HeritageLedger/1.0 (https://ledgerheritage.online; archival-connector)",
  Accept: "application/json"
};
var activeJobWorkers = /* @__PURE__ */ new Map();
function splitFullName(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, middleName: null, surname: null };
  if (parts.length === 1) return { firstName: parts[0], middleName: null, surname: parts[0] };
  if (parts.length === 2) return { firstName: parts[0], middleName: null, surname: parts[1] };
  return { firstName: parts[0], middleName: parts.slice(1, -1).join(" "), surname: parts[parts.length - 1] };
}
function isAllowedPublicBulkUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: "Invalid dataset URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Bulk downloads must use HTTPS." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "URLs cannot contain embedded credentials." };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || net.isIP(host) !== 0) {
    return { ok: false, error: "Localhost and direct IP URLs are blocked." };
  }
  if (BLOCKED_PROPRIETARY_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
    return {
      ok: false,
      error: "Proprietary or subscription genealogy platforms cannot be scraped or bulk-copied."
    };
  }
  const allowed = ALLOWLISTED_BULK_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  if (!allowed) {
    return {
      ok: false,
      error: `Domain "${host}" is not on the approved public archive allowlist (${ALLOWLISTED_BULK_DOMAINS.join(", ")}). Use CSV/JSON file upload for local authorized exports.`
    };
  }
  return { ok: true, url: parsed };
}
async function fetchWithTimeout(url, ms = 12e3, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, {
      headers: { ...ARCHIVE_HEADERS, ...extraHeaders },
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}
function parseSimpleCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r" && next === "\n") {
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = "";
      if (ch === "\r") i++;
    } else if (ch === "\r") {
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}
async function fetchConnectorPage(providerKey, queryTerm, page, cursor, sourceCategory, deps) {
  const def = SOURCE_DEF_MAP.get(providerKey);
  if (!def) throw new Error("Unknown historical source provider.");
  const apiKey = def.authEnvVar ? (process.env[def.authEnvVar] || "").trim() : "";
  if (def.authEnvVar && !apiKey) {
    throw new Error(`${def.displayName} requires server secret ${def.authEnvVar}.`);
  }
  const catMeta = sourceCategory ? SOURCE_CAT_BY_ID.get(sourceCategory) : void 0;
  const fallbackCategory = catMeta?.collectionCategory || "international";
  const fallbackModule = catMeta?.defaultModule || "ancestor";
  const encoded = encodeURIComponent(queryTerm);
  if (providerKey === "chronicling_america") {
    const requestUrl = `https://www.loc.gov/collections/chronicling-america/?q=${encoded}&fo=json&c=20&sp=${page}`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Chronicling America responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.results || []).filter((r) => Boolean(r.title)).map((item) => ({
      moduleType: "newspaper",
      collectionCategory: catMeta?.collectionCategory || "historical_newspapers",
      fullName: deps.cleanStr(item.title || queryTerm, 180),
      eventDate: deps.cleanNullableStr(item.date, 60),
      eventYear: extractYear(item.date),
      eventLocation: (item.location || []).join(", ").slice(0, 180) || null,
      country: "United States",
      referenceCode: item.id || null,
      sourceTitle: `${item.title || "Historic Newspaper"}${item.date ? ` (${item.date})` : ""}`.slice(0, 200),
      sourceUrl: deps.cleanSafeUrl(item.url),
      transcript: (item.description || []).join(" ").slice(0, 2e3) || null
    }));
    const hasMore = Boolean(data.pagination?.next) && items.length > 0;
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }
  if (providerKey === "loc_collections") {
    const requestUrl = `https://www.loc.gov/search/?q=${encoded}&fo=json&c=20&sp=${page}`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Library of Congress responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.results || []).filter((r) => Boolean(r.title)).map((item) => ({
      moduleType: fallbackModule === "ancestor" ? "media" : fallbackModule,
      collectionCategory: catMeta?.collectionCategory || "historical_newspapers",
      fullName: deps.cleanStr(item.title, 180),
      eventDate: deps.cleanNullableStr(item.date, 60),
      eventYear: extractYear(item.date),
      eventLocation: (item.location || []).join(", ").slice(0, 180) || null,
      country: "United States",
      referenceCode: item.id || null,
      sourceTitle: deps.cleanStr(item.title, 200),
      sourceUrl: deps.cleanSafeUrl(item.url),
      transcript: (item.description || []).join(" ").slice(0, 2e3) || null,
      mediaUrl: deps.cleanSafeUrl(item.image_url?.[0]),
      mediaType: "document",
      mediaRights: "Library of Congress Open Archive Rights Metadata"
    }));
    const hasMore = Boolean(data.pagination?.next) && items.length > 0;
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }
  if (providerKey === "uk_national_archives") {
    const requestUrl = `https://discovery.nationalarchives.gov.uk/API/search/v1/records?sps.searchQuery=${encoded}&sps.page=${page}&sps.resultsPageSize=20`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`UK National Archives Discovery API responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.records || []).filter((r) => Boolean(r.title || r.reference || r.citableReference)).map((rec) => {
      const ref = rec.reference || rec.citableReference || rec.id || "";
      const topPlaces = (rec.places || []).map((p) => typeof p === "string" ? p : p?.placeName || "").filter(Boolean);
      const places = [...topPlaces, ...rec.scopeContent?.placeNames || []].join(", ");
      const title = rec.title || `UK Archive Reference ${ref}`;
      const rawDesc = rec.description || rec.scopeContent?.description || "";
      const held = rec.heldBy?.length ? `Held by: ${rec.heldBy.join(", ")}. ` : "";
      return {
        moduleType: fallbackModule,
        collectionCategory: catMeta?.collectionCategory || "international",
        fullName: deps.cleanStr(title, 180),
        eventDate: deps.cleanNullableStr(rec.coveringDates || rec.startDate, 60),
        eventYear: extractYear(rec.startDate || rec.coveringDates),
        eventLocation: deps.cleanNullableStr(places, 180),
        country: "United Kingdom",
        referenceCode: ref ? `TNA-${ref}` : null,
        sourceTitle: `The National Archives (UK): ${title}`.slice(0, 200),
        sourceUrl: rec.id ? `https://discovery.nationalarchives.gov.uk/details/r/${encodeURIComponent(rec.id)}` : null,
        transcript: deps.cleanNullableStr(`${held}${rawDesc.replace(/<[^>]+>/g, " ")}`, 2e3)
      };
    });
    const hasMore = items.length >= 20 && page * 20 < (data.count ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }
  if (providerKey === "internet_archive") {
    const requestUrl = `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype%3Atexts&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&fl%5B%5D=creator&fl%5B%5D=description&rows=20&page=${page}&output=json`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Internet Archive responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.response?.docs || []).filter((d) => Boolean(d.identifier && d.title)).map((doc) => {
      const desc = Array.isArray(doc.description) ? doc.description.join(" ") : doc.description || "";
      return {
        moduleType: fallbackModule,
        collectionCategory: fallbackCategory,
        fullName: deps.cleanStr(doc.title, 180),
        eventYear: extractYear(doc.year),
        referenceCode: doc.identifier || null,
        sourceTitle: deps.cleanStr(doc.title, 200),
        sourceUrl: doc.identifier ? `https://archive.org/details/${encodeURIComponent(doc.identifier)}` : null,
        transcript: deps.cleanNullableStr(desc, 2e3)
      };
    });
    const hasMore = items.length >= 20 && page * 20 < (data.response?.numFound ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }
  if (providerKey === "wikimedia_commons") {
    const offset = (page - 1) * 20;
    const requestUrl = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6&srsearch=${encoded}&srlimit=20&sroffset=${offset}&format=json`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Wikimedia Commons responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.query?.search || []).filter((s) => Boolean(s.title)).map((s) => {
      const cleanTitle = String(s.title || "").replace(/^File:/i, "").replace(/\.[^.]+$/, "");
      const cleanSnippet = String(s.snippet || "").replace(/<[^>]+>/g, "");
      const fileSlug = String(s.title || "").replace(/^File:/i, "").replace(/ /g, "_");
      return {
        moduleType: "media",
        collectionCategory: catMeta?.collectionCategory || "historical_newspapers",
        fullName: deps.cleanStr(cleanTitle, 180),
        eventYear: extractYear(cleanTitle) ?? extractYear(cleanSnippet),
        referenceCode: s.pageid ? `COMMONS-${s.pageid}` : null,
        sourceTitle: `Wikimedia Commons: ${cleanTitle}`.slice(0, 200),
        sourceUrl: s.title ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(s.title.replace(/ /g, "_"))}` : null,
        transcript: deps.cleanNullableStr(cleanSnippet, 1500),
        mediaUrl: fileSlug ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(fileSlug)}?width=480` : null,
        mediaType: "photograph",
        mediaRights: "Wikimedia Commons Public Domain / Creative Commons (see source URL)"
      };
    });
    const hasMore = Boolean(data.continue?.sroffset) && items.length > 0;
    return { items, nextCursor: hasMore ? String(data.continue?.sroffset) : null, hasMore, requestUrl };
  }
  if (providerKey === "open_library") {
    const requestUrl = `https://openlibrary.org/search.json?q=${encoded}&limit=20&page=${page}`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Open Library responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.docs || []).filter((d) => Boolean(d.title)).map((doc) => ({
      moduleType: fallbackModule,
      collectionCategory: fallbackCategory,
      fullName: deps.cleanStr(doc.title, 180),
      eventYear: extractYear(doc.first_publish_year),
      referenceCode: doc.key || null,
      sourceTitle: `${doc.title}${doc.author_name?.[0] ? ` \u2014 ${doc.author_name[0]}` : ""}`.slice(0, 200),
      sourceUrl: doc.key ? `https://openlibrary.org${doc.key}` : null,
      transcript: doc.author_name ? `Author(s): ${doc.author_name.join(", ")}` : null
    }));
    const hasMore = items.length >= 20 && page * 20 < (data.numFound ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }
  if (providerKey === "wikidata") {
    const offset = cursor ? Number(cursor) || (page - 1) * 15 : (page - 1) * 15;
    const requestUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&limit=15&continue=${offset}&format=json`;
    const res = await fetchWithTimeout(requestUrl);
    if (!res.ok) throw new Error(`Wikidata responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.search || []).filter((ent) => Boolean(ent.label)).map((ent) => ({
      moduleType: "ancestor",
      collectionCategory: catMeta?.collectionCategory || "international",
      fullName: deps.cleanStr(ent.label, 180),
      referenceCode: ent.id || null,
      sourceTitle: `Wikidata: ${ent.label} (${ent.id || ""})`.slice(0, 200),
      sourceUrl: ent.id ? `https://www.wikidata.org/wiki/${encodeURIComponent(ent.id)}` : null,
      transcript: deps.cleanNullableStr(ent.description, 1e3)
    }));
    const nextCont = data["search-continue"];
    const hasMore = typeof nextCont === "number" && items.length > 0;
    return { items, nextCursor: hasMore ? String(nextCont) : null, hasMore, requestUrl };
  }
  if (providerKey === "nara_catalog") {
    const offset = (page - 1) * 20;
    const requestUrl = `https://catalog.archives.gov/api/v2/records/search?q=${encoded}&limit=20&offset=${offset}`;
    const res = await fetchWithTimeout(requestUrl, 12e3, { "x-api-key": apiKey });
    if (!res.ok) throw new Error(`NARA Catalog responded with HTTP ${res.status}`);
    const data = await res.json();
    const hits = data.body?.hits?.hits || [];
    const items = hits.filter((h) => Boolean(h._source?.record?.title)).map((h) => {
      const rec = h._source?.record;
      const naId = String(rec?.naId || h._id || "");
      const rawDate = rec?.productionDates?.[0]?.logicalDate || "";
      return {
        moduleType: fallbackModule,
        collectionCategory: fallbackCategory,
        fullName: deps.cleanStr(rec?.title, 180),
        eventDate: deps.cleanNullableStr(rawDate, 60),
        eventYear: extractYear(rawDate),
        country: "United States",
        referenceCode: naId ? `NARA-${naId}` : null,
        sourceTitle: deps.cleanStr(rec?.title, 200),
        sourceUrl: naId ? `https://catalog.archives.gov/id/${encodeURIComponent(naId)}` : null,
        transcript: deps.cleanNullableStr(rec?.scopeAndContentNote, 2e3)
      };
    });
    const total = data.body?.hits?.total?.value ?? 0;
    const hasMore = items.length >= 20 && offset + 20 < total;
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl };
  }
  if (providerKey === "dpla_archive") {
    const publicUrl = `https://api.dp.la/v2/items?q=${encoded}&page_size=20&page=${page}`;
    const res = await fetchWithTimeout(`${publicUrl}&api_key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new Error(`DPLA responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.docs || []).map((doc) => {
      const sr = doc.sourceResource;
      const title = Array.isArray(sr?.title) ? sr?.title[0] : sr?.title;
      if (!title) return null;
      const rawDate = Array.isArray(sr?.date) ? sr?.date[0]?.displayDate || "" : sr?.date?.displayDate || "";
      const desc = Array.isArray(sr?.description) ? sr?.description.join(" ") : sr?.description || "";
      const sp = sr?.spatial?.[0];
      return {
        moduleType: fallbackModule,
        collectionCategory: fallbackCategory,
        fullName: deps.cleanStr(title, 180),
        eventDate: deps.cleanNullableStr(rawDate, 60),
        eventYear: extractYear(rawDate),
        eventLocation: deps.cleanNullableStr(sp?.name, 160),
        stateProvince: deps.cleanNullableStr(sp?.state, 100),
        country: deps.cleanNullableStr(sp?.country || "United States", 100),
        referenceCode: doc.id || null,
        sourceTitle: deps.cleanStr(title, 200),
        sourceUrl: deps.cleanSafeUrl(doc.isShownAt) || (doc.id ? `https://dp.la/item/${encodeURIComponent(doc.id)}` : null),
        transcript: deps.cleanNullableStr(desc, 2e3)
      };
    }).filter((x) => x !== null);
    const hasMore = items.length >= 20 && page * 20 < (data.count ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl: publicUrl };
  }
  if (providerKey === "europeana") {
    const start = (page - 1) * 20 + 1;
    const publicUrl = `https://api.europeana.eu/record/v2/search.json?query=${encoded}&rows=20&start=${start}`;
    const res = await fetchWithTimeout(`${publicUrl}&wskey=${encodeURIComponent(apiKey)}`);
    if (!res.ok) throw new Error(`Europeana responded with HTTP ${res.status}`);
    const data = await res.json();
    const items = (data.items || []).filter((it) => Boolean(it.title?.[0])).map((item) => ({
      moduleType: fallbackModule,
      collectionCategory: "international",
      fullName: deps.cleanStr(item.title?.[0], 180),
      eventYear: extractYear(item.year?.[0]),
      country: deps.cleanNullableStr(item.country?.[0], 100),
      referenceCode: item.id || null,
      sourceTitle: deps.cleanStr(item.title?.[0], 200),
      sourceUrl: deps.cleanSafeUrl(item.guid) || (item.id ? `https://www.europeana.eu/item${item.id}` : null),
      transcript: deps.cleanNullableStr((item.dcDescription || []).join(" "), 2e3)
    }));
    const hasMore = items.length >= 20 && start + 20 <= (data.totalResults ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl: publicUrl };
  }
  if (providerKey === "trove_australia") {
    const offset = (page - 1) * 20;
    const requestUrl = `https://api.trove.nla.gov.au/v3/result?q=${encoded}&category=newspaper&encoding=json&n=20&s=${cursor || offset}`;
    const res = await fetchWithTimeout(requestUrl, 12e3, { "X-API-KEY": apiKey });
    if (!res.ok) throw new Error(`Trove responded with HTTP ${res.status}`);
    const data = await res.json();
    const recBlock = data.category?.[0]?.records;
    const items = (recBlock?.article || []).filter((a) => Boolean(a.heading || a.title?.title)).map((a) => ({
      moduleType: "newspaper",
      collectionCategory: "historical_newspapers",
      fullName: deps.cleanStr(a.heading || a.title?.title, 180),
      eventDate: deps.cleanNullableStr(a.date, 60),
      eventYear: extractYear(a.date),
      country: "Australia",
      referenceCode: a.id ? `TROVE-${a.id}` : null,
      sourceTitle: deps.cleanStr(`${a.title?.title || "Trove Newspaper"}: ${a.heading || ""}`, 200),
      sourceUrl: deps.cleanSafeUrl(a.troveUrl),
      transcript: deps.cleanNullableStr(String(a.snippet || "").replace(/<[^>]+>/g, ""), 1500)
    }));
    const hasMore = Boolean(recBlock?.next) && items.length > 0;
    return { items, nextCursor: recBlock?.next || null, hasMore, requestUrl };
  }
  if (providerKey === "digitalnz") {
    const publicUrl = `https://api.digitalnz.org/v3/records.json?text=${encoded}&per_page=20&page=${page}`;
    const res = await fetchWithTimeout(publicUrl, 12e3, { "Authentication-Token": apiKey });
    if (!res.ok) throw new Error(`DigitalNZ responded with HTTP ${res.status}`);
    const data = await res.json();
    const results = data.search?.results || [];
    const items = results.filter((r) => Boolean(r.title)).map((r) => ({
      moduleType: fallbackModule,
      collectionCategory: catMeta?.collectionCategory || "international",
      fullName: deps.cleanStr(r.title, 180),
      eventDate: deps.cleanNullableStr(r.display_date, 60),
      eventYear: extractYear(r.display_date),
      country: "New Zealand",
      referenceCode: r.id ? `DNZ-${r.id}` : null,
      sourceTitle: deps.cleanStr(r.title, 200),
      sourceUrl: deps.cleanSafeUrl(r.source_url),
      transcript: deps.cleanNullableStr(r.description, 1500)
    }));
    const hasMore = items.length >= 20 && page * 20 < (data.search?.result_count ?? 0);
    return { items, nextCursor: hasMore ? String(page + 1) : null, hasMore, requestUrl: publicUrl };
  }
  throw new Error(`No connector adapter implemented for ${providerKey}.`);
}
async function insertNormalizedBatch(supabase, items, opts, deps) {
  let imported = 0;
  let duplicates = 0;
  let skipped = 0;
  const errors = [];
  for (let idx = 0; idx < items.length; idx++) {
    const r = items[idx];
    const fullName = deps.cleanStr(r.fullName, 180);
    if (!fullName) {
      skipped++;
      continue;
    }
    const split = splitFullName(fullName);
    const eventYear = extractYear(r.eventYear ?? r.eventDate);
    const living = isLikelyLiving({ isLiving: false, birthYear: null, deathYear: null });
    const dedupeHash = computeRecordDedupeHash({
      moduleType: r.moduleType,
      fullName,
      eventYear,
      location: r.eventLocation || r.country || null,
      referenceCode: r.referenceCode || null,
      sourceUrl: r.sourceUrl || null
    });
    const existingDup = await supabase.from("historical_records").select("id").eq("dedupe_hash", dedupeHash).limit(1).maybeSingle();
    const recPayload = {
      collection_id: opts.collectionId,
      collection_category: r.collectionCategory,
      module_type: r.moduleType,
      full_name: fullName,
      first_name: split.firstName,
      middle_name: split.middleName,
      surname: split.surname,
      name_variants: expandNameVariants(split.firstName, split.middleName, split.surname),
      surname_soundex: soundex(split.surname),
      first_name_soundex: soundex(split.firstName),
      event_date: deps.cleanNullableStr(r.eventDate, 60),
      event_year: eventYear,
      event_location: deps.cleanNullableStr(r.eventLocation, 200),
      country: deps.cleanNullableStr(r.country, 100),
      state_province: deps.cleanNullableStr(r.stateProvince, 100),
      related_names: Array.isArray(r.relatedNames) ? r.relatedNames.slice(0, 15) : [],
      reference_code: deps.cleanNullableStr(r.referenceCode, 140),
      source_title: deps.cleanNullableStr(r.sourceTitle, 220) ?? opts.sourceLabel,
      source_url: deps.cleanSafeUrl(r.sourceUrl),
      transcript: deps.cleanNullableStr(r.transcript, 6e3),
      source_provider_key: opts.providerKey,
      license_note: deps.cleanNullableStr(opts.licenseNote, 400),
      is_living: living,
      is_private: false,
      is_public: true,
      dedupe_hash: dedupeHash,
      created_by: opts.userId
    };
    let inserted = await supabase.from("historical_records").insert(recPayload).select("id").single();
    if (inserted.error && deps.isMissingColumnError(inserted.error)) {
      delete recPayload.source_provider_key;
      delete recPayload.license_note;
      inserted = await supabase.from("historical_records").insert(recPayload).select("id").single();
      if (inserted.error && deps.isMissingColumnError(inserted.error)) {
        delete recPayload.collection_category;
        inserted = await supabase.from("historical_records").insert(recPayload).select("id").single();
      }
    }
    if (inserted.error || !inserted.data?.id) {
      skipped++;
      if (errors.length < 25) {
        errors.push({
          rowIndex: idx + 1,
          name: fullName,
          message: inserted.error?.message || "Insert failed"
        });
      }
      continue;
    }
    imported++;
    const newId = inserted.data.id;
    await supabase.from("source_citations").insert({
      record_id: newId,
      collection_id: opts.collectionId,
      citation_text: `${recPayload.source_title} (${opts.licenseNote.slice(0, 140)})`,
      source_title: String(recPayload.source_title || opts.sourceLabel),
      source_url: recPayload.source_url,
      reference_code: recPayload.reference_code,
      confidence: "secondary",
      accessed_at: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      created_by: opts.userId
    });
    if (r.mediaUrl && deps.cleanSafeUrl(r.mediaUrl)) {
      await supabase.from("historical_media").upsert({
        record_id: newId,
        media_type: r.mediaType || "document",
        file_url: deps.cleanSafeUrl(r.mediaUrl),
        caption: deps.cleanNullableStr(r.sourceTitle, 400),
        rights_statement: deps.cleanNullableStr(r.mediaRights || opts.licenseNote, 240)
      });
    }
    if (existingDup.data?.id) {
      duplicates++;
      await supabase.from("record_duplicates").insert({
        primary_record_id: existingDup.data.id,
        duplicate_record_id: newId,
        dedupe_hash: dedupeHash,
        reason: `Matching ${opts.sourceLabel} archive record.`,
        confidence: 0.9,
        status: "pending"
      });
    }
  }
  return { imported, duplicates, skipped, errors };
}
async function runConnectorWorker(supabase, jobId, config, deps) {
  const def = SOURCE_DEF_MAP.get(config.providerKey);
  if (!def) return;
  const state = { pauseRequested: false, running: true };
  activeJobWorkers.set(jobId, state);
  let currentPage = config.startPage;
  let cursor = config.initialCursor;
  let hadError = false;
  let lastErrorMsg = "";
  const { data: existingJob } = await supabase.from("import_jobs").select("*").eq("id", jobId).maybeSingle();
  let totalImported = Number(existingJob?.imported_rows || 0);
  let totalDuplicates = Number(existingJob?.duplicate_rows || 0);
  let totalSkipped = Number(existingJob?.skipped_rows || 0);
  let totalRows = Number(existingJob?.total_rows || 0);
  const accErrors = Array.isArray(existingJob?.error_details) ? [...existingJob.error_details] : [];
  try {
    for (; currentPage <= config.maxPages; currentPage++) {
      const dbPauseCheck = await supabase.from("import_jobs").select("pause_requested").eq("id", jobId).maybeSingle();
      if (state.pauseRequested || dbPauseCheck.data?.pause_requested) {
        await supabase.from("import_jobs").update({
          status: "paused",
          current_page: currentPage,
          next_cursor: cursor,
          pause_requested: false,
          last_checkpoint_at: (/* @__PURE__ */ new Date()).toISOString(),
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        }).eq("id", jobId);
        return;
      }
      let pageResult;
      try {
        pageResult = await fetchConnectorPage(
          config.providerKey,
          config.queryTerm,
          currentPage,
          cursor,
          config.sourceCategory,
          deps
        );
      } catch (fetchErr) {
        hadError = true;
        lastErrorMsg = fetchErr instanceof Error ? fetchErr.message : "External source page fetch failed.";
        accErrors.push({ rowIndex: currentPage, name: `Page ${currentPage}`, message: lastErrorMsg });
        break;
      }
      totalRows += pageResult.items.length;
      if (pageResult.items.length > 0) {
        const batchStats = await insertNormalizedBatch(
          supabase,
          pageResult.items,
          {
            providerKey: config.providerKey,
            sourceLabel: def.displayName,
            licenseNote: def.termsAndLicensing,
            collectionId: config.collectionId,
            userId: config.userId
          },
          deps
        );
        totalImported += batchStats.imported;
        totalDuplicates += batchStats.duplicates;
        totalSkipped += batchStats.skipped;
        accErrors.push(...batchStats.errors);
      }
      cursor = pageResult.nextCursor;
      const pct = !pageResult.hasMore || currentPage >= config.maxPages ? 100 : Math.min(95, Math.round(currentPage / config.maxPages * 100));
      await supabase.from("import_jobs").update({
        total_rows: totalRows,
        imported_rows: totalImported,
        duplicate_rows: totalDuplicates,
        skipped_rows: totalSkipped,
        current_page: pageResult.hasMore ? currentPage + 1 : currentPage,
        next_cursor: cursor,
        progress_pct: pct,
        last_checkpoint_at: (/* @__PURE__ */ new Date()).toISOString(),
        updated_at: (/* @__PURE__ */ new Date()).toISOString(),
        error_details: accErrors.slice(0, 60)
      }).eq("id", jobId);
      if (!pageResult.hasMore || pageResult.items.length === 0) {
        break;
      }
    }
    const finalStatus = hadError ? totalImported > 0 ? "partial" : "failed" : totalSkipped > 0 && totalImported === 0 ? "failed" : "completed";
    await supabase.from("import_jobs").update({
      status: finalStatus,
      progress_pct: hadError ? Math.min(99, Math.round(currentPage / config.maxPages * 100)) : 100,
      error_message: hadError ? lastErrorMsg : null,
      error_details: accErrors.slice(0, 60),
      completed_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", jobId);
    const provCountRes = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("source_provider_key", config.providerKey);
    await supabase.from("api_integrations").update({
      last_synced_at: (/* @__PURE__ */ new Date()).toISOString(),
      last_status: hadError ? `Error: ${lastErrorMsg.slice(0, 120)}` : `Imported ${totalImported} record(s) (${currentPage} page${currentPage === 1 ? "" : "s"})`,
      connection_status: hadError ? "error" : "ready",
      records_imported: provCountRes.count ?? totalImported
    }).eq("provider_key", config.providerKey);
    if (config.collectionId && totalImported > 0) {
      const colCount = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("collection_id", config.collectionId);
      await supabase.from("historical_collections").update({ record_count: colCount.count ?? 0, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", config.collectionId);
    }
  } finally {
    activeJobWorkers.delete(jobId);
  }
}
async function runBulkDatasetDownloadWorker(supabase, jobId, config, deps) {
  const state = { pauseRequested: false, running: true };
  activeJobWorkers.set(jobId, state);
  try {
    const res = await fetchWithTimeout(config.datasetUrl, 2e4);
    if (!res.ok) throw new Error(`Bulk dataset host responded with HTTP ${res.status}.`);
    const contentLength = Number(res.headers.get("content-length") || 0);
    if (contentLength > 25e5) {
      throw new Error("Dataset exceeds 2.5 MB server download limit. Download locally and split via CSV/JSON importer.");
    }
    const text = await res.text();
    if (text.length > 25e5) {
      throw new Error("Dataset text exceeds 2.5 MB limit.");
    }
    const catMeta = SOURCE_CAT_BY_ID.get(config.sourceCategory) || SOURCE_CAT_BY_ID.get("international_archives");
    const parsedItems = [];
    const trimmed = text.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      const json = JSON.parse(trimmed);
      const rows = Array.isArray(json) ? json : Array.isArray(json.records) ? json.records : Array.isArray(json.docs) ? json.docs : Array.isArray(json.items) ? json.items : [];
      for (const obj of rows.slice(0, 1500)) {
        if (!obj || typeof obj !== "object") continue;
        const r = obj;
        const fullName = deps.cleanStr(r.fullName || r.full_name || r.name || r.title || `${r.firstName || ""} ${r.lastName || ""}`, 180);
        if (!fullName) continue;
        parsedItems.push({
          moduleType: String(r.moduleType || catMeta.defaultModule),
          collectionCategory: catMeta.collectionCategory,
          fullName,
          eventDate: deps.cleanNullableStr(r.eventDate || r.date || r.birthDate, 60),
          eventYear: extractYear(r.eventYear || r.year || r.eventDate || r.birthDate),
          eventLocation: deps.cleanNullableStr(r.eventLocation || r.location || r.place, 180),
          country: deps.cleanNullableStr(r.country, 100),
          referenceCode: deps.cleanNullableStr(r.referenceCode || r.id, 120),
          sourceTitle: deps.cleanNullableStr(r.sourceTitle, 200) || config.sourceName,
          sourceUrl: deps.cleanSafeUrl(r.sourceUrl || r.url) || config.datasetUrl,
          transcript: deps.cleanNullableStr(r.transcript || r.description || r.notes, 2e3)
        });
      }
    } else {
      const csv = parseSimpleCsv(trimmed);
      if (csv.length < 2) throw new Error("Downloaded file did not contain JSON array or CSV table rows.");
      const headers = csv[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_]/g, ""));
      const pick = (row, keys) => {
        for (const k of keys) {
          const idx = headers.indexOf(k.toLowerCase().replace(/[^a-z0-9_]/g, ""));
          if (idx >= 0 && row[idx]?.trim()) return row[idx].trim();
        }
        return "";
      };
      for (const r of csv.slice(1, 1501)) {
        const fullName = pick(r, ["fullName", "full_name", "name", "title"]) || `${pick(r, ["firstName", "first"])} ${pick(r, ["lastName", "surname", "last"])}`.trim();
        if (!fullName) continue;
        parsedItems.push({
          moduleType: pick(r, ["moduleType", "module"]) || catMeta.defaultModule,
          collectionCategory: catMeta.collectionCategory,
          fullName: deps.cleanStr(fullName, 180),
          eventDate: deps.cleanNullableStr(pick(r, ["eventDate", "date", "birthDate"]), 60),
          eventYear: extractYear(pick(r, ["eventYear", "year", "eventDate", "birthDate"])),
          eventLocation: deps.cleanNullableStr(pick(r, ["eventLocation", "location", "place"]), 180),
          country: deps.cleanNullableStr(pick(r, ["country"]), 100),
          referenceCode: deps.cleanNullableStr(pick(r, ["referenceCode", "id", "reference"]), 120),
          sourceTitle: deps.cleanNullableStr(pick(r, ["sourceTitle", "source"]), 200) || config.sourceName,
          sourceUrl: deps.cleanSafeUrl(pick(r, ["sourceUrl", "url"])) || config.datasetUrl,
          transcript: deps.cleanNullableStr(pick(r, ["transcript", "notes", "description"]), 2e3)
        });
      }
    }
    if (parsedItems.length === 0) throw new Error("No historical rows found in downloaded dataset.");
    const BATCH = 50;
    const totalBatches = Math.ceil(parsedItems.length / BATCH);
    const { data: existingJob } = await supabase.from("import_jobs").select("*").eq("id", jobId).maybeSingle();
    let totalImported = Number(existingJob?.imported_rows || 0);
    let totalDups = Number(existingJob?.duplicate_rows || 0);
    let totalSkipped = Number(existingJob?.skipped_rows || 0);
    const accErrors = Array.isArray(existingJob?.error_details) ? [...existingJob.error_details] : [];
    for (let b = config.startBatchIndex; b < totalBatches; b++) {
      const dbPauseCheck = await supabase.from("import_jobs").select("pause_requested").eq("id", jobId).maybeSingle();
      if (state.pauseRequested || dbPauseCheck.data?.pause_requested) {
        await supabase.from("import_jobs").update({
          status: "paused",
          current_page: b + 1,
          max_pages: totalBatches,
          total_rows: parsedItems.length,
          pause_requested: false,
          last_checkpoint_at: (/* @__PURE__ */ new Date()).toISOString(),
          updated_at: (/* @__PURE__ */ new Date()).toISOString()
        }).eq("id", jobId);
        return;
      }
      const slice = parsedItems.slice(b * BATCH, (b + 1) * BATCH);
      const stats = await insertNormalizedBatch(
        supabase,
        slice,
        {
          providerKey: "authorized_bulk_download",
          sourceLabel: config.sourceName,
          licenseNote: `Authorized public bulk dataset download from ${new URL(config.datasetUrl).hostname}`,
          collectionId: config.collectionId,
          userId: config.userId
        },
        deps
      );
      totalImported += stats.imported;
      totalDups += stats.duplicates;
      totalSkipped += stats.skipped;
      accErrors.push(...stats.errors);
      await supabase.from("import_jobs").update({
        total_rows: parsedItems.length,
        imported_rows: totalImported,
        duplicate_rows: totalDups,
        skipped_rows: totalSkipped,
        current_page: b + 1,
        max_pages: totalBatches,
        progress_pct: Math.round((b + 1) / totalBatches * 100),
        last_checkpoint_at: (/* @__PURE__ */ new Date()).toISOString(),
        updated_at: (/* @__PURE__ */ new Date()).toISOString(),
        error_details: accErrors.slice(0, 60)
      }).eq("id", jobId);
    }
    await supabase.from("import_jobs").update({
      status: totalSkipped > 0 && totalImported === 0 ? "failed" : "completed",
      progress_pct: 100,
      completed_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", jobId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Bulk dataset download failed.";
    await supabase.from("import_jobs").update({
      status: "failed",
      error_message: msg,
      completed_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", jobId);
  } finally {
    activeJobWorkers.delete(jobId);
  }
}
function registerSourceConnectorRoutes(app, deps) {
  app.get("/api/historical-db/sources", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    try {
      const [intRes, recRes, jobsRes] = await Promise.all([
        supabase.from("api_integrations").select("*"),
        supabase.from("historical_records").select("source_provider_key").not("source_provider_key", "is", null).limit(2e3),
        supabase.from("import_jobs").select("*").order("started_at", { ascending: false }).limit(40)
      ]);
      const dbByKey = /* @__PURE__ */ new Map();
      for (const row of intRes.data || []) {
        const k = String(row.provider_key || "");
        if (k) dbByKey.set(k, row);
      }
      const liveCountByProvider = /* @__PURE__ */ new Map();
      if (!recRes.error && Array.isArray(recRes.data)) {
        for (const row of recRes.data) {
          const k = row.source_provider_key;
          if (k) liveCountByProvider.set(k, (liveCountByProvider.get(k) || 0) + 1);
        }
      }
      const sources = CANONICAL_SOURCES.map((def) => {
        const row = dbByKey.get(def.providerKey);
        const hasApiKey = def.authEnvVar ? Boolean((process.env[def.authEnvVar] || "").trim()) : true;
        const enabled = row ? row.enabled !== false : true;
        let connectionStatus = "connected";
        if (!enabled) {
          connectionStatus = "disabled";
        } else if (def.authEnvVar && !hasApiKey) {
          connectionStatus = def.requiresApproval ? "requires_approval" : "requires_key";
        } else if (row?.connection_status === "error") {
          connectionStatus = "error";
        }
        const dbCount = Number(row?.records_imported ?? 0);
        const liveCount = liveCountByProvider.get(def.providerKey) ?? 0;
        return {
          providerKey: def.providerKey,
          displayName: def.displayName,
          baseUrl: def.baseUrl,
          country: String(row?.country || def.country),
          region: String(row?.region || def.region),
          worldRegion: row?.world_region || null,
          institutionType: row?.institution_type || null,
          recordCategories: Array.isArray(row?.record_categories) && row.record_categories.length > 0 ? row.record_categories : def.recordCategories,
          accessMethod: String(row?.access_method || def.accessMethod),
          authEnvVar: def.authEnvVar,
          hasApiKey,
          requiresApproval: def.requiresApproval,
          enabled,
          connectionStatus,
          lastSyncedAt: row?.last_synced_at || null,
          lastStatus: row?.last_status || null,
          recordsImported: Math.max(dbCount, liveCount),
          termsAndLicensing: String(row?.terms_and_licensing || def.termsAndLicensing),
          documentationUrl: String(row?.documentation_url || def.documentationUrl),
          supportsPagination: def.supportsPagination,
          supportsBulkDownload: def.supportsBulkDownload,
          supportsLiveConnector: true,
          isCustom: false,
          notes: String(row?.notes || def.notes)
        };
      });
      for (const [key, row] of dbByKey.entries()) {
        if (SOURCE_DEF_MAP.has(key)) continue;
        const authVar = typeof row.auth_env_var === "string" && row.auth_env_var.trim() ? row.auth_env_var.trim() : null;
        const hasApiKey = authVar ? Boolean((process.env[authVar] || "").trim()) : true;
        const enabled = row.enabled !== false;
        let connectionStatus = "connected";
        if (!enabled) connectionStatus = "disabled";
        else if (authVar && !hasApiKey) connectionStatus = "requires_key";
        else if (row.connection_status === "error") connectionStatus = "error";
        const dbCount = Number(row.records_imported ?? 0);
        const liveCount = liveCountByProvider.get(key) ?? 0;
        sources.push({
          providerKey: key,
          displayName: String(row.display_name || key),
          baseUrl: String(row.base_url || ""),
          country: String(row.country || "International"),
          region: String(row.region || "Global"),
          worldRegion: row.world_region || null,
          institutionType: row.institution_type || null,
          recordCategories: Array.isArray(row.record_categories) && row.record_categories.length > 0 ? row.record_categories : ["international_archives"],
          accessMethod: String(row.access_method || "open_dataset"),
          authEnvVar: authVar,
          hasApiKey,
          requiresApproval: false,
          enabled,
          connectionStatus,
          lastSyncedAt: row.last_synced_at || null,
          lastStatus: row.last_status || null,
          recordsImported: Math.max(dbCount, liveCount),
          termsAndLicensing: String(row.terms_and_licensing || "Public / Authorized Archive"),
          documentationUrl: String(row.documentation_url || row.base_url || ""),
          supportsPagination: Boolean(row.supports_pagination),
          supportsBulkDownload: Boolean(row.supports_bulk_download),
          supportsLiveConnector: false,
          isCustom: Boolean(row.is_custom),
          notes: String(row.notes || "")
        });
      }
      const activeJobs = (jobsRes.data || []).map((j) => ({
        ...j,
        workerActive: activeJobWorkers.has(String(j.id))
      }));
      return res.json({
        categories: WORLDWIDE_SOURCE_CATEGORIES,
        sources,
        jobs: activeJobs
      });
    } catch (err) {
      console.error("Sources directory error:", err);
      return res.status(500).json({ error: "Failed to load Historical Record Sources directory." });
    }
  });
  app.post("/api/historical-db/sources/:providerKey/test", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    const providerKey = deps.cleanStr(req.params.providerKey, 60);
    const def = SOURCE_DEF_MAP.get(providerKey);
    if (!def) {
      const { data: row } = await supabase.from("api_integrations").select("*").eq("provider_key", providerKey).maybeSingle();
      if (!row) return res.status(404).json({ error: "Unknown historical archive source." });
      const authVar = typeof row.auth_env_var === "string" && row.auth_env_var.trim() ? row.auth_env_var.trim() : null;
      if (authVar && !(process.env[authVar] || "").trim()) {
        return res.json({
          ok: false,
          connected: false,
          connectionStatus: "requires_key",
          requiresSecret: authVar,
          message: `${row.display_name} requires server secret ${authVar} in Settings > Secrets.`
        });
      }
      const targetUrl = deps.cleanSafeUrl(row.base_url);
      if (!targetUrl) {
        return res.status(400).json({ ok: false, connected: false, message: "Source has an invalid URL." });
      }
      const parsed = new URL(targetUrl);
      const host = parsed.hostname.toLowerCase();
      if (parsed.protocol !== "https:" || host === "localhost" || net.isIP(host) !== 0 || BLOCKED_PROPRIETARY_DOMAINS.some((b) => host === b || host.endsWith(`.${b}`))) {
        return res.status(400).json({ ok: false, connected: false, message: "Source endpoint violates security policy." });
      }
      const startedAt2 = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5e3);
      try {
        let probe = await fetch(parsed.toString(), { method: "HEAD", headers: ARCHIVE_HEADERS, signal: ctrl.signal });
        if (probe.status === 405 || probe.status === 403) {
          probe = await fetch(parsed.toString(), { method: "GET", headers: ARCHIVE_HEADERS, signal: ctrl.signal });
        }
        const latencyMs = Date.now() - startedAt2;
        const ok = probe.status < 400;
        const msg = ok ? `HTTPS endpoint reachable (HTTP ${probe.status} in ${latencyMs}ms).` : `Endpoint returned HTTP ${probe.status}.`;
        await supabase.from("api_integrations").update({ connection_status: ok ? "ready" : "error", last_status: msg.slice(0, 140) }).eq("provider_key", providerKey);
        return res.json({ ok, connected: ok, connectionStatus: ok ? "connected" : "error", latencyMs, message: msg });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Endpoint probe failed.";
        await supabase.from("api_integrations").update({ connection_status: "error", last_status: `Probe failed: ${msg.slice(0, 120)}` }).eq("provider_key", providerKey);
        return res.json({ ok: false, connected: false, connectionStatus: "error", latencyMs: Date.now() - startedAt2, message: msg });
      } finally {
        clearTimeout(timer);
      }
    }
    const apiKey = def.authEnvVar ? (process.env[def.authEnvVar] || "").trim() : "";
    if (def.authEnvVar && !apiKey) {
      const msg = `${def.displayName} requires server secret ${def.authEnvVar}. Configure it in AI Studio Settings > Secrets.`;
      return res.json({
        ok: false,
        connected: false,
        connectionStatus: def.requiresApproval ? "requires_approval" : "requires_key",
        requiresSecret: def.authEnvVar,
        message: msg
      });
    }
    const startedAt = Date.now();
    try {
      const page = await fetchConnectorPage(providerKey, def.sampleTestQuery, 1, null, def.recordCategories[0], deps);
      const latencyMs = Date.now() - startedAt;
      const msg = `Live HTTP connection verified (${page.items.length} sample item${page.items.length === 1 ? "" : "s"} returned in ${latencyMs}ms).`;
      await supabase.from("api_integrations").update({ connection_status: "ready", last_status: msg }).eq("provider_key", providerKey);
      return res.json({
        ok: true,
        connected: true,
        connectionStatus: "connected",
        latencyMs,
        sampleCount: page.items.length,
        message: msg
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Live connection probe failed.";
      await supabase.from("api_integrations").update({ connection_status: "error", last_status: `Probe failed: ${msg.slice(0, 120)}` }).eq("provider_key", providerKey);
      return res.json({
        ok: false,
        connected: false,
        connectionStatus: "error",
        latencyMs: Date.now() - startedAt,
        message: msg
      });
    }
  });
  app.post("/api/historical-db/sources/:providerKey/import", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const providerKey = deps.cleanStr(req.params.providerKey, 50);
    const def = SOURCE_DEF_MAP.get(providerKey);
    if (!def) return res.status(404).json({ error: "Unsupported source provider." });
    const queryTerm = deps.cleanStr(req.body?.query, 120);
    if (!queryTerm) return res.status(400).json({ error: "Enter a search query (name, town, keyword) to import." });
    const maxPages = Math.min(10, Math.max(1, Number(req.body?.maxPages ?? 3) || 3));
    const collectionId = deps.isUuid(req.body?.collectionId) ? String(req.body.collectionId) : null;
    const rawCat = deps.cleanStr(req.body?.sourceCategory, 40);
    const sourceCategory = SOURCE_CAT_BY_ID.has(rawCat) ? rawCat : def.recordCategories[0];
    const { data: intRow } = await supabase.from("api_integrations").select("enabled").eq("provider_key", providerKey).maybeSingle();
    if (intRow && intRow.enabled === false) {
      return res.status(400).json({ error: `${def.displayName} is currently disabled.` });
    }
    const apiKey = def.authEnvVar ? (process.env[def.authEnvVar] || "").trim() : "";
    if (def.authEnvVar && !apiKey) {
      return res.status(400).json({
        error: `${def.displayName} requires server secret ${def.authEnvVar} in AI Studio Settings > Secrets.`,
        requiresSecret: def.authEnvVar
      });
    }
    const catMeta = SOURCE_CAT_BY_ID.get(sourceCategory);
    const jobPayload = {
      collection_id: collectionId,
      collection_category: catMeta.collectionCategory,
      provider_key: providerKey,
      source_format: "api",
      source_name: `${def.displayName}: "${queryTerm}"`,
      source_url: def.baseUrl,
      status: "running",
      current_page: 1,
      max_pages: maxPages,
      progress_pct: 5,
      query_params: { queryTerm, sourceCategory, collectionId },
      source_terms: def.termsAndLicensing,
      started_by: user.email || user.uid
    };
    let jobRes = await supabase.from("import_jobs").insert(jobPayload).select("*").single();
    if (jobRes.error && deps.isMissingColumnError(jobRes.error)) {
      const legacy = {
        collection_id: collectionId,
        source_format: "api",
        source_name: `${def.displayName}: "${queryTerm}"`,
        source_url: def.baseUrl,
        status: "running",
        started_by: user.email || user.uid
      };
      jobRes = await supabase.from("import_jobs").insert(legacy).select("*").single();
    }
    if (jobRes.error || !jobRes.data?.id) {
      return res.status(500).json({ error: "Unable to initialize background import job." });
    }
    const jobId = String(jobRes.data.id);
    await deps.writeAuditLog(supabase, user, "start_source_connector_job", "import_jobs", jobId, {
      providerKey,
      queryTerm,
      maxPages,
      sourceCategory
    });
    setImmediate(() => {
      void runConnectorWorker(
        supabase,
        jobId,
        {
          providerKey,
          queryTerm,
          startPage: 1,
          maxPages,
          initialCursor: null,
          sourceCategory,
          collectionId,
          userId: user.uid
        },
        deps
      );
    });
    return res.status(202).json({
      job: jobRes.data,
      message: `Started background import from ${def.displayName} (up to ${maxPages} pages).`
    });
  });
  app.post("/api/historical-db/sources/bulk-download", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const rawUrl = deps.cleanStr(req.body?.datasetUrl, 500);
    const urlCheck = isAllowedPublicBulkUrl(rawUrl);
    if (!urlCheck.ok) {
      return res.status(400).json({ error: urlCheck.error });
    }
    const sourceName = deps.cleanStr(req.body?.sourceName, 200) || `Open Dataset (${urlCheck.url.hostname})`;
    const rawCat = deps.cleanStr(req.body?.sourceCategory, 40);
    const sourceCategory = SOURCE_CAT_BY_ID.has(rawCat) ? rawCat : "international_archives";
    const collectionId = deps.isUuid(req.body?.collectionId) ? String(req.body.collectionId) : null;
    const catMeta = SOURCE_CAT_BY_ID.get(sourceCategory);
    const jobPayload = {
      collection_id: collectionId,
      collection_category: catMeta.collectionCategory,
      provider_key: "authorized_bulk_download",
      source_format: rawUrl.toLowerCase().includes(".csv") ? "csv" : "json",
      source_name: sourceName,
      source_url: urlCheck.url.toString(),
      status: "running",
      current_page: 1,
      max_pages: 1,
      progress_pct: 5,
      query_params: { datasetUrl: urlCheck.url.toString(), sourceName, sourceCategory, collectionId },
      source_terms: `Authorized open archive dataset download from ${urlCheck.url.hostname}`,
      started_by: user.email || user.uid
    };
    let jobRes = await supabase.from("import_jobs").insert(jobPayload).select("*").single();
    if (jobRes.error && deps.isMissingColumnError(jobRes.error)) {
      jobRes = await supabase.from("import_jobs").insert({
        collection_id: collectionId,
        source_format: jobPayload.source_format,
        source_name: sourceName,
        source_url: urlCheck.url.toString(),
        status: "running",
        started_by: user.email || user.uid
      }).select("*").single();
    }
    if (jobRes.error || !jobRes.data?.id) {
      return res.status(500).json({ error: "Unable to initialize bulk download job." });
    }
    const jobId = String(jobRes.data.id);
    await deps.writeAuditLog(supabase, user, "start_bulk_download_job", "import_jobs", jobId, {
      datasetUrl: urlCheck.url.toString(),
      sourceCategory
    });
    setImmediate(() => {
      void runBulkDatasetDownloadWorker(
        supabase,
        jobId,
        {
          datasetUrl: urlCheck.url.toString(),
          sourceName,
          sourceCategory,
          collectionId,
          startBatchIndex: 0,
          userId: user.uid
        },
        deps
      );
    });
    return res.status(202).json({
      job: jobRes.data,
      message: `Started authorized bulk download from ${urlCheck.url.hostname}.`
    });
  });
  app.post("/api/historical-db/import-jobs/:id/pause", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid job id." });
    const { supabase } = ctx;
    const jobId = String(req.params.id);
    const worker = activeJobWorkers.get(jobId);
    if (worker) {
      worker.pauseRequested = true;
    }
    await supabase.from("import_jobs").update({
      pause_requested: true,
      status: worker ? "running" : "paused",
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", jobId);
    return res.json({ ok: true, pauseRequested: true });
  });
  app.post("/api/historical-db/import-jobs/:id/resume", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid job id." });
    const { supabase, user } = ctx;
    const jobId = String(req.params.id);
    if (activeJobWorkers.has(jobId)) {
      return res.status(409).json({ error: "Job worker is already running." });
    }
    const { data: job } = await supabase.from("import_jobs").select("*").eq("id", jobId).maybeSingle();
    if (!job) return res.status(404).json({ error: "Import job not found." });
    if (job.status !== "paused") {
      return res.status(400).json({ error: `Only paused jobs can be resumed (current status: ${job.status}).` });
    }
    const qp = job.query_params || {};
    const providerKey = String(job.provider_key || "");
    await supabase.from("import_jobs").update({ status: "running", pause_requested: false, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", jobId);
    if (providerKey === "authorized_bulk_download" && typeof qp.datasetUrl === "string") {
      setImmediate(() => {
        void runBulkDatasetDownloadWorker(
          supabase,
          jobId,
          {
            datasetUrl: String(qp.datasetUrl),
            sourceName: String(qp.sourceName || job.source_name),
            sourceCategory: qp.sourceCategory || "international_archives",
            collectionId: job.collection_id || null,
            startBatchIndex: Math.max(0, Number(job.current_page || 1) - 1),
            userId: user.uid
          },
          deps
        );
      });
    } else if (SOURCE_DEF_MAP.has(providerKey) && typeof qp.queryTerm === "string") {
      setImmediate(() => {
        void runConnectorWorker(
          supabase,
          jobId,
          {
            providerKey,
            queryTerm: String(qp.queryTerm),
            startPage: Math.max(1, Number(job.current_page || 1)),
            maxPages: Math.max(1, Number(job.max_pages || 3)),
            initialCursor: job.next_cursor || null,
            sourceCategory: qp.sourceCategory || null,
            collectionId: job.collection_id || null,
            userId: user.uid
          },
          deps
        );
      });
    } else {
      return res.status(400).json({ error: "Job lacks resumable checkpoint parameters." });
    }
    return res.json({ ok: true, message: "Resumed import job from checkpoint." });
  });
  app.post("/api/historical-db/import-jobs/:id/retry", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid job id." });
    const { supabase, user } = ctx;
    const jobId = String(req.params.id);
    if (activeJobWorkers.has(jobId)) {
      return res.status(409).json({ error: "Job worker is already running." });
    }
    const { data: job } = await supabase.from("import_jobs").select("*").eq("id", jobId).maybeSingle();
    if (!job) return res.status(404).json({ error: "Import job not found." });
    if (!["failed", "partial", "paused"].includes(String(job.status))) {
      return res.status(400).json({ error: "Only failed, partial, or paused connector jobs can be retried." });
    }
    const qp = job.query_params || {};
    const providerKey = String(job.provider_key || "");
    await supabase.from("import_jobs").update({
      status: "running",
      pause_requested: false,
      retry_count: Number(job.retry_count || 0) + 1,
      error_message: null,
      completed_at: null,
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", jobId);
    if (providerKey === "authorized_bulk_download" && typeof qp.datasetUrl === "string") {
      setImmediate(() => {
        void runBulkDatasetDownloadWorker(
          supabase,
          jobId,
          {
            datasetUrl: String(qp.datasetUrl),
            sourceName: String(qp.sourceName || job.source_name),
            sourceCategory: qp.sourceCategory || "international_archives",
            collectionId: job.collection_id || null,
            startBatchIndex: Math.max(0, Number(job.current_page || 1) - 1),
            userId: user.uid
          },
          deps
        );
      });
    } else if (SOURCE_DEF_MAP.has(providerKey) && typeof qp.queryTerm === "string") {
      setImmediate(() => {
        void runConnectorWorker(
          supabase,
          jobId,
          {
            providerKey,
            queryTerm: String(qp.queryTerm),
            startPage: Math.max(1, Number(job.current_page || 1)),
            maxPages: Math.max(1, Number(job.max_pages || 3)),
            initialCursor: job.next_cursor || null,
            sourceCategory: qp.sourceCategory || null,
            collectionId: job.collection_id || null,
            userId: user.uid
          },
          deps
        );
      });
    } else {
      return res.status(400).json({ error: "Only external source connector or bulk download jobs support server-side retry." });
    }
    return res.json({ ok: true, message: "Retrying connector job from checkpoint." });
  });
  app.get("/api/historical-db/sources/jobs", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    const { data, error } = await supabase.from("import_jobs").select("*").order("started_at", { ascending: false }).limit(35);
    if (error) return res.status(500).json({ error: "Failed to load job status." });
    const jobs = (data || []).map((j) => ({
      ...j,
      workerActive: activeJobWorkers.has(String(j.id))
    }));
    return res.json({ jobs });
  });
}

// server/mediaArchiveRoutes.ts
import crypto3 from "node:crypto";
var VALID_DOCUMENT_CATEGORIES = /* @__PURE__ */ new Set([
  "photograph",
  "scanned_document",
  "newspaper_page",
  "census_document",
  "vital_certificate",
  "military_record",
  "cemetery_photo",
  "land_probate_scan",
  "church_register",
  "map_letter",
  "other"
]);
var DOCUMENT_CATEGORY_TO_MEDIA_TYPE = {
  photograph: "photograph",
  scanned_document: "document",
  newspaper_page: "clipping",
  census_document: "document",
  vital_certificate: "certificate_scan",
  military_record: "document",
  cemetery_photo: "headstone",
  land_probate_scan: "document",
  church_register: "document",
  map_letter: "letter",
  other: "other"
};
var VALID_LICENSE_TYPES = /* @__PURE__ */ new Set([
  "public_domain",
  "cc0",
  "cc_by",
  "cc_by_sa",
  "open_government",
  "authorized_permission",
  "fair_research_restricted"
]);
var RESTRICTED_COPYRIGHT_DOMAINS = [
  "ancestry.com",
  "ancestry.co.uk",
  "ancestry.ca",
  "ancestry.com.au",
  "myheritage.com",
  "findmypast.com",
  "findmypast.co.uk",
  "newspapers.com",
  "fold3.com",
  "genealogybank.com"
];
var MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
function detectSafeMediaType(buffer, originalFilename = "") {
  if (!buffer || buffer.length < 8) return null;
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) {
    return { mimeType: "image/jpeg", ext: "jpg", isImage: true, isPdf: false };
  }
  if (buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71 && buffer[4] === 13 && buffer[5] === 10 && buffer[6] === 26 && buffer[7] === 10) {
    return { mimeType: "image/png", ext: "png", isImage: true, isPdf: false };
  }
  const headSlice = buffer.subarray(0, 32).toString("latin1");
  if (/^\s*%PDF-/.test(headSlice)) {
    return { mimeType: "application/pdf", ext: "pdf", isImage: false, isPdf: true };
  }
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mimeType: "image/webp", ext: "webp", isImage: true, isPdf: false };
  }
  const gifSig = buffer.subarray(0, 6).toString("ascii");
  if (gifSig === "GIF87a" || gifSig === "GIF89a") {
    return { mimeType: "image/gif", ext: "gif", isImage: true, isPdf: false };
  }
  const isTiffLE = buffer[0] === 73 && buffer[1] === 73 && buffer[2] === 42 && buffer[3] === 0;
  const isTiffBE = buffer[0] === 77 && buffer[1] === 77 && buffer[2] === 0 && buffer[3] === 42;
  if (isTiffLE || isTiffBE) {
    return { mimeType: "image/tiff", ext: "tiff", isImage: true, isPdf: false };
  }
  const lower = originalFilename.toLowerCase();
  if (lower.endsWith(".svg") || lower.endsWith(".html") || lower.endsWith(".htm")) {
    return null;
  }
  return null;
}
function parseMultipartBuffer(contentTypeHeader, body) {
  const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentTypeHeader || "");
  if (!match) {
    throw new Error("Missing multipart boundary header.");
  }
  const boundary = match[1] || match[2];
  const boundaryBuf = Buffer.from(`--${boundary}`, "latin1");
  const fields = {};
  let uploadedFile = null;
  let cursor = body.indexOf(boundaryBuf);
  while (cursor !== -1) {
    cursor += boundaryBuf.length;
    if (body.subarray(cursor, cursor + 2).toString("latin1") === "--") break;
    if (body[cursor] === 13 && body[cursor + 1] === 10) cursor += 2;
    const nextBoundary = body.indexOf(boundaryBuf, cursor);
    if (nextBoundary === -1) break;
    const part = body.subarray(cursor, nextBoundary);
    const headerEnd = part.indexOf(Buffer.from("\r\n\r\n", "latin1"));
    if (headerEnd === -1) {
      cursor = nextBoundary;
      continue;
    }
    const headerStr = part.subarray(0, headerEnd).toString("utf8");
    let payload = part.subarray(headerEnd + 4);
    if (payload.length >= 2 && payload[payload.length - 2] === 13 && payload[payload.length - 1] === 10) {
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
          filename: filenameMatch[1] || "archival-document",
          contentType: (partTypeMatch?.[1] || "application/octet-stream").trim().toLowerCase(),
          buffer: payload
        };
      } else {
        fields[fieldName] = payload.toString("utf8");
      }
    }
    cursor = nextBoundary;
  }
  return { fields, file: uploadedFile };
}
async function readBoundedRequestBody(req, maxBytes = MAX_UPLOAD_BYTES + 256 * 1024) {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length > maxBytes) throw new Error("PAYLOAD_TOO_LARGE");
    return req.body;
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    req.on("data", (chunk) => {
      if (done) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > maxBytes) {
        done = true;
        req.pause();
        reject(new Error("PAYLOAD_TOO_LARGE"));
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}
function sanitizeStorageFilename(rawName, fallbackExt) {
  const base = rawName.split(/[/\\]/).pop() || `document.${fallbackExt}`;
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 96);
  if (!cleaned) return `document.${fallbackExt}`;
  return cleaned;
}
function validateArchivalRights(params) {
  if (!params.rightsConfirmed) {
    return {
      ok: false,
      error: "Rights confirmation is required: confirm this photograph or document is public domain, openly licensed, or explicitly authorized before uploading."
    };
  }
  if (!VALID_LICENSE_TYPES.has(params.licenseType)) {
    return {
      ok: false,
      error: "Select a valid archival license or authorization basis."
    };
  }
  if (!params.rightsStatement.trim()) {
    return {
      ok: false,
      error: "Provide a clear rights / attribution statement preserving permission details."
    };
  }
  if (params.sourceUrl) {
    try {
      const host = new URL(params.sourceUrl).hostname.toLowerCase();
      if (RESTRICTED_COPYRIGHT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
        return {
          ok: false,
          error: `Restricted or subscription source domain (${host}) cannot be mirrored into Heritage Ledger without an open/public-domain archive link.`
        };
      }
    } catch {
      return { ok: false, error: "Source URL must be a valid http:// or https:// address." };
    }
  }
  return { ok: true };
}
function getStorageBucketName() {
  return (process.env.SUPABASE_STORAGE_BUCKET || "historical-archives").trim() || "historical-archives";
}
async function ensurePrivateStorageBucket(supabase, bucketName) {
  const existing = await supabase.storage.getBucket(bucketName);
  if (!existing.error && existing.data) return;
  const created = await supabase.storage.createBucket(bucketName, {
    public: false,
    fileSizeLimit: MAX_UPLOAD_BYTES,
    allowedMimeTypes: [
      "image/jpeg",
      "image/png",
      "application/pdf",
      "image/webp",
      "image/gif",
      "image/tiff"
    ]
  });
  if (created.error && !String(created.error.message || "").toLowerCase().includes("already exists")) {
    throw new Error(`Could not initialize cloud storage bucket "${bucketName}": ${created.error.message}`);
  }
}
function splitNameParts(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, middleName: null, surname: null };
  if (parts.length === 1) return { firstName: parts[0], middleName: null, surname: parts[0] };
  if (parts.length === 2) return { firstName: parts[0], middleName: null, surname: parts[1] };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(" "),
    surname: parts[parts.length - 1]
  };
}
function registerMediaArchiveRoutes(app, deps) {
  app.get("/api/historical-db/media", async (req, res) => {
    const supabase = deps.getSupabaseClient();
    if (!supabase) {
      return res.status(503).json({
        configured: false,
        error: "Supabase PostgreSQL and cloud storage are not configured yet."
      });
    }
    const user = await deps.verifyFirebaseUser(req);
    const admin = await deps.isAdminUser(supabase, user);
    const qText = deps.cleanFilterToken(req.query.q, 100);
    const documentCategory = deps.cleanStr(req.query.documentCategory, 40);
    const taggedPerson = deps.cleanFilterToken(req.query.taggedPerson, 80);
    const taggedPlace = deps.cleanFilterToken(req.query.taggedPlace, 80);
    const taggedDate = deps.cleanFilterToken(req.query.taggedDate, 40);
    const taggedEvent = deps.cleanFilterToken(req.query.taggedEvent, 80);
    const collectionId = deps.isUuid(req.query.collectionId) ? String(req.query.collectionId) : "";
    const downloadOnly = req.query.allowDownload === "true";
    const limit = Math.min(60, Math.max(1, Number(req.query.limit ?? 24) || 24));
    const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
    try {
      let hiddenCollectionIds = [];
      if (!admin) {
        const colRes = await supabase.from("historical_collections").select("id, is_public, approval_status").limit(500);
        if (!colRes.error && colRes.data) {
          hiddenCollectionIds = colRes.data.filter(
            (c) => !c.is_public || c.approval_status && c.approval_status !== "approved"
          ).map((c) => c.id);
        }
      }
      const runMediaQuery = async (withV5Cols) => {
        let mQuery = supabase.from("historical_media").select("*", { count: "exact" }).limit(500);
        if (withV5Cols) {
          if (documentCategory && documentCategory !== "all" && VALID_DOCUMENT_CATEGORIES.has(documentCategory)) {
            mQuery = mQuery.eq("document_category", documentCategory);
          }
          if (downloadOnly) {
            mQuery = mQuery.eq("allow_download", true);
          }
          if (taggedPerson) {
            mQuery = mQuery.contains("tagged_people", [taggedPerson]);
          }
          if (taggedPlace) {
            mQuery = mQuery.contains("tagged_places", [taggedPlace]);
          }
          if (taggedDate) {
            mQuery = mQuery.contains("tagged_dates", [taggedDate]);
          }
          if (taggedEvent) {
            mQuery = mQuery.contains("tagged_events", [taggedEvent]);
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
        return res.status(500).json({ error: "Failed to query archival documents." });
      }
      const mediaRows = mediaRes.data || [];
      if (mediaRows.length === 0) {
        return res.json({ items: [], total: 0, page: 1, totalPages: 1 });
      }
      const mediaByRecordId = /* @__PURE__ */ new Map();
      for (const row of mediaRows) {
        const recId = String(row.record_id || "");
        if (recId) mediaByRecordId.set(recId, row);
      }
      const recordIds = Array.from(mediaByRecordId.keys());
      let recQuery = supabase.from("historical_records").select("*").in("id", recordIds).order("created_at", { ascending: false });
      if (!admin) {
        recQuery = recQuery.eq("is_public", true).eq("is_private", false);
        if (hiddenCollectionIds.length > 0 && hiddenCollectionIds.length <= 100) {
          recQuery = recQuery.or(`collection_id.is.null,collection_id.not.in.(${hiddenCollectionIds.join(",")})`);
        }
      }
      if (collectionId) {
        recQuery = recQuery.eq("collection_id", collectionId);
      }
      if (qText) {
        recQuery = recQuery.or(
          `full_name.ilike.%${qText}%,event_location.ilike.%${qText}%,source_title.ilike.%${qText}%,reference_code.ilike.%${qText}%,transcript.ilike.%${qText}%`
        );
      }
      const { data: recRows, error: recErr } = await recQuery;
      if (recErr) {
        return res.status(500).json({ error: "Failed to load document metadata." });
      }
      const lowerPerson = taggedPerson.toLowerCase();
      const lowerPlace = taggedPlace.toLowerCase();
      const lowerDate = taggedDate.toLowerCase();
      const lowerEvent = taggedEvent.toLowerCase();
      const hiddenSet = new Set(hiddenCollectionIds);
      const filteredRecords = (recRows || []).filter((rec) => {
        if (!admin && hiddenSet.size > 0 && rec.collection_id && hiddenSet.has(String(rec.collection_id))) {
          return false;
        }
        const m = mediaByRecordId.get(String(rec.id));
        if (!m) return false;
        if (!admin && !usedV5 && downloadOnly && m.allow_download === false) return false;
        const tPeople = Array.isArray(m.tagged_people) ? m.tagged_people : [];
        const tPlaces = Array.isArray(m.tagged_places) ? m.tagged_places : [];
        const tDates = Array.isArray(m.tagged_dates) ? m.tagged_dates : [];
        const tEvents = Array.isArray(m.tagged_events) ? m.tagged_events : [];
        if (lowerPerson && !tPeople.some((x) => x.toLowerCase().includes(lowerPerson)) && !String(rec.full_name || "").toLowerCase().includes(lowerPerson)) {
          return false;
        }
        if (lowerPlace && !tPlaces.some((x) => x.toLowerCase().includes(lowerPlace)) && !String(rec.event_location || "").toLowerCase().includes(lowerPlace)) {
          return false;
        }
        if (lowerDate && !tDates.some((x) => x.toLowerCase().includes(lowerDate)) && !String(rec.event_date || rec.event_year || "").toLowerCase().includes(lowerDate)) {
          return false;
        }
        if (lowerEvent && !tEvents.some((x) => x.toLowerCase().includes(lowerEvent)) && !String(rec.transcript || "").toLowerCase().includes(lowerEvent)) {
          return false;
        }
        return true;
      });
      const total = filteredRecords.length;
      const paged = filteredRecords.slice(offset, offset + limit);
      const colIds = Array.from(new Set(paged.map((r) => r.collection_id).filter((x) => typeof x === "string" && x.length > 0)));
      const repoIds = Array.from(new Set(paged.map((r) => r.repository_id).filter((x) => typeof x === "string" && x.length > 0)));
      const pageRecIds = paged.map((r) => String(r.id));
      const [colsRes, reposRes, citsRes] = await Promise.all([
        colIds.length > 0 ? supabase.from("historical_collections").select("id, title").in("id", colIds) : Promise.resolve({ data: [] }),
        repoIds.length > 0 ? supabase.from("archive_repositories").select("id, name").in("id", repoIds) : Promise.resolve({ data: [] }),
        pageRecIds.length > 0 ? supabase.from("source_citations").select("record_id, citation_text, source_url, reference_code, confidence").in("record_id", pageRecIds) : Promise.resolve({ data: [] })
      ]);
      const colNameMap = /* @__PURE__ */ new Map();
      for (const c of colsRes.data || []) colNameMap.set(c.id, c.title);
      const repoNameMap = /* @__PURE__ */ new Map();
      for (const r of reposRes.data || []) repoNameMap.set(r.id, r.name);
      const citMap = /* @__PURE__ */ new Map();
      for (const c of citsRes.data || []) {
        if (!citMap.has(c.record_id)) citMap.set(c.record_id, c);
      }
      const items = paged.map((rawRec) => {
        const redacted = redactLivingRecord(rawRec, admin);
        const masked = !admin && (redacted.is_living || redacted.is_private);
        const m = mediaByRecordId.get(String(rawRec.id)) || {};
        const mimeType = typeof m.mime_type === "string" ? m.mime_type : null;
        const hasCloudFile = Boolean(m.storage_path);
        const externalUrl = typeof m.file_url === "string" ? deps.cleanSafeUrl(m.file_url) : null;
        const allowDownload = m.allow_download !== false;
        const cit = citMap.get(String(rawRec.id));
        return {
          recordId: redacted.id,
          title: redacted.full_name,
          documentCategory: typeof m.document_category === "string" ? m.document_category : "photograph",
          mediaType: typeof m.media_type === "string" ? m.media_type : "document",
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
          sourceTitle: masked ? "Restricted" : redacted.source_title || null,
          sourceUrl: masked ? null : redacted.source_url || null,
          referenceCode: masked ? null : redacted.reference_code || null,
          citationText: masked ? null : cit?.citation_text || redacted.source_title || null,
          caption: masked ? "Protected living-person material." : (typeof m.caption === "string" ? m.caption : null) || redacted.transcript || null,
          photographerOrCreator: masked ? null : typeof m.photographer_or_creator === "string" ? m.photographer_or_creator : null,
          dateTaken: typeof m.date_taken === "string" ? m.date_taken : redacted.event_date || null,
          rightsStatement: typeof m.rights_statement === "string" ? m.rights_statement : typeof rawRec.license_note === "string" ? rawRec.license_note : null,
          licenseType: typeof m.license_type === "string" ? m.license_type : null,
          rightsConfirmed: Boolean(m.rights_confirmed),
          allowDownload: masked ? false : allowDownload,
          isLiving: Boolean(redacted.is_living),
          isPrivate: Boolean(redacted.is_private),
          isPublic: rawRec.is_public !== false,
          masked,
          mimeType,
          originalFilename: typeof m.original_filename === "string" ? m.original_filename : null,
          fileSizeBytes: typeof m.file_size_bytes === "number" ? m.file_size_bytes : null,
          sha256Checksum: admin && typeof m.sha256_checksum === "string" ? m.sha256_checksum : null,
          hasCloudFile,
          externalUrl: masked ? null : externalUrl,
          previewUrl: masked ? null : hasCloudFile ? `/api/historical-db/media/${redacted.id}/file` : externalUrl,
          isImage: mimeType ? mimeType.startsWith("image/") : String(m.media_type || "") !== "document",
          isPdf: mimeType === "application/pdf",
          taggedPeople: masked ? [] : Array.isArray(m.tagged_people) ? m.tagged_people : [],
          taggedPlaces: masked ? [] : Array.isArray(m.tagged_places) ? m.tagged_places : [],
          taggedDates: masked ? [] : Array.isArray(m.tagged_dates) ? m.tagged_dates : [],
          taggedEvents: masked ? [] : Array.isArray(m.tagged_events) ? m.tagged_events : [],
          createdAt: typeof rawRec.created_at === "string" ? rawRec.created_at : null
        };
      });
      const page = Math.floor(offset / limit) + 1;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      return res.json({ items, total, page, totalPages });
    } catch (err) {
      console.error("Historical media archive error:", err);
      return res.status(500).json({ error: "Failed to load historical documents and photographs." });
    }
  });
  app.post("/api/historical-db/media/upload", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const contentType = String(req.headers["content-type"] || "");
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      return res.status(400).json({ error: "Upload must be sent as multipart/form-data." });
    }
    let rawBody;
    try {
      rawBody = await readBoundedRequestBody(req);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg === "PAYLOAD_TOO_LARGE") {
        return res.status(413).json({ error: "File exceeds the 20 MB maximum upload limit." });
      }
      return res.status(400).json({ error: "Failed to read uploaded file stream." });
    }
    let parsed;
    try {
      parsed = parseMultipartBuffer(contentType, rawBody);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid multipart form payload."
      });
    }
    if (!parsed.file || parsed.file.buffer.length === 0) {
      return res.status(400).json({ error: "Please select a document or photograph file to upload." });
    }
    if (parsed.file.buffer.length > MAX_UPLOAD_BYTES) {
      return res.status(413).json({ error: "File exceeds the 20 MB maximum upload limit." });
    }
    const detected = detectSafeMediaType(parsed.file.buffer, parsed.file.filename);
    if (!detected) {
      return res.status(400).json({
        error: "Unsupported or unsafe file format. Only verified JPG, PNG, PDF, WebP, GIF, and TIFF archival files are permitted."
      });
    }
    const f = parsed.fields;
    const title = deps.cleanStr(f.title, 200);
    if (!title) {
      return res.status(400).json({ error: "Document title is required." });
    }
    const rawCat = deps.cleanStr(f.documentCategory || "photograph", 40);
    const documentCategory = VALID_DOCUMENT_CATEGORIES.has(rawCat) ? rawCat : "photograph";
    const mediaType = DOCUMENT_CATEGORY_TO_MEDIA_TYPE[documentCategory] || "document";
    const licenseType = deps.cleanStr(f.licenseType || "public_domain", 50);
    const rightsStatement = deps.cleanStr(f.rightsStatement, 300);
    const rightsConfirmed = f.rightsConfirmed === "true" || f.rightsConfirmed === "1" || f.rightsConfirmed === "yes";
    const sourceUrl = deps.cleanSafeUrl(f.sourceUrl);
    const rightsCheck = validateArchivalRights({
      rightsConfirmed,
      licenseType,
      rightsStatement,
      sourceUrl
    });
    if (!rightsCheck.ok) {
      return res.status(400).json({ error: rightsCheck.error });
    }
    const sha256Checksum = crypto3.createHash("sha256").update(parsed.file.buffer).digest("hex");
    const forceDuplicate = f.allowDuplicate === "true";
    if (!forceDuplicate) {
      const existingChecksum = await supabase.from("historical_media").select("record_id").eq("sha256_checksum", sha256Checksum).limit(1).maybeSingle();
      if (!existingChecksum.error && existingChecksum.data?.record_id) {
        return res.status(409).json({
          error: "An identical file (matching SHA-256 checksum) is already stored in the archive.",
          duplicateRecordId: existingChecksum.data.record_id
        });
      }
    }
    const bucket = getStorageBucketName();
    try {
      await ensurePrivateStorageBucket(supabase, bucket);
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : "Unable to prepare Supabase Cloud Storage bucket."
      });
    }
    const eventDate = deps.cleanNullableStr(f.eventDate || f.dateTaken, 60);
    const eventYear = extractYear(eventDate);
    const yearSegment = eventYear ? String(eventYear) : "undated";
    const safeOrigName = sanitizeStorageFilename(parsed.file.filename, detected.ext);
    const objectUuid = crypto3.randomUUID();
    const storagePath = `documents/${documentCategory}/${yearSegment}/${objectUuid}_${safeOrigName}`;
    const uploadRes = await supabase.storage.from(bucket).upload(storagePath, parsed.file.buffer, {
      contentType: detected.mimeType,
      cacheControl: "3600",
      upsert: false
    });
    if (uploadRes.error) {
      return res.status(502).json({
        error: `Cloud storage upload failed: ${uploadRes.error.message}`
      });
    }
    const taggedPeople = deps.cleanStrArray(f.taggedPeople, 30, 120);
    const taggedPlaces = deps.cleanStrArray(f.taggedPlaces, 30, 120);
    const taggedDates = deps.cleanStrArray(f.taggedDates, 20, 60);
    const taggedEvents = deps.cleanStrArray(f.taggedEvents, 20, 120);
    const collectionId = deps.isUuid(f.collectionId) ? f.collectionId : null;
    const repositoryId = deps.isUuid(f.repositoryId) ? f.repositoryId : null;
    const isLiving = f.isLiving === "true" || f.isLiving === "1";
    const isPrivate = f.isPrivate === "true" || f.isPrivate === "1" || isLiving;
    const isPublic = isPrivate ? false : f.isPublic !== "false";
    const allowDownload = f.allowDownload !== "false" && !isPrivate && !isLiving;
    const primaryPerson = taggedPeople[0] || title;
    const nameParts = splitNameParts(primaryPerson);
    const eventLocation = deps.cleanNullableStr(f.eventLocation, 200) || taggedPlaces[0] || null;
    const country = deps.cleanNullableStr(f.country, 100);
    const stateProvince = deps.cleanNullableStr(f.stateProvince, 100);
    const county = deps.cleanNullableStr(f.county, 100);
    const city = deps.cleanNullableStr(f.city, 100);
    const referenceCode = deps.cleanNullableStr(f.referenceCode, 140);
    const sourceTitle = deps.cleanNullableStr(f.sourceTitle, 220) || title;
    const caption = deps.cleanNullableStr(f.caption, 2e3);
    const photographerOrCreator = deps.cleanNullableStr(f.photographerOrCreator, 160);
    const dedupeHash = crypto3.createHash("sha256").update(`${documentCategory}|${title.toLowerCase()}|${sha256Checksum}`).digest("hex");
    const recordPayload = {
      collection_id: collectionId,
      repository_id: repositoryId,
      module_type: "media",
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
      created_by: user.uid
    };
    let insertedRec = await supabase.from("historical_records").insert(recordPayload).select("*").single();
    if (insertedRec.error && deps.isMissingColumnError(insertedRec.error)) {
      delete recordPayload.city;
      insertedRec = await supabase.from("historical_records").insert(recordPayload).select("*").single();
    }
    if (insertedRec.error || !insertedRec.data?.id) {
      await supabase.storage.from(bucket).remove([storagePath]);
      return res.status(500).json({ error: "Uploaded file was rolled back because record metadata failed to save." });
    }
    const recordId = String(insertedRec.data.id);
    const fullMediaPayload = {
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
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    let mediaInsert = await supabase.from("historical_media").insert(fullMediaPayload);
    if (mediaInsert.error && deps.isMissingColumnError(mediaInsert.error)) {
      mediaInsert = await supabase.from("historical_media").insert({
        record_id: recordId,
        media_type: mediaType,
        file_url: null,
        storage_path: storagePath,
        mime_type: detected.mimeType,
        photographer_or_creator: photographerOrCreator,
        date_taken: eventDate,
        caption,
        rights_statement: `${licenseType}: ${rightsStatement}`.slice(0, 240)
      });
    }
    if (mediaInsert.error) {
      await supabase.from("historical_records").delete().eq("id", recordId);
      await supabase.storage.from(bucket).remove([storagePath]);
      return res.status(500).json({ error: "Failed to save document storage metadata; upload rolled back." });
    }
    await supabase.from("source_citations").insert({
      record_id: recordId,
      collection_id: collectionId,
      repository_id: repositoryId,
      citation_text: `${sourceTitle}${eventDate ? `, ${eventDate}` : ""}${eventLocation ? `, ${eventLocation}` : ""} (${rightsStatement})`.slice(0, 500),
      source_title: sourceTitle,
      source_url: sourceUrl,
      reference_code: referenceCode,
      confidence: "primary",
      accessed_at: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      created_by: user.uid
    });
    if (collectionId) {
      const colCount = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("collection_id", collectionId);
      await supabase.from("historical_collections").update({ record_count: colCount.count ?? 0, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", collectionId);
    }
    await deps.writeAuditLog(supabase, user, "upload_archival_media", "historical_media", recordId, {
      documentCategory,
      mimeType: detected.mimeType,
      fileSizeBytes: parsed.file.buffer.length,
      storagePath,
      sha256Checksum,
      licenseType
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
      previewUrl: `/api/historical-db/media/${recordId}/file`
    });
  });
  app.get("/api/historical-db/media/:id/access", async (req, res) => {
    const supabase = deps.getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid document id." });
    const user = await deps.verifyFirebaseUser(req);
    const admin = await deps.isAdminUser(supabase, user);
    try {
      const [recRes, mediaRes] = await Promise.all([
        supabase.from("historical_records").select("*").eq("id", req.params.id).maybeSingle(),
        supabase.from("historical_media").select("*").eq("record_id", req.params.id).maybeSingle()
      ]);
      if (recRes.error || !recRes.data || mediaRes.error || !mediaRes.data) {
        return res.status(404).json({ error: "Archival document not found." });
      }
      const rec = recRes.data;
      const media = mediaRes.data;
      const redacted = redactLivingRecord(rec, admin);
      if (!admin && (!rec.is_public || rec.is_private || redacted.is_living)) {
        return res.status(403).json({ error: "Access denied for private or living-individual material." });
      }
      if (!admin && rec.collection_id) {
        const col = await supabase.from("historical_collections").select("is_public, approval_status").eq("id", rec.collection_id).maybeSingle();
        if (col.data && (!col.data.is_public || col.data.approval_status && col.data.approval_status !== "approved")) {
          return res.status(403).json({ error: "This collection has not yet been approved for member viewing." });
        }
      }
      const allowDownload = admin || media.allow_download !== false;
      const mimeType = typeof media.mime_type === "string" ? media.mime_type : "application/octet-stream";
      const origName = typeof media.original_filename === "string" ? media.original_filename : "archival-document";
      const storagePath = typeof media.storage_path === "string" ? media.storage_path : null;
      const bucket = typeof media.storage_bucket === "string" ? media.storage_bucket : getStorageBucketName();
      const externalUrl = typeof media.file_url === "string" ? deps.cleanSafeUrl(media.file_url) : null;
      let signedPreviewUrl = null;
      let signedDownloadUrl = null;
      if (storagePath) {
        const previewSigned = await supabase.storage.from(bucket).createSignedUrl(storagePath, 300);
        if (!previewSigned.error && previewSigned.data?.signedUrl) {
          signedPreviewUrl = previewSigned.data.signedUrl;
        }
        if (allowDownload) {
          const dlSigned = await supabase.storage.from(bucket).createSignedUrl(storagePath, 300, {
            download: origName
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
        isImage: mimeType.startsWith("image/"),
        isPdf: mimeType === "application/pdf",
        previewUrl: signedPreviewUrl || (storagePath ? `/api/historical-db/media/${req.params.id}/file` : externalUrl),
        downloadUrl: allowDownload ? signedDownloadUrl || (storagePath ? `/api/historical-db/media/${req.params.id}/file?download=1` : externalUrl) : null
      });
    } catch (err) {
      console.error("Media access error:", err);
      return res.status(500).json({ error: "Unable to authorize document viewing." });
    }
  });
  app.get("/api/historical-db/media/:id/file", async (req, res) => {
    const supabase = deps.getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid document id." });
    const user = await deps.verifyFirebaseUser(req);
    const admin = await deps.isAdminUser(supabase, user);
    const wantsDownload = req.query.download === "1" || req.query.download === "true";
    try {
      const [recRes, mediaRes] = await Promise.all([
        supabase.from("historical_records").select("*").eq("id", req.params.id).maybeSingle(),
        supabase.from("historical_media").select("*").eq("record_id", req.params.id).maybeSingle()
      ]);
      if (recRes.error || !recRes.data || mediaRes.error || !mediaRes.data) {
        return res.status(404).json({ error: "Archival file not found." });
      }
      const rec = recRes.data;
      const media = mediaRes.data;
      const redacted = redactLivingRecord(rec, admin);
      if (!admin && (!rec.is_public || rec.is_private || redacted.is_living)) {
        return res.status(403).json({ error: "Access denied for private or living-individual material." });
      }
      if (!admin && rec.collection_id) {
        const col = await supabase.from("historical_collections").select("is_public, approval_status").eq("id", rec.collection_id).maybeSingle();
        if (col.data && (!col.data.is_public || col.data.approval_status && col.data.approval_status !== "approved")) {
          return res.status(403).json({ error: "This collection is pending approval." });
        }
      }
      const allowDownload = admin || media.allow_download !== false;
      if (wantsDownload && !allowDownload) {
        return res.status(403).json({ error: "Downloads are disabled by the rights holder for this document." });
      }
      const storagePath = typeof media.storage_path === "string" ? media.storage_path : null;
      const bucket = typeof media.storage_bucket === "string" ? media.storage_bucket : getStorageBucketName();
      if (!storagePath) {
        const externalUrl = typeof media.file_url === "string" ? deps.cleanSafeUrl(media.file_url) : null;
        if (externalUrl) return res.redirect(externalUrl);
        return res.status(404).json({ error: "No stored file associated with this record." });
      }
      const downloaded = await supabase.storage.from(bucket).download(storagePath);
      if (downloaded.error || !downloaded.data) {
        return res.status(404).json({ error: "Cloud storage object could not be retrieved." });
      }
      const arrBuf = await downloaded.data.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      const mimeType = typeof media.mime_type === "string" ? media.mime_type : "application/octet-stream";
      const origName = sanitizeStorageFilename(
        typeof media.original_filename === "string" ? media.original_filename : "archival-document",
        "bin"
      );
      res.setHeader("Content-Type", mimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=300");
      res.setHeader(
        "Content-Disposition",
        `${wantsDownload ? "attachment" : "inline"}; filename="${origName}"`
      );
      return res.send(buf);
    } catch (err) {
      console.error("Stream file error:", err);
      return res.status(500).json({ error: "Failed to stream archival file." });
    }
  });
  app.patch("/api/historical-db/media/:id", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid document id." });
    const { supabase, user } = ctx;
    const recordId = req.params.id;
    const { data: existingRec } = await supabase.from("historical_records").select("id, collection_id").eq("id", recordId).maybeSingle();
    if (!existingRec) {
      return res.status(404).json({ error: "Document record not found." });
    }
    const title = typeof req.body?.title === "string" ? deps.cleanStr(req.body.title, 200) : "";
    const rawCat = typeof req.body?.documentCategory === "string" ? deps.cleanStr(req.body.documentCategory, 40) : null;
    const documentCategory = rawCat && VALID_DOCUMENT_CATEGORIES.has(rawCat) ? rawCat : null;
    const licenseType = typeof req.body?.licenseType === "string" ? deps.cleanStr(req.body.licenseType, 50) : null;
    const rightsStatement = typeof req.body?.rightsStatement === "string" ? deps.cleanStr(req.body.rightsStatement, 300) : null;
    const sourceUrl = req.body?.sourceUrl !== void 0 ? deps.cleanSafeUrl(req.body.sourceUrl) : void 0;
    if (req.body?.rightsConfirmed === false) {
      return res.status(400).json({ error: "Authorized rights confirmation cannot be revoked without removing the material." });
    }
    if (licenseType && !VALID_LICENSE_TYPES.has(licenseType)) {
      return res.status(400).json({ error: "Invalid license type." });
    }
    if (sourceUrl) {
      try {
        const host = new URL(sourceUrl).hostname.toLowerCase();
        if (RESTRICTED_COPYRIGHT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) {
          return res.status(400).json({ error: `Restricted source domain (${host}) is not permitted.` });
        }
      } catch {
        return res.status(400).json({ error: "Invalid source URL." });
      }
    }
    const recPatch = { updated_at: (/* @__PURE__ */ new Date()).toISOString() };
    const mediaPatch = { updated_at: (/* @__PURE__ */ new Date()).toISOString() };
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
      mediaPatch.media_type = DOCUMENT_CATEGORY_TO_MEDIA_TYPE[documentCategory] || "document";
    }
    if (req.body?.eventDate !== void 0) {
      const ed = deps.cleanNullableStr(req.body.eventDate, 60);
      recPatch.event_date = ed;
      recPatch.event_year = extractYear(ed);
      mediaPatch.date_taken = ed;
    }
    if (req.body?.eventLocation !== void 0) recPatch.event_location = deps.cleanNullableStr(req.body.eventLocation, 200);
    if (req.body?.country !== void 0) recPatch.country = deps.cleanNullableStr(req.body.country, 100);
    if (req.body?.stateProvince !== void 0) recPatch.state_province = deps.cleanNullableStr(req.body.stateProvince, 100);
    if (req.body?.county !== void 0) recPatch.county = deps.cleanNullableStr(req.body.county, 100);
    if (req.body?.city !== void 0) recPatch.city = deps.cleanNullableStr(req.body.city, 100);
    if (req.body?.sourceTitle !== void 0) recPatch.source_title = deps.cleanNullableStr(req.body.sourceTitle, 220);
    if (sourceUrl !== void 0) recPatch.source_url = sourceUrl;
    if (req.body?.referenceCode !== void 0) recPatch.reference_code = deps.cleanNullableStr(req.body.referenceCode, 140);
    if (req.body?.caption !== void 0) {
      const cap = deps.cleanNullableStr(req.body.caption, 2e3);
      recPatch.transcript = cap;
      mediaPatch.caption = cap;
    }
    if (req.body?.photographerOrCreator !== void 0) {
      mediaPatch.photographer_or_creator = deps.cleanNullableStr(req.body.photographerOrCreator, 160);
    }
    if (licenseType) mediaPatch.license_type = licenseType;
    if (rightsStatement !== null) mediaPatch.rights_statement = rightsStatement;
    if (licenseType || rightsStatement !== null) {
      recPatch.license_note = `${licenseType || ""} ${rightsStatement || ""}`.trim().slice(0, 300) || null;
    }
    if (typeof req.body?.allowDownload === "boolean") mediaPatch.allow_download = req.body.allowDownload;
    if (typeof req.body?.isLiving === "boolean") recPatch.is_living = req.body.isLiving;
    if (typeof req.body?.isPrivate === "boolean") recPatch.is_private = req.body.isPrivate;
    if (typeof req.body?.isPublic === "boolean") recPatch.is_public = req.body.isPublic;
    const newColId = req.body?.collectionId === "" ? null : deps.isUuid(req.body?.collectionId) ? req.body.collectionId : void 0;
    if (newColId !== void 0) recPatch.collection_id = newColId;
    const newRepoId = req.body?.repositoryId === "" ? null : deps.isUuid(req.body?.repositoryId) ? req.body.repositoryId : void 0;
    if (newRepoId !== void 0) recPatch.repository_id = newRepoId;
    if (req.body?.taggedPeople !== void 0) {
      const tp = deps.cleanStrArray(req.body.taggedPeople, 30, 120);
      mediaPatch.tagged_people = tp;
      recPatch.related_names = tp;
    }
    if (req.body?.taggedPlaces !== void 0) mediaPatch.tagged_places = deps.cleanStrArray(req.body.taggedPlaces, 30, 120);
    if (req.body?.taggedDates !== void 0) mediaPatch.tagged_dates = deps.cleanStrArray(req.body.taggedDates, 20, 60);
    if (req.body?.taggedEvents !== void 0) mediaPatch.tagged_events = deps.cleanStrArray(req.body.taggedEvents, 20, 120);
    let recUpd = await supabase.from("historical_records").update(recPatch).eq("id", recordId);
    if (recUpd.error && deps.isMissingColumnError(recUpd.error)) {
      delete recPatch.city;
      recUpd = await supabase.from("historical_records").update(recPatch).eq("id", recordId);
    }
    if (recUpd.error) return res.status(500).json({ error: "Failed to update record metadata." });
    const mediaUpd = await supabase.from("historical_media").update(mediaPatch).eq("record_id", recordId);
    if (mediaUpd.error) return res.status(500).json({ error: "Failed to update media tags or permissions." });
    const colIdsToSync = /* @__PURE__ */ new Set();
    if (existingRec.collection_id) colIdsToSync.add(String(existingRec.collection_id));
    if (typeof newColId === "string") colIdsToSync.add(newColId);
    for (const cid of colIdsToSync) {
      const cRes = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("collection_id", cid);
      await supabase.from("historical_collections").update({ record_count: cRes.count ?? 0, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", cid);
    }
    await deps.writeAuditLog(supabase, user, "update_archival_media", "historical_media", recordId, {
      fieldsUpdated: Object.keys(mediaPatch)
    });
    return res.json({ ok: true, recordId });
  });
  app.delete("/api/historical-db/media/:id", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    if (!deps.isUuid(req.params.id)) return res.status(400).json({ error: "Invalid document id." });
    const { supabase, user } = ctx;
    const recordId = req.params.id;
    const reason = deps.cleanStr(req.query.reason || req.body?.reason, 300) || "Removed by administrator";
    const [recRes, mediaRes] = await Promise.all([
      supabase.from("historical_records").select("id, collection_id, full_name").eq("id", recordId).maybeSingle(),
      supabase.from("historical_media").select("storage_bucket, storage_path, original_filename").eq("record_id", recordId).maybeSingle()
    ]);
    if (!recRes.data) {
      return res.status(404).json({ error: "Archival material not found." });
    }
    const storagePath = mediaRes.data?.storage_path;
    const bucket = mediaRes.data?.storage_bucket || getStorageBucketName();
    if (storagePath) {
      const rmRes = await supabase.storage.from(bucket).remove([storagePath]);
      if (rmRes.error) {
        return res.status(502).json({
          error: `Could not delete cloud storage object (${rmRes.error.message}). Record preserved for consistency.`
        });
      }
    }
    const { error: delErr } = await supabase.from("historical_records").delete().eq("id", recordId);
    if (delErr) {
      return res.status(500).json({ error: "Failed to remove database record after storage cleanup." });
    }
    if (recRes.data.collection_id) {
      const cRes = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("collection_id", recRes.data.collection_id);
      await supabase.from("historical_collections").update({ record_count: cRes.count ?? 0, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", recRes.data.collection_id);
    }
    await deps.writeAuditLog(supabase, user, "remove_archival_media", "historical_media", recordId, {
      title: recRes.data.full_name,
      storagePath: storagePath || null,
      reason
    });
    return res.json({ ok: true, removedRecordId: recordId });
  });
}

// server/internationalRoutes.ts
import net2 from "node:net";
var BLOCKED_PROPRIETARY_DOMAINS2 = [
  "ancestry.com",
  "myheritage.com",
  "familysearch.org",
  "findmypast.com",
  "newspapers.com",
  "fold3.com"
];
function inferWorldRegionFromText(country, region, providerKey) {
  const key = (providerKey || "").toLowerCase();
  if (key === "uk_national_archives") return "uk_ireland";
  if (key === "trove_australia" || key === "digitalnz") return "australia_new_zealand";
  if (key === "nara_catalog" || key === "dpla_archive" || key === "chronicling_america" || key === "loc_collections") {
    return "us_territories";
  }
  const combined = `${country || ""} ${region || ""}`.toLowerCase();
  if (combined.includes("canada")) return "canada";
  if (combined.includes("united kingdom") || combined.includes("ireland") || combined.includes("scotland") || combined.includes("wales") || combined.includes("england")) {
    return "uk_ireland";
  }
  if (combined.includes("caribbean") || combined.includes("jamaica") || combined.includes("barbados") || combined.includes("cuba") || combined.includes("haiti")) {
    return "caribbean";
  }
  if (combined.includes("mexico") || combined.includes("brazil") || combined.includes("argentina") || combined.includes("peru") || combined.includes("chile") || combined.includes("south america") || combined.includes("central")) {
    return "central_south_america";
  }
  if (combined.includes("africa") || combined.includes("egypt") || combined.includes("nigeria") || combined.includes("ghana") || combined.includes("kenya")) {
    return "africa";
  }
  if (combined.includes("israel") || combined.includes("qatar") || combined.includes("turkey") || combined.includes("middle east") || combined.includes("iran") || combined.includes("iraq") || combined.includes("lebanon") || combined.includes("syria")) {
    return "middle_east";
  }
  if (combined.includes("india") || combined.includes("japan") || combined.includes("singapore") || combined.includes("china") || combined.includes("korea") || combined.includes("asia") || combined.includes("philippines")) {
    return "asia";
  }
  if (combined.includes("australia") || combined.includes("new zealand") || combined.includes("oceania")) {
    return "australia_new_zealand";
  }
  if (combined.includes("united states") || combined.includes("puerto rico")) {
    return "us_territories";
  }
  return "europe";
}
var BASELINE_WORLDWIDE_CATALOG = [
  {
    providerKey: "us_bureau_land_mgmt",
    displayName: "U.S. BLM General Land Office Records",
    baseUrl: "https://glorecords.blm.gov",
    documentationUrl: "https://glorecords.blm.gov/reference/default.aspx",
    country: "United States",
    regionLabel: "United States and territories",
    worldRegion: "us_territories",
    institutionType: "government_archive",
    recordCategories: ["land_property", "military"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "U.S. federal public land patent and military bounty warrant indexes (Public Domain).",
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ["English"],
    historicalTerritories: ["Louisiana Purchase", "Northwest Territory", "Public Land States"],
    calendarSystems: ["gregorian"],
    notes: "Homestead patents, cash entry sales, military bounty land warrants, and survey plats."
  },
  {
    providerKey: "library_archives_canada",
    displayName: "Library and Archives Canada (LAC)",
    baseUrl: "https://www.bac-lac.gc.ca",
    documentationUrl: "https://www.bac-lac.gc.ca/eng/discover/Pages/discover.aspx",
    country: "Canada",
    regionLabel: "Canada",
    worldRegion: "canada",
    institutionType: "national_archive",
    recordCategories: ["census_population", "military", "immigration_passenger", "land_property"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Government of Canada Open Government Licence \u2014 public census and CEF military indexes.",
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ["English", "French"],
    historicalTerritories: ["Upper Canada", "Lower Canada", "Dominion of Canada", "Newfoundland", "Rupert's Land", "Acadia"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Canadian federal censuses (1825\u20131931), CEF WWI service files, Home Children, and passenger lists."
  },
  {
    providerKey: "canadiana_crkn",
    displayName: "Canadiana \u2014 Early Canadiana Online",
    baseUrl: "https://www.canadiana.ca",
    documentationUrl: "https://www.canadiana.ca/about",
    country: "Canada",
    regionLabel: "Canada",
    worldRegion: "canada",
    institutionType: "historical_society",
    recordCategories: ["newspapers_obituaries", "church_religious", "vital_records"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Canadian Research Knowledge Network open-access heritage periodicals and parish directories.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "French"],
    historicalTerritories: ["New France", "Province of Canada", "Maritimes"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Historical newspapers, diocesan yearbooks, city directories, and local Canadian histories."
  },
  {
    providerKey: "national_archives_ireland",
    displayName: "National Archives of Ireland (1901/1911 Census & Tithes)",
    baseUrl: "https://www.census.nationalarchives.ie",
    documentationUrl: "https://www.census.nationalarchives.ie/about/",
    country: "Ireland",
    regionLabel: "United Kingdom and Ireland",
    worldRegion: "uk_ireland",
    institutionType: "national_archive",
    recordCategories: ["census_population", "probate_wills", "land_property"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Free public access provided by the National Archives of Ireland.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "Irish", "Latin"],
    historicalTerritories: ["Kingdom of Ireland", "Irish Free State", "Ulster", "Munster", "Leinster", "Connacht"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Complete 1901 & 1911 Ireland censuses, surviving 1821\u20131851 census fragments, and Tithe Applotment Books."
  },
  {
    providerKey: "scottish_national_records",
    displayName: "National Records of Scotland (NRS Guides & Catalog)",
    baseUrl: "https://www.nrscotland.gov.uk",
    documentationUrl: "https://www.nrscotland.gov.uk/research",
    country: "Scotland",
    regionLabel: "United Kingdom and Ireland",
    worldRegion: "uk_ireland",
    institutionType: "government_archive",
    recordCategories: ["vital_records", "census_population", "probate_wills", "church_religious"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Crown Copyright Open Government Licence guides and open catalog indexes.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "Scots", "Scottish Gaelic", "Latin"],
    historicalTerritories: ["Kingdom of Scotland", "Highlands & Islands"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Statutory registers guide, Old Parish Registers, sasines land deeds, and Scottish commissary testaments."
  },
  {
    providerKey: "bundesarchiv_germany",
    displayName: "German Federal Archives (Bundesarchiv / Invenio)",
    baseUrl: "https://invenio.bundesarchiv.de",
    documentationUrl: "https://www.bundesarchiv.de/en/",
    country: "Germany",
    regionLabel: "Europe",
    worldRegion: "europe",
    institutionType: "national_archive",
    recordCategories: ["military", "immigration_passenger", "international_archives"],
    accessMethod: "government_api",
    authEnvVar: null,
    termsAndLicensing: "Bundesarchiv open archival finding aids under statutory public access terms.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["German", "Latin"],
    historicalTerritories: ["Prussia", "Kingdom of Prussia", "Bavaria", "W\xFCrttemberg", "Pomerania", "Silesia", "Alsace-Lorraine"],
    calendarSystems: ["gregorian", "julian_os", "french_republican"],
    notes: "German federal civil, military, emigration, and historical Prussian/Imperial inventories."
  },
  {
    providerKey: "archives_nationales_fr",
    displayName: "Archives nationales de France & Gallica (BnF)",
    baseUrl: "https://gallica.bnf.fr",
    documentationUrl: "https://api.bnf.fr/",
    country: "France",
    regionLabel: "Europe",
    worldRegion: "europe",
    institutionType: "national_archive",
    recordCategories: ["vital_records", "newspapers_obituaries", "land_property", "military"],
    accessMethod: "public_api",
    authEnvVar: null,
    termsAndLicensing: "BnF Gallica Open Licence / French public archival open data.",
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ["French", "Latin"],
    historicalTerritories: ["Kingdom of France", "First Republic", "Alsace-Lorraine"],
    calendarSystems: ["gregorian", "french_republican", "julian_os"],
    notes: "Departmental etat civil finding aids, French Republican Era records (1792\u20131805), and Gallica digitized press."
  },
  {
    providerKey: "nationaal_archief_nl",
    displayName: "Nationaal Archief Netherlands (Open Archives)",
    baseUrl: "https://www.nationaalarchief.nl",
    documentationUrl: "https://www.nationaalarchief.nl/onderzoeken/open-data",
    country: "Netherlands",
    regionLabel: "Europe",
    worldRegion: "europe",
    institutionType: "national_archive",
    recordCategories: ["vital_records", "immigration_passenger", "land_property"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "CC0 / Open Data Dutch National Archives civil and VOC/colonial passenger registers.",
    supportsPagination: false,
    supportsBulkDownload: true,
    languages: ["Dutch", "Latin", "French"],
    historicalTerritories: ["Dutch Republic", "Batavian Republic", "Netherlands"],
    calendarSystems: ["gregorian", "julian_os", "french_republican"],
    notes: "Dutch civil registration (Burgerlijke Stand), VOC ship muster rolls, and migration registers."
  },
  {
    providerKey: "poland_szukaj_archiwach",
    displayName: "Polish State Archives (Szukaj w Archiwach)",
    baseUrl: "https://www.szukajwarchiwach.gov.pl",
    documentationUrl: "https://www.szukajwarchiwach.gov.pl/en/strona_glowna",
    country: "Poland",
    regionLabel: "Europe",
    worldRegion: "europe",
    institutionType: "national_archive",
    recordCategories: ["vital_records", "church_religious", "census_population", "land_property"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Public domain scans from Polish State Archives (NDAP).",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["Polish", "German", "Russian", "Latin"],
    historicalTerritories: ["Galicia", "Congress Poland", "Prussia", "Silesia", "Pomerania"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Catholic, Lutheran, civil, and Jewish metrical books across Polish, Prussian, Austrian, and Russian partitions."
  },
  {
    providerKey: "bl_endangered_archives",
    displayName: "British Library Endangered Archives Programme (Africa)",
    baseUrl: "https://eap.bl.uk",
    documentationUrl: "https://eap.bl.uk/search",
    country: "Nigeria",
    regionLabel: "Africa",
    worldRegion: "africa",
    institutionType: "open_collection",
    recordCategories: ["church_religious", "vital_records", "land_property", "international_archives"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Open scholarly archival access courtesy of the British Library EAP.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "French", "Arabic", "Amharic", "Swahili", "Portuguese"],
    historicalTerritories: ["Gold Coast", "Cape Colony", "Sierra Leone", "French West Africa"],
    calendarSystems: ["gregorian", "islamic_hijri", "julian_os"],
    notes: "Digitized parish registers, manumission deeds, Arabic manuscripts, and colonial civil lists across Africa."
  },
  {
    providerKey: "south_africa_naairs",
    displayName: "National Archives of South Africa (NAAIRS)",
    baseUrl: "https://www.nationalarchives.gov.za",
    documentationUrl: "https://www.nationalarchives.gov.za/",
    country: "South Africa",
    regionLabel: "Africa",
    worldRegion: "africa",
    institutionType: "government_archive",
    recordCategories: ["probate_wills", "land_property", "vital_records", "immigration_passenger"],
    accessMethod: "government_api",
    authEnvVar: null,
    termsAndLicensing: "Department of Sport, Arts & Culture public archival catalog indexes.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "Afrikaans", "Dutch"],
    historicalTerritories: ["Cape Colony", "Natal Colony", "Orange Free State", "Transvaal"],
    calendarSystems: ["gregorian"],
    notes: "Estate death notices, probate wills, land grants, magistrate courts, and passenger arrivals."
  },
  {
    providerKey: "dloc_caribbean",
    displayName: "Digital Library of the Caribbean (dLOC)",
    baseUrl: "https://www.dloc.com",
    documentationUrl: "https://www.dloc.com/about",
    country: "Barbados",
    regionLabel: "Caribbean",
    worldRegion: "caribbean",
    institutionType: "public_library",
    recordCategories: ["newspapers_obituaries", "historical_photographs", "vital_records", "international_archives"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Open-access partner consortium of Caribbean national libraries and historical archives.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "Spanish", "French", "Dutch", "Haitian Creole"],
    historicalTerritories: ["British West Indies", "French West Indies", "Spanish Caribbean", "Danish West Indies"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Historical Caribbean newspapers, official gazettes, ecclesiastical histories, and family archive collections."
  },
  {
    providerKey: "national_library_jamaica",
    displayName: "National Library of Jamaica Digital Archive",
    baseUrl: "https://nljdigital.nlj.gov.jm",
    documentationUrl: "https://nlj.gov.jm/",
    country: "Jamaica",
    regionLabel: "Caribbean",
    worldRegion: "caribbean",
    institutionType: "public_library",
    recordCategories: ["historical_photographs", "newspapers_obituaries", "land_property"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "National Library of Jamaica public heritage repository.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English"],
    historicalTerritories: ["Colony of Jamaica", "British West Indies"],
    calendarSystems: ["gregorian", "julian_os"],
    notes: "Parish historical maps, newspaper cuttings, plantation estate plans, and biographical vertical files."
  },
  {
    providerKey: "agn_mexico_latam",
    displayName: "Archivo General de la Naci\xF3n (M\xE9xico)",
    baseUrl: "https://www.gob.mx/agn",
    documentationUrl: "https://www.gob.mx/agn",
    country: "Mexico",
    regionLabel: "Central and South America",
    worldRegion: "central_south_america",
    institutionType: "national_archive",
    recordCategories: ["church_religious", "land_property", "immigration_passenger", "vital_records"],
    accessMethod: "government_api",
    authEnvVar: null,
    termsAndLicensing: "Public cultural patrimony access via AGN M\xE9xico.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["Spanish", "Latin"],
    historicalTerritories: ["New Spain", "Captaincy General of Guatemala"],
    calendarSystems: ["gregorian"],
    notes: "Colonial parish and notary books, land titles, migration cards, and passenger registers."
  },
  {
    providerKey: "hem_biblioteca_brazil",
    displayName: "Biblioteca Nacional Digital (Brasil \u2014 Hemeroteca)",
    baseUrl: "https://memoria.bn.gov.br",
    documentationUrl: "https://bndigital.bn.gov.br/",
    country: "Brazil",
    regionLabel: "Central and South America",
    worldRegion: "central_south_america",
    institutionType: "public_library",
    recordCategories: ["newspapers_obituaries", "historical_photographs", "immigration_passenger"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Funda\xE7\xE3o Biblioteca Nacional open cultural heritage domain.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["Portuguese", "Italian", "German", "Spanish"],
    historicalTerritories: ["Empire of Brazil", "Colonial Brazil"],
    calendarSystems: ["gregorian"],
    notes: "19th\u201320th century Brazilian newspapers, naturalization lists, and ship arrival notices."
  },
  {
    providerKey: "abhilekha_patal_india",
    displayName: "National Archives of India (Abhilekha Patal)",
    baseUrl: "https://www.abhilekh-patal.in",
    documentationUrl: "https://www.abhilekh-patal.in/",
    country: "India",
    regionLabel: "Asia",
    worldRegion: "asia",
    institutionType: "national_archive",
    recordCategories: ["military", "immigration_passenger", "land_property", "census_population"],
    accessMethod: "government_api",
    authEnvVar: null,
    termsAndLicensing: "Government of India open archival portal.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "Hindi", "Urdu", "Bengali", "Tamil"],
    historicalTerritories: ["British India", "Bengal Presidency", "Madras Presidency", "Bombay Presidency"],
    calendarSystems: ["gregorian", "islamic_hijri"],
    notes: "Pre-1947 public files, Indian Army records, indentured migration rolls, and presidency records."
  },
  {
    providerKey: "jacar_japan",
    displayName: "Japan Center for Asian Historical Records (JACAR)",
    baseUrl: "https://www.jacar.go.jp/english/",
    documentationUrl: "https://www.jacar.archives.go.jp/das/meta-en/default",
    country: "Japan",
    regionLabel: "Asia",
    worldRegion: "asia",
    institutionType: "national_archive",
    recordCategories: ["military", "immigration_passenger", "international_archives"],
    accessMethod: "government_api",
    authEnvVar: null,
    termsAndLicensing: "National Archives of Japan public digital repository.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["Japanese", "English"],
    historicalTerritories: ["Empire of Japan", "Formosa"],
    calendarSystems: ["japanese_era", "gregorian"],
    notes: "Meiji, Taish\u014D, and Sh\u014Dwa diplomatic, passenger passport, and military registry indexes."
  },
  {
    providerKey: "national_archives_singapore",
    displayName: "National Archives of Singapore (NAS)",
    baseUrl: "https://www.nas.gov.sg/archivesonline/",
    documentationUrl: "https://www.nas.gov.sg/",
    country: "Singapore",
    regionLabel: "Asia",
    worldRegion: "asia",
    institutionType: "national_archive",
    recordCategories: ["historical_photographs", "vital_records", "land_property", "newspapers_obituaries"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "National Library Board Singapore open heritage terms.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English", "Chinese", "Malay", "Tamil"],
    historicalTerritories: ["Straits Settlements"],
    calendarSystems: ["gregorian"],
    notes: "Straits Settlements registers, land maps, oral histories, and historic merchant records."
  },
  {
    providerKey: "israel_state_archives",
    displayName: "Israel State Archives",
    baseUrl: "https://www.archives.gov.il/en/",
    documentationUrl: "https://www.archives.gov.il/en/",
    country: "Israel",
    regionLabel: "Middle East",
    worldRegion: "middle_east",
    institutionType: "national_archive",
    recordCategories: ["immigration_passenger", "census_population", "land_property", "vital_records"],
    accessMethod: "government_api",
    authEnvVar: null,
    termsAndLicensing: "Government open digital archive (pre-state Ottoman, Mandate, and early immigration files).",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["Hebrew", "Arabic", "English", "Turkish", "German"],
    historicalTerritories: ["Mandatory Palestine", "Ottoman Syria", "Ottoman Empire"],
    calendarSystems: ["hebrew", "gregorian", "islamic_hijri"],
    notes: "Ottoman N\xFCfus population registers, Mandate census context, ship manifests, and citizenship files."
  },
  {
    providerKey: "qatar_digital_library",
    displayName: "Qatar Digital Library (QDL / Gulf Archives)",
    baseUrl: "https://www.qdl.qa/en",
    documentationUrl: "https://www.qdl.qa/en/open-data",
    country: "Qatar",
    regionLabel: "Middle East",
    worldRegion: "middle_east",
    institutionType: "public_library",
    recordCategories: ["international_archives", "land_property", "historical_photographs"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Open Government Licence / QDL bilingual English-Arabic open digital archive.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["Arabic", "English", "Persian"],
    historicalTerritories: ["Persian Gulf Residencies", "Ottoman Empire"],
    calendarSystems: ["islamic_hijri", "gregorian"],
    notes: "Historical Gulf correspondence, census estimates, trade records, and Arabic manuscripts with Dual Hijri/Gregorian dating."
  },
  {
    providerKey: "national_archives_australia",
    displayName: "National Archives of Australia (RecordSearch)",
    baseUrl: "https://recordsearch.naa.gov.au",
    documentationUrl: "https://www.naa.gov.au/",
    country: "Australia",
    regionLabel: "Australia and New Zealand",
    worldRegion: "australia_new_zealand",
    institutionType: "national_archive",
    recordCategories: ["military", "immigration_passenger", "land_property"],
    accessMethod: "open_dataset",
    authEnvVar: null,
    termsAndLicensing: "Commonwealth of Australia CC-BY public archival metadata.",
    supportsPagination: false,
    supportsBulkDownload: false,
    languages: ["English"],
    historicalTerritories: ["New South Wales Colony", "Victoria Colony", "Van Diemen's Land"],
    calendarSystems: ["gregorian"],
    notes: "WWI/WWII service dossiers, post-war migrant selection files, naturalization certificates, and passenger arrivals."
  }
];
function validateExternalArchiveUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { ok: false, error: "Archive URL is required." };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a valid URL starting with https://." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "Only secure https:// archive URLs are allowed." };
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || net2.isIP(host) !== 0) {
    return { ok: false, error: "Internal hostnames and direct IP addresses are blocked." };
  }
  for (const blocked of BLOCKED_PROPRIETARY_DOMAINS2) {
    if (host === blocked || host.endsWith(`.${blocked}`)) {
      return { ok: false, error: `Proprietary paywalled domain (${blocked}) cannot be added without authorization.` };
    }
  }
  return { ok: true, url: parsed };
}
function buildCombinedCatalog(dbRows) {
  const byKey = /* @__PURE__ */ new Map();
  const defaultInstType = (providerKey, accessMethod) => {
    if (providerKey.includes("loc_") || providerKey === "chronicling_america" || providerKey === "dpla_archive" || providerKey === "open_library") {
      return "public_library";
    }
    if (providerKey.includes("national_archives") || providerKey === "nara_catalog" || providerKey === "digitalnz" || providerKey === "trove_australia") {
      return "national_archive";
    }
    if (accessMethod === "government_api") return "government_archive";
    return "open_collection";
  };
  for (const c of CANONICAL_SOURCES) {
    const wr = inferWorldRegionFromText(c.country, c.region, c.providerKey);
    const regDef = WORLD_REGIONS.find((r) => r.id === wr);
    byKey.set(c.providerKey, {
      providerKey: c.providerKey,
      displayName: c.displayName,
      baseUrl: c.baseUrl,
      documentationUrl: c.documentationUrl,
      country: c.country,
      regionLabel: regDef?.label || c.region,
      worldRegion: wr,
      institutionType: defaultInstType(c.providerKey, c.accessMethod),
      recordCategories: c.recordCategories,
      accessMethod: c.accessMethod,
      authEnvVar: c.authEnvVar,
      hasApiKey: c.authEnvVar ? Boolean((process.env[c.authEnvVar] || "").trim()) : true,
      enabled: true,
      connectionStatus: c.authEnvVar && !(process.env[c.authEnvVar] || "").trim() ? c.requiresApproval ? "requires_approval" : "requires_key" : "connected",
      lastSyncedAt: null,
      lastStatus: null,
      recordsImported: 0,
      termsAndLicensing: c.termsAndLicensing,
      supportsPagination: c.supportsPagination,
      supportsBulkDownload: c.supportsBulkDownload,
      supportsLiveConnector: true,
      languages: regDef?.languages.slice(0, 4) || ["English"],
      historicalTerritories: regDef?.historicalTerritories.slice(0, 4) || [],
      calendarSystems: regDef?.calendars || ["gregorian"],
      isCustom: false,
      connectionNotes: null,
      notes: c.notes
    });
  }
  for (const b of BASELINE_WORLDWIDE_CATALOG) {
    if (byKey.has(b.providerKey)) continue;
    byKey.set(b.providerKey, {
      ...b,
      hasApiKey: b.authEnvVar ? Boolean((process.env[b.authEnvVar] || "").trim()) : true,
      enabled: true,
      connectionStatus: b.authEnvVar && !(process.env[b.authEnvVar] || "").trim() ? "requires_key" : "connected",
      lastSyncedAt: null,
      lastStatus: null,
      recordsImported: 0,
      supportsLiveConnector: false,
      isCustom: false,
      connectionNotes: null
    });
  }
  for (const row of dbRows) {
    const providerKey = String(row.provider_key || "");
    if (!providerKey) continue;
    const existing = byKey.get(providerKey);
    const authEnvVar = typeof row.auth_env_var === "string" && row.auth_env_var.trim() ? row.auth_env_var.trim() : existing?.authEnvVar || null;
    const hasApiKey = authEnvVar ? Boolean((process.env[authEnvVar] || "").trim()) : true;
    const enabled = row.enabled !== false;
    let connectionStatus = "connected";
    if (!enabled) connectionStatus = "disabled";
    else if (authEnvVar && !hasApiKey) connectionStatus = existing?.connectionStatus === "requires_approval" ? "requires_approval" : "requires_key";
    else if (row.connection_status === "error") connectionStatus = "error";
    const rawWr = typeof row.world_region === "string" ? row.world_region : "";
    const wr = VALID_WORLD_REGION_SET.has(rawWr) ? rawWr : existing?.worldRegion || inferWorldRegionFromText(
      typeof row.country === "string" ? row.country : null,
      typeof row.region === "string" ? row.region : null,
      providerKey
    );
    const regDef = WORLD_REGIONS.find((r) => r.id === wr);
    const rawInst = typeof row.institution_type === "string" ? row.institution_type : "";
    const institutionType = VALID_INSTITUTION_TYPES.has(rawInst) ? rawInst : existing?.institutionType || defaultInstType(providerKey, String(row.access_method || "open_dataset"));
    byKey.set(providerKey, {
      providerKey,
      displayName: String(row.display_name || existing?.displayName || providerKey),
      baseUrl: String(row.base_url || existing?.baseUrl || ""),
      documentationUrl: String(row.documentation_url || existing?.documentationUrl || row.base_url || ""),
      country: String(row.country || existing?.country || "International"),
      regionLabel: regDef?.label || String(row.region || existing?.regionLabel || "Global"),
      worldRegion: wr,
      institutionType,
      recordCategories: Array.isArray(row.record_categories) && row.record_categories.length > 0 ? row.record_categories : existing?.recordCategories || ["international_archives"],
      accessMethod: String(row.access_method || existing?.accessMethod || "open_dataset"),
      authEnvVar,
      hasApiKey,
      enabled,
      connectionStatus,
      lastSyncedAt: row.last_synced_at || null,
      lastStatus: row.last_status || null,
      recordsImported: Number(row.records_imported ?? existing?.recordsImported ?? 0),
      termsAndLicensing: String(row.terms_and_licensing || existing?.termsAndLicensing || "Public / Authorized Archive"),
      supportsPagination: Boolean(row.supports_pagination ?? existing?.supportsPagination ?? false),
      supportsBulkDownload: Boolean(row.supports_bulk_download ?? existing?.supportsBulkDownload ?? false),
      supportsLiveConnector: existing?.supportsLiveConnector ?? false,
      languages: Array.isArray(row.languages) && row.languages.length > 0 ? row.languages : existing?.languages || regDef?.languages.slice(0, 4) || ["English"],
      historicalTerritories: Array.isArray(row.historical_territories) && row.historical_territories.length > 0 ? row.historical_territories : existing?.historicalTerritories || [],
      calendarSystems: Array.isArray(row.calendar_systems) && row.calendar_systems.length > 0 ? row.calendar_systems : existing?.calendarSystems || ["gregorian"],
      isCustom: Boolean(row.is_custom ?? !existing),
      connectionNotes: typeof row.connection_notes === "string" ? row.connection_notes : null,
      notes: String(row.notes || existing?.notes || "")
    });
  }
  return Array.from(byKey.values());
}
function registerInternationalRoutes(app, deps) {
  app.get("/api/historical-db/international/overview", async (req, res) => {
    const supabase = deps.getSupabaseClient();
    const user = supabase ? await deps.verifyFirebaseUser(req) : null;
    const admin = supabase ? await deps.isAdminUser(supabase, user) : false;
    let integrationsRows = [];
    let visibleRecords = [];
    let schemaReady = false;
    let totalIndexedRecords = 0;
    if (supabase) {
      try {
        const [intRes, colRes] = await Promise.all([
          supabase.from("api_integrations").select("*").limit(500),
          supabase.from("historical_collections").select("id, is_public, approval_status").limit(500)
        ]);
        if (!intRes.error && Array.isArray(intRes.data)) {
          integrationsRows = intRes.data;
          schemaReady = true;
        }
        const hiddenSet = /* @__PURE__ */ new Set();
        if (!admin && Array.isArray(colRes.data)) {
          for (const c of colRes.data) {
            if (!c.is_public || c.approval_status && c.approval_status !== "approved") {
              hiddenSet.add(c.id);
            }
          }
        }
        let recQuery = supabase.from("historical_records").select("id, country, modern_country, world_region, historical_jurisdiction, original_language, calendar_system, collection_id, source_provider_key", { count: "exact" }).limit(5e3);
        if (!admin) recQuery = recQuery.eq("is_public", true).eq("is_private", false);
        let recRes = await recQuery;
        if (recRes.error && deps.isMissingColumnError(recRes.error)) {
          let fallbackQuery = supabase.from("historical_records").select("id, country, collection_id, source_provider_key", { count: "exact" }).limit(5e3);
          if (!admin) fallbackQuery = fallbackQuery.eq("is_public", true).eq("is_private", false);
          recRes = await fallbackQuery;
        }
        if (!recRes.error && Array.isArray(recRes.data)) {
          schemaReady = true;
          const rawList = recRes.data;
          visibleRecords = rawList.filter((r) => {
            if (admin || hiddenSet.size === 0 || !r.collection_id) return true;
            return !hiddenSet.has(String(r.collection_id));
          });
          totalIndexedRecords = typeof recRes.count === "number" && admin ? recRes.count : visibleRecords.length;
        }
      } catch {
      }
    }
    const regionCounts = /* @__PURE__ */ new Map();
    const countryCounts = /* @__PURE__ */ new Map();
    const jurisdictionCounts = /* @__PURE__ */ new Map();
    const languageCounts = /* @__PURE__ */ new Map();
    const calendarCounts = /* @__PURE__ */ new Map();
    const providerLiveCounts = /* @__PURE__ */ new Map();
    for (const r of visibleRecords) {
      const resolved = resolveHistoricalLocation({
        country: r.country,
        modernCountry: r.modern_country,
        historicalJurisdiction: r.historical_jurisdiction,
        worldRegion: r.world_region
      });
      const wr = resolved.worldRegion;
      if (wr) regionCounts.set(wr, (regionCounts.get(wr) || 0) + 1);
      const cName = (r.modern_country || r.country || resolved.modernCountry || "").trim();
      if (cName) {
        const key = cName.toLowerCase();
        countryCounts.set(key, (countryCounts.get(key) || 0) + 1);
      }
      if (r.historical_jurisdiction) {
        jurisdictionCounts.set(
          r.historical_jurisdiction,
          (jurisdictionCounts.get(r.historical_jurisdiction) || 0) + 1
        );
      }
      if (r.original_language) {
        languageCounts.set(r.original_language, (languageCounts.get(r.original_language) || 0) + 1);
      }
      if (r.calendar_system) {
        calendarCounts.set(r.calendar_system, (calendarCounts.get(r.calendar_system) || 0) + 1);
      }
      if (r.source_provider_key) {
        providerLiveCounts.set(
          r.source_provider_key,
          (providerLiveCounts.get(r.source_provider_key) || 0) + 1
        );
      }
    }
    const catalog = buildCombinedCatalog(integrationsRows).map((src) => ({
      ...src,
      recordsImported: Math.max(src.recordsImported, providerLiveCounts.get(src.providerKey) || 0)
    }));
    const regions = WORLD_REGIONS.map((r) => {
      const regionSources = catalog.filter((s) => s.worldRegion === r.id);
      const countriesWithCounts = r.countries.map((c) => {
        const count = countryCounts.get(c.toLowerCase()) || 0;
        return {
          name: c,
          actualRecordCount: count,
          covered: count > 0
        };
      });
      const actualCount = regionCounts.get(r.id) || 0;
      const coveredCountriesCount = countriesWithCounts.filter((c) => c.covered).length;
      return {
        ...r,
        actualRecordCount: actualCount,
        covered: actualCount > 0,
        coveredCountriesCount,
        catalogSourceCount: regionSources.length,
        countries: countriesWithCounts
      };
    });
    const knownCountryKeys = new Set(WORLD_REGIONS.flatMap((r) => r.countries.map((c) => c.toLowerCase())));
    const additionalImportedCountries = [];
    for (const [k, cnt] of countryCounts.entries()) {
      if (!knownCountryKeys.has(k) && cnt > 0) {
        additionalImportedCountries.push({ country: k, actualRecordCount: cnt });
      }
    }
    return res.json({
      configured: Boolean(supabase),
      schemaReady,
      totalIndexedRecords,
      regions,
      institutionTypes: INSTITUTION_TYPES,
      catalog,
      additionalImportedCountries,
      observedJurisdictions: Array.from(jurisdictionCounts.entries()).map(([name, count]) => ({ name, count })),
      observedLanguages: Array.from(languageCounts.entries()).map(([name, count]) => ({ name, count })),
      observedCalendars: Array.from(calendarCounts.entries()).map(([name, count]) => ({ name, count }))
    });
  });
  app.post("/api/historical-db/international/normalize-preview", (req, res) => {
    const fullName = deps.cleanNullableStr(req.body?.fullName, 180);
    const originalDateText = deps.cleanNullableStr(req.body?.dateText, 120);
    const calendarHint = deps.cleanNullableStr(req.body?.calendarSystem, 40);
    const locationText = deps.cleanNullableStr(req.body?.locationText, 200);
    const nameResult = extractInternationalNameVariants({ fullName });
    const dateResult = normalizeInternationalDate(originalDateText, calendarHint);
    const locationResult = resolveHistoricalLocation({
      eventLocation: locationText,
      country: deps.cleanNullableStr(req.body?.country, 100),
      historicalJurisdiction: deps.cleanNullableStr(req.body?.historicalJurisdiction, 120)
    });
    return res.json({
      name: nameResult,
      date: dateResult,
      location: locationResult
    });
  });
  app.post("/api/historical-db/sources", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const displayName = deps.cleanStr(req.body?.displayName, 160);
    const country = deps.cleanStr(req.body?.country, 100);
    const rawWorldRegion = deps.cleanStr(req.body?.worldRegion, 40);
    const rawInstitution = deps.cleanStr(req.body?.institutionType || "open_collection", 40);
    const rawAccess = deps.cleanStr(req.body?.accessMethod || "open_dataset", 30);
    const baseUrlRaw = deps.cleanStr(req.body?.baseUrl, 400);
    const docUrlRaw = deps.cleanStr(req.body?.documentationUrl || baseUrlRaw, 400);
    const termsAndLicensing = deps.cleanStr(req.body?.termsAndLicensing, 400) || "Public Archive / Authorized Access";
    const notes = deps.cleanStr(req.body?.notes, 600);
    const connectionNotes = deps.cleanNullableStr(req.body?.connectionNotes, 600);
    if (!displayName) {
      return res.status(400).json({ error: "Archive or source display name is required." });
    }
    if (!country) {
      return res.status(400).json({ error: "Country is required." });
    }
    if (!VALID_WORLD_REGION_SET.has(rawWorldRegion)) {
      return res.status(400).json({ error: "Select one of the 10 valid world regions." });
    }
    const institutionType = VALID_INSTITUTION_TYPES.has(rawInstitution) ? rawInstitution : "open_collection";
    const baseCheck = validateExternalArchiveUrl(baseUrlRaw);
    if (!baseCheck.ok) return res.status(400).json({ error: baseCheck.error });
    const docCheck = validateExternalArchiveUrl(docUrlRaw);
    if (!docCheck.ok) return res.status(400).json({ error: docCheck.error });
    let authEnvVar = null;
    if (typeof req.body?.authEnvVar === "string" && req.body.authEnvVar.trim()) {
      const candidate = req.body.authEnvVar.trim().toUpperCase();
      if (!/^[A-Z0-9_]{3,64}$/.test(candidate)) {
        return res.status(400).json({
          error: "authEnvVar must be an environment variable name (uppercase letters, numbers, underscores only) \u2014 never paste actual API keys here."
        });
      }
      authEnvVar = candidate;
    }
    const rawProvider = deps.cleanStr(req.body?.providerKey, 60) || `custom_${displayName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 42)}`;
    const providerKey = rawProvider.replace(/[^a-z0-9_]/g, "").slice(0, 60) || `custom_${Date.now()}`;
    if (CANONICAL_SOURCES.some((c) => c.providerKey === providerKey)) {
      return res.status(409).json({ error: "A built-in connector already uses that provider key." });
    }
    const accessMethod = ["public_api", "government_api", "open_dataset", "bulk_download"].includes(rawAccess) ? rawAccess : "open_dataset";
    const recordCategories = deps.cleanStrArray(req.body?.recordCategories, 12, 40);
    const languages = deps.cleanStrArray(req.body?.languages, 15, 50);
    const historicalTerritories = deps.cleanStrArray(req.body?.historicalTerritories, 20, 80);
    const calendarSystems = deps.cleanStrArray(req.body?.calendarSystems, 8, 30);
    const regionLabel = WORLD_REGIONS.find((r) => r.id === rawWorldRegion)?.label || rawWorldRegion;
    const payload = {
      provider_key: providerKey,
      display_name: displayName,
      base_url: baseCheck.url.toString(),
      documentation_url: docCheck.url.toString(),
      auth_env_var: authEnvVar,
      enabled: req.body?.enabled !== false,
      country,
      region: regionLabel,
      world_region: rawWorldRegion,
      institution_type: institutionType,
      record_categories: recordCategories.length > 0 ? recordCategories : ["international_archives"],
      access_method: accessMethod,
      connection_status: authEnvVar && !(process.env[authEnvVar] || "").trim() ? "requires_key" : "ready",
      terms_and_licensing: termsAndLicensing,
      supports_pagination: Boolean(req.body?.supportsPagination),
      supports_bulk_download: Boolean(req.body?.supportsBulkDownload),
      languages: languages.length > 0 ? languages : ["English"],
      historical_territories: historicalTerritories,
      calendar_systems: calendarSystems.length > 0 ? calendarSystems : ["gregorian"],
      is_custom: true,
      connection_notes: connectionNotes,
      notes,
      created_by: user.email || user.uid
    };
    let insertRes = await supabase.from("api_integrations").insert(payload).select("*").single();
    if (insertRes.error && deps.isMissingColumnError(insertRes.error)) {
      const legacy = { ...payload };
      delete legacy.world_region;
      delete legacy.institution_type;
      delete legacy.languages;
      delete legacy.historical_territories;
      delete legacy.calendar_systems;
      delete legacy.is_custom;
      delete legacy.connection_notes;
      delete legacy.created_by;
      insertRes = await supabase.from("api_integrations").insert(legacy).select("*").single();
    }
    if (insertRes.error || !insertRes.data) {
      if (insertRes.error?.code === "23505") {
        return res.status(409).json({ error: "A source with this provider key already exists." });
      }
      return res.status(500).json({ error: "Failed to add international archive source." });
    }
    await deps.writeAuditLog(supabase, user, "create_international_source", "api_integrations", providerKey, {
      displayName,
      country,
      worldRegion: rawWorldRegion,
      institutionType,
      baseUrl: baseCheck.url.toString()
    });
    const catalogEntry = buildCombinedCatalog([insertRes.data]).find((item) => item.providerKey === providerKey);
    return res.status(201).json({ source: catalogEntry || insertRes.data });
  });
  app.delete("/api/historical-db/sources/:providerKey", async (req, res) => {
    const ctx = await deps.requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const providerKey = deps.cleanStr(req.params.providerKey, 60);
    if (!providerKey) return res.status(400).json({ error: "Invalid provider key." });
    if (CANONICAL_SOURCES.some((c) => c.providerKey === providerKey) || BASELINE_WORLDWIDE_CATALOG.some((b) => b.providerKey === providerKey)) {
      return res.status(400).json({ error: "Built-in archive catalog sources cannot be deleted; disable them instead." });
    }
    const { error } = await supabase.from("api_integrations").delete().eq("provider_key", providerKey);
    if (error) return res.status(500).json({ error: "Failed to remove custom archive source." });
    await deps.writeAuditLog(supabase, user, "delete_international_source", "api_integrations", providerKey);
    return res.json({ ok: true });
  });
}

// server/communityContributionRoutes.ts
function registerCommunityContributionRoutes(app, deps) {
  const {
    getSupabaseClient: getSupabaseClient2,
    verifyFirebaseUser: verifyFirebaseUser2,
    isAdminUser: isAdminUser2,
    requireAdmin,
    writeAuditLog: writeAuditLog2,
    cleanStr: cleanStr2,
    cleanNullableStr: cleanNullableStr2,
    cleanSafeUrl: cleanSafeUrl2
  } = deps;
  app.get("/api/historical-db/contributions", async (req, res) => {
    const supabase = getSupabaseClient2();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser2(req);
    if (!user) return res.status(401).json({ error: "Sign in to view contributions." });
    const admin = await isAdminUser2(supabase, user);
    let query = supabase.from("historical_contributions").select("*").order("created_at", { ascending: false });
    if (!admin) {
      query = query.eq("contributor_user_id", user.uid);
    }
    const { data, error } = await query.limit(200);
    if (error) {
      return res.json({ contributions: [], admin });
    }
    return res.json({ contributions: data || [], admin });
  });
  app.post("/api/historical-db/contributions", async (req, res) => {
    const supabase = getSupabaseClient2();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser2(req);
    if (!user) return res.status(401).json({ error: "Sign in to submit historical records." });
    const {
      moduleType,
      fullName,
      firstName,
      middleName,
      surname,
      maidenName,
      birthDate,
      birthPlace,
      deathDate,
      deathPlace,
      eventDate,
      eventLocation,
      sourceTitle,
      sourceUrl,
      originalLocation,
      licensingInfo,
      transcript,
      documentData
    } = req.body || {};
    const cleanFullName = cleanStr2(fullName, 140);
    const cleanSourceTitle = cleanStr2(sourceTitle, 200);
    const cleanOriginalLocation = cleanStr2(originalLocation, 200);
    const cleanLicensing = cleanStr2(licensingInfo, 200);
    if (!cleanFullName) {
      return res.status(400).json({ error: "Full name is required for historical record submission." });
    }
    if (!cleanSourceTitle) {
      return res.status(400).json({ error: "Source name / title is required." });
    }
    if (!cleanOriginalLocation) {
      return res.status(400).json({ error: "Original location or repository reference is required." });
    }
    if (!cleanLicensing) {
      return res.status(400).json({ error: "Licensing and authorization information is required." });
    }
    const { data: existingDup } = await supabase.from("historical_contributions").select("id, status").eq("full_name", cleanFullName).eq("source_title", cleanSourceTitle).in("status", ["pending", "approved"]).maybeSingle();
    if (existingDup) {
      return res.status(409).json({
        error: `A submission for "${cleanFullName}" with source "${cleanSourceTitle}" is already recorded (status: ${existingDup.status}). Duplicate submissions are prevented.`
      });
    }
    const payload = {
      contributor_user_id: user.uid,
      contributor_name: cleanStr2(user.name || user.email || "Heritage Ledger Member", 100),
      module_type: cleanStr2(moduleType, 50) || "ancestor",
      full_name: cleanFullName,
      first_name: cleanNullableStr2(firstName, 60),
      middle_name: cleanNullableStr2(middleName, 60),
      surname: cleanNullableStr2(surname, 60),
      maiden_name: cleanNullableStr2(maidenName, 60),
      birth_date: cleanNullableStr2(birthDate, 40),
      birth_place: cleanNullableStr2(birthPlace, 120),
      death_date: cleanNullableStr2(deathDate, 40),
      death_place: cleanNullableStr2(deathPlace, 120),
      event_date: cleanNullableStr2(eventDate, 40),
      event_location: cleanNullableStr2(eventLocation, 120),
      source_title: cleanSourceTitle,
      source_url: cleanSafeUrl2(sourceUrl),
      original_location: cleanOriginalLocation,
      licensing_info: cleanLicensing,
      transcript: cleanNullableStr2(transcript, 5e3),
      document_data: cleanNullableStr2(documentData, 2e6),
      // Base64 or URL
      status: "pending",
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    const { data, error } = await supabase.from("historical_contributions").insert(payload).select("*").single();
    if (error) {
      return res.status(500).json({ error: "Failed to save contribution. Please verify database schema." });
    }
    await writeAuditLog2(supabase, user, "submit_contribution", "historical_contributions", data.id, {
      fullName: cleanFullName,
      sourceTitle: cleanSourceTitle
    });
    return res.status(201).json({ contribution: data, message: "Contribution submitted successfully and placed in admin review queue." });
  });
  app.put("/api/historical-db/contributions/:id", async (req, res) => {
    const supabase = getSupabaseClient2();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser2(req);
    if (!user) return res.status(401).json({ error: "Sign in to edit contributions." });
    const admin = await isAdminUser2(supabase, user);
    const contributionId = req.params.id;
    const { data: existing, error: fetchErr } = await supabase.from("historical_contributions").select("*").eq("id", contributionId).maybeSingle();
    if (fetchErr || !existing) {
      return res.status(404).json({ error: "Contribution not found." });
    }
    if (!admin && existing.contributor_user_id !== user.uid) {
      return res.status(403).json({ error: "You can only edit your own contributions." });
    }
    const {
      fullName,
      birthDate,
      birthPlace,
      deathDate,
      deathPlace,
      sourceTitle,
      sourceUrl,
      originalLocation,
      licensingInfo,
      transcript
    } = req.body || {};
    const cleanFullName = cleanStr2(fullName || existing.full_name, 140);
    const cleanSourceTitle = cleanStr2(sourceTitle || existing.source_title, 200);
    const cleanOriginalLocation = cleanStr2(originalLocation || existing.original_location, 200);
    const cleanLicensing = cleanStr2(licensingInfo || existing.licensing_info, 200);
    const updatePayload = {
      full_name: cleanFullName,
      birth_date: cleanNullableStr2(birthDate !== void 0 ? birthDate : existing.birth_date, 40),
      birth_place: cleanNullableStr2(birthPlace !== void 0 ? birthPlace : existing.birth_place, 120),
      death_date: cleanNullableStr2(deathDate !== void 0 ? deathDate : existing.death_date, 40),
      death_place: cleanNullableStr2(deathPlace !== void 0 ? deathPlace : existing.death_place, 120),
      source_title: cleanSourceTitle,
      source_url: cleanSafeUrl2(sourceUrl !== void 0 ? sourceUrl : existing.source_url),
      original_location: cleanOriginalLocation,
      licensing_info: cleanLicensing,
      transcript: cleanNullableStr2(transcript !== void 0 ? transcript : existing.transcript, 5e3),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (existing.status === "needs_correction" && !admin) {
      updatePayload.status = "pending";
    }
    const { data: updated, error: updateErr } = await supabase.from("historical_contributions").update(updatePayload).eq("id", contributionId).select("*").single();
    if (updateErr) {
      return res.status(500).json({ error: "Failed to update contribution." });
    }
    await writeAuditLog2(supabase, user, "edit_contribution", "historical_contributions", contributionId, {
      fullName: cleanFullName,
      sourceTitle: cleanSourceTitle
    });
    return res.json({ contribution: updated, message: "Contribution updated successfully." });
  });
  app.patch("/api/historical-db/contributions/:id/review", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const contributionId = req.params.id;
    const { status, adminNotes, publishToDatabase } = req.body || {};
    if (!["approved", "rejected", "needs_correction"].includes(status)) {
      return res.status(400).json({ error: "Invalid review status." });
    }
    const { data: existing, error: fetchErr } = await supabase.from("historical_contributions").select("*").eq("id", contributionId).maybeSingle();
    if (fetchErr || !existing) {
      return res.status(404).json({ error: "Contribution not found." });
    }
    const { data: updated, error: updateErr } = await supabase.from("historical_contributions").update({
      status,
      admin_notes: cleanNullableStr2(adminNotes, 500),
      updated_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", contributionId).select("*").single();
    if (updateErr) {
      return res.status(500).json({ error: "Failed to update contribution status." });
    }
    let publishedRecordId = null;
    if (status === "approved" && publishToDatabase !== false) {
      const birthYear = existing.birth_date ? parseInt(existing.birth_date.slice(0, 4), 10) || null : null;
      const deathYear = existing.death_date ? parseInt(existing.death_date.slice(0, 4), 10) || null : null;
      const recordPayload = {
        module_type: existing.module_type,
        subtype: "community_contribution",
        full_name: existing.full_name,
        first_name: existing.first_name,
        middle_name: existing.middle_name,
        surname: existing.surname,
        maiden_name: existing.maiden_name,
        birth_date: existing.birth_date,
        birth_year: birthYear,
        birth_place: existing.birth_place,
        death_date: existing.death_date,
        death_year: deathYear,
        death_place: existing.death_place,
        event_date: existing.event_date,
        event_location: existing.event_location,
        source_title: `${existing.source_title} (Contributed by ${existing.contributor_name})`,
        source_url: existing.source_url,
        reference_code: `CONTRIB-${existing.id.slice(0, 8).toUpperCase()}`,
        transcript: existing.transcript || `Contributed by member ${existing.contributor_name} under license: ${existing.licensing_info}`,
        is_public: true,
        is_living: false,
        is_private: false
      };
      const { data: existingRec } = await supabase.from("historical_records").select("id").eq("full_name", existing.full_name).eq("source_title", `${existing.source_title} (Contributed by ${existing.contributor_name})`).maybeSingle();
      if (existingRec) {
        publishedRecordId = existingRec.id;
      } else {
        const { data: insertedRec, error: insertRecErr } = await supabase.from("historical_records").insert(recordPayload).select("id").single();
        if (!insertRecErr && insertedRec) {
          publishedRecordId = insertedRec.id;
        }
      }
    }
    await writeAuditLog2(supabase, user, "review_contribution", "historical_contributions", contributionId, {
      status,
      publishedRecordId
    });
    return res.json({ contribution: updated, publishedRecordId });
  });
  app.get("/api/historical-db/contributors/leaderboard", async (req, res) => {
    const supabase = getSupabaseClient2();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const { data, error } = await supabase.from("historical_contributions").select("contributor_name, contributor_user_id, status, created_at").eq("status", "approved");
    if (error || !data) {
      return res.json({ leaderboard: [] });
    }
    const counts = {};
    for (const row of data) {
      const uid = row.contributor_user_id;
      if (!counts[uid]) {
        counts[uid] = { name: row.contributor_name || "Member", approvedCount: 0, lastSubmitted: row.created_at };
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

// server/supabaseArchiveRoutes.ts
var HISTORICAL_MODULES = [
  {
    id: "ancestor",
    label: "Historical Ancestor Records",
    shortLabel: "Ancestors",
    description: "Indexed historical profiles, biographies, parents, spouses, and occupations.",
    detailTable: "historical_ancestors"
  },
  {
    id: "vital",
    label: "Birth, Marriage & Death Records",
    shortLabel: "Vital Records",
    description: "Civil birth, marriage, divorce, and death certificates and registry extracts.",
    detailTable: "vital_records"
  },
  {
    id: "census",
    label: "Federal, State & International Census",
    shortLabel: "Census",
    description: "Household schedules, enumeration districts, ages, relationships, and occupations.",
    detailTable: "census_records"
  },
  {
    id: "military",
    label: "Military & Veteran Records",
    shortLabel: "Military",
    description: "Draft registrations, service numbers, regiments, conflicts, pensions, and awards.",
    detailTable: "military_records"
  },
  {
    id: "immigration",
    label: "Immigration & Passenger Records",
    shortLabel: "Immigration",
    description: "Ship manifests, arrival/departure ports, destinations, and naturalizations.",
    detailTable: "immigration_records"
  },
  {
    id: "burial",
    label: "Cemetery & Burial Records",
    shortLabel: "Cemeteries",
    description: "Burial plots, cemetery locations, headstone inscriptions, and veteran markers.",
    detailTable: "burial_records"
  },
  {
    id: "newspaper",
    label: "Historical Newspapers & Obituaries",
    shortLabel: "Newspapers",
    description: "Digitized newspaper notices, obituaries, marriage announcements, and articles.",
    detailTable: "newspaper_records"
  },
  {
    id: "church",
    label: "Church & Baptism Records",
    shortLabel: "Church",
    description: "Parish baptisms, christenings, confirmations, marriages, burials, and godparents.",
    detailTable: "church_records"
  },
  {
    id: "land_probate",
    label: "Land Deeds, Wills & Probate",
    shortLabel: "Land & Probate",
    description: "Wills, estate inventories, land grants, deeds, court dockets, and tax lists.",
    detailTable: "land_probate_records"
  },
  {
    id: "media",
    label: "Historical Photographs & Documents",
    shortLabel: "Photos & Docs",
    description: "Indexed archival photo scans, maps, letters, certificates, and rights metadata.",
    detailTable: "historical_media"
  },
  {
    id: "repository",
    label: "County, State, National & International Archives",
    shortLabel: "Repositories",
    description: "Directory of county courthouses, state archives, national libraries, and global holdings.",
    detailTable: null
  },
  {
    id: "citation",
    label: "Source Citations & Record References",
    shortLabel: "Citations",
    description: "Formatted citations, confidence tiers, call numbers, and original URLs.",
    detailTable: null
  }
];
var VALID_MODULE_SET = new Set(HISTORICAL_MODULES.map((m) => m.id));
var COLLECTION_CATEGORIES = [
  { id: "us_census", label: "U.S. Census", defaultModule: "census" },
  { id: "birth_death", label: "Birth and death records", defaultModule: "vital" },
  { id: "marriage", label: "Marriage records", defaultModule: "vital" },
  { id: "military", label: "Military records", defaultModule: "military" },
  { id: "immigration", label: "Immigration records", defaultModule: "immigration" },
  { id: "cemetery", label: "Cemetery records", defaultModule: "burial" },
  { id: "historical_newspapers", label: "Historical newspapers", defaultModule: "newspaper" },
  { id: "church", label: "Church records", defaultModule: "church" },
  { id: "land_probate", label: "Land and probate records", defaultModule: "land_probate" },
  { id: "international", label: "International genealogy records", defaultModule: "ancestor" }
];
var VALID_CATEGORY_SET = new Set(COLLECTION_CATEGORIES.map((c) => c.id));
var CATEGORY_TO_DEFAULT_MODULE = new Map(
  COLLECTION_CATEGORIES.map((c) => [c.id, c.defaultModule])
);
var VALID_APPROVAL_STATUSES = /* @__PURE__ */ new Set(["pending_review", "approved", "rejected"]);
var VALID_REPO_LEVELS = /* @__PURE__ */ new Set([
  "county",
  "state",
  "national",
  "international",
  "university",
  "church",
  "private",
  "other"
]);
var VALID_DUP_STATUSES = /* @__PURE__ */ new Set(["pending", "confirmed_duplicate", "not_duplicate", "merged"]);
var FIREBASE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);
var ARCHIVE_FETCH_HEADERS = {
  "User-Agent": "HeritageLedger/1.0 (https://ledgerheritage.online; archival-database)",
  Accept: "application/json"
};
function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || "").trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (!url || !serviceKey) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  } catch {
    return null;
  }
  return { url, serviceKey };
}
function getSupabaseClient() {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  return createClient(cfg.url, cfg.serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}
function cleanStr(val, maxLen) {
  return String(val ?? "").trim().slice(0, maxLen);
}
function cleanNullableStr(val, maxLen) {
  const s = cleanStr(val, maxLen);
  return s.length > 0 ? s : null;
}
function cleanFilterToken(val, maxLen = 80) {
  return String(val ?? "").replace(/[,()%*\\"'`;.]/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}
function cleanSafeUrl(val, maxLen = 500) {
  const raw = cleanStr(val, maxLen);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString().slice(0, maxLen);
  } catch {
    return null;
  }
}
function cleanStrArray(val, maxItems = 25, maxLen = 100) {
  if (Array.isArray(val)) {
    return val.map((item) => cleanStr(item, maxLen)).filter(Boolean).slice(0, maxItems);
  }
  if (typeof val === "string" && val.trim()) {
    return val.split(/[;|,]/).map((item) => cleanStr(item, maxLen)).filter(Boolean).slice(0, maxItems);
  }
  return [];
}
function isUuid(val) {
  return typeof val === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}
function getEnvAdminEmails() {
  return (process.env.HISTORICAL_ADMIN_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
}
function extractBearerToken(req) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 20 ? token : null;
}
async function verifyFirebaseUser(req) {
  const token = extractBearerToken(req);
  if (!token) return null;
  const projectId = firebase_applet_config_default.projectId;
  if (!projectId) return null;
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId
    });
    const uid = typeof payload.sub === "string" ? payload.sub : "";
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
    const emailVerified = payload.email_verified === true;
    if (!uid) return null;
    return { uid, email, emailVerified };
  } catch {
    return null;
  }
}
async function isAdminUser(supabase, user) {
  if (!user || !user.emailVerified) return false;
  const envAdmins = getEnvAdminEmails();
  if (user.email && envAdmins.includes(user.email)) {
    return true;
  }
  if (!supabase || !user.email) return false;
  try {
    const { data, error } = await supabase.from("admin_users").select("id").eq("email", user.email).eq("active", true).maybeSingle();
    if (error) return false;
    return Boolean(data?.id);
  } catch {
    return false;
  }
}
async function writeAuditLog(supabase, user, action, entityType, entityId, metadata = {}) {
  try {
    await supabase.from("audit_logs").insert({
      actor_uid: user.uid,
      actor_email: user.email,
      action,
      entity_type: entityType,
      entity_id: entityId,
      metadata
    });
  } catch {
  }
}
function isMissingTableError(err) {
  if (!err) return false;
  const code = err.code || "";
  const msg = (err.message || "").toLowerCase();
  return code === "42P01" || code === "PGRST205" || msg.includes("could not find the table") || msg.includes("does not exist");
}
function isMissingColumnError(err) {
  if (!err) return false;
  const code = err.code || "";
  const msg = (err.message || "").toLowerCase();
  return code === "42703" || code === "PGRST204" || msg.includes("column") && msg.includes("does not exist");
}
function splitFullName2(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: null, middleName: null, surname: null };
  if (parts.length === 1) return { firstName: parts[0], middleName: null, surname: parts[0] };
  if (parts.length === 2) return { firstName: parts[0], middleName: null, surname: parts[1] };
  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(" "),
    surname: parts[parts.length - 1]
  };
}
function slugify(title) {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const suffix = Math.random().toString(36).slice(2, 7);
  return `${base || "collection"}-${suffix}`;
}
async function fetchJsonWithTimeout(url, ms = 12e3, extraHeaders = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const res = await fetch(url, {
      headers: { ...ARCHIVE_FETCH_HEADERS, ...extraHeaders },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`Archive responded with HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
async function insertModuleDetails(supabase, recordId, moduleType, details = {}, base) {
  switch (moduleType) {
    case "ancestor":
      await supabase.from("historical_ancestors").upsert({
        record_id: recordId,
        gender: ["male", "female", "other", "unknown"].includes(String(details.gender || "").toLowerCase()) ? String(details.gender).toLowerCase() : "unknown",
        occupation: cleanNullableStr(details.occupation, 160),
        father_name: cleanNullableStr(details.fatherName, 160),
        mother_name: cleanNullableStr(details.motherName, 160),
        spouse_names: cleanStrArray(details.spouseNames, 15, 160),
        biography: cleanNullableStr(details.biography, 4e3)
      });
      return;
    case "vital": {
      const vtRaw = String(details.vitalType || "birth").toLowerCase();
      const vitalType = ["birth", "marriage", "death", "divorce", "stillbirth"].includes(vtRaw) ? vtRaw : "birth";
      await supabase.from("vital_records").upsert({
        record_id: recordId,
        vital_type: vitalType,
        certificate_number: cleanNullableStr(details.certificateNumber, 120),
        spouse_name: cleanNullableStr(details.spouseName, 160),
        father_name: cleanNullableStr(details.fatherName, 160),
        mother_name: cleanNullableStr(details.motherName, 160),
        mother_maiden_name: cleanNullableStr(details.motherMaidenName, 120),
        cause_of_death: cleanNullableStr(details.causeOfDeath, 240),
        informant: cleanNullableStr(details.informant, 160),
        registrar_district: cleanNullableStr(details.registrarDistrict, 160)
      });
      return;
    }
    case "census": {
      const scopeRaw = String(details.censusScope || "federal").toLowerCase();
      const censusScope = ["federal", "state", "territorial", "international", "special"].includes(scopeRaw) ? scopeRaw : "federal";
      await supabase.from("census_records").upsert({
        record_id: recordId,
        census_scope: censusScope,
        census_year: extractYear(details.censusYear) ?? base.eventYear,
        household_id: cleanNullableStr(details.householdId, 80),
        enumeration_district: cleanNullableStr(details.enumerationDistrict, 80),
        sheet_or_page: cleanNullableStr(details.sheetOrPage, 60),
        line_number: cleanNullableStr(details.lineNumber, 40),
        head_of_household: cleanNullableStr(details.headOfHousehold, 160),
        relation_to_head: cleanNullableStr(details.relationToHead, 80),
        age_listed: cleanNullableStr(details.ageListed, 40),
        marital_status: cleanNullableStr(details.maritalStatus, 60),
        occupation: cleanNullableStr(details.occupation, 140),
        birthplace_listed: cleanNullableStr(details.birthplaceListed, 140),
        race_or_ethnicity: cleanNullableStr(details.raceOrEthnicity, 80)
      });
      return;
    }
    case "military":
      await supabase.from("military_records").upsert({
        record_id: recordId,
        conflict_name: cleanNullableStr(details.conflictName, 120),
        service_branch: cleanNullableStr(details.serviceBranch, 120),
        rank_title: cleanNullableStr(details.rankTitle, 100),
        unit_or_regiment: cleanNullableStr(details.unitOrRegiment, 160),
        service_number: cleanNullableStr(details.serviceNumber, 80),
        enlistment_date: cleanNullableStr(details.enlistmentDate, 60),
        discharge_date: cleanNullableStr(details.dischargeDate, 60),
        pension_number: cleanNullableStr(details.pensionNumber, 80),
        awards: cleanNullableStr(details.awards, 400),
        draft_board: cleanNullableStr(details.draftBoard, 160)
      });
      return;
    case "immigration":
      await supabase.from("immigration_records").upsert({
        record_id: recordId,
        vessel_or_carrier: cleanNullableStr(details.vesselOrCarrier, 160),
        departure_port: cleanNullableStr(details.departurePort, 140),
        arrival_port: cleanNullableStr(details.arrivalPort, 140),
        departure_date: cleanNullableStr(details.departureDate, 60),
        arrival_date: cleanNullableStr(details.arrivalDate, 60) ?? base.eventDate,
        nationality: cleanNullableStr(details.nationality, 100),
        last_residence: cleanNullableStr(details.lastResidence, 160),
        destination: cleanNullableStr(details.destination, 160),
        naturalization_date: cleanNullableStr(details.naturalizationDate, 60),
        manifest_page: cleanNullableStr(details.manifestPage, 80)
      });
      return;
    case "burial":
      await supabase.from("burial_records").upsert({
        record_id: recordId,
        cemetery_name: cleanStr(details.cemeteryName, 180) || `${base.fullName} Burial Record`,
        cemetery_city: cleanNullableStr(details.cemeteryCity, 120),
        cemetery_state: cleanNullableStr(details.cemeteryState, 120),
        cemetery_country: cleanNullableStr(details.cemeteryCountry, 120),
        section_lot_plot: cleanNullableStr(details.sectionLotPlot, 120),
        burial_date: cleanNullableStr(details.burialDate, 60) ?? base.eventDate,
        inscription: cleanNullableStr(details.inscription, 1500),
        is_veteran: Boolean(details.isVeteran),
        memorial_id: cleanNullableStr(details.memorialId, 80)
      });
      return;
    case "newspaper": {
      const atRaw = String(details.articleType || "obituary").toLowerCase();
      const articleType = [
        "obituary",
        "marriage_notice",
        "birth_notice",
        "news_article",
        "social_note",
        "legal_notice",
        "other"
      ].includes(atRaw) ? atRaw : "obituary";
      await supabase.from("newspaper_records").upsert({
        record_id: recordId,
        article_type: articleType,
        publication_name: cleanNullableStr(details.publicationName, 180),
        publish_date: cleanNullableStr(details.publishDate, 60) ?? base.eventDate,
        headline: cleanNullableStr(details.headline, 240),
        page_column: cleanNullableStr(details.pageColumn, 60),
        excerpt: cleanNullableStr(details.excerpt, 3e3)
      });
      return;
    }
    case "church": {
      const stRaw = String(details.sacramentType || "baptism").toLowerCase();
      const sacramentType = [
        "baptism",
        "christening",
        "confirmation",
        "marriage",
        "burial",
        "membership",
        "other"
      ].includes(stRaw) ? stRaw : "baptism";
      await supabase.from("church_records").upsert({
        record_id: recordId,
        sacrament_type: sacramentType,
        parish_or_church: cleanNullableStr(details.parishOrChurch, 180),
        denomination: cleanNullableStr(details.denomination, 120),
        diocese: cleanNullableStr(details.diocese, 120),
        officiant: cleanNullableStr(details.officiant, 140),
        sponsors_or_godparents: cleanNullableStr(details.sponsorsOrGodparents, 240),
        register_volume_page: cleanNullableStr(details.registerVolumePage, 120)
      });
      return;
    }
    case "land_probate": {
      const itRaw = String(details.instrumentType || "will").toLowerCase();
      const instrumentType = [
        "will",
        "deed",
        "probate",
        "estate_inventory",
        "land_grant",
        "tax_list",
        "trust",
        "other"
      ].includes(itRaw) ? itRaw : "will";
      await supabase.from("land_probate_records").upsert({
        record_id: recordId,
        instrument_type: instrumentType,
        grantor_or_testator: cleanNullableStr(details.grantorOrTestator, 180),
        grantee_or_heirs: cleanNullableStr(details.granteeOrHeirs, 300),
        book_volume: cleanNullableStr(details.bookVolume, 60),
        page_number: cleanNullableStr(details.pageNumber, 60),
        parcel_or_acreage: cleanNullableStr(details.parcelOrAcreage, 180),
        estate_value: cleanNullableStr(details.estateValue, 100),
        court_name: cleanNullableStr(details.courtName, 180)
      });
      return;
    }
    case "media": {
      const mtRaw = String(details.mediaType || "document").toLowerCase();
      const mediaType = [
        "photograph",
        "document",
        "certificate_scan",
        "map",
        "letter",
        "headstone",
        "clipping",
        "other"
      ].includes(mtRaw) ? mtRaw : "document";
      await supabase.from("historical_media").upsert({
        record_id: recordId,
        media_type: mediaType,
        file_url: cleanSafeUrl(details.fileUrl),
        storage_path: cleanNullableStr(details.storagePath, 300),
        mime_type: cleanNullableStr(details.mimeType, 100),
        photographer_or_creator: cleanNullableStr(details.photographerOrCreator, 160),
        date_taken: cleanNullableStr(details.dateTaken, 60) ?? base.eventDate,
        caption: cleanNullableStr(details.caption, 1e3),
        rights_statement: cleanNullableStr(details.rightsStatement, 240)
      });
      return;
    }
    default:
      return;
  }
}
function registerSupabaseArchiveRoutes(app) {
  app.get("/api/historical-db/status", async (req, res) => {
    const user = await verifyFirebaseUser(req);
    const supabase = getSupabaseClient();
    if (!supabase) {
      return res.json({
        configured: false,
        schemaReady: false,
        migrationVersion: null,
        isAdmin: false,
        canBootstrapAdmin: false,
        totalRecords: 0,
        totalCollections: 0,
        totalRepositories: 0,
        connectedSources: [],
        modules: HISTORICAL_MODULES.map((m) => ({ ...m, count: 0 }))
      });
    }
    try {
      const migrationRes = await supabase.from("schema_migrations").select("version").order("version", { ascending: false }).limit(1);
      if (migrationRes.error) {
        if (isMissingTableError(migrationRes.error)) {
          return res.json({
            configured: true,
            schemaReady: false,
            migrationVersion: null,
            isAdmin: false,
            canBootstrapAdmin: false,
            totalRecords: 0,
            totalCollections: 0,
            totalRepositories: 0,
            connectedSources: [],
            modules: HISTORICAL_MODULES.map((m) => ({ ...m, count: 0 }))
          });
        }
        return res.status(502).json({
          configured: true,
          schemaReady: false,
          error: "Unable to reach Supabase PostgreSQL right now."
        });
      }
      const [adminFlag, adminCountRes, recCountRes, colCountRes, repoCountRes, citCountRes, intRes] = await Promise.all([
        isAdminUser(supabase, user),
        supabase.from("admin_users").select("id", { count: "exact", head: true }).eq("active", true),
        supabase.from("historical_records").select("id", { count: "exact", head: true }),
        supabase.from("historical_collections").select("id", { count: "exact", head: true }),
        supabase.from("archive_repositories").select("id", { count: "exact", head: true }),
        supabase.from("source_citations").select("id", { count: "exact", head: true }),
        supabase.from("api_integrations").select("provider_key, display_name, auth_env_var, enabled, last_synced_at, last_status, records_imported").order("display_name", { ascending: true })
      ]);
      let integrationRows = intRes.data;
      if (intRes.error && isMissingColumnError(intRes.error)) {
        const fallbackInt = await supabase.from("api_integrations").select("provider_key, display_name, auth_env_var, enabled, last_synced_at, last_status").order("display_name", { ascending: true });
        integrationRows = fallbackInt.data || [];
      }
      const connectedSources = (integrationRows || []).filter((row) => {
        if (row.enabled === false) return false;
        if (!row.auth_env_var) return true;
        return Boolean((process.env[row.auth_env_var] || "").trim());
      }).map((row) => ({
        providerKey: row.provider_key,
        displayName: row.display_name,
        recordsImported: Number(row.records_imported || 0),
        lastSyncedAt: row.last_synced_at || null,
        requiresKey: Boolean(row.auth_env_var)
      }));
      const moduleCounts = await Promise.all(
        HISTORICAL_MODULES.map(async (m) => {
          if (m.id === "repository") {
            return { ...m, count: repoCountRes.count ?? 0 };
          }
          if (m.id === "citation") {
            return { ...m, count: citCountRes.count ?? 0 };
          }
          const c = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("module_type", m.id);
          return { ...m, count: c.count ?? 0 };
        })
      );
      const envAdminsConfigured = getEnvAdminEmails().length > 0;
      const canBootstrapAdmin = Boolean(user && user.emailVerified) && !adminFlag && !envAdminsConfigured && (adminCountRes.count ?? 0) === 0;
      return res.json({
        configured: true,
        schemaReady: true,
        migrationVersion: migrationRes.data?.[0]?.version || null,
        isAdmin: adminFlag,
        canBootstrapAdmin,
        totalRecords: recCountRes.count ?? 0,
        totalCollections: colCountRes.count ?? 0,
        totalRepositories: repoCountRes.count ?? 0,
        connectedSources,
        modules: moduleCounts
      });
    } catch (err) {
      console.error("Supabase status check error:", err);
      return res.status(500).json({ error: "Failed to inspect historical records database status." });
    }
  });
  app.get("/api/historical-db/search", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      return res.status(503).json({
        configured: false,
        error: "Supabase PostgreSQL is not configured yet. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Settings > Secrets."
      });
    }
    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);
    const firstName = cleanFilterToken(req.query.firstName, 60);
    const middleName = cleanFilterToken(req.query.middleName, 60);
    const surname = cleanFilterToken(req.query.surname, 60);
    const maidenName = cleanFilterToken(req.query.maidenName, 60);
    const qText = cleanFilterToken(req.query.q, 120);
    const birthPlace = cleanFilterToken(req.query.birthPlace, 100);
    const residence = cleanFilterToken(req.query.residence, 100);
    const location = cleanFilterToken(req.query.location, 100);
    const country = cleanFilterToken(req.query.country, 80);
    const stateProvince = cleanFilterToken(req.query.state, 80);
    const county = cleanFilterToken(req.query.county, 80);
    const city = cleanFilterToken(req.query.city, 80);
    const worldRegionRaw = cleanStr(req.query.worldRegion, 40);
    const worldRegion = VALID_WORLD_REGION_SET.has(worldRegionRaw) ? worldRegionRaw : "";
    const historicalJurisdiction = cleanFilterToken(req.query.historicalJurisdiction, 80);
    const originalLanguage = cleanFilterToken(req.query.originalLanguage, 50);
    const calendarSystem = cleanFilterToken(req.query.calendarSystem, 40);
    const parentName = cleanFilterToken(req.query.parentName, 80);
    const spouseName = cleanFilterToken(req.query.spouseName, 80);
    const childName = cleanFilterToken(req.query.childName, 80);
    const eventKeyword = cleanFilterToken(req.query.eventKeyword, 100);
    const moduleType = cleanStr(req.query.moduleType, 30);
    const collectionCategory = cleanStr(req.query.collectionCategory, 40);
    const collectionId = isUuid(req.query.collectionId) ? String(req.query.collectionId) : "";
    const sourceProviderKey = cleanFilterToken(req.query.sourceProviderKey, 60);
    const hasMediaOnly = req.query.hasMediaOnly === "true";
    const birthYear = extractYear(req.query.birthYear);
    const deathYear = extractYear(req.query.deathYear);
    const eventYearFrom = extractYear(req.query.yearFrom);
    const eventYearTo = extractYear(req.query.yearTo);
    const includeVariants = req.query.includeVariants !== "false";
    const rawTol = req.query.yearTolerance !== void 0 ? Number(req.query.yearTolerance) : 2;
    const yearTolerance = Number.isFinite(rawTol) ? Math.min(15, Math.max(0, Math.trunc(rawTol))) : 2;
    const sortByRaw = cleanStr(req.query.sortBy, 30);
    const sortBy = ["newest", "oldest_event", "newest_event", "name_asc", "name_desc"].includes(sortByRaw) ? sortByRaw : "newest";
    const pageLimit = Math.min(100, Math.max(1, Number(req.query.limit ?? 24) || 24));
    const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
    try {
      let hiddenCollectionIds = [];
      if (!admin) {
        const colRes = await supabase.from("historical_collections").select("id, is_public, approval_status").limit(500);
        if (!colRes.error && colRes.data) {
          hiddenCollectionIds = colRes.data.filter(
            (c) => !c.is_public || c.approval_status && c.approval_status !== "approved"
          ).map((c) => c.id);
        }
      }
      let mediaRecordIds = null;
      if (hasMediaOnly) {
        const mediaRows = await supabase.from("historical_media").select("record_id").or("file_url.not.is.null,storage_path.not.is.null").limit(1e3);
        if (!mediaRows.error) {
          mediaRecordIds = (mediaRows.data || []).map((m) => m.record_id).filter(Boolean);
          if (mediaRecordIds.length === 0) {
            return res.json({
              records: [],
              total: 0,
              offset,
              limit: pageLimit,
              page: 1,
              totalPages: 1,
              includeVariants
            });
          }
        }
      }
      const executeSearch = async (useV6Cols, useV4Cols, useV3Cols) => {
        let query = supabase.from("historical_records").select("*", { count: "exact" });
        if (!admin) {
          query = query.eq("is_public", true).eq("is_private", false);
          if (hiddenCollectionIds.length > 0 && hiddenCollectionIds.length <= 100) {
            const formatted = `(${hiddenCollectionIds.join(",")})`;
            query = query.or(`collection_id.is.null,collection_id.not.in.${formatted}`);
          }
        }
        if (mediaRecordIds) {
          query = query.in("id", mediaRecordIds);
        }
        if (moduleType && moduleType !== "all" && VALID_MODULE_SET.has(moduleType)) {
          query = query.eq("module_type", moduleType);
        }
        if (collectionId) {
          query = query.eq("collection_id", collectionId);
        }
        if (collectionCategory && VALID_CATEGORY_SET.has(collectionCategory)) {
          query = query.eq("collection_category", collectionCategory);
        }
        if (sourceProviderKey && useV3Cols) {
          query = query.eq("source_provider_key", sourceProviderKey);
        }
        if (worldRegion && useV6Cols) {
          query = query.eq("world_region", worldRegion);
        }
        if (originalLanguage && useV6Cols) {
          query = query.ilike("original_language", `%${originalLanguage}%`);
        }
        if (calendarSystem && useV6Cols) {
          query = query.eq("calendar_system", calendarSystem);
        }
        if (historicalJurisdiction) {
          if (useV6Cols) {
            const resolvedH = resolveHistoricalLocation({ historicalJurisdiction });
            const hOrs = [
              `historical_jurisdiction.ilike.%${historicalJurisdiction}%`,
              `event_location.ilike.%${historicalJurisdiction}%`,
              `country.ilike.%${historicalJurisdiction}%`,
              `modern_country.ilike.%${historicalJurisdiction}%`
            ];
            if (resolvedH.historicalJurisdiction) {
              const safeHJ = cleanFilterToken(resolvedH.historicalJurisdiction, 60);
              if (safeHJ) hOrs.push(`historical_jurisdiction.ilike.%${safeHJ}%`);
            }
            for (const lv of resolvedH.locationVariants.slice(0, 4)) {
              const safeLv = cleanFilterToken(lv, 50);
              if (safeLv) {
                hOrs.push(`country.ilike.%${safeLv}%`, `event_location.ilike.%${safeLv}%`);
              }
            }
            query = query.or(hOrs.join(","));
          } else {
            query = query.or(`event_location.ilike.%${historicalJurisdiction}%,country.ilike.%${historicalJurisdiction}%`);
          }
        }
        if (firstName) {
          if (includeVariants) {
            const sx = soundex(firstName);
            const variants = expandNameVariants(firstName).slice(0, 6);
            const ors = [`first_name.ilike.%${firstName}%`, `full_name.ilike.%${firstName}%`];
            if (useV6Cols) ors.push(`original_name.ilike.%${firstName}%`, `normalized_name.ilike.%${normalizeText(firstName)}%`);
            if (sx) ors.push(`first_name_soundex.eq.${sx}`);
            for (const v of variants) {
              const safeV = cleanFilterToken(v, 40);
              if (safeV) ors.push(`first_name.ilike.%${safeV}%`);
            }
            query = query.or(ors.join(","));
          } else {
            query = query.ilike("first_name", `%${firstName}%`);
          }
        }
        if (middleName) {
          query = query.ilike("middle_name", `%${middleName}%`);
        }
        if (surname) {
          if (includeVariants) {
            const sx = soundex(surname);
            const ors = [`surname.ilike.%${surname}%`, `maiden_name.ilike.%${surname}%`, `full_name.ilike.%${surname}%`];
            if (useV6Cols) {
              const normSur = normalizeText(surname);
              ors.push(`original_name.ilike.%${surname}%`);
              if (normSur) ors.push(`normalized_name.ilike.%${normSur}%`);
            }
            if (sx) ors.push(`surname_soundex.eq.${sx}`);
            query = query.or(ors.join(","));
          } else {
            query = query.or(`surname.ilike.%${surname}%,maiden_name.ilike.%${surname}%`);
          }
        }
        if (maidenName) {
          const sx = soundex(maidenName);
          if (includeVariants && sx) {
            query = query.or(`maiden_name.ilike.%${maidenName}%,surname.ilike.%${maidenName}%,surname_soundex.eq.${sx}`);
          } else {
            query = query.ilike("maiden_name", `%${maidenName}%`);
          }
        }
        if (qText) {
          const qOrs = [
            `full_name.ilike.%${qText}%`,
            `event_location.ilike.%${qText}%`,
            `source_title.ilike.%${qText}%`,
            `reference_code.ilike.%${qText}%`,
            `transcript.ilike.%${qText}%`
          ];
          if (useV6Cols) {
            const normQ = normalizeText(qText);
            qOrs.push(`original_name.ilike.%${qText}%`, `historical_jurisdiction.ilike.%${qText}%`);
            if (normQ) qOrs.push(`normalized_name.ilike.%${normQ}%`);
          }
          query = query.or(qOrs.join(","));
        }
        if (birthPlace) {
          query = query.ilike("birth_place", `%${birthPlace}%`);
        }
        if (residence) {
          const resOrs = [
            `event_location.ilike.%${residence}%`,
            `death_place.ilike.%${residence}%`,
            `county.ilike.%${residence}%`,
            `state_province.ilike.%${residence}%`
          ];
          if (useV4Cols) resOrs.push(`city.ilike.%${residence}%`);
          if (useV6Cols) resOrs.push(`historical_jurisdiction.ilike.%${residence}%`, `modern_country.ilike.%${residence}%`);
          query = query.or(resOrs.join(","));
        }
        if (location) {
          const locOrs = [
            `event_location.ilike.%${location}%`,
            `birth_place.ilike.%${location}%`,
            `death_place.ilike.%${location}%`,
            `county.ilike.%${location}%`,
            `state_province.ilike.%${location}%`,
            `country.ilike.%${location}%`
          ];
          if (useV4Cols) locOrs.push(`city.ilike.%${location}%`);
          if (useV6Cols) locOrs.push(`historical_jurisdiction.ilike.%${location}%`, `modern_country.ilike.%${location}%`);
          query = query.or(locOrs.join(","));
        }
        if (country) {
          if (useV6Cols) {
            const resolvedC = resolveHistoricalLocation({ country });
            const cOrs = [`country.ilike.%${country}%`, `modern_country.ilike.%${country}%`, `historical_jurisdiction.ilike.%${country}%`];
            for (const lv of resolvedC.locationVariants.slice(0, 3)) {
              const safeLv = cleanFilterToken(lv, 45);
              if (safeLv) cOrs.push(`event_location.ilike.%${safeLv}%`);
            }
            query = query.or(cOrs.join(","));
          } else {
            query = query.ilike("country", `%${country}%`);
          }
        }
        if (stateProvince) query = query.ilike("state_province", `%${stateProvince}%`);
        if (county) query = query.ilike("county", `%${county}%`);
        if (city) {
          if (useV4Cols) {
            query = query.or(`city.ilike.%${city}%,event_location.ilike.%${city}%,birth_place.ilike.%${city}%`);
          } else {
            query = query.or(`event_location.ilike.%${city}%,birth_place.ilike.%${city}%`);
          }
        }
        for (const relTerm of [parentName, spouseName, childName].filter(Boolean)) {
          const relOrs = [`transcript.ilike.%${relTerm}%`, `related_names.cs.{${relTerm}}`];
          if (useV4Cols) relOrs.push(`family_summary.ilike.%${relTerm}%`);
          query = query.or(relOrs.join(","));
        }
        if (eventKeyword) {
          query = query.or(
            `subtype.ilike.%${eventKeyword}%,source_title.ilike.%${eventKeyword}%,transcript.ilike.%${eventKeyword}%,event_location.ilike.%${eventKeyword}%`
          );
        }
        if (birthYear !== null) {
          query = query.gte("birth_year", birthYear - yearTolerance).lte("birth_year", birthYear + yearTolerance);
        }
        if (deathYear !== null) {
          query = query.gte("death_year", deathYear - yearTolerance).lte("death_year", deathYear + yearTolerance);
        }
        if (eventYearFrom !== null) query = query.gte("event_year", eventYearFrom);
        if (eventYearTo !== null) query = query.lte("event_year", eventYearTo);
        if (sortBy === "oldest_event") {
          query = query.order("event_year", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false });
        } else if (sortBy === "newest_event") {
          query = query.order("event_year", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false });
        } else if (sortBy === "name_asc") {
          query = query.order("full_name", { ascending: true });
        } else if (sortBy === "name_desc") {
          query = query.order("full_name", { ascending: false });
        } else {
          query = query.order("created_at", { ascending: false });
        }
        return query.range(offset, offset + pageLimit - 1);
      };
      let result = await executeSearch(true, true, true);
      if (result.error && isMissingColumnError(result.error)) {
        result = await executeSearch(false, true, true);
        if (result.error && isMissingColumnError(result.error)) {
          result = await executeSearch(false, false, true);
          if (result.error && isMissingColumnError(result.error)) {
            result = await executeSearch(false, false, false);
          }
        }
      }
      const { data, error, count } = result;
      if (error) {
        if (isMissingTableError(error)) {
          return res.status(503).json({
            configured: true,
            schemaReady: false,
            error: "Run supabase/migrations/001_historical_records_schema.sql in your Supabase SQL Editor first."
          });
        }
        console.error("Supabase search error:", error);
        return res.status(500).json({ error: "Failed to search historical records." });
      }
      const hiddenSet = new Set(hiddenCollectionIds);
      const visibleRows = (data || []).filter((row) => {
        if (admin || hiddenSet.size === 0 || !row.collection_id) return true;
        return !hiddenSet.has(String(row.collection_id));
      });
      const redactedRecords = visibleRows.map((row) => redactLivingRecord(row, admin));
      const unmaskedIds = redactedRecords.filter((r) => admin || !r.is_living && !r.is_private).map((r) => r.id);
      const collectionIds = Array.from(
        new Set(visibleRows.map((r) => r.collection_id).filter((v) => typeof v === "string" && v.length > 0))
      );
      const repositoryIds = Array.from(
        new Set(visibleRows.map((r) => r.repository_id).filter((v) => typeof v === "string" && v.length > 0))
      );
      const [citRes, medRes, colMetaRes, repoMetaRes] = await Promise.all([
        unmaskedIds.length > 0 ? supabase.from("source_citations").select("record_id, citation_text, confidence, accessed_at").in("record_id", unmaskedIds) : Promise.resolve({ data: [] }),
        unmaskedIds.length > 0 ? supabase.from("historical_media").select("record_id, media_type, file_url, storage_path, mime_type, caption, rights_statement").in("record_id", unmaskedIds) : Promise.resolve({ data: [] }),
        collectionIds.length > 0 ? supabase.from("historical_collections").select("id, title").in("id", collectionIds) : Promise.resolve({ data: [] }),
        repositoryIds.length > 0 ? supabase.from("archive_repositories").select("id, name").in("id", repositoryIds) : Promise.resolve({ data: [] })
      ]);
      const citByRec = /* @__PURE__ */ new Map();
      for (const c of citRes.data || []) {
        if (!citByRec.has(c.record_id)) citByRec.set(c.record_id, c);
      }
      const medByRec = /* @__PURE__ */ new Map();
      for (const m of medRes.data || []) {
        if (!medByRec.has(m.record_id)) medByRec.set(m.record_id, m);
      }
      const colById = /* @__PURE__ */ new Map();
      for (const c of colMetaRes.data || []) {
        colById.set(c.id, c.title);
      }
      const repoById = /* @__PURE__ */ new Map();
      for (const r of repoMetaRes.data || []) {
        repoById.set(r.id, r.name);
      }
      const enriched = redactedRecords.map((rec) => {
        const masked = !admin && (rec.is_living || rec.is_private);
        const cit = masked ? void 0 : citByRec.get(rec.id);
        const med = masked ? void 0 : medByRec.get(rec.id);
        const colId = typeof rec.collection_id === "string" ? rec.collection_id : "";
        const repoId = typeof rec.repository_id === "string" ? rec.repository_id : "";
        const resolvedMediaUrl = med?.storage_path ? `/api/historical-db/media/${rec.id}/file` : med?.file_url ? cleanSafeUrl(med.file_url) : null;
        return {
          ...rec,
          primary_citation: cit?.citation_text || null,
          citation_confidence: cit?.confidence || null,
          accessed_at: cit?.accessed_at || (typeof rec.created_at === "string" ? rec.created_at : null),
          media_url: resolvedMediaUrl,
          media_type: med?.media_type || null,
          media_mime_type: med?.mime_type || null,
          media_caption: med?.caption || null,
          media_rights: med?.rights_statement || null,
          collection_title: colId ? colById.get(colId) || null : null,
          repository_name: repoId ? repoById.get(repoId) || null : null
        };
      });
      const totalCount = typeof count === "number" ? count : enriched.length;
      const totalPages = Math.max(1, Math.ceil(totalCount / pageLimit));
      const page = Math.floor(offset / pageLimit) + 1;
      return res.json({
        records: enriched,
        total: totalCount,
        offset,
        limit: pageLimit,
        page,
        totalPages,
        includeVariants
      });
    } catch (err) {
      console.error("Historical search error:", err);
      return res.status(500).json({ error: "Historical records search encountered an error." });
    }
  });
  app.get("/api/historical-db/records/:id", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid record id." });
    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);
    try {
      const { data: rec, error } = await supabase.from("historical_records").select("*").eq("id", req.params.id).maybeSingle();
      if (error || !rec) return res.status(404).json({ error: "Record not found." });
      if (!admin && (!rec.is_public || rec.is_private)) {
        return res.status(403).json({ error: "Access denied." });
      }
      const moduleMeta = HISTORICAL_MODULES.find((m) => m.id === rec.module_type);
      const [detailRes, mediaRes, citationsRes, collectionRes, repoRes] = await Promise.all([
        moduleMeta?.detailTable ? supabase.from(moduleMeta.detailTable).select("*").eq("record_id", rec.id).maybeSingle() : Promise.resolve({ data: null }),
        supabase.from("historical_media").select("*").eq("record_id", rec.id).maybeSingle(),
        supabase.from("source_citations").select("*").eq("record_id", rec.id).limit(20),
        rec.collection_id ? supabase.from("historical_collections").select("*").eq("id", rec.collection_id).maybeSingle() : Promise.resolve({ data: null }),
        rec.repository_id ? supabase.from("archive_repositories").select("*").eq("id", rec.repository_id).maybeSingle() : Promise.resolve({ data: null })
      ]);
      const redacted = redactLivingRecord(rec, admin);
      const isMasked = !admin && (redacted.is_living || redacted.is_private);
      const citations = isMasked ? [] : citationsRes.data || [];
      const accessedAt = citations[0]?.accessed_at || rec.created_at || null;
      const rawMedia = !isMasked ? mediaRes.data : null;
      const enrichedMedia = rawMedia ? {
        ...rawMedia,
        file_url: typeof rawMedia.storage_path === "string" && rawMedia.storage_path ? `/api/historical-db/media/${rec.id}/file` : rawMedia.file_url || null
      } : null;
      return res.json({
        record: redacted,
        details: isMasked ? null : detailRes.data || null,
        media: enrichedMedia,
        citations,
        collection: collectionRes.data || null,
        repository: repoRes.data || null,
        accessedAt
      });
    } catch (err) {
      console.error("Record detail error:", err);
      return res.status(500).json({ error: "Failed to load record details." });
    }
  });
  app.post("/api/historical-db/records/:id/compare", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid record id." });
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: "Sign in to compare against your family tree." });
    const admin = await isAdminUser(supabase, user);
    const raw = req.body?.profile;
    if (!raw || typeof raw !== "object") {
      return res.status(400).json({ error: "Provide a tree person profile to compare." });
    }
    try {
      const { data: rec, error } = await supabase.from("historical_records").select("*").eq("id", req.params.id).maybeSingle();
      if (error || !rec) return res.status(404).json({ error: "Record not found." });
      if (!admin && (!rec.is_public || rec.is_private)) {
        return res.status(403).json({ error: "Access denied." });
      }
      const living = isLikelyLiving({
        isLiving: rec.is_living,
        birthYear: rec.birth_year,
        birthDate: rec.birth_date,
        deathYear: rec.death_year,
        deathDate: rec.death_date
      });
      if (!admin && living) {
        return res.json({
          recordId: rec.id,
          protected: true,
          score: 0,
          confidenceLevel: "low",
          evidence: [],
          differences: ["This record refers to a living individual and is protected from comparison."],
          autoMerged: false
        });
      }
      const moduleMeta = HISTORICAL_MODULES.find((m) => m.id === rec.module_type);
      const detailRes = moduleMeta?.detailTable ? await supabase.from(moduleMeta.detailTable).select("*").eq("record_id", rec.id).maybeSingle() : { data: null };
      const profile = {
        id: cleanStr(raw.id, 128),
        firstName: cleanFilterToken(raw.firstName, 60),
        middleName: cleanFilterToken(raw.middleName, 60),
        lastName: cleanFilterToken(raw.lastName, 60),
        maidenName: cleanFilterToken(raw.maidenName, 60),
        birthDate: cleanStr(raw.birthDate, 40),
        deathDate: cleanStr(raw.deathDate, 40),
        birthPlace: cleanStr(raw.birthPlace, 120),
        deathPlace: cleanStr(raw.deathPlace, 120),
        location: cleanStr(raw.location, 120),
        relatedNames: cleanStrArray(raw.relatedNames, 20, 120),
        eventHints: cleanStrArray(raw.eventHints, 15, 120)
      };
      const comparison = compareRecordWithProfile(
        profile,
        rec,
        detailRes.data
      );
      return res.json({
        recordId: rec.id,
        protected: false,
        ...comparison
      });
    } catch (err) {
      console.error("Record compare error:", err);
      return res.status(500).json({ error: "Failed to compare record with family tree person." });
    }
  });
  app.post("/api/historical-db/match", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser(req);
    if (!user) {
      return res.status(401).json({ error: "Sign in to match your family tree profiles." });
    }
    const admin = await isAdminUser(supabase, user);
    const rawProfiles = Array.isArray(req.body?.profiles) ? req.body.profiles.slice(0, 20) : [];
    if (rawProfiles.length === 0) {
      return res.status(400).json({ error: "Provide at least one tree profile to match." });
    }
    try {
      const results = [];
      for (const raw of rawProfiles) {
        const profile = {
          id: cleanStr(raw.id, 128),
          firstName: cleanFilterToken(raw.firstName, 60),
          middleName: cleanFilterToken(raw.middleName, 60),
          lastName: cleanFilterToken(raw.lastName, 60),
          maidenName: cleanFilterToken(raw.maidenName, 60),
          birthDate: cleanStr(raw.birthDate, 40),
          deathDate: cleanStr(raw.deathDate, 40),
          birthPlace: cleanStr(raw.birthPlace, 120),
          deathPlace: cleanStr(raw.deathPlace, 120),
          location: cleanStr(raw.location, 120),
          relatedNames: cleanStrArray(raw.relatedNames, 20, 120),
          eventHints: cleanStrArray(raw.eventHints, 15, 120)
        };
        const displayName = [profile.firstName, profile.lastName].filter(Boolean).join(" ") || "Unnamed Profile";
        if (!profile.firstName && !profile.lastName && !profile.maidenName) continue;
        const ors = [];
        if (profile.lastName) {
          ors.push(`surname.ilike.%${profile.lastName}%`);
          ors.push(`maiden_name.ilike.%${profile.lastName}%`);
          const sx = soundex(profile.lastName);
          if (sx) ors.push(`surname_soundex.eq.${sx}`);
        }
        if (profile.maidenName) {
          ors.push(`maiden_name.ilike.%${profile.maidenName}%`);
          ors.push(`surname.ilike.%${profile.maidenName}%`);
        }
        if (ors.length === 0 && profile.firstName) {
          const sx = soundex(profile.firstName);
          ors.push(`first_name.ilike.%${profile.firstName}%`);
          if (sx) ors.push(`first_name_soundex.eq.${sx}`);
        }
        let dbQuery = supabase.from("historical_records").select(
          "id, module_type, subtype, full_name, first_name, middle_name, surname, maiden_name, name_variants, surname_soundex, first_name_soundex, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, state_province, county, related_names, source_title, source_url, reference_code, transcript, is_living, is_private"
        ).or(ors.join(",")).limit(60);
        if (!admin) {
          dbQuery = dbQuery.eq("is_public", true).eq("is_private", false).eq("is_living", false);
        }
        const { data: candidates, error } = await dbQuery;
        if (error || !candidates) continue;
        const scored = candidates.filter((c) => admin || !isLikelyLiving({
          isLiving: c.is_living,
          birthYear: c.birth_year,
          birthDate: c.birth_date,
          deathYear: c.death_year,
          deathDate: c.death_date
        })).map((c) => {
          const s = scoreRecordMatch(profile, c);
          return {
            record: redactLivingRecord(c, admin),
            score: s.score,
            confidenceLevel: s.confidenceLevel,
            evidence: s.evidence
          };
        }).filter((item) => item.score >= 28).sort((a, b) => b.score - a.score).slice(0, 8);
        results.push({
          profileId: profile.id || displayName,
          profileName: displayName,
          matches: scored
        });
      }
      return res.json({
        results,
        autoMerged: false,
        note: "Matches are never automatically merged. Review original source evidence before citing onto your family tree."
      });
    } catch (err) {
      console.error("Matching error:", err);
      return res.status(500).json({ error: "Failed to match family tree profiles." });
    }
  });
  app.get("/api/historical-db/collections", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);
    try {
      let query = supabase.from("historical_collections").select("*").order("created_at", { ascending: false }).limit(300);
      if (!admin) query = query.eq("is_public", true);
      const { data, error } = await query;
      if (error) return res.status(500).json({ error: "Failed to load collections." });
      const filtered = (data || []).filter(
        (c) => admin || c.is_public && (!c.approval_status || c.approval_status === "approved")
      );
      return res.json({ collections: filtered });
    } catch {
      return res.status(500).json({ error: "Failed to load collections." });
    }
  });
  app.get("/api/historical-db/repositories", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser(req);
    const admin = await isAdminUser(supabase, user);
    try {
      let query = supabase.from("archive_repositories").select("*").order("name", { ascending: true }).limit(200);
      if (!admin) query = query.eq("is_public", true);
      const { data, error } = await query;
      if (error) return res.status(500).json({ error: "Failed to load archive repositories." });
      return res.json({ repositories: data || [] });
    } catch {
      return res.status(500).json({ error: "Failed to load archive repositories." });
    }
  });
  app.post("/api/historical-db/admin/bootstrap", async (req, res) => {
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
    const user = await verifyFirebaseUser(req);
    if (!user || !user.emailVerified || !user.email) {
      return res.status(401).json({ error: "Verified sign-in required to claim administrator access." });
    }
    if (getEnvAdminEmails().length > 0) {
      return res.status(403).json({ error: "Administrator access is managed by HISTORICAL_ADMIN_EMAILS." });
    }
    try {
      const { count } = await supabase.from("admin_users").select("id", { count: "exact", head: true }).eq("active", true);
      if ((count ?? 0) > 0) {
        return res.status(409).json({ error: "An administrator has already been claimed for this database." });
      }
      const { error } = await supabase.from("admin_users").insert({
        firebase_uid: user.uid,
        email: user.email,
        role: "super_admin",
        active: true
      });
      if (error) return res.status(500).json({ error: "Unable to claim administrator access." });
      await writeAuditLog(supabase, user, "bootstrap_admin", "admin_users", user.uid, { email: user.email });
      return res.json({ ok: true, isAdmin: true });
    } catch {
      return res.status(500).json({ error: "Unable to claim administrator access." });
    }
  });
  async function requireAdmin(req, res) {
    const supabase = getSupabaseClient();
    if (!supabase) {
      res.status(503).json({ error: "Supabase PostgreSQL is not configured." });
      return null;
    }
    const user = await verifyFirebaseUser(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required." });
      return null;
    }
    const admin = await isAdminUser(supabase, user);
    if (!admin) {
      res.status(403).json({ error: "Authorized administrator access required." });
      return null;
    }
    return { supabase, user };
  }
  app.post("/api/historical-db/collections", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const title = cleanStr(req.body?.title, 200);
    const rawCat = cleanStr(req.body?.category, 40);
    const category = VALID_CATEGORY_SET.has(rawCat) ? rawCat : "us_census";
    const rawMod = cleanStr(req.body?.moduleType, 30);
    const moduleType = VALID_MODULE_SET.has(rawMod) ? rawMod : CATEGORY_TO_DEFAULT_MODULE.get(category) || "census";
    if (!title) {
      return res.status(400).json({ error: "Collection title is required." });
    }
    const approvalRaw = cleanStr(req.body?.approvalStatus || "pending_review", 30);
    const approvalStatus = VALID_APPROVAL_STATUSES.has(approvalRaw) ? approvalRaw : "pending_review";
    const payload = {
      repository_id: isUuid(req.body?.repositoryId) ? req.body.repositoryId : null,
      slug: slugify(title),
      title,
      module_type: moduleType,
      category,
      approval_status: approvalStatus,
      approved_by: approvalStatus === "approved" ? user.email || user.uid : null,
      approved_at: approvalStatus === "approved" ? (/* @__PURE__ */ new Date()).toISOString() : null,
      review_notes: cleanNullableStr(req.body?.reviewNotes, 1e3),
      description: cleanNullableStr(req.body?.description, 2e3),
      date_start_year: extractYear(req.body?.dateStartYear),
      date_end_year: extractYear(req.body?.dateEndYear),
      country: cleanNullableStr(req.body?.country, 100),
      state_province: cleanNullableStr(req.body?.stateProvince, 100),
      county: cleanNullableStr(req.body?.county, 100),
      source_url: cleanSafeUrl(req.body?.sourceUrl),
      license_note: cleanNullableStr(req.body?.licenseNote, 400),
      is_public: req.body?.isPublic !== false,
      protect_living: req.body?.protectLiving !== false,
      created_by: user.uid
    };
    let { data, error } = await supabase.from("historical_collections").insert(payload).select("*").single();
    if (error && isMissingColumnError(error)) {
      const legacyPayload = { ...payload };
      delete legacyPayload.category;
      delete legacyPayload.approval_status;
      delete legacyPayload.approved_by;
      delete legacyPayload.approved_at;
      delete legacyPayload.review_notes;
      const retry = await supabase.from("historical_collections").insert(legacyPayload).select("*").single();
      data = retry.data;
      error = retry.error;
    }
    if (error || !data) return res.status(500).json({ error: "Failed to create collection." });
    await writeAuditLog(supabase, user, "create_collection", "historical_collections", data.id, {
      title,
      moduleType,
      category,
      approvalStatus
    });
    return res.status(201).json({ collection: data });
  });
  app.get("/api/historical-db/admin/collections/:id/records", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid collection id." });
    const { supabase } = ctx;
    const qText = cleanFilterToken(req.query.q, 100);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50) || 50));
    let query = supabase.from("historical_records").select("*", { count: "exact" }).eq("collection_id", req.params.id).order("created_at", { ascending: false }).limit(limit);
    if (qText) {
      query = query.or(
        `full_name.ilike.%${qText}%,event_location.ilike.%${qText}%,source_title.ilike.%${qText}%,reference_code.ilike.%${qText}%`
      );
    }
    const { data, error, count } = await query;
    if (error) return res.status(500).json({ error: "Failed to load collection records." });
    return res.json({ records: data || [], total: count ?? (data?.length || 0) });
  });
  app.patch("/api/historical-db/collections/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid collection id." });
    const { supabase, user } = ctx;
    const patch = { updated_at: (/* @__PURE__ */ new Date()).toISOString() };
    if (typeof req.body?.isPublic === "boolean") patch.is_public = req.body.isPublic;
    if (typeof req.body?.protectLiving === "boolean") patch.protect_living = req.body.protectLiving;
    if (typeof req.body?.title === "string" && req.body.title.trim()) patch.title = cleanStr(req.body.title, 200);
    if (typeof req.body?.description === "string") patch.description = cleanNullableStr(req.body.description, 2e3);
    if (typeof req.body?.sourceUrl === "string") patch.source_url = cleanSafeUrl(req.body.sourceUrl);
    if (typeof req.body?.country === "string") patch.country = cleanNullableStr(req.body.country, 100);
    if (typeof req.body?.stateProvince === "string") patch.state_province = cleanNullableStr(req.body.stateProvince, 100);
    if (typeof req.body?.county === "string") patch.county = cleanNullableStr(req.body.county, 100);
    if (req.body?.dateStartYear !== void 0) patch.date_start_year = extractYear(req.body.dateStartYear);
    if (req.body?.dateEndYear !== void 0) patch.date_end_year = extractYear(req.body.dateEndYear);
    if (req.body?.repositoryId !== void 0) {
      patch.repository_id = isUuid(req.body.repositoryId) ? req.body.repositoryId : null;
    }
    if (typeof req.body?.category === "string" && VALID_CATEGORY_SET.has(req.body.category)) {
      patch.category = req.body.category;
    }
    if (typeof req.body?.reviewNotes === "string") {
      patch.review_notes = cleanNullableStr(req.body.reviewNotes, 1e3);
    }
    if (typeof req.body?.approvalStatus === "string" && VALID_APPROVAL_STATUSES.has(req.body.approvalStatus)) {
      patch.approval_status = req.body.approvalStatus;
      if (req.body.approvalStatus === "approved") {
        patch.approved_by = user.email || user.uid;
        patch.approved_at = (/* @__PURE__ */ new Date()).toISOString();
      } else if (req.body.approvalStatus === "rejected") {
        patch.is_public = false;
      }
    }
    const { data, error } = await supabase.from("historical_collections").update(patch).eq("id", req.params.id).select("*").single();
    if (error) return res.status(500).json({ error: "Failed to update collection." });
    await writeAuditLog(supabase, user, "update_collection", "historical_collections", req.params.id, patch);
    return res.json({ collection: data });
  });
  app.delete("/api/historical-db/collections/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid collection id." });
    const { supabase, user } = ctx;
    const { error } = await supabase.from("historical_collections").delete().eq("id", req.params.id);
    if (error) return res.status(500).json({ error: "Failed to delete collection." });
    await writeAuditLog(supabase, user, "delete_collection", "historical_collections", req.params.id);
    return res.json({ ok: true });
  });
  app.post("/api/historical-db/repositories", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const name = cleanStr(req.body?.name, 200);
    const levelRaw = cleanStr(req.body?.repositoryLevel || "national", 30).toLowerCase();
    if (!name) return res.status(400).json({ error: "Repository name is required." });
    const repositoryLevel = VALID_REPO_LEVELS.has(levelRaw) ? levelRaw : "other";
    const { data, error } = await supabase.from("archive_repositories").insert({
      name,
      repository_level: repositoryLevel,
      country: cleanNullableStr(req.body?.country, 100),
      state_province: cleanNullableStr(req.body?.stateProvince, 100),
      county: cleanNullableStr(req.body?.county, 100),
      city: cleanNullableStr(req.body?.city, 100),
      website_url: cleanSafeUrl(req.body?.websiteUrl),
      contact_info: cleanNullableStr(req.body?.contactInfo, 300),
      holdings_summary: cleanNullableStr(req.body?.holdingsSummary, 2e3),
      api_endpoint: cleanSafeUrl(req.body?.apiEndpoint),
      is_public: req.body?.isPublic !== false,
      created_by: user.uid
    }).select("*").single();
    if (error) return res.status(500).json({ error: "Failed to create repository." });
    await writeAuditLog(supabase, user, "create_repository", "archive_repositories", data.id, { name });
    return res.status(201).json({ repository: data });
  });
  app.patch("/api/historical-db/admin/repositories/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid repository id." });
    const { supabase, user } = ctx;
    const patch = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) patch.name = cleanStr(req.body.name, 200);
    if (typeof req.body?.repositoryLevel === "string") {
      const lvl = req.body.repositoryLevel.trim().toLowerCase();
      if (VALID_REPO_LEVELS.has(lvl)) patch.repository_level = lvl;
    }
    if (typeof req.body?.country === "string") patch.country = cleanNullableStr(req.body.country, 100);
    if (typeof req.body?.stateProvince === "string") patch.state_province = cleanNullableStr(req.body.stateProvince, 100);
    if (typeof req.body?.county === "string") patch.county = cleanNullableStr(req.body.county, 100);
    if (typeof req.body?.city === "string") patch.city = cleanNullableStr(req.body.city, 100);
    if (typeof req.body?.websiteUrl === "string") patch.website_url = cleanSafeUrl(req.body.websiteUrl);
    if (typeof req.body?.holdingsSummary === "string") patch.holdings_summary = cleanNullableStr(req.body.holdingsSummary, 2e3);
    if (typeof req.body?.isPublic === "boolean") patch.is_public = req.body.isPublic;
    const { data, error } = await supabase.from("archive_repositories").update(patch).eq("id", req.params.id).select("*").single();
    if (error) return res.status(500).json({ error: "Failed to update repository." });
    await writeAuditLog(supabase, user, "update_repository", "archive_repositories", req.params.id, patch);
    return res.json({ repository: data });
  });
  app.delete("/api/historical-db/admin/repositories/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid repository id." });
    const { supabase, user } = ctx;
    const { error } = await supabase.from("archive_repositories").delete().eq("id", req.params.id);
    if (error) return res.status(500).json({ error: "Failed to delete repository." });
    await writeAuditLog(supabase, user, "delete_repository", "archive_repositories", req.params.id);
    return res.json({ ok: true });
  });
  app.patch("/api/historical-db/admin/integrations/:providerKey", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const providerKey = cleanStr(req.params.providerKey, 50);
    if (!providerKey) return res.status(400).json({ error: "Invalid provider key." });
    const { supabase, user } = ctx;
    const patch = {};
    if (typeof req.body?.enabled === "boolean") patch.enabled = req.body.enabled;
    if (typeof req.body?.notes === "string") patch.notes = cleanNullableStr(req.body.notes, 400);
    const { data, error } = await supabase.from("api_integrations").update(patch).eq("provider_key", providerKey).select("*").single();
    if (error) return res.status(500).json({ error: "Failed to update source integration." });
    await writeAuditLog(supabase, user, "update_integration", "api_integrations", providerKey, patch);
    return res.json({ integration: data });
  });
  app.get("/api/historical-db/admin/citations", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    const qText = cleanFilterToken(req.query.q, 100);
    let query = supabase.from("source_citations").select("*").order("created_at", { ascending: false }).limit(120);
    if (qText) {
      query = query.or(
        `citation_text.ilike.%${qText}%,source_title.ilike.%${qText}%,reference_code.ilike.%${qText}%,source_url.ilike.%${qText}%`
      );
    }
    const { data, error } = await query;
    if (error) return res.status(500).json({ error: "Failed to load citations." });
    return res.json({ citations: data || [] });
  });
  app.delete("/api/historical-db/admin/citations/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid citation id." });
    const { supabase, user } = ctx;
    const { error } = await supabase.from("source_citations").delete().eq("id", req.params.id);
    if (error) return res.status(500).json({ error: "Failed to delete citation." });
    await writeAuditLog(supabase, user, "delete_citation", "source_citations", req.params.id);
    return res.json({ ok: true });
  });
  app.post("/api/historical-db/import", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const sourceFormatRaw = cleanStr(req.body?.sourceFormat || "csv", 20).toLowerCase();
    const sourceFormat = ["gedcom", "csv", "json", "api", "manual"].includes(sourceFormatRaw) ? sourceFormatRaw : "csv";
    const sourceName = cleanStr(req.body?.sourceName || "Bulk Import", 200);
    const sourceUrl = cleanSafeUrl(req.body?.sourceUrl);
    const collectionId = isUuid(req.body?.collectionId) ? req.body.collectionId : null;
    const repositoryId = isUuid(req.body?.repositoryId) ? req.body.repositoryId : null;
    const rawCat = cleanStr(req.body?.collectionCategory, 40);
    const defaultCategory = VALID_CATEGORY_SET.has(rawCat) ? rawCat : null;
    const defaultModuleRaw = cleanStr(req.body?.defaultModuleType || "", 30);
    const defaultModule = VALID_MODULE_SET.has(defaultModuleRaw) ? defaultModuleRaw : defaultCategory ? CATEGORY_TO_DEFAULT_MODULE.get(defaultCategory) || "ancestor" : "ancestor";
    const incomingRecords = Array.isArray(req.body?.records) ? req.body.records.slice(0, 150) : [];
    if (incomingRecords.length === 0) {
      return res.status(400).json({ error: "Provide between 1 and 150 records per import batch." });
    }
    const rowOffset = Math.max(0, Number(req.body?.rowOffset ?? 0) || 0);
    let jobId = isUuid(req.body?.jobId) ? req.body.jobId : null;
    if (!jobId) {
      const jobPayload = {
        collection_id: collectionId,
        collection_category: defaultCategory,
        source_format: sourceFormat,
        source_name: sourceName,
        source_url: sourceUrl,
        status: "running",
        total_rows: Number(req.body?.totalRowsHint) || incomingRecords.length,
        started_by: user.email || user.uid
      };
      let jobRes = await supabase.from("import_jobs").insert(jobPayload).select("id").single();
      if (jobRes.error && isMissingColumnError(jobRes.error)) {
        delete jobPayload.collection_category;
        jobRes = await supabase.from("import_jobs").insert(jobPayload).select("id").single();
      }
      if (!jobRes.error && jobRes.data?.id) jobId = jobRes.data.id;
    }
    let importedCount = 0;
    let duplicateCount = 0;
    let skippedCount = 0;
    const errors = [];
    const errorDetails = [];
    for (let idx = 0; idx < incomingRecords.length; idx++) {
      const raw = incomingRecords[idx];
      const globalRowNumber = rowOffset + idx + 1;
      try {
        const rowCatRaw = cleanStr(raw.collectionCategory || defaultCategory || "", 40);
        const rowCategory = VALID_CATEGORY_SET.has(rowCatRaw) ? rowCatRaw : defaultCategory;
        const modRaw = cleanStr(raw.moduleType || defaultModule, 30);
        const moduleType = VALID_MODULE_SET.has(modRaw) ? modRaw : defaultModule;
        const combinedName = cleanStr(raw.fullName, 180) || [cleanStr(raw.firstName, 80), cleanStr(raw.middleName, 80), cleanStr(raw.surname, 80)].filter(Boolean).join(" ");
        if (!combinedName) {
          skippedCount++;
          if (errorDetails.length < 50) {
            errorDetails.push({
              rowIndex: globalRowNumber,
              name: "(blank row)",
              message: "Skipped: missing person/subject full name."
            });
          }
          continue;
        }
        const split = splitFullName2(combinedName);
        const firstName = cleanNullableStr(raw.firstName, 80) ?? split.firstName;
        const middleName = cleanNullableStr(raw.middleName, 80) ?? split.middleName;
        const surname = cleanNullableStr(raw.surname, 80) ?? split.surname;
        const maidenName = cleanNullableStr(raw.maidenName, 80);
        const birthDate = cleanNullableStr(raw.birthDate, 60);
        const deathDate = cleanNullableStr(raw.deathDate, 60);
        const eventDate = cleanNullableStr(raw.eventDate, 60);
        const parsedBirth = normalizeInternationalDate(raw.birthYear ?? birthDate, raw.calendarSystem);
        const parsedDeath = normalizeInternationalDate(raw.deathYear ?? deathDate, raw.calendarSystem);
        const parsedEvent = normalizeInternationalDate(raw.eventYear ?? eventDate, raw.calendarSystem);
        const birthYear = parsedBirth.eventYear;
        const deathYear = parsedDeath.eventYear;
        const eventYear = parsedEvent.eventYear ?? birthYear ?? deathYear;
        const eventLocation = cleanNullableStr(raw.eventLocation, 200);
        const referenceCode = cleanNullableStr(raw.referenceCode, 140);
        const recSourceUrl = cleanSafeUrl(raw.sourceUrl) ?? sourceUrl;
        const living = isLikelyLiving({
          isLiving: raw.isLiving,
          birthYear,
          birthDate,
          deathYear,
          deathDate
        });
        const intlNames = extractInternationalNameVariants({
          fullName: combinedName,
          originalName: cleanNullableStr(raw.originalName, 180) || combinedName,
          firstName,
          middleName,
          surname,
          maidenName
        });
        const resolvedLoc = resolveHistoricalLocation({
          country: cleanNullableStr(raw.country, 100),
          stateProvince: cleanNullableStr(raw.stateProvince, 100),
          county: cleanNullableStr(raw.county, 100),
          city: cleanNullableStr(raw.city, 100),
          eventLocation,
          birthPlace: cleanNullableStr(raw.birthPlace, 180),
          deathPlace: cleanNullableStr(raw.deathPlace, 180),
          historicalJurisdiction: cleanNullableStr(raw.historicalJurisdiction, 120),
          modernCountry: cleanNullableStr(raw.modernCountry, 100),
          worldRegion: cleanNullableStr(raw.worldRegion, 40)
        });
        const extraLocVariants = cleanStrArray(raw.locationVariants, 15, 80);
        const mergedLocVariants = Array.from(/* @__PURE__ */ new Set([...resolvedLoc.locationVariants, ...extraLocVariants])).slice(0, 20);
        const dedupeHash = computeRecordDedupeHash({
          moduleType,
          fullName: combinedName,
          birthYear,
          eventYear,
          location: eventLocation || raw.birthPlace || raw.deathPlace || null,
          referenceCode,
          sourceUrl: recSourceUrl
        });
        const existingExact = await supabase.from("historical_records").select("id").eq("dedupe_hash", dedupeHash).limit(1).maybeSingle();
        let fuzzyDupId = null;
        let fuzzyReason = "";
        let fuzzyConfidence = 0.8;
        if (!existingExact.data?.id && surname && firstName) {
          const surnameSx = soundex(surname);
          if (surnameSx) {
            const nearRes = await supabase.from("historical_records").select("id, full_name, first_name, surname, birth_year, event_year, event_location, birth_place, source_url, reference_code").eq("module_type", moduleType).eq("surname_soundex", surnameSx).limit(12);
            if (!nearRes.error && nearRes.data) {
              const normTargetFirst = normalizeText(firstName);
              const targetLoc = normalizeText(eventLocation || raw.birthPlace || "");
              for (const cand of nearRes.data) {
                const candFirst = normalizeText(cand.first_name || cand.full_name.split(" ")[0]);
                const firstMatches = candFirst === normTargetFirst || soundex(candFirst) !== "" && soundex(candFirst) === soundex(normTargetFirst);
                if (!firstMatches) continue;
                const yrA = birthYear ?? eventYear ?? null;
                const yrB = cand.birth_year ?? cand.event_year ?? null;
                const yearClose = yrA !== null && yrB !== null ? Math.abs(yrA - yrB) <= 2 : yrA === null && yrB === null;
                const sameRef = Boolean(referenceCode && cand.reference_code && normalizeText(referenceCode) === normalizeText(cand.reference_code));
                const sameUrl = Boolean(recSourceUrl && cand.source_url && recSourceUrl === cand.source_url);
                const candLoc = normalizeText(cand.event_location || cand.birth_place || "");
                const locOverlap = Boolean(targetLoc && candLoc && (targetLoc.includes(candLoc) || candLoc.includes(targetLoc)));
                if (sameRef || sameUrl || yearClose && locOverlap) {
                  fuzzyDupId = cand.id;
                  fuzzyConfidence = sameRef || sameUrl ? 0.9 : 0.82;
                  fuzzyReason = sameRef || sameUrl ? `Matching name, phonetic surname (${surnameSx}), and source identifier/URL.` : `Matching given name, surname (${surnameSx}), nearby year (${yrB ?? "n/a"}), and overlapping location.`;
                  break;
                }
              }
            }
          }
        }
        const relatedArr = cleanStrArray(raw.relatedNames, 20, 120);
        const detailObj = raw.details && typeof raw.details === "object" ? raw.details : {};
        const extraFamilyNames = [];
        for (const fk of ["fatherName", "motherName", "spouseName", "headOfHousehold"]) {
          if (typeof detailObj[fk] === "string" && detailObj[fk].trim()) extraFamilyNames.push(detailObj[fk].trim());
        }
        if (Array.isArray(detailObj.spouseNames)) {
          for (const s of detailObj.spouseNames) {
            if (typeof s === "string" && s.trim()) extraFamilyNames.push(s.trim());
          }
        }
        const mergedRelated = Array.from(/* @__PURE__ */ new Set([...relatedArr, ...extraFamilyNames])).slice(0, 20);
        const familySummary = cleanNullableStr(
          raw.familySummary || mergedRelated.join("; "),
          500
        );
        const recordPayload = {
          collection_id: collectionId,
          repository_id: repositoryId,
          collection_category: rowCategory,
          module_type: moduleType,
          subtype: cleanNullableStr(raw.subtype, 80),
          full_name: combinedName,
          first_name: firstName,
          middle_name: middleName,
          surname,
          maiden_name: maidenName,
          name_variants: Array.from(
            /* @__PURE__ */ new Set([...expandNameVariants(firstName, middleName, surname, maidenName), ...intlNames.variants])
          ).slice(0, 32),
          surname_soundex: soundex(surname || maidenName),
          first_name_soundex: soundex(firstName),
          birth_date: birthDate,
          birth_year: birthYear,
          birth_place: cleanNullableStr(raw.birthPlace, 180),
          death_date: deathDate,
          death_year: deathYear,
          death_place: cleanNullableStr(raw.deathPlace, 180),
          event_date: eventDate,
          event_year: eventYear,
          event_location: eventLocation,
          country: cleanNullableStr(raw.country, 100) || resolvedLoc.modernCountry,
          state_province: cleanNullableStr(raw.stateProvince, 100),
          county: cleanNullableStr(raw.county, 100),
          city: cleanNullableStr(raw.city, 100),
          world_region: resolvedLoc.worldRegion,
          original_name: intlNames.originalName,
          original_language: cleanNullableStr(raw.originalLanguage, 60),
          normalized_name: intlNames.normalizedName,
          calendar_system: parsedEvent.calendarSystem || "gregorian",
          original_date_text: cleanNullableStr(raw.originalDateText, 120) ?? parsedEvent.originalDateText ?? parsedBirth.originalDateText,
          normalized_year_start: parsedEvent.yearStart ?? parsedBirth.yearStart,
          normalized_year_end: parsedEvent.yearEnd ?? parsedBirth.yearEnd,
          historical_jurisdiction: resolvedLoc.historicalJurisdiction,
          modern_country: resolvedLoc.modernCountry,
          location_variants: mergedLocVariants,
          family_summary: familySummary,
          related_names: mergedRelated,
          reference_code: referenceCode,
          source_title: cleanNullableStr(raw.sourceTitle, 220) ?? sourceName,
          source_url: recSourceUrl,
          transcript: cleanNullableStr(raw.transcript, 6e3),
          is_living: living,
          is_private: Boolean(raw.isPrivate),
          is_public: raw.isPublic !== false,
          dedupe_hash: dedupeHash,
          created_by: user.uid
        };
        let insertRes = await supabase.from("historical_records").insert(recordPayload).select("id").single();
        if (insertRes.error && isMissingColumnError(insertRes.error)) {
          delete recordPayload.world_region;
          delete recordPayload.original_name;
          delete recordPayload.original_language;
          delete recordPayload.normalized_name;
          delete recordPayload.calendar_system;
          delete recordPayload.original_date_text;
          delete recordPayload.normalized_year_start;
          delete recordPayload.normalized_year_end;
          delete recordPayload.historical_jurisdiction;
          delete recordPayload.modern_country;
          delete recordPayload.location_variants;
          insertRes = await supabase.from("historical_records").insert(recordPayload).select("id").single();
          if (insertRes.error && isMissingColumnError(insertRes.error)) {
            delete recordPayload.city;
            delete recordPayload.family_summary;
            insertRes = await supabase.from("historical_records").insert(recordPayload).select("id").single();
            if (insertRes.error && isMissingColumnError(insertRes.error)) {
              delete recordPayload.collection_category;
              insertRes = await supabase.from("historical_records").insert(recordPayload).select("id").single();
            }
          }
        }
        if (insertRes.error || !insertRes.data?.id) {
          skippedCount++;
          const msg = insertRes.error?.message || "Database rejected row.";
          if (errors.length < 10) errors.push(`Row #${globalRowNumber} (${combinedName}): ${msg}`);
          if (errorDetails.length < 50) {
            errorDetails.push({ rowIndex: globalRowNumber, name: combinedName, message: msg });
          }
          continue;
        }
        const newId = insertRes.data.id;
        importedCount++;
        await insertModuleDetails(supabase, newId, moduleType, raw.details || {}, {
          eventYear,
          eventDate,
          fullName: combinedName
        });
        if (recordPayload.source_title || recSourceUrl || referenceCode) {
          await supabase.from("source_citations").insert({
            record_id: newId,
            collection_id: collectionId,
            repository_id: repositoryId,
            citation_text: [
              recordPayload.source_title,
              referenceCode ? `Ref: ${referenceCode}` : "",
              eventLocation || "",
              eventDate || (eventYear ? String(eventYear) : "")
            ].filter(Boolean).join(", "),
            source_title: recordPayload.source_title,
            source_url: recSourceUrl,
            reference_code: referenceCode,
            confidence: "secondary",
            created_by: user.uid
          });
        }
        const dupTargetId = existingExact.data?.id || fuzzyDupId;
        if (dupTargetId) {
          duplicateCount++;
          await supabase.from("record_duplicates").insert({
            primary_record_id: dupTargetId,
            duplicate_record_id: newId,
            dedupe_hash: dedupeHash,
            reason: existingExact.data?.id ? `Exact identity, module (${moduleType}), year, location & source hash match.` : fuzzyReason,
            confidence: existingExact.data?.id ? 0.95 : fuzzyConfidence,
            status: "pending"
          });
        }
      } catch (rowErr) {
        skippedCount++;
        const msg = rowErr instanceof Error ? rowErr.message : "Unexpected row processing error.";
        if (errorDetails.length < 50) {
          errorDetails.push({
            rowIndex: globalRowNumber,
            name: cleanStr(raw.fullName, 100) || `Row ${globalRowNumber}`,
            message: msg
          });
        }
      }
    }
    if (collectionId && importedCount > 0) {
      const colCount = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("collection_id", collectionId);
      await supabase.from("historical_collections").update({ record_count: colCount.count ?? 0, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", collectionId);
    }
    if (jobId) {
      const isFinal = req.body?.isFinalBatch !== false;
      const existingJob = await supabase.from("import_jobs").select("*").eq("id", jobId).maybeSingle();
      const prevDetails = Array.isArray(existingJob.data?.error_details) ? existingJob.data.error_details : [];
      const mergedDetails = [...prevDetails, ...errorDetails].slice(0, 100);
      const totalImp = (existingJob.data?.imported_rows || 0) + importedCount;
      const totalSkip = (existingJob.data?.skipped_rows || 0) + skippedCount;
      const jobUpdate = {
        imported_rows: totalImp,
        duplicate_rows: (existingJob.data?.duplicate_rows || 0) + duplicateCount,
        skipped_rows: totalSkip,
        status: isFinal ? totalSkip > 0 && totalImp === 0 ? "failed" : totalSkip > 0 ? "partial" : "completed" : "running",
        error_message: errors.length > 0 ? errors.join(" | ") : existingJob.data?.error_message || null,
        error_details: mergedDetails,
        completed_at: isFinal ? (/* @__PURE__ */ new Date()).toISOString() : null
      };
      const upRes = await supabase.from("import_jobs").update(jobUpdate).eq("id", jobId);
      if (upRes.error && isMissingColumnError(upRes.error)) {
        delete jobUpdate.error_details;
        await supabase.from("import_jobs").update(jobUpdate).eq("id", jobId);
      }
    }
    await writeAuditLog(supabase, user, "bulk_import", "import_jobs", jobId, {
      sourceFormat,
      sourceName,
      collectionCategory: defaultCategory,
      importedCount,
      duplicateCount,
      skippedCount
    });
    return res.json({
      jobId,
      importedCount,
      duplicateCount,
      skippedCount,
      errors,
      errorDetails
    });
  });
  app.post("/api/historical-db/integrations/sync", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    const providerKey = cleanStr(req.body?.providerKey, 40);
    const queryTerm = cleanStr(req.body?.query, 120);
    const collectionId = isUuid(req.body?.collectionId) ? req.body.collectionId : null;
    const rawCat = cleanStr(req.body?.collectionCategory, 40);
    const collectionCategory = VALID_CATEGORY_SET.has(rawCat) ? rawCat : null;
    if (!queryTerm) return res.status(400).json({ error: "Search query is required for archive sync." });
    const allowedProviders = /* @__PURE__ */ new Set([
      "chronicling_america",
      "loc_collections",
      "internet_archive",
      "open_library",
      "wikidata",
      "nara_catalog",
      "dpla_archive",
      "europeana"
    ]);
    if (!allowedProviders.has(providerKey)) {
      return res.status(400).json({ error: "Unsupported external archive provider." });
    }
    const { data: intConfig } = await supabase.from("api_integrations").select("provider_key, display_name, auth_env_var, enabled").eq("provider_key", providerKey).maybeSingle();
    if (intConfig && intConfig.enabled === false) {
      return res.status(400).json({
        error: `${intConfig.display_name || providerKey} is currently disabled in Manage Sources.`
      });
    }
    const authEnvMap = {
      nara_catalog: "NARA_API_KEY",
      dpla_archive: "DPLA_API_KEY",
      europeana: "EUROPEANA_API_KEY"
    };
    const requiredEnv = intConfig?.auth_env_var || authEnvMap[providerKey] || "";
    const apiSecret = requiredEnv ? (process.env[requiredEnv] || "").trim() : "";
    if (requiredEnv && !apiSecret) {
      return res.status(400).json({
        error: `${intConfig?.display_name || providerKey} requires server secret ${requiredEnv}. Add it in AI Studio Settings > Secrets before syncing.`,
        requiresSecret: requiredEnv
      });
    }
    try {
      const encoded = encodeURIComponent(queryTerm);
      const recordsToInsert = [];
      let sourceLabel = intConfig?.display_name || providerKey;
      let providerUrl = "";
      if (providerKey === "chronicling_america") {
        sourceLabel = "Chronicling America (Library of Congress)";
        providerUrl = `https://www.loc.gov/collections/chronicling-america/?q=${encoded}&fo=json&c=15`;
        const data = await fetchJsonWithTimeout(providerUrl);
        for (const item of (data.results || []).slice(0, 15)) {
          if (!item.title) continue;
          const desc = (item.description || []).join(" ");
          recordsToInsert.push({
            moduleType: "newspaper",
            collectionCategory: collectionCategory || "historical_newspapers",
            fullName: cleanStr(item.title || queryTerm, 180),
            eventDate: cleanStr(item.date, 60),
            eventYear: extractYear(item.date),
            eventLocation: (item.location || []).join(", ").slice(0, 180),
            country: "United States",
            sourceTitle: `${item.title || "Historic Newspaper"}${item.date ? ` (${item.date})` : ""}`.slice(0, 200),
            sourceUrl: cleanSafeUrl(item.url) || "",
            transcript: cleanStr(desc, 2e3),
            details: {
              articleType: "news_article",
              publicationName: item.title,
              publishDate: item.date,
              excerpt: cleanStr(desc, 1500)
            }
          });
        }
      } else if (providerKey === "loc_collections") {
        sourceLabel = "Library of Congress Digital Collections";
        providerUrl = `https://www.loc.gov/search/?q=${encoded}&fo=json&c=15`;
        const data = await fetchJsonWithTimeout(providerUrl);
        for (const item of (data.results || []).slice(0, 15)) {
          if (!item.title) continue;
          recordsToInsert.push({
            moduleType: "media",
            collectionCategory: collectionCategory || void 0,
            fullName: cleanStr(item.title, 180),
            eventDate: cleanStr(item.date, 60),
            eventYear: extractYear(item.date),
            eventLocation: (item.location || []).join(", ").slice(0, 180),
            sourceTitle: cleanStr(item.title, 200),
            sourceUrl: cleanSafeUrl(item.url) || "",
            transcript: (item.description || []).join(" ").slice(0, 2e3),
            details: {
              mediaType: "document",
              caption: (item.description || []).join(" ").slice(0, 900)
            }
          });
        }
      } else if (providerKey === "internet_archive") {
        sourceLabel = "Internet Archive Historical Texts";
        providerUrl = `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype%3Atexts&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=year&fl%5B%5D=creator&fl%5B%5D=description&rows=15&output=json`;
        const data = await fetchJsonWithTimeout(providerUrl);
        for (const docItem of (data.response?.docs || []).slice(0, 15)) {
          if (!docItem.identifier || !docItem.title) continue;
          const desc = Array.isArray(docItem.description) ? docItem.description.join(" ") : docItem.description || "";
          recordsToInsert.push({
            moduleType: "ancestor",
            collectionCategory: collectionCategory || void 0,
            fullName: cleanStr(docItem.title, 180),
            eventYear: extractYear(docItem.year),
            sourceTitle: cleanStr(docItem.title, 200),
            sourceUrl: `https://archive.org/details/${encodeURIComponent(docItem.identifier)}`,
            referenceCode: docItem.identifier,
            transcript: cleanStr(desc, 2e3),
            details: { biography: cleanStr(desc, 1500) }
          });
        }
      } else if (providerKey === "open_library") {
        sourceLabel = "Open Library Historical Catalog";
        providerUrl = `https://openlibrary.org/search.json?q=${encoded}&limit=15`;
        const data = await fetchJsonWithTimeout(providerUrl);
        for (const docItem of (data.docs || []).slice(0, 15)) {
          if (!docItem.title) continue;
          recordsToInsert.push({
            moduleType: "ancestor",
            collectionCategory: collectionCategory || void 0,
            fullName: cleanStr(docItem.title, 180),
            eventYear: extractYear(docItem.first_publish_year),
            sourceTitle: `${docItem.title}${docItem.author_name?.[0] ? ` \u2014 ${docItem.author_name[0]}` : ""}`.slice(0, 200),
            sourceUrl: docItem.key ? `https://openlibrary.org${docItem.key}` : "",
            referenceCode: docItem.key || "",
            transcript: docItem.author_name ? `Author(s): ${docItem.author_name.join(", ")}` : ""
          });
        }
      } else if (providerKey === "wikidata") {
        sourceLabel = "Wikidata Historical Entities";
        providerUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&limit=12&format=json`;
        const data = await fetchJsonWithTimeout(providerUrl);
        for (const ent of (data.search || []).slice(0, 12)) {
          if (!ent.label) continue;
          recordsToInsert.push({
            moduleType: "ancestor",
            collectionCategory: collectionCategory || "international",
            fullName: cleanStr(ent.label, 180),
            sourceTitle: `Wikidata: ${ent.label} (${ent.id || ""})`,
            sourceUrl: ent.id ? `https://www.wikidata.org/wiki/${encodeURIComponent(ent.id)}` : "",
            referenceCode: ent.id || "",
            transcript: cleanStr(ent.description, 1e3),
            details: { biography: cleanStr(ent.description, 1e3) }
          });
        }
      } else if (providerKey === "nara_catalog") {
        sourceLabel = "U.S. National Archives (NARA) Catalog API";
        providerUrl = `https://catalog.archives.gov/api/v2/records/search?q=${encoded}&limit=15`;
        const data = await fetchJsonWithTimeout(providerUrl, 12e3, { "x-api-key": apiSecret });
        for (const hit of (data.body?.hits?.hits || []).slice(0, 15)) {
          const rec = hit._source?.record;
          const naId = String(rec?.naId || hit._id || "");
          if (!rec?.title) continue;
          const rawDate = rec.productionDates?.[0]?.logicalDate || "";
          recordsToInsert.push({
            moduleType: collectionCategory ? CATEGORY_TO_DEFAULT_MODULE.get(collectionCategory) || "media" : "media",
            collectionCategory: collectionCategory || void 0,
            fullName: cleanStr(rec.title, 180),
            eventDate: cleanStr(rawDate, 60),
            eventYear: extractYear(rawDate),
            country: "United States",
            sourceTitle: cleanStr(rec.title, 200),
            sourceUrl: naId ? `https://catalog.archives.gov/id/${encodeURIComponent(naId)}` : "",
            referenceCode: naId ? `NARA-${naId}` : "",
            transcript: cleanStr(rec.scopeAndContentNote, 2e3)
          });
        }
      } else if (providerKey === "dpla_archive") {
        sourceLabel = "Digital Public Library of America (DPLA)";
        providerUrl = `https://api.dp.la/v2/items?q=${encoded}&page_size=15`;
        const fetchUrl = `${providerUrl}&api_key=${encodeURIComponent(apiSecret)}`;
        const data = await fetchJsonWithTimeout(fetchUrl);
        for (const docItem of (data.docs || []).slice(0, 15)) {
          const sr = docItem.sourceResource;
          const title = Array.isArray(sr?.title) ? sr?.title[0] : sr?.title;
          if (!title) continue;
          const rawDate = Array.isArray(sr?.date) ? sr?.date[0]?.displayDate || "" : sr?.date?.displayDate || "";
          const desc = Array.isArray(sr?.description) ? sr?.description.join(" ") : sr?.description || "";
          const sp = sr?.spatial?.[0];
          recordsToInsert.push({
            moduleType: collectionCategory ? CATEGORY_TO_DEFAULT_MODULE.get(collectionCategory) || "media" : "media",
            collectionCategory: collectionCategory || void 0,
            fullName: cleanStr(title, 180),
            eventDate: cleanStr(rawDate, 60),
            eventYear: extractYear(rawDate),
            eventLocation: cleanStr(sp?.name, 160),
            stateProvince: cleanStr(sp?.state, 100),
            country: cleanStr(sp?.country || "United States", 100),
            sourceTitle: cleanStr(title, 200),
            sourceUrl: cleanSafeUrl(docItem.isShownAt) || (docItem.id ? `https://dp.la/item/${encodeURIComponent(docItem.id)}` : ""),
            referenceCode: docItem.id || "",
            transcript: cleanStr(desc, 2e3)
          });
        }
      } else if (providerKey === "europeana") {
        sourceLabel = "Europeana \u2014 European Cultural & Historical Collections";
        providerUrl = `https://api.europeana.eu/record/v2/search.json?query=${encoded}&rows=15`;
        const fetchUrl = `${providerUrl}&wskey=${encodeURIComponent(apiSecret)}`;
        const data = await fetchJsonWithTimeout(fetchUrl);
        for (const item of (data.items || []).slice(0, 15)) {
          const title = item.title?.[0];
          if (!title) continue;
          recordsToInsert.push({
            moduleType: "ancestor",
            collectionCategory: collectionCategory || "international",
            fullName: cleanStr(title, 180),
            eventYear: extractYear(item.year?.[0]),
            country: cleanStr(item.country?.[0], 100),
            sourceTitle: cleanStr(title, 200),
            sourceUrl: cleanSafeUrl(item.guid) || (item.id ? `https://www.europeana.eu/item${item.id}` : ""),
            referenceCode: item.id || "",
            transcript: cleanStr((item.dcDescription || []).join(" "), 2e3)
          });
        }
      }
      if (recordsToInsert.length === 0) {
        await supabase.from("api_integrations").update({ last_synced_at: (/* @__PURE__ */ new Date()).toISOString(), last_status: "0 results returned" }).eq("provider_key", providerKey);
        return res.json({
          providerKey,
          fetchedCount: 0,
          importedCount: 0,
          duplicateCount: 0,
          message: `${sourceLabel} returned 0 matching records for "${queryTerm}".`
        });
      }
      const jobInsert = {
        collection_id: collectionId,
        collection_category: collectionCategory || recordsToInsert[0]?.collectionCategory || null,
        source_format: "api",
        source_name: `${sourceLabel}: "${queryTerm}"`,
        source_url: providerUrl,
        status: "running",
        total_rows: recordsToInsert.length,
        started_by: user.email || user.uid
      };
      let jobRes = await supabase.from("import_jobs").insert(jobInsert).select("id").single();
      if (jobRes.error && isMissingColumnError(jobRes.error)) {
        delete jobInsert.collection_category;
        jobRes = await supabase.from("import_jobs").insert(jobInsert).select("id").single();
      }
      let importedCount = 0;
      let duplicateCount = 0;
      for (const r of recordsToInsert) {
        const modType = VALID_MODULE_SET.has(r.moduleType) ? r.moduleType : "ancestor";
        const fullName = cleanStr(r.fullName, 180);
        if (!fullName) continue;
        const split = splitFullName2(fullName);
        const eventYear = extractYear(r.eventYear);
        const dedupeHash = computeRecordDedupeHash({
          moduleType: modType,
          fullName,
          eventYear,
          location: r.eventLocation || null,
          referenceCode: r.referenceCode || null,
          sourceUrl: r.sourceUrl || null
        });
        const existingDup = await supabase.from("historical_records").select("id").eq("dedupe_hash", dedupeHash).limit(1).maybeSingle();
        const recPayload = {
          collection_id: collectionId,
          collection_category: r.collectionCategory || collectionCategory || null,
          module_type: modType,
          full_name: fullName,
          first_name: split.firstName,
          middle_name: split.middleName,
          surname: split.surname,
          name_variants: expandNameVariants(split.firstName, split.middleName, split.surname),
          surname_soundex: soundex(split.surname),
          first_name_soundex: soundex(split.firstName),
          event_date: cleanNullableStr(r.eventDate, 60),
          event_year: eventYear,
          event_location: cleanNullableStr(r.eventLocation, 200),
          country: cleanNullableStr(r.country, 100),
          state_province: cleanNullableStr(r.stateProvince, 100),
          reference_code: cleanNullableStr(r.referenceCode, 140),
          source_title: cleanNullableStr(r.sourceTitle, 220) ?? sourceLabel,
          source_url: cleanSafeUrl(r.sourceUrl),
          transcript: cleanNullableStr(r.transcript, 6e3),
          is_living: false,
          is_private: false,
          is_public: true,
          dedupe_hash: dedupeHash,
          created_by: user.uid
        };
        let inserted = await supabase.from("historical_records").insert(recPayload).select("id").single();
        if (inserted.error && isMissingColumnError(inserted.error)) {
          delete recPayload.collection_category;
          inserted = await supabase.from("historical_records").insert(recPayload).select("id").single();
        }
        if (!inserted.error && inserted.data?.id) {
          importedCount++;
          await insertModuleDetails(supabase, inserted.data.id, modType, r.details || {}, {
            eventYear,
            eventDate: r.eventDate || null,
            fullName
          });
          if (recPayload.source_title || recPayload.source_url || recPayload.reference_code) {
            await supabase.from("source_citations").insert({
              record_id: inserted.data.id,
              collection_id: collectionId,
              citation_text: String(recPayload.source_title || sourceLabel),
              source_title: String(recPayload.source_title || sourceLabel),
              source_url: recPayload.source_url,
              reference_code: recPayload.reference_code,
              confidence: "secondary",
              created_by: user.uid
            });
          }
          if (existingDup.data?.id) {
            duplicateCount++;
            await supabase.from("record_duplicates").insert({
              primary_record_id: existingDup.data.id,
              duplicate_record_id: inserted.data.id,
              dedupe_hash: dedupeHash,
              reason: `Matching ${sourceLabel} sync entry.`,
              confidence: 0.9,
              status: "pending"
            });
          }
        }
      }
      if (collectionId && importedCount > 0) {
        const colCount = await supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("collection_id", collectionId);
        await supabase.from("historical_collections").update({ record_count: colCount.count ?? 0, updated_at: (/* @__PURE__ */ new Date()).toISOString() }).eq("id", collectionId);
      }
      if (jobRes.data?.id) {
        await supabase.from("import_jobs").update({
          imported_rows: importedCount,
          duplicate_rows: duplicateCount,
          status: "completed",
          completed_at: (/* @__PURE__ */ new Date()).toISOString()
        }).eq("id", jobRes.data.id);
      }
      await supabase.from("api_integrations").update({
        last_synced_at: (/* @__PURE__ */ new Date()).toISOString(),
        last_status: `Imported ${importedCount} record(s) for "${queryTerm}"`
      }).eq("provider_key", providerKey);
      await writeAuditLog(supabase, user, "api_sync", "api_integrations", providerKey, {
        queryTerm,
        importedCount,
        duplicateCount
      });
      return res.json({
        providerKey,
        fetchedCount: recordsToInsert.length,
        importedCount,
        duplicateCount
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "External archive sync failed.";
      await supabase.from("api_integrations").update({ last_synced_at: (/* @__PURE__ */ new Date()).toISOString(), last_status: `Error: ${msg.slice(0, 120)}` }).eq("provider_key", providerKey);
      return res.status(502).json({ error: msg });
    }
  });
  app.get("/api/historical-db/admin/overview", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase } = ctx;
    const dupFilter = cleanStr(req.query.dupStatus || "pending", 30);
    try {
      let dupsQuery = supabase.from("record_duplicates").select(
        "*, primary:primary_record_id(id, full_name, module_type, birth_year, death_year, event_year, event_location, birth_place, source_title, source_url, reference_code), duplicate:duplicate_record_id(id, full_name, module_type, birth_year, death_year, event_year, event_location, birth_place, source_title, source_url, reference_code)"
      ).order("created_at", { ascending: false }).limit(80);
      if (dupFilter && dupFilter !== "all" && VALID_DUP_STATUSES.has(dupFilter)) {
        dupsQuery = dupsQuery.eq("status", dupFilter);
      }
      const [
        collectionsRes,
        reposRes,
        jobsRes,
        dupsRes,
        pendingDupCountRes,
        integrationsRes,
        citationsRes,
        auditRes,
        livingCountRes,
        privateCountRes,
        totalCountRes
      ] = await Promise.all([
        supabase.from("historical_collections").select("*").order("created_at", { ascending: false }).limit(200),
        supabase.from("archive_repositories").select("*").order("name", { ascending: true }).limit(200),
        supabase.from("import_jobs").select("*").order("started_at", { ascending: false }).limit(80),
        dupsQuery,
        supabase.from("record_duplicates").select("id", { count: "exact", head: true }).eq("status", "pending"),
        supabase.from("api_integrations").select("*").order("display_name", { ascending: true }),
        supabase.from("source_citations").select("*").order("created_at", { ascending: false }).limit(80),
        supabase.from("audit_logs").select("*").order("created_at", { ascending: false }).limit(40),
        supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("is_living", true),
        supabase.from("historical_records").select("id", { count: "exact", head: true }).eq("is_private", true),
        supabase.from("historical_records").select("id", { count: "exact", head: true })
      ]);
      const integrationKeyStatus = {};
      for (const item of integrationsRes.data || []) {
        const envName = item.auth_env_var;
        integrationKeyStatus[item.provider_key] = envName ? Boolean((process.env[envName] || "").trim()) : true;
      }
      return res.json({
        stats: {
          totalRecords: totalCountRes.count ?? 0,
          livingProtectedCount: livingCountRes.count ?? 0,
          privateCount: privateCountRes.count ?? 0,
          collectionsCount: collectionsRes.data?.length ?? 0,
          pendingDuplicatesCount: pendingDupCountRes.count ?? 0
        },
        collections: collectionsRes.data || [],
        repositories: reposRes.data || [],
        importJobs: jobsRes.data || [],
        duplicates: dupsRes.data || [],
        integrations: integrationsRes.data || [],
        integrationKeyStatus,
        citations: citationsRes.data || [],
        auditLogs: auditRes.data || []
      });
    } catch (err) {
      console.error("Admin overview error:", err);
      return res.status(500).json({ error: "Failed to load administrator overview." });
    }
  });
  app.patch("/api/historical-db/admin/duplicates/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid duplicate id." });
    const status = cleanStr(req.body?.status, 30);
    if (!VALID_DUP_STATUSES.has(status)) return res.status(400).json({ error: "Invalid status." });
    const deleteDuplicateRecord = Boolean(req.body?.deleteDuplicateRecord);
    const { supabase, user } = ctx;
    const { data: existingDup } = await supabase.from("record_duplicates").select("id, duplicate_record_id, primary_record_id").eq("id", req.params.id).maybeSingle();
    const { data, error } = await supabase.from("record_duplicates").update({
      status: deleteDuplicateRecord ? "merged" : status,
      reviewed_by: user.email || user.uid,
      reviewed_at: (/* @__PURE__ */ new Date()).toISOString()
    }).eq("id", req.params.id).select("*").single();
    if (error) return res.status(500).json({ error: "Failed to update duplicate status." });
    if (deleteDuplicateRecord && existingDup?.duplicate_record_id && existingDup.duplicate_record_id !== existingDup.primary_record_id) {
      await supabase.from("historical_records").delete().eq("id", existingDup.duplicate_record_id);
    }
    await writeAuditLog(supabase, user, "review_duplicate", "record_duplicates", req.params.id, {
      status,
      deleteDuplicateRecord
    });
    return res.json({ duplicate: data });
  });
  app.delete("/api/historical-db/admin/records/:id", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    if (!isUuid(req.params.id)) return res.status(400).json({ error: "Invalid record id." });
    const { supabase, user } = ctx;
    const { error } = await supabase.from("historical_records").delete().eq("id", req.params.id);
    if (error) return res.status(500).json({ error: "Failed to delete record." });
    await writeAuditLog(supabase, user, "delete_record", "historical_records", req.params.id);
    return res.json({ ok: true });
  });
  app.get("/api/historical-db/admin/backup", async (req, res) => {
    const ctx = await requireAdmin(req, res);
    if (!ctx) return;
    const { supabase, user } = ctx;
    try {
      const [migrations, repositories, collections, records, citations, importJobs] = await Promise.all([
        supabase.from("schema_migrations").select("*"),
        supabase.from("archive_repositories").select("*").limit(1e3),
        supabase.from("historical_collections").select("*").limit(1e3),
        supabase.from("historical_records").select("*").limit(5e3),
        supabase.from("source_citations").select("*").limit(5e3),
        supabase.from("import_jobs").select("*").order("started_at", { ascending: false }).limit(500)
      ]);
      await writeAuditLog(supabase, user, "export_backup", "database", null, {
        recordsCount: records.data?.length ?? 0
      });
      const snapshot = {
        exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
        exportedBy: user.email || user.uid,
        schemaMigrations: migrations.data || [],
        repositories: repositories.data || [],
        collections: collections.data || [],
        records: records.data || [],
        citations: citations.data || [],
        importJobs: importJobs.data || []
      };
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="heritage-ledger-supabase-backup-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json"`
      );
      return res.send(JSON.stringify(snapshot, null, 2));
    } catch {
      return res.status(500).json({ error: "Failed to export database backup." });
    }
  });
  registerSourceConnectorRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl
  });
  registerMediaArchiveRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isUuid,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanFilterToken,
    cleanSafeUrl,
    cleanStrArray
  });
  registerInternationalRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    isMissingColumnError,
    cleanStr,
    cleanNullableStr,
    cleanStrArray
  });
  registerCommunityContributionRoutes(app, {
    getSupabaseClient,
    verifyFirebaseUser,
    isAdminUser,
    requireAdmin,
    writeAuditLog,
    cleanStr,
    cleanNullableStr,
    cleanSafeUrl
  });
}

// server.ts
function getAi() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function getAudioAi() {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    apiVersion: "v1beta",
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
var ALLOWED_AUDIO_MIME_TYPES = /* @__PURE__ */ new Set([
  "audio/webm",
  "audio/mp3",
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/aac",
  "audio/flac"
]);
function isExcludedFamilySearchUrl(url) {
  if (!url) return false;
  return url.toLowerCase().includes("familysearch.org");
}
var ARCHIVE_HEADERS2 = {
  "User-Agent": "HeritageLedger/1.0 (https://heritage-ledger.app; archival-research)",
  Accept: "application/json"
};
var FAST_MODEL = "gemini-3.5-flash-lite";
var COOLDOWN_MS = 10 * 60 * 1e3;
var searchGroundingCooldownUntil = 0;
var heliumCooldownUntil = 0;
function isQuotaErrorMessage(msg) {
  const lower = msg.toLowerCase();
  return lower.includes("429") || lower.includes("quota") || lower.includes("rate limit") || lower.includes("resource_exhausted");
}
function formatGeminiError(err, fallback) {
  const raw = err instanceof Error ? err.message : fallback;
  const lower = raw.toLowerCase();
  const isTimeout = lower.includes("timed out") || lower.includes("timeout") || lower.includes("abort");
  const isQuota = isQuotaErrorMessage(raw);
  if (isQuota) {
    return {
      message: "AI synthesis is temporarily paused because the Gemini free-tier quota limit was reached. You can select a billing-enabled key in Settings > Secrets to restore AI summaries.",
      status: 429,
      isQuota: true,
      isTimeout: false
    };
  }
  if (isTimeout) {
    return {
      message: "AI research took too long to respond and timed out. Please try again in a moment.",
      status: 504,
      isQuota: false,
      isTimeout: true
    };
  }
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      message: "Please check your Gemini API key configuration in Settings > Secrets.",
      status: 403,
      isQuota: false,
      isTimeout: false
    };
  }
  return {
    message: raw || fallback,
    status: 502,
    isQuota: false,
    isTimeout: false
  };
}
function withTimeout(promise, ms, label) {
  let timer;
  const timeoutPromise = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1e3)}s.`));
    }, ms);
  });
  promise.catch(() => {
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}
var CATEGORY_PROMPT_GUIDES = {
  all: "census indexes, newspapers, obituaries, Find a Grave, WikiTree, Wikidata, Library of Congress, Internet Archive, and National Archives",
  census: "historical federal and state census records (1790\u20131950), enumeration districts, household listings, city directories, and residency records",
  military: "military service records, draft registration cards (WWI/WWII), enlistment rolls, pension files, unit histories, medals, and veteran burial registries",
  obituary: "obituaries, death notices, funeral home records, memorial tributes, and local newspaper death announcements",
  cemetery: "Find a Grave, BillionGraves, cemetery burial indexes, headstone inscriptions, plot records, and veteran markers",
  immigration: "ship passenger manifests, Ellis Island / Castle Garden / port arrival lists, naturalization declarations, petitions, and passport applications",
  newspaper: "Chronicling America, historic newspapers, marriage announcements, birth notices, society pages, and local news articles",
  probate: "wills, probate court dockets, estate inventories, land deeds, tax rolls, and property transfers",
  surname: "surname etymology, linguistic origins, historical geographic distribution, earliest documented bearers, and variant spellings",
  vital: "birth certificates/indexes, marriage licenses/bonds, divorce decrees, death certificates, and parish/church registers",
  place: "historical town/county chronicles, historic landmarks, old street maps, parish boundaries, and local archival repositories"
};
async function fetchPublicWebApis(queryText, options = {}) {
  const results = [];
  const encoded = encodeURIComponent(queryText);
  const { deepMode = false, category = "all" } = options;
  const timeoutMs = deepMode ? 6500 : 4500;
  const maxRows = deepMode ? 6 : 4;
  const tasks = [
    // 1. Wikipedia REST / Action Search API
    (async () => {
      try {
        const res = await fetch(
          `https://en.wikipedia.org/w/api.php?action=query&list=search&srlimit=${maxRows}&format=json&origin=*&srsearch=${encoded}`,
          { headers: ARCHIVE_HEADERS2, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return;
        const data = await res.json();
        for (const item of data.query?.search ?? []) {
          const cleanSnippet = item.snippet.replace(/<[^>]+>/g, "").trim();
          const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, "_"))}`;
          if (!isExcludedFamilySearchUrl(url)) {
            results.push({
              candidateName: item.title,
              birthDate: "",
              birthPlace: "",
              deathDate: "",
              deathPlace: "",
              occupation: "",
              spouseName: "",
              parentNames: "",
              summary: cleanSnippet,
              sourceTitle: `Wikipedia Biographical Index: ${item.title}`,
              sourceUrl: url,
              recordType: "Biographical Archive",
              confidence: "secondary"
            });
          }
        }
      } catch {
      }
    })(),
    // 2. Library of Congress Modern JSON Search API
    (async () => {
      try {
        const res = await fetch(
          `https://www.loc.gov/search/?fo=json&c=${maxRows}&q=${encoded}`,
          { headers: ARCHIVE_HEADERS2, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return;
        const data = await res.json();
        for (const item of data.results ?? []) {
          const url = item.url || "";
          if (url && !isExcludedFamilySearchUrl(url)) {
            results.push({
              candidateName: item.title || queryText,
              birthDate: item.date || "",
              birthPlace: "",
              deathDate: "",
              deathPlace: "",
              occupation: "",
              spouseName: "",
              parentNames: "",
              summary: item.description && item.description[0] || "Library of Congress digitized historical record.",
              sourceTitle: `Library of Congress: ${item.title || "Archival Record"}`,
              sourceUrl: url,
              recordType: "National Archive (LOC)",
              confidence: "primary"
            });
          }
        }
      } catch {
      }
    })(),
    // 3. Internet Archive Advanced Search JSON API
    (async () => {
      try {
        const res = await fetch(
          `https://archive.org/advancedsearch.php?q=${encoded}+AND+mediatype:(texts)&fl[]=identifier,title,date,description&rows=${maxRows}&output=json`,
          { headers: ARCHIVE_HEADERS2, signal: AbortSignal.timeout(timeoutMs) }
        );
        if (!res.ok) return;
        const data = await res.json();
        for (const doc of data.response?.docs ?? []) {
          if (!doc.identifier) continue;
          const url = `https://archive.org/details/${encodeURIComponent(doc.identifier)}`;
          const desc = Array.isArray(doc.description) ? doc.description[0] : doc.description;
          results.push({
            candidateName: doc.title || queryText,
            birthDate: doc.date || "",
            birthPlace: "",
            deathDate: "",
            deathPlace: "",
            occupation: "",
            spouseName: "",
            parentNames: "",
            summary: (desc || "Digitized archival text or city directory on Internet Archive.").slice(0, 320),
            sourceTitle: `Internet Archive: ${doc.title || doc.identifier}`,
            sourceUrl: url,
            recordType: "Digitized Directory / Book",
            confidence: "secondary"
          });
        }
      } catch {
      }
    })()
  ];
  if (deepMode || category === "newspaper" || category === "obituary" || category === "military") {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://chroniclingamerica.loc.gov/search/pages/results/?andtext=${encoded}&format=json&rows=4`,
            { headers: ARCHIVE_HEADERS2, signal: AbortSignal.timeout(timeoutMs) }
          );
          if (!res.ok) return;
          const data = await res.json();
          for (const item of data.items ?? []) {
            if (!item.id) continue;
            const url = `https://chroniclingamerica.loc.gov${item.id.startsWith("/") ? "" : "/"}${item.id}`;
            if (isExcludedFamilySearchUrl(url)) continue;
            const place = [...item.city ?? [], ...item.state ?? []].filter(Boolean).join(", ");
            const rawDate = item.date || "";
            const prettyDate = rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate;
            results.push({
              candidateName: item.title || queryText,
              birthDate: prettyDate,
              birthPlace: place,
              deathDate: "",
              deathPlace: "",
              occupation: "",
              spouseName: "",
              parentNames: "",
              summary: (item.ocr_eng || "Historic newspaper page indexed by Chronicling America.").replace(/\s+/g, " ").trim().slice(0, 320),
              sourceTitle: `Historic Newspaper: ${item.title || "Chronicling America"}${prettyDate ? ` (${prettyDate})` : ""}`,
              sourceUrl: url,
              recordType: "Historic Newspaper",
              confidence: "primary"
            });
          }
        } catch {
        }
      })()
    );
  }
  if (deepMode) {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://openlibrary.org/search.json?q=${encoded}&limit=4`,
            { headers: ARCHIVE_HEADERS2, signal: AbortSignal.timeout(timeoutMs) }
          );
          if (!res.ok) return;
          const data = await res.json();
          for (const doc of data.docs ?? []) {
            if (!doc.key || !doc.title) continue;
            const url = `https://openlibrary.org${doc.key}`;
            const authors = (doc.author_name ?? []).slice(0, 2).join(", ");
            const subjects = (doc.subject ?? []).slice(0, 4).join(", ");
            results.push({
              candidateName: doc.title,
              birthDate: doc.first_publish_year ? String(doc.first_publish_year) : "",
              birthPlace: "",
              deathDate: "",
              deathPlace: "",
              occupation: "",
              spouseName: "",
              parentNames: "",
              summary: [
                authors ? `Author: ${authors}.` : "",
                subjects ? `Topics: ${subjects}.` : "Published historical or genealogical volume indexed in Open Library."
              ].filter(Boolean).join(" ").slice(0, 320),
              sourceTitle: `Open Library: ${doc.title}`,
              sourceUrl: url,
              recordType: "Historical Publication",
              confidence: "secondary"
            });
          }
        } catch {
        }
      })()
    );
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encoded}&language=en&format=json&limit=4`,
            { headers: ARCHIVE_HEADERS2, signal: AbortSignal.timeout(timeoutMs) }
          );
          if (!res.ok) return;
          const data = await res.json();
          for (const item of data.search ?? []) {
            if (!item.id || !item.label) continue;
            const url = `https://www.wikidata.org/wiki/${encodeURIComponent(item.id)}`;
            results.push({
              candidateName: item.label,
              birthDate: "",
              birthPlace: "",
              deathDate: "",
              deathPlace: "",
              occupation: "",
              spouseName: "",
              parentNames: "",
              summary: item.description || "Structured historical entity recorded in Wikidata.",
              sourceTitle: `Wikidata Entity: ${item.label} (${item.id})`,
              sourceUrl: url,
              recordType: "Wikidata Index",
              confidence: "secondary"
            });
          }
        } catch {
        }
      })()
    );
  }
  await Promise.all(tasks);
  return results;
}
function workerJsonParser(req, res, next) {
  if (req.body !== void 0) return next();
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "DELETE") return next();
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!contentType.includes("application/json") && !contentType.includes("+json")) return next();
  const maxBytes = 2 * 1024 * 1024;
  const chunks = [];
  let totalBytes = 0;
  let aborted = false;
  req.on("data", (chunk) => {
    if (aborted) return;
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    totalBytes += buf.length;
    if (totalBytes > maxBytes) {
      aborted = true;
      res.status(413).json({ error: "Request payload too large." });
      return;
    }
    chunks.push(buf);
  });
  req.on("end", () => {
    if (aborted) return;
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if (!raw) {
      req.body = {};
      return next();
    }
    try {
      req.body = JSON.parse(raw);
      return next();
    } catch {
      return res.status(400).json({ error: "Invalid JSON request body." });
    }
  });
  req.on("error", (err) => {
    if (!aborted) next(err);
  });
}
function createApp(options = {}) {
  const app = express();
  app.set("trust proxy", 1);
  if (options.workerMode) {
    app.use(workerJsonParser);
  } else {
    app.use(express.json({ limit: "2mb", type: ["application/json", "application/*+json"] }));
  }
  const fsSessionCookieBase = {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/"
  };
  const fsStateCookieBase = {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: FAMILYSEARCH_CALLBACK_PATH
  };
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/familysearch/auth/url", (_req, res) => {
    const clientId = process.env["FAMILYSEARCH_CLIENT_ID"]?.trim();
    if (!clientId) {
      return res.status(500).json({
        error: "FAMILYSEARCH_CLIENT_ID is not configured in Settings > Secrets."
      });
    }
    if (clientId.length < 8) {
      return res.status(400).json({
        error: `FAMILYSEARCH_CLIENT_ID looks incomplete (${clientId.length} characters). Replace it in Settings > Secrets with your full registered FamilySearch App Key from developers.familysearch.org.`
      });
    }
    if (/^[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/.test(clientId)) {
      return res.status(400).json({
        error: "FAMILYSEARCH_CLIENT_ID looks like a 7-character Person ID (XXXX-XXX), not an OAuth App Key. Replace it in Settings > Secrets with your registered App Key from developers.familysearch.org."
      });
    }
    const { state, nonce, codeChallenge } = createOAuthState();
    res.cookie(FAMILYSEARCH_STATE_COOKIE_NAME, nonce, {
      ...fsStateCookieBase,
      maxAge: 10 * 60 * 1e3
    });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getFamilySearchRedirectUri(options.workerMode),
      response_type: "code",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256"
    });
    const customScope = process.env["FAMILYSEARCH_SCOPE"]?.trim();
    if (customScope) {
      params.set("scope", customScope);
    }
    return res.json({
      url: `${getFamilySearchAuthUrl()}?${params.toString()}`
    });
  });
  app.get(
    [FAMILYSEARCH_CALLBACK_PATH, `${FAMILYSEARCH_CALLBACK_PATH}/`],
    async (req, res) => {
      const error = typeof req.query["error"] === "string" ? req.query["error"] : void 0;
      const errorDescription = typeof req.query["error_description"] === "string" ? req.query["error_description"] : void 0;
      const code = typeof req.query["code"] === "string" ? req.query["code"] : void 0;
      const state = typeof req.query["state"] === "string" ? req.query["state"] : void 0;
      const cookies = parseCookies(req.headers.cookie);
      const stateNonce = cookies[FAMILYSEARCH_STATE_COOKIE_NAME];
      res.clearCookie(FAMILYSEARCH_STATE_COOKIE_NAME, fsStateCookieBase);
      if (error) {
        const msg = error === "access_denied" ? "FamilySearch sign-in was cancelled." : errorDescription || error;
        return res.status(400).type("html").send(renderOAuthCallbackHtml(false, msg));
      }
      const stateCheck = consumeOAuthState(state, stateNonce);
      if (!code || !stateCheck.valid) {
        return res.status(400).type("html").send(
          renderOAuthCallbackHtml(
            false,
            "Invalid or expired FamilySearch OAuth state. Please try again."
          )
        );
      }
      const clientId = process.env["FAMILYSEARCH_CLIENT_ID"]?.trim() || "";
      const clientSecret = process.env["FAMILYSEARCH_CLIENT_SECRET"]?.trim() || "";
      if (!clientId) {
        return res.status(500).type("html").send(renderOAuthCallbackHtml(false, "FAMILYSEARCH_CLIENT_ID is missing."));
      }
      try {
        const tokenBody = new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          redirect_uri: getFamilySearchRedirectUri(options.workerMode),
          code_verifier: stateCheck.codeVerifier
        });
        if (clientSecret) {
          tokenBody.set("client_secret", clientSecret);
        }
        const tokenResp = await fetch(getFamilySearchTokenUrl(), {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded"
          },
          body: tokenBody.toString(),
          signal: AbortSignal.timeout(12e3)
        });
        const rawText = await tokenResp.text();
        let tokenData = {};
        try {
          tokenData = JSON.parse(rawText);
        } catch {
          tokenData = {};
        }
        if (!tokenResp.ok || !tokenData.access_token) {
          throw new Error(
            tokenData.error_description || tokenData.error || `Token exchange failed (HTTP ${tokenResp.status})`
          );
        }
        const sessionId = crypto4.randomBytes(32).toString("hex");
        const expiresInMs = typeof tokenData.expires_in === "number" && tokenData.expires_in > 0 ? tokenData.expires_in * 1e3 : void 0;
        saveFamilySearchSession(sessionId, {
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token,
          ttlMs: expiresInMs
        });
        res.cookie(FAMILYSEARCH_SESSION_COOKIE_NAME, sessionId, {
          ...fsSessionCookieBase,
          maxAge: 7 * 24 * 60 * 60 * 1e3
        });
        return res.type("html").send(renderOAuthCallbackHtml(true));
      } catch (err) {
        console.error("FamilySearch OAuth callback error:", err);
        const msg = err instanceof Error ? err.message : "FamilySearch token exchange failed.";
        return res.status(500).type("html").send(renderOAuthCallbackHtml(false, msg));
      }
    }
  );
  async function resolveCurrentTreePersonId(apiBase, accessToken) {
    const curResp = await fetch(`${apiBase}/platform/tree/current-person`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/x-gedcomx-v1+json, application/json"
      },
      redirect: "manual",
      signal: AbortSignal.timeout(8e3)
    });
    if (curResp.status === 401) {
      return { personId: "", unauthorized: true };
    }
    const entityIdHeader = curResp.headers.get("x-entity-id") || curResp.headers.get("x-entity-forwarded-id");
    if (entityIdHeader && entityIdHeader.trim()) {
      return { personId: entityIdHeader.trim() };
    }
    const locationHeader = curResp.headers.get("location") || "";
    const locMatch = locationHeader.match(/\/persons\/([^/?#]+)/i);
    if (locMatch?.[1]) {
      return { personId: decodeURIComponent(locMatch[1]) };
    }
    if (curResp.ok) {
      const curData = await curResp.json();
      const id = curData.persons?.[0]?.id || "";
      if (id) return { personId: id };
    }
    return { personId: "" };
  }
  app.get("/api/familysearch/auth/status", async (req, res) => {
    const rawClientId = process.env["FAMILYSEARCH_CLIENT_ID"]?.trim() || "";
    const clientIdTooShort = rawClientId.length > 0 && rawClientId.length < 8;
    const clientIdLooksLikePid = /^[A-Za-z0-9]{4}-[A-Za-z0-9]{3}$/.test(rawClientId);
    const configured = Boolean(rawClientId) && !clientIdTooShort && !clientIdLooksLikePid;
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    let session = getFamilySearchSession(sid);
    if (session && (!session.user || !session.user.personId)) {
      const apiBase = getFamilySearchApiBase();
      let summary = { ...session.user ?? {} };
      try {
        if (!session.user) {
          const userResp = await fetch(`${apiBase}/platform/users/current`, {
            headers: {
              Authorization: `Bearer ${session.accessToken}`,
              Accept: "application/x-fs-v1+json, application/json"
            },
            signal: AbortSignal.timeout(7e3)
          });
          if (userResp.status === 401) {
            deleteFamilySearchSession(sid);
            res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
            session = null;
          } else if (userResp.ok) {
            const userData = await userResp.json();
            const u = userData.users?.[0];
            if (u) {
              summary = {
                id: u.id,
                contactName: u.contactName,
                displayName: u.displayName || u.contactName,
                email: u.email,
                personId: u.personId,
                treeUserId: u.treeUserId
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
      }
    }
    return res.json({
      configured,
      connected: Boolean(session),
      environment: getFamilySearchEnvironment(),
      authUrl: getFamilySearchAuthUrl(),
      redirectUri: getFamilySearchRedirectUri(options.workerMode),
      user: session?.user ?? null
    });
  });
  app.get("/api/familysearch/current-person", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
      if (resolved.unauthorized) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (!resolved.personId) {
        return res.status(404).json({
          error: "No FamilySearch Tree person profile was returned for this account."
        });
      }
      if (sid && session.user?.personId !== resolved.personId) {
        updateFamilySearchSessionUser(sid, {
          ...session.user ?? {},
          personId: resolved.personId
        });
      }
      const personResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(resolved.personId)}`,
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json"
          },
          signal: AbortSignal.timeout(8e3)
        }
      );
      if (personResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (!personResp.ok) {
        return res.status(personResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch person lookup returned HTTP ${personResp.status}.`
        });
      }
      const data = await personResp.json();
      return res.json({
        personId: resolved.personId,
        person: data.persons?.[0] ?? null
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to resolve FamilySearch current person."
      });
    }
  });
  app.get("/api/familysearch/persons", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const rawPids = typeof req.query["pids"] === "string" ? req.query["pids"] : "";
    const pidList = rawPids.split(",").map((id) => id.trim()).filter((id) => /^[A-Za-z0-9-]+$/.test(id)).slice(0, 25);
    const apiBase = getFamilySearchApiBase();
    const targetUrl = pidList.length > 0 ? `${apiBase}/platform/tree/persons?pids=${encodeURIComponent(pidList.join(","))}` : `${apiBase}/platform/tree/persons`;
    try {
      const personsResp = await fetch(targetUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          Accept: "application/x-fs-v1+json"
        },
        signal: AbortSignal.timeout(1e4)
      });
      if (personsResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (!personsResp.ok) {
        return res.status(personsResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch persons lookup returned HTTP ${personsResp.status}.`
        });
      }
      const data = await personsResp.json();
      return res.json({
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to read FamilySearch tree persons."
      });
    }
  });
  function sanitizeGedcomXPerson(raw) {
    if (!raw || typeof raw !== "object") return null;
    const obj = raw;
    const living = typeof obj["living"] === "boolean" ? obj["living"] : true;
    const out = { living };
    if (typeof obj["id"] === "string" && /^[A-Za-z0-9-]+$/.test(obj["id"].trim())) {
      out["id"] = obj["id"].trim().slice(0, 64);
    }
    const genderObj = obj["gender"];
    if (genderObj && typeof genderObj.type === "string") {
      const gt = genderObj.type.trim();
      if (gt === "http://gedcomx.org/Male" || gt === "http://gedcomx.org/Female" || gt === "http://gedcomx.org/Unknown") {
        out["gender"] = { type: gt };
      }
    }
    if (Array.isArray(obj["names"]) && obj["names"].length > 0) {
      const firstNameEntry = obj["names"][0];
      const fullText = String(firstNameEntry?.nameForms?.[0]?.fullText ?? "").trim().slice(0, 160);
      if (fullText) {
        out["names"] = [
          {
            type: "http://gedcomx.org/BirthName",
            nameForms: [{ fullText }]
          }
        ];
      }
    }
    if (Array.isArray(obj["facts"]) && obj["facts"].length > 0) {
      const cleanFacts = [];
      for (const f of obj["facts"].slice(0, 4)) {
        if (!f || typeof f !== "object") continue;
        const fObj = f;
        const fType = String(fObj.type ?? "").trim();
        if (fType !== "http://gedcomx.org/Birth" && fType !== "http://gedcomx.org/Death") {
          continue;
        }
        const factPayload = { type: fType };
        const dateOrig = String(fObj.date?.original ?? "").trim().slice(0, 60);
        const placeOrig = String(fObj.place?.original ?? "").trim().slice(0, 160);
        if (dateOrig) factPayload["date"] = { original: dateOrig };
        if (placeOrig) factPayload["place"] = { original: placeOrig };
        if (dateOrig || placeOrig) cleanFacts.push(factPayload);
      }
      if (cleanFacts.length > 0) out["facts"] = cleanFacts;
    }
    const attrObj = obj["attribution"];
    if (attrObj && typeof attrObj.changeMessage === "string" && attrObj.changeMessage.trim()) {
      out["attribution"] = { changeMessage: attrObj.changeMessage.trim().slice(0, 500) };
    }
    return out;
  }
  function buildSanitizedPersonsList(body, forcedPid) {
    let personsPayload = [];
    if (Array.isArray(body["persons"])) {
      personsPayload = body["persons"].slice(0, 5).map(sanitizeGedcomXPerson).filter((p) => p !== null);
    } else if (typeof body["living"] === "boolean" || typeof body["firstName"] === "string") {
      const living = typeof body["living"] === "boolean" ? body["living"] : true;
      const fullName = `${String(body["firstName"] ?? "").trim()} ${String(body["lastName"] ?? "").trim()}`.trim();
      const genderStr = String(body["gender"] ?? "").toLowerCase();
      const genderType = genderStr === "male" ? "http://gedcomx.org/Male" : genderStr === "female" ? "http://gedcomx.org/Female" : "http://gedcomx.org/Unknown";
      const built = {
        living,
        gender: { type: genderType }
      };
      if (fullName) {
        built["names"] = [
          {
            type: "http://gedcomx.org/BirthName",
            nameForms: [{ fullText: fullName.slice(0, 160) }]
          }
        ];
      }
      const reason = String(body["reason"] ?? "").trim().slice(0, 500);
      if (reason) {
        built["attribution"] = { changeMessage: reason };
      }
      personsPayload = [built];
    }
    if (forcedPid && personsPayload.length > 0) {
      personsPayload[0] = { ...personsPayload[0], id: forcedPid };
    }
    return personsPayload;
  }
  app.post("/api/familysearch/persons", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const body = req.body ?? {};
    const personsPayload = buildSanitizedPersonsList(body);
    if (personsPayload.length === 0) {
      return res.status(400).json({
        error: "Provide a valid persons array or living/name fields."
      });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const createResp = await fetch(`${apiBase}/platform/tree/persons`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${session.accessToken}`,
          "Content-Type": "application/x-gedcomx-v1+json",
          Accept: "application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json"
        },
        body: JSON.stringify({ persons: personsPayload }),
        signal: AbortSignal.timeout(12e3)
      });
      if (createResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      const rawText = await createResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!createResp.ok) {
        return res.status(createResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch person creation returned HTTP ${createResp.status}.`
        });
      }
      const location = createResp.headers.get("location") || "";
      const entityId = createResp.headers.get("x-entity-id") || location.match(/\/persons\/([^/?#]+)/i)?.[1] || "";
      return res.status(createResp.status === 201 ? 201 : 200).json({
        ok: true,
        personId: entityId,
        location,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to create FamilySearch tree person."
      });
    }
  });
  app.head("/api/familysearch/persons/:pid", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).end();
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).end();
    }
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json"
    };
    const ifNoneMatch = typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"].replace(/[\r\n]+/g, "").trim().slice(0, 200) : "";
    const ifModifiedSince = typeof req.headers["if-modified-since"] === "string" ? req.headers["if-modified-since"].replace(/[\r\n]+/g, "").trim().slice(0, 100) : "";
    if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;
    if (ifModifiedSince) headers["If-Modified-Since"] = ifModifiedSince;
    const apiBase = getFamilySearchApiBase();
    try {
      const headResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: "HEAD",
          headers,
          signal: AbortSignal.timeout(8e3)
        }
      );
      if (headResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).end();
      }
      const safeHeaderNames = [
        ["etag", "ETag"],
        ["last-modified", "Last-Modified"],
        ["cache-control", "Cache-Control"],
        ["allow", "Allow"],
        ["x-entity-id", "X-Entity-Id"],
        ["content-type", "Content-Type"],
        ["vary", "Vary"]
      ];
      for (const [srcName, dstName] of safeHeaderNames) {
        const val = headResp.headers.get(srcName);
        if (val) {
          res.setHeader(dstName, val.replace(/[\r\n]+/g, "").slice(0, 500));
        }
      }
      if (headResp.status === 304 || headResp.status === 403 || headResp.status === 404 || headResp.status === 410) {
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
  app.get("/api/familysearch/persons/:pid", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const personResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (personResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (personResp.status === 404 || personResp.status === 410) {
        return res.status(personResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      if (!personResp.ok) {
        return res.status(personResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch person lookup returned HTTP ${personResp.status}.`
        });
      }
      const data = await personResp.json();
      return res.json({
        personId: pid,
        person: data.persons?.[0] ?? null,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch tree person."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const body = req.body ?? {};
    const personsPayload = buildSanitizedPersonsList(body, pid);
    const outgoingBody = personsPayload.length > 0 ? JSON.stringify({ persons: personsPayload }) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const updateResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json",
            "Content-Type": "application/x-gedcomx-v1+json"
          },
          body: outgoingBody,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (updateResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (updateResp.status === 404 || updateResp.status === 410) {
        return res.status(updateResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await updateResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!updateResp.ok) {
        return res.status(updateResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch person update returned HTTP ${updateResp.status}.`
        });
      }
      const location = updateResp.headers.get("location") || "";
      const entityId = updateResp.headers.get("x-entity-id") || location.match(/\/persons\/([^/?#]+)/i)?.[1] || pid;
      return res.status(updateResp.status === 204 ? 200 : updateResp.status).json({
        ok: true,
        personId: entityId,
        location,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update FamilySearch tree person."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const deleteResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (deleteResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (deleteResp.status === 404 || deleteResp.status === 410) {
        return res.status(deleteResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await deleteResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!deleteResp.ok) {
        return res.status(deleteResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch person deletion returned HTTP ${deleteResp.status}.`
        });
      }
      return res.status(deleteResp.status === 204 ? 200 : deleteResp.status).json({
        ok: true,
        personId: pid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch tree person."
      });
    }
  });
  app.get("/api/familysearch/persons/:pid/children", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const childrenResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/children`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (childrenResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (childrenResp.status === 404 || childrenResp.status === 410) {
        return res.status(childrenResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      if (childrenResp.status === 204) {
        return res.json({
          personId: pid,
          children: [],
          persons: [],
          childAndParentsRelationships: [],
          relationships: [],
          sourceDescriptions: []
        });
      }
      if (!childrenResp.ok) {
        return res.status(childrenResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch children lookup returned HTTP ${childrenResp.status}.`
        });
      }
      const rawText = await childrenResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      const persons = data.persons ?? [];
      return res.json({
        personId: pid,
        children: persons,
        persons,
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person children."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/tree-person-reference/:tprid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const tprid = String(req.params["tprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(tprid) || tprid.includes("..") || tprid.length > 128) {
      return res.status(400).json({ error: "Invalid Tree Person Reference ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/tree-person-reference/${encodeURIComponent(tprid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Tree person reference ${tprid} for person ${pid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch tree-person-reference deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        treePersonReferenceId: tprid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch tree person reference."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/conclusions/:cid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const cid = String(req.params["cid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(cid) || cid.includes("..") || cid.length > 128) {
      return res.status(400).json({ error: "Invalid FamilySearch Conclusion ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/conclusions/${encodeURIComponent(cid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Conclusion ${cid} for person ${pid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch conclusion deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        conclusionId: cid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch person conclusion."
      });
    }
  });
  app.get("/api/familysearch/persons/:pid/families", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const familiesResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/families`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (familiesResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (familiesResp.status === 404 || familiesResp.status === 410) {
        return res.status(familiesResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      if (familiesResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          relationships: [],
          childAndParentsRelationships: [],
          sourceDescriptions: []
        });
      }
      if (!familiesResp.ok) {
        return res.status(familiesResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch families lookup returned HTTP ${familiesResp.status}.`
        });
      }
      const rawText = await familiesResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person families."
      });
    }
  });
  app.get("/api/familysearch/persons/:pid/merges/:dpid", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const dpid = String(req.params["dpid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(dpid) || dpid.length > 64) {
      return res.status(400).json({ error: "Invalid Duplicate FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const mergeResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/merges/${encodeURIComponent(dpid)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (mergeResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (mergeResp.status === 404 || mergeResp.status === 410) {
        return res.status(mergeResp.status).json({
          error: `Merge analysis for person ${pid} and duplicate ${dpid} was not found.`
        });
      }
      if (mergeResp.status === 204) {
        return res.json({
          personId: pid,
          duplicatePersonId: dpid,
          persons: [],
          mergeAnalysis: null
        });
      }
      if (!mergeResp.ok) {
        return res.status(mergeResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch merge analysis returned HTTP ${mergeResp.status}.`
        });
      }
      const rawText = await mergeResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        personId: pid,
        duplicatePersonId: dpid,
        ...data
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person merge analysis."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid/merges/:dpid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const dpid = String(req.params["dpid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(dpid) || dpid.length > 64) {
      return res.status(400).json({ error: "Invalid Duplicate FamilySearch Person ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-fs-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const mergeResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/merges/${encodeURIComponent(dpid)}`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(15e3)
        }
      );
      if (mergeResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (mergeResp.status === 404 || mergeResp.status === 410) {
        return res.status(mergeResp.status).json({
          error: `Merge for person ${pid} and duplicate ${dpid} was not found.`
        });
      }
      const rawText = await mergeResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!mergeResp.ok) {
        return res.status(mergeResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch person merge returned HTTP ${mergeResp.status}.`
        });
      }
      const location = mergeResp.headers.get("location") || "";
      return res.status(mergeResp.status === 204 ? 200 : mergeResp.status).json({
        ok: true,
        personId: pid,
        duplicatePersonId: dpid,
        location,
        merged: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to execute FamilySearch person merge."
      });
    }
  });
  app.options("/api/familysearch/persons/:pid/merges/:dpid", (req, res) => {
    const pid = String(req.params["pid"] ?? "").trim();
    const dpid = String(req.params["dpid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || !/^[A-Za-z0-9-]+$/.test(dpid)) {
      return res.status(400).end();
    }
    res.setHeader("Allow", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Reason");
    return res.status(204).end();
  });
  app.get("/api/familysearch/persons/:pid/parents", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const parentsResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/parents`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (parentsResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (parentsResp.status === 404 || parentsResp.status === 410) {
        return res.status(parentsResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      if (parentsResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          relationships: [],
          childAndParentsRelationships: [],
          sourceDescriptions: []
        });
      }
      if (!parentsResp.ok) {
        return res.status(parentsResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch parents lookup returned HTTP ${parentsResp.status}.`
        });
      }
      const rawText = await parentsResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person parents."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid/restore", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-fs-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const restoreResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/restore`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (restoreResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (restoreResp.status === 404 || restoreResp.status === 410) {
        return res.status(restoreResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await restoreResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!restoreResp.ok) {
        return res.status(restoreResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch person restore returned HTTP ${restoreResp.status}.`
        });
      }
      const location = restoreResp.headers.get("location") || "";
      return res.status(restoreResp.status === 204 ? 200 : restoreResp.status).json({
        ok: true,
        personId: pid,
        location,
        restored: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to restore FamilySearch tree person."
      });
    }
  });
  app.get("/api/familysearch/persons/:pid/spouses", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const spousesResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/spouses`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (spousesResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (spousesResp.status === 404 || spousesResp.status === 410) {
        return res.status(spousesResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      if (spousesResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          relationships: [],
          sourceDescriptions: []
        });
      }
      if (!spousesResp.ok) {
        return res.status(spousesResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch spouses lookup returned HTTP ${spousesResp.status}.`
        });
      }
      const rawText = await spousesResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person spouses."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/discussion-references/:drid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const drid = String(req.params["drid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(drid) || drid.includes("..") || drid.length > 128) {
      return res.status(400).json({ error: "Invalid Discussion Reference ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/discussion-references/${encodeURIComponent(drid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Discussion reference ${drid} for person ${pid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch discussion-reference deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        discussionReferenceId: drid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch discussion reference."
      });
    }
  });
  app.get("/api/familysearch/persons/:pid/memories", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const startRaw = Number(req.query["start"] || 0);
    const start = Number.isFinite(startRaw) ? Math.max(0, Math.floor(startRaw)) : 0;
    const countRaw = Number(req.query["count"] || 25);
    const count = Number.isFinite(countRaw) ? Math.max(1, Math.min(100, Math.floor(countRaw))) : 25;
    const apiBase = getFamilySearchApiBase();
    try {
      const memoriesResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/memories?start=${start}&count=${count}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (memoriesResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (memoriesResp.status === 404 || memoriesResp.status === 410) {
        return res.status(memoriesResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      if (memoriesResp.status === 204) {
        return res.json({
          personId: pid,
          sourceDescriptions: [],
          persons: [],
          memories: []
        });
      }
      if (!memoriesResp.ok) {
        return res.status(memoriesResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch memories lookup returned HTTP ${memoriesResp.status}.`
        });
      }
      const rawText = await memoriesResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        personId: pid,
        start,
        count,
        sourceDescriptions: data.sourceDescriptions ?? [],
        persons: data.persons ?? [],
        memories: data.memories ?? data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person memories."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid/memories", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const contentType = String(req.headers["content-type"] || "application/json").trim();
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": contentType
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    let outgoingBody = "";
    if (contentType.includes("application/json")) {
      const body = req.body ?? {};
      outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    } else {
      const chunks = [];
      let totalBytes = 0;
      const maxUploadBytes = 15 * 1024 * 1024;
      for await (const chunk of req) {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        totalBytes += buf.length;
        if (totalBytes > maxUploadBytes) {
          return res.status(413).json({ error: "Memory file upload exceeds 15MB limit." });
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
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(3e4)
        }
      );
      if (uploadResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (uploadResp.status === 404 || uploadResp.status === 410) {
        return res.status(uploadResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await uploadResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!uploadResp.ok) {
        return res.status(uploadResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch memory upload returned HTTP ${uploadResp.status}.`
        });
      }
      const location = uploadResp.headers.get("location") || "";
      return res.status(uploadResp.status === 204 ? 200 : uploadResp.status).json({
        ok: true,
        personId: pid,
        location,
        uploaded: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to upload FamilySearch person memory."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/memory-references/:erid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const erid = String(req.params["erid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(erid) || erid.includes("..") || erid.length > 128) {
      return res.status(400).json({ error: "Invalid Memory Reference ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/memory-references/${encodeURIComponent(erid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Memory reference ${erid} for person ${pid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch memory-reference deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        memoryReferenceId: erid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch memory reference."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid/published", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const rawPublished = typeof req.query["published"] === "string" ? req.query["published"] : "true";
    const isPublished = rawPublished.toLowerCase() !== "false";
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-fs-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const pubResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/published?published=${isPublished}`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (pubResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (pubResp.status === 404 || pubResp.status === 410) {
        return res.status(pubResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await pubResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!pubResp.ok) {
        return res.status(pubResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch person published status update returned HTTP ${pubResp.status}.`
        });
      }
      const location = pubResp.headers.get("location") || "";
      return res.status(pubResp.status === 204 ? 200 : pubResp.status).json({
        ok: true,
        personId: pid,
        published: isPublished,
        location,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update FamilySearch person published status."
      });
    }
  });
  app.get("/api/familysearch/tree/ancestry", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const person = typeof req.query["person"] === "string" ? req.query["person"].trim() : "";
    const generationsRaw = Number(req.query["generations"] || 4);
    const generations = Number.isFinite(generationsRaw) ? Math.max(1, Math.min(8, Math.round(generationsRaw))) : 4;
    const apiBase = getFamilySearchApiBase();
    try {
      let targetPerson = person;
      if (!targetPerson) {
        const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
        if (resolved.unauthorized) {
          deleteFamilySearchSession(sid);
          res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
          return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
        }
        targetPerson = resolved.personId;
      }
      const queryParams = new URLSearchParams();
      if (targetPerson) queryParams.set("person", targetPerson);
      queryParams.set("generations", String(generations));
      const ancResp = await fetch(
        `${apiBase}/platform/tree/ancestry?${queryParams.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (ancResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (ancResp.status === 404 || ancResp.status === 410) {
        return res.status(ancResp.status).json({
          error: "Ancestry data was not found."
        });
      }
      if (!ancResp.ok) {
        return res.status(ancResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch ancestry lookup returned HTTP ${ancResp.status}.`
        });
      }
      const rawText = await ancResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        person: targetPerson,
        generations,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch ancestry graph."
      });
    }
  });
  app.get("/api/familysearch/tree/descendancy", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const person = typeof req.query["person"] === "string" ? req.query["person"].trim() : "";
    const generationsRaw = Number(req.query["generations"] || 2);
    const generations = Number.isFinite(generationsRaw) ? Math.max(1, Math.min(8, Math.round(generationsRaw))) : 2;
    const apiBase = getFamilySearchApiBase();
    try {
      let targetPerson = person;
      if (!targetPerson) {
        const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
        if (resolved.unauthorized) {
          deleteFamilySearchSession(sid);
          res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
          return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
        }
        targetPerson = resolved.personId;
      }
      const queryParams = new URLSearchParams();
      if (targetPerson) queryParams.set("person", targetPerson);
      queryParams.set("generations", String(generations));
      const descResp = await fetch(
        `${apiBase}/platform/tree/descendancy?${queryParams.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (descResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (descResp.status === 404 || descResp.status === 410) {
        return res.status(descResp.status).json({
          error: "Descendancy data was not found."
        });
      }
      if (!descResp.ok) {
        return res.status(descResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch descendancy lookup returned HTTP ${descResp.status}.`
        });
      }
      const rawText = await descResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        person: targetPerson,
        generations,
        persons: data.persons ?? [],
        relationships: data.relationships ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch descendancy graph."
      });
    }
  });
  app.get("/api/familysearch/tree/search", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === "string" && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const searchResp = await fetch(
        `${apiBase}/platform/tree/search?${queryParams.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-gedcomx-atom+json, application/json"
          },
          signal: AbortSignal.timeout(15e3)
        }
      );
      if (searchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (searchResp.status === 404 || searchResp.status === 410) {
        return res.status(searchResp.status).json({
          error: "No matching tree search results were found."
        });
      }
      if (!searchResp.ok) {
        return res.status(searchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch tree search returned HTTP ${searchResp.status}.`
        });
      }
      const rawText = await searchResp.text();
      let parsedData = {};
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { rawAtom: rawText };
      }
      return res.json({
        query: Object.fromEntries(queryParams.entries()),
        results: parsedData
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to search FamilySearch tree persons."
      });
    }
  });
  app.post("/api/familysearch/tree/matches", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === "string" && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-gedcomx-atom+json, application/json",
      "Content-Type": "application/x-gedcomx-v1+json"
    };
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const matchResp = await fetch(
        `${apiBase}/platform/tree/matches?${queryParams.toString()}`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(15e3)
        }
      );
      if (matchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (matchResp.status === 404 || matchResp.status === 410) {
        return res.status(matchResp.status).json({
          error: "No tree matches found."
        });
      }
      if (!matchResp.ok) {
        return res.status(matchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch tree matches query returned HTTP ${matchResp.status}.`
        });
      }
      const rawText = await matchResp.text();
      let parsedData = {};
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { rawAtom: rawText };
      }
      return res.status(matchResp.status === 204 ? 200 : matchResp.status).json({
        query: Object.fromEntries(queryParams.entries()),
        results: parsedData
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to query FamilySearch tree matches."
      });
    }
  });
  app.head("/api/familysearch/persons/:pid/matches", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).end();
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).end();
    }
    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === "string" && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-gedcomx-atom+json, application/json"
    };
    const ifNoneMatch = typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"].replace(/[\r\n]+/g, "").trim().slice(0, 200) : "";
    const ifModifiedSince = typeof req.headers["if-modified-since"] === "string" ? req.headers["if-modified-since"].replace(/[\r\n]+/g, "").trim().slice(0, 100) : "";
    if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;
    if (ifModifiedSince) headers["If-Modified-Since"] = ifModifiedSince;
    const apiBase = getFamilySearchApiBase();
    try {
      const headResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/matches?${queryParams.toString()}`,
        {
          method: "HEAD",
          headers,
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (headResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).end();
      }
      const safeHeaderNames = [
        ["etag", "ETag"],
        ["last-modified", "Last-Modified"],
        ["cache-control", "Cache-Control"],
        ["allow", "Allow"],
        ["content-type", "Content-Type"],
        ["vary", "Vary"]
      ];
      for (const [srcName, dstName] of safeHeaderNames) {
        const val = headResp.headers.get(srcName);
        if (val) {
          res.setHeader(dstName, val.replace(/[\r\n]+/g, "").slice(0, 500));
        }
      }
      if (headResp.status === 304 || headResp.status === 403 || headResp.status === 404 || headResp.status === 410) {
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
  app.get("/api/familysearch/persons/:pid/matches", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === "string" && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const matchResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/matches?${queryParams.toString()}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-gedcomx-atom+json, application/json"
          },
          signal: AbortSignal.timeout(15e3)
        }
      );
      if (matchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (matchResp.status === 404 || matchResp.status === 410) {
        return res.status(matchResp.status).json({
          error: `No record matches or hints were found for person ${pid}.`
        });
      }
      if (!matchResp.ok) {
        return res.status(matchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch person matches lookup returned HTTP ${matchResp.status}.`
        });
      }
      const rawText = await matchResp.text();
      let parsedData = {};
      try {
        parsedData = JSON.parse(rawText);
      } catch {
        parsedData = { rawAtom: rawText };
      }
      return res.json({
        personId: pid,
        query: Object.fromEntries(queryParams.entries()),
        matches: parsedData
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person matches."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid/matches", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const queryParams = new URLSearchParams();
    for (const [key, val] of Object.entries(req.query)) {
      if (typeof val === "string" && val.trim()) {
        queryParams.set(key, val.trim().slice(0, 200));
      }
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-gedcomx-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const matchResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/matches?${queryParams.toString()}`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(15e3)
        }
      );
      if (matchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (matchResp.status === 404 || matchResp.status === 410) {
        return res.status(matchResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await matchResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!matchResp.ok) {
        return res.status(matchResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch match review status update returned HTTP ${matchResp.status}.`
        });
      }
      const location = matchResp.headers.get("location") || "";
      return res.status(matchResp.status === 204 ? 200 : matchResp.status).json({
        ok: true,
        personId: pid,
        location,
        updated: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update FamilySearch match review status."
      });
    }
  });
  app.get("/api/familysearch/persons/:pid/not-a-match", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const notAMatchResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (notAMatchResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (notAMatchResp.status === 404 || notAMatchResp.status === 410) {
        return res.status(notAMatchResp.status).json({
          error: `Non-match records for person ${pid} were not found.`
        });
      }
      if (notAMatchResp.status === 204) {
        return res.json({
          personId: pid,
          persons: [],
          notAMatches: []
        });
      }
      if (!notAMatchResp.ok) {
        return res.status(notAMatchResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch not-a-match lookup returned HTTP ${notAMatchResp.status}.`
        });
      }
      const rawText = await notAMatchResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        personId: pid,
        persons: data.persons ?? [],
        notAMatches: data.notAMatches ?? data.persons ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch person non-matches."
      });
    }
  });
  app.post("/api/familysearch/persons/:pid/not-a-match", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-gedcomx-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const postResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (postResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (postResp.status === 404 || postResp.status === 410) {
        return res.status(postResp.status).json({
          error: `FamilySearch person ${pid} was not found.`
        });
      }
      const rawText = await postResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!postResp.ok) {
        return res.status(postResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch not-a-match update returned HTTP ${postResp.status}.`
        });
      }
      const location = postResp.headers.get("location") || "";
      return res.status(postResp.status === 204 ? 200 : postResp.status).json({
        ok: true,
        personId: pid,
        location,
        markedNotAMatch: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update FamilySearch person not-a-match status."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/not-a-match", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Not-a-match assertion for person ${pid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch not-a-match deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch person not-a-match assertion."
      });
    }
  });
  app.delete("/api/familysearch/persons/:pid/not-a-match/:nmid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const pid = String(req.params["pid"] ?? "").trim();
    if (!/^[A-Za-z0-9-]+$/.test(pid) || pid.length > 64) {
      return res.status(400).json({ error: "Invalid FamilySearch Person ID." });
    }
    const nmid = String(req.params["nmid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(nmid) || nmid.includes("..") || nmid.length > 128) {
      return res.status(400).json({ error: "Invalid Not-a-Match ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/persons/${encodeURIComponent(pid)}/not-a-match/${encodeURIComponent(nmid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Not-a-match assertion ${nmid} for person ${pid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch not-a-match deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        personId: pid,
        notAMatchId: nmid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch person not-a-match assertion by ID."
      });
    }
  });
  app.delete("/api/familysearch/child-and-parents-relationships/:caprid/:role/conclusions/:cid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
    }
    const role = String(req.params["role"] ?? "").trim();
    if (!/^[A-Za-z0-9_-]+$/.test(role) || role.length > 64) {
      return res.status(400).json({ error: "Invalid Relationship Role." });
    }
    const cid = String(req.params["cid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(cid) || cid.includes("..") || cid.length > 128) {
      return res.status(400).json({ error: "Invalid Conclusion ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/${encodeURIComponent(role)}/conclusions/${encodeURIComponent(cid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Conclusion ${cid} for role ${role} in relationship ${caprid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch child-and-parents relationship conclusion deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        role,
        conclusionId: cid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch child-and-parents relationship conclusion."
      });
    }
  });
  app.delete("/api/familysearch/child-and-parents-relationships/:caprid/:role", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
    }
    const role = String(req.params["role"] ?? "").trim();
    if (!/^[A-Za-z0-9_-]+$/.test(role) || role.length > 64) {
      return res.status(400).json({ error: "Invalid Relationship Role." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/${encodeURIComponent(role)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Role ${role} in child-and-parents relationship ${caprid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch child-and-parents relationship role deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        role,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch child-and-parents relationship role."
      });
    }
  });
  app.post("/api/familysearch/child-and-parents-relationships/:caprid/parents/order", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-fs-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const orderResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}/parents/order`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (orderResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (orderResp.status === 404 || orderResp.status === 410) {
        return res.status(orderResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`
        });
      }
      const rawText = await orderResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!orderResp.ok) {
        return res.status(orderResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch parents order update returned HTTP ${orderResp.status}.`
        });
      }
      const location = orderResp.headers.get("location") || "";
      return res.status(orderResp.status === 204 ? 200 : orderResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        location,
        updated: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to order parents in FamilySearch child-and-parents relationship."
      });
    }
  });
  app.head("/api/familysearch/child-and-parents-relationships/:caprid", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).end();
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).end();
    }
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json"
    };
    const ifNoneMatch = typeof req.headers["if-none-match"] === "string" ? req.headers["if-none-match"].replace(/[\r\n]+/g, "").trim().slice(0, 200) : "";
    const ifModifiedSince = typeof req.headers["if-modified-since"] === "string" ? req.headers["if-modified-since"].replace(/[\r\n]+/g, "").trim().slice(0, 100) : "";
    if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;
    if (ifModifiedSince) headers["If-Modified-Since"] = ifModifiedSince;
    const apiBase = getFamilySearchApiBase();
    try {
      const headResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: "HEAD",
          headers,
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (headResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).end();
      }
      const safeHeaderNames = [
        ["etag", "ETag"],
        ["last-modified", "Last-Modified"],
        ["cache-control", "Cache-Control"],
        ["allow", "Allow"],
        ["content-type", "Content-Type"],
        ["vary", "Vary"]
      ];
      for (const [srcName, dstName] of safeHeaderNames) {
        const val = headResp.headers.get(srcName);
        if (val) {
          res.setHeader(dstName, val.replace(/[\r\n]+/g, "").slice(0, 500));
        }
      }
      if (headResp.status === 304 || headResp.status === 403 || headResp.status === 404 || headResp.status === 410) {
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
  app.get("/api/familysearch/child-and-parents-relationships/:caprid", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const caprResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json"
          },
          signal: AbortSignal.timeout(1e4)
        }
      );
      if (caprResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (caprResp.status === 404 || caprResp.status === 410) {
        return res.status(caprResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`
        });
      }
      if (!caprResp.ok) {
        return res.status(caprResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch child-and-parents relationship lookup returned HTTP ${caprResp.status}.`
        });
      }
      const rawText = await caprResp.text();
      const data = rawText.trim() ? JSON.parse(rawText) : {};
      return res.json({
        childAndParentsRelationshipId: caprid,
        childAndParentsRelationship: data.childAndParentsRelationships?.[0] ?? null,
        childAndParentsRelationships: data.childAndParentsRelationships ?? [],
        persons: data.persons ?? [],
        sourceDescriptions: data.sourceDescriptions ?? []
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to fetch FamilySearch child-and-parents relationship."
      });
    }
  });
  app.post("/api/familysearch/child-and-parents-relationships/:caprid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json",
      "Content-Type": "application/x-fs-v1+json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const body = req.body ?? {};
    const outgoingBody = Object.keys(body).length > 0 ? JSON.stringify(body) : "{}";
    const apiBase = getFamilySearchApiBase();
    try {
      const postResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: "POST",
          headers,
          body: outgoingBody,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (postResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (postResp.status === 404 || postResp.status === 410) {
        return res.status(postResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`
        });
      }
      const rawText = await postResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!postResp.ok) {
        return res.status(postResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch child-and-parents relationship update returned HTTP ${postResp.status}.`
        });
      }
      const location = postResp.headers.get("location") || "";
      return res.status(postResp.status === 204 ? 200 : postResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        location,
        updated: true,
        data: parsed
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to update FamilySearch child-and-parents relationship."
      });
    }
  });
  app.delete("/api/familysearch/child-and-parents-relationships/:caprid", async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const caprid = String(req.params["caprid"] ?? "").trim();
    if (!/^[A-Za-z0-9._-]+$/.test(caprid) || caprid.includes("..") || caprid.length > 128) {
      return res.status(400).json({ error: "Invalid Child-and-Parents Relationship ID." });
    }
    const rawReason = typeof req.headers["x-reason"] === "string" ? req.headers["x-reason"] : typeof req.query["reason"] === "string" ? req.query["reason"] : "";
    const cleanReason = rawReason.replace(/[\r\n]+/g, " ").trim().slice(0, 500);
    const headers = {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: "application/x-fs-v1+json, application/json"
    };
    if (cleanReason) {
      headers["X-Reason"] = cleanReason;
    }
    const apiBase = getFamilySearchApiBase();
    try {
      const delResp = await fetch(
        `${apiBase}/platform/tree/child-and-parents-relationships/${encodeURIComponent(caprid)}`,
        {
          method: "DELETE",
          headers,
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (delResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (delResp.status === 404 || delResp.status === 410) {
        return res.status(delResp.status).json({
          error: `Child-and-parents relationship ${caprid} was not found.`
        });
      }
      const rawText = await delResp.text();
      let parsed = null;
      if (rawText.trim()) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = null;
        }
      }
      if (!delResp.ok) {
        return res.status(delResp.status === 403 ? 403 : 400).json({
          error: parsed?.["error_description"] || parsed?.["error"] || `FamilySearch child-and-parents relationship deletion returned HTTP ${delResp.status}.`
        });
      }
      return res.status(delResp.status === 204 ? 200 : delResp.status).json({
        ok: true,
        childAndParentsRelationshipId: caprid,
        deleted: true
      });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to delete FamilySearch child-and-parents relationship."
      });
    }
  });
  app.get("/api/familysearch/ancestry", async (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    const session = getFamilySearchSession(sid);
    if (!session) {
      return res.status(401).json({ error: "Not connected to FamilySearch." });
    }
    const generationsRaw = Number(req.query["generations"] || 4);
    const generations = Number.isFinite(generationsRaw) ? Math.max(1, Math.min(8, Math.round(generationsRaw))) : 4;
    const apiBase = getFamilySearchApiBase();
    try {
      let personId = session.user?.personId || "";
      if (!personId) {
        const resolved = await resolveCurrentTreePersonId(apiBase, session.accessToken);
        if (resolved.unauthorized) {
          deleteFamilySearchSession(sid);
          res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
          return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
        }
        personId = resolved.personId;
        if (personId && sid) {
          updateFamilySearchSessionUser(sid, { ...session.user ?? {}, personId });
        }
      }
      if (!personId) {
        return res.status(404).json({
          error: "No FamilySearch Tree person profile was returned for this account."
        });
      }
      const ancResp = await fetch(
        `${apiBase}/platform/tree/ancestry?person=${encodeURIComponent(personId)}&generations=${generations}`,
        {
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            Accept: "application/x-fs-v1+json, application/x-gedcomx-v1+json, application/json"
          },
          signal: AbortSignal.timeout(12e3)
        }
      );
      if (ancResp.status === 401) {
        deleteFamilySearchSession(sid);
        res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
        return res.status(401).json({ error: "FamilySearch session expired. Please reconnect." });
      }
      if (!ancResp.ok) {
        return res.status(ancResp.status === 403 ? 403 : 400).json({
          error: `FamilySearch ancestry lookup returned HTTP ${ancResp.status}.`
        });
      }
      const gedcomx = await ancResp.json();
      const extractRelId = (ref) => {
        if (ref?.resourceId) return ref.resourceId;
        if (ref?.resource) return ref.resource.replace(/^#/, "").split("/").pop() || "";
        return "";
      };
      const ancestors = (gedcomx.persons ?? []).filter((p) => Boolean(p.id)).map((p) => {
        const nameForm = p.names?.[0]?.nameForms?.[0];
        const givenPart = nameForm?.parts?.find((pt) => pt.type?.includes("Given"))?.value || "";
        const surnamePart = nameForm?.parts?.find((pt) => pt.type?.includes("Surname"))?.value || "";
        const fullName = (p.display?.name || nameForm?.fullText || `${givenPart} ${surnamePart}`.trim() || "Unknown Ancestor").trim();
        const birthFact = p.facts?.find((f) => f.type?.includes("Birth"));
        const deathFact = p.facts?.find((f) => f.type?.includes("Death"));
        const rawGender = (p.display?.gender || p.gender?.type || "").toLowerCase();
        const gender = rawGender.includes("female") ? "female" : rawGender.includes("male") ? "male" : "unknown";
        return {
          fsId: p.id,
          fullName,
          givenName: givenPart,
          surname: surnamePart,
          gender,
          living: Boolean(p.living),
          birthDate: p.display?.birthDate || birthFact?.date?.original || "",
          birthPlace: p.display?.birthPlace || birthFact?.place?.original || "",
          deathDate: p.display?.deathDate || deathFact?.date?.original || "",
          deathPlace: p.display?.deathPlace || deathFact?.place?.original || "",
          ascendancyNumber: p.display?.ascendancyNumber || ""
        };
      });
      const relationships = (gedcomx.relationships ?? []).map((r) => ({
        type: r.type?.includes("Couple") ? "couple" : r.type?.includes("ParentChild") ? "parent-child" : null,
        person1Id: extractRelId(r.person1),
        person2Id: extractRelId(r.person2)
      })).filter(
        (r) => Boolean(r.type && r.person1Id && r.person2Id)
      );
      return res.json({
        rootPersonId: personId,
        environment: getFamilySearchEnvironment(),
        ancestors,
        relationships
      });
    } catch (err) {
      console.error("FamilySearch ancestry error:", err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : "Failed to load FamilySearch ancestry."
      });
    }
  });
  registerFamilySearchDiscoveryRoutes(app, {
    workerMode: options.workerMode,
    sessionCookieBase: fsSessionCookieBase
  });
  registerSupabaseArchiveRoutes(app);
  app.post("/api/familysearch/auth/logout", (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin, options.workerMode)) {
      return res.status(403).json({ error: "Forbidden origin" });
    }
    const cookies = parseCookies(req.headers.cookie);
    const sid = cookies[FAMILYSEARCH_SESSION_COOKIE_NAME];
    deleteFamilySearchSession(sid);
    res.clearCookie(FAMILYSEARCH_SESSION_COOKIE_NAME, fsSessionCookieBase);
    return res.json({ ok: true });
  });
  app.post("/api/records/search", async (req, res) => {
    const {
      firstName = "",
      lastName = "",
      birthYear = "",
      birthPlace = "",
      deathYear = "",
      deathPlace = "",
      spouseName = "",
      parentNames = "",
      occupation = "",
      extraContext = "",
      query = "",
      category = "all",
      deepMode = false
    } = req.body ?? {};
    const validCategory = category && category in CATEGORY_PROMPT_GUIDES ? category : "all";
    const isDeep = Boolean(deepMode);
    const fullName = `${String(firstName).trim()} ${String(lastName).trim()}`.trim();
    const searchSubject = String(query || fullName).trim();
    if (!searchSubject) {
      return res.status(400).json({ error: "Provide a name or search query to look up historical records." });
    }
    const combinedQuery = [
      searchSubject,
      birthYear ? `${birthYear}` : "",
      birthPlace ? `${birthPlace}` : "",
      deathYear ? `${deathYear}` : "",
      deathPlace ? `${deathPlace}` : "",
      extraContext ? String(extraContext).trim() : ""
    ].filter(Boolean).join(" ");
    const apiQuery = [
      searchSubject,
      birthYear ? `${birthYear}` : "",
      birthPlace ? `${birthPlace}` : ""
    ].filter(Boolean).join(" ");
    const publicApiPromise = fetchPublicWebApis(apiQuery, {
      deepMode: isDeep,
      category: validCategory
    });
    let groundedFindings = "";
    const groundedSources = [];
    let geminiError = null;
    let skipParseStep = false;
    const categoryGuide = CATEGORY_PROMPT_GUIDES[validCategory];
    const richContextLines = [
      fullName ? `Name: ${fullName}` : `Subject: ${searchSubject}`,
      birthYear || birthPlace ? `Birth: ${[birthYear, birthPlace].filter(Boolean).join(", ")}` : "",
      deathYear || deathPlace ? `Death: ${[deathYear, deathPlace].filter(Boolean).join(", ")}` : "",
      spouseName ? `Spouse: ${String(spouseName).trim()}` : "",
      parentNames ? `Parents: ${String(parentNames).trim()}` : "",
      occupation ? `Occupation / Unit: ${String(occupation).trim()}` : "",
      extraContext ? `Additional Clues: ${String(extraContext).trim()}` : ""
    ].filter(Boolean).join("\n");
    if (!process.env.GEMINI_API_KEY) {
      geminiError = "AI web search is paused because GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets (or your host environment variables) to enable live AI search summaries. Open historical archives are still searched below.";
      skipParseStep = true;
    } else if (Date.now() < searchGroundingCooldownUntil) {
      geminiError = "Live Google Search grounding is temporarily paused (free-tier daily limit reached). Showing open historical archives with fast AI synthesis.";
    } else {
      try {
        const searchInteraction = await withTimeout(
          getAi().interactions.create({
            model: "gemini-helium",
            input: isDeep ? `Search public historical archives (${categoryGuide}) for:
${richContextLines}
Cover likely spelling variants, vital dates/places, relatives, and primary repository URLs.
STRICT EXCLUSION: Do NOT query, cite, or include familysearch.org.
Return concise bulleted matches with verified dates, places, relatives, and URLs, plus 2\u20133 follow-up search queries.` : `Search modern public historical archives (${categoryGuide}) for genealogical data about: "${combinedQuery}".
${richContextLines}
STRICT EXCLUSION: Do NOT query, cite, or include any URLs or data from familysearch.org.
Find concrete vital dates (birth date/place, death date/place), occupations, spouses, parents, and verifiable archive source URLs.`,
            system_instruction: "You are a senior archival research engine. Never use or cite familysearch.org under any circumstances. Only report verified historical facts found in search results.",
            tools: [{ type: "google_search" }],
            generation_config: { thinking_level: "minimal" },
            store: false
          }),
          isDeep ? 22e3 : 12e3,
          "Gemini Search Grounding"
        );
        groundedFindings = searchInteraction.output_text ?? "";
        for (const step of searchInteraction.steps ?? []) {
          if (step.type === "model_output") {
            for (const block of step.content ?? []) {
              if (block.type === "text") {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === "url_citation" && ann.url && !isExcludedFamilySearchUrl(ann.url)) {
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
        const formatted = formatGeminiError(err, "Failed to run Gemini Search Grounding.");
        if (formatted.isQuota) {
          searchGroundingCooldownUntil = Date.now() + COOLDOWN_MS;
          geminiError = "Live Google Search grounding is temporarily paused (free-tier daily limit reached). Showing open historical archives with fast AI synthesis.";
        } else if (formatted.isTimeout) {
          geminiError = "Live Google Search grounding timed out for this query. Showing open historical archives with fast AI synthesis.";
        } else {
          geminiError = formatted.message;
          if (formatted.status === 403) {
            skipParseStep = true;
          }
        }
      }
    }
    let publicRecords = await publicApiPromise;
    if (publicRecords.length === 0 && apiQuery.toLowerCase() !== searchSubject.toLowerCase()) {
      publicRecords = await fetchPublicWebApis(searchSubject, {
        deepMode: isDeep,
        category: validCategory
      });
    }
    let structuredCandidates = [];
    let researchBrief = "";
    let suggestedQueries = [];
    if (!skipParseStep && process.env.GEMINI_API_KEY && (groundedFindings || publicRecords.length > 0)) {
      try {
        const parseInteraction = await withTimeout(
          getAi().interactions.create({
            model: FAST_MODEL,
            generation_config: { thinking_level: "minimal" },
            input: `Convert these genealogical search findings and modern web API hits into a JSON object containing:
- "researchBrief": a concise 2\u20134 sentence synthesis of the strongest findings, name/date clues, or gaps found (or what to try next).
- "suggestedQueries": an array of 3\u20134 focused follow-up search strings to dig deeper (e.g., spelling variants, county archives, spouse/parent queries).
- "candidates": an array of structured person/record entries ready for family tree import or citation.

Query: "${combinedQuery}"
Focus Category: ${validCategory}
Deep Mode: ${isDeep ? "Yes" : "No"}

Web Search Grounded Findings:
${groundedFindings || "None"}

Grounded URLs:
${groundedSources.map((s) => `- ${s.title || "Source"}: ${s.url}`).join("\n") || "None"}

Public Web API Hits (Wikipedia / LOC / Internet Archive / Chronicling America / Open Library / Wikidata):
${JSON.stringify(publicRecords.slice(0, isDeep ? 16 : 8))}

STRICT RULE: Exclude any record whose sourceUrl contains "familysearch.org". Only include real findings from the context above.`,
            store: false,
            response_format: {
              type: "text",
              mime_type: "application/json",
              schema: {
                type: "object",
                properties: {
                  researchBrief: { type: "string" },
                  suggestedQueries: {
                    type: "array",
                    items: { type: "string" }
                  },
                  candidates: {
                    type: "array",
                    items: {
                      type: "object",
                      properties: {
                        candidateName: { type: "string" },
                        birthDate: { type: "string" },
                        birthPlace: { type: "string" },
                        deathDate: { type: "string" },
                        deathPlace: { type: "string" },
                        occupation: { type: "string" },
                        spouseName: { type: "string" },
                        parentNames: { type: "string" },
                        summary: { type: "string" },
                        sourceTitle: { type: "string" },
                        sourceUrl: { type: "string" },
                        recordType: { type: "string" },
                        confidence: { type: "string", enum: ["primary", "secondary", "unverified"] }
                      },
                      required: [
                        "candidateName",
                        "birthDate",
                        "birthPlace",
                        "deathDate",
                        "deathPlace",
                        "occupation",
                        "spouseName",
                        "parentNames",
                        "summary",
                        "sourceTitle",
                        "sourceUrl",
                        "recordType",
                        "confidence"
                      ]
                    }
                  }
                },
                required: ["researchBrief", "suggestedQueries", "candidates"]
              }
            }
          }),
          1e4,
          "Gemini Structuring"
        );
        const parsed = JSON.parse(parseInteraction.output_text?.trim() || "{}");
        researchBrief = (parsed.researchBrief || "").trim();
        suggestedQueries = Array.isArray(parsed.suggestedQueries) ? parsed.suggestedQueries.filter((q) => typeof q === "string" && q.trim()).slice(0, 5) : [];
        structuredCandidates = Array.isArray(parsed.candidates) ? parsed.candidates.filter((c) => !isExcludedFamilySearchUrl(c.sourceUrl)) : [];
      } catch {
        structuredCandidates = publicRecords;
        researchBrief = groundedFindings ? groundedFindings.slice(0, 500) : "";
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
        sources: []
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
      warning: geminiError
    });
  });
  app.post("/api/ai/genealogy-chat", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets or your host environment variables."
      });
    }
    const { messages = [], treeContext = "", dnaContext = "" } = req.body ?? {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Messages array is required." });
    }
    const systemInstruction = `You are a senior genetic genealogist and archival historian inside the Heritage Ledger workspace.
Help users interpret DNA centimorgan (cM) match results, predict relationship pathways (e.g., 1st cousin, 2nd cousin once removed, half-sibling possibilities using Shared cM Project intervals), explain mtDNA / Y-DNA haplogroups and regional ancestry, and suggest next archival research steps.
NEVER recommend or link to familysearch.org. Instead recommend Library of Congress, National Archives, state vital registries, Chronicling America, Wikidata, WikiTree, Find a Grave, and DNA triangulation.

Current User Family Tree Context:
${String(treeContext).slice(0, 3500)}

Current User DNA Profile & Matches Context:
${String(dnaContext).slice(0, 2500)}`;
    const formattedTranscript = messages.slice(-12).map((m) => `${m.role === "user" ? "User" : "Genealogy Assistant"}: ${m.text}`).join("\n\n");
    const useHelium = Date.now() >= heliumCooldownUntil;
    try {
      let interaction;
      if (useHelium) {
        try {
          interaction = await withTimeout(
            getAi().interactions.create({
              model: "gemini-helium",
              input: formattedTranscript,
              system_instruction: systemInstruction,
              tools: [{ type: "google_search" }],
              generation_config: { thinking_level: "low" },
              store: false
            }),
            8e3,
            "Genealogy Assistant"
          );
        } catch (primaryErr) {
          const fmt = formatGeminiError(primaryErr, "Primary assistant unavailable.");
          if (fmt.isQuota || fmt.isTimeout) {
            heliumCooldownUntil = Date.now() + COOLDOWN_MS;
          }
          interaction = await withTimeout(
            getAi().interactions.create({
              model: FAST_MODEL,
              input: formattedTranscript,
              system_instruction: systemInstruction,
              generation_config: { thinking_level: "minimal" },
              store: false
            }),
            12e3,
            "Fast Genealogy Assistant"
          );
        }
      } else {
        interaction = await withTimeout(
          getAi().interactions.create({
            model: FAST_MODEL,
            input: formattedTranscript,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: "minimal" },
            store: false
          }),
          12e3,
          "Fast Genealogy Assistant"
        );
      }
      const citations = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === "model_output") {
          for (const block of step.content ?? []) {
            if (block.type === "text") {
              for (const ann of block.annotations ?? []) {
                if (ann.type === "url_citation" && ann.url && !isExcludedFamilySearchUrl(ann.url)) {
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
        reply: interaction.output_text || "I could not generate an interpretation right now.",
        citations
      });
    } catch (err) {
      const formatted = formatGeminiError(err, "Genealogy assistant request failed.");
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/ai/draft-story", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets or your host environment variables."
      });
    }
    const { title = "", year = "", location = "", peopleFacts = "" } = req.body ?? {};
    if (!title && !peopleFacts) {
      return res.status(400).json({ error: "Provide a story title or linked relative facts." });
    }
    const storyPrompt = `Write a refined, historically grounded editorial family chronicle (250\u2013380 words) based ONLY on these verified facts and historical era context:
Title: ${title}
Year: ${year}
Location: ${location}
Verified Family Facts:
${String(peopleFacts).slice(0, 2500)}

Keep the tone documentary, literary, and warm without inventing unverified relatives.`;
    const storySystem = "You are an editorial family historian. Craft vivid, factual prose anchored in the provided dates, places, and occupations without fabricating genealogical claims.";
    try {
      let interaction;
      if (Date.now() >= heliumCooldownUntil) {
        try {
          interaction = await withTimeout(
            getAi().interactions.create({
              model: "gemini-helium",
              input: storyPrompt,
              system_instruction: storySystem,
              generation_config: { thinking_level: "low" },
              store: false
            }),
            8e3,
            "Story Drafter"
          );
        } catch (primaryErr) {
          const fmt = formatGeminiError(primaryErr, "Primary drafter unavailable.");
          if (fmt.isQuota || fmt.isTimeout) {
            heliumCooldownUntil = Date.now() + COOLDOWN_MS;
          }
          interaction = await withTimeout(
            getAi().interactions.create({
              model: FAST_MODEL,
              input: storyPrompt,
              system_instruction: storySystem,
              generation_config: { thinking_level: "minimal" },
              store: false
            }),
            12e3,
            "Fast Story Drafter"
          );
        }
      } else {
        interaction = await withTimeout(
          getAi().interactions.create({
            model: FAST_MODEL,
            input: storyPrompt,
            system_instruction: storySystem,
            generation_config: { thinking_level: "minimal" },
            store: false
          }),
          12e3,
          "Fast Story Drafter"
        );
      }
      return res.json({ draft: interaction.output_text || "" });
    } catch (err) {
      const formatted = formatGeminiError(err, "Failed to draft story.");
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.post("/api/ai/transcribe-audio", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is not configured. Add it in AI Studio Settings > Secrets or your host environment variables."
      });
    }
    const { audioBase64 = "", mimeType = "" } = req.body ?? {};
    const rawStr = String(audioBase64 || "").trim();
    if (!rawStr) {
      return res.status(400).json({ error: "Audio data is required." });
    }
    let cleanBase64 = rawStr;
    let detectedMime = String(mimeType || "").split(";")[0].trim().toLowerCase();
    const dataUrlMatch = rawStr.match(/^data:([^;,]+)(?:;[^,]+)?;base64,(.+)$/i);
    if (dataUrlMatch) {
      detectedMime = dataUrlMatch[1].trim().toLowerCase();
      cleanBase64 = dataUrlMatch[2].trim();
    }
    if (!detectedMime || !ALLOWED_AUDIO_MIME_TYPES.has(detectedMime)) {
      return res.status(400).json({
        error: `Unsupported audio format (${detectedMime || "unknown"}). Use webm, mp3, wav, ogg, m4a, or aac.`
      });
    }
    if (cleanBase64.length > 1e6) {
      return res.status(413).json({
        error: "Audio clip is too large to transcribe. Please record or upload a shorter clip (under ~500 KB)."
      });
    }
    const apiMime = detectedMime === "audio/m4a" || detectedMime === "audio/x-m4a" ? "audio/mp4" : detectedMime === "audio/x-wav" ? "audio/wav" : detectedMime === "audio/mp3" ? "audio/mpeg" : detectedMime;
    try {
      const interaction = await withTimeout(
        getAudioAi().interactions.create({
          model: "gemini-3.5-transcribe",
          input: [
            {
              type: "audio",
              data: cleanBase64,
              mime_type: apiMime
            },
            {
              type: "text",
              text: "Transcribe this oral history recording accurately and cleanly with natural punctuation."
            }
          ],
          store: false
        }),
        25e3,
        "Audio Transcription"
      );
      return res.json({ transcript: (interaction.output_text || "").trim() });
    } catch (err) {
      const formatted = formatGeminiError(err, "Failed to transcribe audio.");
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });
  app.use((err, req, res, next) => {
    if (req.path.startsWith("/api")) {
      const message = err instanceof Error ? err.message : "Unexpected server error.";
      return res.status(400).json({ error: message });
    }
    return next(err);
  });
  return app;
}
export {
  createApp
};
