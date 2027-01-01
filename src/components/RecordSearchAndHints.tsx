import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  ScrollText,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { collection, doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getCategoryLabel,
  isSafeHttpUrl,
  normalizeUrl,
  safeConfidence,
  safeReadJson,
  safeStr,
  SEARCH_CATEGORIES,
  type DeepSearchResponse,
  type DeepSearchSource,
  type SearchCategory,
} from '../lib/deepSearch';
import { getLocalWorkspacePart, updateArchiveFormLocal } from '../lib/workspaceState';
import { getAuthHeaders } from '../lib/historicalDbClient';
import {
  MAX_LENGTHS,
  type BurialRecord,
  type CareerMilestone,
  type Citation,
  type EstateRecord,
  type FamilyResidence,
  type FamilyTree,
  type Hint,
  type Marriage,
  type MilitaryRecord,
  type Person,
  type ResearchTask,
  type WebRecordCandidate,
} from '../types';
import { OwnArchiveDatabase } from './OwnArchiveDatabase';
import { HistoricalRecordsDatabase } from './HistoricalRecordsDatabase';
import { CommunityContributionCenter } from './CommunityContributionCenter';

interface RecordSearchAndHintsProps {
  treeId: string;
  userId: string;
  userName?: string;
  activeTree?: FamilyTree | null;
  people: Person[];
  marriages?: Marriage[];
  hints?: Hint[];
  citations?: Citation[];
  tasks?: ResearchTask[];
  burials?: BurialRecord[];
  militaryRecords?: MilitaryRecord[];
  milestones?: CareerMilestone[];
  estates?: EstateRecord[];
  residences?: FamilyResidence[];
  canEdit: boolean;
  onImportedPerson: (personId: string) => void;
  onImportedTree?: (treeId: string) => void;
  initialQuery?: string;
  initialDeepMode?: boolean;
  initialCategory?: SearchCategory;
  onClearInitialQuery?: () => void;
  onFilterChange?: (filters: { category: SearchCategory; deepMode: boolean }) => void;
}

