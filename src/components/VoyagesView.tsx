import React, { useMemo, useState } from 'react';
import { ArrowRight, Loader2, Plus, Ship, Sparkles, Trash2 } from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { DeepSearchPreset } from '../lib/deepSearch';
import {
  MAX_LENGTHS,
  type ImmigrationVoyage,
  type Person,
} from '../types';

interface VoyagesViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  voyages: ImmigrationVoyage[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

function makeId(): string {
  return `voy_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

export const VoyagesView: React.FC<VoyagesViewProps> = ({
  treeId,
  userId,
  people,
  voyages,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [shipOrRoute, setShipOrRoute] = useState('');
  const [departurePort, setDeparturePort] = useState('');
  const [arrivalPort, setArrivalPort] = useState('');
  const [departureDate, setDepartureDate] = useState('');
  const [arrivalDate, setArrivalDate] = useState('');
  const [naturalizationDate, setNaturalizationDate] = useState('');
  const [manifestNotes, setManifestNotes] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const sorted = useMemo(
    () =>
      [...voyages].sort((a, b) =>
        (a.departureDate || a.arrivalDate || a.title).localeCompare(
          b.departureDate || b.arrivalDate || b.title
        )
      ),
    [voyages]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanTitle = title.trim().slice(0, MAX_LENGTHS.voyageTitle);
    if (!cleanTitle) {
      setErrorMsg('Please enter a voyage title.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'voyages', id), {
        id,
        treeId,
        title: cleanTitle,
        shipOrRoute: shipOrRoute.trim().slice(0, MAX_LENGTHS.shipOrRoute),
        departurePort: departurePort.trim().slice(0, MAX_LENGTHS.place),
        arrivalPort: arrivalPort.trim().slice(0, MAX_LENGTHS.place),
        departureDate: departureDate.trim().slice(0, MAX_LENGTHS.date),
        arrivalDate: arrivalDate.trim().slice(0, MAX_LENGTHS.date),
        naturalizationDate: naturalizationDate.trim().slice(0, MAX_LENGTHS.date),
        manifestNotes: manifestNotes.trim().slice(0, MAX_LENGTHS.manifestNotes),
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('voyage_added', `Added immigration voyage "${cleanTitle}"`);
      setTitle('');
      setShipOrRoute('');
      setDeparturePort('');
      setArrivalPort('');
      setDepartureDate('');
      setArrivalDate('');
      setNaturalizationDate('');
      setManifestNotes('');
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/voyages`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'voyages', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/voyages/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Ship className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Immigration &amp; Voyage Log
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Document ship crossings, departure and arrival ports, naturalization dates, and passenger manifest notes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenDeepSearch && (
            <button
              type="button"
              onClick={() =>
                onOpenDeepSearch({
                  title: 'Deep Search: Passenger Manifests & Voyages',
                  query: voyages[0]?.shipOrRoute || '',
                  category: 'immigration',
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
              Add Voyage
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
              maxLength={MAX_LENGTHS.voyageTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Voyage title (e.g. 1906 Atlantic Crossing) *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.shipOrRoute}
              value={shipOrRoute}
              onChange={(e) => setShipOrRoute(e.target.value)}
              placeholder="Ship name or route (e.g. SS Lusitania)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.place}
              value={departurePort}
              onChange={(e) => setDeparturePort(e.target.value)}
              placeholder="Departure port (e.g. Liverpool, England)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.place}
              value={arrivalPort}
              onChange={(e) => setArrivalPort(e.target.value)}
              placeholder="Arrival port (e.g. Ellis Island, NY)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              type="text"
              maxLength={MAX_LENGTHS.date}
              value={departureDate}
              onChange={(e) => setDepartureDate(e.target.value)}
              placeholder="Departure date"
              className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.date}
              value={arrivalDate}
              onChange={(e) => setArrivalDate(e.target.value)}
              placeholder="Arrival date"
              className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.date}
              value={naturalizationDate}
              onChange={(e) => setNaturalizationDate(e.target.value)}
              placeholder="Naturalization date"
              className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <textarea
            rows={3}
            maxLength={MAX_LENGTHS.manifestNotes}
            value={manifestNotes}
            onChange={(e) => setManifestNotes(e.target.value)}
            placeholder="Passenger manifest line, companions, destination relative, or customs notes..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          {people.length > 0 && (
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Travelers on this voyage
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
              Save Voyage
            </button>
          </div>
        </form>
      )}

      {sorted.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Ship className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No voyages recorded yet. Track ships, ports, and naturalization milestones for immigrant ancestors.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sorted.map((voy) => (
            <article
              key={voy.id}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  {voy.shipOrRoute && (
                    <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                      {voy.shipOrRoute}
                    </p>
                  )}
                  <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                    {voy.title}
                  </h3>
                </div>
                {canEdit &&
                  (confirmDeleteId === voy.id ? (
                    <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5">
                      <button
                        type="button"
                        disabled={deletingId === voy.id}
                        onClick={() => handleDelete(voy.id)}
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
                      onClick={() => setConfirmDeleteId(voy.id)}
                      aria-label="Delete voyage"
                      className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ))}
              </div>

              {(voy.departurePort || voy.arrivalPort) && (
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-200 flex flex-wrap items-center gap-1.5">
                  <span>{voy.departurePort || 'Unknown port'}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  <span>{voy.arrivalPort || 'Unknown port'}</span>
                </p>
              )}

              {(voy.departureDate || voy.arrivalDate || voy.naturalizationDate) && (
                <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                  {[
                    voy.departureDate ? `Dep: ${voy.departureDate}` : '',
                    voy.arrivalDate ? `Arr: ${voy.arrivalDate}` : '',
                    voy.naturalizationDate ? `Nat: ${voy.naturalizationDate}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}

              {voy.manifestNotes && (
                <p className="text-xs text-zinc-600 dark:text-zinc-400 whitespace-pre-line leading-relaxed">
                  {voy.manifestNotes}
                </p>
              )}

              {voy.linkedPersonIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  {voy.linkedPersonIds.map((pid) => {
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
