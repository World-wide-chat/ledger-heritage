import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trees,
} from 'lucide-react';
import { isTrustedOAuthOrigin } from '../lib/oauthOrigin';
import {
  commitImportedTree,
  type ParsedCitation,
  type ParsedMarriage,
  type ParsedPerson,
  type ParsedTreeData,
} from '../lib/treeImport';
import type { FamilyTree } from '../types';

interface FamilySearchUser {
  id?: string;
  contactName?: string;
  displayName?: string;
  email?: string;
  personId?: string;
  treeUserId?: string;
}

interface AuthStatusResponse {
  configured: boolean;
  connected: boolean;
  environment: 'beta' | 'production';
  authUrl: string;
  redirectUri: string;
  user: FamilySearchUser | null;
}

interface FamilySearchAncestor {
  fsId: string;
  fullName: string;
  givenName: string;
  surname: string;
  gender: 'male' | 'female' | 'unknown';
  living: boolean;
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  ascendancyNumber: string;
}

interface FamilySearchRelationship {
  type: 'couple' | 'parent-child';
  person1Id: string;
  person2Id: string;
}

interface AncestryResponse {
  rootPersonId: string;
  environment: 'beta' | 'production';
  ancestors: FamilySearchAncestor[];
  relationships: FamilySearchRelationship[];
}

interface FamilySearchConnectCardProps {
  firebaseUser?: { uid: string; displayName: string } | null;
  activeTree?: FamilyTree | null;
  canEditActiveTree?: boolean;
  onImportedTree?: (treeId: string, peopleCount: number) => void;
  compact?: boolean;
}

function splitName(a: FamilySearchAncestor): { firstName: string; lastName: string } {
  if (a.givenName || a.surname) {
    return {
      firstName: a.givenName || a.fullName || 'Unknown',
      lastName: a.surname || '',
    };
  }
  const parts = (a.fullName || '').trim().split(/\s+/);
  if (parts.length <= 1) {
    return { firstName: parts[0] || 'Unknown', lastName: '' };
  }
  return {
    firstName: parts.slice(0, -1).join(' '),
    lastName: parts[parts.length - 1],
  };
}

function buildParsedTreeFromFamilySearch(
  ancestry: AncestryResponse,
  ownerName: string
): ParsedTreeData {
  const personMap = new Map<string, ParsedPerson>();

  for (const a of ancestry.ancestors) {
    const { firstName, lastName } = splitName(a);
    personMap.set(a.fsId, {
      tempId: a.fsId,
      firstName,
      lastName,
      maidenName: '',
      gender: a.gender,
      isLiving: a.living,
      birthDate: a.living ? '' : a.birthDate,
      birthPlace: a.living ? '' : a.birthPlace,
      deathDate: a.living ? '' : a.deathDate,
      deathPlace: a.living ? '' : a.deathPlace,
      occupation: '',
      bio: `Imported from FamilySearch (${a.fsId}) via authenticated OAuth Read API.`,
      parentTempIds: [],
      spouseTempIds: [],
    });
  }

  const marriages: ParsedMarriage[] = [];
  const seenMarriages = new Set<string>();

  for (const rel of ancestry.relationships) {
    if (rel.type === 'parent-child') {
      const child = personMap.get(rel.person2Id);
      if (child && personMap.has(rel.person1Id) && !child.parentTempIds.includes(rel.person1Id)) {
        child.parentTempIds.push(rel.person1Id);
      }
    } else if (rel.type === 'couple') {
      const a = personMap.get(rel.person1Id);
      const b = personMap.get(rel.person2Id);
      if (!a || !b) continue;
      if (!a.spouseTempIds.includes(b.tempId)) a.spouseTempIds.push(b.tempId);
      if (!b.spouseTempIds.includes(a.tempId)) b.spouseTempIds.push(a.tempId);
      const pairKey = [a.tempId, b.tempId].sort().join('::');
      if (!seenMarriages.has(pairKey)) {
        seenMarriages.add(pairKey);
        marriages.push({
          tempId: `mar_${pairKey}`,
          spouseATempId: a.tempId,
          spouseBTempId: b.tempId,
          marriageDate: '',
          marriagePlace: '',
          status: 'married',
          notes: 'Imported from FamilySearch Family Tree.',
        });
      }
    }
  }

  const citations: ParsedCitation[] = ancestry.ancestors.map((a) => ({
    tempId: `cit_${a.fsId}`,
    personTempId: a.fsId,
    title: `FamilySearch Profile: ${a.fullName} (${a.fsId})`,
    repository: 'FamilySearch Family Tree',
    recordType: 'FamilySearch Person Profile',
    url: `https://www.familysearch.org/tree/person/details/${encodeURIComponent(a.fsId)}`,
    confidence: 'secondary',
    notes: 'Synced via authenticated FamilySearch OAuth 2.0 Read API.',
  }));

  const people = Array.from(personMap.values());
  const rootName = personMap.get(ancestry.rootPersonId)?.lastName || ownerName || 'FamilySearch';

  return {
    format: 'json',
    sourcePlatform: 'FamilySearch',
    suggestedTitle: `${rootName} Ancestry (FamilySearch)`,
    suggestedDescription: `4-generation lineage imported from FamilySearch Tree starting at ${ancestry.rootPersonId}.`,
    people,
    marriages,
    citations,
    warnings: [],
    truncatedCount: 0,
  };
}

