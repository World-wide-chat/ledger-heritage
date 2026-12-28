import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  BookOpen,
  Camera,
  FileDown,
  Gem,
  Mail,
  MapPin,
  Medal,
  Package,
  Plus,
  Trash2,
  Upload,
  UserRound,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportHeirloomCatalogPdf } from '../lib/heirloomPdf';
import { compressImageFile } from '../lib/imageUtils';
import {
  MAX_LENGTHS,
  type Heirloom,
  type HeirloomCategory,
  type Person,
} from '../types';

interface HeirloomVaultViewProps {
  treeTitle?: string;
  treeId: string;
  userId: string;
  userName: string;
  people: Person[];
  heirlooms: Heirloom[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const CATEGORIES: { value: HeirloomCategory; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: 'letter', label: 'Letter', icon: Mail },
  { value: 'recipe', label: 'Recipe', icon: UtensilsCrossed },
  { value: 'military', label: 'Military', icon: Medal },
  { value: 'jewelry', label: 'Jewelry', icon: Gem },
  { value: 'book', label: 'Book / Bible', icon: BookOpen },
  { value: 'photo', label: 'Framed Photo', icon: Camera },
  { value: 'other', label: 'Other', icon: Package },
];

const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.value, c])) as Record<
  HeirloomCategory,
  (typeof CATEGORIES)[number]
>;

