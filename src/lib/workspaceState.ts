import type { SearchCategory } from './deepSearch';
import type { DnaLineSide } from '../types';
import type { SubNavCategory, TimelineSubView } from '../components/TimelineGalleryView';

export type WorkspaceSection = 'home' | 'tree' | 'timeline' | 'dna' | 'archives';
export type CanvasViewMode = 'tree' | 'pedigree' | 'fan' | 'descendant';
export type ColorMode = 'default' | 'surname' | 'line';
export type InspectorTab =
  | 'profile'
  | 'family'
  | 'sources'
  | 'photos'
  | 'audio'
  | 'tasks'
  | 'notes'
  | 'hints';

/** Compact cross-device workspace state synced to /users/{uid}.workspaceState in Firestore. */
export interface CloudWorkspaceState {
  section: WorkspaceSection;
  activeTreeId: string;
  selectedPersonId: string;
  showProfileModal: boolean;
  inspectorTab: InspectorTab;
  timelineSubView: TimelineSubView;
  timelineNavCategory: SubNavCategory;
  timelinePersonFilter: string;
  timelineShowHistorical: boolean;
  treeViewMode: CanvasViewMode;
  treeColorMode: ColorMode;
  isDark: boolean;
  dnaSideFilter: 'all' | DnaLineSide;
  archiveCategory: SearchCategory;
  archiveDeepMode: boolean;
  savedAtMs: number;
}

export interface TreeCanvasLocalState {
  zoom?: number;
  pan?: { x: number; y: number };
  collapsedIds?: string[];
  relFromId?: string;
  relToId?: string;
  showRelFinder?: boolean;
  searchQuery?: string;
}

export interface ArchiveFormLocalState {
  firstName?: string;
  lastName?: string;
  birthYear?: string;
  birthPlace?: string;
  deathYear?: string;
  deathPlace?: string;
  spouseName?: string;
  parentNames?: string;
  occupation?: string;
  extraContext?: string;
  showClues?: boolean;
  lastQueryLabel?: string;
  category?: SearchCategory;
  deepMode?: boolean;
}

export interface DnaLocalState {
  activeChatId?: string | null;
  sideFilter?: 'all' | DnaLineSide;
  aiMessages?: Array<{
    role: 'user' | 'assistant';
    text: string;
    citations?: Array<{ url: string; title?: string }>;
  }>;
}

/** Full per-user workspace snapshot cached in localStorage (survives logout/login). */
export interface LocalWorkspaceSnapshot {
  cloud: CloudWorkspaceState;
  selectedPersonByTree: Record<string, string>;
  treeCanvasByTree: Record<string, TreeCanvasLocalState>;
  archiveForm: ArchiveFormLocalState;
  dna: DnaLocalState;
}

const STORAGE_PREFIX = 'heritage-ledger:workspace:v1:';
const LAST_UID_KEY = 'heritage-ledger:last-uid';

const VALID_SECTIONS: WorkspaceSection[] = ['home', 'tree', 'timeline', 'dna', 'archives'];
const VALID_INSPECTOR_TABS: InspectorTab[] = [
  'profile',
  'family',
  'sources',
  'photos',
  'audio',
  'tasks',
  'notes',
  'hints',
];
const VALID_VIEW_MODES: CanvasViewMode[] = ['tree', 'pedigree', 'fan', 'descendant'];
const VALID_COLOR_MODES: ColorMode[] = ['default', 'surname', 'line'];
const VALID_NAV_CATEGORIES: SubNavCategory[] = [
  'all',
  'life',
  'records',
  'lineage',
  'keepsakes',
  'planning',
];
const VALID_DNA_SIDES: Array<'all' | DnaLineSide> = [
  'all',
  'paternal',
  'maternal',
  'both',
  'unknown',
];

function safeKey(uid: string): string {
  return `${STORAGE_PREFIX}${uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128)}`;
}

function clampString(val: unknown, maxLen: number): string {
  return typeof val === 'string' ? val.slice(0, maxLen) : '';
}

