import React, { useMemo, useState } from 'react';
import { Home, Loader2, MapPin, Plus, Trash2 } from 'lucide-react';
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
  type FamilyResidence,
  type Person,
  type ResidenceType,
} from '../types';

interface ResidencesViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  residences: FamilyResidence[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

const HOME_TYPES: Array<{ id: ResidenceType; label: string }> = [
  { id: 'house', label: 'Family House' },
  { id: 'farm', label: 'Farm' },
  { id: 'homestead', label: 'Homestead' },
  { id: 'apartment', label: 'Apartment' },
  { id: 'ranch', label: 'Ranch' },
  { id: 'other', label: 'Other' },
];

function makeId(): string {
  return `res_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const ResidencesView: React.FC<ResidencesViewProps> = ({
  treeId,
  userId,
  people,
  residences,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [label, setLabel] = useState('');
  const [address, setAddress] = useState('');
  const [cityRegion, setCityRegion] = useState('');
  const [yearsLived, setYearsLived] = useState('');
  const [homeType, setHomeType] = useState<ResidenceType>('house');
  const [notes, setNotes] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const sorted = useMemo(
    () =>
      [...residences].sort((a, b) =>
        (a.yearsLived || a.label).localeCompare(b.yearsLived || b.label)
      ),
    [residences]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanLabel = label.trim().slice(0, MAX_LENGTHS.residenceLabel);
    if (!cleanLabel) {
      setErrorMsg('Please enter a name for the home or residence.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'residences', id), {
        id,
        treeId,
        label: cleanLabel,
        address: address.trim().slice(0, MAX_LENGTHS.residenceAddress),
        cityRegion: cityRegion.trim().slice(0, MAX_LENGTHS.place),
        yearsLived: yearsLived.trim().slice(0, MAX_LENGTHS.residenceYears),
        homeType,
        notes: notes.trim().slice(0, MAX_LENGTHS.residenceNotes),
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('residence_added', `Added family home "${cleanLabel}"`);
      setLabel('');
      setAddress('');
      setCityRegion('');
      setYearsLived('');
      setNotes('');
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/residences`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'residences', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/residences/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Home className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Family Homes &amp; Residences
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Preserve ancestral houses, farms, homesteads, and addresses across the decades.
          </p>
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
            Add Residence
          </button>
        )}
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
              maxLength={MAX_LENGTHS.residenceLabel}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Name (e.g. Oak Street Farmhouse) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={homeType}
              onChange={(e) => setHomeType(e.target.value as ResidenceType)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {HOME_TYPES.map((ht) => (
                <option key={ht.id} value={ht.id}>
                  {ht.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.residenceAddress}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street address or parcel description"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.place}
              value={cityRegion}
              onChange={(e) => setCityRegion(e.target.value)}
              placeholder="City, State / Country"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <input
            type="text"
            maxLength={MAX_LENGTHS.residenceYears}
            value={yearsLived}
            onChange={(e) => setYearsLived(e.target.value)}
            placeholder="Years lived here (e.g. 1938–1964)"
            className="w-full md:w-64 px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <textarea
            rows={3}
            maxLength={MAX_LENGTHS.residenceNotes}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Memories of the home, porch, neighborhood, or who built it..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          {people.length > 0 && (
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Relatives who lived here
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
              Save Residence
            </button>
          </div>
        </form>
      )}

      {sorted.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Home className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No family homes logged yet. Record addresses, farms, and homesteads to trace where your family lived.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sorted.map((res) => (
            <article
              key={res.id}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                    {HOME_TYPES.find((h) => h.id === res.homeType)?.label || res.homeType}
                    {res.yearsLived ? ` · ${res.yearsLived}` : ''}
                  </p>
                  <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                    {res.label}
                  </h3>
                </div>
                {canEdit &&
                  (confirmDeleteId === res.id ? (
                    <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5">
                      <button
                        type="button"
                        disabled={deletingId === res.id}
                        onClick={() => handleDelete(res.id)}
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
                      onClick={() => setConfirmDeleteId(res.id)}
                      aria-label="Delete residence"
                      className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ))}
              </div>

              {(res.address || res.cityRegion) && (
                <p className="text-xs text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  {[res.address, res.cityRegion].filter(Boolean).join(', ')}
                </p>
              )}

              {res.notes && (
                <p className="text-xs text-zinc-600 dark:text-zinc-400 whitespace-pre-line leading-relaxed">
                  {res.notes}
                </p>
              )}

              {res.linkedPersonIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  {res.linkedPersonIds.map((pid) => {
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
