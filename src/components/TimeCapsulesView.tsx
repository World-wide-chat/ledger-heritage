import React, { useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  Clock,
  Lock,
  MailOpen,
  Plus,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { MAX_LENGTHS, type Person, type TimeCapsule } from '../types';

interface TimeCapsulesViewProps {
  treeId: string;
  userId: string;
  userName: string;
  isOwner: boolean;
  people: Person[];
  timeCapsules: TimeCapsule[];
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string) => void;
}

function daysUntil(dateStr: string): number | null {
  const parsed = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.ceil((parsed.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export const TimeCapsulesView: React.FC<TimeCapsulesViewProps> = ({
  treeId,
  userId,
  userName,
  isOwner,
  people,
  timeCapsules,
  onSelectPersonInTree,
  onLogActivity,
}) => {
  const [showAdd, setShowAdd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activeCapsule, setActiveCapsule] = useState<TimeCapsule | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const defaultFutureDate = useMemo(() => {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 1);
    return d.toISOString().slice(0, 10);
  }, []);

  const [title, setTitle] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [milestone, setMilestone] = useState('');
  const [unlockDate, setUnlockDate] = useState(defaultFutureDate);
  const [message, setMessage] = useState('');
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const sortedCapsules = useMemo(
    () => [...timeCapsules].sort((a, b) => a.unlockDate.localeCompare(b.unlockDate)),
    [timeCapsules]
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !title.trim() || !recipientName.trim() || !message.trim() || !unlockDate) return;

    setSaving(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'timeCapsules'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        title: title.trim().slice(0, MAX_LENGTHS.capsuleTitle),
        recipientName: recipientName.trim().slice(0, MAX_LENGTHS.recipientName),
        unlockDate: unlockDate.trim().slice(0, MAX_LENGTHS.date),
        message: message.trim().slice(0, MAX_LENGTHS.capsuleMessage),
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        authorId: userId,
        authorName: (userName || 'Family Historian').slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (milestone.trim()) payload.milestone = milestone.trim().slice(0, 120);

      await setDoc(ref, payload);
      onLogActivity?.(
        'time_capsule_sealed',
        `Sealed time capsule "${title.trim()}" for ${recipientName.trim()} (opens ${unlockDate})`
      );
      setTitle('');
      setRecipientName('');
      setMilestone('');
      setUnlockDate(defaultFutureDate);
      setMessage('');
      setLinkedPersonIds([]);
      setShowAdd(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/timeCapsules`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (capsule: TimeCapsule) => {
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'timeCapsules', capsule.id));
      setConfirmDeleteId(null);
      if (activeCapsule?.id === capsule.id) setActiveCapsule(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/timeCapsules/${capsule.id}`);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
        <div>
          <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Clock className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Future Time Capsule Letters
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Write letters addressed to future birthdays, graduations, anniversaries, or descendants. Capsules stay sealed until their unlock date.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          Seal New Letter
        </button>
      </div>

      {showAdd && (
        <form
          onSubmit={handleCreate}
          className="border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 rounded-xl p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Compose a Time Capsule Letter
            </h3>
            <button type="button" onClick={() => setShowAdd(false)} className="cursor-pointer">
              <X className="w-4 h-4 text-zinc-500" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.capsuleTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Letter title (e.g., To My Granddaughter on Her 18th) *"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.recipientName}
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              placeholder="Addressed to (recipient name) *"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
            />
            <input
              type="text"
              maxLength={120}
              value={milestone}
              onChange={(e) => setMilestone(e.target.value)}
              placeholder="Milestone (e.g., Graduation, 50th Anniversary)"
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs"
            />
            <div>
              <input
                type="date"
                required
                value={unlockDate}
                onChange={(e) => setUnlockDate(e.target.value)}
                aria-label="Unlock date"
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          {people.length > 0 && (
            <div>
              <p className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Link Relatives (Optional)
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {people.map((p) => {
                  const selected = linkedPersonIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setLinkedPersonIds((prev) =>
                          prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                        selected
                          ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600'
                          : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {p.firstName} {p.lastName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <textarea
            rows={5}
            required
            maxLength={MAX_LENGTHS.capsuleMessage}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write your memories, hopes, advice, and stories for the future..."
            className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-2 text-xs leading-relaxed"
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              {saving ? 'Sealing...' : 'Seal Time Capsule'}
            </button>
          </div>
        </form>
      )}

      {sortedCapsules.length === 0 ? (
        <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
          No time capsule letters sealed yet. Write the first message for future generations.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sortedCapsules.map((cap) => {
            const remaining = daysUntil(cap.unlockDate);
            const isUnlocked = remaining !== null ? remaining <= 0 : false;
            const canDelete = isOwner || cap.authorId === userId;
            const canPreview = isUnlocked || cap.authorId === userId;
            return (
              <div
                key={cap.id}
                className={`border rounded-xl p-4 flex flex-col justify-between space-y-3 ${
                  isUnlocked
                    ? 'border-emerald-300 dark:border-emerald-800 bg-white dark:bg-[#121821]'
                    : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/15'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide ${
                        isUnlocked
                          ? 'text-emerald-800 dark:text-emerald-400'
                          : 'text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {isUnlocked ? <MailOpen className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                      {isUnlocked
                        ? 'Ready to Open'
                        : `Sealed · ${remaining !== null ? `${remaining}d left` : cap.unlockDate}`}
                    </span>
                    {canDelete &&
                      (confirmDeleteId === cap.id ? (
                        <div className="flex items-center gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleDelete(cap)}
                            className="px-1.5 py-0.5 rounded bg-red-600 text-white cursor-pointer"
                          >
                            Yes
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-0.5 rounded text-zinc-500 cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(cap.id)}
                          aria-label="Delete time capsule"
                          className="text-zinc-400 hover:text-red-500 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>

                  <h3 className="text-base font-serif font-semibold text-zinc-900 dark:text-zinc-100">
                    {cap.title}
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    For <span className="font-medium text-zinc-900 dark:text-zinc-200">{cap.recipientName}</span>
                    {cap.milestone ? ` · ${cap.milestone}` : ''}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    From {cap.authorName} · Unlocks {cap.unlockDate}
                  </p>
                </div>

                <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1 min-w-0">
                    {cap.linkedPersonIds.slice(0, 2).map((pid) => {
                      const p = personMap.get(pid);
                      if (!p) return null;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onSelectPersonInTree(pid)}
                          className="inline-flex items-center gap-1 text-[10px] text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          <UserRound className="w-2.5 h-2.5" />
                          {p.firstName}
                        </button>
                      );
                    })}
                  </div>
                  {canPreview ? (
                    <button
                      type="button"
                      onClick={() => setActiveCapsule(cap)}
                      className="px-3 py-1 text-[11px] font-medium rounded-md bg-emerald-900 text-white dark:bg-emerald-600 hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isUnlocked ? 'Open Letter' : 'Preview Draft'}
                    </button>
                  ) : (
                    <span className="text-[11px] text-amber-800 dark:text-amber-300 font-medium whitespace-nowrap">
                      Locked
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Capsule Reader Modal */}
      {activeCapsule && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setActiveCapsule(null);
          }}
        >
          <div className="max-w-xl w-full bg-[#FAF9F6] dark:bg-[#121821] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-emerald-800 dark:text-emerald-400 font-semibold">
                  Time Capsule · {activeCapsule.unlockDate}
                </p>
                <h3 className="text-xl font-serif font-semibold text-zinc-900 dark:text-zinc-100 mt-0.5">
                  {activeCapsule.title}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Addressed to {activeCapsule.recipientName}
                  {activeCapsule.milestone ? ` (${activeCapsule.milestone})` : ''} · Sealed by{' '}
                  {activeCapsule.authorName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveCapsule(null)}
                className="p-1.5 rounded-lg hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm font-serif text-zinc-800 dark:text-zinc-200 leading-relaxed whitespace-pre-line py-2">
              {activeCapsule.message}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
