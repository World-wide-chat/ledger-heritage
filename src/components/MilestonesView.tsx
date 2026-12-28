import React, { useMemo, useState } from 'react';
import {
  Award,
  Briefcase,
  Building2,
  GraduationCap,
  Loader2,
  MapPin,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_LENGTHS,
  type CareerMilestone,
  type MilestoneType,
  type Person,
} from '../types';

interface MilestonesViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  milestones: CareerMilestone[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const MILESTONE_LABELS: Record<MilestoneType, string> = {
  school: 'School',
  degree: 'Degree',
  apprenticeship: 'Apprenticeship',
  job: 'Career / Job',
  business: 'Business Founded',
  award: 'Award / Honor',
  other: 'Other',
};

const MILESTONE_STYLES: Record<MilestoneType, string> = {
  school: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
  degree: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900',
  apprenticeship: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  job: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  business: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900',
  award: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
  other: 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
};

function makeId(): string {
  return `mst_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

function getMilestoneIcon(type: MilestoneType) {
  switch (type) {
    case 'school':
    case 'degree':
      return GraduationCap;
    case 'award':
      return Award;
    case 'business':
      return Building2;
    default:
      return Briefcase;
  }
}

export const MilestonesView: React.FC<MilestonesViewProps> = ({
  treeId,
  userId,
  people,
  milestones,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | MilestoneType>('all');
  const [showForm, setShowForm] = useState(false);

  const [personId, setPersonId] = useState('');
  const [milestoneType, setMilestoneType] = useState<MilestoneType>('degree');
  const [title, setTitle] = useState('');
  const [institution, setInstitution] = useState('');
  const [yearRange, setYearRange] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () => [...people].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)),
    [people]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...milestones]
      .filter((m) => (filterType === 'all' ? true : m.milestoneType === filterType))
      .filter((m) => {
        if (!q) return true;
        const p = personMap.get(m.personId);
        const pName = p ? `${p.firstName} ${p.lastName}` : '';
        return [m.title, m.institution, m.yearRange, m.location, m.notes, pName]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => (b.yearRange || '').localeCompare(a.yearRange || '') || a.title.localeCompare(b.title));
  }, [milestones, filterType, query, personMap]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanTitle = title.trim().slice(0, MAX_LENGTHS.title);
    if (!personId) {
      setErrorMsg('Please select a relative.');
      return;
    }
    if (!cleanTitle) {
      setErrorMsg('Please enter a title (e.g., B.S. in History, Master Carpenter).');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'milestones', id), {
        id,
        treeId,
        personId: personId.slice(0, 128),
        milestoneType,
        title: cleanTitle,
        institution: institution.trim().slice(0, MAX_LENGTHS.institution),
        yearRange: yearRange.trim().slice(0, MAX_LENGTHS.yearRange),
        location: location.trim().slice(0, MAX_LENGTHS.place),
        notes: notes.trim().slice(0, 1500),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const person = personMap.get(personId);
      const who = person ? `${person.firstName} ${person.lastName}`.trim() : 'a relative';
      onLogActivity?.('milestone_added', `Logged "${cleanTitle}" for ${who}`, personId);
      setPersonId('');
      setMilestoneType('degree');
      setTitle('');
      setInstitution('');
      setYearRange('');
      setLocation('');
      setNotes('');
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/milestones`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'milestones', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/milestones/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <GraduationCap className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Education &amp; Career Log
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Record schools, degrees, apprenticeships, family businesses, careers, and honors across generations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search milestones..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | MilestoneType)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All types</option>
            {(Object.keys(MILESTONE_LABELS) as MilestoneType[]).map((t) => (
              <option key={t} value={t}>
                {MILESTONE_LABELS[t]}
              </option>
            ))}
          </select>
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
              Add Milestone
            </button>
          )}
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
            <select
              required
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              <option value="">Select relative *</option>
              {sortedPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
            <select
              value={milestoneType}
              onChange={(e) => setMilestoneType(e.target.value as MilestoneType)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {(Object.keys(MILESTONE_LABELS) as MilestoneType[]).map((t) => (
                <option key={t} value={t}>
                  {MILESTONE_LABELS[t]}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.title}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g. B.A. Education, Hardware Store Owner) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.institution}
              value={institution}
              onChange={(e) => setInstitution(e.target.value)}
              placeholder="School, employer, or organization"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.yearRange}
              value={yearRange}
              onChange={(e) => setYearRange(e.target.value)}
              placeholder="Years (e.g. 1954–1958)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.place}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="City / region"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <textarea
            rows={2}
            maxLength={1500}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Details, diploma notes, promotions, or family anecdotes..."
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
              Save Milestone
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <GraduationCap className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No education or career milestones logged yet. Track graduations, trades, businesses, and honors.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((m) => {
            const linked = personMap.get(m.personId);
            const Icon = getMilestoneIcon(m.milestoneType);
            return (
              <article
                key={m.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border ${MILESTONE_STYLES[m.milestoneType]}`}
                      >
                        <Icon className="w-3 h-3" />
                        {MILESTONE_LABELS[m.milestoneType]}
                      </span>
                      {m.yearRange && (
                        <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                          {m.yearRange}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {m.title}
                    </h3>
                    {m.institution && (
                      <p className="text-xs text-zinc-700 dark:text-zinc-300">{m.institution}</p>
                    )}
                  </div>

                  {canEdit &&
                    (confirmDeleteId === m.id ? (
                      <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === m.id}
                          onClick={() => handleDelete(m.id)}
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
                        onClick={() => setConfirmDeleteId(m.id)}
                        aria-label="Delete milestone"
                        className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>

                {m.location && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                    {m.location}
                  </p>
                )}

                {m.notes && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-line">
                    {m.notes}
                  </p>
                )}

                {linked && (
                  <button
                    type="button"
                    onClick={() => onSelectPersonInTree(linked.id)}
                    className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline pt-1 block cursor-pointer"
                  >
                    {linked.firstName} {linked.lastName} →
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
