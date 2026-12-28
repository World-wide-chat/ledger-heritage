import React, { useMemo, useRef, useState } from 'react';
import {
  ImagePlus,
  Loader2,
  PawPrint,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageFile } from '../lib/imageUtils';
import {
  MAX_LENGTHS,
  type FamilyPet,
  type Person,
  type PetSpecies,
} from '../types';

interface PetsGalleryViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  pets: FamilyPet[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const SPECIES_LABELS: Record<PetSpecies, string> = {
  dog: 'Dog',
  cat: 'Cat',
  horse: 'Horse',
  bird: 'Bird',
  farm: 'Farm Animal',
  other: 'Other',
};

function makeId(): string {
  return `pet_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const PetsGalleryView: React.FC<PetsGalleryViewProps> = ({
  treeId,
  userId,
  people,
  pets,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [query, setQuery] = useState('');
  const [showForm, setShowForm] = useState(false);

  const [name, setName] = useState('');
  const [species, setSpecies] = useState<PetSpecies>('dog');
  const [breed, setBreed] = useState('');
  const [yearsLived, setYearsLived] = useState('');
  const [story, setStory] = useState('');
  const [imageData, setImageData] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () => [...people].sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)),
    [people]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...pets]
      .filter((p) => {
        if (!q) return true;
        return [p.name, p.species, p.breed, p.yearsLived, p.story]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [pets, query]);

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 880, 0.72);
      if (compressed.length > 350000) {
        setErrorMsg('That photo is too large. Please try a smaller image.');
        return;
      }
      setImageData(compressed);
      setErrorMsg(null);
    } catch {
      setErrorMsg('Could not read that photo file.');
    }
  };

  const togglePerson = (pid: string) => {
    setLinkedPersonIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : prev.length < 20 ? [...prev, pid] : prev
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanName = name.trim().slice(0, MAX_LENGTHS.petName);
    if (!cleanName) {
      setErrorMsg('Please enter the pet’s name.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'pets', id), {
        id,
        treeId,
        name: cleanName,
        species,
        breed: breed.trim().slice(0, MAX_LENGTHS.petBreed),
        yearsLived: yearsLived.trim().slice(0, MAX_LENGTHS.yearRange),
        story: story.trim().slice(0, MAX_LENGTHS.petStory),
        imageData: imageData.slice(0, 360000),
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('pet_added', `Added companion "${cleanName}" to the family album`, linkedPersonIds[0]);
      setName('');
      setSpecies('dog');
      setBreed('');
      setYearsLived('');
      setStory('');
      setImageData('');
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/pets`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'pets', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/pets/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <PawPrint className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Family Pets &amp; Companions
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Remember the beloved dogs, cats, horses, and farm companions who shared life across the generations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search pets..."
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
              Add Pet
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
              maxLength={MAX_LENGTHS.petName}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name (e.g. Barnaby, Old Blue) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={species}
              onChange={(e) => setSpecies(e.target.value as PetSpecies)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {(Object.keys(SPECIES_LABELS) as PetSpecies[]).map((s) => (
                <option key={s} value={s}>
                  {SPECIES_LABELS[s]}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.petBreed}
              value={breed}
              onChange={(e) => setBreed(e.target.value)}
              placeholder="Breed or description (optional)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.yearRange}
              value={yearsLived}
              onChange={(e) => setYearsLived(e.target.value)}
              placeholder="Years (e.g. 1978–1991)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <textarea
            rows={3}
            maxLength={MAX_LENGTHS.petStory}
            value={story}
            onChange={(e) => setStory(e.target.value)}
            placeholder="Favorite memory, quirks, or how they joined the family..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Owners &amp; household ({linkedPersonIds.length}/20)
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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                onChange={handleImagePick}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                {imageData ? 'Replace Photo' : 'Add Photo'}
              </button>
              {imageData && (
                <button
                  type="button"
                  onClick={() => setImageData('')}
                  className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-red-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Remove photo
                </button>
              )}
            </div>

            <div className="flex gap-2">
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
                Save Pet
              </button>
            </div>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <PawPrint className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No family pets saved yet. Add photos and stories for the companions everyone still talks about.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((pet) => (
            <article
              key={pet.id}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden flex flex-col"
            >
              {pet.imageData && (
                <img
                  src={pet.imageData}
                  alt={pet.name}
                  className="w-full h-44 object-cover border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900"
                />
              )}
              <div className="p-4 space-y-2 flex-1 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-serif font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {pet.name}
                    </h3>
                    <p className="text-[11px] text-emerald-800 dark:text-emerald-400 font-medium">
                      {[SPECIES_LABELS[pet.species], pet.breed, pet.yearsLived]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>

                  {canEdit &&
                    (confirmDeleteId === pet.id ? (
                      <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === pet.id}
                          onClick={() => handleDelete(pet.id)}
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
                        onClick={() => setConfirmDeleteId(pet.id)}
                        aria-label="Delete pet"
                        className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>

                {pet.story && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-line">
                    {pet.story}
                  </p>
                )}

                {pet.linkedPersonIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 mt-auto">
                    {pet.linkedPersonIds.map((pid) => {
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
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
