import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';
import type { Citation, Person, Photo } from '../types';

interface GenerationSnapshotViewProps {
  people: Person[];
  citations: Citation[];
  photos: Photo[];
  onSelectPersonInTree: (personId: string) => void;
}

interface CompletenessInfo {
  score: number; // 0..100
  missing: string[];
}

function getCompleteness(
  p: Person,
  citationSet: Set<string>,
  photoSet: Set<string>
): CompletenessInfo {
  const checks: Array<{ ok: boolean; label: string }> = [
    { ok: Boolean(p.birthDate?.trim()), label: 'Birth date' },
    { ok: Boolean(p.birthPlace?.trim()), label: 'Birthplace' },
    { ok: p.isLiving || Boolean(p.deathDate?.trim()), label: 'Death date' },
    { ok: Boolean(p.bio?.trim()), label: 'Bio' },
    { ok: citationSet.has(p.id), label: 'Source' },
    { ok: Boolean(p.avatarPhotoId) || photoSet.has(p.id), label: 'Photo' },
  ];
  const passed = checks.filter((c) => c.ok).length;
  return {
    score: Math.round((passed / checks.length) * 100),
    missing: checks.filter((c) => !c.ok).map((c) => c.label),
  };
}

function parseYear(raw?: string): number {
  const m = raw?.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : 9999;
}

export const GenerationSnapshotView: React.FC<GenerationSnapshotViewProps> = ({
  people,
  citations,
  photos,
  onSelectPersonInTree,
}) => {
  const { generations, overallAvg } = useMemo(() => {
    const personMap = new Map(people.map((p) => [p.id, p]));
    const citationSet = new Set(citations.map((c) => c.personId));
    const photoSet = new Set<string>();
    photos.forEach((ph) => ph.taggedPersonIds.forEach((id) => photoSet.add(id)));

    // Compute relative generation via longest path from ancestors without known parents
    const depthMemo = new Map<string, number>();
    const visiting = new Set<string>();

    const getDepth = (id: string): number => {
      if (depthMemo.has(id)) return depthMemo.get(id)!;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const p = personMap.get(id);
      let d = 0;
      if (p && p.parentIds.length > 0) {
        const parentDepths = p.parentIds
          .filter((pid) => personMap.has(pid))
          .map((pid) => getDepth(pid) + 1);
        if (parentDepths.length > 0) d = Math.max(...parentDepths);
      }
      visiting.delete(id);
      depthMemo.set(id, d);
      return d;
    };

    const grouped = new Map<number, Array<{ person: Person; comp: CompletenessInfo }>>();
    let totalScore = 0;

    people.forEach((p) => {
      const gen = getDepth(p.id) + 1;
      const comp = getCompleteness(p, citationSet, photoSet);
      totalScore += comp.score;
      const list = grouped.get(gen) || [];
      list.push({ person: p, comp });
      grouped.set(gen, list);
    });

    const gens = Array.from(grouped.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([gen, members]) => {
        const sorted = members.sort((a, b) => parseYear(a.person.birthDate) - parseYear(b.person.birthDate));
        const avg = Math.round(
          sorted.reduce((sum, item) => sum + item.comp.score, 0) / Math.max(1, sorted.length)
        );
        return { gen, members: sorted, avg };
      });

    return {
      generations: gens,
      overallAvg: people.length > 0 ? Math.round(totalScore / people.length) : 0,
    };
  }, [people, citations, photos]);

  if (people.length === 0) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center text-sm text-zinc-500">
        Add relatives to see generation-by-generation completeness snapshots.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Layers className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Generation Snapshot
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Every relative grouped by generation with profile completeness for dates, places, bios, sources, and photos.
          </p>
        </div>
        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            Overall Completeness
          </p>
          <p className="text-2xl font-mono font-semibold text-emerald-900 dark:text-emerald-400 tabular-nums">
            {overallAvg}%
          </p>
        </div>
      </div>

      {generations.map((g) => (
        <section
          key={`gen_${g.gen}`}
          className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-zinc-200 dark:border-zinc-800">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              Generation {g.gen}{' '}
              <span className="font-normal text-zinc-500 dark:text-zinc-400">
                ({g.members.length} {g.members.length === 1 ? 'person' : 'people'})
              </span>
            </h3>
            <div className="flex items-center gap-2 text-xs">
              <div className="w-24 h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-700 dark:bg-emerald-500 rounded-full"
                  style={{ width: `${g.avg}%` }}
                />
              </div>
              <span className="font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                {g.avg}%
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {g.members.map(({ person, comp }) => {
              const years = `${person.birthDate?.slice(0, 4) || '?'} – ${
                person.isLiving ? 'Living' : person.deathDate?.slice(0, 4) || '?'
              }`;
              const avatar =
                (person.avatarPhotoId
                  ? photos.find((item) => item.id === person.avatarPhotoId)?.imageData
                  : undefined) ||
                person.avatarUrl ||
                photos.find((item) => item.imageData && item.taggedPersonIds.includes(person.id))
                  ?.imageData ||
                null;
              const initials =
                `${person.firstName?.[0] || ''}${person.lastName?.[0] || ''}`.toUpperCase() || '?';
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => onSelectPersonInTree(person.id)}
                  className="text-left p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 dark:hover:border-emerald-500 transition-colors flex items-start gap-2.5 cursor-pointer"
                >
                  {avatar ? (
                    <img
                      src={avatar}
                      alt={`${person.firstName} ${person.lastName}`}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-lg object-cover shrink-0 border border-zinc-200 dark:border-zinc-700"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg shrink-0 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-600 dark:text-zinc-300">
                      {initials}
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {person.firstName} {person.lastName}
                      </p>
                      <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-400 shrink-0 tabular-nums">
                        {comp.score}%
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">{years}</p>
                    <div className="w-full h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          comp.score >= 80
                            ? 'bg-emerald-700 dark:bg-emerald-500'
                            : comp.score >= 45
                            ? 'bg-amber-500'
                            : 'bg-rose-500'
                        }`}
                        style={{ width: `${comp.score}%` }}
                      />
                    </div>
                    {comp.missing.length > 0 && (
                      <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
                        Missing: {comp.missing.join(', ')}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};
