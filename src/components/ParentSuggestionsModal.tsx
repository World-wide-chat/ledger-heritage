import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  GitBranchPlus,
  Lightbulb,
  Loader2,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { collection, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  buildSmartTreeHints,
  suggestAllMissingParents,
  type ParentSuggestion,
  type SmartTreeHint,
} from '../lib/parentSuggestions';
import type { DeepSearchPreset } from '../lib/deepSearch';
import type { Citation, Hint, Marriage, Person } from '../types';

interface ParentSuggestionsModalProps {
  treeId: string;
  userId: string;
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  hints: Hint[];
  canEdit: boolean;
  initialTab?: 'parents' | 'hints';
  onClose: () => void;
  onSelectPerson: (personId: string) => void;
  onLinkedParent: (childId: string, label: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

function lifeRange(p: Person): string {
  const b = p.birthDate?.slice(0, 4) || '?';
  const d = p.isLiving ? 'Living' : p.deathDate?.slice(0, 4) || '?';
  return `${b} – ${d}`;
}

export const ParentSuggestionsModal: React.FC<ParentSuggestionsModalProps> = ({
  treeId,
  userId,
  people,
  marriages,
  citations,
  hints,
  canEdit,
  initialTab = 'parents',
  onClose,
  onSelectPerson,
  onLinkedParent,
  onOpenDeepSearch,
}) => {
  const [activeTab, setActiveTab] = useState<'parents' | 'hints'>(initialTab);
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [savedHintIds, setSavedHintIds] = useState<Set<string>>(() => new Set());
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'all' | 'high'>('all');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const parentSuggestions = useMemo(() => {
    const all = suggestAllMissingParents(people, marriages).filter(
      (s) => !dismissedIds.has(s.id)
    );
    return filterMode === 'high' ? all.filter((s) => s.confidence === 'high') : all;
  }, [people, marriages, dismissedIds, filterMode]);

  const smartHints = useMemo(() => {
    const all = buildSmartTreeHints(people, marriages, citations, hints).filter(
      (h) => !dismissedIds.has(h.id)
    );
    return filterMode === 'high' ? all.filter((h) => h.priority === 'high') : all;
  }, [people, marriages, citations, hints, dismissedIds, filterMode]);

  const handleLinkParent = async (suggestion: ParentSuggestion) => {
    if (!canEdit || busyId) return;
    const { child, candidate } = suggestion;
    if ((child.parentIds || []).includes(candidate.id)) return;
    if ((child.parentIds || []).length >= 2) {
      setErrorMsg(`${child.firstName} ${child.lastName} already has 2 linked parents.`);
      return;
    }

    setBusyId(suggestion.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const nextParentIds = Array.from(new Set([...(child.parentIds || []), candidate.id])).slice(
        0,
        4
      );
      await updateDoc(doc(db, 'trees', treeId, 'people', child.id), {
        parentIds: nextParentIds,
        updatedAt: serverTimestamp(),
      });
      const label = `Linked ${candidate.firstName} ${candidate.lastName} as ${suggestion.suggestedRole.toLowerCase()} of ${child.firstName} ${child.lastName}.`;
      setStatusMsg(label);
      onLinkedParent(child.id, label);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/people/${child.id}`);
      setErrorMsg('Could not link this parent. Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSmartHint = async (item: SmartTreeHint) => {
    if (!canEdit || busyId || item.alreadySaved || savedHintIds.has(item.id)) return;
    setBusyId(item.id);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const hintId = `h_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const p = item.person;
      const fullName = `${p.firstName} ${p.lastName}`.trim();
      await setDoc(doc(db, 'trees', treeId, 'hints', hintId), {
        id: hintId,
        treeId,
        personId: p.id,
        candidateName: fullName.slice(0, 140),
        birthDate: (p.birthDate || '').slice(0, 40),
        birthPlace: (p.birthPlace || '').slice(0, 140),
        deathDate: (p.deathDate || '').slice(0, 40),
        deathPlace: (p.deathPlace || '').slice(0, 140),
        sourceTitle: item.title.slice(0, 200),
        sourceUrl: '',
        recordType: item.recordType.slice(0, 80),
        summary: item.description.slice(0, 1200),
        status: 'pending',
        createdBy: userId,
        createdAt: serverTimestamp(),
      });
      setSavedHintIds((prev) => new Set(prev).add(item.id));
      setStatusMsg(`Saved research hint for ${fullName}.`);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/hints`);
      setErrorMsg('Could not save this research hint.');
    } finally {
      setBusyId(null);
    }
  };

  const missingParentsCount = people.filter((p) => (p.parentIds || []).length < 2).length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Suggested Parents and Research Hints"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-50 flex items-center gap-2">
              <GitBranchPlus className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              Suggest Parents &amp; Research Hints
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              In-tree parent matches inferred from spouses, surnames, age gaps, and shared locations — plus actionable clues for {missingParentsCount} relative{missingParentsCount === 1 ? '' : 's'} missing parents.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close suggestions"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs & Filter */}
        <div className="px-6 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 bg-zinc-50/70 dark:bg-zinc-900/40">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-200/70 dark:bg-zinc-800/80">
            <button
              type="button"
              onClick={() => setActiveTab('parents')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'parents'
                  ? 'bg-white dark:bg-[#121821] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              Suggested Parents ({parentSuggestions.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('hints')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                activeTab === 'hints'
                  ? 'bg-white dark:bg-[#121821] text-zinc-900 dark:text-zinc-100 shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              Research Hints ({smartHints.length})
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-zinc-500 dark:text-zinc-400">Show:</span>
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer ${
                filterMode === 'all'
                  ? 'border-emerald-800 dark:border-emerald-500 text-emerald-900 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30'
                  : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('high')}
              className={`px-2.5 py-1 rounded-md border text-xs font-medium cursor-pointer ${
                filterMode === 'high'
                  ? 'border-emerald-800 dark:border-emerald-500 text-emerald-900 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30'
                  : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400'
              }`}
            >
              High Priority
            </button>
          </div>
        </div>

        {/* Status Feedback */}
        {(statusMsg || errorMsg) && (
          <div className="px-6 pt-3">
            {statusMsg && (
              <p className="px-3 py-2 text-xs rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-3.5 h-3.5 shrink-0" />
                {statusMsg}
              </p>
            )}
            {errorMsg && (
              <p className="px-3 py-2 text-xs rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300">
                {errorMsg}
              </p>
            )}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {activeTab === 'parents' && (
            <>
              {parentSuggestions.length === 0 ? (
                <div className="py-10 text-center space-y-3">
                  <UserPlus className="w-8 h-8 text-zinc-300 dark:text-zinc-600 mx-auto" />
                  <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                    {filterMode === 'high'
                      ? 'No high-confidence in-tree parent matches found.'
                      : 'No unlinked parent matches found inside your tree yet.'}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
                    Switch to the <strong>Research Hints</strong> tab to see census, draft, and obituary leads for relatives missing parents.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('hints')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    View Research Hints
                  </button>
                </div>
              ) : (
                parentSuggestions.map((s) => {
                  const isBusy = busyId === s.id;
                  return (
                    <div
                      key={s.id}
                      className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-semibold ${
                                s.confidence === 'high'
                                  ? 'text-emerald-800 dark:text-emerald-400'
                                  : s.confidence === 'medium'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-zinc-500 dark:text-zinc-400'
                              }`}
                            >
                              {s.confidence === 'high'
                                ? 'High confidence'
                                : s.confidence === 'medium'
                                ? 'Likely match'
                                : 'Possible match'}
                            </span>
                            <span className="text-zinc-400">·</span>
                            <span className="text-zinc-500 dark:text-zinc-400">
                              Suggested {s.suggestedRole}
                            </span>
                          </div>

                          <p className="text-sm text-zinc-900 dark:text-zinc-100">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPerson(s.candidate.id);
                                onClose();
                              }}
                              className="font-semibold hover:underline cursor-pointer"
                            >
                              {s.candidate.firstName} {s.candidate.lastName}
                            </button>{' '}
                            <span className="text-zinc-500 dark:text-zinc-400 font-mono text-xs tabular-nums">
                              ({lifeRange(s.candidate)})
                            </span>{' '}
                            <span className="text-zinc-500 dark:text-zinc-400">→ parent of</span>{' '}
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPerson(s.child.id);
                                onClose();
                              }}
                              className="font-semibold hover:underline cursor-pointer"
                            >
                              {s.child.firstName} {s.child.lastName}
                            </button>{' '}
                            <span className="text-zinc-500 dark:text-zinc-400 font-mono text-xs tabular-nums">
                              ({lifeRange(s.child)})
                            </span>
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {canEdit && (
                            <button
                              type="button"
                              disabled={Boolean(busyId)}
                              onClick={() => void handleLinkParent(s)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <GitBranchPlus className="w-3.5 h-3.5" />
                              )}
                              Link Parent
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDismissedIds((prev) => new Set(prev).add(s.id))}
                            className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            Skip
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-600 dark:text-zinc-400 border-t border-zinc-100 dark:border-zinc-800 pt-2">
                        {s.reasons.map((r) => (
                          <span key={r}>· {r}</span>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {activeTab === 'hints' && (
            <>
              {smartHints.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Lightbulb className="w-8 h-8 text-zinc-300 dark:text-zinc-600 mx-auto" />
                  <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                    Your tree has no open research hints right now.
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    Add more birth years, locations, or relatives to generate tailored archival leads.
                  </p>
                </div>
              ) : (
                smartHints.map((h) => {
                  const isSaved = h.alreadySaved || savedHintIds.has(h.id);
                  const isBusy = busyId === h.id;
                  return (
                    <div
                      key={h.id}
                      className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/40 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                            <span
                              className={
                                h.priority === 'high'
                                  ? 'font-semibold text-amber-700 dark:text-amber-400'
                                  : 'font-medium'
                              }
                            >
                              {h.recordType}
                            </span>
                            <span>·</span>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPerson(h.person.id);
                                onClose();
                              }}
                              className="hover:underline cursor-pointer"
                            >
                              {h.person.firstName} {h.person.lastName} ({lifeRange(h.person)})
                            </button>
                          </div>
                          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {h.title}
                          </h3>
                          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                            {h.description}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setDismissedIds((prev) => new Set(prev).add(h.id))}
                          aria-label="Dismiss hint"
                          className="p-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {h.searchPreset && onOpenDeepSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenDeepSearch(h.searchPreset!);
                              onClose();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer"
                          >
                            <Search className="w-3.5 h-3.5" />
                            Search Archives
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            disabled={isSaved || Boolean(busyId)}
                            onClick={() => void handleSaveSmartHint(h)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-60 cursor-pointer"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : isSaved ? (
                              <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                            ) : (
                              <BookmarkPlus className="w-3.5 h-3.5" />
                            )}
                            {isSaved ? 'Saved to Hints' : 'Save as Hint'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
