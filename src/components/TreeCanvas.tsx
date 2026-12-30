import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Compass,
  Edit3,
  FileDown,
  Focus,
  GitBranch,
  GitBranchPlus,
  Heart,
  HeartPulse,
  ListTree,
  Map as MapIcon,
  Maximize2,
  Merge,
  Network,
  Palette,
  Plus,
  Redo2,
  Route,
  Search,
  Sparkles,
  Undo2,
  UserPlus,
  Users,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { calculateRelationship } from '../lib/relationshipUtils';
import { exportPedigreePdf } from '../lib/profilePdf';
import { ChartViews } from './ChartViews';
import type { DeepSearchPreset } from '../lib/deepSearch';
import {
  getLocalWorkspacePart,
  updateTreeCanvasLocal,
  type CanvasViewMode,
  type ColorMode,
} from '../lib/workspaceState';
import type { Citation, Hint, Marriage, Person, Photo } from '../types';

interface TreeCanvasProps {
  treeId: string;
  userId?: string;
  treeTitle?: string;
  people: Person[];
  marriages: Marriage[];
  citations: Citation[];
  photos: Photo[];
  hints?: Hint[];
  selectedPersonId: string | null;
  viewMode?: CanvasViewMode;
  onViewModeChange?: (mode: CanvasViewMode) => void;
  colorMode?: ColorMode;
  onColorModeChange?: (mode: ColorMode) => void;
  canEdit: boolean;
  canUndo: boolean;
  canRedo: boolean;
  duplicateCount: number;
  healthIssueCount: number;
  parentSuggestionCount?: number;
  onUndo: () => void;
  onRedo: () => void;
  onOpenDuplicates: () => void;
  onOpenHealth: () => void;
  onOpenSuggestions?: () => void;
  onOpenMap: () => void;
  onSelectPerson: (personId: string) => void;
  onOpenProfile: (personId: string) => void;
  onQuickAddRelation: (
    anchorPerson: Person,
    relationType: 'parent' | 'spouse' | 'child' | 'sibling'
  ) => void;
  onAddStandalonePerson: () => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

interface PositionedNode {
  person: Person;
  x: number;
  y: number;
  gen: number;
}

const SURNAME_PALETTE = [
  '#047857', // emerald
  '#0369a1', // sky
  '#b45309', // amber
  '#be123c', // rose
  '#6d28d9', // violet
  '#0f766e', // teal
  '#c2410c', // orange
  '#4338ca', // indigo
];

const CARD_W = 224;
const CARD_H = 104;
const GEN_Y_GAP = 168;
const SIBLING_X_GAP = 264;

export const TreeCanvas: React.FC<TreeCanvasProps> = ({
  treeId,
  userId,
  treeTitle,
  people,
  marriages,
  citations,
  photos,
  hints = [],
  selectedPersonId,
  viewMode: controlledViewMode,
  onViewModeChange,
  colorMode: controlledColorMode,
  onColorModeChange,
  canEdit,
  canUndo,
  canRedo,
  duplicateCount,
  healthIssueCount,
  parentSuggestionCount = 0,
  onUndo,
  onRedo,
  onOpenDuplicates,
  onOpenHealth,
  onOpenSuggestions,
  onOpenMap,
  onSelectPerson,
  onOpenProfile,
  onQuickAddRelation,
  onAddStandalonePerson,
  onOpenDeepSearch,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const autoFittedTreeRef = useRef<string>('');
  const restoredCanvasKeyRef = useRef<string>('');
  const [internalViewMode, setInternalViewMode] = useState<CanvasViewMode>('tree');
  const [internalColorMode, setInternalColorMode] = useState<ColorMode>('default');
  const viewMode = controlledViewMode ?? internalViewMode;
  const colorMode = controlledColorMode ?? internalColorMode;
  const setViewMode = (mode: CanvasViewMode) => {
    setInternalViewMode(mode);
    onViewModeChange?.(mode);
  };
  const setColorMode = (mode: ColorMode) => {
    setInternalColorMode(mode);
    onColorModeChange?.(mode);
  };
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [zoom, setZoom] = useState(0.95);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragOrigin, setDragOrigin] = useState({ x: 0, y: 0 });
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  // Tools Dropdown Menu state
  const [toolsMenuSource, setToolsMenuSource] = useState<'top' | 'bottom' | null>(null);
  const toolsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!toolsMenuSource) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (toolsMenuRef.current && !toolsMenuRef.current.contains(e.target as Node)) {
        setToolsMenuSource(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [toolsMenuSource]);

  const rootPerson = useMemo(() => {
    if (selectedPersonId) {
      const p = people.find((x) => x.id === selectedPersonId);
      if (p) return p;
    }
    return people[0] || null;
  }, [people, selectedPersonId]);

  // Relationship Calculator / Path Finder state
  const [showRelFinder, setShowRelFinder] = useState(false);
  const [relFromId, setRelFromId] = useState<string>('');
  const [relToId, setRelToId] = useState<string>('');

  // Restore per-user, per-tree canvas state (or reset when switching to a fresh tree)
  useEffect(() => {
    const restoreKey = `${userId || 'anon'}:${treeId}`;
    const saved = userId ? getLocalWorkspacePart(userId, 'treeCanvasByTree')?.[treeId] : undefined;
    if (saved) {
      setCollapsedIds(new Set(saved.collapsedIds || []));
      if (typeof saved.zoom === 'number') setZoom(saved.zoom);
      if (saved.pan) setPan(saved.pan);
      if (typeof saved.zoom === 'number' && saved.pan) {
        autoFittedTreeRef.current = `${treeId}:ready`;
      } else {
        autoFittedTreeRef.current = '';
      }
      setShowRelFinder(Boolean(saved.showRelFinder));
      if (saved.relFromId) setRelFromId(saved.relFromId);
      if (saved.relToId) setRelToId(saved.relToId);
      setSearchQuery(saved.searchQuery || '');
    } else {
      setCollapsedIds(new Set());
      autoFittedTreeRef.current = '';
      setShowRelFinder(false);
      setSearchQuery('');
    }
    restoredCanvasKeyRef.current = restoreKey;
  }, [userId, treeId]);

  // Persist per-user, per-tree canvas view state (debounced)
  useEffect(() => {
    if (!userId || !treeId) return;
    if (restoredCanvasKeyRef.current !== `${userId}:${treeId}`) return;
    const timer = window.setTimeout(() => {
      updateTreeCanvasLocal(userId, treeId, {
        zoom,
        pan,
        collapsedIds: Array.from(collapsedIds),
        showRelFinder,
        relFromId,
        relToId,
        searchQuery,
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [userId, treeId, zoom, pan, collapsedIds, showRelFinder, relFromId, relToId, searchQuery]);

  // Keep relationship endpoints valid
  useEffect(() => {
    if (people.length < 2) return;
    if (!relFromId || !people.some((p) => p.id === relFromId)) {
      setRelFromId(selectedPersonId || people[0].id);
    }
    if (!relToId || !people.some((p) => p.id === relToId)) {
      const alt = people.find((p) => p.id !== (selectedPersonId || people[0].id));
      if (alt) setRelToId(alt.id);
    }
  }, [people, selectedPersonId, relFromId, relToId]);

  const relationship = useMemo(() => {
    if (!showRelFinder || !relFromId || !relToId) return null;
    return calculateRelationship(people, relFromId, relToId);
  }, [showRelFinder, relFromId, relToId, people]);

  const pathNodeSet = useMemo(
    () => new Set(relationship?.pathIds || []),
    [relationship]
  );

  const pathEdgeSet = useMemo(() => {
    const s = new Set<string>();
    (relationship?.pathEdges || []).forEach((e) => {
      s.add([e.from, e.to].sort().join('__'));
    });
    return s;
  }, [relationship]);

  // Compute children lookup, collapsed descendant hiding, and color-coding maps
  const { visiblePeople, childrenByParent, hiddenDescendantCountByNode } = useMemo(() => {
    const childrenMap = new Map<string, string[]>();
    people.forEach((p) => {
      p.parentIds.forEach((pid) => {
        const list = childrenMap.get(pid) || [];
        list.push(p.id);
        childrenMap.set(pid, list);
      });
    });

    const getAllDescendants = (startId: string): Set<string> => {
      const desc = new Set<string>();
      const stack = [...(childrenMap.get(startId) || [])];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        if (desc.has(cur)) continue;
        desc.add(cur);
        (childrenMap.get(cur) || []).forEach((cid) => stack.push(cid));
      }
      return desc;
    };

    const hidden = new Set<string>();
    const countByNode = new Map<string, number>();

    collapsedIds.forEach((cid) => {
      const desc = getAllDescendants(cid);
      countByNode.set(cid, desc.size);
      desc.forEach((d) => hidden.add(d));
    });

    // If a child has another non-collapsed, visible parent, keep it visible only when not explicitly hidden
    const visible = people.filter((p) => !hidden.has(p.id));
    return {
      visiblePeople: visible.length > 0 ? visible : people,
      childrenByParent: childrenMap,
      hiddenDescendantCountByNode: countByNode,
    };
  }, [people, collapsedIds]);

  const { surnameColorMap, surnameLegend, lineMap } = useMemo(() => {
    const counts = new Map<string, number>();
    people.forEach((p) => {
      const s = (p.lastName || '').trim();
      if (s) counts.set(s, (counts.get(s) || 0) + 1);
    });
    const topSurnames = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, SURNAME_PALETTE.length)
      .map(([name]) => name);

    const sColor = new Map<string, string>();
    const sLegend: Array<{ label: string; color: string }> = [];
    topSurnames.forEach((name, idx) => {
      const col = SURNAME_PALETTE[idx % SURNAME_PALETTE.length];
      sColor.set(name.toLowerCase(), col);
      sLegend.push({ label: name, color: col });
    });

    // Maternal / Paternal ancestry lines relative to focused person
    const lMap = new Map<string, 'focus' | 'paternal' | 'maternal'>();
    const anchor =
      people.find((p) => p.id === selectedPersonId) || people[people.length - 1] || people[0];
    if (anchor) {
      lMap.set(anchor.id, 'focus');
      const personById = new Map(people.map((p) => [p.id, p]));
      const walkUp = (startIds: string[], side: 'paternal' | 'maternal') => {
        const stack = [...startIds];
        while (stack.length > 0) {
          const curId = stack.pop()!;
          if (lMap.has(curId)) continue;
          lMap.set(curId, side);
          const cur = personById.get(curId);
          cur?.parentIds.forEach((pid) => stack.push(pid));
        }
      };
      const parents = anchor.parentIds
        .map((id) => personById.get(id))
        .filter((p): p is Person => Boolean(p));
      const father = parents.find((p) => p.gender === 'male') || parents[0];
      const mother = parents.find((p) => p.id !== father?.id && p.gender === 'female') || parents.find((p) => p.id !== father?.id);
      if (father) walkUp([father.id], 'paternal');
      if (mother) walkUp([mother.id], 'maternal');
    }

    return { surnameColorMap: sColor, surnameLegend: sLegend, lineMap: lMap };
  }, [people, selectedPersonId]);

  // Compute generational layout via graph BFS from root/oldest ancestor
  const layout = useMemo(() => {
    const activePeople = visiblePeople;
    if (activePeople.length === 0) {
      return {
        nodes: [] as PositionedNode[],
        posMap: new Map<string, PositionedNode>(),
        width: 1000,
        height: 600,
      };
    }

    const genMap = new Map<string, number>();
    const personMap = new Map(activePeople.map((p) => [p.id, p]));

    const queue: string[] = [];
    activePeople.forEach((p) => {
      const visibleParents = p.parentIds.filter((pid) => personMap.has(pid));
      if (visibleParents.length === 0) {
        genMap.set(p.id, 0);
        queue.push(p.id);
      }
    });

    if (queue.length === 0 && activePeople[0]) {
      genMap.set(activePeople[0].id, 0);
      queue.push(activePeople[0].id);
    }

    for (let pass = 0; pass < activePeople.length + 2; pass++) {
      activePeople.forEach((p) => {
        if (!genMap.has(p.id)) genMap.set(p.id, 0);
        const pGen = genMap.get(p.id)!;

        activePeople.forEach((child) => {
          if (child.parentIds.includes(p.id)) {
            const existing = genMap.get(child.id) ?? 0;
            if (existing < pGen + 1) genMap.set(child.id, pGen + 1);
          }
        });

        p.spouseIds.forEach((spId) => {
          const spGen = genMap.get(spId);
          if (spGen !== undefined && spGen > pGen) {
            genMap.set(p.id, spGen);
          }
        });
      });
    }

    const gens = new Map<number, Person[]>();
    activePeople.forEach((p) => {
      const g = genMap.get(p.id) ?? 0;
      const list = gens.get(g) || [];
      list.push(p);
      gens.set(g, list);
    });

    const sortedGenKeys = Array.from(gens.keys()).sort((a, b) => a - b);
    const nodes: PositionedNode[] = [];
    const posMap = new Map<string, PositionedNode>();

    sortedGenKeys.forEach((g, rowIdx) => {
      const rowPeople = gens.get(g)!;
      const ordered: Person[] = [];
      const visited = new Set<string>();

      rowPeople.sort((a, b) => {
        const aPar = a.parentIds[0] || '';
        const bPar = b.parentIds[0] || '';
        if (aPar !== bPar) return aPar.localeCompare(bPar);
        return (a.birthDate || '').localeCompare(b.birthDate || '');
      });

      rowPeople.forEach((p) => {
        if (visited.has(p.id)) return;
        ordered.push(p);
        visited.add(p.id);
        p.spouseIds.forEach((spId) => {
          const sp = personMap.get(spId);
          if (sp && !visited.has(sp.id) && (genMap.get(sp.id) ?? 0) === g) {
            ordered.push(sp);
            visited.add(sp.id);
          }
        });
      });

      const rowWidth = ordered.length * SIBLING_X_GAP - (SIBLING_X_GAP - CARD_W);

      ordered.forEach((p, colIdx) => {
        const x = colIdx * SIBLING_X_GAP - rowWidth / 2;
        const y = rowIdx * GEN_Y_GAP;
        const node: PositionedNode = { person: p, x, y, gen: g };
        nodes.push(node);
        posMap.set(p.id, node);
      });
    });

    const minX = Math.min(...nodes.map((n) => n.x));
    const minY = Math.min(...nodes.map((n) => n.y));
    nodes.forEach((n) => {
      n.x -= minX;
      n.y -= minY;
    });

    const maxX = Math.max(...nodes.map((n) => n.x)) + CARD_W;
    const maxY = Math.max(...nodes.map((n) => n.y)) + CARD_H;

    return {
      nodes,
      posMap,
      width: Math.max(CARD_W, maxX),
      height: Math.max(CARD_H, maxY),
    };
  }, [visiblePeople]);

  const matchingPeople = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return people.filter((p) => {
      const hay =
        `${p.firstName} ${p.lastName} ${p.maidenName || ''} ${p.birthPlace || ''} ${p.occupation || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [people, searchQuery]);

  const matchingIds = useMemo(
    () => new Set(matchingPeople.map((p) => p.id)),
    [matchingPeople]
  );

  const centerOnPerson = (personId: string) => {
    const node = layout.posMap.get(personId);
    const el = containerRef.current;
    if (!node || !el) return;
    const rect = el.getBoundingClientRect();
    setPan({
      x: rect.width / 2 - (node.x + CARD_W / 2) * zoom,
      y: rect.height / 2 - (node.y + CARD_H / 2) * zoom,
    });
  };

  const fitToScreen = () => {
    const el = containerRef.current;
    if (!el || layout.nodes.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const padX = Math.min(72, Math.max(24, rect.width * 0.06));
    const padY = Math.min(64, Math.max(24, rect.height * 0.08));
    const availW = Math.max(180, rect.width - padX * 2);
    const availH = Math.max(180, rect.height - padY * 2);
    const nextZoom = Number(
      Math.max(0.35, Math.min(1.05, Math.min(availW / layout.width, availH / layout.height))).toFixed(2)
    );
    setZoom(nextZoom);
    setPan({
      x: (rect.width - layout.width * nextZoom) / 2,
      y: (rect.height - layout.height * nextZoom) / 2,
    });
  };

  useEffect(() => {
    if (viewMode !== 'tree' || layout.nodes.length === 0) return;
    const key = `${treeId}:ready`;
    if (autoFittedTreeRef.current === key) return;
    autoFittedTreeRef.current = key;
    const raf = requestAnimationFrame(() => {
      fitToScreen();
    });
    return () => cancelAnimationFrame(raf);
  }, [treeId, viewMode, layout.nodes.length, layout.width, layout.height]);

  useEffect(() => {
    const handleResize = () => {
      if (viewMode === 'tree' && layout.nodes.length > 0) fitToScreen();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [viewMode, layout.width, layout.height, layout.nodes.length]);

  useEffect(() => {
    if (people.length > 0 && selectedPersonId && !people.some((p) => p.id === selectedPersonId)) {
      onSelectPerson(people[0].id);
    }
  }, [people, selectedPersonId, onSelectPerson]);

  const resolveAvatar = (p: Person): string | null => {
    if (p.avatarPhotoId) {
      const ph = photos.find((item) => item.id === p.avatarPhotoId);
      if (ph?.imageData) return ph.imageData;
    }
    if (p.avatarUrl) return p.avatarUrl;
    const tagged = photos.find((item) => item.imageData && item.taggedPersonIds.includes(p.id));
    if (tagged?.imageData) return tagged.imageData;
    return null;
  };

  const getInitials = (p: Person) =>
    `${p.firstName?.[0] || ''}${p.lastName?.[0] || ''}`.toUpperCase() || '?';

  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[data-tree-node="true"]')) return;
    setIsDragging(true);
    setDragOrigin({ x: e.clientX - pan.x, y: e.clientY - pan.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    setPan({ x: e.clientX - dragOrigin.x, y: e.clientY - dragOrigin.y });
  };

  const handleMouseUp = () => setIsDragging(false);

  const touchStateRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    startDist: number;
    startZoom: number;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    startDist: 0,
    startZoom: 1,
  });

  const getTouchDistance = (t0: React.Touch, t1: React.Touch) =>
    Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      if ((e.target as HTMLElement).closest('[data-tree-node="true"]')) return;
      const t = e.touches[0];
      touchStateRef.current = {
        mode: 'pan',
        startX: t.clientX,
        startY: t.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
        startDist: 0,
        startZoom: zoom,
      };
      setIsDragging(true);
    } else if (e.touches.length === 2) {
      touchStateRef.current = {
        mode: 'pinch',
        startX: 0,
        startY: 0,
        startPanX: pan.x,
        startPanY: pan.y,
        startDist: getTouchDistance(e.touches[0], e.touches[1]),
        startZoom: zoom,
      };
      setIsDragging(false);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const st = touchStateRef.current;
    if (st.mode === 'pan' && e.touches.length === 1) {
      const t = e.touches[0];
      setPan({
        x: st.startPanX + (t.clientX - st.startX),
        y: st.startPanY + (t.clientY - st.startY),
      });
    } else if (st.mode === 'pinch' && e.touches.length === 2 && st.startDist > 0) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const nextZoom = Math.max(0.35, Math.min(1.6, Number((st.startZoom * (dist / st.startDist)).toFixed(2))));
      setZoom(nextZoom);
    }
  };

  const handleTouchEnd = () => {
    touchStateRef.current.mode = 'none';
    setIsDragging(false);
  };

  const spouseEdges = useMemo(() => {
    const seen = new Set<string>();
    const edges: Array<{ a: PositionedNode; b: PositionedNode; marriage?: Marriage; key: string }> = [];
    people.forEach((p) => {
      p.spouseIds.forEach((spId) => {
        const key = [p.id, spId].sort().join('__');
        if (seen.has(key)) return;
        seen.add(key);
        const a = layout.posMap.get(p.id);
        const b = layout.posMap.get(spId);
        if (a && b) {
          const marriage = marriages.find(
            (m) =>
              (m.spouseAId === p.id && m.spouseBId === spId) ||
              (m.spouseAId === spId && m.spouseBId === p.id)
          );
          edges.push({ a, b, marriage, key });
        }
      });
    });
    return edges;
  }, [people, marriages, layout.posMap]);

  const childEdges = useMemo(() => {
    const edges: Array<{
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      key: string;
      highlighted: boolean;
    }> = [];
    people.forEach((child) => {
      const childNode = layout.posMap.get(child.id);
      if (!childNode || child.parentIds.length === 0) return;

      const parentNodes = child.parentIds
        .map((pid) => layout.posMap.get(pid))
        .filter((n): n is PositionedNode => Boolean(n));

      if (parentNodes.length === 0) return;

      let fromX = parentNodes[0].x + CARD_W / 2;
      let fromY = parentNodes[0].y + CARD_H;

      if (parentNodes.length >= 2 && Math.abs(parentNodes[0].y - parentNodes[1].y) < 20) {
        const left = parentNodes[0].x < parentNodes[1].x ? parentNodes[0] : parentNodes[1];
        const right = parentNodes[0].x < parentNodes[1].x ? parentNodes[1] : parentNodes[0];
        fromX = (left.x + CARD_W + right.x) / 2;
        fromY = left.y + CARD_H / 2;
      }

      const highlighted = child.parentIds.some((pid) =>
        pathEdgeSet.has([pid, child.id].sort().join('__'))
      );

      edges.push({
        key: `${child.id}_parents`,
        fromX,
        fromY,
        toX: childNode.x + CARD_W / 2,
        toY: childNode.y,
        highlighted,
      });
    });
    return edges;
  }, [people, layout.posMap, pathEdgeSet]);

  const isHighlightingPath = showRelFinder && pathNodeSet.size >= 2;

  const renderToolsDropdown = (direction: 'up' | 'down' = 'down') => (
    <div
      ref={toolsMenuRef}
      className={`absolute right-0 ${
        direction === 'up' ? 'bottom-full mb-2' : 'top-full mt-2'
      } w-80 max-w-[92vw] rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white/98 dark:bg-[#121821]/98 shadow-2xl p-2.5 z-50 text-xs space-y-1 backdrop-blur-md`}
    >
      <div className="px-2.5 py-1.5 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between">
        <span className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5 text-xs">
          <Wrench className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
          Tree Tools &amp; Actions
        </span>
        <button
          type="button"
          onClick={() => setToolsMenuSource(null)}
          className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="pt-1 space-y-0.5">
        {/* Relationship Finder */}
        <button
          type="button"
          onClick={() => {
            setShowRelFinder((v) => !v);
            if (!showRelFinder && viewMode !== 'tree') setViewMode('tree');
            setToolsMenuSource(null);
          }}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
        >
          <div className="flex items-center gap-2.5">
            <Route className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <div>
              <p className="font-medium text-xs">Kinship &amp; Path Finder</p>
              <p className="text-[11px] text-zinc-500">Calculate relationship between two relatives</p>
            </div>
          </div>
          {showRelFinder && (
            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 rounded">
              Active
            </span>
          )}
        </button>

        {/* Health Diagnostics */}
        <button
          type="button"
          onClick={() => {
            onOpenHealth();
            setToolsMenuSource(null);
          }}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
        >
          <div className="flex items-center gap-2.5">
            <HeartPulse className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <div>
              <p className="font-medium text-xs">Tree Health Diagnostics</p>
              <p className="text-[11px] text-zinc-500">Audit chronological gaps and missing vital data</p>
            </div>
          </div>
          {healthIssueCount > 0 && (
            <span className="text-[10px] font-semibold text-rose-700 dark:text-rose-400 bg-rose-100 dark:bg-rose-950 px-1.5 py-0.5 rounded">
              {healthIssueCount} issue{healthIssueCount === 1 ? '' : 's'}
            </span>
          )}
        </button>

        {/* Duplicate Detector */}
        <button
          type="button"
          onClick={() => {
            onOpenDuplicates();
            setToolsMenuSource(null);
          }}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
        >
          <div className="flex items-center gap-2.5">
            <Merge className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <div>
              <p className="font-medium text-xs">Duplicate Relative Detector</p>
              <p className="text-[11px] text-zinc-500">Scan for duplicates and merge duplicate profiles</p>
            </div>
          </div>
          {duplicateCount > 0 && (
            <span className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 rounded">
              {duplicateCount}
            </span>
          )}
        </button>

        {/* Suggest Parents & Hints */}
        {onOpenSuggestions && (
          <button
            type="button"
            onClick={() => {
              onOpenSuggestions();
              setToolsMenuSource(null);
            }}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
          >
            <div className="flex items-center gap-2.5">
              <GitBranchPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="font-medium text-xs">Suggest Parents &amp; Hints</p>
                <p className="text-[11px] text-zinc-500">Find likely unlinked parents and research clues</p>
              </div>
            </div>
            {parentSuggestionCount > 0 && (
              <span className="text-[10px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950 px-1.5 py-0.5 rounded">
                {parentSuggestionCount}
              </span>
            )}
          </button>
        )}

        {/* Family Migration Map */}
        <button
          type="button"
          onClick={() => {
            onOpenMap();
            setToolsMenuSource(null);
          }}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
        >
          <div className="flex items-center gap-2.5">
            <MapIcon className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div>
              <p className="font-medium text-xs">Migration &amp; Origins Map</p>
              <p className="text-[11px] text-zinc-500">Geographic pin map of ancestral life events</p>
            </div>
          </div>
        </button>

        {/* Deep Web Search */}
        {onOpenDeepSearch && (
          <button
            type="button"
            onClick={() => {
              const target =
                (selectedPersonId ? people.find((p) => p.id === selectedPersonId) : undefined) ||
                rootPerson;
              if (target) {
                onOpenDeepSearch({
                  title: `Deep Search: ${target.firstName} ${target.lastName}`.trim(),
                  firstName: target.firstName,
                  lastName: target.lastName,
                  birthYear: target.birthDate?.slice(0, 4) || '',
                  birthPlace: target.birthPlace || '',
                  deathYear: target.deathDate?.slice(0, 4) || '',
                  deathPlace: target.deathPlace || '',
                  occupation: target.occupation || '',
                  personId: target.id,
                  category: 'all',
                  deepMode: true,
                });
              } else {
                onOpenDeepSearch({
                  title: `Deep Search: ${treeTitle || 'Family Tree'}`,
                  query: treeTitle || '',
                  category: 'all',
                  deepMode: true,
                });
              }
              setToolsMenuSource(null);
            }}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
          >
            <div className="flex items-center gap-2.5">
              <Sparkles className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <div>
                <p className="font-medium text-xs">Deep Web Archive Search</p>
                <p className="text-[11px] text-zinc-500">Search 6 public archives &amp; live web records</p>
              </div>
            </div>
          </button>
        )}

        {/* Pedigree PDF Chart */}
        {rootPerson && (
          <button
            type="button"
            onClick={() => {
              exportPedigreePdf(treeTitle || 'Family Tree', rootPerson, people);
              setToolsMenuSource(null);
            }}
            className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/70 text-left transition-colors cursor-pointer text-zinc-800 dark:text-zinc-200"
          >
            <div className="flex items-center gap-2.5">
              <FileDown className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <div>
                <p className="font-medium text-xs">Export Pedigree Chart (PDF)</p>
                <p className="text-[11px] text-zinc-500">Printable 4-generation pedigree chart</p>
              </div>
            </div>
          </button>
        )}

        {/* Color Scheme Submenu */}
        <div className="pt-2 pb-1 border-t border-zinc-100 dark:border-zinc-800/80 px-2">
          <div className="flex items-center gap-1.5 mb-1.5 text-zinc-500 dark:text-zinc-400">
            <Palette className="w-3.5 h-3.5" />
            <span className="text-[11px] font-semibold uppercase tracking-wider">Branch Color Scheme</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {[
              { id: 'default', label: 'Default' },
              { id: 'surname', label: 'Surname' },
              { id: 'line', label: 'Lineage' },
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setColorMode(c.id as ColorMode);
                  if (viewMode !== 'tree') setViewMode('tree');
                }}
                className={`py-1 text-[11px] font-medium rounded-md text-center transition-colors cursor-pointer ${
                  colorMode === c.id
                    ? 'bg-emerald-900 text-white dark:bg-emerald-700 shadow-xs'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {/* Viewport Actions */}
        <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800/80 px-2 flex items-center justify-between text-zinc-600 dark:text-zinc-400">
          <button
            type="button"
            onClick={() => {
              fitToScreen();
              setToolsMenuSource(null);
            }}
            className="inline-flex items-center gap-1 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>Fit to Viewport</span>
          </button>
          {selectedPersonId && (
            <button
              type="button"
              onClick={() => {
                centerOnPerson(selectedPersonId);
                setToolsMenuSource(null);
              }}
              className="inline-flex items-center gap-1 hover:text-emerald-700 dark:hover:text-emerald-400 cursor-pointer"
            >
              <Focus className="w-3.5 h-3.5" />
              <span>Center Relative</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col h-full min-h-[600px] border border-zinc-200 dark:border-zinc-800 rounded-xl bg-[#F5F3EE] dark:bg-[#0D1219] overflow-hidden relative">
      {/* Canvas Utility Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 bg-white dark:bg-[#121821] border-b border-zinc-200 dark:border-zinc-800 z-20">
        {/* Left: Jump-to-person Search + View Mode Switcher */}
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-xs min-w-[180px]">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 160)}
              onChange={(e) => {
                const val = e.target.value;
                setSearchQuery(val);
                if (val.trim()) {
                  const first = people.find((p) =>
                    `${p.firstName} ${p.lastName}`.toLowerCase().includes(val.trim().toLowerCase())
                  );
                  if (first) {
                    onSelectPerson(first.id);
                    if (viewMode === 'tree') centerOnPerson(first.id);
                  }
                }
              }}
              placeholder="Jump to relative..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-700/40"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Quick Jump Dropdown */}
            {searchFocused && searchQuery.trim() && (
              <div className="absolute left-0 right-0 top-full mt-1 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121821] shadow-xl max-h-56 overflow-y-auto z-40">
                {matchingPeople.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-zinc-500">No matches found</p>
                ) : (
                  matchingPeople.slice(0, 8).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onSelectPerson(p.id);
                        if (viewMode === 'tree') centerOnPerson(p.id);
                        setSearchFocused(false);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center justify-between gap-2 text-xs cursor-pointer"
                    >
                      <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {p.firstName} {p.lastName}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400 shrink-0">
                        {p.birthDate?.slice(0, 4) || '?'}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {/* View Switcher: Family Tree | Pedigree | Fan | Descendant */}
          <div className="flex items-center p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900">
            {(
              [
                { id: 'tree', label: 'Tree', icon: Network },
                { id: 'pedigree', label: 'Pedigree', icon: GitBranch },
                { id: 'fan', label: 'Fan', icon: Compass },
                { id: 'descendant', label: 'Descendants', icon: ListTree },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    viewMode === m.id
                      ? 'bg-white dark:bg-zinc-800 text-emerald-900 dark:text-emerald-400 shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Primary Actions & Tools Dropdown */}
        <div className="flex flex-wrap items-center gap-1.5">
          {canEdit && (
            <div className="flex items-center border border-zinc-200 dark:border-zinc-700 rounded-lg bg-zinc-50 dark:bg-zinc-900 p-0.5">
              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo last edit"
                className="p-1.5 rounded-md hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 disabled:opacity-35 cursor-pointer"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo edit"
                className="p-1.5 rounded-md hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 disabled:opacity-35 cursor-pointer"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Top Tools Dropdown Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setToolsMenuSource((prev) => (prev === 'top' ? null : 'top'))}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                toolsMenuSource === 'top'
                  ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300'
                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
              }`}
            >
              <Wrench className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>Tools</span>
              {(healthIssueCount > 0 || duplicateCount > 0) && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
              )}
              <ChevronDown className={`w-3.5 h-3.5 opacity-60 transition-transform ${toolsMenuSource === 'top' ? 'rotate-180' : ''}`} />
            </button>
            {toolsMenuSource === 'top' && renderToolsDropdown('down')}
          </div>

          {selectedPersonId && (
            <button
              type="button"
              onClick={() => onOpenProfile(selectedPersonId)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-emerald-800/40 dark:border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              {canEdit ? 'Edit' : 'View'}
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={onAddStandalonePerson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add Member
            </button>
          )}
        </div>
      </div>

      {/* Inline Relationship Calculator & Path Finder Strip */}
      {showRelFinder && people.length >= 2 && (
        <div className="px-4 py-2.5 bg-amber-50/80 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/60 flex flex-wrap items-center justify-between gap-3 z-10">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
              <Route className="w-3.5 h-3.5" />
              Path Finder:
            </span>
            <select
              value={relFromId}
              onChange={(e) => setRelFromId(e.target.value)}
              className="px-2 py-1 rounded border border-amber-300/70 dark:border-amber-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
            <span className="text-zinc-500">→</span>
            <select
              value={relToId}
              onChange={(e) => setRelToId(e.target.value)}
              className="px-2 py-1 rounded border border-amber-300/70 dark:border-amber-800 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            >
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.firstName} {p.lastName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-3 text-xs">
            {relationship ? (
              <span className="text-zinc-800 dark:text-zinc-100">
                <strong className="text-emerald-900 dark:text-emerald-400">
                  {relationship.label}
                </strong>{' '}
                <span className="text-zinc-600 dark:text-zinc-400 hidden sm:inline">
                  — {relationship.description}
                </span>
              </span>
            ) : (
              <span className="text-zinc-500">No direct connection found between these two branches.</span>
            )}
            <button
              type="button"
              onClick={() => setShowRelFinder(false)}
              aria-label="Close path finder"
              className="text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Compact Color Legend / Collapsed Branch Status Strip */}
      {viewMode === 'tree' && (colorMode !== 'default' || collapsedIds.size > 0) && (
        <div className="px-4 py-1.5 bg-zinc-50/90 dark:bg-[#0E131B] border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-[11px] z-10">
          <div className="flex flex-wrap items-center gap-3">
            {colorMode === 'surname' &&
              surnameLegend.map((item) => (
                <span key={item.label} className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                  {item.label}
                </span>
              ))}
            {colorMode === 'line' && (
              <>
                <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-700" />
                  Focused Person
                </span>
                <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-600" />
                  Paternal Line
                </span>
                <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-600" />
                  Maternal Line
                </span>
              </>
            )}
          </div>
          {collapsedIds.size > 0 && (
            <button
              type="button"
              onClick={() => setCollapsedIds(new Set())}
              className="text-emerald-800 dark:text-emerald-400 font-medium hover:underline cursor-pointer"
            >
              Expand all branches ({collapsedIds.size} collapsed)
            </button>
          )}
        </div>
      )}

      {/* PEDIGREE OR FAN CHART MODE */}
      {viewMode !== 'tree' ? (
        <ChartViews
          mode={viewMode}
          treeTitle={treeTitle}
          people={people}
          marriages={marriages}
          photos={photos}
          rootPersonId={selectedPersonId}
          canEdit={canEdit}
          onSelectRoot={(id) => onSelectPerson(id)}
          onOpenProfile={onOpenProfile}
          onQuickAddParent={(child) => onQuickAddRelation(child, 'parent')}
          onQuickAddChild={(parent) => onQuickAddRelation(parent, 'child')}
        />
      ) : (
        /* Interactive Pan/Zoom Tree Surface */
        <div
          ref={containerRef}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const delta = e.deltaY > 0 ? -0.08 : 0.08;
              setZoom((z) => Math.max(0.35, Math.min(1.6, Number((z + delta).toFixed(2)))));
            }
          }}
          className={`flex-1 relative overflow-hidden select-none touch-none ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(120,113,108,0.18) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        >
          {people.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
              <Users className="w-10 h-10 text-zinc-400 mb-3" />
              <h3 className="text-lg font-medium text-zinc-800 dark:text-zinc-200">
                Your family canvas is ready
              </h3>
              <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mt-1 mb-4">
                Add your first ancestor or import verified historical records from the archive search.
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={onAddStandalonePerson}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  Add First Family Member
                </button>
              )}
            </div>
          ) : (
            <div
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                transformOrigin: '0 0',
                width: layout.width,
                height: layout.height,
              }}
              className="relative transition-transform duration-75 ease-out"
            >
              {/* SVG Lineage Connectors */}
              <svg
                width={layout.width}
                height={layout.height}
                className="absolute inset-0 pointer-events-none"
              >
                {spouseEdges.map(({ a, b, marriage, key }) => {
                  const left = a.x < b.x ? a : b;
                  const right = a.x < b.x ? b : a;
                  const y = left.y + CARD_H / 2;
                  const x1 = left.x + CARD_W;
                  const x2 = right.x;
                  const onPath = pathEdgeSet.has(key);
                  return (
                    <line
                      key={`sp_${key}`}
                      x1={x1}
                      y1={y}
                      x2={x2}
                      y2={y}
                      stroke="currentColor"
                      strokeWidth={onPath ? 3.5 : 2}
                      strokeDasharray={marriage?.status === 'divorced' ? '5 4' : undefined}
                      opacity={isHighlightingPath && !onPath ? 0.2 : 1}
                      className={
                        onPath
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-amber-700/60 dark:text-amber-400/60'
                      }
                    />
                  );
                })}

                {childEdges.map((edge) => {
                  const midY = (edge.fromY + edge.toY) / 2;
                  const d = `M ${edge.fromX} ${edge.fromY} C ${edge.fromX} ${midY}, ${edge.toX} ${midY}, ${edge.toX} ${edge.toY}`;
                  return (
                    <path
                      key={edge.key}
                      d={d}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={edge.highlighted ? 3.5 : 1.75}
                      opacity={isHighlightingPath && !edge.highlighted ? 0.18 : 1}
                      className={
                        edge.highlighted
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-zinc-400 dark:text-zinc-600'
                      }
                    />
                  );
                })}
              </svg>

              {/* Marriage Badges */}
              {spouseEdges.map(({ a, b, marriage, key }) => {
                const left = a.x < b.x ? a : b;
                const right = a.x < b.x ? b : a;
                const midX = (left.x + CARD_W + right.x) / 2;
                const midY = left.y + CARD_H / 2;
                if (Math.abs(right.x - (left.x + CARD_W)) < 20) return null;
                const dimmed = isHighlightingPath && !pathEdgeSet.has(key);
                return (
                  <button
                    key={`badge_${key}`}
                    type="button"
                    data-tree-node="true"
                    onClick={() => onOpenProfile(a.person.id)}
                    style={{ left: midX - 12, top: midY - 12, opacity: dimmed ? 0.25 : 1 }}
                    title={
                      marriage?.marriageDate
                        ? `Married ${marriage.marriageDate}${marriage.marriagePlace ? ` · ${marriage.marriagePlace}` : ''}`
                        : `Union: ${a.person.firstName} & ${b.person.firstName}`
                    }
                    aria-label={`View marriage details for ${a.person.firstName} and ${b.person.firstName}`}
                    className="absolute w-6 h-6 rounded-full bg-white dark:bg-zinc-900 border border-amber-600/40 dark:border-amber-400/40 hover:border-amber-700 dark:hover:border-amber-300 flex items-center justify-center shadow-xs cursor-pointer"
                  >
                    <Heart className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                  </button>
                );
              })}

              {/* Person Nodes */}
              {layout.nodes.map(({ person }) => {
                const node = layout.posMap.get(person.id)!;
                const isSelected = person.id === selectedPersonId;
                const isMatched = matchingIds.has(person.id);
                const onPath = pathNodeSet.has(person.id);
                const dimmed = isHighlightingPath && !onPath;
                const avatar = resolveAvatar(person);
                const citeCount = citations.filter((c) => c.personId === person.id).length;
                const hintCount = hints.filter((h) => h.personId === person.id && h.status === 'pending').length;
                const birthYear = person.birthDate?.slice(0, 4) || '?';
                const deathYear = person.deathDate?.slice(0, 4) || '?';
                const lifeText = person.isLiving
                  ? `b. ${birthYear} · Living`
                  : `${birthYear} – ${deathYear}`;

                const directKids = childrenByParent.get(person.id) || [];
                const hasChildren = directKids.length > 0;
                const isCollapsed = collapsedIds.has(person.id);
                const hiddenCount = hiddenDescendantCountByNode.get(person.id) || 0;

                let accentColor: string | undefined;
                if (colorMode === 'surname') {
                  accentColor = surnameColorMap.get((person.lastName || '').trim().toLowerCase());
                } else if (colorMode === 'line') {
                  const side = lineMap.get(person.id);
                  if (side === 'focus') accentColor = '#047857';
                  else if (side === 'paternal') accentColor = '#0284c7';
                  else if (side === 'maternal') accentColor = '#e11d48';
                }

                return (
                  <div
                    key={person.id}
                    data-tree-node="true"
                    style={{
                      left: node.x,
                      top: node.y,
                      width: CARD_W,
                      minHeight: CARD_H,
                      opacity: dimmed ? 0.28 : 1,
                      borderLeftWidth: accentColor ? 4 : undefined,
                      borderLeftColor: accentColor,
                    }}
                    onClick={() => onOpenProfile(person.id)}
                    className={`absolute rounded-xl border transition-all cursor-pointer bg-white dark:bg-[#141B24] p-3 ${
                      isHighlightingPath && onPath
                        ? 'border-amber-600 dark:border-amber-400 ring-2 ring-amber-500/35 shadow-md z-10'
                        : isSelected
                        ? 'border-emerald-800 dark:border-emerald-400 ring-2 ring-emerald-800/20 dark:ring-emerald-400/20 shadow-md z-10'
                        : isMatched
                        ? 'border-amber-600 dark:border-amber-400 ring-2 ring-amber-500/25 z-10'
                        : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {avatar ? (
                        <img
                          src={avatar}
                          alt={`${person.firstName} ${person.lastName}`}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-lg object-cover shrink-0 border border-zinc-200 dark:border-zinc-700"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-lg shrink-0 bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          {getInitials(person)}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                            {person.firstName} {person.lastName}
                          </p>
                          {hintCount > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 shrink-0"
                              title={`${hintCount} record hint(s) available — click to view or delete if not right`}
                            >
                              <Sparkles className="w-2.5 h-2.5" />
                              {hintCount}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                          {lifeText}
                        </p>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 truncate">
                          {person.birthPlace ||
                            person.occupation ||
                            `${citeCount} source${citeCount === 1 ? '' : 's'}`}
                        </p>
                      </div>
                    </div>

                    {isSelected && canEdit && (
                      <div className="mt-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickAddRelation(person, 'parent');
                          }}
                          className="flex-1 py-1 text-[11px] font-medium rounded bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-900 hover:text-white dark:hover:bg-emerald-600 text-zinc-700 dark:text-zinc-200 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          + Parent
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickAddRelation(person, 'spouse');
                          }}
                          className="flex-1 py-1 text-[11px] font-medium rounded bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-900 hover:text-white dark:hover:bg-emerald-600 text-zinc-700 dark:text-zinc-200 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          + Spouse
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onQuickAddRelation(person, 'child');
                          }}
                          className="flex-1 py-1 text-[11px] font-medium rounded bg-zinc-100 dark:bg-zinc-800 hover:bg-emerald-900 hover:text-white dark:hover:bg-emerald-600 text-zinc-700 dark:text-zinc-200 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          + Child
                        </button>
                      </div>
                    )}

                    {hasChildren && (
                      <button
                        type="button"
                        data-tree-node="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          setCollapsedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(person.id)) next.delete(person.id);
                            else next.add(person.id);
                            return next;
                          });
                        }}
                        title={
                          isCollapsed
                            ? `Expand ${hiddenCount} hidden descendant${hiddenCount === 1 ? '' : 's'}`
                            : 'Collapse descendant branch'
                        }
                        aria-label={isCollapsed ? 'Expand branch' : 'Collapse branch'}
                        className={`absolute -bottom-3 left-1/2 -translate-x-1/2 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono font-medium border shadow-xs cursor-pointer transition-colors ${
                          isCollapsed
                            ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-500'
                            : 'bg-white dark:bg-zinc-900 text-zinc-500 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700 hover:border-emerald-700 hover:text-emerald-800'
                        }`}
                      >
                        {isCollapsed ? (
                          <>
                            <ChevronRight className="w-2.5 h-2.5" />+{hiddenCount}
                          </>
                        ) : (
                          <ChevronDown className="w-2.5 h-2.5" />
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* BOTTOM BAR UNDER THE TREE WITH TOOLS IN A DROPDOWN MENU */}
      <div className="px-4 py-2 bg-white/95 dark:bg-[#121821]/95 backdrop-blur-xs border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 shrink-0 z-20">
        <div className="flex items-center gap-2.5 text-xs text-zinc-600 dark:text-zinc-400">
          <span className="font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
            <Network className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
            {treeTitle || 'Family Tree'}
          </span>
          <span className="text-zinc-300 dark:text-zinc-700">·</span>
          <span>{people.length} relatives</span>
          <span className="hidden sm:inline text-zinc-300 dark:text-zinc-700">·</span>
          <span className="hidden sm:inline">{marriages.length} marriages</span>
          {duplicateCount > 0 && (
            <span className="hidden md:inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-900">
              {duplicateCount} duplicates
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {viewMode === 'tree' && (
            <div className="flex items-center border border-zinc-200 dark:border-zinc-700 rounded-lg bg-zinc-50 dark:bg-zinc-900 p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.12).toFixed(2))))}
                aria-label="Zoom out"
                className="p-1 rounded-md hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="px-1.5 text-[11px] font-mono tabular-nums text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                title="Reset zoom to 100%"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.12).toFixed(2))))}
                aria-label="Zoom in"
                className="p-1 rounded-md hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={fitToScreen}
                title="Fit tree to viewport"
                className="p-1 rounded-md hover:bg-white dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 cursor-pointer ml-0.5"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Under the Tree: Tools in a Dropdown Menu */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setToolsMenuSource((prev) => (prev === 'bottom' ? null : 'bottom'))}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border shadow-xs transition-colors cursor-pointer ${
                toolsMenuSource === 'bottom'
                  ? 'border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300'
                  : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800'
              }`}
            >
              <Wrench className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
              <span>Tree Tools</span>
              {(healthIssueCount > 0 || duplicateCount > 0) && (
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              )}
              <ChevronUp className={`w-3.5 h-3.5 opacity-60 transition-transform ${toolsMenuSource === 'bottom' ? 'rotate-180' : ''}`} />
            </button>

            {toolsMenuSource === 'bottom' && renderToolsDropdown('up')}
          </div>
        </div>
      </div>
    </div>
  );
};
