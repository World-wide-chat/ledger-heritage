import React, { useMemo, useRef, useState } from 'react';
import { Download, FileDown, ListOrdered, Plus, Printer } from 'lucide-react';
import { exportPedigreePdf } from '../lib/profilePdf';
import {
  buildDescendantRegister,
  exportDescendantRegisterPdf,
} from '../lib/descendantPdf';
import type { Marriage, Person, Photo } from '../types';

interface ChartViewsProps {
  mode: 'pedigree' | 'fan' | 'descendant';
  treeTitle?: string;
  people: Person[];
  marriages?: Marriage[];
  photos?: Photo[];
  rootPersonId: string | null;
  canEdit: boolean;
  onSelectRoot: (personId: string) => void;
  onOpenProfile: (personId: string) => void;
  onQuickAddParent: (childPerson: Person) => void;
  onQuickAddChild?: (parentPerson: Person) => void;
}

interface AncestorSlot {
  slotIndex: number; // 1 = root, 2/3 = parents, 4..7 = grandparents, etc.
  gen: number; // 0..4
  posInGen: number; // 0 .. 2^gen - 1
  person: Person | null;
  childPerson: Person | null;
}

function buildAncestorSlots(
  people: Person[],
  rootId: string | null,
  maxGen = 4
): AncestorSlot[] {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const root = (rootId && personMap.get(rootId)) || people[0] || null;
  const totalSlots = Math.pow(2, maxGen + 1) - 1;
  const slots: AncestorSlot[] = [];

  const bySlot = new Map<number, Person | null>();
  bySlot.set(1, root);

  for (let gen = 0; gen <= maxGen; gen++) {
    const start = Math.pow(2, gen);
    const count = Math.pow(2, gen);
    for (let pos = 0; pos < count; pos++) {
      const slotIndex = start + pos;
      if (slotIndex > totalSlots) break;
      const person = bySlot.get(slotIndex) || null;
      const childIndex = slotIndex > 1 ? Math.floor(slotIndex / 2) : 0;
      const childPerson = childIndex > 0 ? bySlot.get(childIndex) || null : null;

      slots.push({ slotIndex, gen, posInGen: pos, person, childPerson });

      if (gen < maxGen) {
        const parents = person
          ? person.parentIds
              .map((pid) => personMap.get(pid))
              .filter((p): p is Person => Boolean(p))
          : [];
        bySlot.set(slotIndex * 2, parents[0] || null);
        bySlot.set(slotIndex * 2 + 1, parents[1] || null);
      }
    }
  }

  return slots;
}

function lifeYears(p: Person): string {
  const b = p.birthDate?.slice(0, 4) || '?';
  const d = p.isLiving ? 'Living' : p.deathDate?.slice(0, 4) || '?';
  return `${b} – ${d}`;
}