export function getDefaultCloudWorkspaceState(isDarkFallback = false): CloudWorkspaceState {
  return {
    section: 'home',
    activeTreeId: '',
    selectedPersonId: '',
    showProfileModal: false,
    inspectorTab: 'profile',
    timelineSubView: 'timeline',
    timelineNavCategory: 'all',
    timelinePersonFilter: 'all',
    timelineShowHistorical: true,
    treeViewMode: 'tree',
    treeColorMode: 'default',
    isDark: isDarkFallback,
    dnaSideFilter: 'all',
    archiveCategory: 'all',
    archiveDeepMode: true,
    savedAtMs: 0,
  };
}

export function sanitizeCloudWorkspaceState(
  raw: unknown,
  isDarkFallback = false
): CloudWorkspaceState {
  const base = getDefaultCloudWorkspaceState(isDarkFallback);
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;

  const section = VALID_SECTIONS.includes(o.section as WorkspaceSection)
    ? (o.section as WorkspaceSection)
    : base.section;
  const inspectorTab = VALID_INSPECTOR_TABS.includes(o.inspectorTab as InspectorTab)
    ? (o.inspectorTab as InspectorTab)
    : base.inspectorTab;
  const timelineNavCategory = VALID_NAV_CATEGORIES.includes(
    o.timelineNavCategory as SubNavCategory
  )
    ? (o.timelineNavCategory as SubNavCategory)
    : base.timelineNavCategory;
  const treeViewMode = VALID_VIEW_MODES.includes(o.treeViewMode as CanvasViewMode)
    ? (o.treeViewMode as CanvasViewMode)
    : base.treeViewMode;
  const treeColorMode = VALID_COLOR_MODES.includes(o.treeColorMode as ColorMode)
    ? (o.treeColorMode as ColorMode)
    : base.treeColorMode;
  const dnaSideFilter = VALID_DNA_SIDES.includes(o.dnaSideFilter as 'all' | DnaLineSide)
    ? (o.dnaSideFilter as 'all' | DnaLineSide)
    : base.dnaSideFilter;

  const timelineSubViewRaw = clampString(o.timelineSubView, 40);
  const archiveCategoryRaw = clampString(o.archiveCategory, 40);

  return {
    section,
    activeTreeId: clampString(o.activeTreeId, 128),
    selectedPersonId: clampString(o.selectedPersonId, 128),
    showProfileModal: typeof o.showProfileModal === 'boolean' ? o.showProfileModal : false,
    inspectorTab,
    timelineSubView: (timelineSubViewRaw || 'timeline') as TimelineSubView,
    timelineNavCategory,
    timelinePersonFilter: clampString(o.timelinePersonFilter, 128) || 'all',
    timelineShowHistorical:
      typeof o.timelineShowHistorical === 'boolean' ? o.timelineShowHistorical : true,
    treeViewMode,
    treeColorMode,
    isDark: typeof o.isDark === 'boolean' ? o.isDark : isDarkFallback,
    dnaSideFilter,
    archiveCategory: (archiveCategoryRaw || 'all') as SearchCategory,
    archiveDeepMode: typeof o.archiveDeepMode === 'boolean' ? o.archiveDeepMode : true,
    savedAtMs:
      typeof o.savedAtMs === 'number' && Number.isFinite(o.savedAtMs) && o.savedAtMs >= 0
        ? Math.floor(o.savedAtMs)
        : 0,
  };
}