export const FamilySearchConnectCard: React.FC<FamilySearchConnectCardProps> = ({
  firebaseUser,
  activeTree,
  canEditActiveTree = false,
  onImportedTree,
  compact = false,
}) => {
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [loadingAncestry, setLoadingAncestry] = useState(false);
  const [ancestry, setAncestry] = useState<AncestryResponse | null>(null);
  const [importingMode, setImportingMode] = useState<'merge' | 'new' | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/familysearch/auth/status', { credentials: 'include' });
      if (!res.ok) throw new Error('Unable to check FamilySearch connection.');
      const data = (await res.json()) as AuthStatusResponse;
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check FamilySearch status.');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(null);
        void refreshStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setError(event.data.error || 'FamilySearch authentication failed.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [refreshStatus, stopPolling]);

  const handleConnect = async () => {
    setError(null);
    setImportSuccess(null);
    setConnecting(true);
    try {
      const res = await fetch('/api/familysearch/auth/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Failed to prepare FamilySearch authorization URL.');
      }

      const popup = window.open(
        data.url,
        'familysearch_oauth_popup',
        'width=600,height=720'
      );
      if (!popup) {
        setConnecting(false);
        setError('Please allow popups for this site to connect your FamilySearch account.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          await refreshStatus();
        } catch {
          // Non-fatal re-check after popup close
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setError(err instanceof Error ? err.message : 'Unable to start FamilySearch sign-in.');
    }
  };

  const handleDisconnect = async () => {
    setError(null);
    setImportSuccess(null);
    setDisconnecting(true);
    try {
      const res = await fetch('/api/familysearch/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Failed to disconnect FamilySearch session.');
      setAncestry(null);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect.');
    } finally {
      setDisconnecting(false);
    }
  };

  const handleLoadAncestry = async () => {
    setError(null);
    setImportSuccess(null);
    setLoadingAncestry(true);
    try {
      const res = await fetch('/api/familysearch/ancestry?generations=4', {
        credentials: 'include',
      });
      const data = (await res.json()) as AncestryResponse & { error?: string };
      if (!res.ok) {
        if (res.status === 401) {
          await refreshStatus();
        }
        throw new Error(data.error || 'Could not load FamilySearch ancestry.');
      }
      setAncestry(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load FamilySearch ancestors.');
    } finally {
      setLoadingAncestry(false);
    }
  };

  const handleImportAncestry = async (mode: 'merge' | 'new') => {
    if (!firebaseUser || !ancestry) return;
    setError(null);
    setImportSuccess(null);
    setImportingMode(mode);
    try {
      const parsed = buildParsedTreeFromFamilySearch(ancestry, firebaseUser.displayName);
      const importMode = mode === 'merge' && activeTree ? 'merge-active' : 'new-tree';
      const targetTreeId = importMode === 'merge-active' && activeTree ? activeTree.id : undefined;
      const result = await commitImportedTree({
        userId: firebaseUser.uid,
        displayName: firebaseUser.displayName,
        data: parsed,
        mode: importMode,
        targetTreeId,
        newTreeTitle: parsed.suggestedTitle,
        newTreeDescription: parsed.suggestedDescription,
        includeMarriages: true,
        includeCitations: true,
      });
      setImportSuccess(
        `Imported ${result.peopleCount} FamilySearch ancestors and ${result.citationsCount} source citations.`
      );
      onImportedTree?.(result.treeId, result.peopleCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import FamilySearch records.');
    } finally {
      setImportingMode(null);
    }
  };

  return (
    <div
      className={`rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] ${
        compact ? 'p-4 space-y-3' : 'p-5 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0" />
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              FamilySearch Account ({status?.environment === 'production' ? 'Production' : 'Beta OAuth 2.0'})
            </h3>
          </div>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            Connect with your FamilySearch account via OAuth 2.0 PKCE to read your verified person profile and import up to 4 generations of ancestors into Heritage Ledger.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {loadingStatus ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Checking...
            </span>
          ) : status?.connected ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Connected{status.user?.displayName ? `: ${status.user.displayName}` : ''}
              </span>
              <button
                type="button"
                onClick={handleDisconnect}
                disabled={disconnecting}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {disconnecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogOut className="w-3.5 h-3.5" />
                )}
                Disconnect
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={connecting}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
            >
              {connecting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Connecting...
                </>
              ) : (
                <>
                  <ExternalLink className="w-3.5 h-3.5" />
                  Connect FamilySearch (Beta)
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!loadingStatus && status && !status.configured && (
        <div className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg px-3.5 py-2.5 space-y-1.5">
          <p className="font-medium">FamilySearch OAuth Client ID required</p>
          <p className="text-amber-700/90 dark:text-amber-300/90">
            <strong>Where to find it:</strong> Register an app at the{' '}
            <a
              href="https://developers.familysearch.org"
              target="_blank"
              rel="noreferrer"
              className="underline font-mono hover:text-amber-900 dark:hover:text-amber-100"
            >
              FamilySearch Developer Portal
            </a>{' '}
            (targeting <code className="font-mono">identbeta.familysearch.org</code> for beta testing).
          </p>
          <p className="text-amber-700/90 dark:text-amber-300/90">
            <strong>Why it&apos;s not on regular pages:</strong> API credentials and client secrets are kept out of application source code for security and stored securely in AI Studio under <strong>Settings &gt; Secrets</strong> as <code className="font-mono">FAMILYSEARCH_CLIENT_ID</code>.
          </p>
        </div>
      )}

      {error && (
        <p
          role="alert"
          className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-lg px-3 py-2"
        >
          {error}
        </p>
      )}

      {importSuccess && (
        <p className="text-xs text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 rounded-lg px-3 py-2">
          {importSuccess}
        </p>
      )}

      {status?.connected && firebaseUser && (
        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              {status.user?.personId
                ? `Root FamilySearch Person ID: ${status.user.personId}`
                : 'Fetch your authenticated FamilySearch pedigree to preview or import.'}
            </p>
            <button
              type="button"
              onClick={handleLoadAncestry}
              disabled={loadingAncestry}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:border-emerald-800 dark:hover:border-emerald-500 text-zinc-800 dark:text-zinc-200 cursor-pointer"
            >
              {loadingAncestry ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {ancestry ? 'Refresh Ancestors' : 'Load Ancestors (4 Generations)'}
            </button>
          </div>

          {ancestry && (
            <div className="space-y-3">
              <div className="max-h-48 overflow-y-auto divide-y divide-zinc-200 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-lg bg-zinc-50/60 dark:bg-zinc-900/40">
                {ancestry.ancestors.map((a) => (
                  <div
                    key={a.fsId}
                    className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {a.fullName}{' '}
                        <span className="font-mono text-[11px] text-zinc-500">({a.fsId})</span>
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {a.living
                          ? 'Living relative (details protected)'
                          : `${a.birthDate || '?'} – ${a.deathDate || '?'}${
                              a.birthPlace ? ` · ${a.birthPlace}` : ''
                            }`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeTree && canEditActiveTree && (
                  <button
                    type="button"
                    onClick={() => void handleImportAncestry('merge')}
                    disabled={importingMode !== null}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                  >
                    {importingMode === 'merge' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Merge into &ldquo;{activeTree.title}&rdquo;
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleImportAncestry('new')}
                  disabled={importingMode !== null}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 cursor-pointer"
                >
                  {importingMode === 'new' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trees className="w-3.5 h-3.5" />
                  )}
                  Create New Tree ({ancestry.ancestors.length})
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
