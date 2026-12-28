import React, { useMemo } from 'react';
import { BarChart3, Briefcase, Globe2, Users } from 'lucide-react';
import { computeTreeAnalytics } from '../lib/analyticsUtils';
import type { Citation, Marriage, Person } from '../types';

interface AnalyticsViewProps {
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  people,
  marriages,
  citations,
}) => {
  const report = useMemo(
    () => computeTreeAnalytics(people, marriages, citations),
    [people, marriages, citations]
  );

  const maxDecadeCount = Math.max(1, ...report.birthsByDecade.map((d) => d.count));
  const maxGenLifespan = Math.max(85, ...report.lifespanByGeneration.map((g) => g.avgLifespan));
  const maxSurnameCount = Math.max(1, ...report.topSurnames.map((s) => s.count));
  const maxOccCount = Math.max(1, ...report.topOccupations.map((o) => o.count));
  const maxOriginCount = Math.max(1, ...report.topOrigins.map((o) => o.count));

  if (people.length === 0) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
        <BarChart3 className="w-9 h-9 text-zinc-400 mx-auto" />
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          Add family members to explore lifespan trends, surnames, occupations, and geographic origins.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Family Members</p>
          <p className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-1 tabular-nums">
            {report.totalMembers}
          </p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
            {report.livingCount} living · {report.deceasedCount} historical
          </p>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Average Lifespan</p>
          <p className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-1 tabular-nums">
            {report.avgLifespanOverall !== null ? `${report.avgLifespanOverall} yrs` : '—'}
          </p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
            Across dated historical ancestors
          </p>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Recorded Unions</p>
          <p className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-1 tabular-nums">
            {report.totalMarriages}
          </p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
            Marriages &amp; partnerships
          </p>
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">Source Coverage</p>
          <p className="text-3xl font-serif font-medium text-emerald-800 dark:text-emerald-400 mt-1 tabular-nums">
            {report.sourcedPercent}%
          </p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
            Profiles with ≥ 1 citation
          </p>
        </div>
      </div>

      {/* Primary Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Lifespan by Generation */}
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 space-y-4">
          <div>
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Average Lifespan by Generation
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Compares recorded years lived across generational cohorts.
            </p>
          </div>
          <div className="space-y-3 pt-1">
            {report.lifespanByGeneration.map((g) => (
              <div key={g.gen} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-zinc-800 dark:text-zinc-200">
                    {g.label}{' '}
                    <span className="text-zinc-400 font-normal">
                      ({g.memberCount} member{g.memberCount === 1 ? '' : 's'})
                    </span>
                  </span>
                  <span className="font-mono tabular-nums text-zinc-600 dark:text-zinc-300">
                    {g.sampleCount > 0 ? `${g.avgLifespan} yrs (n=${g.sampleCount})` : 'No dated spans'}
                  </span>
                </div>
                <div className="h-3 rounded-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-800 dark:bg-emerald-500 transition-all duration-300"
                    style={{
                      width: g.sampleCount > 0 ? `${Math.max(4, (g.avgLifespan / maxGenLifespan) * 100)}%` : '0%',
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Births by Decade */}
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 space-y-4">
          <div>
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Births Across Decades
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Distribution of recorded birth years in your lineage.
            </p>
          </div>
          {report.birthsByDecade.length === 0 ? (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 py-8 text-center">
              Add birth years to profiles to chart generational growth.
            </p>
          ) : (
            <div className="flex items-end gap-2 h-44 pt-4">
              {report.birthsByDecade.map((d) => (
                <div key={d.decade} className="flex-1 flex flex-col items-center justify-end h-full min-w-[28px]">
                  <span className="text-[10px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mb-1">
                    {d.count}
                  </span>
                  <div
                    className="w-full max-w-[36px] rounded-t-md bg-amber-600/85 dark:bg-amber-500/80 transition-all duration-300"
                    style={{ height: `${Math.max(10, (d.count / maxDecadeCount) * 100)}%` }}
                    title={`${d.label}: ${d.count} birth${d.count === 1 ? '' : 's'}`}
                  />
                  <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 mt-1.5 -rotate-45 origin-top-left translate-x-2 whitespace-nowrap">
                    {d.label}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Breakdown Cards: Surnames, Occupations, Geographic Origins */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <div className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
            <Users className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            <h3 className="text-sm font-semibold">Most Common Surnames</h3>
          </div>
          {report.topSurnames.length === 0 ? (
            <p className="text-xs text-zinc-500">No surnames recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {report.topSurnames.map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-800 dark:text-zinc-200 truncate">{item.label}</span>
                    <span className="font-mono tabular-nums text-zinc-500">{item.count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-800 dark:bg-emerald-500"
                      style={{ width: `${(item.count / maxSurnameCount) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <div className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
            <Briefcase className="w-4 h-4 text-amber-700 dark:text-amber-400" />
            <h3 className="text-sm font-semibold">Common Occupations</h3>
          </div>
          {report.topOccupations.length === 0 ? (
            <p className="text-xs text-zinc-500">Add occupations to profiles to see trends.</p>
          ) : (
            <div className="space-y-2.5">
              {report.topOccupations.map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-800 dark:text-zinc-200 truncate">{item.label}</span>
                    <span className="font-mono tabular-nums text-zinc-500">{item.count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-amber-600 dark:bg-amber-400"
                      style={{ width: `${(item.count / maxOccCount) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
          <div className="flex items-center gap-2 text-zinc-800 dark:text-zinc-200">
            <Globe2 className="w-4 h-4 text-sky-700 dark:text-sky-400" />
            <h3 className="text-sm font-semibold">Geographic Origins</h3>
          </div>
          {report.topOrigins.length === 0 ? (
            <p className="text-xs text-zinc-500">Add birth places to see geographic roots.</p>
          ) : (
            <div className="space-y-2.5">
              {report.topOrigins.map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="text-zinc-800 dark:text-zinc-200 truncate">{item.label}</span>
                    <span className="font-mono tabular-nums text-zinc-500">{item.count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-sky-700 dark:bg-sky-400"
                      style={{ width: `${(item.count / maxOriginCount) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