export function loadLocalWorkspace(
  uid: string,
  isDarkFallback = false
): LocalWorkspaceSnapshot | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(safeKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalWorkspaceSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;

    const selectedPersonByTree: Record<string, string> = {};
    if (parsed.selectedPersonByTree && typeof parsed.selectedPersonByTree === 'object') {
      Object.entries(parsed.selectedPersonByTree)
        .slice(0, 50)
        .forEach(([k, v]) => {
          if (typeof v === 'string' && v.length <= 128) {
            selectedPersonByTree[k.slice(0, 128)] = v;
          }
        });
    }

    const treeCanvasByTree: Record<string, TreeCanvasLocalState> = {};
    if (parsed.treeCanvasByTree && typeof parsed.treeCanvasByTree === 'object') {
      Object.entries(parsed.treeCanvasByTree)
        .slice(0, 30)
        .forEach(([treeId, state]) => {
          if (!state || typeof state !== 'object') return;
          const s = state as TreeCanvasLocalState;
          treeCanvasByTree[treeId.slice(0, 128)] = {
            zoom:
              typeof s.zoom === 'number' && Number.isFinite(s.zoom)
                ? Math.max(0.35, Math.min(1.6, s.zoom))
                : undefined,
            pan:
              s.pan &&
              typeof s.pan.x === 'number' &&
              typeof s.pan.y === 'number' &&
              Number.isFinite(s.pan.x) &&
              Number.isFinite(s.pan.y)
                ? { x: s.pan.x, y: s.pan.y }
                : undefined,
            collapsedIds: Array.isArray(s.collapsedIds)
              ? s.collapsedIds.filter((id): id is string => typeof id === 'string').slice(0, 200)
              : undefined,
            relFromId: typeof s.relFromId === 'string' ? s.relFromId.slice(0, 128) : undefined,
            relToId: typeof s.relToId === 'string' ? s.relToId.slice(0, 128) : undefined,
            showRelFinder: typeof s.showRelFinder === 'boolean' ? s.showRelFinder : undefined,
            searchQuery: typeof s.searchQuery === 'string' ? s.searchQuery.slice(0, 160) : undefined,
          };
        });
    }

    const archiveForm: ArchiveFormLocalState =
      parsed.archiveForm && typeof parsed.archiveForm === 'object' ? parsed.archiveForm : {};

    const dna: DnaLocalState = parsed.dna && typeof parsed.dna === 'object' ? parsed.dna : {};
    if (Array.isArray(dna.aiMessages)) {
      dna.aiMessages = dna.aiMessages.slice(-30);
    }

    return {
      cloud: sanitizeCloudWorkspaceState(parsed.cloud, isDarkFallback),
      selectedPersonByTree,
      treeCanvasByTree,
      archiveForm,
      dna,
    };
  } catch {
    return null;
  }
}

export function saveLocalWorkspace(uid: string, snapshot: LocalWorkspaceSnapshot): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(LAST_UID_KEY, uid);
    window.localStorage.setItem(safeKey(uid), JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLocalWorkspacePart<K extends keyof LocalWorkspaceSnapshot>(
  uid: string,
  key: K
): LocalWorkspaceSnapshot[K] | null {
  const snap = loadLocalWorkspace(uid);
  return snap ? snap[key] : null;
}

export function updateTreeCanvasLocal(
  uid: string,
  treeId: string,
  patch: TreeCanvasLocalState
): void {
  if (!uid || !treeId) return;
  const existing = loadLocalWorkspace(uid) || {
    cloud: getDefaultCloudWorkspaceState(),
    selectedPersonByTree: {},
    treeCanvasByTree: {},
    archiveForm: {},
    dna: {},
  };
  existing.treeCanvasByTree[treeId] = {
    ...(existing.treeCanvasByTree[treeId] || {}),
    ...patch,
  };
  saveLocalWorkspace(uid, existing);
}

export function updateArchiveFormLocal(uid: string, patch: ArchiveFormLocalState): void {
  if (!uid) return;
  const existing = loadLocalWorkspace(uid) || {
    cloud: getDefaultCloudWorkspaceState(),
    selectedPersonByTree: {},
    treeCanvasByTree: {},
    archiveForm: {},
    dna: {},
  };
  existing.archiveForm = {
    ...existing.archiveForm,
    ...patch,
  };
  saveLocalWorkspace(uid, existing);
}

export function updateDnaLocal(uid: string, patch: DnaLocalState): void {
  if (!uid) return;
  const existing = loadLocalWorkspace(uid) || {
    cloud: getDefaultCloudWorkspaceState(),
    selectedPersonByTree: {},
    treeCanvasByTree: {},
    archiveForm: {},
    dna: {},
  };
  const next: DnaLocalState = {
    ...existing.dna,
    ...patch,
  };
  if (Array.isArray(next.aiMessages)) {
    next.aiMessages = next.aiMessages.slice(-30);
  }
  existing.dna = next;
  saveLocalWorkspace(uid, existing);
}
