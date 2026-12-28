import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CalendarCheck2,
  CheckCircle2,
  Circle,
  MapPin,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_LENGTHS,
  type EventRsvpStatus,
  type FamilyEvent,
  type FamilyEventType,
} from '../types';

interface ReunionPlannerViewProps {
  treeId: string;
  userId: string;
  userName: string;
  events: FamilyEvent[];
  canEdit: boolean;
  onLogActivity?: (action: string, summary: string) => void;
}

const EVENT_TYPES: { value: FamilyEventType; label: string }[] = [
  { value: 'reunion', label: 'Family Reunion' },
  { value: 'birthday', label: 'Milestone Birthday' },
  { value: 'anniversary', label: 'Anniversary' },
  { value: 'memorial', label: 'Memorial / Tribute' },
  { value: 'holiday', label: 'Holiday Gathering' },
  { value: 'other', label: 'Other Event' },
];

export function ReunionPlannerView({
  treeId,
  userId,
  userName,
  events,
  canEdit,
  onLogActivity,
}: ReunionPlannerViewProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [title, setTitle] = useState('');
  const [eventType, setEventType] = useState<FamilyEventType>('reunion');
  const [eventDate, setEventDate] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [checklistDrafts, setChecklistDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdd(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
    [events]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !eventDate.trim()) return;
    setSaving(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'events'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        title: title.trim().slice(0, MAX_LENGTHS.eventTitle),
        eventType,
        eventDate: eventDate.trim().slice(0, MAX_LENGTHS.date),
        rsvps: { [userId]: `going:${(userName || 'Member').slice(0, 40)}` },
        checklist: [],
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (location.trim()) payload.location = location.trim().slice(0, MAX_LENGTHS.place);
      if (description.trim()) payload.description = description.trim().slice(0, MAX_LENGTHS.notes);
      await setDoc(ref, payload);
      onLogActivity?.('event_added', `Created family event "${title.trim().slice(0, 80)}"`);
      setTitle('');
      setEventDate('');
      setLocation('');
      setDescription('');
      setShowAdd(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/events`);
    } finally {
      setSaving(false);
    }
  };

  const handleRsvp = async (ev: FamilyEvent, status: EventRsvpStatus) => {
    try {
      const nextRsvps = {
        ...ev.rsvps,
        [userId]: `${status}:${(userName || 'Member').slice(0, 40)}`,
      };
      await updateDoc(doc(db, 'trees', treeId, 'events', ev.id), {
        rsvps: nextRsvps,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/events/${ev.id}`);
    }
  };

  const handleAddChecklistItem = async (ev: FamilyEvent, e: React.FormEvent) => {
    e.preventDefault();
    const raw = (checklistDrafts[ev.id] || '').trim();
    if (!raw || ev.checklist.length >= 40) return;
    const item = `[ ] ${raw.slice(0, 120)}`;
    try {
      await updateDoc(doc(db, 'trees', treeId, 'events', ev.id), {
        checklist: [...ev.checklist, item],
        updatedAt: serverTimestamp(),
      });
      setChecklistDrafts((prev) => ({ ...prev, [ev.id]: '' }));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/events/${ev.id}`);
    }
  };

  const handleToggleChecklistItem = async (ev: FamilyEvent, idx: number) => {
    const next = ev.checklist.map((item, i) => {
      if (i !== idx) return item;
      if (item.startsWith('[x] ')) return `[ ] ${item.slice(4)}`;
      if (item.startsWith('[ ] ')) return `[x] ${item.slice(4)}`;
      return `[x] ${item}`;
    });
    try {
      await updateDoc(doc(db, 'trees', treeId, 'events', ev.id), {
        checklist: next,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/events/${ev.id}`);
    }
  };

  const handleRemoveChecklistItem = async (ev: FamilyEvent, idx: number) => {
    const next = ev.checklist.filter((_, i) => i !== idx);
    try {
      await updateDoc(doc(db, 'trees', treeId, 'events', ev.id), {
        checklist: next,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/events/${ev.id}`);
    }
  };

  const handleDelete = async (ev: FamilyEvent) => {
    if (!canEdit) return;
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'events', ev.id));
      setConfirmDeleteId(null);
      onLogActivity?.('event_deleted', `Removed family event "${ev.title.slice(0, 80)}"`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/events/${ev.id}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Family Reunion &amp; Event Planner
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Coordinate reunions, memorials, and milestone birthdays with live RSVPs and shared potluck/prep checklists.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-900 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Plan Event
          </button>
        )}
      </div>

      {sortedEvents.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <CalendarCheck2 className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No upcoming gatherings planned yet
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Create your next family reunion or memorial tribute so collaborating relatives can RSVP and coordinate dishes or photo albums.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {sortedEvents.map((ev) => {
            const entries = Object.entries(ev.rsvps || {}).map(([uid, val]) => {
              const [status, ...rest] = String(val).split(':');
              return { uid, status: status as EventRsvpStatus, name: rest.join(':') || 'Member' };
            });
            const myStatus = entries.find((e) => e.uid === userId)?.status;
            const goingCount = entries.filter((e) => e.status === 'going').length;
            const maybeCount = entries.filter((e) => e.status === 'maybe').length;

            return (
              <div
                key={ev.id}
                className="flex flex-col rounded-2xl border border-zinc-200 bg-white p-5 space-y-4 dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">
                      {ev.eventType}
                    </span>
                    <h3 className="mt-2 font-serif text-xl text-zinc-900 dark:text-zinc-100">
                      {ev.title}
                    </h3>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                      <span className="font-mono">{ev.eventDate}</span>
                      {ev.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3" />
                          {ev.location}
                        </span>
                      )}
                    </div>
                  </div>
                  {canEdit &&
                    (confirmDeleteId === ev.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDelete(ev)}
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
                        onClick={() => setConfirmDeleteId(ev.id)}
                        className="text-zinc-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>

                {ev.description && (
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{ev.description}</p>
                )}

                {/* RSVP Strip */}
                <div className="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-950/50 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                      <Users className="h-3.5 w-3.5" />
                      {goingCount} going{maybeCount > 0 ? ` · ${maybeCount} maybe` : ''}
                    </span>
                    <div className="flex gap-1.5">
                      {(['going', 'maybe', 'declined'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleRsvp(ev, st)}
                          className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize cursor-pointer ${
                            myStatus === st
                              ? st === 'going'
                                ? 'bg-emerald-900 text-white dark:bg-emerald-700'
                                : st === 'maybe'
                                ? 'bg-amber-600 text-white'
                                : 'bg-zinc-700 text-white'
                              : 'border border-zinc-200 bg-white text-zinc-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                          }`}
                        >
                          {st === 'declined' ? "Can't Go" : st}
                        </button>
                      ))}
                    </div>
                  </div>
                  {entries.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      {entries.map((r) => (
                        <span
                          key={r.uid}
                          className="rounded bg-white px-2 py-0.5 text-zinc-600 border border-zinc-200 dark:bg-zinc-900 dark:border-zinc-800 dark:text-zinc-300"
                        >
                          {r.name} ({r.status})
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Shared Potluck / Prep Checklist */}
                <div className="space-y-2 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                    Potluck &amp; Prep Checklist ({ev.checklist.length})
                  </div>
                  {ev.checklist.length > 0 && (
                    <div className="space-y-1.5">
                      {ev.checklist.map((raw, idx) => {
                        const done = raw.startsWith('[x] ');
                        const label = raw.replace(/^\[[ x]\] /, '');
                        return (
                          <div key={idx} className="flex items-center justify-between gap-2 text-xs">
                            <button
                              type="button"
                              onClick={() => handleToggleChecklistItem(ev, idx)}
                              className="flex items-center gap-2 text-left cursor-pointer"
                            >
                              {done ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                              ) : (
                                <Circle className="h-4 w-4 text-zinc-400 shrink-0" />
                              )}
                              <span className={done ? 'line-through text-zinc-400' : 'text-zinc-800 dark:text-zinc-200'}>
                                {label}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveChecklistItem(ev, idx)}
                              className="text-zinc-400 hover:text-rose-600"
                              aria-label="Remove item"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <form onSubmit={(e) => handleAddChecklistItem(ev, e)} className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={checklistDrafts[ev.id] || ''}
                      onChange={(e) =>
                        setChecklistDrafts((prev) => ({ ...prev, [ev.id]: e.target.value }))
                      }
                      placeholder="Add item (e.g., Potato salad — Aunt Bea)"
                      className="flex-1 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900 cursor-pointer"
                    >
                      Add
                    </button>
                  </form>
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
            onSubmit={handleCreate}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-zinc-200 pb-3 dark:border-zinc-800">
              <h3 className="font-serif text-xl">Plan Family Event</h3>
              <button type="button" onClick={() => setShowAdd(false)} className="p-1 text-zinc-500">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium">Event Title *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={MAX_LENGTHS.eventTitle}
                  placeholder="e.g., 2027 Summer Family Reunion"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium">Type</label>
                  <select
                    value={eventType}
                    onChange={(e) => setEventType(e.target.value as FamilyEventType)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                  >
                    {EVENT_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium">Date *</label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Location</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  maxLength={MAX_LENGTHS.place}
                  placeholder="e.g., Maplewood Park Pavilion, Ohio"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium">Details / Notes</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  maxLength={MAX_LENGTHS.notes}
                  placeholder="Schedule, hotel block, or what photos/heirlooms to bring…"
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-200 pt-4 dark:border-zinc-800">
              <button type="button" onClick={() => setShowAdd(false)} className="rounded-lg border border-zinc-300 px-4 py-2 text-xs">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-emerald-900 px-4 py-2 text-xs font-medium text-white disabled:opacity-60 dark:bg-emerald-700"
              >
                {saving ? 'Creating…' : 'Create Event'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
