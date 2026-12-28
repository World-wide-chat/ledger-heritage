import React, { useMemo, useState } from 'react';
import { Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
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
  type FamilyTradition,
  type Person,
  type TraditionCategory,
} from '../types';

interface TraditionsViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  traditions: FamilyTradition[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const CATEGORIES: Array<{ id: TraditionCategory; label: string }> = [
  { id: 'holiday', label: 'Holiday Custom' },
  { id: 'saying', label: 'Family Saying' },
  { id: 'ritual', label: 'Ritual & Gathering' },
  { id: 'music', label: 'Song & Music' },
  { id: 'craft', label: 'Craft & Skill' },
  { id: 'other', label: 'Other' },
];

function makeId(): string {
  return `trd_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const TraditionsView: React.FC<TraditionsViewProps> = ({
  treeId,
  userId,
  people,
  traditions,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [filterCategory, setFilterCategory] = useState<'all' | TraditionCategory>('all');
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TraditionCategory>('holiday');
  const [seasonOrOccasion, setSeasonOrOccasion] = useState('');
  const [originBranch, setOriginBranch] = useState('');
  const [story, setStory] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const filtered = useMemo(
    () =>
      traditions
        .filter((t) => (filterCategory === 'all' ? true : t.category === filterCategory))
        .sort((a, b) => a.title.localeCompare(b.title)),
    [traditions, filterCategory]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanTitle = title.trim().slice(0, MAX_LENGTHS.traditionTitle);
    const cleanStory = story.trim().slice(0, MAX_LENGTHS.traditionStory);
    if (!cleanTitle || !cleanStory) {
      setErrorMsg('Please enter both a title and the story behind the tradition.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'traditions', id), {
        id,
        treeId,
        title: cleanTitle,
        category,
        seasonOrOccasion: seasonOrOccasion.trim().slice(0, MAX_LENGTHS.occasion),
        originBranch: originBranch.trim().slice(0, MAX_LENGTHS.caretaker),
        story: cleanStory,
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('tradition_added', `Added family tradition "${cleanTitle}"`);
      setTitle('');
      setSeasonOrOccasion('');
      setOriginBranch('');
      setStory('');
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/traditions`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'traditions', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/traditions/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Family Traditions &amp; Sayings
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Keep beloved holiday rituals, heritage crafts, songs, and unforgettable sayings alive.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value as 'all' | TraditionCategory)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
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
              Add Tradition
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
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.traditionTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title or saying *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as TraditionCategory)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.occasion}
              value={seasonOrOccasion}
              onChange={(e) => setSeasonOrOccasion(e.target.value)}
              placeholder="Season or occasion (e.g. Christmas Eve)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.caretaker}
              value={originBranch}
              onChange={(e) => setOriginBranch(e.target.value)}
              placeholder="Branch or origin (e.g. Maternal Grandparents)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <textarea
            rows={4}
            required
            maxLength={MAX_LENGTHS.traditionStory}
            value={story}
            onChange={(e) => setStory(e.target.value)}
            placeholder="Describe the tradition, exact phrasing of the saying, or how it began..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 leading-relaxed"
          />

          {people.length > 0 && (
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Link relatives who carried this tradition
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {people.map((p) => {
                  const selected = linkedPersonIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setLinkedPersonIds((prev) =>
                          prev.includes(p.id)
                            ? prev.filter((id) => id !== p.id)
                            : [...prev, p.id].slice(0, 20)
                        )
                      }
                      className={`px-2 py-1 text-xs rounded border cursor-pointer ${
                        selected
                          ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600'
                          : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {p.firstName} {p.lastName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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
              Save Tradition
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Sparkles className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No family traditions saved yet. Add a holiday ritual, song, craft, or favorite saying.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((trd) => (
            <article
              key={trd.id}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                    {[
                      CATEGORIES.find((c) => c.id === trd.category)?.label || trd.category,
                      trd.seasonOrOccasion,
                      trd.originBranch,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                    {trd.title}
                  </h3>
                </div>
                {canEdit &&
                  (confirmDeleteId === trd.id ? (
                    <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5">
                      <button
                        type="button"
                        disabled={deletingId === trd.id}
                        onClick={() => handleDelete(trd.id)}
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
                      onClick={() => setConfirmDeleteId(trd.id)}
                      aria-label="Delete tradition"
                      className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ))}
              </div>

              <p className="text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-line leading-relaxed">
                {trd.story}
              </p>

              {trd.linkedPersonIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  {trd.linkedPersonIds.map((pid) => {
                    const rel = personMap.get(pid);
                    if (!rel) return null;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => onSelectPersonInTree(pid)}
                        className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        {rel.firstName} {rel.lastName}
                      </button>
                    );
                  })}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
