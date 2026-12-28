import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  FileDown,
  Landmark,
  MapPin,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageFile } from '../lib/imageUtils';
import { exportCemeteryReportPdf } from '../lib/cemeteryPdf';
import type { DeepSearchPreset } from '../lib/deepSearch';
import { MAX_LENGTHS, type BurialRecord, type FamilyTree, type Person } from '../types';

interface CemeteryTrackerViewProps {
  treeId: string;
  tree?: FamilyTree;
  userId: string;
  people: Person[];
  burials: BurialRecord[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

export function CemeteryTrackerView({
  treeId,
  tree,
  userId,
  people,
  burials,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}: CemeteryTrackerViewProps) {
  const [search, setSearch] = useState('');
  const [veteranOnly, setVeteranOnly] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);

  const [personId, setPersonId] = useState('');
  const [cemeteryName, setCemeteryName] = useState('');
  const [cemeteryLocation, setCemeteryLocation] = useState('');
  const [plotInfo, setPlotInfo] = useState('');
  const [burialDate, setBurialDate] = useState('');
  const [inscription, setInscription] = useState('');
  const [isVeteran, setIsVeteran] = useState(false);
  const [notes, setNotes] = useState('');
  const [imageData, setImageData] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowAdd(false);
        setLightboxImage(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) => {
        if (a.isLiving !== b.isLiving) return a.isLiving ? 1 : -1;
        return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`);
      }),
    [people]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return burials.filter((b) => {
      if (veteranOnly && !b.isVeteran) return false;
      if (q) {
        const p = personMap.get(b.personId);
        const pName = p ? `${p.firstName} ${p.lastName}`.toLowerCase() : '';
        return (
          b.cemeteryName.toLowerCase().includes(q) ||
          (b.cemeteryLocation || '').toLowerCase().includes(q) ||
          (b.inscription || '').toLowerCase().includes(q) ||
          pName.includes(q)
        );
      }
      return true;
    });
  }, [burials, veteranOnly, search, personMap]);

  const cemeteryCount = useMemo(
    () => new Set(burials.map((b) => b.cemeteryName.trim().toLowerCase())).size,
    [burials]
  );

  const handlePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const compressed = await compressImageFile(file, 900, 0.78);
      setImageData(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const resetForm = () => {
    setPersonId(sortedPeople[0]?.id || '');
    setCemeteryName('');
    setCemeteryLocation('');
    setPlotInfo('');
    setBurialDate('');
    setInscription('');
    setIsVeteran(false);
    setNotes('');
    setImageData('');
    setErrorMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetPid = personId || sortedPeople[0]?.id;
    if (!targetPid || !cemeteryName.trim()) {
      setErrorMsg('Please select a relative and enter the cemetery name.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'burials'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        personId: targetPid,
        cemeteryName: cemeteryName.trim().slice(0, MAX_LENGTHS.cemeteryName),
        isVeteran,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (cemeteryLocation.trim()) payload.cemeteryLocation = cemeteryLocation.trim().slice(0, MAX_LENGTHS.place);
      if (plotInfo.trim()) payload.plotInfo = plotInfo.trim().slice(0, 120);
      if (burialDate.trim()) payload.burialDate = burialDate.trim().slice(0, MAX_LENGTHS.date);
      if (inscription.trim()) payload.inscription = inscription.trim().slice(0, MAX_LENGTHS.inscription);
      if (notes.trim()) payload.notes = notes.trim().slice(0, MAX_LENGTHS.notes);
      if (imageData) payload.imageData = imageData;

      await setDoc(ref, payload);
      const p = personMap.get(targetPid);
      onLogActivity?.(
        'burial_added',
        `Recorded burial at ${cemeteryName.trim().slice(0, 60)}${p ? ` for ${p.firstName} ${p.lastName}` : ''}`,
        targetPid
      );
      resetForm();
      setShowAdd(false);
    } catch (err) {
      setErrorMsg('Could not save burial record. Please try again.');
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/burials`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (b: BurialRecord) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'burials', b.id));
      setConfirmDeleteId(null);
      onLogActivity?.('burial_deleted', `Removed burial record at ${b.cemeteryName}`, b.personId);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/burials/${b.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Cemetery &amp; Burial Tracker
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Document resting places, plot locations, headstone inscriptions, and gravestone photographs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenDeepSearch && (
            <button
              type="button"
              onClick={() =>
                onOpenDeepSearch({
                  title: 'Deep Search: Burials & Obituaries',
                  query: search.trim() || `${tree?.title || ''} cemetery burial`.trim(),
                  category: 'cemetery',
                  deepMode: true,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-900/40 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Deep Search
            </button>
          )}
          {burials.length > 0 && (
            <button
              type="button"
              onClick={() => tree && exportCemeteryReportPdf(tree, burials, people)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5" />
              Export PDF
            </button>
          )}
          {canEdit && sortedPeople.length > 0 && (
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAdd(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Burial Record
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Recorded Burials', value: burials.length },
          { label: 'Unique Cemeteries', value: cemeteryCount },
          { label: 'Veteran Graves', value: burials.filter((b) => b.isVeteran).length },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900"
          >
            <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              {s.label}
            </div>
            <div className="mt-1 font-serif text-2xl tabular-nums text-zinc-900 dark:text-zinc-100">
              {s.value}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search relative, cemetery, city, or inscription…"
            className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-8 pr-3 text-xs dark:border-zinc-800 dark:bg-zinc-900"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={veteranOnly}
            onChange={(e) => setVeteranOnly(e.target.checked)}
            className="rounded accent-emerald-800"
          />
          Veterans only
        </label>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <Landmark className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No burial records cataloged yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Track cemetery plots, headstone inscriptions, and gravestone photos for future family visits.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((b) => {
            const p = personMap.get(b.personId);
            return (
              <div
                key={b.id}
                className="flex flex-col overflow-hidden rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              >
                {b.imageData ? (
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        src: b.imageData!,
                        title: p ? `${p.firstName} ${p.lastName} — ${b.cemeteryName}` : b.cemeteryName,
                      })
                    }
                    className="h-44 w-full overflow-hidden bg-zinc-100 dark:bg-zinc-800 cursor-pointer"
                  >
                    <img src={b.imageData} alt={b.cemeteryName} className="h-full w-full object-cover" />
                  </button>
                ) : (
                  <div className="flex h-28 items-center justify-center bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
                    <Landmark className="h-8 w-8" />
                  </div>
                )}
                <div className="flex flex-1 flex-col p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-serif text-lg text-zinc-900 dark:text-zinc-100">
                        {p ? `${p.firstName} ${p.lastName}` : 'Unknown Relative'}
                      </h3>
                      <p className="text-xs font-medium text-emerald-800 dark:text-emerald-400">
                        {b.cemeteryName}
                      </p>
                    </div>
                    {b.isVeteran && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                        <Shield className="h-3 w-3" />
                        Veteran
                      </span>
                    )}
                  </div>
                  {(b.cemeteryLocation || b.plotInfo || b.burialDate) && (
                    <div className="text-[11px] text-zinc-500 space-y-0.5">
                      {b.cemeteryLocation && (
                        <div className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {b.cemeteryLocation}
                        </div>
                      )}
                      {b.plotInfo && <div>Plot: {b.plotInfo}</div>}
                      {b.burialDate && <div>Buried: {b.burialDate}</div>}
                    </div>
                  )}
                  {b.inscription && (
                    <blockquote className="rounded-lg border-l-2 border-zinc-300 bg-zinc-50 px-3 py-2 font-serif text-xs italic text-zinc-700 dark:border-zinc-700 dark:bg-zinc-950/50 dark:text-zinc-300">
                      &ldquo;{b.inscription}&rdquo;
                    </blockquote>
                  )}
                  <div className="mt-auto flex items-center justify-between gap-2 pt-2">
                    {p && (
                      <button
                        type="button"
                        onClick={() => onSelectPersonInTree(p.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline dark:text-emerald-400 cursor-pointer"
                      >
                        <UserRound className="h-3 w-3" />
                        View Profile
                      </button>
                    )}
                    {canEdit &&
                      (confirmDeleteId === b.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDelete(b)}
                            className="rounded bg-rose-600 px-2 py-0.5 text-[10px] text-white"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded border border-zinc-300 px-2 py-0.5 text-[10px]"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(b.id)}
                          aria-label="Delete burial record"
                          className="text-zinc-400 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
              <h3 className="font-serif text-xl">Add Burial &amp; Cemetery Record</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-zinc-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Relative *</label>
                <select
                  value={personId}
                  onChange={(e) => setPersonId(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                >
                  {sortedPeople.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.firstName} {p.lastName} {p.isLiving ? '(Living)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Cemetery Name *</label>
                <input
                  type="text"
                  required
                  value={cemeteryName}
                  onChange={(e) => setCemeteryName(e.target.value)}
                  maxLength={MAX_LENGTHS.cemeteryName}
                  placeholder="e.g., Oak Hill Cemetery"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">City / State / Country</label>
                <input
                  type="text"
                  value={cemeteryLocation}
                  onChange={(e) => setCemeteryLocation(e.target.value)}
                  maxLength={MAX_LENGTHS.place}
                  placeholder="e.g., Springfield, IL"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Plot / Section / Row</label>
                <input
                  type="text"
                  value={plotInfo}
                  onChange={(e) => setPlotInfo(e.target.value)}
                  placeholder="Sec B, Lot 42, Grave 3"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Burial Date</label>
                <input
                  type="text"
                  value={burialDate}
                  onChange={(e) => setBurialDate(e.target.value)}
                  placeholder="e.g., 1968-04-12"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="flex items-end pb-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isVeteran}
                    onChange={(e) => setIsVeteran(e.target.checked)}
                    className="rounded accent-emerald-800"
                  />
                  Military Veteran Marker
                </label>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Headstone Inscription</label>
                <textarea
                  rows={2}
                  value={inscription}
                  onChange={(e) => setInscription(e.target.value)}
                  maxLength={MAX_LENGTHS.inscription}
                  placeholder="Transcribe epitaph or dates shown on the monument…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Notes (optional)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={MAX_LENGTHS.notes}
                  placeholder="Near north oak tree, Find-a-Grave ID, etc."
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
            </div>
            <div>
              <input ref={fileRef} type="file" accept="image/*" onChange={handlePhoto} className="hidden" />
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-zinc-50 px-3 py-1.5 text-xs font-medium dark:border-zinc-700 dark:bg-zinc-800"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploading ? 'Compressing…' : imageData ? 'Change Gravestone Photo' : 'Upload Gravestone Photo'}
                </button>
                {imageData && (
                  <img src={imageData} alt="Preview" className="h-12 w-12 rounded-lg object-cover border" />
                )}
              </div>
            </div>
            {errorMsg && <p className="text-xs text-rose-600">{errorMsg}</p>}
            <div className="flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-zinc-300 px-4 py-2 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploading}
                className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-60 dark:bg-emerald-700"
              >
                {saving ? 'Saving…' : 'Save Burial Record'}
              </button>
            </div>
          </form>
        </div>
      )}

      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div onClick={(e) => e.stopPropagation()} className="max-w-2xl w-full rounded-2xl bg-zinc-950 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 text-white text-xs">
              <span>{lightboxImage.title}</span>
              <button type="button" onClick={() => setLightboxImage(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <img src={lightboxImage.src} alt={lightboxImage.title} className="max-h-[75vh] w-full object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
