import React, { useMemo, useState } from 'react';
import { Award, Search, Users } from 'lucide-react';
import type { Person } from '../types';

interface NamesakeTrackerViewProps {
  people: Person[];
  onSelectPersonInTree: (personId: string) => void;
}

interface NameEntry {
  name: string;
  count: number;
  firstCount: number;
  middleCount: number;
  members: Array<{ person: Person; role: 'first' | 'middle'; year: string }>;
}

function parseYear(raw?: string): string {
  const m = raw?.match(/\b(1[5-9][0-9]{2}|20[0-9]{2})\b/);
  return m ? m[1] : '';
}

function splitGivenNames(firstName: string): { primary: string; middles: string[] } {
  const parts = firstName
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[^a-zA-Z'-]/g, ''))
    .filter((p) => p.length >= 2);
  return {
    primary: parts[0] || '',
    middles: parts.slice(1),
  };
}

export const NamesakeTrackerView: React.FC<NamesakeTrackerViewProps> = ({
  people,
  onSelectPersonInTree,
}) => {
  const [query, setQuery] = useState('');
  const [onlyShared, setOnlyShared] = useState(false);

  const { entries, namesakePairs } = useMemo(() => {
    const map = new Map<string, NameEntry>();
    const personMap = new Map(people.map((p) => [p.id, p]));

    const add = (raw: string, person: Person, role: 'first' | 'middle') => {
      const key = raw.toLowerCase();
      if (!key) return;
      const pretty = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          name: pretty,
          count: 0,
          firstCount: 0,
          middleCount: 0,
          members: [],
        });
      }
      const entry = map.get(key)!;
      if (entry.members.some((m) => m.person.id === person.id)) return;
      entry.count += 1;
      if (role === 'first') entry.firstCount += 1;
      else entry.middleCount += 1;
      entry.members.push({ person, role, year: parseYear(person.birthDate) });
    };

    people.forEach((p) => {
      const { primary, middles } = splitGivenNames(p.firstName);
      if (primary) add(primary, p, 'first');
      middles.forEach((mid) => add(mid, p, 'middle'));
    });

    const sortedEntries = Array.from(map.values())
      .map((e) => ({
        ...e,
        members: e.members.sort((a, b) => (a.year || '9999').localeCompare(b.year || '9999')),
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    // Detect likely parent/grandparent -> descendant namesakes
    const pairs: Array<{ child: Person; ancestor: Person; relation: string; sharedName: string }> = [];
    const seenPair = new Set<string>();

    people.forEach((child) => {
      const childTokens = splitGivenNames(child.firstName);
      const childNames = new Set(
        [childTokens.primary, ...childTokens.middles].filter(Boolean).map((n) => n.toLowerCase())
      );
      if (childNames.size === 0) return;

      const checkAncestor = (ancId: string, relation: string) => {
        const anc = personMap.get(ancId);
        if (!anc || anc.id === child.id) return;
        const ancPrimary = splitGivenNames(anc.firstName).primary.toLowerCase();
        if (!ancPrimary || !childNames.has(ancPrimary)) return;
        const pairKey = `${child.id}:${anc.id}`;
        if (seenPair.has(pairKey)) return;
        seenPair.add(pairKey);
        pairs.push({
          child,
          ancestor: anc,
          relation,
          sharedName: ancPrimary.charAt(0).toUpperCase() + ancPrimary.slice(1),
        });
      };

      (child.parentIds || []).forEach((pid) => {
        checkAncestor(pid, 'Parent');
        const parent = personMap.get(pid);
        (parent?.parentIds || []).forEach((gpid) => checkAncestor(gpid, 'Grandparent'));
      });
    });

    return { entries: sortedEntries, namesakePairs: pairs };
  }, [people]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries
      .filter((e) => (onlyShared ? e.count >= 2 : true))
      .filter((e) => (!q ? true : e.name.toLowerCase().includes(q)));
  }, [entries, onlyShared, query]);

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Award className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            First-Name &amp; Namesake Tracker
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            See recurring given and middle names, and spot parents or grandparents whose names were passed down.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search given names..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer px-2 py-1">
            <input
              type="checkbox"
              checked={onlyShared}
              onChange={(e) => setOnlyShared(e.target.checked)}
              className="rounded border-zinc-300 text-emerald-900"
            />
            Shared names only (2+)
          </label>
        </div>
      </div>

      {namesakePairs.length > 0 && (
        <div className="border border-emerald-200 dark:border-emerald-900/60 rounded-xl bg-emerald-50/40 dark:bg-emerald-950/20 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-emerald-950 dark:text-emerald-200 flex items-center gap-1.5">
            <Users className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            Likely Family Namesakes ({namesakePairs.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {namesakePairs.map((pair) => (
              <div
                key={`${pair.child.id}-${pair.ancestor.id}`}
                className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-white dark:bg-[#121821] p-3 text-xs space-y-1"
              >
                <p className="font-semibold text-emerald-900 dark:text-emerald-300">
                  “{pair.sharedName}”
                </p>
                <p className="text-zinc-700 dark:text-zinc-300">
                  <button
                    type="button"
                    onClick={() => onSelectPersonInTree(pair.child.id)}
                    className="font-medium hover:underline cursor-pointer"
                  >
                    {pair.child.firstName} {pair.child.lastName}
                  </button>{' '}
                  ← {pair.relation}:{' '}
                  <button
                    type="button"
                    onClick={() => onSelectPersonInTree(pair.ancestor.id)}
                    className="font-medium hover:underline cursor-pointer"
                  >
                    {pair.ancestor.firstName} {pair.ancestor.lastName}
                  </button>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Award className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No matching given names found. Include middle names on profiles to uncover more hand-down traditions.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((entry) => (
            <article
              key={entry.name}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-serif font-semibold text-zinc-900 dark:text-zinc-100">
                    {entry.name}
                  </h3>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {entry.firstCount} first · {entry.middleCount} middle
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                  {entry.count}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {entry.members.map(({ person, role, year }) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => onSelectPersonInTree(person.id)}
                    className="text-[11px] px-2 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-emerald-700 dark:hover:border-emerald-500 cursor-pointer"
                  >
                    {person.firstName} {person.lastName}
                    {year ? ` (${year})` : ''}
                    {role === 'middle' ? ' · mid' : ''}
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
