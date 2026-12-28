import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Loader2,
  Merge,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { detectDuplicatePeople, type DuplicateCandidate } from '../lib/duplicateUtils';
import type { Citation, Hint, Marriage, Person, Photo, Story } from '../types';

interface DuplicatesModalProps {
  treeId: string;
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  photos: Photo[];
  stories: Story[];
  hints: Hint[];
  canEdit: boolean;
  onClose: () => void;
  onMerged: (keptPersonId: string, label: string) => void;
}

export const DuplicatesModal: React.FC<DuplicatesModalProps> = ({
  treeId,
  people,
  marriages,
  citations,
  photos,
  stories,
  hints,
  canEdit,
  onClose,
  onMerged,
}) => {
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(() => new Set());
  const [mergingId, setMergingId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const candidates = useMemo(
    () => detectDuplicatePeople(people).filter((c) => !dismissedIds.has(c.id)),
    [people, dismissedIds]
  );

  const handleMergePair = async (
    candidate: DuplicateCandidate,
    keepFirst: boolean
  ) => {
    if (!canEdit || mergingId) return;
    setMergingId(candidate.id);
    setErrorMsg(null);
    setStatusMsg(null);

    const keep = keepFirst ? candidate.personA : candidate.personB;
    const drop = keepFirst ? candidate.personB : candidate.personA;

    try {
      const batch = writeBatch(db);

      const mergedParentIds = Array.from(
        new Set(
          [...(keep.parentIds || []), ...(drop.parentIds || [])].filter(
            (id) => id && id !== keep.id && id !== drop.id
          )
        )
      ).slice(0, 4);

      const mergedSpouseIds = Array.from(
        new Set(
          [...(keep.spouseIds || []), ...(drop.spouseIds || [])].filter(
            (id) => id && id !== keep.id && id !== drop.id
          )
        )
      ).slice(0, 8);

      const mergedBio =
        keep.bio && drop.bio && keep.bio !== drop.bio
          ? `${keep.bio}\n\n${drop.bio}`.slice(0, 4000)
          : keep.bio || drop.bio || '';

      batch.update(doc(db, 'trees', treeId, 'people', keep.id), {
        firstName: keep.firstName || drop.firstName,
        lastName: keep.lastName || drop.lastName,
        maidenName: keep.maidenName || drop.maidenName || '',
        gender: keep.gender !== 'unknown' ? keep.gender : drop.gender,
        isLiving: !keep.isLiving || !drop.isLiving ? false : true,
        birthDate: keep.birthDate || drop.birthDate || '',
        birthPlace: keep.birthPlace || drop.birthPlace || '',
        deathDate: keep.deathDate || drop.deathDate || '',
        deathPlace: keep.deathPlace || drop.deathPlace || '',
        occupation: keep.occupation || drop.occupation || '',
        bio: mergedBio,
        avatarPhotoId: keep.avatarPhotoId || drop.avatarPhotoId || '',
        parentIds: mergedParentIds,
        spouseIds: mergedSpouseIds,
        updatedAt: serverTimestamp(),
      });

      // Re-point references from other people (parentIds / spouseIds)
      people.forEach((p) => {
        if (p.id === keep.id || p.id === drop.id) return;
        const hasDropParent = p.parentIds.includes(drop.id);
        const hasDropSpouse = p.spouseIds.includes(drop.id);
        if (!hasDropParent && !hasDropSpouse) return;
        batch.update(doc(db, 'trees', treeId, 'people', p.id), {
          parentIds: Array.from(
            new Set(p.parentIds.map((id) => (id === drop.id ? keep.id : id)).filter((id) => id !== p.id))
          ).slice(0, 4),
          spouseIds: Array.from(
            new Set(p.spouseIds.map((id) => (id === drop.id ? keep.id : id)).filter((id) => id !== p.id))
          ).slice(0, 8),
          updatedAt: serverTimestamp(),
        });
      });

      // Re-point or deduplicate marriages
      const seenMarriagePairs = new Set<string>();
      marriages.forEach((m) => {
        if (m.spouseAId !== drop.id && m.spouseBId !== drop.id) {
          seenMarriagePairs.add([m.spouseAId, m.spouseBId].sort().join('__'));
        }
      });

      marriages.forEach((m) => {
        if (m.spouseAId !== drop.id && m.spouseBId !== drop.id) return;
        const nextA = m.spouseAId === drop.id ? keep.id : m.spouseAId;
        const nextB = m.spouseBId === drop.id ? keep.id : m.spouseBId;
        const pairKey = [nextA, nextB].sort().join('__');
        if (nextA === nextB || seenMarriagePairs.has(pairKey)) {
          batch.delete(doc(db, 'trees', treeId, 'marriages', m.id));
        } else {
          seenMarriagePairs.add(pairKey);
          batch.update(doc(db, 'trees', treeId, 'marriages', m.id), {
            spouseAId: nextA,
            spouseBId: nextB,
            updatedAt: serverTimestamp(),
          });
        }
      });

      // Re-point citations, photo tags, stories, and hints
      citations.forEach((c) => {
        if (c.personId === drop.id) {
          batch.update(doc(db, 'trees', treeId, 'citations', c.id), { personId: keep.id });
        }
      });

      photos.forEach((ph) => {
        if (ph.taggedPersonIds.includes(drop.id)) {
          batch.update(doc(db, 'trees', treeId, 'photos', ph.id), {
            taggedPersonIds: Array.from(
              new Set(ph.taggedPersonIds.map((id) => (id === drop.id ? keep.id : id)))
            ).slice(0, 20),
          });
        }
      });

      stories.forEach((st) => {
        if (st.linkedPersonIds.includes(drop.id)) {
          batch.update(doc(db, 'trees', treeId, 'stories', st.id), {
            linkedPersonIds: Array.from(
              new Set(st.linkedPersonIds.map((id) => (id === drop.id ? keep.id : id)))
            ).slice(0, 20),
            updatedAt: serverTimestamp(),
          });
        }
      });

      hints.forEach((h) => {
        if (h.personId === drop.id) {
          batch.update(doc(db, 'trees', treeId, 'hints', h.id), { personId: keep.id });
        }
      });

      batch.delete(doc(db, 'trees', treeId, 'people', drop.id));
      await batch.commit();

      const label = `Merged "${drop.firstName} ${drop.lastName}" into "${keep.firstName} ${keep.lastName}"`;
      setStatusMsg(label);
      onMerged(keep.id, label);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/people`);
    } finally {
      setMergingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Merge className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <div>
              <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Smart Duplicate Detector
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Finds matching names, birth years, and locations so you can cleanly merge duplicates in one click.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close duplicate detector"
            className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-4 flex-1">
          {errorMsg && (
            <div className="px-3.5 py-2.5 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/50 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}
          {statusMsg && (
            <div className="px-3.5 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {candidates.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <div className="w-10 h-10 mx-auto rounded-full bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-center text-emerald-800 dark:text-emerald-400">
                <Check className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                No likely duplicates found
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-sm mx-auto">
                Your tree looks clean! After importing GEDCOM files or web archive records, any matching relatives will automatically show up here.
              </p>
            </div>
          ) : (
            candidates.map((cand) => {
              const isBusy = mergingId === cand.id;
              return (
                <div
                  key={cand.id}
                  className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/40 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle
                        className={`w-4 h-4 shrink-0 ${
                          cand.confidence === 'high'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      />
                      <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        {cand.confidence === 'high' ? 'High Match' : 'Possible Match'} · {cand.score}%
                      </span>
                    </div>
                    <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      {cand.reasons.join(' · ')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-center">
                    {[cand.personA, cand.personB].map((p, idx) => (
                      <React.Fragment key={p.id}>
                        {idx === 1 && (
                          <ArrowRight className="w-4 h-4 text-zinc-400 mx-auto hidden md:block" />
                        )}
                        <div className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121821] p-3.5 space-y-1">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {p.firstName} {p.lastName}
                          </p>
                          <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                            {p.isLiving
                              ? `b. ${p.birthDate || '?'} · Living`
                              : `${p.birthDate || '?'} – ${p.deathDate || '?'}`}
                          </p>
                          {p.birthPlace && (
                            <p className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                              {p.birthPlace}
                            </p>
                          )}
                          <p className="text-[11px] text-zinc-400 pt-1">
                            {p.parentIds.length} parent{p.parentIds.length === 1 ? '' : 's'} ·{' '}
                            {p.spouseIds.length} spouse{p.spouseIds.length === 1 ? '' : 's'} ·{' '}
                            {citations.filter((c) => c.personId === p.id).length} source
                            {citations.filter((c) => c.personId === p.id).length === 1 ? '' : 's'}
                          </p>
                        </div>
                      </React.Fragment>
                    ))}
                  </div>

                  {canEdit && (
                    <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={Boolean(mergingId)}
                        onClick={() =>
                          setDismissedIds((prev) => new Set(prev).add(cand.id))
                        }
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Not Same Person
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(mergingId)}
                        onClick={() => handleMergePair(cand, false)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-800/40 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer disabled:opacity-60"
                      >
                        {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                        Keep Right &amp; Merge
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(mergingId)}
                        onClick={() => handleMergePair(cand, true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer disabled:opacity-60"
                      >
                        {isBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                        Keep Left &amp; Merge
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
