import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  Plus,
  Search,
  SearchCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { DeepSearchPreset } from '../lib/deepSearch';
import {
  MAX_LENGTHS,
  type ArchiveSearchLog,
  type Person,
  type SearchOutcome,
} from '../types';

interface SearchLogViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  searchLogs: ArchiveSearchLog[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

const OUTCOME_META: Record<
  SearchOutcome,
  { label: string; badge: string; icon: React.ComponentType<{ className?: string }> }
> = {
  found: {
    label: 'Found Record',
    badge: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
    icon: CheckCircle2,
  },
  not_found: {
    label: 'Not Found',
    badge: 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
    icon: XCircle,
  },
  in_progress: {
    label: 'In Progress',
    badge: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
    icon: Clock,
  },
  needs_followup: {
    label: 'Needs Follow-up',
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
    icon: HelpCircle,
  },
};

function makeId(): string {
  return `srch_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 17)}`;
}

export const SearchLogView: React.FC<SearchLogViewProps> = ({
  treeId,
  userId,
  people,
  searchLogs,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}) => {
  const [query, setQuery] = useState('');
  const [filterOutcome, setFilterOutcome] = useState<'all' | SearchOutcome>('all');
  const [showForm, setShowForm] = useState(false);

  const [personId, setPersonId] = useState('');
  const [repository, setRepository] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDate, setSearchDate] = useState('');
  const [outcome, setOutcome] = useState<SearchOutcome>('not_found');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () => [...people].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)),
    [people]
  );

  const counts = useMemo(() => {
    const c: Record<SearchOutcome, number> = {
      found: 0,
      not_found: 0,
      in_progress: 0,
      needs_followup: 0,
    };
    searchLogs.forEach((l) => {
      if (l.outcome in c) c[l.outcome] += 1;
    });
    return c;
  }, [searchLogs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...searchLogs]
      .filter((l) => (filterOutcome === 'all' ? true : l.outcome === filterOutcome))
      .filter((l) => {
        if (!q) return true;
        const p = l.personId ? personMap.get(l.personId) : undefined;
        const pName = p ? `${p.firstName} ${p.lastName}` : '';
        return [l.repository, l.searchQuery, l.searchDate, l.notes, pName]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => (b.searchDate || '').localeCompare(a.searchDate || '') || a.repository.localeCompare(b.repository));
  }, [searchLogs, filterOutcome, query, personMap]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanRepo = repository.trim().slice(0, MAX_LENGTHS.repository);
    const cleanQuery = searchQuery.trim().slice(0, MAX_LENGTHS.searchQuery);
    if (!cleanRepo || !cleanQuery) {
      setErrorMsg('Please enter both the repository/archive and what you searched for.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'searchLogs', id), {
        id,
        treeId,
        personId: personId.slice(0, 128),
        repository: cleanRepo,
        searchQuery: cleanQuery,
        searchDate: searchDate.trim().slice(0, MAX_LENGTHS.date),
        outcome,
        notes: notes.trim().slice(0, 1500),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.(
        'search_logged',
        `Logged archive search at "${cleanRepo}" (${OUTCOME_META[outcome].label})`,
        personId || undefined
      );
      setPersonId('');
      setRepository('');
      setSearchQuery('');
      setSearchDate('');
      setOutcome('not_found');
      setNotes('');
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/searchLogs`);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (logId: string, nextOutcome: SearchOutcome) => {
    if (!canEdit || updatingId) return;
    setUpdatingId(logId);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'searchLogs', logId), {
        outcome: nextOutcome,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/searchLogs/${logId}`);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'searchLogs', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/searchLogs/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <SearchCheck className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              Archive Search Log
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Track courthouses, parish books, libraries, and databases already checked — including negative searches so no one repeats dead ends.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search archive logs..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setShowForm((v) => !v);
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Search
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFilterOutcome('all')}
            className={`px-3 py-1 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              filterOutcome === 'all'
                ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
            }`}
          >
            All ({searchLogs.length})
          </button>
          {(Object.keys(OUTCOME_META) as SearchOutcome[]).map((o) => {
            const meta = OUTCOME_META[o];
            return (
              <button
                key={o}
                type="button"
                onClick={() => setFilterOutcome(o)}
                className={`px-3 py-1 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                  filterOutcome === o
                    ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                    : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                {meta.label} ({counts[o]})
              </button>
            );
          })}
        </div>
      </div>

      {showForm && canEdit && (
        <form
          onSubmit={handleSave}
          className="border border-emerald-200 dark:border-emerald-900/60 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4"
        >
          {errorMsg && (
            <p className="text-xs px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
              {errorMsg}
            </p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.repository}
              value={repository}
              onChange={(e) => setRepository(e.target.value)}
              placeholder="Repository / Archive (e.g. Cook County Courthouse) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.searchQuery}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="What you searched for (e.g. 1910–1915 marriage index) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              <option value="">Link to relative (optional)</option>
              {sortedPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as SearchOutcome)}
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                {(Object.keys(OUTCOME_META) as SearchOutcome[]).map((o) => (
                  <option key={o} value={o}>
                    {OUTCOME_META[o].label}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={searchDate}
                onChange={(e) => setSearchDate(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
            </div>
          </div>

          <textarea
            rows={2}
            maxLength={1500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Microfilm roll, spelling variations tried, clerk's notes, or why nothing was found..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Log Entry
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <SearchCheck className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No archive searches recorded yet. Log both successful hits and empty searches to save hours later.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((log) => {
            const linked = log.personId ? personMap.get(log.personId) : undefined;
            const meta = OUTCOME_META[log.outcome] || OUTCOME_META.not_found;
            const Icon = meta.icon;
            return (
              <article
                key={log.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border ${meta.badge}`}
                      >
                        <Icon className="w-3 h-3" />
                        {meta.label}
                      </span>
                      <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {log.repository}
                      </span>
                      {log.searchDate && (
                        <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                          {log.searchDate}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-zinc-700 dark:text-zinc-200">{log.searchQuery}</p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {canEdit && (
                      <select
                        aria-label="Update search outcome"
                        value={log.outcome}
                        disabled={updatingId === log.id}
                        onChange={(e) => handleStatusChange(log.id, e.target.value as SearchOutcome)}
                        className="px-2 py-1 text-[11px] rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 cursor-pointer disabled:opacity-60"
                      >
                        {(Object.keys(OUTCOME_META) as SearchOutcome[]).map((o) => (
                          <option key={o} value={o}>
                            {OUTCOME_META[o].label}
                          </option>
                        ))}
                      </select>
                    )}

                    {canEdit &&
                      (confirmDeleteId === log.id ? (
                        <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5">
                          <button
                            type="button"
                            disabled={deletingId === log.id}
                            onClick={() => handleDelete(log.id)}
                            className="text-[11px] font-semibold text-red-700 dark:text-red-300 cursor-pointer"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-[11px] text-zinc-500 cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(log.id)}
                          aria-label="Delete search log"
                          className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                </div>

                {log.notes && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-line">
                    {log.notes}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-0.5">
                  {linked && (
                    <button
                      type="button"
                      onClick={() => onSelectPersonInTree(linked.id)}
                      className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {linked.firstName} {linked.lastName} →
                    </button>
                  )}
                  {onOpenDeepSearch && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenDeepSearch({
                          title: `Re-run Deep Search: ${log.searchQuery.slice(0, 50)}`,
                          query: log.searchQuery,
                          firstName: linked?.firstName || '',
                          lastName: linked?.lastName || '',
                          birthYear: linked?.birthDate?.slice(0, 4) || '',
                          birthPlace: linked?.birthPlace || '',
                          extraContext: log.notes || '',
                          personId: linked?.id,
                          category: 'all',
                          deepMode: true,
                          autoRun: true,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      Re-run Deep Search
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
