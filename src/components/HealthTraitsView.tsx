import React, { useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  HeartPulse,
  Plus,
  Search,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_LENGTHS,
  type HealthTrait,
  type HealthTraitCategory,
  type Person,
} from '../types';

interface HealthTraitsViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  healthTraits: HealthTrait[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const CATEGORIES: Array<{ value: HealthTraitCategory; label: string }> = [
  { value: 'condition', label: 'Medical Condition' },
  { value: 'allergy', label: 'Allergy' },
  { value: 'trait', label: 'Physical / Genetic Trait' },
  { value: 'blood_type', label: 'Blood Type' },
  { value: 'longevity', label: 'Longevity / Wellness' },
  { value: 'other', label: 'Other' },
];

function extractYear(str?: string): number | null {
  if (!str) return null;
  const m = str.match(/\b(1[6-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

export const HealthTraitsView: React.FC<HealthTraitsViewProps> = ({
  treeId,
  userId,
  people,
  healthTraits,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | HealthTraitCategory>('all');
  const [hereditaryOnly, setHereditaryOnly] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [personId, setPersonId] = useState('');
  const [category, setCategory] = useState<HealthTraitCategory>('condition');
  const [title, setTitle] = useState('');
  const [ageOfOnset, setAgeOfOnset] = useState('');
  const [inherited, setInherited] = useState(true);
  const [details, setDetails] = useState('');

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  // Automatic longevity snapshot derived from deceased relatives with birth & death years
  const longevityStats = useMemo(() => {
    const ages: number[] = [];
    let oldest: { name: string; age: number } | null = null;
    people.forEach((p) => {
      if (p.isLiving) return;
      const b = extractYear(p.birthDate);
      const d = extractYear(p.deathDate);
      if (b !== null && d !== null && d > b && d - b <= 120) {
        const age = d - b;
        ages.push(age);
        if (!oldest || age > oldest.age) {
          oldest = { name: `${p.firstName} ${p.lastName}`.trim(), age };
        }
      }
    });
    const avg = ages.length > 0 ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : null;
    return { count: ages.length, avg, oldest: oldest as { name: string; age: number } | null };
  }, [people]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return healthTraits
      .filter((t) => {
        if (catFilter !== 'all' && t.category !== catFilter) return false;
        if (hereditaryOnly && !t.inherited) return false;
        if (!q) return true;
        const p = personMap.get(t.personId);
        const pName = p ? `${p.firstName} ${p.lastName}`.toLowerCase() : '';
        return (
          t.title.toLowerCase().includes(q) ||
          (t.details || '').toLowerCase().includes(q) ||
          pName.includes(q)
        );
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [healthTraits, catFilter, hereditaryOnly, search, personMap]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const targetPersonId = personId || sortedPeople[0]?.id;
    const cleanTitle = title.trim().slice(0, MAX_LENGTHS.traitTitle);
    if (!targetPersonId || !cleanTitle) return;

    setSaving(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'healthTraits'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        personId: targetPersonId,
        category,
        title: cleanTitle,
        inherited,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (details.trim()) payload.details = details.trim().slice(0, MAX_LENGTHS.traitDetails);
      if (ageOfOnset.trim()) payload.ageOfOnset = ageOfOnset.trim().slice(0, MAX_LENGTHS.date);

      await setDoc(ref, payload);
      const p = personMap.get(targetPersonId);
      onLogActivity?.(
        'health_trait_added',
        `Added health/trait note "${cleanTitle}"${p ? ` for ${p.firstName} ${p.lastName}` : ''}`,
        targetPersonId
      );
      setTitle('');
      setAgeOfOnset('');
      setDetails('');
      setInherited(true);
      setShowAdd(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/healthTraits`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (trait: HealthTrait) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'healthTraits', trait.id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/healthTraits/${trait.id}`);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Longevity Summary */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <HeartPulse className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              Family Health &amp; Traits Log
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Private to members of this family tree. Track hereditary patterns, allergies, blood types, and longevity.
            </p>
          </div>
          {canEdit && sortedPeople.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!personId && sortedPeople[0]) setPersonId(sortedPeople[0].id);
                setShowAdd((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Health / Trait Entry
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Logged Entries</p>
            <p className="text-xl font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5">
              {healthTraits.length}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Average Recorded Lifespan</p>
            <p className="text-xl font-mono font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5">
              {longevityStats.avg !== null ? `${longevityStats.avg} yrs` : '—'}
              {longevityStats.count > 0 && (
                <span className="text-[11px] font-normal text-zinc-500 ml-1.5">
                  ({longevityStats.count} ancestors)
                </span>
              )}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Longest Recorded Life</p>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 mt-1 truncate">
              {longevityStats.oldest
                ? `${longevityStats.oldest.name} (${longevityStats.oldest.age} yrs)`
                : 'Add birth & passing years'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search trait, condition, or relative..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as 'all' | HealthTraitCategory)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer px-2">
            <input
              type="checkbox"
              checked={hereditaryOnly}
              onChange={(e) => setHereditaryOnly(e.target.checked)}
              className="rounded border-zinc-300"
            />
            Hereditary only
          </label>
        </div>
      </div>

      {/* Add Form */}
      {showAdd && canEdit && sortedPeople.length > 0 && (
        <form
          onSubmit={handleSave}
          className="border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 rounded-xl p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Record Health Note or Family Trait
            </h3>
            <button type="button" onClick={() => setShowAdd(false)} className="cursor-pointer">
              <X className="w-4 h-4 text-zinc-500" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={personId}
              onChange={(e) => setPersonId(e.target.value)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
            >
              {sortedPeople.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as HealthTraitCategory)}
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
            >
              {CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.date}
              value={ageOfOnset}
              onChange={(e) => setAgeOfOnset(e.target.value)}
              placeholder="Age / decade noted (optional)"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
            />
          </div>

          <input
            type="text"
            required
            maxLength={MAX_LENGTHS.traitTitle}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (e.g., O-Negative blood type, Left-handed, Green eyes, Heart history) *"
            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
          />

          <textarea
            rows={2}
            maxLength={MAX_LENGTHS.traitDetails}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            placeholder="Private family notes, context, or patterns noticed across relatives..."
            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={inherited}
                onChange={(e) => setInherited(e.target.checked)}
                className="rounded border-zinc-300"
              />
              Mark as hereditary / runs in the family
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save Entry'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* List */}
      {filtered.length === 0 ? (
        <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
          No health or trait entries recorded yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((t) => {
            const p = personMap.get(t.personId);
            const catLabel = CATEGORIES.find((c) => c.value === t.category)?.label || t.category;
            return (
              <div
                key={t.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                      {catLabel}
                      {t.inherited ? ' · Hereditary' : ''}
                    </span>
                    {canEdit &&
                      (confirmDeleteId === t.id ? (
                        <div className="flex items-center gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleDelete(t)}
                            className="px-1.5 py-0.5 rounded bg-red-600 text-white cursor-pointer"
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-0.5 rounded text-zinc-500 cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(t.id)}
                          aria-label="Delete health entry"
                          className="text-zinc-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {t.title}
                  </h3>
                  {t.ageOfOnset && (
                    <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      Noted: {t.ageOfOnset}
                    </p>
                  )}
                  {t.details && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      {t.details}
                    </p>
                  )}
                </div>

                {p && (
                  <button
                    type="button"
                    onClick={() => onSelectPersonInTree(p.id)}
                    className="self-start inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-emerald-500 cursor-pointer"
                  >
                    <UserRound className="w-3 h-3" />
                    {p.firstName} {p.lastName}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
