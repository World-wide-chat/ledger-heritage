import React, { useMemo, useState } from 'react';
import { Cake, CalendarClock, Heart, Sparkles } from 'lucide-react';
import type { Marriage, Person } from '../types';

interface YearExplorerViewProps {
  people: Person[];
  marriages: Marriage[];
  onSelectPersonInTree: (personId: string) => void;
}

const PRESET_YEARS = [1900, 1918, 1929, 1945, 1969, 1989, 2000];
const MILESTONE_AGES = new Set([0, 1, 16, 18, 21, 25, 30, 40, 50, 60, 65, 70, 75, 80, 90, 100]);
const MILESTONE_ANNIV = new Set([1, 5, 10, 15, 20, 25, 30, 40, 50, 60, 65, 70, 75]);

function parseYear(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

export const YearExplorerView: React.FC<YearExplorerViewProps> = ({
  people,
  marriages,
  onSelectPersonInTree,
}) => {
  const currentYear = new Date().getFullYear();

  const bounds = useMemo(() => {
    const years = people
      .map((p) => parseYear(p.birthDate))
      .filter((y): y is number => y !== null);
    const min = years.length > 0 ? Math.min(...years) : 1880;
    const max = Math.max(currentYear, ...years);
    return { min: Math.max(1500, min - 5), max };
  }, [people, currentYear]);

  const [selectedYear, setSelectedYear] = useState<number>(() =>
    Math.min(Math.max(1969, bounds.min), bounds.max)
  );

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const aliveList = useMemo(() => {
    return people
      .map((p) => {
        const b = parseYear(p.birthDate);
        if (b === null || b > selectedYear) return null;
        const d = parseYear(p.deathDate);
        if (d !== null && d < selectedYear) return null;
        if (!p.isLiving && d === null && selectedYear - b > 105) return null;
        const age = selectedYear - b;
        return {
          person: p,
          birthYear: b,
          deathYear: d,
          age,
          isBornThisYear: b === selectedYear,
          isDiedThisYear: d === selectedYear,
          isMilestone: MILESTONE_AGES.has(age),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.age - a.age || a.person.firstName.localeCompare(b.person.firstName));
  }, [people, selectedYear]);

  const anniversaries = useMemo(() => {
    return marriages
      .map((m) => {
        const my = parseYear(m.marriageDate);
        if (my === null || my > selectedYear) return null;
        const spouseA = personMap.get(m.spouseAId);
        const spouseB = personMap.get(m.spouseBId);
        if (!spouseA || !spouseB) return null;
        const yearsMarried = selectedYear - my;
        const dA = parseYear(spouseA.deathDate);
        const dB = parseYear(spouseB.deathDate);
        if ((dA !== null && dA < selectedYear) || (dB !== null && dB < selectedYear)) {
          return null;
        }
        return {
          id: m.id,
          label: `${spouseA.firstName} & ${spouseB.firstName}`,
          spouseAId: spouseA.id,
          yearsMarried,
          marriageYear: my,
          isMilestone: yearsMarried === 0 || MILESTONE_ANNIV.has(yearsMarried),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.yearsMarried - a.yearsMarried);
  }, [marriages, personMap, selectedYear]);

  const milestonesCount =
    aliveList.filter((a) => a.isMilestone).length +
    anniversaries.filter((a) => a.isMilestone).length;

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              What Age Were They?
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Pick any year to see which relatives were alive, how old each person was, and which milestone birthdays or anniversaries happened.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="number"
              min={bounds.min}
              max={bounds.max}
              value={selectedYear}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                if (!Number.isNaN(val)) {
                  setSelectedYear(Math.min(bounds.max, Math.max(bounds.min, val)));
                }
              }}
              aria-label="Choose year"
              className="w-24 px-3 py-1.5 text-sm font-mono font-semibold rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 text-center"
            />
          </div>
        </div>

        <div className="space-y-2.5">
          <input
            type="range"
            min={bounds.min}
            max={bounds.max}
            value={selectedYear}
            onChange={(e) => setSelectedYear(parseInt(e.target.value, 10))}
            className="w-full accent-emerald-800 dark:accent-emerald-500 cursor-pointer"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-zinc-400">{bounds.min}</span>
            <div className="flex flex-wrap gap-1.5">
              {[...PRESET_YEARS.filter((y) => y >= bounds.min && y <= bounds.max), currentYear].map(
                (y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => setSelectedYear(y)}
                    className={`px-2.5 py-1 text-[11px] font-mono rounded-md border cursor-pointer transition-colors ${
                      selectedYear === y
                        ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                        : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                    }`}
                  >
                    {y === currentYear ? `Now (${y})` : y}
                  </button>
                )
              )}
            </div>
            <span className="text-[11px] font-mono text-zinc-400">{bounds.max}</span>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 pt-1">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Alive in {selectedYear}</p>
            <p className="text-xl font-serif font-semibold text-zinc-900 dark:text-zinc-100">
              {aliveList.length}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Couples Married</p>
            <p className="text-xl font-serif font-semibold text-zinc-900 dark:text-zinc-100">
              {anniversaries.length}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Major Milestones</p>
            <p className="text-xl font-serif font-semibold text-emerald-800 dark:text-emerald-400">
              {milestonesCount}
            </p>
          </div>
        </div>
      </div>

      {aliveList.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <CalendarClock className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No relatives with recorded birth years match {selectedYear}. Try sliding to another decade.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Cake className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              Relatives &amp; Ages in {selectedYear}
            </h3>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {aliveList.map((row) => (
                <button
                  key={row.person.id}
                  type="button"
                  onClick={() => onSelectPersonInTree(row.person.id)}
                  className="w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {row.person.firstName} {row.person.lastName}
                    </p>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                      b. {row.birthYear}
                      {row.person.birthPlace ? ` · ${row.person.birthPlace}` : ''}
                      {row.isDiedThisYear ? ` · passed away in ${selectedYear}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {row.isMilestone && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900">
                        <Sparkles className="w-3 h-3" />
                        {row.isBornThisYear ? 'Born' : `${row.age}th`}
                      </span>
                    )}
                    <span className="text-xs font-mono font-semibold text-zinc-700 dark:text-zinc-200 w-16 text-right">
                      {row.isBornThisYear ? 'Newborn' : `Age ${row.age}`}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3 h-fit">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Heart className="w-4 h-4 text-rose-600 dark:text-rose-400" />
              Wedding Anniversaries
            </h3>
            {anniversaries.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400 py-4">
                No recorded marriages active in {selectedYear}.
              </p>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {anniversaries.map((ann) => (
                  <button
                    key={ann.id}
                    type="button"
                    onClick={() => onSelectPersonInTree(ann.spouseAId)}
                    className="w-full py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60 px-2 -mx-2 rounded-lg transition-colors cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {ann.label}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        m. {ann.marriageYear}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-mono font-semibold shrink-0 ${
                        ann.isMilestone
                          ? 'text-rose-700 dark:text-rose-400'
                          : 'text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {ann.yearsMarried === 0 ? 'Wedding yr' : `${ann.yearsMarried} yrs`}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
