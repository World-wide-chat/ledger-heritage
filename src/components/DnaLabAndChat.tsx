import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Dna,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Trash2,
  Upload,
  UserRound,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { safeReadJson } from '../lib/deepSearch';
import { getAuthHeaders } from '../lib/historicalDbClient';
import { getLocalWorkspacePart, updateDnaLocal } from '../lib/workspaceState';
import {
  computeDnaMatch,
  createSampleRawDnaFileContent,
  parseRawDnaText,
  type DnaMatchComputation,
} from '../lib/dnaParser';
import { RelationshipCalculatorView } from './RelationshipCalculatorView';
import {
  MAX_LENGTHS,
  type DnaBranchLink,
  type DnaChat,
  type DnaChatMessage,
  type DnaLineSide,
  type DnaProfile,
  type Person,
} from '../types';

interface DnaLabAndChatProps {
  userId: string;
  userName: string;
  people: Person[];
  treeId?: string | null;
  dnaLinks?: DnaBranchLink[];
  canEdit?: boolean;
  initialSideFilter?: 'all' | DnaLineSide;
  onSideFilterChange?: (side: 'all' | DnaLineSide) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onSelectPersonInTree?: (personId: string) => void;
}

const REGION_COLORS = [
  'bg-emerald-800 dark:bg-emerald-500',
  'bg-amber-700 dark:bg-amber-500',
  'bg-sky-700 dark:bg-sky-500',
  'bg-stone-600 dark:bg-stone-400',
  'bg-teal-700 dark:bg-teal-400',
  'bg-rose-700 dark:bg-rose-400',
];

