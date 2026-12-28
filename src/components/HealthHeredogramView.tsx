import React, { useMemo, useState } from 'react';
import { HeartPulse, Search } from 'lucide-react';
import type { HealthTrait, Person } from '../types';

interface HealthHeredogramViewProps {
  people: Person[];
  healthTraits: HealthTrait[];
  onSelectPersonInTree: (personId: string) => void;
}

export const HealthHeredogramView: React.FC<HealthHeredogramViewProps> = ({
  people,
  healthTraits,
  onSelectPersonInTree,
}) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: healthTraits.length };
    healthTraits.forEach((t) => {
      counts[t.category] = (counts[t.category] || 0) + 1;
    });
    return counts;
  }, [healthTraits]);

  const groupedTraits = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = healthTraits.filter((t) => {
      if (selectedCategory !== 'all' && t.category !== selectedCategory) return false;
      if (!q) return true;
      const p = personMap.get(t.personId);
      const pName = p ? `${p.firstName} ${p.lastName}` : '';
      return [t.title, t.details, t.ageOfOnset, pName]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });

    const map = new Map<string, Array<{ trait: HealthTrait; person: Person }>>();
    filtered.forEach((t) => {
      const p = personMap.get(t.personId);
      if (!p) return;
      const key = t.title.trim().toLowerCase();
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push({ trait: t, person: p });
    });

    return Array.from(map.entries())
      .map(([titleKey, list]) => ({
        title: list[0].trait.title,
        category: list[0].trait.category,
        inherited: list.some((item) => item.trait.inherited),
        count: list.length,
        items: list,
      }))
      .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  }, [healthTraits, selectedCategory, query, personMap]);

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <HeartPulse className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              Family Medical &amp; Longevity Heredogram
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Analyze hereditary conditions, blood types, longevity patterns, and recurring health traits across branches.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search conditions..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              <option value="all">All categories ({categoryCounts.all || 0})</option>
              <option value="condition">Conditions ({categoryCounts.condition || 0})</option>
              <option value="allergy">Allergies ({categoryCounts.allergy || 0})</option>
              <option value="trait">Traits ({categoryCounts.trait || 0})</option>
              <option value="blood_type">Blood Type ({categoryCounts.blood_type || 0})</option>
              <option value="longevity">Longevity ({categoryCounts.longevity || 0})</option>
            </select>
          </div>
        </div>
      </div>

      {groupedTraits.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <HeartPulse className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No health traits logged yet. Record conditions, blood types, or longevity notes on relative profiles.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {groupedTraits.map((group) => (
            <article
              key={group.title}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-medium px-2 py-0.5 rounded border uppercase tracking-wide bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700">
                      {group.category}
                    </span>
                    {group.inherited && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded border bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900">
                        Inherited
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-serif font-semibold text-zinc-900 dark:text-zinc-100 mt-1">
                    {group.title}
                  </h3>
                </div>
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                  {group.count}
                </span>
              </div>

              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {group.items.map(({ trait, person }) => (
                  <button
                    key={trait.id}
                    type="button"
                    onClick={() => onSelectPersonInTree(person.id)}
                    className="w-full py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60 px-2 -mx-2 rounded-md transition-colors cursor-pointer flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {person.firstName} {person.lastName}
                      </p>
                      {trait.details && (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                          {trait.details}
                        </p>
                      )}
                    </div>
                    {trait.ageOfOnset && (
                      <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                        Onset: {trait.ageOfOnset}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
