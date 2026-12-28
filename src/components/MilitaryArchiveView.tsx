import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  FileDown,
  Medal,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { exportMilitaryRollOfHonorPdf } from '../lib/militaryPdf';
import type { DeepSearchPreset } from '../lib/deepSearch';
import { MAX_LENGTHS, type MilitaryRecord, type Person } from '../types';

interface MilitaryArchiveViewProps {
  treeTitle?: string;
  treeId: string;
  userId: string;
  people: Person[];
  militaryRecords: MilitaryRecord[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

const COMMON_CONFLICTS = [
  'World War II',
  'World War I',
  'American Civil War',
  'Korean War',
  'Vietnam War',
  'Revolutionary War',
  'Peacetime Service',
];

const COMMON_BRANCHES = [
  'U.S. Army',
  'U.S. Navy',
  'U.S. Marine Corps',
  'U.S. Air Force',
  'U.S. Coast Guard',
  'Royal Navy',
  'British Army',
];

export function MilitaryArchiveView({
  treeTitle = 'Family Tree',
  treeId,
  userId,
  people,
  militaryRecords,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}: MilitaryArchiveViewProps) {
  const [search, setSearch] = useState('');
  const [conflictFilter, setConflictFilter] = useState('all');
  const [showAdd, setShowAdd] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [personId, setPersonId] = useState('');
  const [conflict, setConflict] = useState('World War II');
  const [branch, setBranch] = useState('U.S. Army');
  const [rank, setRank] = useState('');
  const [unit, setUnit] = useState('');
  const [serviceDates, setServiceDates] = useState('');
  const [stations, setStations] = useState('');
  const [medals, setMedals] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdd(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  const conflictsPresent = useMemo(
    () => [...new Set(militaryRecords.map((r) => r.conflict))].sort(),
    [militaryRecords]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return militaryRecords.filter((r) => {
      if (conflictFilter !== 'all' && r.conflict !== conflictFilter) return false;
      if (q) {
        const p = personMap.get(r.personId);
        const pName = p ? `${p.firstName} ${p.lastName}`.toLowerCase() : '';
        return (
          pName.includes(q) ||
          r.conflict.toLowerCase().includes(q) ||
          r.branch.toLowerCase().includes(q) ||
          (r.unit || '').toLowerCase().includes(q) ||
          (r.medals || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [militaryRecords, conflictFilter, search, personMap]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetPid = personId || sortedPeople[0]?.id;
    if (!targetPid || !conflict.trim() || !branch.trim()) {
      setErrorMsg('Please select a relative, conflict/era, and branch.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'militaryRecords'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        personId: targetPid,
        conflict: conflict.trim().slice(0, MAX_LENGTHS.conflict),
        branch: branch.trim().slice(0, MAX_LENGTHS.branch),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (rank.trim()) payload.rank = rank.trim().slice(0, 100);
      if (unit.trim()) payload.unit = unit.trim().slice(0, 140);
      if (serviceDates.trim()) payload.serviceDates = serviceDates.trim().slice(0, 80);
      if (stations.trim()) payload.stations = stations.trim().slice(0, 200);
      if (medals.trim()) payload.medals = medals.trim().slice(0, 300);
      if (notes.trim()) payload.notes = notes.trim().slice(0, MAX_LENGTHS.notes);

      await setDoc(ref, payload);
      const p = personMap.get(targetPid);
      onLogActivity?.(
        'military_added',
        `Added ${branch.trim()} service record (${conflict.trim()})${p ? ` for ${p.firstName} ${p.lastName}` : ''}`,
        targetPid
      );
      setRank('');
      setUnit('');
      setServiceDates('');
      setStations('');
      setMedals('');
      setNotes('');
      setShowAdd(false);
    } catch (err) {
      setErrorMsg('Could not save service record.');
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/militaryRecords`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (r: MilitaryRecord) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'militaryRecords', r.id));
      setConfirmDeleteId(null);
      onLogActivity?.('military_deleted', `Removed military record (${r.branch})`, r.personId);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/militaryRecords/${r.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Military &amp; Service Roll of Honor
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Honor veterans in your family tree with service branches, ranks, units, stations, and medals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenDeepSearch && (
            <button
              type="button"
              onClick={() =>
                onOpenDeepSearch({
                  title: 'Deep Search: Military & Draft Records',
                  query: search.trim() || `${treeTitle} military`,
                  category: 'military',
                  deepMode: true,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300 dark:hover:bg-emerald-900/40 cursor-pointer transition"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Deep Search
            </button>
          )}
          {militaryRecords.length > 0 && (
            <button
              type="button"
              onClick={() => exportMilitaryRollOfHonorPdf(treeTitle, militaryRecords, people)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 cursor-pointer shadow-xs transition"
              title="Download printable Military Roll of Honor PDF"
            >
              <FileDown className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              Export PDF
            </button>
          )}
          {canEdit && sortedPeople.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (!personId && sortedPeople[0]) setPersonId(sortedPeople[0].id);
                setErrorMsg(null);
                setShowAdd(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Add Service Record
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ancestor, unit, branch, or medal…"
            className="w-full rounded-lg border border-zinc-200 bg-white py-2 pl-8 pr-3 text-xs dark:border-zinc-800 dark:bg-zinc-900"
          />
        </div>
        <select
          value={conflictFilter}
          onChange={(e) => setConflictFilter(e.target.value)}
          className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
        >
          <option value="all">All Eras &amp; Conflicts ({militaryRecords.length})</option>
          {conflictsPresent.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <Medal className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No military service records yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Record draft registrations, regiments, theaters served, and commendations to preserve your family’s roll of honor.
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {filtered.map((r) => {
            const p = personMap.get(r.personId);
            return (
              <div
                key={r.id}
                className="rounded-2xl border border-zinc-200 bg-white p-5 space-y-3 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                        <Shield className="h-3 w-3" />
                        {r.conflict}
                      </span>
                      <span className="text-xs font-medium text-zinc-500">{r.branch}</span>
                    </div>
                    <h3 className="mt-2 font-serif text-xl text-zinc-900 dark:text-zinc-100">
                      {p ? `${p.firstName} ${p.lastName}` : 'Unknown Relative'}
                    </h3>
                  </div>
                  {canEdit &&
                    (confirmDeleteId === r.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDelete(r)}
                          className="rounded bg-rose-600 px-2 py-0.5 text-[10px] text-white"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded border px-2 py-0.5 text-[10px]"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(r.id)}
                        aria-label="Delete service record"
                        className="text-zinc-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-zinc-700 dark:text-zinc-300">
                  {r.rank && <div><span className="text-zinc-500">Rank:</span> {r.rank}</div>}
                  {r.serviceDates && <div><span className="text-zinc-500">Dates:</span> {r.serviceDates}</div>}
                  {r.unit && <div className="col-span-2"><span className="text-zinc-500">Unit:</span> {r.unit}</div>}
                  {r.stations && <div className="col-span-2"><span className="text-zinc-500">Stations / Battles:</span> {r.stations}</div>}
                </div>

                {r.medals && (
                  <div className="flex items-start gap-2 rounded-xl bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/25 dark:text-amber-200">
                    <Medal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                    <span>{r.medals}</span>
                  </div>
                )}

                {r.notes && <p className="text-xs text-zinc-600 dark:text-zinc-400">{r.notes}</p>}

                <div className="flex flex-wrap items-center gap-3">
                  {p && (
                    <button
                      type="button"
                      onClick={() => onSelectPersonInTree(p.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline dark:text-emerald-400 cursor-pointer"
                    >
                      <UserRound className="h-3 w-3" />
                      Open Profile →
                    </button>
                  )}
                  {onOpenDeepSearch && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenDeepSearch({
                          title: `Military Deep Search: ${p ? `${p.firstName} ${p.lastName}` : r.branch}`,
                          firstName: p?.firstName || '',
                          lastName: p?.lastName || '',
                          birthYear: p?.birthDate?.slice(0, 4) || '',
                          birthPlace: p?.birthPlace || '',
                          occupation: [r.branch, r.rank, r.unit].filter(Boolean).join(' '),
                          extraContext: [r.conflict, r.serviceDates, r.stations, r.medals]
                            .filter(Boolean)
                            .join(', '),
                          personId: p?.id,
                          category: 'military',
                          deepMode: true,
                          autoRun: true,
                        })
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-600 hover:text-emerald-800 dark:text-zinc-400 dark:hover:text-emerald-300 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3" />
                      Deep Search
                    </button>
                  )}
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
              <h3 className="font-serif text-xl">Add Military Service Record</h3>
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
                      {p.firstName} {p.lastName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Conflict / Era *</label>
                <input
                  list="conflict-options"
                  required
                  value={conflict}
                  onChange={(e) => setConflict(e.target.value)}
                  maxLength={MAX_LENGTHS.conflict}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
                <datalist id="conflict-options">
                  {COMMON_CONFLICTS.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Branch *</label>
                <input
                  list="branch-options"
                  required
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  maxLength={MAX_LENGTHS.branch}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
                <datalist id="branch-options">
                  {COMMON_BRANCHES.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Rank</label>
                <input
                  type="text"
                  value={rank}
                  onChange={(e) => setRank(e.target.value)}
                  placeholder="e.g., Sergeant"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Service Dates</label>
                <input
                  type="text"
                  value={serviceDates}
                  onChange={(e) => setServiceDates(e.target.value)}
                  placeholder="e.g., 1942–1945"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Unit / Regiment / Ship</label>
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="e.g., 101st Airborne Division"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Stations / Campaigns</label>
                <input
                  type="text"
                  value={stations}
                  onChange={(e) => setStations(e.target.value)}
                  placeholder="e.g., Normandy, Bastogne"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Medals &amp; Commendations</label>
                <input
                  type="text"
                  value={medals}
                  onChange={(e) => setMedals(e.target.value)}
                  placeholder="e.g., Purple Heart, Bronze Star"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium">Additional Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={MAX_LENGTHS.notes}
                  placeholder="Draft card details, discharge location, or family stories…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
            </div>
            {errorMsg && <p className="text-xs text-rose-600">{errorMsg}</p>}
            <div className="flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-zinc-300 px-4 py-2 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-60 dark:bg-emerald-700"
              >
                {saving ? 'Saving…' : 'Save Service Record'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
