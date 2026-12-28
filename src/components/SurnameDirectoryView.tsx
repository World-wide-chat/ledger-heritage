import React, { useMemo, useState } from 'react';
import { BookA, MapPin, Search, Sparkles, UserRound } from 'lucide-react';
import type { DeepSearchPreset } from '../lib/deepSearch';
import type { Person } from '../types';

interface SurnameDirectoryViewProps {
  people: Person[];
  onSelectPersonInTree: (personId: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

function extractYear(str?: string): number | null {
  if (!str) return null;
  const m = str.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

interface SurnameGroup {
  surname: string;
  people: Person[];
  earliestYear: number | null;
  latestYear: number | null;
  places: string[];
  maidenCount: number;
}

export const SurnameDirectoryView: React.FC<SurnameDirectoryViewProps> = ({
  people,
  onSelectPersonInTree,
  onOpenDeepSearch,
}) => {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'count' | 'alpha' | 'earliest'>('count');
  const [selectedSurname, setSelectedSurname] = useState<string | null>(null);

  const groups = useMemo<SurnameGroup[]>(() => {
    const map = new Map<
      string,
      { display: string; members: Map<string, Person>; maidenIds: Set<string>; places: Set<string> }
    >();

    const register = (raw: string, p: Person, isMaiden: boolean) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          display: cleaned,
          members: new Map(),
          maidenIds: new Set(),
          places: new Set(),
        });
      }
      const entry = map.get(key)!;
      entry.members.set(p.id, p);
      if (isMaiden) entry.maidenIds.add(p.id);
      if (p.birthPlace?.trim()) entry.places.add(p.birthPlace.trim());
    };

    people.forEach((p) => {
      if (p.lastName) register(p.lastName, p, false);
      if (p.maidenName && p.maidenName.trim().toLowerCase() !== p.lastName.trim().toLowerCase()) {
        register(p.maidenName, p, true);
      }
    });

    const list: SurnameGroup[] = [];
    map.forEach((entry) => {
      const memberList = Array.from(entry.members.values()).sort(
        (a, b) => (extractYear(a.birthDate) ?? 9999) - (extractYear(b.birthDate) ?? 9999)
      );
      const years = memberList
        .map((p) => extractYear(p.birthDate))
        .filter((y): y is number => y !== null);
      list.push({
        surname: entry.display,
        people: memberList,
        earliestYear: years.length ? Math.min(...years) : null,
        latestYear: years.length ? Math.max(...years) : null,
        places: Array.from(entry.places).slice(0, 6),
        maidenCount: entry.maidenIds.size,
      });
    });

    return list;
  }, [people]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = groups.filter(
      (g) =>
        !q ||
        g.surname.toLowerCase().includes(q) ||
        g.places.some((pl) => pl.toLowerCase().includes(q))
    );
    return [...list].sort((a, b) => {
      if (sortBy === 'alpha') return a.surname.localeCompare(b.surname);
      if (sortBy === 'earliest') {
        return (a.earliestYear ?? 9999) - (b.earliestYear ?? 9999) || a.surname.localeCompare(b.surname);
      }
      return b.people.length - a.people.length || a.surname.localeCompare(b.surname);
    });
  }, [groups, search, sortBy]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
        <div>
          <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <BookA className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Surname &amp; Name Origin Directory
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            {groups.length} distinct family surnames across {people.length} recorded members (includes maiden names).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search surname or place..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'count' | 'alpha' | 'earliest')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="count">Most Members</option>
            <option value="alpha">A – Z</option>
            <option value="earliest">Earliest Year</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-12 text-center text-sm text-zinc-500 dark:text-zinc-400">
          No surnames match your search yet.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((group) => {
            const isExpanded = selectedSurname === group.surname;
            const maxVisible = isExpanded ? group.people.length : 5;
            return (
              <div
                key={group.surname}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-3 flex flex-col"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-serif font-semibold text-zinc-900 dark:text-zinc-100">
                      {group.surname}
                    </h3>
                    <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      {group.earliestYear
                        ? `${group.earliestYear}${
                            group.latestYear && group.latestYear !== group.earliestYear
                              ? ` – ${group.latestYear}`
                              : ''
                          }`
                        : 'Dates unrecorded'}
                      {group.maidenCount > 0 ? ` · ${group.maidenCount} maiden` : ''}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 text-xs font-mono font-semibold rounded-md bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    {group.people.length}
                  </span>
                </div>

                {group.places.length > 0 && (
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-zinc-400" />
                    <span className="line-clamp-2">{group.places.join(' · ')}</span>
                  </p>
                )}

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {group.people.slice(0, maxVisible).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onSelectPersonInTree(p.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-emerald-500 cursor-pointer"
                    >
                      <UserRound className="w-3 h-3 text-emerald-800 dark:text-emerald-400" />
                      {p.firstName} {p.lastName}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 mt-auto">
                  {group.people.length > 5 ? (
                    <button
                      type="button"
                      onClick={() => setSelectedSurname(isExpanded ? null : group.surname)}
                      className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {isExpanded ? 'Show fewer' : `Show all ${group.people.length} relatives`}
                    </button>
                  ) : (
                    <span />
                  )}
                  {onOpenDeepSearch && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenDeepSearch({
                          title: `Surname Deep Search: ${group.surname}`,
                          query: `${group.surname} surname origin genealogy ${group.places[0] || ''}`.trim(),
                          lastName: group.surname,
                          birthPlace: group.places[0] || '',
                          category: 'surname',
                          deepMode: true,
                          autoRun: true,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3" />
                      Deep Search
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
