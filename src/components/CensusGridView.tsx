import React, { useMemo, useState } from 'react';
import { CheckCircle2, CircleDashed, Table2 } from 'lucide-react';
import type { Citation, Person } from '../types';

interface CensusGridViewProps {
  people: Person[];
  citations: Citation[];
  onSelectPersonInTree: (personId: string) => void;
}

function extractYear(str?: string): number | null {
  if (!str) return null;
  const m = str.match(/\b(1[789][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

const DECADE_RANGES: Record<string, number[]> = {
  '1850-1950': [1850, 1860, 1870, 1880, 1890, 1900, 1910, 1920, 1930, 1940, 1950],
  '1800-1900': [1800, 1810, 1820, 1830, 1840, 1850, 1860, 1870, 1880, 1890, 1900],
  '1900-1950': [1900, 1910, 1920, 1930, 1940, 1950],
};

export function CensusGridView({
  people,
  citations,
  onSelectPersonInTree,
}: CensusGridViewProps) {
  const [rangeKey, setRangeKey] = useState<string>('1850-1950');
  const [onlyMissing, setOnlyMissing] = useState(false);

  const decades = DECADE_RANGES[rangeKey] || DECADE_RANGES['1850-1950'];

  const rows = useMemo(() => {
    const currentYear = new Date().getFullYear();
    return people
      .map((p) => {
        const bYear = extractYear(p.birthDate);
        const dYear = p.isLiving ? currentYear : extractYear(p.deathDate);
        const personCitations = citations.filter((c) => c.personId === p.id);

        const cells = decades.map((yr) => {
          if (bYear === null) {
            return { year: yr, alive: false, age: null as number | null, cited: false, note: '' };
          }
          const alive = yr >= bYear && (dYear === null ? yr <= bYear + 95 : yr <= dYear);
          if (!alive) {
            return { year: yr, alive: false, age: null as number | null, cited: false, note: '' };
          }
          const age = yr - bYear;
          const matchingCit = personCitations.find(
            (c) =>
              (c.recordType || '').toLowerCase().includes('census') &&
              c.title.includes(String(yr))
          ) || personCitations.find(
            (c) =>
              c.title.toLowerCase().includes('census') &&
              c.title.includes(String(yr))
          );
          return {
            year: yr,
            alive: true,
            age,
            cited: Boolean(matchingCit),
            note: matchingCit?.repository || p.birthPlace || '',
          };
        });

        const aliveCount = cells.filter((c) => c.alive).length;
        const citedCount = cells.filter((c) => c.alive && c.cited).length;
        return { person: p, bYear, dYear, cells, aliveCount, citedCount };
      })
      .filter((row) => row.aliveCount > 0)
      .filter((row) => (!onlyMissing ? true : row.citedCount < row.aliveCount))
      .sort((a, b) => (a.bYear ?? 9999) - (b.bYear ?? 9999));
  }, [people, citations, decades, onlyMissing]);

  const totals = useMemo(() => {
    let expected = 0;
    let found = 0;
    rows.forEach((r) => {
      expected += r.aliveCount;
      found += r.citedCount;
    });
    return {
      expected,
      found,
      pct: expected > 0 ? Math.round((found / expected) * 100) : 0,
    };
  }, [rows]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h2 className="font-serif text-2xl text-zinc-900 dark:text-zinc-100">
            Census &amp; Residency Grid
          </h2>
          <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">
            Spot missing census decades side by side. A cell lights up green when a matching year census citation is attached to that relative’s profile.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={rangeKey}
            onChange={(e) => setRangeKey(e.target.value)}
            className="rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-900"
          >
            <option value="1850-1950">1850 – 1950</option>
            <option value="1900-1950">1900 – 1950</option>
            <option value="1800-1900">1800 – 1900</option>
          </select>
          <label className="inline-flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyMissing}
              onChange={(e) => setOnlyMissing(e.target.checked)}
              className="rounded accent-emerald-800"
            />
            Show gaps only
          </label>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Relatives in Range
          </div>
          <div className="mt-1 font-serif text-2xl tabular-nums">{rows.length}</div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Census Citations Found
          </div>
          <div className="mt-1 font-serif text-2xl tabular-nums text-emerald-800 dark:text-emerald-400">
            {totals.found} / {totals.expected}
          </div>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Decade Coverage
          </div>
          <div className="mt-1 font-serif text-2xl tabular-nums">{totals.pct}%</div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-300 bg-white py-14 text-center dark:border-zinc-700 dark:bg-zinc-900/50">
          <Table2 className="h-9 w-9 text-zinc-400" />
          <p className="mt-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            No relatives fall inside this census window
          </p>
          <p className="mt-1 max-w-sm text-xs text-zinc-500">
            Add birth years to relatives or switch the decade range above to inspect census coverage.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-950/60">
                <th className="sticky left-0 z-10 bg-zinc-50 px-4 py-3 font-semibold text-zinc-700 dark:bg-zinc-950 dark:text-zinc-200">
                  Relative
                </th>
                <th className="px-3 py-3 font-semibold text-zinc-600 dark:text-zinc-400">
                  Span
                </th>
                {decades.map((yr) => (
                  <th
                    key={yr}
                    className="px-2 py-3 text-center font-mono text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
                  >
                    {yr}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {rows.map(({ person, bYear, dYear, cells }) => (
                <tr key={person.id} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-800/40">
                  <td className="sticky left-0 z-10 bg-white px-4 py-2.5 dark:bg-zinc-900">
                    <button
                      type="button"
                      onClick={() => onSelectPersonInTree(person.id)}
                      className="font-medium text-zinc-900 hover:text-emerald-800 hover:underline dark:text-zinc-100 dark:hover:text-emerald-400 cursor-pointer whitespace-nowrap"
                    >
                      {person.firstName} {person.lastName}
                    </button>
                    {person.occupation && (
                      <div className="text-[10px] text-zinc-500 truncate max-w-[160px]">
                        {person.occupation}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[10px] text-zinc-500 whitespace-nowrap">
                    {bYear ?? '?'}–{person.isLiving ? 'Liv' : dYear ?? '?'}
                  </td>
                  {cells.map((cell) => (
                    <td key={cell.year} className="px-1.5 py-2 text-center">
                      {!cell.alive ? (
                        <span className="text-zinc-200 dark:text-zinc-800">—</span>
                      ) : cell.cited ? (
                        <button
                          type="button"
                          onClick={() => onSelectPersonInTree(person.id)}
                          title={`${cell.year} Census cited (age ~${cell.age})`}
                          className="inline-flex flex-col items-center rounded-lg bg-emerald-100 px-2 py-1 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span className="font-mono text-[10px]">{cell.age}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSelectPersonInTree(person.id)}
                          title={
                            cell.year === 1890
                              ? `1890 U.S. Census (largely destroyed by fire) · age ~${cell.age}`
                              : `Missing ${cell.year} census citation (age ~${cell.age})`
                          }
                          className={`inline-flex flex-col items-center rounded-lg px-2 py-1 cursor-pointer ${
                            cell.year === 1890
                              ? 'bg-zinc-100 text-zinc-400 dark:bg-zinc-800/60'
                              : 'bg-amber-50 text-amber-800 hover:bg-amber-100 dark:bg-amber-950/30 dark:text-amber-300'
                          }`}
                        >
                          <CircleDashed className="h-3.5 w-3.5" />
                          <span className="font-mono text-[10px]">{cell.age}</span>
                        </button>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