export const RecordSearchAndHints: React.FC<RecordSearchAndHintsProps> = ({
  treeId,
  userId,
  userName = 'Family Historian',
  activeTree,
  people,
  marriages = [],
  hints = [],
  citations = [],
  tasks = [],
  burials = [],
  militaryRecords = [],
  milestones = [],
  estates = [],
  residences = [],
  canEdit,
  onImportedPerson,
  onImportedTree,
  initialQuery,
  initialDeepMode = true,
  initialCategory = 'all',
  onClearInitialQuery,
  onFilterChange,
}) => {
  const savedFormRef = useRef(getLocalWorkspacePart(userId, 'archiveForm'));
  const saved = initialQuery ? null : savedFormRef.current;

  const [firstName, setFirstName] = useState(saved?.firstName || '');
  const [lastName, setLastName] = useState(saved?.lastName || '');
  const [birthYear, setBirthYear] = useState(saved?.birthYear || '');
  const [birthPlace, setBirthPlace] = useState(saved?.birthPlace || '');
  const [deathYear, setDeathYear] = useState(saved?.deathYear || '');
  const [deathPlace, setDeathPlace] = useState(saved?.deathPlace || '');
  const [spouseName, setSpouseName] = useState(saved?.spouseName || '');
  const [parentNames, setParentNames] = useState(saved?.parentNames || '');
  const [occupation, setOccupation] = useState(saved?.occupation || '');
  const [extraContext, setExtraContext] = useState(saved?.extraContext || '');
  const [category, setCategory] = useState<SearchCategory>(saved?.category || initialCategory);
  const [deepMode, setDeepMode] = useState<boolean>(saved?.deepMode ?? initialDeepMode);
  const [showClues, setShowClues] = useState<boolean>(saved?.showClues ?? false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [results, setResults] = useState<WebRecordCandidate[]>([]);
  const [sources, setSources] = useState<DeepSearchSource[]>([]);
  const [researchBrief, setResearchBrief] = useState('');
  const [suggestedQueries, setSuggestedQueries] = useState<string[]>([]);
  const [publicApiCount, setPublicApiCount] = useState(0);
  const [importedKeys, setImportedKeys] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [mergeTargetByKey, setMergeTargetByKey] = useState<Record<string, string>>({});
  const [logSaved, setLogSaved] = useState(false);
  const [lastQueryLabel, setLastQueryLabel] = useState(saved?.lastQueryLabel || '');
  const [archiveTab, setArchiveTab] = useState<'web' | 'database' | 'my_archive' | 'contributions'>('web');

  const lastAutoQueryRef = useRef<string>('');

  useEffect(() => {
    onFilterChange?.({ category, deepMode });
  }, [category, deepMode, onFilterChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      updateArchiveFormLocal(userId, {
        firstName,
        lastName,
        birthYear,
        birthPlace,
        deathYear,
        deathPlace,
        spouseName,
        parentNames,
        occupation,
        extraContext,
        showClues,
        lastQueryLabel,
        category,
        deepMode,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [
    userId,
    firstName,
    lastName,
    birthYear,
    birthPlace,
    deathYear,
    deathPlace,
    spouseName,
    parentNames,
    occupation,
    extraContext,
    showClues,
    lastQueryLabel,
    category,
    deepMode,
  ]);

  const runSearch = useCallback(
    async (
      e?: React.FormEvent,
      override?: { query?: string; category?: SearchCategory; deepMode?: boolean }
    ) => {
      if (e) e.preventDefault();
      const nextCategory = override?.category ?? category;
      const nextDeep = override?.deepMode ?? deepMode;
      const queryText = (override?.query || '').trim();
      const label = queryText || `${firstName} ${lastName}`.trim() || birthPlace.trim();
      if (!label) {
        setError('Enter a name, place, or query to search historical archives.');
        return;
      }

      if (override?.category) setCategory(override.category);
      if (override?.deepMode !== undefined) setDeepMode(override.deepMode);

      setLoading(true);
      setError(null);
      setWarning(null);
      setImportedKeys(new Set());
      setLogSaved(false);
      setLastQueryLabel(label);

      try {
        const res = await fetch('/api/records/search', {
          method: 'POST',
          headers: await getAuthHeaders(true),
          body: JSON.stringify({
            firstName: queryText ? '' : firstName,
            lastName: queryText ? '' : lastName,
            birthYear,
            birthPlace,
            deathYear,
            deathPlace,
            spouseName,
            parentNames,
            occupation,
            extraContext,
            query: queryText,
            category: nextCategory,
            deepMode: nextDeep,
          }),
        });
        const data = await safeReadJson<DeepSearchResponse>(res, 'Archive search failed.');
        if (!res.ok) {
          setError(data.error || 'Archive search failed.');
        } else {
          setResults(data.candidates || []);
          setSources(data.sources || []);
          setResearchBrief(data.researchBrief || '');
          setSuggestedQueries(data.suggestedQueries || []);
          setPublicApiCount(data.publicApiCount || 0);
          if (data.warning) setWarning(data.warning);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Network error searching archives.');
      } finally {
        setLoading(false);
      }
    },
    [
      birthPlace,
      birthYear,
      category,
      deathPlace,
      deathYear,
      deepMode,
      extraContext,
      firstName,
      lastName,
      occupation,
      parentNames,
      spouseName,
    ]
  );

  useEffect(() => {
    const trimmed = (initialQuery || '').trim();
    if (!trimmed || lastAutoQueryRef.current === trimmed) return;
    lastAutoQueryRef.current = trimmed;
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2) {
      setFirstName(parts[0]);
      setLastName(parts.slice(1).join(' '));
    } else {
      setFirstName('');
      setLastName(trimmed);
    }
    void runSearch(undefined, { query: trimmed, deepMode: initialDeepMode, category: initialCategory });
    onClearInitialQuery?.();
  }, [initialCategory, initialDeepMode, initialQuery, onClearInitialQuery, runSearch]);

  const candidateKey = (cand: WebRecordCandidate, idx: number) =>
    `${cand.candidateName}_${cand.sourceUrl || idx}`;

  const handleDismissCandidate = (keyToRemove: string) => {
    setResults((prev) => prev.filter((c, i) => candidateKey(c, i) !== keyToRemove));
  };

  const handleImportCandidate = async (candidate: WebRecordCandidate, key: string) => {
    if (!canEdit || busyKey !== null) return;
    setBusyKey(key);
    setError(null);
    const mergeId = mergeTargetByKey[key];
    const batch = writeBatch(db);

    try {
      const bDate = safeStr(candidate.birthDate, MAX_LENGTHS.date);
      const bPlace = safeStr(candidate.birthPlace, MAX_LENGTHS.place);
      const dDate = safeStr(candidate.deathDate, MAX_LENGTHS.date);
      const dPlace = safeStr(candidate.deathPlace, MAX_LENGTHS.place);
      const occu = safeStr(candidate.occupation, MAX_LENGTHS.occupation);
      const summary = (candidate.summary || '').trim();
      const srcTitle =
        safeStr(candidate.sourceTitle, MAX_LENGTHS.citationTitle) || 'Historical Web Archive Record';
      const srcUrl = normalizeUrl(candidate.sourceUrl);
      const recType = safeStr(candidate.recordType, MAX_LENGTHS.recordType) || 'Web Archive';

      let targetPersonId = mergeId;
      if (mergeId) {
        const existing = people.find((p) => p.id === mergeId);
        if (existing) {
          batch.update(doc(db, 'trees', treeId, 'people', existing.id), {
            birthDate: existing.birthDate || bDate,
            birthPlace: existing.birthPlace || bPlace,
            deathDate: existing.deathDate || dDate,
            deathPlace: existing.deathPlace || dPlace,
            isLiving: dDate || dPlace ? false : existing.isLiving,
            occupation: existing.occupation || occu,
            bio: summary
              ? (existing.bio ? `${existing.bio}\n\n${summary}` : summary).slice(0, MAX_LENGTHS.bio)
              : (existing.bio || '').slice(0, MAX_LENGTHS.bio),
            updatedAt: serverTimestamp(),
          });
        } else {
          targetPersonId = '';
        }
      }

      if (!targetPersonId) {
        targetPersonId = `p_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
        const parts = (candidate.candidateName || '').trim().split(/\s+/);
        const fName = (parts[0] || 'Unknown').slice(0, MAX_LENGTHS.firstName);
        const lName = parts.slice(1).join(' ').slice(0, MAX_LENGTHS.lastName);

        batch.set(doc(db, 'trees', treeId, 'people', targetPersonId), {
          id: targetPersonId,
          treeId,
          firstName: fName,
          lastName: lName,
          maidenName: '',
          gender: 'unknown',
          isLiving: !dDate && !dPlace,
          birthDate: bDate,
          birthPlace: bPlace,
          deathDate: dDate,
          deathPlace: dPlace,
          occupation: occu,
          bio: [
            summary,
            candidate.spouseName ? `Spouse noted in record: ${candidate.spouseName}` : '',
            candidate.parentNames ? `Parents noted in record: ${candidate.parentNames}` : '',
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, MAX_LENGTHS.bio),
          avatarUrl: '',
          avatarPhotoId: '',
          parentIds: [],
          spouseIds: [],
          createdBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (targetPersonId) {
        const citId = `cit_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
        batch.set(doc(db, 'trees', treeId, 'citations', citId), {
          id: citId,
          treeId,
          personId: targetPersonId,
          title: srcTitle,
          repository: `Heritage Ledger ${deepMode ? 'Deep Search' : 'Web Archive'} (${getCategoryLabel(category)})`,
          recordType: recType,
          url: srcUrl,
          confidence: safeConfidence(candidate.confidence),
          notes: summary.slice(0, MAX_LENGTHS.notes),
          createdBy: userId,
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setImportedKeys((prev) => new Set(prev).add(key));
      if (targetPersonId) onImportedPerson(targetPersonId);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveSearchLog = async () => {
    if (!canEdit || logSaved || !lastQueryLabel) return;
    setBusyKey('log');
    try {
      const logId = `sl_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const today = new Date().toISOString().slice(0, 10);
      await setDoc(doc(db, 'trees', treeId, 'searchLogs', logId), {
        id: logId,
        treeId,
        personId: '',
        repository: safeStr(
          `Heritage Ledger ${deepMode ? 'Deep Search' : 'Web Archive'} · ${getCategoryLabel(category)}`,
          MAX_LENGTHS.repository
        ),
        searchQuery: safeStr(lastQueryLabel, MAX_LENGTHS.searchQuery),
        searchDate: today,
        outcome: results.length > 0 ? 'found' : 'not_found',
        notes: safeStr(
          researchBrief || `Found ${results.length} candidate(s) and ${sources.length} source(s).`,
          1500
        ),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setLogSaved(true);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/searchLogs`);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-3">
        <button
          type="button"
          onClick={() => setArchiveTab('web')}
          className={`inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            archiveTab === 'web'
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
          }`}
        >
          <Globe className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          Open Archive Search
        </button>
        <button
          type="button"
          onClick={() => setArchiveTab('database')}
          className={`inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            archiveTab === 'database'
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
          }`}
        >
          <Database className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          Historical Records Database
        </button>
        <button
          type="button"
          onClick={() => setArchiveTab('my_archive')}
          className={`inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            archiveTab === 'my_archive'
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
          }`}
        >
          <Database className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          Personal Archive
        </button>
        <button
          type="button"
          onClick={() => setArchiveTab('contributions')}
          className={`inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
            archiveTab === 'contributions'
              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
              : 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
          }`}
        >
          <ScrollText className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          Community Contributions
        </button>
      </div>

      {archiveTab === 'contributions' ? (
        <CommunityContributionCenter treeId={treeId} userId={userId} userName={userName} canEdit={canEdit} />
      ) : archiveTab === 'my_archive' ? (
        <OwnArchiveDatabase
          treeId={treeId}
          userId={userId}
          people={people}
          canEdit={canEdit}
          onImportedPerson={onImportedPerson}
        />
      ) : archiveTab === 'database' ? (
        <HistoricalRecordsDatabase
          treeId={treeId}
          userId={userId}
          userName={userName}
          people={people}
          marriages={marriages}
          hints={hints}
          citations={citations}
          tasks={tasks}
          burials={burials}
          militaryRecords={militaryRecords}
          milestones={milestones}
          estates={estates}
          residences={residences}
          canEdit={canEdit}
          onImportedPerson={onImportedPerson}
        />
      ) : (
        <>
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Live Web Archive Search & Auto-Import
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 mt-1">
              Queries Library of Congress, Chronicling America, Internet Archive, Open Library, Wikidata, Wikipedia, and live web archives to import verified relatives and citations.
            </p>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {SEARCH_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                    : 'border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                {cat.shortLabel}
              </button>
            );
          })}
        </div>

        <form onSubmit={(e) => void runSearch(e)} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input
              type="text"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="First name"
              className="px-3.5 py-2.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
            <input
              type="text"
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              placeholder="Last name"
              className="px-3.5 py-2.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
            <input
              type="text"
              value={birthYear}
              onChange={(e) => setBirthYear(e.target.value)}
              placeholder="Birth year (e.g. 1904)"
              className="px-3.5 py-2.5 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
            <input
              type="text"
              value={birthPlace}
              onChange={(e) => setBirthPlace(e.target.value)}
              placeholder="Location (e.g. Maine)"
              className="px-3.5 py-2.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
              {deepMode ? 'Deep Search' : 'Search Archives'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deepMode}
                  onChange={(e) => setDeepMode(e.target.checked)}
                  className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                />
                Deep Search Mode (6 archives + research brief & follow-ups)
              </label>

              <button
                type="button"
                onClick={() => setShowClues((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
              >
                {showClues ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                {showClues ? 'Hide extra clues' : 'Extra clues (death, spouse, keywords)'}
              </button>
            </div>
          </div>

          {showClues && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40">
              <input
                type="text"
                value={deathYear}
                onChange={(e) => setDeathYear(e.target.value)}
                placeholder="Death year"
                className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={deathPlace}
                onChange={(e) => setDeathPlace(e.target.value)}
                placeholder="Death place or cemetery"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={spouseName}
                onChange={(e) => setSpouseName(e.target.value)}
                placeholder="Spouse name"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={parentNames}
                onChange={(e) => setParentNames(e.target.value)}
                placeholder="Parent names"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={occupation}
                onChange={(e) => setOccupation(e.target.value)}
                placeholder="Occupation or military unit"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={extraContext}
                onChange={(e) => setExtraContext(e.target.value)}
                placeholder="Keywords (ship, regiment, county...)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
          )}
        </form>

        {/* Quick Automated Hint Triggers from Tree Members */}
        {people.length > 0 && (
          <div className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Quick deep scan for tree members:
            </span>
            {people.slice(0, 6).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setFirstName(p.firstName);
                  setLastName(p.lastName);
                  setBirthYear(p.birthDate?.slice(0, 4) || '');
                  setBirthPlace(p.birthPlace || '');
                  setDeathYear(p.deathDate?.slice(0, 4) || '');
                  setDeathPlace(p.deathPlace || '');
                  setOccupation(p.occupation || '');
                  void runSearch(undefined, {
                    query: `${p.firstName} ${p.lastName} ${p.birthDate?.slice(0, 4) || ''} ${p.birthPlace || ''}`.trim(),
                    deepMode: true,
                  });
                }}
                className="px-2.5 py-1 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
              >
                {p.firstName} {p.lastName}
              </button>
            ))}
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {warning && (
        <div className="p-3.5 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
          {warning}
        </div>
      )}

      {/* Research Brief & Follow-Ups */}
      {(researchBrief || suggestedQueries.length > 0) && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 flex-1 min-w-0">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" />
                Research Brief
                {publicApiCount > 0 && ` · ${publicApiCount} public archive hit${publicApiCount === 1 ? '' : 's'}`}
              </h3>
              {researchBrief && (
                <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-line">
                  {researchBrief}
                </p>
              )}
            </div>
            {canEdit && lastQueryLabel && (
              <button
                type="button"
                disabled={logSaved || busyKey === 'log'}
                onClick={() => void handleSaveSearchLog()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-900 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100/60 dark:hover:bg-emerald-900/40 disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                {logSaved ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    Logged
                  </>
                ) : busyKey === 'log' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <>
                    <ScrollText className="w-3.5 h-3.5" />
                    Save to Search Log
                  </>
                )}
              </button>
            )}
          </div>

          {suggestedQueries.length > 0 && (
            <div className="pt-2.5 border-t border-emerald-200/70 dark:border-emerald-900/50 space-y-2">
              <p className="text-xs font-medium text-emerald-900 dark:text-emerald-300">
                Suggested follow-up deep searches:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {suggestedQueries.map((sq) => (
                  <button
                    key={sq}
                    type="button"
                    onClick={() => void runSearch(undefined, { query: sq, deepMode: true })}
                    className="px-2.5 py-1 text-xs rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-900 text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer text-left"
                  >
                    {sq}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Results Grid */}
      {results.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {results.map((cand, idx) => {
            const key = candidateKey(cand, idx);
            const isImported = importedKeys.has(key);
            return (
              <div
                key={key}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {cand.recordType || 'Historical Record'} ·{' '}
                        {cand.confidence === 'primary' ? 'Primary Source' : 'Secondary Reference'}
                      </p>
                      <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5 break-words">
                        {cand.candidateName}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDismissCandidate(key)}
                      title="Delete this result if it's not right"
                      aria-label="Delete result"
                      className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                    {cand.birthDate || cand.birthPlace
                      ? `Birth: ${[cand.birthDate, cand.birthPlace].filter(Boolean).join(', ')}`
                      : 'Birth: Unspecified'}
                    {'  ·  '}
                    {cand.deathDate || cand.deathPlace
                      ? `Death: ${[cand.deathDate, cand.deathPlace].filter(Boolean).join(', ')}`
                      : 'Death: Unrecorded'}
                  </div>

                  {(cand.occupation || cand.spouseName || cand.parentNames) && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300">
                      {[
                        cand.occupation && `Occupation: ${cand.occupation}`,
                        cand.spouseName && `Spouse: ${cand.spouseName}`,
                        cand.parentNames && `Parents: ${cand.parentNames}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}

                  <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed">
                    {cand.summary}
                  </p>
                </div>

                <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-3">
                  {isSafeHttpUrl(cand.sourceUrl) && (
                    <a
                      href={cand.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline break-all"
                    >
                      <Globe className="w-3.5 h-3.5 shrink-0" />
                      <span>{cand.sourceTitle || cand.sourceUrl}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  )}

                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={mergeTargetByKey[key] || ''}
                        onChange={(e) =>
                          setMergeTargetByKey((prev) => ({ ...prev, [key]: e.target.value }))
                        }
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                      >
                        <option value="">Import as new person in tree</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            Merge into {p.firstName} {p.lastName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={isImported || busyKey !== null}
                        onClick={() => void handleImportCandidate(cand, key)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                          isImported
                            ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300'
                            : 'bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
                        }`}
                      >
                        {busyKey === key ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Saving...
                          </>
                        ) : isImported ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Imported & Cited
                          </>
                        ) : mergeTargetByKey[key] ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Merge & Cite
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            Place in Tree
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {sources.length > 0 && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 mb-2 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            Grounded Web Citations Consulted
          </h3>
          <ul className="space-y-1.5">
            {sources
              .filter((s) => isSafeHttpUrl(s.url))
              .map((s) => (
                <li key={s.url} className="text-xs">
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-800 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                  >
                    {s.title || s.url}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </li>
              ))}
          </ul>
        </div>
      )}
        </>
      )}
    </div>
  );
};
