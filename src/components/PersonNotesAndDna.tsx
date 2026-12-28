import React, { useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { Dna, MessageSquare, Plus, Send, Trash2 } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAX_LENGTHS,
  type DnaBranchLink,
  type DnaLineSide,
  type ProfileComment,
} from '../types';

const SIDE_STYLES: Record<DnaLineSide, string> = {
  paternal: 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-200',
  maternal: 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200',
  both: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-200',
  unknown: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
};

function formatTime(ts: unknown): string {
  let ms = 0;
  if (ts && typeof ts === 'object') {
    const o = ts as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === 'function') ms = o.toMillis();
    else if (typeof o.seconds === 'number') ms = o.seconds * 1000;
  }
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

interface PersonNotesTabProps {
  treeId: string;
  personId: string;
  personName: string;
  userId: string;
  userName: string;
  comments: ProfileComment[];
  isOwner?: boolean;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

export function PersonNotesTab({
  treeId,
  personId,
  personName,
  userId,
  userName,
  comments,
  isOwner,
  onLogActivity,
}: PersonNotesTabProps) {
  const [text, setText] = useState('');
  const [posting, setPosting] = useState(false);

  const personComments = useMemo(() => {
    return comments
      .filter((c) => c.personId === personId)
      .sort((a, b) => {
        const getMs = (v: unknown) => {
          if (v && typeof v === 'object') {
            const o = v as { toMillis?: () => number; seconds?: number };
            if (typeof o.toMillis === 'function') return o.toMillis();
            if (typeof o.seconds === 'number') return o.seconds * 1000;
          }
          return 0;
        };
        return getMs(a.createdAt) - getMs(b.createdAt);
      });
  }, [comments, personId]);

  const handlePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || posting) return;
    setPosting(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'comments'));
      await setDoc(ref, {
        id: ref.id,
        treeId,
        personId,
        authorId: userId,
        authorName: (userName || 'Member').slice(0, MAX_LENGTHS.firstName),
        text: trimmed.slice(0, MAX_LENGTHS.commentText),
        createdAt: serverTimestamp(),
      });
      onLogActivity?.(
        'comment_added',
        `Commented on ${personName}: "${trimmed.slice(0, 80)}"`,
        personId
      );
      setText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/comments`);
    } finally {
      setPosting(false);
    }
  };

  const handleDelete = async (comment: ProfileComment) => {
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'comments', comment.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/comments/${comment.id}`);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
        <MessageSquare className="h-3.5 w-3.5" />
        Collaborator Discussion ({personComments.length})
      </div>

      {personComments.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-200 px-3 py-4 text-center text-xs text-zinc-500 dark:border-zinc-800">
          No notes yet. Leave a question, theory, or source clue for family collaborators.
        </p>
      ) : (
        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
          {personComments.map((c) => {
            const canDelete = c.authorId === userId || Boolean(isOwner);
            return (
              <div
                key={c.id}
                className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                    {c.authorName}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-zinc-500">{formatTime(c.createdAt)}</span>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(c)}
                        aria-label="Delete comment"
                        className="text-zinc-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-zinc-700 dark:text-zinc-300">
                  {c.text}
                </p>
              </div>
            );
          })}
        </div>
      )}

      <form onSubmit={handlePost} className="flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={MAX_LENGTHS.commentText}
          placeholder="Add a research note or question…"
          className="flex-1 rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
        />
        <button
          type="submit"
          disabled={posting || !text.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-emerald-900 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-800 disabled:opacity-50 dark:bg-emerald-700"
        >
          <Send className="h-3.5 w-3.5" />
          Post
        </button>
      </form>
    </div>
  );
}

interface PersonDnaLinksSectionProps {
  treeId: string;
  personId: string;
  personName: string;
  userId: string;
  dnaLinks: DnaBranchLink[];
  canEdit: boolean;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
}