export const DnaLabAndChat: React.FC<DnaLabAndChatProps> = ({
  userId,
  userName,
  people,
  treeId,
  dnaLinks = [],
  canEdit = false,
  initialSideFilter = 'all',
  onSideFilterChange,
  onLogActivity,
  onSelectPersonInTree,
}) => {
  const defaultAiGreeting = {
    role: 'assistant' as const,
    text: 'Hello! I am your genetic genealogy & archival assistant. Upload your raw DNA kit or click any match to analyze shared centimorgans (cM), chromosome segments, haplogroups, and research next steps.',
  };
  const savedDna = useMemo(() => getLocalWorkspacePart(userId, 'dna'), [userId]);

  const [dnaProfiles, setDnaProfiles] = useState<DnaProfile[]>([]);
  const [chats, setChats] = useState<DnaChat[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(
    savedDna?.activeChatId ?? null
  );
  const [chatMessages, setChatMessages] = useState<DnaChatMessage[]>([]);
  const [matchMessageText, setMatchMessageText] = useState('');
  const [selectedMatch, setSelectedMatch] = useState<DnaMatchComputation | null>(null);

  // Upload state
  const [kitLabel, setKitLabel] = useState(`${userName.split(' ')[0] || 'My'} Autosomal Kit`);
  const [discoverable, setDiscoverable] = useState(true);
  const [uploadingKit, setUploadingKit] = useState(false);
  const [savingLabel, setSavingLabel] = useState(false);
  const [dnaError, setDnaError] = useState<string | null>(null);
  const [dnaStatus, setDnaStatus] = useState<string | null>(null);
  const dnaFileInputRef = useRef<HTMLInputElement | null>(null);

  // Dedicated AI Genealogy Assistant Chat
  const [aiMessages, setAiMessages] = useState<
    Array<{ role: 'user' | 'assistant'; text: string; citations?: Array<{ url: string; title?: string }> }>
  >(
    savedDna?.aiMessages && savedDna.aiMessages.length > 0
      ? savedDna.aiMessages
      : [defaultAiGreeting]
  );
  const [aiInput, setAiInput] = useState('');
  const [aiLoading, setAiLoading] = useState(false);

  // Branch triangulation link state
  const [sideFilter, setSideFilter] = useState<'all' | DnaLineSide>(
    initialSideFilter || savedDna?.sideFilter || 'all'
  );
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkPersonId, setLinkPersonId] = useState('');
  const [linkMatchName, setLinkMatchName] = useState('');
  const [linkSharedCm, setLinkSharedCm] = useState('');
  const [linkSide, setLinkSide] = useState<DnaLineSide>('unknown');
  const [linkRelation, setLinkRelation] = useState('');
  const [linkNotes, setLinkNotes] = useState('');
  const [savingLink, setSavingLink] = useState(false);

  useEffect(() => {
    onSideFilterChange?.(sideFilter);
  }, [sideFilter, onSideFilterChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      updateDnaLocal(userId, { activeChatId, sideFilter, aiMessages });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [userId, activeChatId, sideFilter, aiMessages]);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  const filteredDnaLinks = useMemo(
    () =>
      dnaLinks
        .filter((l) => sideFilter === 'all' || l.side === sideFilter)
        .sort((a, b) => b.sharedCm - a.sharedCm),
    [dnaLinks, sideFilter]
  );

  const handlePrefillBranchLink = (match: DnaMatchComputation) => {
    setLinkMatchName(match.profile.ownerName);
    setLinkSharedCm(String(match.sharedCm));
    setLinkRelation(match.predictedRelation);
    setLinkSide('unknown');
    if (!linkPersonId && sortedPeople[0]) setLinkPersonId(sortedPeople[0].id);
    setShowLinkForm(true);
    document.getElementById('dna-branch-triangulation')?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleSaveBranchLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!treeId || !canEdit || savingLink) return;
    const targetPersonId = linkPersonId || sortedPeople[0]?.id;
    const name = linkMatchName.trim();
    if (!targetPersonId || !name) return;
    const cm = Math.max(0, Math.min(3600, Number(linkSharedCm) || 0));
    setSavingLink(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'dnaLinks'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        personId: targetPersonId,
        matchName: name.slice(0, MAX_LENGTHS.dnaMatchName),
        sharedCm: cm,
        side: linkSide,
        predictedRelation: (linkRelation.trim() || 'Cousin Match').slice(0, 80),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (linkNotes.trim()) payload.notes = linkNotes.trim().slice(0, MAX_LENGTHS.notes);
      await setDoc(ref, payload);
      const p = personMap.get(targetPersonId);
      onLogActivity?.(
        'dna_linked',
        `Linked DNA match "${name}" (${cm} cM, ${linkSide})${p ? ` to ${p.firstName} ${p.lastName}` : ''}`,
        targetPersonId
      );
      setLinkMatchName('');
      setLinkSharedCm('');
      setLinkRelation('');
      setLinkNotes('');
      setLinkSide('unknown');
      setShowLinkForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/dnaLinks`);
    } finally {
      setSavingLink(false);
    }
  };

  const handleDeleteBranchLink = async (link: DnaBranchLink) => {
    if (!treeId || !canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'dnaLinks', link.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/dnaLinks/${link.id}`);
    }
  };

  // Subscribe to discoverable + own DNA profiles
  useEffect(() => {
    const q = query(
      collection(db, 'dnaProfiles'),
      where('discoverable', '==', true),
      limit(40)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as DnaProfile);
        setDnaProfiles(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dnaProfiles')
    );
    return unsub;
  }, []);

  // Subscribe to user's DNA match chat threads
  useEffect(() => {
    const q = query(
      collection(db, 'dnaChats'),
      where('participantIds', 'array-contains', userId),
      limit(25)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as DnaChat);
        setChats(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'dnaChats')
    );
    return unsub;
  }, [userId]);

  // Subscribe to messages for active DNA match chat
  useEffect(() => {
    if (!activeChatId) {
      setChatMessages([]);
      return;
    }
    const q = query(
      collection(db, 'dnaChats', activeChatId, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(100)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setChatMessages(snap.docs.map((d) => d.data() as DnaChatMessage));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `dnaChats/${activeChatId}/messages`)
    );
    return unsub;
  }, [activeChatId]);

  const myKit = useMemo(
    () => dnaProfiles.find((p) => p.ownerId === userId) || null,
    [dnaProfiles, userId]
  );

  const computedMatches = useMemo(() => {
    if (!myKit) return [];
    return dnaProfiles
      .filter((p) => p.ownerId !== userId)
      .map((other) => computeDnaMatch(myKit, other))
      .sort((a, b) => b.sharedCm - a.sharedCm);
  }, [myKit, dnaProfiles, userId]);

  const syncedKitIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (myKit && syncedKitIdRef.current !== myKit.id) {
      syncedKitIdRef.current = myKit.id;
      setKitLabel(myKit.kitLabel || `${userName.split(' ')[0] || 'My'} Autosomal Kit`);
      setDiscoverable(Boolean(myKit.discoverable));
    }
  }, [myKit, userName]);

  useEffect(() => {
    if (!selectedMatch && computedMatches.length > 0) {
      setSelectedMatch(computedMatches[0]);
    }
  }, [computedMatches, selectedMatch]);

  const processAndSaveRawDna = async (rawText: string, fileName: string) => {
    setUploadingKit(true);
    setDnaError(null);
    setDnaStatus(null);
    try {
      const parsed = parseRawDnaText(rawText, fileName);
      // Generate a fresh doc ID so re-uploading replaces the kit cleanly without violating immutable update rules
      const dnaId = `dna_${userId.slice(0, 12)}_${Date.now().toString(36)}`;
      const batch = writeBatch(db);
      if (myKit) {
        batch.delete(doc(db, 'dnaProfiles', myKit.id));
      }
      batch.set(doc(db, 'dnaProfiles', dnaId), {
        id: dnaId,
        ownerId: userId,
        ownerName: userName || 'Genealogy Researcher',
        kitLabel: kitLabel.trim().slice(0, 120) || 'Autosomal Kit',
        provider: parsed.provider,
        snpCount: parsed.snpCount,
        haplogroupMtdna: parsed.haplogroupMtdna,
        haplogroupYdna: parsed.haplogroupYdna,
        topRegion: parsed.topRegion,
        ethnicityBreakdown: parsed.ethnicityBreakdown,
        signatureVector: parsed.signatureVector,
        discoverable,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      setDnaStatus(`DNA kit uploaded (${parsed.snpCount.toLocaleString()} SNPs analyzed).`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'dnaProfiles');
    } finally {
      setUploadingKit(false);
    }
  };

  const handleSaveKitLabel = async () => {
    if (!myKit || savingLabel) return;
    const trimmed = kitLabel.trim().slice(0, 120);
    if (!trimmed) {
      setDnaError('Kit label cannot be empty.');
      return;
    }
    setSavingLabel(true);
    setDnaError(null);
    setDnaStatus(null);
    try {
      await updateDoc(doc(db, 'dnaProfiles', myKit.id), { kitLabel: trimmed });
      setDnaStatus('Kit label saved.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `dnaProfiles/${myKit.id}`);
    } finally {
      setSavingLabel(false);
    }
  };

  const handleToggleDiscoverable = async (val: boolean) => {
    setDiscoverable(val);
    setDnaError(null);
    setDnaStatus(null);
    if (!myKit) return;
    try {
      await updateDoc(doc(db, 'dnaProfiles', myKit.id), { discoverable: val });
      setDnaStatus(val ? 'Cousin matching enabled.' : 'Kit hidden from cousin directory.');
    } catch (err) {
      setDiscoverable(!val);
      handleFirestoreError(err, OperationType.UPDATE, `dnaProfiles/${myKit.id}`);
    }
  };

  const handleDnaFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await processAndSaveRawDna(text, file.name);
    } catch (err) {
      setDnaError(err instanceof Error ? err.message : 'Could not read DNA file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleStartMatchChat = async (match: DnaMatchComputation) => {
    const pair = [userId, match.profile.ownerId].sort();
    const chatId = `chat_${pair[0].slice(0, 14)}_${pair[1].slice(0, 14)}`;
    const existing = chats.find((c) => c.id === chatId);
    if (!existing) {
      try {
        await setDoc(doc(db, 'dnaChats', chatId), {
          id: chatId,
          participantIds: pair,
          participantNames: {
            [userId]: userName || 'You',
            [match.profile.ownerId]: match.profile.ownerName,
          },
          sharedCm: match.sharedCm,
          predictedRelation: match.predictedRelation,
          lastMessage: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `dnaChats/${chatId}`);
      }
    }
    setActiveChatId(chatId);
  };

  const handleSendMatchMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChatId || !matchMessageText.trim()) return;
    const text = matchMessageText.trim().slice(0, MAX_LENGTHS.chatText);
    setMatchMessageText('');
    const msgId = `msg_${doc(collection(db, '_ids')).id.slice(0, 18)}`;

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'dnaChats', activeChatId, 'messages', msgId), {
        id: msgId,
        chatId: activeChatId,
        senderId: userId,
        senderName: userName || 'Researcher',
        text,
        createdAt: serverTimestamp(),
      });
      batch.update(doc(db, 'dnaChats', activeChatId), {
        lastMessage: text.slice(0, 500),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `dnaChats/${activeChatId}/messages`);
    }
  };

  const handleSendAiPrompt = async (e: React.FormEvent, customPrompt?: string) => {
    e.preventDefault();
    const promptText = (customPrompt ?? aiInput).trim();
    if (!promptText || aiLoading) return;

    const nextMessages = [...aiMessages, { role: 'user' as const, text: promptText }];
    setAiMessages(nextMessages);
    if (!customPrompt) setAiInput('');
    setAiLoading(true);

    const treeSummary = people
      .slice(0, 20)
      .map(
        (p) =>
          `${p.firstName} ${p.lastName} (${p.birthDate || '?'} - ${p.isLiving ? 'Living' : p.deathDate || '?'}, ${
            p.birthPlace || ''
          })`
      )
      .join('; ');

    const dnaSummary = myKit
      ? `My DNA Kit (${myKit.provider}): ${myKit.snpCount} SNPs, mtDNA ${myKit.haplogroupMtdna}, Y-DNA ${
          myKit.haplogroupYdna
        }, Top region: ${myKit.topRegion}. Matches: ${computedMatches
          .slice(0, 5)
          .map((m) => `${m.profile.ownerName}: ${m.sharedCm} cM (${m.predictedRelation})`)
          .join(', ')}`
      : 'No DNA kit uploaded yet.';

    try {
      const res = await fetch('/api/ai/genealogy-chat', {
        method: 'POST',
        headers: await getAuthHeaders(true),
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, text: m.text })),
          treeContext: treeSummary,
          dnaContext: dnaSummary,
        }),
      });
      const data = await safeReadJson<{
        error?: string;
        reply?: string;
        citations?: Array<{ url: string; title?: string }>;
      }>(res, 'Could not reach genealogy assistant.');
      if (!res.ok || data.error) {
        setAiMessages((prev) => [
          ...prev,
          { role: 'assistant', text: data.error || 'Could not reach genealogy assistant.' },
        ]);
      } else {
        setAiMessages((prev) => [
          ...prev,
          { role: 'assistant', text: data.reply || 'No response received.', citations: data.citations },
        ]);
      }
    } catch (err) {
      setAiMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Network error reaching assistant.',
        },
      ]);
    } finally {
      setAiLoading(false);
    }
  };

  const activeChatObj = chats.find((c) => c.id === activeChatId) || null;

  return (
    <div className="space-y-6">
      {/* DNA Upload & Summary Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* DNA Uploader */}
        <div className="lg:col-span-5 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-400">
              <Dna className="w-5 h-5" />
              <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Genetic Genealogy & DNA Upload
              </h2>
            </div>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Upload raw autosomal genotype files (.txt or .csv from 23andMe, AncestryDNA, or MyHeritage) to compute ancestry composition, chromosome segments, and distant cousin matches.
            </p>
          </div>

          <div className="space-y-3">
            {dnaError && (
              <div className="px-3 py-2 text-xs rounded-lg bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
                {dnaError}
              </div>
            )}
            {dnaStatus && (
              <div className="px-3 py-2 text-xs rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{dnaStatus}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Kit Label
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={120}
                  value={kitLabel}
                  onChange={(e) => setKitLabel(e.target.value)}
                  className="flex-1 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
                {myKit && (
                  <button
                    type="button"
                    disabled={savingLabel}
                    onClick={handleSaveKitLabel}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
                  >
                    {savingLabel ? 'Saving...' : 'Save Label'}
                  </button>
                )}
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={discoverable}
                onChange={(e) => handleToggleDiscoverable(e.target.checked)}
                className="rounded border-zinc-300"
              />
              Enable cousin matching & match messaging (email stays private)
            </label>

            <div className="flex flex-wrap gap-2 pt-1">
              <input
                ref={dnaFileInputRef}
                type="file"
                accept=".txt,.csv,.tsv"
                className="hidden"
                disabled={uploadingKit}
                onChange={handleDnaFileUpload}
              />
              <button
                type="button"
                disabled={uploadingKit}
                onClick={() => dnaFileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
              >
                {uploadingKit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                Upload Raw DNA File
              </button>
              <button
                type="button"
                disabled={uploadingKit}
                onClick={() =>
                  processAndSaveRawDna(createSampleRawDnaFileContent(userId), 'sample-23andme.txt')
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 disabled:opacity-60 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Load Sample DNA Kit
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Ancestry Composition Chart */}
        <div className="lg:col-span-7 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6">
          {!myKit ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-10">
              <Dna className="w-9 h-9 text-zinc-300 dark:text-zinc-600 mb-3" />
              <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                No DNA Kit Uploaded Yet
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-sm">
                Upload a raw genotype file or load a sample DNA kit to view your interactive ancestry breakdown and cousin matches.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                    {myKit.kitLabel} — Ancestry & Haplogroup Breakdown
                  </h3>
                  <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {myKit.provider} · {myKit.snpCount.toLocaleString()} SNPs analyzed · mtDNA{' '}
                    {myKit.haplogroupMtdna} · Y-DNA {myKit.haplogroupYdna}
                  </p>
                </div>
              </div>

              {/* Stacked Composition Bar */}
              <div className="h-4 w-full rounded-full overflow-hidden flex bg-zinc-100 dark:bg-zinc-800">
                {Object.entries(myKit.ethnicityBreakdown).map(([region, pct], idx) => (
                  <div
                    key={region}
                    style={{ width: `${pct}%` }}
                    title={`${region}: ${pct}%`}
                    className={`${REGION_COLORS[idx % REGION_COLORS.length]} transition-all`}
                  />
                ))}
              </div>

              {/* Detailed Region Bars */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                {Object.entries(myKit.ethnicityBreakdown)
                  .sort((a, b) => b[1] - a[1])
                  .map(([region, pct], idx) => (
                    <div key={region} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-700 dark:text-zinc-300 truncate pr-2">
                          {region}
                        </span>
                        <span className="font-mono tabular-nums font-medium text-zinc-900 dark:text-zinc-100">
                          {pct}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className={`h-full rounded-full ${REGION_COLORS[idx % REGION_COLORS.length]}`}
                        />
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Chromosome Browser + Shared cM Matches */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* DNA Matches List */}
        <div className="lg:col-span-5 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              Genetic Relatives & Matches ({computedMatches.length})
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Click any match to inspect shared chromosome segments or start a private chat.
            </p>
          </div>

          {computedMatches.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 py-8 text-center">
              {myKit
                ? 'No other discoverable DNA kits found in the directory yet. When family members or other researchers upload kits, matches appear here automatically.'
                : 'Upload your DNA kit first to compare shared centimorgans.'}
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
              {computedMatches.map((m) => {
                const isSelected = selectedMatch?.profile.id === m.profile.id;
                return (
                  <div
                    key={m.profile.id}
                    onClick={() => setSelectedMatch(m)}
                    className={`p-3.5 rounded-lg border cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-emerald-800 dark:border-emerald-400 bg-emerald-50/40 dark:bg-emerald-950/25'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                          {m.profile.ownerName}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {m.predictedRelation} · {m.profile.topRegion}
                        </p>
                      </div>
                      <span className="text-sm font-mono tabular-nums font-semibold text-emerald-900 dark:text-emerald-400 shrink-0">
                        {m.sharedCm} cM
                      </span>
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                        {m.sharedSegmentsCount} segments · max {m.longestSegmentCm} cM
                      </span>
                      <div className="flex items-center gap-1.5">
                        {treeId && canEdit && sortedPeople.length > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePrefillBranchLink(m);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 text-[11px] font-medium hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Link2 className="w-3 h-3" />
                            Link to Tree
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleStartMatchChat(m);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 text-[11px] font-medium hover:opacity-90 cursor-pointer"
                        >
                          <MessageSquare className="w-3 h-3" />
                          Message Match
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Interactive Chromosome Segment Browser */}
        <div className="lg:col-span-7 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                Interactive Chromosome Segment Browser (Chr 1–22)
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {selectedMatch
                  ? `Comparing your kit with ${selectedMatch.profile.ownerName} (${selectedMatch.sharedCm} cM across ${selectedMatch.sharedSegmentsCount} segments)`
                  : 'Select a DNA match to inspect autosomal segment triangulation'}
              </p>
            </div>
            {selectedMatch && (
              <button
                type="button"
                onClick={() =>
                  handleSendAiPrompt(
                    { preventDefault: () => {} } as React.FormEvent,
                    `Interpret my DNA match with ${selectedMatch.profile.ownerName}: we share ${selectedMatch.sharedCm} cM across ${selectedMatch.sharedSegmentsCount} segments (longest segment ${selectedMatch.longestSegmentCm} cM). What relationship paths are most plausible?`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Bot className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                Ask AI About This Match
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 pt-1">
            {Array.from({ length: 22 }, (_, i) => i + 1).map((chr) => {
              const segs = (selectedMatch?.chromosomeSegments || []).filter((s) => s.chr === chr);
              return (
                <div key={chr} className="flex items-center gap-3">
                  <span className="w-10 text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 shrink-0">
                    Chr {chr}
                  </span>
                  <div className="flex-1 h-3 rounded-full bg-zinc-100 dark:bg-zinc-800 relative overflow-hidden">
                    {segs.map((s, idx) => (
                      <div
                        key={idx}
                        title={`Chr ${chr}: ${s.cm} cM shared segment`}
                        style={{ left: `${s.startPct}%`, width: `${s.widthPct}%` }}
                        className="absolute top-0 bottom-0 rounded-full bg-emerald-800 dark:bg-emerald-400"
                      />
                    ))}
                  </div>
                  <span className="w-12 text-right text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {segs.length > 0 ? `${segs.reduce((a, b) => a + b.cm, 0)} cM` : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Shared Ancestor & DNA Range Calculator */}
      {people.length > 0 && (
        <RelationshipCalculatorView
          people={people}
          onSelectPersonInTree={onSelectPersonInTree}
        />
      )}

      {/* DNA Branch Triangulation Helper */}
      {treeId && (
        <div
          id="dna-branch-triangulation"
          className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Dna className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                Branch Triangulation — Link DNA Matches to Tree Ancestors
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Assign discovered or external DNA matches to specific branches and paternal/maternal lines.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'paternal', 'maternal', 'both', 'unknown'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSideFilter(s)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium capitalize cursor-pointer ${
                    sideFilter === s
                      ? 'bg-emerald-900 text-white dark:bg-emerald-700'
                      : 'border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  {s}
                </button>
              ))}
              {canEdit && sortedPeople.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!linkPersonId && sortedPeople[0]) setLinkPersonId(sortedPeople[0].id);
                    setShowLinkForm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-emerald-900 text-white text-[11px] font-medium hover:bg-emerald-800 dark:bg-emerald-700 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Add Match Link
                </button>
              )}
            </div>
          </div>

          {showLinkForm && canEdit && sortedPeople.length > 0 && (
            <form
              onSubmit={handleSaveBranchLink}
              className="grid gap-3 sm:grid-cols-4 rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 dark:border-emerald-900/50 dark:bg-emerald-950/20"
            >
              <select
                value={linkPersonId}
                onChange={(e) => setLinkPersonId(e.target.value)}
                className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              >
                {sortedPeople.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName} {p.lastName}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={linkMatchName}
                onChange={(e) => setLinkMatchName(e.target.value)}
                maxLength={MAX_LENGTHS.dnaMatchName}
                placeholder="Match name / kit *"
                className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <input
                type="number"
                min={0}
                max={3600}
                step="0.1"
                value={linkSharedCm}
                onChange={(e) => setLinkSharedCm(e.target.value)}
                placeholder="Shared cM"
                className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <select
                value={linkSide}
                onChange={(e) => setLinkSide(e.target.value as DnaLineSide)}
                className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              >
                <option value="paternal">Paternal Line</option>
                <option value="maternal">Maternal Line</option>
                <option value="both">Both Sides</option>
                <option value="unknown">Unknown Side</option>
              </select>
              <input
                type="text"
                value={linkRelation}
                onChange={(e) => setLinkRelation(e.target.value)}
                placeholder="Predicted relationship (e.g. 2nd Cousin)"
                className="sm:col-span-2 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <input
                type="text"
                value={linkNotes}
                onChange={(e) => setLinkNotes(e.target.value)}
                maxLength={MAX_LENGTHS.notes}
                placeholder="Shared matches or triangulation notes"
                className="sm:col-span-2 rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
              />
              <div className="sm:col-span-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowLinkForm(false)}
                  className="rounded px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLink}
                  className="rounded bg-emerald-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700"
                >
                  {savingLink ? 'Linking…' : 'Save Branch Link'}
                </button>
              </div>
            </form>
          )}

          {filteredDnaLinks.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 text-center py-6 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl">
              No DNA matches linked to tree ancestors yet. Click &ldquo;Link to Tree&rdquo; on a match above or add one manually.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {filteredDnaLinks.map((link) => {
                const ancestor = personMap.get(link.personId);
                const sideTone =
                  link.side === 'paternal'
                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200'
                    : link.side === 'maternal'
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200'
                    : link.side === 'both'
                    ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200'
                    : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300';
                return (
                  <div
                    key={link.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-3.5 text-xs space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                          {link.matchName}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {link.predictedRelation} ·{' '}
                          <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-400">
                            {link.sharedCm} cM
                          </span>
                        </p>
                      </div>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${sideTone}`}>
                        {link.side}
                      </span>
                    </div>
                    {ancestor && (
                      <button
                        type="button"
                        onClick={() => onSelectPersonInTree?.(ancestor.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-800 dark:text-zinc-200 hover:border-emerald-400 cursor-pointer"
                      >
                        <UserRound className="w-3 h-3" />
                        {ancestor.firstName} {ancestor.lastName}
                      </button>
                    )}
                    {link.notes && (
                      <p className="text-[11px] text-zinc-600 dark:text-zinc-400 line-clamp-2">
                        {link.notes}
                      </p>
                    )}
                    {canEdit && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleDeleteBranchLink(link)}
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Dual Chat Studio: Real-Time DNA Match Messaging + Dedicated Genealogy AI Assistant */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Real-Time Chat with DNA Matches */}
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] flex flex-col h-[460px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                DNA Match Direct Chat
              </h3>
            </div>
            {chats.length > 0 && (
              <select
                value={activeChatId || ''}
                onChange={(e) => setActiveChatId(e.target.value || null)}
                className="px-2.5 py-1 text-xs rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                <option value="">Select conversation...</option>
                {chats.map((c) => {
                  const otherId = c.participantIds.find((id) => id !== userId) || '';
                  return (
                    <option key={c.id} value={c.id}>
                      {c.participantNames?.[otherId] || 'Relative'} ({c.sharedCm} cM)
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-zinc-50/50 dark:bg-[#0D1219]/50">
            {!activeChatObj ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <MessageSquare className="w-7 h-7 text-zinc-300 dark:text-zinc-600 mb-2" />
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Select a match above and click "Message Match" to compare surnames, shared ancestors, and family trees in real time.
                </p>
              </div>
            ) : chatMessages.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 text-center py-10">
                Start the conversation—share your earliest known surname or geographic region.
              </p>
            ) : (
              chatMessages.map((msg) => {
                const isMine = msg.senderId === userId;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                  >
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400 mb-1">
                      {msg.senderName}
                    </span>
                    <div
                      className={`max-w-[82%] px-3.5 py-2 rounded-xl text-xs leading-relaxed ${
                        isMine
                          ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                          : 'bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <form
            onSubmit={handleSendMatchMessage}
            className="p-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2 bg-white dark:bg-[#121821]"
          >
            <input
              type="text"
              disabled={!activeChatObj}
              value={matchMessageText}
              onChange={(e) => setMatchMessageText(e.target.value)}
              placeholder={
                activeChatObj ? 'Message your DNA relative...' : 'Select a match to chat'
              }
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <button
              type="submit"
              disabled={!activeChatObj || !matchMessageText.trim()}
              className="p-2 rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>

        {/* 2. Dedicated Genealogy AI Assistant */}
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] flex flex-col h-[460px] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                Genealogy & DNA Interpretation Assistant
              </h3>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-zinc-50/50 dark:bg-[#0D1219]/50">
            {aiMessages.map((m, idx) => (
              <div
                key={idx}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] px-3.5 py-2.5 rounded-xl text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-100'
                  }`}
                >
                  {m.text}
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-2 pt-2 border-t border-zinc-200 dark:border-zinc-700 space-y-1">
                      {m.citations
                        .filter((c) => c.url && /^https?:\/\//i.test(c.url.trim()))
                        .map((c) => (
                          <a
                            key={c.url}
                            href={c.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate">{c.title || c.url}</span>
                          </a>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {aiLoading && (
              <div className="flex items-center gap-2 text-xs text-zinc-500">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Analyzing genetic and archival records...</span>
              </div>
            )}
          </div>

          <form
            onSubmit={(e) => handleSendAiPrompt(e)}
            className="p-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center gap-2 bg-white dark:bg-[#121821]"
          >
            <input
              type="text"
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              placeholder="Ask about cM ranges, haplogroups, or archival sources..."
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <button
              type="submit"
              disabled={aiLoading || !aiInput.trim()}
              className="p-2 rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