export const ChartViews: React.FC<ChartViewsProps> = ({
  mode,
  treeTitle = 'Heritage Ledger Family Tree',
  people,
  marriages = [],
  photos = [],
  rootPersonId,
  canEdit,
  onSelectRoot,
  onOpenProfile,
  onQuickAddParent,
  onQuickAddChild,
}) => {
  const resolveAvatar = (p: Person): string | null => {
    if (p.avatarPhotoId) {
      const ph = photos.find((item) => item.id === p.avatarPhotoId);
      if (ph?.imageData) return ph.imageData;
    }
    if (p.avatarUrl) return p.avatarUrl;
    const tagged = photos.find((item) => item.imageData && item.taggedPersonIds.includes(p.id));
    return tagged?.imageData || null;
  };

  const renderAvatar = (p: Person, sizeClass = 'w-9 h-9', textClass = 'text-[11px]') => {
    const src = resolveAvatar(p);
    const initials = `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`.toUpperCase() || '?';
    if (src) {
      return (
        <img
          src={src}
          alt={`${p.firstName} ${p.lastName}`}
          referrerPolicy="no-referrer"
          className={`${sizeClass} rounded-md object-cover shrink-0 border border-zinc-200 dark:border-zinc-700`}
        />
      );
    }
    return (
      <div
        className={`${sizeClass} rounded-md shrink-0 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center ${textClass} font-semibold text-zinc-600 dark:text-zinc-300`}
      >
        {initials}
      </div>
    );
  };

  const fanSvgRef = useRef<SVGSVGElement | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<AncestorSlot | null>(null);
  const [showAhnentafel, setShowAhnentafel] = useState(false);
  const [showRegister, setShowRegister] = useState(false);

  const slots = useMemo(
    () => buildAncestorSlots(people, rootPersonId, mode === 'pedigree' ? 3 : 4),
    [people, rootPersonId, mode]
  );

  const rootPerson = slots[0]?.person || null;

  const handleDownloadFanSvg = () => {
    const svg = fanSvgRef.current;
    if (!svg) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svg);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const name = rootPerson
      ? `${rootPerson.firstName}-${rootPerson.lastName}-fan-chart`.toLowerCase().replace(/[^a-z0-9-]+/g, '-')
      : 'family-fan-chart';
    a.download = `${name}.svg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (mode === 'descendant') {
    const personMap = new Map(people.map((p) => [p.id, p]));
    const activeRoot = (rootPersonId && personMap.get(rootPersonId)) || people[0] || null;
    const registerEntries = activeRoot
      ? buildDescendantRegister(activeRoot, people, marriages, 6)
      : [];

    const parseYear = (p: Person) => {
      const m = p.birthDate?.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
      return m ? parseInt(m[1], 10) : 9999;
    };

    const getSpouses = (p: Person): Person[] => {
      const ids = Array.from(
        new Set([
          ...p.spouseIds,
          ...people.filter((other) => other.spouseIds.includes(p.id)).map((other) => other.id),
          ...marriages
            .filter((m) => m.spouseAId === p.id || m.spouseBId === p.id)
            .map((m) => (m.spouseAId === p.id ? m.spouseBId : m.spouseAId)),
        ])
      ).filter((id) => id !== p.id);
      return ids.map((id) => personMap.get(id)).filter((x): x is Person => Boolean(x));
    };

    const renderBranch = (p: Person, depth: number, visited: Set<string>): React.ReactNode => {
      if (depth > 5) return null;
      const spouses = getSpouses(p);
      const children = people
        .filter((other) => other.parentIds.includes(p.id))
        .sort((a, b) => parseYear(a) - parseYear(b));

      return (
        <div key={`${p.id}-${depth}`} className={depth > 0 ? 'pl-6 border-l border-zinc-300 dark:border-zinc-700 ml-3 mt-2' : ''}>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#141B24] px-3.5 py-2.5 shadow-xs hover:border-emerald-600 dark:hover:border-emerald-400 transition-colors">
            <button
              type="button"
              onClick={() => onOpenProfile(p.id)}
              className="text-left flex-1 min-w-[180px] flex items-center gap-2.5 cursor-pointer"
            >
              {renderAvatar(p, 'w-9 h-9', 'text-[11px]')}
              <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                  {p.firstName} {p.lastName}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {lifeYears(p)}
                </span>
                <span className="text-[10px] font-mono text-emerald-800 dark:text-emerald-400">
                  Gen {depth + 1}
                </span>
              </div>
              {spouses.length > 0 && (
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  m. {spouses.map((sp) => `${sp.firstName} ${sp.lastName}`).join(', ')}
                </p>
              )}
              </div>
            </button>
            {canEdit && onQuickAddChild && (
              <button
                type="button"
                onClick={() => onQuickAddChild(p)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-700 text-emerald-900 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
                Child
              </button>
            )}
          </div>
          {children.length > 0 && (
            <div className="mt-1">
              {children.map((child) => {
                if (visited.has(child.id)) return null;
                const nextVisited = new Set(visited);
                nextVisited.add(child.id);
                return renderBranch(child, depth + 1, nextVisited);
              })}
            </div>
          )}
        </div>
      );
    };

    const maxGen = registerEntries.reduce((acc, e) => Math.max(acc, e.generation), 1);

    return (
      <div className="flex-1 overflow-auto p-6 bg-[#F5F3EE] dark:bg-[#0D1219]">
        <div className="max-w-[1000px] mx-auto space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              <span>Descendants starting from:</span>
              <select
                value={activeRoot?.id || ''}
                onChange={(e) => onSelectRoot(e.target.value)}
                className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              >
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.firstName} {p.lastName}
                  </option>
                ))}
              </select>
              <span className="font-mono text-[11px] text-zinc-500">
                {registerEntries.length} people · {maxGen} gen
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRegister((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                  showRegister
                    ? 'border-emerald-800 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <ListOrdered className="w-3.5 h-3.5" />
                {showRegister ? 'Tree Outline' : 'Register Report'}
              </button>
              {activeRoot && (
                <button
                  type="button"
                  onClick={() =>
                    exportDescendantRegisterPdf(treeTitle, activeRoot, people, marriages)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5" />
                  Export PDF
                </button>
              )}
            </div>
          </div>

          {!activeRoot ? (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-10 text-center text-sm text-zinc-500">
              Add family members to explore descendant charts.
            </div>
          ) : showRegister ? (
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-5 space-y-4">
              {Array.from({ length: maxGen }, (_, i) => i + 1).map((genNum) => {
                const items = registerEntries.filter((e) => e.generation === genNum);
                if (items.length === 0) return null;
                return (
                  <div key={`gen_${genNum}`} className="space-y-2">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-900 dark:text-emerald-400 border-b border-zinc-200 dark:border-zinc-800 pb-1">
                      Generation {genNum} ({items.length})
                    </h4>
                    <div className="space-y-2">
                      {items.map((entry) => (
                        <div
                          key={`reg_${entry.number}`}
                          className="rounded-lg border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5 text-xs space-y-1"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenProfile(entry.person.id)}
                              className="inline-flex items-center gap-2 font-semibold text-zinc-900 dark:text-zinc-100 hover:underline cursor-pointer"
                            >
                              {renderAvatar(entry.person, 'w-7 h-7', 'text-[10px]')}
                              <span>
                                <span className="font-mono text-emerald-800 dark:text-emerald-400 mr-1.5">
                                  {entry.number}.
                                </span>
                                {entry.person.firstName} {entry.person.lastName}
                              </span>
                            </button>
                            <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400">
                              {lifeYears(entry.person)}
                            </span>
                          </div>
                          {entry.spouses.length > 0 && (
                            <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                              Spouse: {entry.spouses.map((s) => `${s.firstName} ${s.lastName}`).join(', ')}
                            </p>
                          )}
                          {entry.children.length > 0 && (
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                              Children ({entry.children.length}):{' '}
                              {entry.children.map((c) => `${c.firstName} ${c.lastName}`).join(', ')}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="py-1">
              {renderBranch(activeRoot, 0, new Set([activeRoot.id]))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'pedigree') {
    const maxGen = 3; // 4 columns: Root -> Parents -> Grandparents -> Great-Grandparents
    const colW = 220;
    const colGap = 44;
    const canvasH = 620;
    const totalW = (maxGen + 1) * colW + maxGen * colGap + 48;

    return (
      <div className="flex-1 overflow-auto p-6 flex flex-col items-center bg-[#F5F3EE] dark:bg-[#0D1219]">
        <div className="w-full max-w-[1100px] flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
            <span>Pedigree rooted on:</span>
            <select
              value={rootPerson?.id || ''}
              onChange={(e) => onSelectRoot(e.target.value)}
              className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAhnentafel((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                showAhnentafel
                  ? 'border-emerald-800 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              Ahnentafel List
            </button>
            {rootPerson && (
              <button
                type="button"
                onClick={() => exportPedigreePdf(treeTitle, rootPerson, people)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5" />
                Export PDF
              </button>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Chart
            </button>
          </div>
        </div>

        <div className="relative mx-auto" style={{ width: totalW, height: canvasH }}>
          {/* Bracket Connector Lines */}
          <svg
            width={totalW}
            height={canvasH}
            className="absolute inset-0 pointer-events-none"
          >
            {slots
              .filter((s) => s.gen > 0)
              .map((s) => {
                const count = Math.pow(2, s.gen);
                const parentCount = Math.pow(2, s.gen - 1);
                const parentPos = Math.floor(s.posInGen / 2);

                const xRight = 24 + s.gen * (colW + colGap);
                const xLeft = 24 + (s.gen - 1) * (colW + colGap) + colW;
                const xMid = (xLeft + xRight) / 2;

                const ySelf = ((s.posInGen + 0.5) / count) * canvasH;
                const yChild = ((parentPos + 0.5) / parentCount) * canvasH;

                const d = `M ${xLeft} ${yChild} L ${xMid} ${yChild} L ${xMid} ${ySelf} L ${xRight} ${ySelf}`;
                return (
                  <path
                    key={`br_${s.slotIndex}`}
                    d={d}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.5}
                    className="text-zinc-300 dark:text-zinc-700"
                  />
                );
              })}
          </svg>

          {/* Pedigree Cards */}
          {slots.map((s) => {
            const count = Math.pow(2, s.gen);
            const left = 24 + s.gen * (colW + colGap);
            const centerY = ((s.posInGen + 0.5) / count) * canvasH;
            const cardH = s.gen === 3 ? 56 : 68;
            const top = centerY - cardH / 2;

            if (!s.person) {
              return (
                <div
                  key={`empty_${s.slotIndex}`}
                  style={{ left, top, width: colW, height: cardH }}
                  className="absolute rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 bg-white/50 dark:bg-zinc-900/30 flex items-center justify-center px-3"
                >
                  {s.childPerson && canEdit ? (
                    <button
                      type="button"
                      onClick={() => onQuickAddParent(s.childPerson!)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      Add parent of {s.childPerson.firstName}
                    </button>
                  ) : (
                    <span className="text-[11px] text-zinc-400">Unknown ancestor</span>
                  )}
                </div>
              );
            }

            const p = s.person;
            return (
              <div
                key={`slot_${s.slotIndex}`}
                onClick={() => onOpenProfile(p.id)}
                style={{ left, top, width: colW, height: cardH }}
                className={`absolute rounded-lg border px-2.5 flex items-center gap-2.5 cursor-pointer transition-all bg-white dark:bg-[#141B24] ${
                  s.gen === 0
                    ? 'border-emerald-800 dark:border-emerald-400 ring-2 ring-emerald-800/15'
                    : 'border-zinc-200 dark:border-zinc-700 hover:border-emerald-700 dark:hover:border-emerald-400'
                }`}
              >
                {renderAvatar(p, s.gen === 3 ? 'w-8 h-8' : 'w-10 h-10', 'text-[10px]')}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    <span className="font-mono text-[10px] text-zinc-400 mr-1">#{s.slotIndex}</span>
                    {p.firstName} {p.lastName}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                    {lifeYears(p)}
                  </p>
                  {s.gen < 3 && p.birthPlace && (
                    <p className="text-[10px] text-zinc-400 truncate">{p.birthPlace}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {showAhnentafel && (
          <div className="w-full max-w-[1100px] mt-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-4 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
              Ahnentafel Ancestor Table (Generation 1–4)
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {slots
                .filter((s) => s.person)
                .map((s) => (
                  <button
                    key={`ah_${s.slotIndex}`}
                    type="button"
                    onClick={() => onOpenProfile(s.person!.id)}
                    className="text-left px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 text-xs flex items-center gap-2 cursor-pointer"
                  >
                    {renderAvatar(s.person!, 'w-7 h-7', 'text-[10px]')}
                    <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-400 w-7 shrink-0">
                      #{s.slotIndex}
                    </span>
                    <span className="truncate flex-1 font-medium text-zinc-900 dark:text-zinc-100">
                      {s.person!.firstName} {s.person!.lastName}
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                      {lifeYears(s.person!)}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  // FAN CHART MODE (Semicircular 5-generation SVG)
  const fanW = 920;
  const fanH = 520;
  const cx = fanW / 2;
  const cy = fanH - 46;
  const ringRadii = [0, 74, 152, 232, 314, 398];
  const genColors = [
    '#064e3b', // Gen 0 root
    '#047857', // Gen 1 parents
    '#0d9488', // Gen 2 grandparents
    '#d97706', // Gen 3 great-grandparents
    '#78716c', // Gen 4 2x great
  ];

  const wedgePath = (
    innerR: number,
    outerR: number,
    startAngle: number,
    endAngle: number
  ): string => {
    const x1 = cx + outerR * Math.cos(startAngle);
    const y1 = cy + outerR * Math.sin(startAngle);
    const x2 = cx + outerR * Math.cos(endAngle);
    const y2 = cy + outerR * Math.sin(endAngle);
    const x3 = cx + innerR * Math.cos(endAngle);
    const y3 = cy + innerR * Math.sin(endAngle);
    const x4 = cx + innerR * Math.cos(startAngle);
    const y4 = cy + innerR * Math.sin(startAngle);
    const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
    return `M ${x1} ${y1} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4} ${y4} Z`;
  };

  return (
    <div className="flex-1 overflow-auto p-6 flex flex-col items-center justify-between bg-[#F5F3EE] dark:bg-[#0D1219]">
      <div className="w-full max-w-[960px] flex flex-wrap items-center justify-between gap-3 mb-2">
        <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
          <span>Fan chart rooted on:</span>
          <select
            value={rootPerson?.id || ''}
            onChange={(e) => onSelectRoot(e.target.value)}
            className="px-2.5 py-1 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAhnentafel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
              showAhnentafel
                ? 'border-emerald-800 bg-emerald-50 text-emerald-900 dark:border-emerald-500 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5" />
            Ahnentafel List
          </button>
          {rootPerson && (
            <button
              type="button"
              onClick={() => exportPedigreePdf(treeTitle, rootPerson, people)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              Pedigree PDF
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadFanSvg}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Save SVG
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
        </div>
      </div>

      <svg
        ref={fanSvgRef}
        viewBox={`0 0 ${fanW} ${fanH}`}
        className="w-full max-w-[920px] h-auto select-none"
      >
        {slots.map((s) => {
          if (s.gen === 0) {
            const p = s.person;
            return (
              <g
                key="fan_root"
                className={p ? 'cursor-pointer' : ''}
                onMouseEnter={() => setHoveredSlot(s)}
                onMouseLeave={() => setHoveredSlot(null)}
                onClick={() => p && onOpenProfile(p.id)}
              >
                <path
                  d={`M ${cx - ringRadii[1]} ${cy} A ${ringRadii[1]} ${ringRadii[1]} 0 0 1 ${
                    cx + ringRadii[1]
                  } ${cy} Z`}
                  fill={genColors[0]}
                  stroke="#FAF9F6"
                  strokeWidth={2}
                />
                {p && (
                  <>
                    <text
                      x={cx}
                      y={cy - 30}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="600"
                    >
                      {p.firstName}
                    </text>
                    <text
                      x={cx}
                      y={cy - 14}
                      textAnchor="middle"
                      fill="#d1fae5"
                      fontSize="11"
                    >
                      {p.lastName}
                    </text>
                  </>
                )}
              </g>
            );
          }

          const count = Math.pow(2, s.gen);
          const angleSpan = Math.PI / count;
          const startAngle = -Math.PI + s.posInGen * angleSpan;
          const endAngle = startAngle + angleSpan;
          const innerR = ringRadii[s.gen];
          const outerR = ringRadii[s.gen + 1];
          const midAngle = (startAngle + endAngle) / 2;
          const midR = (innerR + outerR) / 2;
          const tx = cx + midR * Math.cos(midAngle);
          const ty = cy + midR * Math.sin(midAngle);

          const isLeft = midAngle < -Math.PI / 2;
          const deg = ((midAngle * 180) / Math.PI) + (isLeft ? 180 : 0);

          const filled = Boolean(s.person);
          const fill = filled ? genColors[s.gen] : 'rgba(161,161,170,0.18)';

          return (
            <g
              key={`fan_${s.slotIndex}`}
              className={filled || (s.childPerson && canEdit) ? 'cursor-pointer' : ''}
              onMouseEnter={() => setHoveredSlot(s)}
              onMouseLeave={() => setHoveredSlot(null)}
              onClick={() => {
                if (s.person) onOpenProfile(s.person.id);
                else if (s.childPerson && canEdit) onQuickAddParent(s.childPerson);
              }}
            >
              <path
                d={wedgePath(innerR, outerR, startAngle, endAngle)}
                fill={fill}
                fillOpacity={filled ? 0.92 - s.gen * 0.05 : 1}
                stroke="#FAF9F6"
                strokeWidth={1.6}
                className="hover:brightness-110 transition-all"
              />
              {s.person && (
                <text
                  x={tx}
                  y={ty}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="#ffffff"
                  fontSize={s.gen >= 4 ? 8.5 : s.gen === 3 ? 10 : 11.5}
                  fontWeight="600"
                  transform={`rotate(${deg} ${tx} ${ty})`}
                  className="pointer-events-none"
                >
                  {s.gen >= 4
                    ? `${s.person.firstName} ${s.person.lastName[0] || ''}`
                    : `${s.person.firstName} ${s.person.lastName}`}
                </text>
              )}
            </g>
          );
        })}
      </svg>

      {/* Hover readout */}
      <div className="h-8 flex items-center justify-center text-xs text-zinc-600 dark:text-zinc-300">
        {hoveredSlot?.person ? (
          <span>
            <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-400 mr-1.5">
              #{hoveredSlot.slotIndex}
            </span>
            <strong className="text-zinc-900 dark:text-zinc-100">
              {hoveredSlot.person.firstName} {hoveredSlot.person.lastName}
            </strong>{' '}
            · {lifeYears(hoveredSlot.person)}
            {hoveredSlot.person.birthPlace ? ` · ${hoveredSlot.person.birthPlace}` : ''}
            <span className="text-zinc-400"> (click to edit profile)</span>
          </span>
        ) : hoveredSlot?.childPerson && canEdit ? (
          <span>Empty ancestor slot (#{hoveredSlot.slotIndex}) — click to add a parent of {hoveredSlot.childPerson.firstName}</span>
        ) : (
          <span className="text-zinc-400">Hover any wedge to inspect · click to open profile</span>
        )}
      </div>

      {showAhnentafel && (
        <div className="w-full max-w-[960px] mt-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-4 space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
            Ahnentafel Ancestor Table (Generation 1–5)
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {slots
              .filter((s) => s.person)
              .map((s) => (
                <button
                  key={`fah_${s.slotIndex}`}
                  type="button"
                  onClick={() => onOpenProfile(s.person!.id)}
                  className="text-left px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 text-xs flex items-center gap-2 cursor-pointer"
                >
                  <span className="font-mono font-semibold text-emerald-800 dark:text-emerald-400 w-7 shrink-0">
                    #{s.slotIndex}
                  </span>
                  <span className="truncate flex-1 font-medium text-zinc-900 dark:text-zinc-100">
                    {s.person!.firstName} {s.person!.lastName}
                  </span>
                  <span className="font-mono text-[10px] text-zinc-400 shrink-0">
                    {lifeYears(s.person!)}
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
};