export function PersonDnaLinksSection({
  treeId,
  personId,
  personName,
  userId,
  dnaLinks,
  canEdit,
  onLogActivity,
}: PersonDnaLinksSectionProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [matchName, setMatchName] = useState('');
  const [sharedCm, setSharedCm] = useState('');
  const [side, setSide] = useState<DnaLineSide>('unknown');
  const [predictedRelation, setPredictedRelation] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const personLinks = useMemo(
    () =>
      dnaLinks
        .filter((l) => l.personId === personId)
        .sort((a, b) => b.sharedCm - a.sharedCm),
    [dnaLinks, personId]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = matchName.trim();
    const cm = Math.max(0, Math.min(3600, Number(sharedCm) || 0));
    if (!name || saving) return;
    setSaving(true);
    try {
      const ref = doc(collection(db, 'trees', treeId, 'dnaLinks'));
      const payload: Record<string, unknown> = {
        id: ref.id,
        treeId,
        personId,
        matchName: name.slice(0, MAX_LENGTHS.dnaMatchName),
        sharedCm: cm,
        side,
        predictedRelation: (predictedRelation.trim() || 'Cousin Match').slice(0, 80),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (notes.trim()) payload.notes = notes.trim().slice(0, MAX_LENGTHS.notes);
      await setDoc(ref, payload);
      onLogActivity?.(
        'dna_linked',
        `Linked DNA match "${name}" (${cm} cM, ${side}) to ${personName}`,
        personId
      );
      setMatchName('');
      setSharedCm('');
      setSide('unknown');
      setPredictedRelation('');
      setNotes('');
      setShowAdd(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/dnaLinks`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (link: DnaBranchLink) => {
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'dnaLinks', link.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/dnaLinks/${link.id}`);
    }
  };

  return (
    <div className="space-y-3 border-t border-zinc-200 pt-5 dark:border-zinc-800">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500">
          <Dna className="h-3.5 w-3.5" />
          Linked DNA Matches ({personLinks.length})
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setShowAdd((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded-md border border-zinc-300 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-zinc-700 dark:text-zinc-300"
          >
            <Plus className="h-3 w-3" />
            Link Match
          </button>
        )}
      </div>

      {showAdd && canEdit && (
        <form
          onSubmit={handleSave}
          className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20"
        >
          <input
            type="text"
            required
            value={matchName}
            onChange={(e) => setMatchName(e.target.value)}
            maxLength={MAX_LENGTHS.dnaMatchName}
            placeholder="Match name or kit ID *"
            className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="number"
              min={0}
              max={3600}
              step="0.1"
              value={sharedCm}
              onChange={(e) => setSharedCm(e.target.value)}
              placeholder="Shared cM (e.g. 142)"
              className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
            />
            <select
              value={side}
              onChange={(e) => setSide(e.target.value as DnaLineSide)}
              className="rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
            >
              <option value="paternal">Paternal Line</option>
              <option value="maternal">Maternal Line</option>
              <option value="both">Both Sides</option>
              <option value="unknown">Unknown Side</option>
            </select>
          </div>
          <input
            type="text"
            value={predictedRelation}
            onChange={(e) => setPredictedRelation(e.target.value)}
            placeholder="Predicted relation (e.g., 2nd Cousin)"
            className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
          />
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            maxLength={MAX_LENGTHS.notes}
            placeholder="Shared matches or triangulation notes…"
            className="w-full rounded-lg border border-zinc-300 bg-white px-2.5 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-950"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded px-2.5 py-1 text-[11px] text-zinc-600 dark:text-zinc-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded bg-emerald-900 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-800 dark:bg-emerald-700"
            >
              {saving ? 'Saving…' : 'Save Link'}
            </button>
          </div>
        </form>
      )}

      {personLinks.length === 0 ? (
        <p className="rounded-lg border border-dashed border-zinc-200 px-3 py-3 text-center text-xs text-zinc-500 dark:border-zinc-800">
          No DNA matches linked to this branch yet.
        </p>
      ) : (
        <div className="space-y-2">
          {personLinks.map((link) => (
            <div
              key={link.id}
              className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 text-xs dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {link.matchName}
                  </span>
                  <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-400">
                    {link.sharedCm} cM
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      SIDE_STYLES[link.side]
                    }`}
                  >
                    {link.side}
                  </span>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => handleDelete(link)}
                    aria-label="Remove DNA link"
                    className="text-zinc-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-1 text-[11px] text-zinc-600 dark:text-zinc-400">
                {link.predictedRelation}
                {link.notes ? ` · ${link.notes}` : ''}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
