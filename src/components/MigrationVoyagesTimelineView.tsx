import React, { useMemo, useState } from 'react';
import { Ship, Anchor, Globe, Search } from 'lucide-react';
import type { ImmigrationVoyage, Person } from '../types';

interface MigrationVoyagesTimelineViewProps {
  people: Person[];
  voyages: ImmigrationVoyage[];
  onSelectPersonInTree: (personId: string) => void;
}

function parseYear(raw?: string): number {
  const m = raw?.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : 9999;
}

export const MigrationVoyagesTimelineView: React.FC<MigrationVoyagesTimelineViewProps> = ({
  people,
  voyages,
  onSelectPersonInTree,
}) => {
  const [query, setQuery] = useState('');

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const sortedVoyages = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...voyages]
      .filter((v) => {
        if (!q) return true;
        return [v.title, v.shipOrRoute, v.departurePort, v.arrivalPort, v.departureDate, v.manifestNotes]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(q));
      })
      .sort((a, b) => parseYear(a.departureDate) - parseYear(b.departureDate) || a.title.localeCompare(b.title));
  }, [voyages, query]);

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Ship className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Immigration &amp; Voyage Migration Timeline
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Chronological log of immigrant ship crossings, passenger manifests, ports of departure, and naturalization dates.
          </p>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search voyages or ships..."
            className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
        </div>
      </div>

      {sortedVoyages.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Globe className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No immigration voyages recorded yet. Track passenger ship arrivals, ports, and naturalization papers.
          </p>
        </div>
      ) : (
        <div className="relative pl-8 border-l border-zinc-200 dark:border-zinc-800 space-y-6">
          {sortedVoyages.map((v) => (
            <article
              key={v.id}
              className="relative border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3 shadow-xs"
            >
              <div className="absolute -left-[39px] top-4 w-5 h-5 rounded-full border-2 border-emerald-800 dark:border-emerald-400 bg-white dark:bg-[#0B0F14] flex items-center justify-center">
                <Anchor className="w-2.5 h-2.5 text-emerald-800 dark:text-emerald-400" />
              </div>

              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {v.departureDate && (
                      <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900">
                        {v.departureDate}
                      </span>
                    )}
                    {v.shipOrRoute && (
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Ship: {v.shipOrRoute}
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-serif font-semibold text-zinc-900 dark:text-zinc-100">
                    {v.title}
                  </h3>
                </div>
              </div>

              {(v.departurePort || v.arrivalPort || v.naturalizationDate) && (
                <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/60 p-3 rounded-lg border border-zinc-100 dark:border-zinc-800">
                  {v.departurePort && (
                    <p>
                      <strong>Departure:</strong> {v.departurePort}
                    </p>
                  )}
                  {v.arrivalPort && (
                    <p>
                      <strong>Arrival:</strong> {v.arrivalPort}
                    </p>
                  )}
                  {v.naturalizationDate && (
                    <p>
                      <strong>Naturalized:</strong> {v.naturalizationDate}
                    </p>
                  )}
                </div>
              )}

              {v.manifestNotes && (
                <p className="text-xs text-zinc-600 dark:text-zinc-300 whitespace-pre-line">
                  {v.manifestNotes}
                </p>
              )}

              {v.linkedPersonIds.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {v.linkedPersonIds.map((pid) => {
                    const p = personMap.get(pid);
                    if (!p) return null;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() => onSelectPersonInTree(pid)}
                        className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                      >
                        {p.firstName} {p.lastName}
                      </button>
                    );
                  })}
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
