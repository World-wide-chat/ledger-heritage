import React, { useMemo, useState } from 'react';
import {
  Church,
  Compass,
  GraduationCap,
  Landmark,
  Loader2,
  MapPin,
  Plus,
  Search,
  Trash2,
  Trees,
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
  type FamilyLandmark,
  type LandmarkType,
  type Person,
} from '../types';

interface LandmarksViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  landmarks: FamilyLandmark[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const PLACE_LABELS: Record<LandmarkType, string> = {
  town: 'Hometown / District',
  church: 'Church / Parish',
  school: 'School / University',
  farm: 'Family Farm / Land',
  courthouse: 'Courthouse / Archive',
  gathering: 'Gathering Spot',
  other: 'Other Landmark',
};

function getPlaceIcon(type: LandmarkType) {
  switch (type) {
    case 'church':
      return Church;
    case 'school':
      return GraduationCap;
    case 'farm':
      return Trees;
    case 'courthouse':
      return Landmark;
    default:
      return Compass;
  }
}

function makeId(): string {
  return `lmk_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const LandmarksView: React.FC<LandmarksViewProps> = ({
  treeId,
  userId,
  people,
  landmarks,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | LandmarkType>('all');
  const [showForm, setShowForm] = useState(false);

  const [name, setName] = useState('');
  const [placeType, setPlaceType] = useState<LandmarkType>('town');
  const [location, setLocation] = useState('');
  const [eraYears, setEraYears] = useState('');
  const [story, setStory] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);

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
    return [...landmarks]
      .filter((l) => (filterType === 'all' ? true : l.placeType === filterType))
      .filter((l) => {
        if (!q) return true;
        return [l.name, l.location, l.eraYears, l.story]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [landmarks, filterType, query]);

  const togglePerson = (pid: string) => {
    setLinkedPersonIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : prev.length < 20 ? [...prev, pid] : prev
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanName = name.trim().slice(0, MAX_LENGTHS.landmarkName);
    if (!cleanName) {
      setErrorMsg('Please enter a place name.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'landmarks', id), {
        id,
        treeId,
        name: cleanName,
        placeType,
        location: location.trim().slice(0, MAX_LENGTHS.place),
        eraYears: eraYears.trim().slice(0, MAX_LENGTHS.yearRange),
        story: story.trim().slice(0, MAX_LENGTHS.landmarkStory),
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('landmark_added', `Added place "${cleanName}" to meaningful places`, linkedPersonIds[0]);
      setName('');
      setPlaceType('town');
      setLocation('');
      setEraYears('');
      setStory('');
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/landmarks`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'landmarks', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/landmarks/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Compass className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Meaningful Places Directory
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Catalog churches, schools, family farms, hometowns, courthouses, and favorite gathering spots across the generations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search places..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | LandmarkType)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All types</option>
            {(Object.keys(PLACE_LABELS) as LandmarkType[]).map((t) => (
              <option key={t} value={t}>
                {PLACE_LABELS[t]}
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
              Add Place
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
              maxLength={MAX_LENGTHS.landmarkName}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Place name (e.g. St. Jude Parish, Lake Cabin) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={placeType}
              onChange={(e) => setPlaceType(e.target.value as LandmarkType)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {(Object.keys(PLACE_LABELS) as LandmarkType[]).map((t) => (
                <option key={t} value={t}>
                  {PLACE_LABELS[t]}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.place}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="City, county, or address"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.yearRange}
              value={eraYears}
              onChange={(e) => setEraYears(e.target.value)}
              placeholder="Years active in family (e.g. 1912–1968)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <textarea
            rows={3}
            maxLength={MAX_LENGTHS.landmarkStory}
            value={story}
            onChange={(e) => setStory(e.target.value)}
            placeholder="Why this place mattered, historic notes, or whether it still stands today..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Connected relatives ({linkedPersonIds.length}/20)
            </p>
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {sortedPeople.map((p) => {
                const selected = linkedPersonIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => togglePerson(p.id)}
                    className={`px-2 py-1 text-[11px] rounded border cursor-pointer transition-colors ${
                      selected
                        ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                        : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {p.firstName} {p.lastName}
                  </button>
                );
              })}
            </div>
          </div>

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
              Save Place
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Compass className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No meaningful places saved yet. Record churches, schools, hometowns, and gathering spots worth visiting.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((place) => {
            const Icon = getPlaceIcon(place.placeType);
            return (
              <article
                key={place.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-2.5 flex flex-col"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border bg-zinc-50 text-zinc-700 border-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:border-zinc-700">
                      <Icon className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                      {PLACE_LABELS[place.placeType]}
                    </span>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {place.name}
                    </h3>
                  </div>

                  {canEdit &&
                    (confirmDeleteId === place.id ? (
                      <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === place.id}
                          onClick={() => handleDelete(place.id)}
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
                        onClick={() => setConfirmDeleteId(place.id)}
                        aria-label="Delete place"
                        className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>

                {(place.location || place.eraYears) && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {place.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        {place.location}
                      </span>
                    )}
                    {place.eraYears && <span className="font-mono text-[11px]">({place.eraYears})</span>}
                  </p>
                )}

                {place.story && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-line">
                    {place.story}
                  </p>
                )}

                {place.linkedPersonIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 mt-auto">
                    {place.linkedPersonIds.map((pid) => {
                      const p = personMap.get(pid);
                      if (!p) return null;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onSelectPersonInTree(pid)}
                          className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {p.firstName} {p.lastName}
                        </button>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