export function HeirloomVaultView({
  treeTitle = 'Family Tree',
  treeId,
  userId,
  people,
  heirlooms,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}: HeirloomVaultViewProps) {
  const [filterCategory, setFilterCategory] = useState<'all' | HeirloomCategory>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedHeirloom, setSelectedHeirloom] = useState<Heirloom | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<HeirloomCategory>('letter');
  const [originYear, setOriginYear] = useState('');
  const [caretaker, setCaretaker] = useState('');
  const [location, setLocation] = useState('');
  const [story, setStory] = useState('');
  const [imageData, setImageData] = useState<string>('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedHeirloom(null);
        setShowAddModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const personMap = useMemo(() => {
    const m = new Map<string, Person>();
    people.forEach((p) => m.set(p.id, p));
    return m;
  }, [people]);

  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  const filtered = useMemo(
    () =>
      filterCategory === 'all'
        ? heirlooms
        : heirlooms.filter((h) => h.category === filterCategory),
    [heirlooms, filterCategory]
  );

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploadingImage(true);
    try {
      const compressed = await compressImageFile(file, 900, 0.78);
      setImageData(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const toggleLinkedPerson = (personId: string) => {
    setLinkedPersonIds((prev) =>
      prev.includes(personId) ? prev.filter((id) => id !== personId) : [...prev, personId]
    );
  };

  const resetForm = () => {
    setTitle('');
    setCategory('letter');
    setOriginYear('');
    setCaretaker('');
    setLocation('');
    setStory('');
    setImageData('');
    setLinkedPersonIds([]);
    setErrorMsg(null);
  };

  const handleSaveHeirloom = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setErrorMsg('Please give this heirloom a title.');
      return;
    }
    setSaving(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'heirlooms'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        title: trimmedTitle.slice(0, MAX_LENGTHS.heirloomTitle),
        category,
        linkedPersonIds,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (originYear.trim()) payload.originYear = originYear.trim().slice(0, MAX_LENGTHS.date);
      if (caretaker.trim()) payload.caretaker = caretaker.trim().slice(0, MAX_LENGTHS.caretaker);
      if (location.trim()) payload.location = location.trim().slice(0, MAX_LENGTHS.place);
      if (story.trim()) payload.story = story.trim().slice(0, MAX_LENGTHS.bio);
      if (imageData) payload.imageData = imageData;

      await setDoc(ref, payload);
      onLogActivity?.(
        'heirloom_added',
        `Cataloged heirloom "${trimmedTitle.slice(0, 80)}"`,
        linkedPersonIds[0]
      );
      resetForm();
      setShowAddModal(false);
    } catch (err) {
      setErrorMsg('Failed to save heirloom. Please try again.');
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/heirlooms`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (h: Heirloom) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'heirlooms', h.id));
      setConfirmDeleteId(null);
      setSelectedHeirloom(null);
      onLogActivity?.('heirloom_deleted', `Removed heirloom "${h.title.slice(0, 80)}"`, h.linkedPersonIds[0]);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/heirlooms/${h.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Heirloom &amp; Artifact Vault
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Catalog physical family keepsakes—letters, recipes, medals, jewelry, and Bibles—with their caretaker and provenance.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {heirlooms.length > 0 && (
            <button
              type="button"
              onClick={() => exportHeirloomCatalogPdf(treeTitle, heirlooms, people)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer shadow-xs transition"
              title="Download archival heirloom catalog PDF"
            >
              <FileDown className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Export PDF
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAddModal(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-900 px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-emerald-800 dark:bg-emerald-700 dark:hover:bg-emerald-600 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Heirloom
            </button>
          )}
        </div>
      </div>

      {/* Category Filter */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setFilterCategory('all')}
          className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
            filterCategory === 'all'
              ? 'bg-emerald-900 text-white dark:bg-emerald-700'
              : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
          }`}
        >
          All ({heirlooms.length})
        </button>
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const count = heirlooms.filter((h) => h.category === cat.value).length;
          return (
            <button
              key={cat.value}
              type="button"
              onClick={() => setFilterCategory(cat.value)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                filterCategory === cat.value
                  ? 'bg-emerald-900 text-white dark:bg-emerald-700'
                  : 'border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {cat.label} ({count})
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <Package className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No heirlooms cataloged here yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Preserve the story of who currently keeps each family treasure and how it passed down the generations.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((h) => {
            const meta = CATEGORY_MAP[h.category] || CATEGORY_MAP.other;
            const Icon = meta.icon;
            return (
              <button
                key={h.id}
                type="button"
                onClick={() => {
                  setConfirmDeleteId(null);
                  setSelectedHeirloom(h);
                }}
                className="group flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left shadow-sm transition hover:border-emerald-400 hover:shadow-md dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="relative h-44 w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800">
                  {h.imageData ? (
                    <img
                      src={h.imageData}
                      alt={h.title}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-400">
                      <Icon className="h-12 w-12" />
                    </div>
                  )}
                  <span className="absolute left-3 top-3 inline-flex items-center gap-1 rounded-md bg-white/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-800 shadow-sm dark:bg-zinc-950/85 dark:text-zinc-200">
                    <Icon className="h-3 w-3" />
                    {meta.label}
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-serif text-lg leading-snug text-zinc-900 dark:text-zinc-100">
                      {h.title}
                    </h3>
                    {h.originYear && (
                      <span className="shrink-0 text-xs font-medium text-zinc-500">
                        {h.originYear}
                      </span>
                    )}
                  </div>
                  {h.story && (
                    <p className="mt-1.5 line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">
                      {h.story}
                    </p>
                  )}
                  <div className="mt-auto pt-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                    {h.caretaker && <div>Kept by: <span className="font-medium text-zinc-700 dark:text-zinc-200">{h.caretaker}</span></div>}
                    {h.location && (
                      <div className="mt-0.5 inline-flex items-center gap-1">
                        <MapPin className="h-3 w-3" />
                        {h.location}
                      </div>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Add Heirloom Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setShowAddModal(false)}
        >
          <form
            onSubmit={handleSaveHeirloom}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
              <h3 className="font-serif text-xl text-zinc-900 dark:text-zinc-100">
                Catalog Family Heirloom
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Artifact Title *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={MAX_LENGTHS.heirloomTitle}
                  placeholder="e.g., 1943 V-Mail Letters from Normandy"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as HeirloomCategory)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Origin Year / Era
                  </label>
                  <input
                    type="text"
                    value={originYear}
                    onChange={(e) => setOriginYear(e.target.value)}
                    maxLength={MAX_LENGTHS.date}
                    placeholder="e.g., 1918 or c. 1890"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Current Caretaker
                  </label>
                  <input
                    type="text"
                    value={caretaker}
                    onChange={(e) => setCaretaker(e.target.value)}
                    maxLength={MAX_LENGTHS.caretaker}
                    placeholder="Who holds it today?"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Location
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    maxLength={MAX_LENGTHS.place}
                    placeholder="e.g., Boston, MA"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Photo (optional)
                </label>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={uploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-2 text-xs font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingImage ? 'Compressing…' : imageData ? 'Change Photo' : 'Upload Photo'}
                  </button>
                  {imageData && (
                    <>
                      <img src={imageData} alt="Preview" className="h-12 w-12 rounded-lg object-cover border border-zinc-200" />
                      <button
                        type="button"
                        onClick={() => setImageData('')}
                        className="text-xs text-rose-600 hover:underline"
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Provenance &amp; Story
                </label>
                <textarea
                  rows={3}
                  value={story}
                  onChange={(e) => setStory(e.target.value)}
                  maxLength={MAX_LENGTHS.bio}
                  placeholder="Describe its condition, inscriptions, and how it was handed down…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>

              {sortedPeople.length > 0 && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Associated Relatives
                  </label>
                  <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-zinc-200 p-2 dark:border-zinc-800">
                    {sortedPeople.map((p) => {
                      const active = linkedPersonIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => toggleLinkedPerson(p.id)}
                          className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-emerald-900 text-white dark:bg-emerald-700'
                              : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300'
                          }`}
                        >
                          {p.firstName} {p.lastName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {errorMsg && <p className="text-xs text-rose-600 dark:text-rose-400">{errorMsg}</p>}
            </div>

            <div className="mt-5 flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-lg border border-zinc-300 px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploadingImage}
                className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-60 dark:bg-emerald-700"
              >
                {saving ? 'Saving…' : 'Save Heirloom'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Detail Lightbox */}
      {selectedHeirloom && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setSelectedHeirloom(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
          >
            {selectedHeirloom.imageData && (
              <div className="bg-zinc-950">
                <img
                  src={selectedHeirloom.imageData}
                  alt={selectedHeirloom.title}
                  className="mx-auto max-h-80 w-full object-contain"
                />
              </div>
            )}
            <div className="p-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
                    {(CATEGORY_MAP[selectedHeirloom.category] || CATEGORY_MAP.other).label}
                    {selectedHeirloom.originYear ? ` · ${selectedHeirloom.originYear}` : ''}
                  </span>
                  <h3 className="mt-1 font-serif text-2xl text-zinc-900 dark:text-zinc-100">
                    {selectedHeirloom.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedHeirloom(null)}
                  className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              {(selectedHeirloom.caretaker || selectedHeirloom.location) && (
                <div className="mt-3 flex flex-wrap gap-4 rounded-xl bg-zinc-50 px-4 py-2.5 text-xs text-zinc-700 dark:bg-zinc-800/70 dark:text-zinc-300">
                  {selectedHeirloom.caretaker && (
                    <div>
                      <span className="text-zinc-500">Caretaker: </span>
                      <span className="font-medium">{selectedHeirloom.caretaker}</span>
                    </div>
                  )}
                  {selectedHeirloom.location && (
                    <div className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 text-zinc-400" />
                      {selectedHeirloom.location}
                    </div>
                  )}
                </div>
              )}

              {selectedHeirloom.story && (
                <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">
                  {selectedHeirloom.story}
                </p>
              )}

              {selectedHeirloom.linkedPersonIds.length > 0 && (
                <div className="mt-5">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Associated Relatives
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedHeirloom.linkedPersonIds.map((pid) => {
                      const p = personMap.get(pid);
                      if (!p) return null;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => {
                            setSelectedHeirloom(null);
                            onSelectPersonInTree(pid);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-medium text-zinc-800 hover:border-emerald-400 hover:text-emerald-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                        >
                          <UserRound className="h-3.5 w-3.5" />
                          {p.firstName} {p.lastName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {canEdit && (
                <div className="mt-6 flex items-center justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
                  {confirmDeleteId === selectedHeirloom.id ? (
                    <>
                      <span className="mr-auto text-xs text-rose-700 dark:text-rose-300">
                        Delete this heirloom permanently?
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg border border-zinc-300 px-3 py-1.5 text-xs text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(selectedHeirloom)}
                        className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-700"
                      >
                        Confirm Delete
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selectedHeirloom.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-900/50 dark:text-rose-300 dark:hover:bg-rose-950/30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
