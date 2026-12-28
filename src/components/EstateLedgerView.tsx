import React, { useMemo, useRef, useState } from 'react';
import {
  FileText,
  ImagePlus,
  Loader2,
  MapPin,
  Plus,
  ScrollText,
  Search,
  Sparkles,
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
import type { DeepSearchPreset } from '../lib/deepSearch';
import {
  MAX_LENGTHS,
  type EstateRecord,
  type EstateRecordType,
  type Person,
} from '../types';

interface EstateLedgerViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  estates: EstateRecord[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

const ESTATE_LABELS: Record<EstateRecordType, string> = {
  will: 'Will',
  deed: 'Land Deed',
  probate: 'Probate File',
  inventory: 'Estate Inventory',
  trust: 'Trust / Agreement',
  other: 'Other',
};

const ESTATE_STYLES: Record<EstateRecordType, string> = {
  will: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  deed: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  probate: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900',
  inventory: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
  trust: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900',
  other: 'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
};

function makeId(): string {
  return `est_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const EstateLedgerView: React.FC<EstateLedgerViewProps> = ({
  treeId,
  userId,
  people,
  estates,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}) => {
  const [query, setQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | EstateRecordType>('all');
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [recordType, setRecordType] = useState<EstateRecordType>('will');
  const [recordDate, setRecordDate] = useState('');
  const [location, setLocation] = useState('');
  const [valueNote, setValueNote] = useState('');
  const [transcript, setTranscript] = useState('');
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
    return [...estates]
      .filter((e) => (filterType === 'all' ? true : e.recordType === filterType))
      .filter((e) => {
        if (!q) return true;
        return [e.title, e.recordDate, e.location, e.valueNote, e.transcript]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => (b.recordDate || '').localeCompare(a.recordDate || '') || a.title.localeCompare(b.title));
  }, [estates, filterType, query]);

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 960, 0.72);
      if (compressed.length > 350000) {
        setErrorMsg('That scan is too large to save here. Please try a smaller crop.');
        return;
      }
      setImageData(compressed);
      setErrorMsg(null);
    } catch {
      setErrorMsg('Could not read that image file.');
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
    const cleanTitle = title.trim().slice(0, MAX_LENGTHS.clippingTitle);
    if (!cleanTitle) {
      setErrorMsg('Please enter a title for the record.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'estates', id), {
        id,
        treeId,
        title: cleanTitle,
        recordType,
        recordDate: recordDate.trim().slice(0, MAX_LENGTHS.date),
        location: location.trim().slice(0, MAX_LENGTHS.place),
        valueNote: valueNote.trim().slice(0, MAX_LENGTHS.valueNote),
        transcript: transcript.trim().slice(0, MAX_LENGTHS.transcriptLong),
        imageData: imageData.slice(0, 360000),
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.(
        'estate_added',
        `Added ${ESTATE_LABELS[recordType].toLowerCase()} "${cleanTitle}"`,
        linkedPersonIds[0]
      );
      setTitle('');
      setRecordType('will');
      setRecordDate('');
      setLocation('');
      setValueNote('');
      setTranscript('');
      setImageData('');
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/estates`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'estates', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/estates/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Wills, Deeds &amp; Estate Ledger
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Preserve wills, land deeds, probate packets, trusts, and household inventories with transcripts and optional scans.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search estates..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | EstateRecordType)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All records</option>
            {(Object.keys(ESTATE_LABELS) as EstateRecordType[]).map((t) => (
              <option key={t} value={t}>
                {ESTATE_LABELS[t]}
              </option>
            ))}
          </select>
          {onOpenDeepSearch && (
            <button
              type="button"
              onClick={() =>
                onOpenDeepSearch({
                  title: 'Deep Search: Wills, Deeds & Probate',
                  query: query.trim(),
                  category: 'probate',
                  deepMode: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Deep Search
            </button>
          )}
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
              Add Record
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
              maxLength={MAX_LENGTHS.clippingTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (e.g. Will of Arthur Henderson, 1942) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={recordType}
              onChange={(e) => setRecordType(e.target.value as EstateRecordType)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {(Object.keys(ESTATE_LABELS) as EstateRecordType[]).map((t) => (
                <option key={t} value={t}>
                  {ESTATE_LABELS[t]}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.date}
              value={recordDate}
              onChange={(e) => setRecordDate(e.target.value)}
              placeholder="Date or year (e.g. May 14, 1928)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.place}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="County / Courthouse / Property location"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.valueNote}
              value={valueNote}
              onChange={(e) => setValueNote(e.target.value)}
              placeholder="Acreage, parcel, or estate note (e.g. 80 acres, Lot 4)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 md:col-span-2"
            />
          </div>

          <textarea
            rows={4}
            maxLength={MAX_LENGTHS.transcriptLong}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Transcribe key bequests, parcel boundaries, witnesses, or executors..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <div className="space-y-2">
            <p className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
              Link relatives mentioned ({linkedPersonIds.length}/20)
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
                {imageData ? 'Replace Scan' : 'Attach Scan'}
              </button>
              {imageData && (
                <button
                  type="button"
                  onClick={() => setImageData('')}
                  className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-red-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  Remove image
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
                Save Record
              </button>
            </div>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <FileText className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No wills, deeds, or estate records saved yet. Preserve land parcels, bequests, and probate inventories here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((rec) => (
            <article
              key={rec.id}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden flex flex-col"
            >
              {rec.imageData && (
                <img
                  src={rec.imageData}
                  alt={rec.title}
                  className="w-full h-44 object-cover border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900"
                />
              )}
              <div className="p-4 space-y-2.5 flex-1 flex flex-col">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex px-2 py-0.5 text-[10px] font-medium rounded border ${ESTATE_STYLES[rec.recordType]}`}
                      >
                        {ESTATE_LABELS[rec.recordType]}
                      </span>
                      {rec.recordDate && (
                        <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                          {rec.recordDate}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                      {rec.title}
                    </h3>
                  </div>

                  {canEdit &&
                    (confirmDeleteId === rec.id ? (
                      <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={deletingId === rec.id}
                          onClick={() => handleDelete(rec.id)}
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
                        onClick={() => setConfirmDeleteId(rec.id)}
                        aria-label="Delete estate record"
                        className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>

                {(rec.location || rec.valueNote) && (
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {rec.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 shrink-0" />
                        {rec.location}
                      </span>
                    )}
                    {rec.valueNote && <span className="font-medium text-zinc-700 dark:text-zinc-300">{rec.valueNote}</span>}
                  </p>
                )}

                {rec.transcript && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-line line-clamp-5">
                    {rec.transcript}
                  </p>
                )}

                {rec.linkedPersonIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1 mt-auto">
                    {rec.linkedPersonIds.map((pid) => {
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
