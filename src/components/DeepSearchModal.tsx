import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  ScrollText,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { collection, doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { getAuthHeaders } from '../lib/historicalDbClient';
import {
  getCategoryLabel,
  isSafeHttpUrl,
  normalizeUrl,
  safeConfidence,
  safeReadJson,
  safeStr,
  SEARCH_CATEGORIES,
  type DeepSearchPreset,
  type DeepSearchResponse,
  type DeepSearchSource,
  type SearchCategory,
} from '../lib/deepSearch';
import { MAX_LENGTHS, type Person, type WebRecordCandidate } from '../types';

interface DeepSearchModalProps {
  preset: DeepSearchPreset;
  treeId: string;
  userId: string;
  people: Person[];
  canEdit: boolean;
  onClose: () => void;
  onImportedPerson: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

export const DeepSearchModal: React.FC<DeepSearchModalProps> = ({
  preset,
  treeId,
  userId,
  people,
  canEdit,
  onClose,
  onImportedPerson,
  onLogActivity,
}) => {
  const [firstName, setFirstName] = useState(preset.firstName || '');
  const [lastName, setLastName] = useState(preset.lastName || '');
  const [query, setQuery] = useState(preset.query || '');
  const [birthYear, setBirthYear] = useState(preset.birthYear || '');
  const [birthPlace, setBirthPlace] = useState(preset.birthPlace || '');
  const [deathYear, setDeathYear] = useState(preset.deathYear || '');
  const [deathPlace, setDeathPlace] = useState(preset.deathPlace || '');
  const [spouseName, setSpouseName] = useState(preset.spouseName || '');
  const [parentNames, setParentNames] = useState(preset.parentNames || '');
  const [occupation, setOccupation] = useState(preset.occupation || '');
  const [extraContext, setExtraContext] = useState(preset.extraContext || '');
  const [category, setCategory] = useState<SearchCategory>(preset.category || 'all');
  const [deepMode, setDeepMode] = useState<boolean>(preset.deepMode ?? true);
  const [showClues, setShowClues] = useState<boolean>(
    Boolean(
      preset.deathYear ||
        preset.deathPlace ||
        preset.spouseName ||
        preset.parentNames ||
        preset.occupation ||
        preset.extraContext
    )
  );
  const [targetPersonId, setTargetPersonId] = useState(preset.personId || '');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [results, setResults] = useState<WebRecordCandidate[]>([]);
  const [sources, setSources] = useState<DeepSearchSource[]>([]);
  const [researchBrief, setResearchBrief] = useState('');
  const [suggestedQueries, setSuggestedQueries] = useState<string[]>([]);
  const [publicApiCount, setPublicApiCount] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [savedActions, setSavedActions] = useState<Record<string, boolean>>({});
  const [logSaved, setLogSaved] = useState(false);
  const [lastQueryLabel, setLastQueryLabel] = useState('');

  const autoRanRef = useRef(false);

  const runSearch = useCallback(
    async (override?: { query?: string; category?: SearchCategory; deepMode?: boolean }) => {
      const nextQuery = override?.query !== undefined ? override.query : query;
      const nextCategory = override?.category ?? category;
      const nextDeep = override?.deepMode ?? deepMode;
      const effectiveSubject = (nextQuery || `${firstName} ${lastName}`.trim()).trim();

      if (!effectiveSubject) {
        setError('Enter a name or search query to run a deep search.');
        return;
      }

      if (override?.query !== undefined) setQuery(override.query);
      if (override?.category) setCategory(override.category);
      if (override?.deepMode !== undefined) setDeepMode(override.deepMode);

      setLoading(true);
      setError(null);
      setWarning(null);
      setSavedActions({});
      setLogSaved(false);
      setHasSearched(true);
      setLastQueryLabel(effectiveSubject);

      try {
        const res = await fetch('/api/records/search', {
          method: 'POST',
          headers: await getAuthHeaders(true),
          body: JSON.stringify({
            firstName: override?.query ? '' : firstName,
            lastName: override?.query ? '' : lastName,
            query: nextQuery,
            birthYear,
            birthPlace,
            deathYear,
            deathPlace,
            spouseName,
            parentNames,
            occupation,
            extraContext,
            category: nextCategory,
            deepMode: nextDeep,
          }),
        });
        const data = await safeReadJson<DeepSearchResponse>(res, 'Deep search failed.');
        if (!res.ok) {
          setError(data.error || 'Deep search failed.');
          setResults([]);
          setSources([]);
          setResearchBrief('');
          setSuggestedQueries([]);
        } else {
          setResults(data.candidates || []);
          setSources(data.sources || []);
          setResearchBrief(data.researchBrief || '');
          setSuggestedQueries(data.suggestedQueries || []);
          setPublicApiCount(data.publicApiCount || 0);
          if (data.warning) setWarning(data.warning);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Network error running deep search.');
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
      query,
      spouseName,
    ]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (preset.autoRun && !autoRanRef.current) {
      autoRanRef.current = true;
      const hasSubject = Boolean((preset.query || `${preset.firstName || ''} ${preset.lastName || ''}`).trim());
      if (hasSubject) {
        void runSearch();
      }
    }
  }, [preset.autoRun, preset.firstName, preset.lastName, preset.query, runSearch]);

  const handleDismissResult = (idx: number) => {
    setResults((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveAsCitation = async (candidate: WebRecordCandidate, idx: number) => {
    if (!canEdit || !targetPersonId) return;
    const key = `cite_${idx}`;
    setBusyKey(key);
    try {
      const citId = `cit_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const srcTitle =
        safeStr(candidate.sourceTitle, MAX_LENGTHS.citationTitle) ||
        safeStr(candidate.candidateName, MAX_LENGTHS.citationTitle) ||
        'Deep Web Archive Record';
      await setDoc(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: targetPersonId,
        title: srcTitle,
        repository: `Heritage Ledger Deep Search (${getCategoryLabel(category)})`,
        recordType: safeStr(candidate.recordType, MAX_LENGTHS.recordType) || 'Web Archive',
        url: normalizeUrl(candidate.sourceUrl),
        confidence: safeConfidence(candidate.confidence),
        notes: safeStr(candidate.summary, MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
      });
      setSavedActions((prev) => ({ ...prev, [key]: true }));
      onLogActivity?.('add_citation', `Cited "${srcTitle}" from Deep Search`, targetPersonId);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/citations`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveAsHint = async (candidate: WebRecordCandidate, idx: number) => {
    if (!canEdit || !targetPersonId) return;
    const key = `hint_${idx}`;
    setBusyKey(key);
    try {
      const hintId = `h_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const srcTitle =
        safeStr(candidate.sourceTitle, MAX_LENGTHS.citationTitle) || 'Deep Web Archive Record';
      await setDoc(doc(db, 'trees', treeId, 'hints', hintId), {
        id: hintId,
        treeId,
        personId: targetPersonId,
        candidateName: safeStr(candidate.candidateName, 140) || 'Archive Record',
        birthDate: safeStr(candidate.birthDate, MAX_LENGTHS.date),
        birthPlace: safeStr(candidate.birthPlace, MAX_LENGTHS.place),
        deathDate: safeStr(candidate.deathDate, MAX_LENGTHS.date),
        deathPlace: safeStr(candidate.deathPlace, MAX_LENGTHS.place),
        sourceTitle: srcTitle,
        sourceUrl: normalizeUrl(candidate.sourceUrl),
        recordType: safeStr(candidate.recordType, MAX_LENGTHS.recordType) || 'Web Archive',
        summary: safeStr(candidate.summary, 1200),
        status: 'pending',
        createdBy: userId,
        createdAt: serverTimestamp(),
      });
      setSavedActions((prev) => ({ ...prev, [key]: true }));
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/hints`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleImportOrMerge = async (candidate: WebRecordCandidate, idx: number) => {
    if (!canEdit) return;
    const key = `import_${idx}`;
    setBusyKey(key);
    const batch = writeBatch(db);
    try {
      const bDate = safeStr(candidate.birthDate, MAX_LENGTHS.date);
      const bPlace = safeStr(candidate.birthPlace, MAX_LENGTHS.place);
      const dDate = safeStr(candidate.deathDate, MAX_LENGTHS.date);
      const dPlace = safeStr(candidate.deathPlace, MAX_LENGTHS.place);
      const occu = safeStr(candidate.occupation, MAX_LENGTHS.occupation);
      const summary = (candidate.summary || '').trim();
      const srcTitle =
        safeStr(candidate.sourceTitle, MAX_LENGTHS.citationTitle) || 'Deep Web Archive Record';
      const srcUrl = normalizeUrl(candidate.sourceUrl);
      const recType = safeStr(candidate.recordType, MAX_LENGTHS.recordType) || 'Web Archive';

      let chosenId = targetPersonId;
      if (chosenId) {
        const existing = people.find((p) => p.id === chosenId);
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
          chosenId = '';
        }
      }

      if (!chosenId) {
        chosenId = `p_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
        const parts = (candidate.candidateName || '').trim().split(/\s+/);
        const fName = (parts[0] || 'Unknown').slice(0, MAX_LENGTHS.firstName);
        const lName = parts.slice(1).join(' ').slice(0, MAX_LENGTHS.lastName);
        batch.set(doc(db, 'trees', treeId, 'people', chosenId), {
          id: chosenId,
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

      const citId = `cit_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      batch.set(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: chosenId,
        title: srcTitle,
        repository: `Heritage Ledger Deep Search (${getCategoryLabel(category)})`,
        recordType: recType,
        url: srcUrl,
        confidence: safeConfidence(candidate.confidence),
        notes: summary.slice(0, MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setSavedActions((prev) => ({ ...prev, [key]: true }));
      onImportedPerson(chosenId);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people`);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveSearchLog = async () => {
    if (!canEdit || logSaved || !lastQueryLabel) return;
    setBusyKey('search_log');
    try {
      const logId = `sl_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const today = new Date().toISOString().slice(0, 10);
      await setDoc(doc(db, 'trees', treeId, 'searchLogs', logId), {
        id: logId,
        treeId,
        personId: targetPersonId || '',
        repository: safeStr(
          `Heritage Ledger ${deepMode ? 'Deep Search' : 'Web Search'} · ${getCategoryLabel(category)}`,
          MAX_LENGTHS.repository
        ),
        searchQuery: safeStr(lastQueryLabel, MAX_LENGTHS.searchQuery),
        searchDate: today,
        outcome: results.length > 0 ? 'found' : 'not_found',
        notes: safeStr(
          researchBrief || `Returned ${results.length} candidate(s) and ${sources.length} grounded source(s).`,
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

  const sortedPeople = [...people].sort((a, b) =>
    `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-900/60">
          <div className="min-w-0">
            <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span className="truncate">{preset.title || 'Deep Archive Search'}</span>
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Searches Library of Congress, Chronicling America, Internet Archive, Open Library, Wikidata, Wikipedia, and live web archives.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
            aria-label="Close deep search"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Category Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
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

          {/* Search Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runSearch();
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Full query, ship, cemetery, surname, or place..."
                className="md:col-span-5 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="First name"
                className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Last name"
                className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={birthYear}
                onChange={(e) => setBirthYear(e.target.value)}
                placeholder="Year"
                className="md:col-span-1 px-2.5 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={birthPlace}
                onChange={(e) => setBirthPlace(e.target.value)}
                placeholder="Location"
                className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>

            {showClues && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40">
                <input
                  type="text"
                  value={deathYear}
                  onChange={(e) => setDeathYear(e.target.value)}
                  placeholder="Death year"
                  className="px-3 py-1.5 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={deathPlace}
                  onChange={(e) => setDeathPlace(e.target.value)}
                  placeholder="Death place / cemetery"
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={spouseName}
                  onChange={(e) => setSpouseName(e.target.value)}
                  placeholder="Spouse name"
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={parentNames}
                  onChange={(e) => setParentNames(e.target.value)}
                  placeholder="Parent names"
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={occupation}
                  onChange={(e) => setOccupation(e.target.value)}
                  placeholder="Occupation / military unit"
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={extraContext}
                  onChange={(e) => setExtraContext(e.target.value)}
                  placeholder="Extra keywords (ship, conflict, county...)"
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={deepMode}
                    onChange={(e) => setDeepMode(e.target.checked)}
                    className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                  />
                  Deep Search Mode (6 archives + thorough reasoning)
                </label>

                <button
                  type="button"
                  onClick={() => setShowClues((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                >
                  {showClues ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  {showClues ? 'Hide extra clues' : 'Add extra clues'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {canEdit && people.length > 0 && (
                  <select
                    value={targetPersonId}
                    onChange={(e) => setTargetPersonId(e.target.value)}
                    className="px-2.5 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 max-w-[200px]"
                  >
                    <option value="">Save as new person</option>
                    {sortedPeople.map((p) => (
                      <option key={p.id} value={p.id}>
                        Link to: {p.firstName} {p.lastName}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                  {deepMode ? 'Run Deep Search' : 'Search Archives'}
                </button>
              </div>
            </div>
          </form>

          {error && (
            <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {warning && (
            <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-800 dark:text-amber-200">
              {warning}
            </div>
          )}

          {loading && (
            <div className="py-10 flex flex-col items-center justify-center gap-2 text-zinc-500 dark:text-zinc-400">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-700 dark:text-emerald-400" />
              <p className="text-sm font-medium">
                {deepMode
                  ? 'Running deep search across 6 historical archives and live web sources...'
                  : 'Searching historical archives...'}
              </p>
            </div>
          )}

          {/* Research Brief & Follow-Ups */}
          {!loading && (researchBrief || suggestedQueries.length > 0) && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 flex-1 min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-900 dark:text-emerald-300">
                    Research Brief
                    {publicApiCount > 0 && ` · ${publicApiCount} public archive hit${publicApiCount === 1 ? '' : 's'}`}
                  </p>
                  {researchBrief && (
                    <p className="text-sm text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-line">
                      {researchBrief}
                    </p>
                  )}
                </div>
                {canEdit && hasSearched && (
                  <button
                    type="button"
                    disabled={logSaved || busyKey === 'search_log'}
                    onClick={() => void handleSaveSearchLog()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-zinc-900 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100/60 dark:hover:bg-emerald-900/40 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    {logSaved ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Logged
                      </>
                    ) : busyKey === 'search_log' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <>
                        <ScrollText className="w-3.5 h-3.5" />
                        Log Search
                      </>
                    )}
                  </button>
                )}
              </div>

              {suggestedQueries.length > 0 && (
                <div className="pt-2 border-t border-emerald-200/70 dark:border-emerald-900/50 space-y-1.5">
                  <p className="text-xs font-medium text-emerald-900 dark:text-emerald-300">
                    Suggested follow-up deep searches:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedQueries.map((sq) => (
                      <button
                        key={sq}
                        type="button"
                        onClick={() => void runSearch({ query: sq, deepMode: true })}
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

          {/* Candidate Results */}
          {!loading && results.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {results.map((cand, idx) => {
                const cited = Boolean(savedActions[`cite_${idx}`]);
                const hinted = Boolean(savedActions[`hint_${idx}`]);
                const imported = Boolean(savedActions[`import_${idx}`]);
                return (
                  <div
                    key={`${cand.candidateName}_${cand.sourceUrl || idx}_${idx}`}
                    className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-zinc-900/40 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">
                            {cand.recordType || 'Historical Record'} ·{' '}
                            {cand.confidence === 'primary'
                              ? 'Primary Source'
                              : cand.confidence === 'secondary'
                                ? 'Secondary Source'
                                : 'Lead'}
                          </p>
                          <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5 break-words">
                            {cand.candidateName}
                          </h3>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDismissResult(idx)}
                          title="Delete this result if it's not right"
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                          aria-label="Delete result"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {(cand.birthDate || cand.birthPlace || cand.deathDate || cand.deathPlace) && (
                        <div className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                          {cand.birthDate || cand.birthPlace
                            ? `Birth: ${[cand.birthDate, cand.birthPlace].filter(Boolean).join(', ')}`
                            : 'Birth: —'}
                          {' · '}
                          {cand.deathDate || cand.deathPlace
                            ? `Death: ${[cand.deathDate, cand.deathPlace].filter(Boolean).join(', ')}`
                            : 'Death: —'}
                        </div>
                      )}

                      {(cand.occupation || cand.spouseName || cand.parentNames) && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-300">
                          {[
                            cand.occupation && `Role: ${cand.occupation}`,
                            cand.spouseName && `Spouse: ${cand.spouseName}`,
                            cand.parentNames && `Parents: ${cand.parentNames}`,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}

                      <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">
                        {cand.summary}
                      </p>
                    </div>

                    <div className="pt-2.5 border-t border-zinc-100 dark:border-zinc-800 space-y-2.5">
                      {isSafeHttpUrl(cand.sourceUrl) && (
                        <a
                          href={cand.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline break-all"
                        >
                          <Globe className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-[340px]">{cand.sourceTitle || cand.sourceUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}

                      {canEdit && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {targetPersonId && (
                            <>
                              <button
                                type="button"
                                disabled={cited || busyKey !== null}
                                onClick={() => void handleSaveAsCitation(cand, idx)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 disabled:opacity-60 cursor-pointer"
                              >
                                {busyKey === `cite_${idx}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : cited ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <BookmarkPlus className="w-3 h-3" />
                                )}
                                {cited ? 'Cited' : 'Save Citation'}
                              </button>
                              <button
                                type="button"
                                disabled={hinted || busyKey !== null}
                                onClick={() => void handleSaveAsHint(cand, idx)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 disabled:opacity-60 cursor-pointer"
                              >
                                {busyKey === `hint_${idx}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : hinted ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                {hinted ? 'Saved Hint' : 'Save Hint'}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            disabled={imported || busyKey !== null}
                            onClick={() => void handleImportOrMerge(cand, idx)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg disabled:opacity-60 cursor-pointer ${
                              imported
                                ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300'
                                : 'bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
                            }`}
                          >
                            {busyKey === `import_${idx}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : imported ? (
                              <Check className="w-3 h-3" />
                            ) : targetPersonId ? (
                              <UserCheck className="w-3 h-3" />
                            ) : (
                              <Plus className="w-3 h-3" />
                            )}
                            {imported ? 'Saved' : targetPersonId ? 'Merge & Cite' : 'Add to Tree'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!loading && hasSearched && results.length === 0 && !error && (
            <div className="py-8 text-center text-sm text-zinc-500 dark:text-zinc-400 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl">
              No matching records left. Try adding extra clues, changing the category, or picking a suggested search above.
            </div>
          )}

          {/* Grounded Sources */}
          {!loading && sources.length > 0 && (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-4">
              <p className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 mb-2 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                Grounded Web Sources Consulted ({sources.filter((s) => isSafeHttpUrl(s.url)).length})
              </p>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {sources
                  .filter((s) => isSafeHttpUrl(s.url))
                  .map((s) => (
                    <li key={s.url} className="text-xs truncate">
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-emerald-800 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 max-w-full"
                      >
                        <span className="truncate">{s.title || s.url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </li>
                  ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
