import React, { useMemo } from 'react';
import { Award, BarChart3, Cake, Globe, Heart, Shield, Users } from 'lucide-react';
import type { Citation, Marriage, Person } from '../types';

interface TreeStatsDashboardProps {
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  onSelectPersonInTree: (personId: string) => void;
}

function parseYear(raw?: string): number | null {
  const m = raw?.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

export const TreeStatsDashboard: React.FC<TreeStatsDashboardProps> = ({
  people,
  marriages,
  citations,
  onSelectPersonInTree,
}) => {
  const stats = useMemo(() => {
    const total = people.length;
    const living = people.filter((p) => p.isLiving).length;
    const deceased = total - living;
    const males = people.filter((p) => p.gender === 'male').length;
    const females = people.filter((p) => p.gender === 'female').length;

    let totalLifespan = 0;
    let lifespanCount = 0;
    let oldest = null as Person | null;
    let maxAge = -1;

    people.forEach((p) => {
      const by = parseYear(p.birthDate);
      const dy = parseYear(p.deathDate);
      if (by !== null && dy !== null && dy >= by) {
        const age = dy - by;
        totalLifespan += age;
        lifespanCount += 1;
        if (age > maxAge) {
          maxAge = age;
          oldest = p;
        }
      }
    });

    const avgLifespan = lifespanCount > 0 ? Math.round(totalLifespan / lifespanCount) : 0;

    const birthplaceCounts = new Map<string, number>();
    people.forEach((p) => {
      const bp = p.birthPlace?.trim();
      if (bp) birthplaceCounts.set(bp, (birthplaceCounts.get(bp) || 0) + 1);
    });
    const topLocations = Array.from(birthplaceCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    const surnameCounts = new Map<string, number>();
    people.forEach((p) => {
      const ln = p.lastName?.trim();
      if (ln) surnameCounts.set(ln, (surnameCounts.get(ln) || 0) + 1);
    });
    const topSurnames = Array.from(surnameCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    return {
      total,
      living,
      deceased,
      males,
      females,
      avgLifespan,
      oldest,
      maxAge,
      topLocations,
      topSurnames,
    };
  }, [people]);

  return (
    <div className="space-y-6">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
        <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
          Family Tree Vital Statistics &amp; Demographics
        </h2>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
          Comprehensive quantitative overview of your family tree composition, longevity, surnames, and geographic origins.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
            Total People
          </p>
          <p className="text-2xl font-serif font-semibold text-zinc-900 dark:text-zinc-100">
            {stats.total}
          </p>
          <p className="text-[11px] text-zinc-500">
            {stats.living} living · {stats.deceased} deceased
          </p>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Heart className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
            Marriages &amp; Couples
          </p>
          <p className="text-2xl font-serif font-semibold text-zinc-900 dark:text-zinc-100">
            {marriages.length}
          </p>
          <p className="text-[11px] text-zinc-500">{stats.males} males · {stats.females} females</p>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Cake className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Average Lifespan
          </p>
          <p className="text-2xl font-serif font-semibold text-zinc-900 dark:text-zinc-100">
            {stats.avgLifespan > 0 ? `${stats.avgLifespan} yrs` : 'N/A'}
          </p>
          <p className="text-[11px] text-zinc-500">Based on recorded death dates</p>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-1">
          <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            Source Citations
          </p>
          <p className="text-2xl font-serif font-semibold text-zinc-900 dark:text-zinc-100">
            {citations.length}
          </p>
          <p className="text-[11px] text-zinc-500">Documentary proofs attached</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Top Family Surnames</h3>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {stats.topSurnames.length === 0 ? (
              <p className="text-xs text-zinc-500 py-3">No surnames recorded yet.</p>
            ) : (
              stats.topSurnames.map(([name, count]) => (
                <div key={name} className="py-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{name}</span>
                  <span className="font-mono text-zinc-500">{count} people</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Common Birthplaces</h3>
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {stats.topLocations.length === 0 ? (
              <p className="text-xs text-zinc-500 py-3">No birthplaces recorded yet.</p>
            ) : (
              stats.topLocations.map(([loc, count]) => (
                <div key={loc} className="py-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate pr-2">
                    {loc}
                  </span>
                  <span className="font-mono text-zinc-500 shrink-0">{count}</span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Longevity Record</h3>
          {stats.oldest ? (
            <div className="space-y-2 pt-2">
              <button
                type="button"
                onClick={() => onSelectPersonInTree(stats.oldest!.id)}
                className="text-left w-full group cursor-pointer"
              >
                <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 group-hover:underline">
                  {stats.oldest.firstName} {stats.oldest.lastName}
                </p>
                <p className="text-xs font-mono text-emerald-800 dark:text-emerald-400 mt-0.5">
                  Lived to age {stats.maxAge} ({stats.oldest.birthDate?.slice(0, 4) || '?'} – {stats.oldest.deathDate?.slice(0, 4) || '?'})
                </p>
              </button>
              {stats.oldest.birthPlace && (
                <p className="text-xs text-zinc-500 flex items-center gap-1">
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  {stats.oldest.birthPlace}
                </p>
              )}
            </div>
          ) : (
            <p className="text-xs text-zinc-500 py-3">Add birth and death dates to calculate longevity records.</p>
          )}
        </div>
      </div>
    </div>
  );
};
