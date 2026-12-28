import React, { useMemo, useState } from 'react';
import { ArrowLeftRight, ChevronRight, Dna, GitBranch, Heart, Users } from 'lucide-react';
import { findSharedAncestorsAndDna } from '../lib/dnaRangeUtils';
import type { Person } from '../types';

interface RelationshipCalculatorViewProps {
  people: Person[];
  onSelectPersonInTree?: (personId: string) => void;
}

const MAX_BAR_CM = 3720;

export const RelationshipCalculatorView: React.FC<RelationshipCalculatorViewProps> = ({
  people,
  onSelectPersonInTree,
}) => {
  const sortedPeople = useMemo(
    () =>
      [...people].sort((a, b) =>
        `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
      ),
    [people]
  );

  const [personAId, setPersonAId] = useState<string>(() => sortedPeople[0]?.id || '');
  const [personBId, setPersonBId] = useState<string>(() => sortedPeople[1]?.id || sortedPeople[0]?.id || '');

  const effectiveAId = sortedPeople.some((p) => p.id === personAId)
    ? personAId
    : sortedPeople[0]?.id || '';
  const effectiveBId = sortedPeople.some((p) => p.id === personBId)
    ? personBId
    : sortedPeople[1]?.id || sortedPeople[0]?.id || '';

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const result = useMemo(() => {
    if (!effectiveAId || !effectiveBId) return null;
    return findSharedAncestorsAndDna(people, effectiveAId, effectiveBId);
  }, [people, effectiveAId, effectiveBId]);

  const handleSwap = () => {
    setPersonAId(effectiveBId);
    setPersonBId(effectiveAId);
  };

  if (sortedPeople.length === 0) {
    return null;
  }

  const personA = personMap.get(effectiveAId);
  const personB = personMap.get(effectiveBId);
  const dna = result?.dnaEstimate;
  const minPct = dna ? Math.min(100, (dna.minCm / MAX_BAR_CM) * 100) : 0;
  const maxPct = dna ? Math.min(100, (dna.maxCm / MAX_BAR_CM) * 100) : 0;
  const avgPct = dna ? Math.min(100, (dna.avgCm / MAX_BAR_CM) * 100) : 0;

  return (
    <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            Shared Ancestor &amp; DNA Range Calculator
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Compare any two people in your tree to see their exact relationship, common ancestor(s), and expected shared DNA (cM).
          </p>
        </div>
      </div>

      {/* Selector Row */}
      <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3 items-end">
        <div>
          <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
            Starting Person
          </label>
          <select
            value={effectiveAId}
            onChange={(e) => setPersonAId(e.target.value)}
            className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100"
          >
            {sortedPeople.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
                {p.birthDate ? ` (b. ${p.birthDate.slice(0, 4)})` : ''}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleSwap}
          title="Swap selected people"
          aria-label="Swap selected people"
          className="justify-self-center inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" />
          <span className="md:hidden">Swap</span>
        </button>

        <div>
          <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
            Compare With
          </label>
          <select
            value={effectiveBId}
            onChange={(e) => setPersonBId(e.target.value)}
            className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100"
          >
            {sortedPeople.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
                {p.birthDate ? ` (b. ${p.birthDate.slice(0, 4)})` : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Results */}
      {!result?.relationship ? (
        <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
          No family connection found yet between{' '}
          <span className="font-medium text-zinc-800 dark:text-zinc-200">
            {personA ? `${personA.firstName} ${personA.lastName}` : 'Person A'}
          </span>{' '}
          and{' '}
          <span className="font-medium text-zinc-800 dark:text-zinc-200">
            {personB ? `${personB.firstName} ${personB.lastName}` : 'Person B'}
          </span>
          . Link parent or spouse records in the tree to trace their path.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Relationship & Path */}
          <div className="lg:col-span-7 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400 font-medium">
                  Calculated Relationship
                </p>
                <p className="text-xl font-serif font-semibold text-emerald-900 dark:text-emerald-400 mt-0.5">
                  {result.relationship.label}
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300">
                {result.relationship.distance === 0
                  ? 'Same person'
                  : `${result.relationship.distance} step${result.relationship.distance === 1 ? '' : 's'}`}
              </span>
            </div>

            <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
              {result.relationship.description}
            </p>

            {/* Step-by-step path */}
            {result.relationship.pathIds.length > 1 && (
              <div className="pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-2">
                  Connection Path
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {result.relationship.pathIds.map((pid, idx) => {
                    const p = personMap.get(pid);
                    const edge = result.relationship?.pathEdges[idx];
                    return (
                      <React.Fragment key={`${pid}-${idx}`}>
                        <button
                          type="button"
                          onClick={() => onSelectPersonInTree?.(pid)}
                          className={`px-2 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                            idx === 0 || idx === result.relationship!.pathIds.length - 1
                              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                              : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 hover:border-emerald-400'
                          }`}
                        >
                          {p ? `${p.firstName} ${p.lastName}` : 'Relative'}
                        </button>
                        {edge && (
                          <span className="inline-flex items-center text-[10px] text-zinc-400">
                            {edge.kind === 'spouse' ? (
                              <Heart className="w-3 h-3 text-rose-500 mx-0.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                          </span>
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Common Ancestor(s) */}
            {result.sharedAncestors && result.sharedAncestors.upDepth > 0 && result.sharedAncestors.downDepth > 0 && (
              <div className="pt-2 border-t border-zinc-200/80 dark:border-zinc-800">
                <p className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mb-1.5 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5" />
                  Most Recent Common Ancestor{result.sharedAncestors.ancestors.length > 1 ? 's' : ''}
                  {result.sharedAncestors.isCouple ? ' (Couple)' : ''}
                </p>
                <div className="flex flex-wrap gap-2">
                  {result.sharedAncestors.ancestors.map((anc) => (
                    <button
                      key={anc.id}
                      type="button"
                      onClick={() => onSelectPersonInTree?.(anc.id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-medium text-amber-900 dark:text-amber-200 hover:border-amber-400 cursor-pointer"
                    >
                      {anc.firstName} {anc.lastName}
                      {anc.birthDate && (
                        <span className="font-mono text-[10px] opacity-75">
                          ({anc.birthDate.slice(0, 4)})
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Expected Shared DNA Card */}
          <div className="lg:col-span-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-1">
              <p className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400 font-medium flex items-center gap-1.5">
                <Dna className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                Typical Shared DNA
              </p>
              {dna?.isBiological ? (
                <>
                  <div className="flex items-baseline gap-2.5">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                      {dna.avgCm.toLocaleString()} cM
                    </span>
                    <span className="text-xs font-mono text-emerald-800 dark:text-emerald-400">
                      ~{dna.pctShared} shared
                    </span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    Expected range:{' '}
                    <span className="font-mono font-medium text-zinc-900 dark:text-zinc-200">
                      {dna.minCm.toLocaleString()} – {dna.maxCm.toLocaleString()} cM
                    </span>
                  </p>
                </>
              ) : (
                <>
                  <span className="text-2xl font-mono font-semibold text-zinc-700 dark:text-zinc-300">
                    0 cM
                  </span>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    {dna?.label || 'Not biologically related in this tree.'}
                  </p>
                </>
              )}
            </div>

            {dna?.isBiological && (
              <div className="space-y-1.5">
                <div className="relative h-3 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  {result.sharedAncestors?.upDepth === 0 &&
                  result.sharedAncestors?.downDepth === 0 ? (
                    <div className="absolute inset-0 bg-emerald-800 dark:bg-emerald-500 rounded-full" />
                  ) : (
                    <>
                      <div
                        style={{
                          left: `${minPct}%`,
                          width: `${Math.max(2, maxPct - minPct)}%`,
                        }}
                        className="absolute top-0 bottom-0 rounded-full bg-emerald-700/35 dark:bg-emerald-400/35"
                      />
                      <div
                        style={{ left: `calc(${avgPct}% - 2px)` }}
                        title={`Average: ${dna.avgCm} cM`}
                        className="absolute top-0 bottom-0 w-1 rounded-full bg-emerald-900 dark:bg-emerald-400"
                      />
                    </>
                  )}
                </div>
                <div className="flex justify-between text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
                  <span>0 cM</span>
                  <span>1,750 cM (25%)</span>
                  <span>3,487 cM (50%)</span>
                </div>
              </div>
            )}

            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
              Based on standard autosomal averages. Actual shared centimorgans vary with random recombination and endogamy.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
