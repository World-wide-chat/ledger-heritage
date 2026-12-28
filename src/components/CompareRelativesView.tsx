import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, Calendar, MapPin, Users } from 'lucide-react';
import { calculateRelationship } from '../lib/relationshipUtils';
import type { Citation, Marriage, Person } from '../types';

interface CompareRelativesViewProps {
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  onSelectPersonInTree: (personId: string) => void;
}

const WORLD_EVENTS = [
  { year: 1903, label: 'First Powered Flight (1903)' },
  { year: 1918, label: 'End of World War I (1918)' },
  { year: 1929, label: 'Great Depression Begins (1929)' },
  { year: 1945, label: 'End of World War II (1945)' },
  { year: 1953, label: 'DNA Double Helix Described (1953)' },
  { year: 1969, label: 'Apollo 11 Moon Landing (1969)' },
  { year: 1989, label: 'Fall of the Berlin Wall (1989)' },
  { year: 2000, label: 'Turn of the Millennium (2000)' },
];

function extractYear(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function getEffectiveSpan(p: Person): { start: number | null; end: number | null; label: string } {
  const start = extractYear(p.birthDate);
  const currentYear = new Date().getFullYear();
  const end = p.isLiving ? currentYear : extractYear(p.deathDate);
  const label =
    start !== null && end !== null
      ? `${start} – ${p.isLiving ? 'Living' : end} (${end - start} yrs)`
      : start !== null
      ? `b. ${start}`
      : p.isLiving
      ? 'Living'
      : 'Dates unknown';
  return { start, end, label };
}

export const CompareRelativesView: React.FC<CompareRelativesViewProps> = ({
  people,
  marriages,
  citations,
  onSelectPersonInTree,
}) => {
  const [personAId, setPersonAId] = useState<string>(people[0]?.id || '');
  const [personBId, setPersonBId] = useState<string>(people[1]?.id || people[0]?.id || '');

  const personA = people.find((p) => p.id === personAId) || people[0] || null;
  const personB = people.find((p) => p.id === personBId) || people[1] || people[0] || null;

  const relationship = useMemo(() => {
    if (!personA || !personB || personA.id === personB.id) return null;
    return calculateRelationship(people, personA.id, personB.id);
  }, [people, personA, personB]);

  const statsFor = (p: Person) => {
    const span = getEffectiveSpan(p);
    const parents = p.parentIds.length;
    const spouses = new Set([
      ...p.spouseIds,
      ...people.filter((o) => o.spouseIds.includes(p.id)).map((o) => o.id),
      ...marriages
        .filter((m) => m.spouseAId === p.id || m.spouseBId === p.id)
        .map((m) => (m.spouseAId === p.id ? m.spouseBId : m.spouseAId)),
    ]);
    spouses.delete(p.id);
    const siblings = people.filter(
      (o) =>
        o.id !== p.id &&
        p.parentIds.length > 0 &&
        o.parentIds.some((pid) => p.parentIds.includes(pid))
    ).length;
    const children = people.filter((o) => o.parentIds.includes(p.id)).length;
    const sources = citations.filter((c) => c.personId === p.id).length;
    return { span, parents, spouses: spouses.size, siblings, children, sources };
  };

  if (people.length < 2 || !personA || !personB) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-10 text-center text-sm text-zinc-500 dark:text-zinc-400">
        Add at least two family members to compare their lives side by side.
      </div>
    );
  }

  const statsA = statsFor(personA);
  const statsB = statsFor(personB);

  const overlapStart =
    statsA.span.start !== null && statsB.span.start !== null
      ? Math.max(statsA.span.start, statsB.span.start)
      : null;
  const overlapEnd =
    statsA.span.end !== null && statsB.span.end !== null
      ? Math.min(statsA.span.end, statsB.span.end)
      : null;
  const overlapYears =
    overlapStart !== null && overlapEnd !== null && overlapEnd >= overlapStart
      ? overlapEnd - overlapStart
      : 0;

  const sharedEvents =
    overlapStart !== null && overlapEnd !== null && overlapEnd >= overlapStart
      ? WORLD_EVENTS.filter((e) => e.year >= overlapStart && e.year <= overlapEnd)
      : [];

  const birthGap =
    statsA.span.start !== null && statsB.span.start !== null
      ? Math.abs(statsA.span.start - statsB.span.start)
      : null;

  const rows: Array<{ label: string; a: string; b: string }> = [
    { label: 'Lifespan', a: statsA.span.label, b: statsB.span.label },
    { label: 'Birthplace', a: personA.birthPlace || '—', b: personB.birthPlace || '—' },
    {
      label: 'Final Resting Place',
      a: personA.isLiving ? 'Living' : personA.deathPlace || '—',
      b: personB.isLiving ? 'Living' : personB.deathPlace || '—',
    },
    { label: 'Occupation', a: personA.occupation || '—', b: personB.occupation || '—' },
    { label: 'Parents Linked', a: String(statsA.parents), b: String(statsB.parents) },
    { label: 'Spouses / Partners', a: String(statsA.spouses), b: String(statsB.spouses) },
    { label: 'Brothers & Sisters', a: String(statsA.siblings), b: String(statsB.siblings) },
    { label: 'Children', a: String(statsA.children), b: String(statsB.children) },
    { label: 'Source Citations', a: String(statsA.sources), b: String(statsB.sources) },
  ];

  return (
    <div className="space-y-5">
      {/* Selector header */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <ArrowLeftRight className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Side-by-Side Relative Comparison
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Compare any two relatives to see how their lives, timelines, and family milestones overlapped.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-center">
          <select
            value={personA.id}
            onChange={(e) => setPersonAId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName} ({p.birthDate?.slice(0, 4) || '?'})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              setPersonAId(personB.id);
              setPersonBId(personA.id);
            }}
            title="Swap relatives"
            className="mx-auto p-2 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <ArrowLeftRight className="w-4 h-4 text-zinc-600 dark:text-zinc-300" />
          </button>

          <select
            value={personB.id}
            onChange={(e) => setPersonBId(e.target.value)}
            className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName} ({p.birthDate?.slice(0, 4) || '?'})
              </option>
            ))}
          </select>
        </div>

        {/* Summary KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              Relationship
            </p>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 mt-1">
              {personA.id === personB.id
                ? 'Same person'
                : relationship?.label || 'No linked path yet'}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              Years Alive Together
            </p>
            <p className="text-sm font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
              {overlapStart !== null && overlapEnd !== null && overlapYears > 0
                ? `${overlapYears} yrs (${overlapStart}–${overlapEnd})`
                : overlapStart !== null && overlapEnd !== null
                ? 'No overlap recorded'
                : 'Dates incomplete'}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              Birth Year Gap
            </p>
            <p className="text-sm font-semibold font-mono tabular-nums text-zinc-900 dark:text-zinc-100 mt-1">
              {birthGap !== null ? `${birthGap} years apart` : '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Comparison Table */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden">
        <div className="grid grid-cols-3 bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 px-4 py-3 text-xs font-semibold">
          <span className="text-zinc-500 dark:text-zinc-400 uppercase tracking-wide">Detail</span>
          <button
            type="button"
            onClick={() => onSelectPersonInTree(personA.id)}
            className="text-left text-emerald-900 dark:text-emerald-400 hover:underline truncate cursor-pointer"
          >
            {personA.firstName} {personA.lastName}
          </button>
          <button
            type="button"
            onClick={() => onSelectPersonInTree(personB.id)}
            className="text-left text-emerald-900 dark:text-emerald-400 hover:underline truncate cursor-pointer"
          >
            {personB.firstName} {personB.lastName}
          </button>
        </div>

        <div className="divide-y divide-zinc-200 dark:divide-zinc-800">
          {rows.map((row) => (
            <div key={row.label} className="grid grid-cols-3 px-4 py-3 text-xs gap-3">
              <span className="font-medium text-zinc-500 dark:text-zinc-400">{row.label}</span>
              <span className="text-zinc-900 dark:text-zinc-100">{row.a}</span>
              <span className="text-zinc-900 dark:text-zinc-100">{row.b}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Shared Historical Moments */}
      {sharedEvents.length > 0 && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
            Historical Moments They Both Lived Through ({sharedEvents.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            {sharedEvents.map((ev) => (
              <span
                key={ev.year}
                className="px-3 py-1.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-300"
              >
                {ev.label}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
