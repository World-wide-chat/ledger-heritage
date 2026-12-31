import { jsPDF } from 'jspdf';
import { triggerAndroidSafeDownload, sanitizeDownloadFilename } from './downloadUtils';
import { buildDescendantRegister } from './descendantPdf';
import type {
  ArchiveSearchLog,
  BurialRecord,
  CareerMilestone,
  Citation,
  EstateRecord,
  FamilyEvent,
  FamilyResidence,
  FamilyTree,
  HealthTrait,
  Heirloom,
  ImmigrationVoyage,
  Marriage,
  MilitaryRecord,
  NewspaperClipping,
  OralInterview,
  Person,
  Photo,
  Story,
} from '../types';

export type ReportType =
  | 'individual_ancestor'
  | 'family_group'
  | 'ancestor_chart'
  | 'descendant_chart'
  | 'family_timeline'
  | 'historical_records'
  | 'photos_documents'
  | 'source_citations'
  | 'complete_book';

export type MemberSelectionMode =
  | 'all'
  | 'focus_ancestors'
  | 'focus_descendants'
  | 'immediate_family'
  | 'custom';

export type ReportPrivacyMode = 'mask_living' | 'exclude_living' | 'full';

export interface ReportRecordIncludes {
  vitalsAndBio: boolean;
  marriages: boolean;
  diagrams: boolean;
  timelineAndStories: boolean;
  photosAndDocuments: boolean;
  historicalRecords: boolean;
  citations: boolean;
  privateHealthTraits: boolean;
}

export interface ReportCatalogMeta {
  id: ReportType;
  label: string;
  shortLabel: string;
  description: string;
  supportsGedcom: boolean;
  needsFocusPerson: boolean;
  hasDiagram: boolean;
}

export const REPORT_CATALOG: ReportCatalogMeta[] = [
  {
    id: 'individual_ancestor',
    label: 'Individual Ancestor Report',
    shortLabel: 'Individual',
    description:
      'Complete dossier for one relative with vitals, mini pedigree diagram, timeline milestones, photos, historical records, and citations.',
    supportsGedcom: true,
    needsFocusPerson: true,
    hasDiagram: true,
  },
  {
    id: 'family_group',
    label: 'Family Group Sheet',
    shortLabel: 'Family Group',
    description:
      'Classic genealogical sheet detailing parents, marriage particulars, children table, shared residences, and linked sources.',
    supportsGedcom: true,
    needsFocusPerson: true,
    hasDiagram: false,
  },
  {
    id: 'ancestor_chart',
    label: 'Ancestor Chart (Pedigree)',
    shortLabel: 'Ancestor Chart',
    description:
      'Landscape vector pedigree diagram with Ahnentafel numbering (#1–#15) plus extended ancestor index and source citations.',
    supportsGedcom: true,
    needsFocusPerson: true,
    hasDiagram: true,
  },
  {
    id: 'descendant_chart',
    label: 'Descendant Chart & Register',
    shortLabel: 'Descendant Chart',
    description:
      'Visual descendant branching diagram paired with an NGSQ-numbered multi-generation register and marriage summary.',
    supportsGedcom: true,
    needsFocusPerson: true,
    hasDiagram: true,
  },
  {
    id: 'family_timeline',
    label: 'Family Timeline Report',
    shortLabel: 'Timeline',
    description:
      'Chronological ledger weaving births, marriages, deaths, migrations, military service, career milestones, and documented stories.',
    supportsGedcom: false,
    needsFocusPerson: false,
    hasDiagram: false,
  },
  {
    id: 'historical_records',
    label: 'Historical Record Collections',
    shortLabel: 'Historical Records',
    description:
      'Structured archive of documented military, burial, voyage, residence, estate, newspaper, and oral history records.',
    supportsGedcom: false,
    needsFocusPerson: false,
    hasDiagram: false,
  },
  {
    id: 'photos_documents',
    label: 'Photographs & Document Collection',
    shortLabel: 'Photos & Docs',
    description:
      'Archival visual plates of authorized family photographs, heirloom artifacts, memorial stones, newspaper scans, and estate transcripts.',
    supportsGedcom: false,
    needsFocusPerson: false,
    hasDiagram: false,
  },
  {
    id: 'source_citations',
    label: 'Source Citation Report',
    shortLabel: 'Source Citations',
    description:
      'Detailed evidentiary report listing primary/secondary sources, repositories, confidence ratings, URLs, and research logs.',
    supportsGedcom: true,
    needsFocusPerson: false,
    hasDiagram: false,
  },
  {
    id: 'complete_book',
    label: 'Complete Family History Book',
    shortLabel: 'Complete Book',
    description:
      'Full keepsake edition with cover page, table of contents, pedigree & descendant diagrams, biographies, timeline, photos, records, and sources.',
    supportsGedcom: true,
    needsFocusPerson: false,
    hasDiagram: true,
  },
];

export interface FamilyReportDataset {
  tree: FamilyTree;
  people: Person[];
  marriages: Marriage[];
  photos: Photo[];
  citations: Citation[];
  stories: Story[];
  heirlooms: Heirloom[];
  burials: BurialRecord[];
  militaryRecords: MilitaryRecord[];
  events: FamilyEvent[];
  healthTraits: HealthTrait[];
  residences: FamilyResidence[];
  voyages: ImmigrationVoyage[];
  interviews: OralInterview[];
  clippings: NewspaperClipping[];
  milestones: CareerMilestone[];
  searchLogs: ArchiveSearchLog[];
  estates: EstateRecord[];
}

export interface FamilyReportConfig {
  reportType: ReportType;
  customTitle?: string;
  focusPersonId?: string;
  selectedMarriageId?: string;
  memberSelectionMode: MemberSelectionMode;
  selectedPersonIds?: string[];
  privacyMode: ReportPrivacyMode;
  includes: ReportRecordIncludes;
  currentUserId?: string;
  canEdit?: boolean;
  isOwner?: boolean;
}

export interface ResolvedImageAsset {
  dataUrl: string;
  format: 'PNG' | 'JPEG' | 'WEBP';
  width: number;
  height: number;
}

export interface FilteredReportDataset {
  effectivePrivacyMode: ReportPrivacyMode;
  focusPerson: Person | null;
  selectedMarriage: Marriage | null;
  includedPeople: Person[];
  allAccessiblePeople: Person[];
  includedMarriages: Marriage[];
  includedCitations: Citation[];
  includedStories: Story[];
  includedPhotos: Photo[];
  includedHeirlooms: Heirloom[];
  includedBurials: BurialRecord[];
  includedMilitary: MilitaryRecord[];
  includedEvents: FamilyEvent[];
  includedResidences: FamilyResidence[];
  includedVoyages: ImmigrationVoyage[];
  includedInterviews: OralInterview[];
  includedClippings: NewspaperClipping[];
  includedMilestones: CareerMilestone[];
  includedEstates: EstateRecord[];
  includedSearchLogs: ArchiveSearchLog[];
  includedHealthTraits: HealthTrait[];
  withheldLivingCount: number;
  totalRecordItems: number;
}

export interface GeneratedReportResult {
  doc: jsPDF;
  blob: Blob;
  filename: string;
  pageCount: number;
  sizeBytes: number;
  title: string;
  dataset: FilteredReportDataset;
}

const DEFAULT_INCLUDES: ReportRecordIncludes = {
  vitalsAndBio: true,
  marriages: true,
  diagrams: true,
  timelineAndStories: true,
  photosAndDocuments: true,
  historicalRecords: true,
  citations: true,
  privateHealthTraits: false,
};

function normalizeIncludes(includes?: Partial<ReportRecordIncludes>): ReportRecordIncludes {
  return {
    vitalsAndBio: includes?.vitalsAndBio ?? DEFAULT_INCLUDES.vitalsAndBio,
    marriages: includes?.marriages ?? DEFAULT_INCLUDES.marriages,
    diagrams: includes?.diagrams ?? DEFAULT_INCLUDES.diagrams,
    timelineAndStories: includes?.timelineAndStories ?? DEFAULT_INCLUDES.timelineAndStories,
    photosAndDocuments: includes?.photosAndDocuments ?? DEFAULT_INCLUDES.photosAndDocuments,
    historicalRecords: includes?.historicalRecords ?? DEFAULT_INCLUDES.historicalRecords,
    citations: includes?.citations ?? DEFAULT_INCLUDES.citations,
    privateHealthTraits: Boolean(includes?.privateHealthTraits),
  };
}

export function extractYearFromText(dateStr?: string | number | null): number | null {
  if (typeof dateStr === 'number' && Number.isFinite(dateStr)) return dateStr;
  if (!dateStr || typeof dateStr !== 'string') return null;
  const match = dateStr.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
  return match ? parseInt(match[1], 10) : null;
}

function getTreeAuthorizedRecords<T extends { treeId?: string }>(items: T[], treeId: string): T[] {
  return items.filter((item) => !item.treeId || item.treeId === treeId);
}

export function getAncestorIds(rootId: string, allPeople: Person[], maxDepth = 10): Set<string> {
  const map = new Map(allPeople.map((p) => [p.id, p]));
  const result = new Set<string>([rootId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: rootId, depth: 0 }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.depth >= maxDepth) continue;
    const person = map.get(cur.id);
    if (!person) continue;
    for (const parentId of person.parentIds) {
      if (map.has(parentId) && !result.has(parentId)) {
        result.add(parentId);
        queue.push({ id: parentId, depth: cur.depth + 1 });
      }
    }
  }
  return result;
}

export function getDescendantIds(
  rootId: string,
  allPeople: Person[],
  marriages: Marriage[],
  maxDepth = 10
): Set<string> {
  const map = new Map(allPeople.map((p) => [p.id, p]));
  const result = new Set<string>([rootId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: rootId, depth: 0 }];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const person = map.get(cur.id);
    if (!person) continue;
    // Include spouses of included descendants for family context
    for (const spId of person.spouseIds) {
      if (map.has(spId)) result.add(spId);
    }
    marriages.forEach((m) => {
      if (m.spouseAId === cur.id && map.has(m.spouseBId)) result.add(m.spouseBId);
      if (m.spouseBId === cur.id && map.has(m.spouseAId)) result.add(m.spouseAId);
    });
    if (cur.depth >= maxDepth) continue;
    for (const other of allPeople) {
      if (other.parentIds.includes(cur.id) && !result.has(other.id)) {
        result.add(other.id);
        queue.push({ id: other.id, depth: cur.depth + 1 });
      }
    }
  }
  return result;
}

export function getImmediateFamilyIds(
  focusId: string,
  allPeople: Person[],
  marriages: Marriage[]
): Set<string> {
  const map = new Map(allPeople.map((p) => [p.id, p]));
  const focus = map.get(focusId);
  const result = new Set<string>();
  if (!focus) return result;
  result.add(focus.id);
  focus.parentIds.forEach((id) => map.has(id) && result.add(id));
  focus.spouseIds.forEach((id) => map.has(id) && result.add(id));
  marriages.forEach((m) => {
    if (m.spouseAId === focus.id && map.has(m.spouseBId)) result.add(m.spouseBId);
    if (m.spouseBId === focus.id && map.has(m.spouseAId)) result.add(m.spouseAId);
  });
  allPeople.forEach((other) => {
    if (other.parentIds.includes(focus.id)) result.add(other.id);
    const sharesParent =
      focus.parentIds.length > 0 && other.parentIds.some((pid) => focus.parentIds.includes(pid));
    if (sharesParent) result.add(other.id);
  });
  return result;
}

/**
 * Resolves exact authorized + privacy-filtered dataset for preview and PDF/GEDCOM export.
 */
export function selectReportDataset(
  dataset: FamilyReportDataset,
  config: FamilyReportConfig
): FilteredReportDataset {
  const { tree } = dataset;

  // Enforce member authorization when a currentUserId is supplied
  if (config.currentUserId && !tree.memberIds.includes(config.currentUserId)) {
    throw new Error('Unauthorized: You do not have membership access to this family tree.');
  }

  // Only owners or editors can opt into unmasked 'full' mode for living relatives
  const allowFullUnmasked =
    config.canEdit === true ||
    config.isOwner === true ||
    (config.canEdit === undefined && config.isOwner === undefined);
  const effectivePrivacyMode: ReportPrivacyMode =
    config.privacyMode === 'full' && !allowFullUnmasked ? 'mask_living' : config.privacyMode;

  const includes = normalizeIncludes(config.includes);
  const treePeople = getTreeAuthorizedRecords(dataset.people, tree.id);
  const treeMarriages = getTreeAuthorizedRecords(dataset.marriages, tree.id);

  // Exclude living records altogether if privacyMode === 'exclude_living'
  const allAccessiblePeople =
    effectivePrivacyMode === 'exclude_living'
      ? treePeople.filter((p) => !p.isLiving)
      : treePeople;
  const accessibleMap = new Map(allAccessiblePeople.map((p) => [p.id, p]));
  const rawPersonMap = new Map(treePeople.map((p) => [p.id, p]));

  const resolvedFocus =
    (config.focusPersonId && accessibleMap.get(config.focusPersonId)) ||
    allAccessiblePeople[0] ||
    null;

  // Determine member scope IDs
  let selectedIdSet = new Set<string>();
  const mode = config.memberSelectionMode;
  if (mode === 'custom' && config.selectedPersonIds) {
    config.selectedPersonIds.forEach((id) => {
      if (accessibleMap.has(id)) selectedIdSet.add(id);
    });
  } else if (mode === 'focus_ancestors' && resolvedFocus) {
    selectedIdSet = getAncestorIds(resolvedFocus.id, allAccessiblePeople, 12);
  } else if (mode === 'focus_descendants' && resolvedFocus) {
    selectedIdSet = getDescendantIds(resolvedFocus.id, allAccessiblePeople, treeMarriages, 12);
  } else if (mode === 'immediate_family' && resolvedFocus) {
    selectedIdSet = getImmediateFamilyIds(resolvedFocus.id, allAccessiblePeople, treeMarriages);
  } else {
    allAccessiblePeople.forEach((p) => selectedIdSet.add(p.id));
  }

  // For individual_ancestor with explicit focus when user didn't pick custom, still ensure focus is present
  if (
    (config.reportType === 'individual_ancestor' ||
      config.reportType === 'ancestor_chart' ||
      config.reportType === 'descendant_chart' ||
      config.reportType === 'family_group') &&
    resolvedFocus &&
    mode !== 'custom'
  ) {
    selectedIdSet.add(resolvedFocus.id);
  }

  // Select marriage for family group sheet if applicable
  let selectedMarriage: Marriage | null = null;
  if (resolvedFocus) {
    const focusMarriages = treeMarriages.filter(
      (m) => m.spouseAId === resolvedFocus.id || m.spouseBId === resolvedFocus.id
    );
    selectedMarriage =
      focusMarriages.find((m) => m.id === config.selectedMarriageId) || focusMarriages[0] || null;
  }

  // In family_group mode with default/immediate/all, ensure couple + their children + their parents stay in scope if accessible
  if (config.reportType === 'family_group' && resolvedFocus && mode !== 'custom') {
    const groupIds = new Set<string>([resolvedFocus.id]);
    resolvedFocus.parentIds.forEach((pid) => accessibleMap.has(pid) && groupIds.add(pid));
    if (selectedMarriage) {
      const spouseId =
        selectedMarriage.spouseAId === resolvedFocus.id
          ? selectedMarriage.spouseBId
          : selectedMarriage.spouseAId;
      if (accessibleMap.has(spouseId)) {
        groupIds.add(spouseId);
        accessibleMap.get(spouseId)?.parentIds.forEach((pid) => accessibleMap.has(pid) && groupIds.add(pid));
      }
      allAccessiblePeople.forEach((child) => {
        if (
          child.parentIds.includes(resolvedFocus.id) ||
          child.parentIds.includes(spouseId)
        ) {
          groupIds.add(child.id);
        }
      });
    } else {
      resolvedFocus.spouseIds.forEach((sid) => accessibleMap.has(sid) && groupIds.add(sid));
      allAccessiblePeople.forEach((child) => {
        if (child.parentIds.includes(resolvedFocus.id)) groupIds.add(child.id);
      });
    }
    groupIds.forEach((id) => selectedIdSet.add(id));
  }

  const includedPeople = allAccessiblePeople.filter((p) => selectedIdSet.has(p.id));
  const includedIdSet = new Set(includedPeople.map((p) => p.id));

  // Helper checking whether a person is exposed unmasked
  const isPersonRedacted = (personId: string): boolean => {
    const person = rawPersonMap.get(personId);
    if (!person) return true;
    if (effectivePrivacyMode === 'exclude_living' && person.isLiving) return true;
    if (effectivePrivacyMode === 'mask_living' && person.isLiving) return true;
    return false;
  };

  // Single-person record visibility check: belongs to tree, targets an included non-redacted person
  const allowSinglePersonRecord = (personId: string): boolean => {
    if (!includedIdSet.has(personId)) return false;
    if (effectivePrivacyMode !== 'full' && isPersonRedacted(personId)) return false;
    return true;
  };

  // Multi-linked record check:
  // If any linked person is living and privacy is mask/exclude -> withhold to protect private info.
  // If custom/scoped selection is active -> require overlap with includedIdSet (or unlinked only when mode === 'all').
  const allowLinkedRecord = (linkedPersonIds: string[]): boolean => {
    if (
      effectivePrivacyMode !== 'full' &&
      linkedPersonIds.some((pid) => rawPersonMap.get(pid)?.isLiving)
    ) {
      return false;
    }
    if (linkedPersonIds.length === 0) {
      return mode === 'all';
    }
    return linkedPersonIds.some((pid) => includedIdSet.has(pid));
  };

  const includedMarriages = includes.marriages
    ? treeMarriages.filter((m) => includedIdSet.has(m.spouseAId) && includedIdSet.has(m.spouseBId))
    : [];

  const includedCitations = includes.citations
    ? getTreeAuthorizedRecords(dataset.citations, tree.id).filter((c) =>
        allowSinglePersonRecord(c.personId)
      )
    : [];

  const includedStories = includes.timelineAndStories
    ? getTreeAuthorizedRecords(dataset.stories, tree.id).filter((s) =>
        allowLinkedRecord(s.linkedPersonIds)
      )
    : [];

  const includedPhotos = includes.photosAndDocuments
    ? getTreeAuthorizedRecords(dataset.photos, tree.id).filter((p) =>
        allowLinkedRecord(p.taggedPersonIds)
      )
    : [];

  const includedHeirlooms = includes.photosAndDocuments
    ? getTreeAuthorizedRecords(dataset.heirlooms, tree.id).filter((h) =>
        allowLinkedRecord(h.linkedPersonIds)
      )
    : [];

  const includedBurials = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.burials, tree.id).filter((b) =>
        allowSinglePersonRecord(b.personId)
      )
    : [];

  const includedMilitary = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.militaryRecords, tree.id).filter((m) =>
        allowSinglePersonRecord(m.personId)
      )
    : [];

  const includedEvents = includes.timelineAndStories
    ? mode === 'all'
      ? getTreeAuthorizedRecords(dataset.events, tree.id)
      : []
    : [];

  const includedResidences = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.residences, tree.id).filter((r) =>
        allowLinkedRecord(r.linkedPersonIds)
      )
    : [];

  const includedVoyages = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.voyages, tree.id).filter((v) =>
        allowLinkedRecord(v.linkedPersonIds)
      )
    : [];

  const includedInterviews = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.interviews, tree.id).filter((i) =>
        allowSinglePersonRecord(i.personId)
      )
    : [];

  const includedClippings = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.clippings, tree.id).filter((c) =>
        allowLinkedRecord(c.linkedPersonIds)
      )
    : [];

  const includedMilestones = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.milestones, tree.id).filter((m) =>
        allowSinglePersonRecord(m.personId)
      )
    : [];

  const includedEstates = includes.historicalRecords
    ? getTreeAuthorizedRecords(dataset.estates, tree.id).filter((e) =>
        allowLinkedRecord(e.linkedPersonIds)
      )
    : [];

  const includedSearchLogs = includes.citations
    ? getTreeAuthorizedRecords(dataset.searchLogs, tree.id).filter((log) => {
        if (!log.personId) return mode === 'all';
        return allowSinglePersonRecord(log.personId);
      })
    : [];

  // Private Health Traits: strictly restricted to authorized editors/owners in unmasked 'full' mode
  const includedHealthTraits =
    includes.privateHealthTraits && allowFullUnmasked && effectivePrivacyMode === 'full'
      ? getTreeAuthorizedRecords(dataset.healthTraits, tree.id).filter((t) =>
          includedIdSet.has(t.personId)
        )
      : [];

  const withheldLivingCount =
    effectivePrivacyMode === 'full'
      ? 0
      : treePeople.filter((p) => p.isLiving).length;

  const totalRecordItems =
    includedMarriages.length +
    includedCitations.length +
    includedStories.length +
    includedPhotos.length +
    includedHeirlooms.length +
    includedBurials.length +
    includedMilitary.length +
    includedEvents.length +
    includedResidences.length +
    includedVoyages.length +
    includedInterviews.length +
    includedClippings.length +
    includedMilestones.length +
    includedEstates.length +
    includedSearchLogs.length +
    includedHealthTraits.length;

  return {
    effectivePrivacyMode,
    focusPerson: resolvedFocus,
    selectedMarriage,
    includedPeople,
    allAccessiblePeople,
    includedMarriages,
    includedCitations,
    includedStories,
    includedPhotos,
    includedHeirlooms,
    includedBurials,
    includedMilitary,
    includedEvents,
    includedResidences,
    includedVoyages,
    includedInterviews,
    includedClippings,
    includedMilestones,
    includedEstates,
    includedSearchLogs,
    includedHealthTraits,
    withheldLivingCount,
    totalRecordItems,
  };
}

// ============================================================================
// Image Parsing & Preloading Helpers
// ============================================================================

function decodeBase64Bytes(base64: string, maxBytes = 65536): Uint8Array | null {
  try {
    const slice = base64.slice(0, Math.ceil((maxBytes * 4) / 3));
    if (typeof atob === 'function') {
      const bin = atob(slice);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      return Uint8Array.from(Buffer.from(slice, 'base64'));
    }
  } catch {
    return null;
  }
  return null;
}

function parseDataUriDimensions(dataUrl: string): ResolvedImageAsset | null {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx).toLowerCase();
  const body = dataUrl.slice(commaIdx + 1);
  let format: 'PNG' | 'JPEG' | 'WEBP' | null = null;
  if (header.includes('image/png')) format = 'PNG';
  else if (header.includes('image/jpeg') || header.includes('image/jpg')) format = 'JPEG';
  else if (header.includes('image/webp')) format = 'WEBP';
  if (!format) return null;

  let width = 400;
  let height = 300;
  const bytes = decodeBase64Bytes(body, 65536);
  if (bytes && bytes.length >= 24) {
    if (format === 'PNG' && bytes[0] === 0x89 && bytes[1] === 0x50) {
      width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
      height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
    } else if (format === 'JPEG' && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] === 0xff) {
          const marker = bytes[i + 1];
          if (marker >= 0xc0 && marker <= 0xc3) {
            height = (bytes[i + 5] << 8) | bytes[i + 6];
            width = (bytes[i + 7] << 8) | bytes[i + 8];
            break;
          }
          const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
          if (segLen < 2) break;
          i += 2 + segLen;
        } else {
          i++;
        }
      }
    }
  }
  if (!width || !height || width <= 0 || height <= 0) {
    width = 400;
    height = 300;
  }
  return { dataUrl, format, width, height };
}

async function resolveRemoteImageInBrowser(url: string): Promise<ResolvedImageAsset | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  if (!/^https?:\/\//i.test(url)) return null;

  return await new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 5000);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || 400;
        const h = img.naturalHeight || 300;
        const maxSide = 900;
        const scale = Math.min(1, maxSide / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        resolve({ dataUrl, format: 'JPEG', width: cw, height: ch });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Resolves all image URIs (data URIs synchronously + safe HTTPS images in browser)
 * before running synchronous PDF generation.
 */
export async function preloadReportImages(
  filtered: FilteredReportDataset
): Promise<Map<string, ResolvedImageAsset>> {
  const map = new Map<string, ResolvedImageAsset>();
  const rawSources = new Set<string>();

  filtered.includedPeople.forEach((p) => {
    if (p.avatarUrl && (filtered.effectivePrivacyMode === 'full' || !p.isLiving)) {
      rawSources.add(p.avatarUrl);
    }
  });
  filtered.includedPhotos.forEach((ph) => rawSources.add(ph.imageData));
  filtered.includedHeirlooms.forEach((h) => h.imageData && rawSources.add(h.imageData));
  filtered.includedBurials.forEach((b) => b.imageData && rawSources.add(b.imageData));
  filtered.includedClippings.forEach((c) => c.imageData && rawSources.add(c.imageData));
  filtered.includedEstates.forEach((e) => e.imageData && rawSources.add(e.imageData));

  const tasks: Promise<void>[] = [];
  rawSources.forEach((src) => {
    if (src.startsWith('data:image/')) {
      const parsed = parseDataUriDimensions(src);
      if (parsed) map.set(src, parsed);
    } else if (/^https?:\/\//i.test(src)) {
      tasks.push(
        resolveRemoteImageInBrowser(src).then((asset) => {
          if (asset) map.set(src, asset);
        })
      );
    }
  });

  await Promise.all(tasks);
  return map;
}

// ============================================================================
// Formatting Helpers (Strictly Factual — Zero Invented Information)
// ============================================================================

function formatDisplayName(
  p: Person | undefined,
  privacy: ReportPrivacyMode
): string {
  if (!p) return 'Unrecorded';
  if (privacy === 'mask_living' && p.isLiving) {
    const init = (p.firstName || '').trim()[0]?.toUpperCase();
    return init ? `Living (${init}.)` : 'Living';
  }
  const maiden = !p.isLiving && p.maidenName ? ` (née ${p.maidenName})` : '';
  return `${p.firstName} ${p.lastName}${maiden}`.trim() || 'Unnamed Relative';
}

function formatShortName(p: Person | undefined, privacy: ReportPrivacyMode): string {
  if (!p) return 'Unknown';
  if (privacy === 'mask_living' && p.isLiving) {
    const init = (p.firstName || '').trim()[0]?.toUpperCase();
    return init ? `Living (${init}.)` : 'Living';
  }
  return `${p.firstName} ${p.lastName}`.trim() || 'Unnamed';
}

function formatLifeSpan(p: Person, privacy: ReportPrivacyMode): string {
  if (privacy === 'mask_living' && p.isLiving) {
    return 'Living · Dates withheld';
  }
  const b = p.birthDate?.trim();
  const d = p.isLiving ? 'Living' : p.deathDate?.trim();
  if (!b && !d) return 'Dates unrecorded';
  if (b && !d) return `b. ${b}`;
  if (!b && d) return p.isLiving ? 'Living' : `d. ${d}`;
  return `${b} – ${d}`;
}

function safeImageFromMap(
  src: string | undefined,
  preloaded?: Map<string, ResolvedImageAsset>
): ResolvedImageAsset | null {
  if (!src) return null;
  if (preloaded?.has(src)) return preloaded.get(src)!;
  if (src.startsWith('data:image/')) return parseDataUriDimensions(src);
  return null;
}

// ============================================================================
// Diagram Drawing Helpers (Pedigree & Descendant Tree Diagrams)
// ============================================================================

function drawPedigreeDiagramOnPage(
  doc: jsPDF,
  rootPerson: Person,
  allPeople: Person[],
  privacy: ReportPrivacyMode,
  title: string,
  subtitle: string,
  topOffset = 68,
  maxGen = 3
): Map<number, Person | null> {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 34;
  const chartH = pageH - topOffset - 42;
  const colGap = 22;
  const colW = (pageW - marginX * 2 - colGap * maxGen) / (maxGen + 1);

  const personMap = new Map(allPeople.map((p) => [p.id, p]));
  const bySlot = new Map<number, Person | null>();
  bySlot.set(1, rootPerson);

  for (let gen = 0; gen < maxGen; gen++) {
    const start = Math.pow(2, gen);
    const count = Math.pow(2, gen);
    for (let pos = 0; pos < count; pos++) {
      const slot = start + pos;
      const p = bySlot.get(slot);
      if (!p) continue;
      const parents = p.parentIds
        .map((id) => personMap.get(id))
        .filter((x): x is Person => Boolean(x));
      bySlot.set(slot * 2, parents[0] || null);
      bySlot.set(slot * 2 + 1, parents[1] || null);
    }
  }

  // Diagram Title
  doc.setFont('times', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(24, 24, 27);
  doc.text(title, marginX, topOffset - 24);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(82, 82, 91);
  doc.text(subtitle, marginX, topOffset - 10);

  // Orthogonal connectors
  doc.setDrawColor(161, 161, 170);
  doc.setLineWidth(0.9);
  for (let gen = 1; gen <= maxGen; gen++) {
    const count = Math.pow(2, gen);
    const parentCount = Math.pow(2, gen - 1);
    const xRight = marginX + gen * (colW + colGap);
    const xLeft = marginX + (gen - 1) * (colW + colGap) + colW;
    const xMid = (xLeft + xRight) / 2;

    for (let pos = 0; pos < count; pos++) {
      const ySelf = topOffset + ((pos + 0.5) / count) * chartH;
      const yChild = topOffset + ((Math.floor(pos / 2) + 0.5) / parentCount) * chartH;
      doc.line(xLeft, yChild, xMid, yChild);
      doc.line(xMid, yChild, xMid, ySelf);
      doc.line(xMid, ySelf, xRight, ySelf);
    }
  }

  // Ancestor Cards
  for (let gen = 0; gen <= maxGen; gen++) {
    const start = Math.pow(2, gen);
    const count = Math.pow(2, gen);
    const x = marginX + gen * (colW + colGap);
    const boxH = gen >= 3 ? Math.min(44, (chartH / count) * 0.84) : gen === 2 ? 56 : 64;

    for (let pos = 0; pos < count; pos++) {
      const slot = start + pos;
      const p = bySlot.get(slot) || null;
      const yCenter = topOffset + ((pos + 0.5) / count) * chartH;
      const y = yCenter - boxH / 2;

      doc.setFillColor(p ? (gen === 0 ? 236 : 255) : 250, p ? (gen === 0 ? 253 : 255) : 250, p ? (gen === 0 ? 245 : 255) : 250);
      if (gen === 0) {
        doc.setDrawColor(6, 78, 59);
        doc.setLineWidth(1.5);
      } else {
        doc.setDrawColor(200, 204, 210);
        doc.setLineWidth(0.75);
      }
      doc.roundedRect(x, y, colW, boxH, 4, 4, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(20, 83, 45);
      doc.text(`#${slot}`, x + 7, y + 11);

      if (p) {
        const redacted = privacy === 'mask_living' && p.isLiving;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(gen >= 3 ? 8.2 : 9.5);
        doc.setTextColor(24, 24, 27);
        const nameText = formatShortName(p, privacy);
        const line1 = doc.splitTextToSize(nameText, colW - 14)[0] || nameText;
        doc.text(line1, x + 7, y + 23);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.6);
        doc.setTextColor(82, 82, 91);
        doc.text(formatLifeSpan(p, privacy), x + 7, y + 34);

        if (gen < 3 && !redacted && p.birthPlace) {
          const placeText = doc.splitTextToSize(p.birthPlace, colW - 14)[0] || p.birthPlace;
          doc.setFontSize(7);
          doc.setTextColor(113, 113, 122);
          doc.text(placeText, x + 7, y + 46);
        }
      } else {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8);
        doc.setTextColor(161, 161, 170);
        doc.text('Not recorded', x + 7, y + boxH / 2 + 3);
      }
    }
  }

  return bySlot;
}

function drawDescendantTreeDiagramOnPage(
  doc: jsPDF,
  rootPerson: Person,
  allPeople: Person[],
  marriages: Marriage[],
  privacy: ReportPrivacyMode,
  title: string,
  subtitle: string
): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 36;
  const usableW = pageW - marginX * 2;

  doc.setFont('times', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(24, 24, 27);
  doc.text(title, marginX, 44);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(82, 82, 91);
  doc.text(subtitle, marginX, 58);

  const register = buildDescendantRegister(rootPerson, allPeople, marriages, 4);
  const gens = [1, 2, 3, 4].map((g) => register.filter((entry) => entry.generation === g));
  const nonEmptyGens = gens.filter((list) => list.length > 0);
  const rowCount = Math.max(1, nonEmptyGens.length);
  const topY = 78;
  const availH = pageH - topY - 46;
  const rowH = availH / rowCount;

  // Store centers for drawing parent->child connectors cleanly
  const nodeCenters = new Map<number, { x: number; topY: number; bottomY: number }>();

  nonEmptyGens.forEach((entries, genIdx) => {
    const capped = entries.slice(0, 7);
    const hasOverflow = entries.length > capped.length;
    const count = capped.length + (hasOverflow ? 1 : 0);
    const gap = Math.min(14, Math.max(6, usableW * 0.015));
    const cardW = Math.min(176, (usableW - gap * Math.max(0, count - 1)) / Math.max(1, count));
    const totalRowW = cardW * count + gap * Math.max(0, count - 1);
    const startX = marginX + (usableW - totalRowW) / 2;
    const boxH = Math.min(58, rowH * 0.68);
    const y = topY + genIdx * rowH + 6;

    // Generation label on left margin
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(20, 83, 45);
    doc.text(`GEN ${entries[0].generation}`, marginX, y + 10);

    capped.forEach((entry, idx) => {
      const x = startX + idx * (cardW + gap);
      const isRoot = entry.generation === 1;
      doc.setFillColor(isRoot ? 236 : 255, isRoot ? 253 : 255, isRoot ? 245 : 255);
      doc.setDrawColor(isRoot ? 6 : 200, isRoot ? 78 : 204, isRoot ? 59 : 210);
      doc.setLineWidth(isRoot ? 1.4 : 0.8);
      doc.roundedRect(x, y, cardW, boxH, 4, 4, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(20, 83, 45);
      doc.text(`#${entry.number}`, x + 6, y + 11);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(24, 24, 27);
      const nm = formatShortName(entry.person, privacy);
      doc.text(doc.splitTextToSize(nm, cardW - 12)[0] || nm, x + 6, y + 23);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(82, 82, 91);
      doc.text(formatLifeSpan(entry.person, privacy), x + 6, y + 34);

      if (entry.spouses.length > 0 && boxH >= 48) {
        const spLabel = `m. ${entry.spouses.map((s) => formatShortName(s, privacy)).join(', ')}`;
        doc.setFontSize(6.8);
        doc.setTextColor(113, 113, 122);
        doc.text(doc.splitTextToSize(spLabel, cardW - 12)[0] || spLabel, x + 6, y + 46);
      }

      const cx = x + cardW / 2;
      nodeCenters.set(entry.number, { x: cx, topY: y, bottomY: y + boxH });

      // Connect to parent node above if visible
      if (entry.parentNumber !== null) {
        const parentBox = nodeCenters.get(entry.parentNumber);
        if (parentBox) {
          const midY = (parentBox.bottomY + y) / 2;
          doc.setDrawColor(161, 161, 170);
          doc.setLineWidth(0.8);
          doc.line(parentBox.x, parentBox.bottomY, parentBox.x, midY);
          doc.line(parentBox.x, midY, cx, midY);
          doc.line(cx, midY, cx, y);
        }
      }
    });

    if (hasOverflow) {
      const ox = startX + capped.length * (cardW + gap);
      doc.setFillColor(244, 244, 245);
      doc.setDrawColor(200, 204, 210);
      doc.setLineWidth(0.8);
      doc.roundedRect(ox, y, cardW, boxH, 4, 4, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(63, 63, 70);
      doc.text(`+${entries.length - capped.length} more`, ox + cardW / 2, y + boxH / 2 - 2, {
        align: 'center',
      });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.text('See register pages', ox + cardW / 2, y + boxH / 2 + 10, { align: 'center' });
    }
  });
}

// ============================================================================
// Core Report Rendering Engine (All 9 Professional Report Types)
// ============================================================================

export function generateFamilyReportPdf(
  dataset: FamilyReportDataset,
  config: FamilyReportConfig,
  preloadedImages?: Map<string, ResolvedImageAsset>
): GeneratedReportResult {
  const filtered = selectReportDataset(dataset, config);
  const includes = normalizeIncludes(config.includes);
  const privacy = filtered.effectivePrivacyMode;
  const catalogMeta = REPORT_CATALOG.find((c) => c.id === config.reportType) || REPORT_CATALOG[0];
  const reportTitle = (config.customTitle || '').trim() || `${dataset.tree.title} — ${catalogMeta.label}`;

  const isLandscapeChart =
    config.reportType === 'ancestor_chart' || config.reportType === 'descendant_chart';

  const doc = new jsPDF({
    orientation: isLandscapeChart ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'letter',
  });

  const margin = 48;
  let y = 76;

  const getPageDims = () => ({
    pageW: doc.internal.pageSize.getWidth(),
    pageH: doc.internal.pageSize.getHeight(),
    maxW: doc.internal.pageSize.getWidth() - margin * 2,
  });

  const personMap = new Map(filtered.allAccessiblePeople.map((p) => [p.id, p]));
  const nameOf = (id: string) => formatShortName(personMap.get(id), privacy);

  const drawPageTopAccent = () => {
    const { pageW } = getPageDims();
    doc.setFillColor(6, 78, 59);
    doc.rect(0, 0, pageW, 10, 'F');
  };

  const ensureSpace = (needed = 40) => {
    const { pageH } = getPageDims();
    if (y + needed > pageH - 52) {
      doc.addPage();
      drawPageTopAccent();
      y = 58;
    }
  };

  const addSectionHeader = (kicker: string, heading: string) => {
    ensureSpace(58);
    const { pageW } = getPageDims();
    if (kicker) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(20, 83, 45);
      doc.text(kicker.toUpperCase(), margin, y);
      y += 13;
    }
    doc.setFont('times', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(24, 24, 27);
    doc.text(heading, margin, y);
    y += 7;
    doc.setDrawColor(20, 83, 45);
    doc.setLineWidth(1.2);
    doc.line(margin, y, margin + 44, y);
    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.5);
    doc.line(margin + 48, y, pageW - margin, y);
    y += 18;
  };

  const addParagraph = (
    text: string,
    opts?: {
      size?: number;
      bold?: boolean;
      italic?: boolean;
      color?: [number, number, number];
      indent?: number;
      gapAfter?: number;
      serif?: boolean;
    }
  ) => {
    if (!text) return;
    const { maxW } = getPageDims();
    const indent = opts?.indent || 0;
    const fontSize = opts?.size || 9.8;
    const fontName = opts?.serif ? 'times' : 'helvetica';
    const fontStyle = opts?.bold ? 'bold' : opts?.italic ? 'italic' : 'normal';
    doc.setFont(fontName, fontStyle);
    doc.setFontSize(fontSize);
    const [r, g, b] = opts?.color || [39, 39, 42];
    doc.setTextColor(r, g, b);

    const lines = doc.splitTextToSize(text, Math.max(80, maxW - indent));
    const lineH = fontSize + 3.2;
    lines.forEach((ln: string) => {
      ensureSpace(lineH + 6);
      doc.text(ln, margin + indent, y);
      y += lineH;
    });
    y += opts?.gapAfter ?? 5;
  };

  const addReportBannerHeader = (subtitle: string) => {
    drawPageTopAccent();
    const { pageW, maxW } = getPageDims();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(20, 83, 45);
    doc.text('HERITAGE LEDGER  ·  FAMILY HISTORY ARCHIVE', margin, 32);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(113, 113, 122);
    const privacyBadge =
      privacy === 'exclude_living'
        ? 'Privacy: Living Excluded'
        : privacy === 'mask_living'
        ? 'Privacy: Living Masked'
        : 'Full Archive Edition';
    doc.text(privacyBadge, pageW - margin, 32, { align: 'right' });

    doc.setFont('times', 'bold');
    doc.setFontSize(20);
    doc.setTextColor(24, 24, 27);
    const titleLines = doc.splitTextToSize(reportTitle, maxW);
    doc.text(titleLines, margin, 56);
    y = 56 + titleLines.length * 23;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(82, 82, 91);
    const subLines = doc.splitTextToSize(subtitle, maxW);
    doc.text(subLines, margin, y);
    y += subLines.length * 13 + 8;

    doc.setDrawColor(212, 212, 216);
    doc.setLineWidth(0.75);
    doc.line(margin, y, pageW - margin, y);
    y += 20;
  };

  const addCitationsBlock = (items: Citation[], heading = 'Source Citations & Document References') => {
    if (!includes.citations) return;
    if (items.length === 0) return;
    addSectionHeader('DOCUMENTARY EVIDENCE', heading);
    items.forEach((c, idx) => {
      ensureSpace(40);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(24, 24, 27);
      const headerLine = `${idx + 1}. ${c.title}  [${c.confidence.toUpperCase()}]`;
      addParagraph(headerLine, { size: 9.5, bold: true, color: [24, 24, 27], gapAfter: 2 });
      const metaParts = [
        `Subject: ${nameOf(c.personId)}`,
        c.repository ? `Repository: ${c.repository}` : '',
        c.recordType ? `Type: ${c.recordType}` : '',
        c.url ? `Reference: ${c.url}` : '',
      ].filter(Boolean);
      if (metaParts.length > 0) {
        addParagraph(metaParts.join('  ·  '), {
          size: 8.6,
          color: [82, 82, 91],
          indent: 12,
          gapAfter: c.notes ? 2 : 6,
        });
      }
      if (c.notes) {
        addParagraph(c.notes.slice(0, 400), {
          size: 8.5,
          italic: true,
          color: [63, 63, 70],
          indent: 12,
          gapAfter: 6,
        });
      }
    });
  };

  const renderPhotoCardsGrid = (
    items: Array<{
      title: string;
      meta: string;
      caption?: string;
      imageSrc?: string;
    }>
  ) => {
    if (items.length === 0) {
      addParagraph('No authorized photographs or document scans match your current selection and privacy filter.', {
        italic: true,
        color: [113, 113, 122],
      });
      return;
    }

    const { maxW } = getPageDims();
    items.forEach((item, index) => {
      const asset = safeImageFromMap(item.imageSrc, preloadedImages);
      ensureSpace(asset ? 165 : 74);
      const startY = y;
      const boxW = asset ? 150 : 0;
      const textX = asset ? margin + boxW + 16 : margin;
      const textW = asset ? maxW - boxW - 16 : maxW;

      if (asset) {
        const maxH = 128;
        const scale = Math.min(boxW / asset.width, maxH / asset.height);
        const drawW = Math.max(24, asset.width * scale);
        const drawH = Math.max(24, asset.height * scale);
        doc.setDrawColor(212, 212, 216);
        doc.setFillColor(250, 250, 250);
        doc.rect(margin, startY, boxW, drawH + 8, 'FD');
        try {
          doc.addImage(
            asset.dataUrl,
            asset.format,
            margin + (boxW - drawW) / 2,
            startY + 4,
            drawW,
            drawH
          );
        } catch {
          doc.setFont('helvetica', 'italic');
          doc.setFontSize(8);
          doc.setTextColor(161, 161, 170);
          doc.text('Image preview unavailable', margin + 12, startY + 24);
        }
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(20, 83, 45);
      doc.text(`PLATE ${index + 1}`, textX, y + 8);
      y += 20;

      doc.setFont('times', 'bold');
      doc.setFontSize(12.5);
      doc.setTextColor(24, 24, 27);
      const titleLines = doc.splitTextToSize(item.title, textW);
      doc.text(titleLines, textX, y);
      y += titleLines.length * 14;

      if (item.meta) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(82, 82, 91);
        const metaLines = doc.splitTextToSize(item.meta, textW);
        doc.text(metaLines, textX, y);
        y += metaLines.length * 11 + 4;
      }

      if (item.caption) {
        doc.setFont('times', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(63, 63, 70);
        const capLines = doc.splitTextToSize(item.caption.slice(0, 650), textW);
        capLines.forEach((ln: string) => {
          ensureSpace(14);
          doc.text(ln, textX, y);
          y += 12;
        });
      }

      if (asset && y < startY + 144) y = startY + 144;
      const { pageW } = getPageDims();
      doc.setDrawColor(228, 228, 231);
      doc.setLineWidth(0.5);
      doc.line(margin, y + 4, pageW - margin, y + 4);
      y += 18;
    });
  };

  // ============================================================================
  // REPORT SWITCHER (9 Distinct Reports)
  // ============================================================================

  if (config.reportType === 'individual_ancestor') {
    const focus = filtered.focusPerson;
    if (!focus) {
      addReportBannerHeader(`${dataset.tree.title} · No accessible relative selected`);
      addParagraph('No accessible ancestor profile matches your selection or privacy filter.', {
        italic: true,
      });
    } else {
      const redacted = privacy === 'mask_living' && focus.isLiving;
      const subjectName = formatDisplayName(focus, privacy);
      addReportBannerHeader(
        `Individual Ancestor Dossier · ${subjectName} · ${formatLifeSpan(focus, privacy)}`
      );

      // Optional portrait block + vital facts summary
      const focusAvatarPhoto = focus.avatarPhotoId
        ? filtered.includedPhotos.find((ph) => ph.id === focus.avatarPhotoId)?.imageData
        : undefined;
      const portraitAsset = !redacted
        ? safeImageFromMap(focus.avatarUrl || focusAvatarPhoto, preloadedImages)
        : null;
      const startY = y;
      const { maxW, pageW } = getPageDims();
      const textStartX = portraitAsset ? margin + 108 : margin;
      const textW = portraitAsset ? maxW - 108 : maxW;

      if (portraitAsset) {
        const scale = Math.min(92 / portraitAsset.width, 108 / portraitAsset.height);
        const dw = portraitAsset.width * scale;
        const dh = portraitAsset.height * scale;
        doc.setDrawColor(200, 204, 210);
        doc.rect(margin, startY, 96, dh + 8);
        try {
          doc.addImage(
            portraitAsset.dataUrl,
            portraitAsset.format,
            margin + (96 - dw) / 2,
            startY + 4,
            dw,
            dh
          );
        } catch {
          // Non-fatal fallback
        }
      }

      const parents = focus.parentIds
        .map((id) => personMap.get(id))
        .filter((p): p is Person => Boolean(p));
      const spouses = Array.from(
        new Set([
          ...focus.spouseIds,
          ...filtered.includedMarriages
            .filter((m) => m.spouseAId === focus.id || m.spouseBId === focus.id)
            .map((m) => (m.spouseAId === focus.id ? m.spouseBId : m.spouseAId)),
        ])
      )
        .map((id) => personMap.get(id))
        .filter((p): p is Person => Boolean(p));
      const children = filtered.allAccessiblePeople.filter((p) => p.parentIds.includes(focus.id));

      const vitalRows: [string, string][] = [
        ['Full Name', subjectName],
        ['Life Span', formatLifeSpan(focus, privacy)],
      ];
      if (!redacted && includes.vitalsAndBio) {
        if (focus.birthPlace) vitalRows.push(['Birthplace', focus.birthPlace]);
        if (!focus.isLiving && focus.deathPlace) vitalRows.push(['Place of Death', focus.deathPlace]);
        if (focus.occupation) vitalRows.push(['Occupation', focus.occupation]);
      }
      if (parents.length > 0) {
        vitalRows.push(['Parents', parents.map((p) => formatShortName(p, privacy)).join(' & ')]);
      }
      if (spouses.length > 0) {
        vitalRows.push(['Spouse(s)', spouses.map((p) => formatShortName(p, privacy)).join(', ')]);
      }
      if (children.length > 0) {
        vitalRows.push(['Children', children.map((p) => formatShortName(p, privacy)).join(', ')]);
      }

      vitalRows.forEach(([lbl, val]) => {
        ensureSpace(22);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(82, 82, 91);
        doc.text(lbl.toUpperCase(), textStartX, y);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.setTextColor(24, 24, 27);
        const valLines = doc.splitTextToSize(val, textW - 102);
        doc.text(valLines, textStartX + 100, y);
        y += Math.max(15, valLines.length * 12 + 3);
      });

      if (portraitAsset && y < startY + 122) y = startY + 122;
      y += 8;

      if (!redacted && includes.vitalsAndBio && focus.bio) {
        addSectionHeader('BIOGRAPHY', 'Biographical Narrative');
        addParagraph(focus.bio, { serif: true, size: 10.2, gapAfter: 10 });
      }

      // Ancestor pedigree mini-diagram if parents exist and diagrams enabled
      if (includes.diagrams && parents.length > 0) {
        doc.addPage('letter', 'landscape');
        drawPageTopAccent();
        drawPedigreeDiagramOnPage(
          doc,
          focus,
          filtered.allAccessiblePeople,
          privacy,
          `Ancestor Pedigree — ${subjectName}`,
          `${dataset.tree.title} · Direct Maternal & Paternal Line`,
          68,
          3
        );
        doc.addPage('letter', 'portrait');
        drawPageTopAccent();
        y = 58;
      }

      // Marriages for subject
      const focusMarriages = filtered.includedMarriages.filter(
        (m) => m.spouseAId === focus.id || m.spouseBId === focus.id
      );
      if (includes.marriages && focusMarriages.length > 0) {
        addSectionHeader('UNIONS', 'Marriages & Partnerships');
        focusMarriages.forEach((m) => {
          const spId = m.spouseAId === focus.id ? m.spouseBId : m.spouseAId;
          const spouse = personMap.get(spId);
          const redactM = privacy === 'mask_living' && Boolean(focus.isLiving || spouse?.isLiving);
          addParagraph(
            `${nameOf(spId)} (${m.status}) — ${
              redactM
                ? 'Date and place withheld (living spouse)'
                : [m.marriageDate || 'Date unrecorded', m.marriagePlace].filter(Boolean).join(' · ')
            }`,
            { size: 9.6 }
          );
        });
      }

      // Historical records tied to focus
      const fBurials = filtered.includedBurials.filter((b) => b.personId === focus.id);
      const fMil = filtered.includedMilitary.filter((m) => m.personId === focus.id);
      const fMilestones = filtered.includedMilestones.filter((m) => m.personId === focus.id);
      const fRes = filtered.includedResidences.filter((r) => r.linkedPersonIds.includes(focus.id));
      const fVoy = filtered.includedVoyages.filter((v) => v.linkedPersonIds.includes(focus.id));
      const fInterviews = filtered.includedInterviews.filter((i) => i.personId === focus.id);
      const fStories = filtered.includedStories.filter((s) => s.linkedPersonIds.includes(focus.id));

      if (
        fBurials.length +
          fMil.length +
          fMilestones.length +
          fRes.length +
          fVoy.length +
          fInterviews.length +
          fStories.length >
        0
      ) {
        addSectionHeader('ARCHIVAL RECORDS', 'Documented Life Events & Records');
        fMil.forEach((m) =>
          addParagraph(
            `Military Service: ${m.branch} — ${m.conflict}${m.rank ? ` · Rank: ${m.rank}` : ''}${
              m.unit ? ` · Unit: ${m.unit}` : ''
            }${m.serviceDates ? ` · ${m.serviceDates}` : ''}`,
            { size: 9.5 }
          )
        );
        fVoy.forEach((v) =>
          addParagraph(
            `Immigration / Voyage: ${v.title}${v.shipOrRoute ? ` · ${v.shipOrRoute}` : ''}${
              v.arrivalDate ? ` · Arrived ${v.arrivalDate}` : ''
            }${v.arrivalPort ? ` at ${v.arrivalPort}` : ''}`,
            { size: 9.5 }
          )
        );
        fRes.forEach((r) =>
          addParagraph(
            `Residence: ${r.label} (${r.homeType})${r.cityRegion ? ` · ${r.cityRegion}` : ''}${
              r.yearsLived ? ` · ${r.yearsLived}` : ''
            }`,
            { size: 9.5 }
          )
        );
        fMilestones.forEach((ms) =>
          addParagraph(
            `Education / Career: ${ms.title}${ms.institution ? ` at ${ms.institution}` : ''}${
              ms.yearRange ? ` (${ms.yearRange})` : ''
            }`,
            { size: 9.5 }
          )
        );
        fBurials.forEach((b) =>
          addParagraph(
            `Burial: ${b.cemeteryName}${b.cemeteryLocation ? ` — ${b.cemeteryLocation}` : ''}${
              b.plotInfo ? ` · Plot ${b.plotInfo}` : ''
            }${b.burialDate ? ` · ${b.burialDate}` : ''}`,
            { size: 9.5 }
          )
        );
        fStories.forEach((st) =>
          addParagraph(`Chronicle (${st.year}): ${st.title} — ${st.content.slice(0, 360)}`, {
            size: 9.4,
            serif: true,
          })
        );
        fInterviews.forEach((iv) =>
          addParagraph(`Oral Interview (${iv.promptCategory}): "${iv.question}" — ${iv.answer.slice(0, 340)}`, {
            size: 9.3,
            italic: true,
          })
        );
      }

      // Subject Photos & Clippings
      const fPhotos = filtered.includedPhotos.filter((ph) => ph.taggedPersonIds.includes(focus.id));
      const fClippings = filtered.includedClippings.filter((c) => c.linkedPersonIds.includes(focus.id));
      if (fPhotos.length + fClippings.length > 0) {
        addSectionHeader('VISUAL PLATES', 'Photographs & Document Scans');
        renderPhotoCardsGrid([
          ...fPhotos.map((ph) => ({
            title: ph.title || ph.caption || 'Family Photograph',
            meta: [ph.dateTaken ? `Date: ${ph.dateTaken}` : '', ph.location].filter(Boolean).join(' · '),
            caption: ph.title && ph.caption ? ph.caption : undefined,
            imageSrc: ph.imageData,
          })),
          ...fClippings.map((cl) => ({
            title: cl.title,
            meta: [cl.clippingType.toUpperCase(), cl.publication, cl.publishDate]
              .filter(Boolean)
              .join(' · '),
            caption: cl.transcript,
            imageSrc: cl.imageData,
          })),
        ]);
      }

      if (filtered.includedHealthTraits.length > 0) {
        const fTraits = filtered.includedHealthTraits.filter((t) => t.personId === focus.id);
        if (fTraits.length > 0) {
          addSectionHeader('RESTRICTED MEDICAL NOTES', 'Family Health & Inherited Traits');
          fTraits.forEach((t) =>
            addParagraph(
              `${t.title} (${t.category}${t.inherited ? ', hereditary' : ''})${
                t.ageOfOnset ? ` · Onset ${t.ageOfOnset}` : ''
              }${t.details ? ` — ${t.details}` : ''}`,
              { size: 9.2 }
            )
          );
        }
      }

      const fCitations = filtered.includedCitations.filter((c) => c.personId === focus.id);
      addCitationsBlock(fCitations, `Source Citations for ${subjectName}`);
      void pageW;
    }
  } else if (config.reportType === 'family_group') {
    const focus = filtered.focusPerson;
    if (!focus) {
      addReportBannerHeader(`${dataset.tree.title} · No family group selected`);
      addParagraph('No accessible family group matches your selection.', { italic: true });
    } else {
      const m = filtered.selectedMarriage;
      const spouseId = m
        ? m.spouseAId === focus.id
          ? m.spouseBId
          : m.spouseAId
        : focus.spouseIds.find((sid) => personMap.has(sid));
      const spouse = spouseId ? personMap.get(spouseId) : undefined;
      const partnerAName = formatDisplayName(focus, privacy);
      const partnerBName = spouse ? formatDisplayName(spouse, privacy) : 'No recorded spouse';

      addReportBannerHeader(
        `Family Group Sheet · ${partnerAName}${spouse ? ` & ${partnerBName}` : ''}`
      );

      // Union Particulars Box
      const { maxW } = getPageDims();
      const redactUnion =
        privacy === 'mask_living' && Boolean(focus.isLiving || spouse?.isLiving);
      ensureSpace(140);
      doc.setFillColor(244, 244, 245);
      doc.setDrawColor(212, 212, 216);
      doc.roundedRect(margin, y, maxW, 56, 4, 4, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(20, 83, 45);
      doc.text('MARRIAGE / UNION RECORD', margin + 12, y + 16);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(24, 24, 27);
      const unionLine = m
        ? redactUnion
          ? `Status: ${m.status.toUpperCase()} · Date and place withheld (living spouse)`
          : `Status: ${m.status.toUpperCase()}  ·  Date: ${m.marriageDate || 'Unrecorded'}  ·  Place: ${
              m.marriagePlace || 'Unrecorded'
            }`
        : 'Marriage particulars unrecorded in database.';
      doc.text(unionLine, margin + 12, y + 36);
      y += 74;

      // Partner A & Partner B details
      [
        { label: 'PARTNER 1', person: focus },
        ...(spouse ? [{ label: 'PARTNER 2', person: spouse }] : []),
      ].forEach(({ label, person }) => {
        const redacted = privacy === 'mask_living' && person.isLiving;
        addSectionHeader(label, formatDisplayName(person, privacy));
        addParagraph(`Life Span: ${formatLifeSpan(person, privacy)}`, { size: 9.5, gapAfter: 3 });
        if (!redacted && includes.vitalsAndBio) {
          if (person.birthPlace) addParagraph(`Birthplace: ${person.birthPlace}`, { size: 9.3, gapAfter: 3 });
          if (!person.isLiving && person.deathPlace)
            addParagraph(`Place of Death: ${person.deathPlace}`, { size: 9.3, gapAfter: 3 });
          if (person.occupation) addParagraph(`Occupation: ${person.occupation}`, { size: 9.3, gapAfter: 3 });
        }
        if (person.parentIds.length > 0) {
          addParagraph(`Parents: ${person.parentIds.map(nameOf).join(' & ')}`, {
            size: 9.3,
            gapAfter: 8,
          });
        }
      });

      // Children Table
      const children = filtered.includedPeople
        .filter(
          (p) =>
            p.id !== focus.id &&
            p.id !== spouse?.id &&
            (p.parentIds.includes(focus.id) || (spouse ? p.parentIds.includes(spouse.id) : false))
        )
        .sort((a, b) => (extractYearFromText(a.birthDate) ?? 9999) - (extractYearFromText(b.birthDate) ?? 9999));

      addSectionHeader('CHILDREN', `Documented Children (${children.length})`);
      if (children.length === 0) {
        addParagraph('No children are recorded for this union.', { italic: true, color: [113, 113, 122] });
      } else {
        children.forEach((child, idx) => {
          ensureSpace(44);
          const spNames = child.spouseIds
            .map((sid) => personMap.get(sid))
            .filter((p): p is Person => Boolean(p))
            .map((p) => formatShortName(p, privacy));
          addParagraph(
            `${idx + 1}. ${formatDisplayName(child, privacy)}  (${child.gender}) — ${formatLifeSpan(
              child,
              privacy
            )}`,
            { bold: true, size: 9.8, gapAfter: 2 }
          );
          const sub = [
            privacy !== 'mask_living' || !child.isLiving ? child.birthPlace && `b. ${child.birthPlace}` : '',
            spNames.length > 0 ? `Spouse(s): ${spNames.join(', ')}` : '',
          ]
            .filter(Boolean)
            .join('  ·  ');
          if (sub) {
            addParagraph(sub, { size: 8.6, color: [82, 82, 91], indent: 14, gapAfter: 6 });
          }
        });
      }

      // Family Residences & Citations
      const groupResidences = filtered.includedResidences.filter(
        (r) =>
          r.linkedPersonIds.includes(focus.id) ||
          (spouse ? r.linkedPersonIds.includes(spouse.id) : false)
      );
      if (groupResidences.length > 0) {
        addSectionHeader('HOUSEHOLD RESIDENCES', 'Documented Family Homes');
        groupResidences.forEach((r) =>
          addParagraph(
            `${r.label} (${r.homeType})${r.cityRegion ? ` · ${r.cityRegion}` : ''}${
              r.yearsLived ? ` · ${r.yearsLived}` : ''
            }`,
            { size: 9.4 }
          )
        );
      }

      const relevantIds = new Set([focus.id, ...(spouse ? [spouse.id] : []), ...children.map((c) => c.id)]);
      const groupCitations = filtered.includedCitations.filter((c) => relevantIds.has(c.personId));
      addCitationsBlock(groupCitations, 'Family Group Source Citations');
    }
  } else if (config.reportType === 'ancestor_chart') {
    const focus = filtered.focusPerson;
    drawPageTopAccent();
    if (!focus) {
      addParagraph('No accessible ancestor found to root the pedigree chart.', { italic: true });
    } else {
      const bySlot = drawPedigreeDiagramOnPage(
        doc,
        focus,
        filtered.allAccessiblePeople,
        privacy,
        reportTitle,
        `${dataset.tree.title} · 4-Generation Pedigree Diagram for ${formatDisplayName(focus, privacy)}`,
        74,
        3
      );

      // Extended Ahnentafel Index Page (portrait or landscape continuation)
      doc.addPage('letter', 'portrait');
      drawPageTopAccent();
      y = 58;
      addSectionHeader(
        'AHNENTAFEL ANCESTOR INDEX',
        `Direct Ancestors of ${formatDisplayName(focus, privacy)}`
      );

      // Build BFS Ahnentafel up to 7 generations using actual recorded parents
      const ahnQueue: Array<{ slot: number; gen: number; person: Person }> = [
        { slot: 1, gen: 1, person: focus },
      ];
      const rows: Array<{ slot: number; gen: number; person: Person }> = [];
      const seenSlots = new Set<number>();
      while (ahnQueue.length > 0 && rows.length < 120) {
        const cur = ahnQueue.shift()!;
        if (seenSlots.has(cur.slot)) continue;
        seenSlots.add(cur.slot);
        rows.push(cur);
        if (cur.gen < 7) {
          const parents = cur.person.parentIds
            .map((id) => personMap.get(id))
            .filter((p): p is Person => Boolean(p));
          if (parents[0]) ahnQueue.push({ slot: cur.slot * 2, gen: cur.gen + 1, person: parents[0] });
          if (parents[1]) ahnQueue.push({ slot: cur.slot * 2 + 1, gen: cur.gen + 1, person: parents[1] });
        }
      }

      rows.sort((a, b) => a.slot - b.slot);
      rows.forEach((row) => {
        const redacted = privacy === 'mask_living' && row.person.isLiving;
        const places = !redacted
          ? [row.person.birthPlace && `b. ${row.person.birthPlace}`, row.person.deathPlace && `d. ${row.person.deathPlace}`]
              .filter(Boolean)
              .join(' · ')
          : '';
        addParagraph(
          `#${row.slot} (Gen ${row.gen}): ${formatDisplayName(row.person, privacy)} — ${formatLifeSpan(
            row.person,
            privacy
          )}${places ? `  |  ${places}` : ''}`,
          { size: 9.4, gapAfter: 4 }
        );
      });

      const ancestorPersonIds = new Set(rows.map((r) => r.person.id));
      addCitationsBlock(
        filtered.includedCitations.filter((c) => ancestorPersonIds.has(c.personId)),
        'Pedigree Source Citations'
      );
      void bySlot;
    }
  } else if (config.reportType === 'descendant_chart') {
    const focus = filtered.focusPerson;
    drawPageTopAccent();
    if (!focus) {
      addParagraph('No accessible ancestor found to root the descendant chart.', { italic: true });
    } else {
      drawDescendantTreeDiagramOnPage(
        doc,
        focus,
        filtered.allAccessiblePeople,
        filtered.includedMarriages,
        privacy,
        reportTitle,
        `${dataset.tree.title} · Multi-Generation Descendant Diagram from ${formatDisplayName(focus, privacy)}`
      );

      // Detailed NGSQ Register pages
      doc.addPage('letter', 'portrait');
      drawPageTopAccent();
      y = 58;
      const entries = buildDescendantRegister(
        focus,
        filtered.allAccessiblePeople,
        filtered.includedMarriages,
        7
      );
      addSectionHeader(
        'NGSQ DESCENDANT REGISTER',
        `Descendants of ${formatDisplayName(focus, privacy)} (${entries.length} individuals)`
      );

      let currentGen = 0;
      entries.forEach((entry) => {
        if (entry.generation !== currentGen) {
          currentGen = entry.generation;
          ensureSpace(34);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(20, 83, 45);
          doc.text(`GENERATION ${currentGen}`, margin, y);
          y += 14;
        }

        const redacted = privacy === 'mask_living' && entry.person.isLiving;
        const spouseTxt =
          entry.spouses.length > 0
            ? ` · m. ${entry.spouses.map((s) => formatShortName(s, privacy)).join(', ')}`
            : '';
        addParagraph(
          `${entry.number}. ${formatDisplayName(entry.person, privacy)} (${formatLifeSpan(
            entry.person,
            privacy
          )})${spouseTxt}`,
          { bold: true, size: 9.8, gapAfter: 2 }
        );
        if (!redacted && includes.vitalsAndBio) {
          const places = [
            entry.person.birthPlace ? `Born: ${entry.person.birthPlace}` : '',
            !entry.person.isLiving && entry.person.deathPlace ? `Died: ${entry.person.deathPlace}` : '',
            entry.children.length > 0
              ? `Children: ${entry.children.map((c) => formatShortName(c, privacy)).join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('  ·  ');
          if (places) {
            addParagraph(places, { size: 8.7, color: [82, 82, 91], indent: 16, gapAfter: 5 });
          }
        }
      });

      const descIds = new Set(entries.map((e) => e.person.id));
      addCitationsBlock(
        filtered.includedCitations.filter((c) => descIds.has(c.personId)),
        'Descendant Lineage Citations'
      );
    }
  } else if (config.reportType === 'family_timeline') {
    addReportBannerHeader(
      `${dataset.tree.title} · Chronological Family Events (${filtered.includedPeople.length} selected members)`
    );

    interface TimelineEntry {
      year: number | null;
      dateLabel: string;
      category: string;
      title: string;
      details?: string;
    }
    const items: TimelineEntry[] = [];

    if (includes.vitalsAndBio) {
      filtered.includedPeople.forEach((p) => {
        if (privacy === 'mask_living' && p.isLiving) return;
        const name = formatShortName(p, privacy);
        if (p.birthDate) {
          items.push({
            year: extractYearFromText(p.birthDate),
            dateLabel: p.birthDate,
            category: 'BIRTH',
            title: `Birth of ${name}`,
            details: p.birthPlace ? `Location: ${p.birthPlace}` : undefined,
          });
        }
        if (!p.isLiving && p.deathDate) {
          items.push({
            year: extractYearFromText(p.deathDate),
            dateLabel: p.deathDate,
            category: 'DEATH',
            title: `Passing of ${name}`,
            details: p.deathPlace ? `Location: ${p.deathPlace}` : undefined,
          });
        }
      });
    }

    filtered.includedMarriages.forEach((m) => {
      const spA = personMap.get(m.spouseAId);
      const spB = personMap.get(m.spouseBId);
      if (privacy === 'mask_living' && (spA?.isLiving || spB?.isLiving)) return;
      if (m.marriageDate) {
        items.push({
          year: extractYearFromText(m.marriageDate),
          dateLabel: m.marriageDate,
          category: 'MARRIAGE',
          title: `${formatShortName(spA, privacy)} & ${formatShortName(spB, privacy)}`,
          details: [m.status, m.marriagePlace].filter(Boolean).join(' · '),
        });
      }
    });

    filtered.includedStories.forEach((s) =>
      items.push({
        year: s.year,
        dateLabel: String(s.year),
        category: 'CHRONICLE',
        title: s.title,
        details: [s.location, s.content.slice(0, 260)].filter(Boolean).join(' — '),
      })
    );

    filtered.includedVoyages.forEach((v) =>
      items.push({
        year: extractYearFromText(v.arrivalDate || v.departureDate || v.naturalizationDate),
        dateLabel: v.arrivalDate || v.departureDate || v.naturalizationDate || 'Undated',
        category: 'VOYAGE',
        title: v.title,
        details: [v.shipOrRoute, v.departurePort && `From ${v.departurePort}`, v.arrivalPort && `To ${v.arrivalPort}`]
          .filter(Boolean)
          .join(' · '),
      })
    );

    filtered.includedMilitary.forEach((m) =>
      items.push({
        year: extractYearFromText(m.serviceDates),
        dateLabel: m.serviceDates || 'Service date unrecorded',
        category: 'MILITARY',
        title: `${nameOf(m.personId)} — ${m.branch} (${m.conflict})`,
        details: [m.rank, m.unit, m.stations].filter(Boolean).join(' · '),
      })
    );

    filtered.includedMilestones.forEach((ms) =>
      items.push({
        year: extractYearFromText(ms.yearRange),
        dateLabel: ms.yearRange || 'Undated',
        category: ms.milestoneType.toUpperCase(),
        title: `${nameOf(ms.personId)} — ${ms.title}`,
        details: [ms.institution, ms.location].filter(Boolean).join(' · '),
      })
    );

    filtered.includedResidences.forEach((r) =>
      items.push({
        year: extractYearFromText(r.yearsLived),
        dateLabel: r.yearsLived || 'Undated',
        category: 'RESIDENCE',
        title: r.label,
        details: [r.cityRegion, r.address].filter(Boolean).join(' · '),
      })
    );

    filtered.includedClippings.forEach((c) =>
      items.push({
        year: extractYearFromText(c.publishDate),
        dateLabel: c.publishDate || 'Undated',
        category: 'PRESS',
        title: c.title,
        details: [c.publication, c.transcript?.slice(0, 180)].filter(Boolean).join(' — '),
      })
    );

    filtered.includedEstates.forEach((e) =>
      items.push({
        year: extractYearFromText(e.recordDate),
        dateLabel: e.recordDate || 'Undated',
        category: 'ESTATE',
        title: `${e.title} (${e.recordType})`,
        details: [e.location, e.valueNote].filter(Boolean).join(' · '),
      })
    );

    filtered.includedEvents.forEach((ev) =>
      items.push({
        year: extractYearFromText(ev.eventDate),
        dateLabel: ev.eventDate,
        category: ev.eventType.toUpperCase(),
        title: ev.title,
        details: [ev.location, ev.description?.slice(0, 180)].filter(Boolean).join(' · '),
      })
    );

    const dated = items
      .filter((i) => i.year !== null)
      .sort((a, b) => (a.year ?? 0) - (b.year ?? 0));
    const undated = items.filter((i) => i.year === null);

    addSectionHeader('CHRONOLOGY', `Dated Timeline (${dated.length} recorded milestones)`);
    if (dated.length === 0) {
      addParagraph('No dated family events are recorded for the selected members.', {
        italic: true,
        color: [113, 113, 122],
      });
    } else {
      dated.forEach((item) => {
        ensureSpace(34);
        addParagraph(`[${item.dateLabel}]  ${item.category} — ${item.title}`, {
          bold: true,
          size: 9.8,
          gapAfter: item.details ? 2 : 6,
        });
        if (item.details) {
          addParagraph(item.details, { size: 8.8, color: [82, 82, 91], indent: 14, gapAfter: 6 });
        }
      });
    }

    if (undated.length > 0) {
      addSectionHeader('UNDATED RECORDS', `Additional Documented Records Without Dates (${undated.length})`);
      undated.forEach((item) => {
        addParagraph(`${item.category} — ${item.title}${item.details ? ` (${item.details})` : ''}`, {
          size: 9.2,
        });
      });
    }
  } else if (config.reportType === 'historical_records') {
    addReportBannerHeader(
      `${dataset.tree.title} · Authorized Historical Record Collections (${filtered.includedPeople.length} members in scope)`
    );

    // Inventory summary box
    const counts: [string, number][] = [
      ['Military Service Records', filtered.includedMilitary.length],
      ['Cemetery & Burial Records', filtered.includedBurials.length],
      ['Immigration & Voyages', filtered.includedVoyages.length],
      ['Residences & Homesteads', filtered.includedResidences.length],
      ['Estates, Wills & Deeds', filtered.includedEstates.length],
      ['Career & Education Milestones', filtered.includedMilestones.length],
      ['Newspaper Clippings', filtered.includedClippings.length],
      ['Oral History Interviews', filtered.includedInterviews.length],
      ['Family Chronicles', filtered.includedStories.length],
    ];
    addSectionHeader('COLLECTION INVENTORY', 'Recorded Database Counts');
    counts.forEach(([lbl, cnt]) => {
      addParagraph(`${lbl}: ${cnt}`, { size: 9.4, gapAfter: 2 });
    });
    y += 8;

    if (filtered.includedMilitary.length > 0) {
      addSectionHeader('MILITARY', 'Military Service & Honor Roll');
      filtered.includedMilitary.forEach((m) => {
        addParagraph(
          `${nameOf(m.personId)} — ${m.branch} (${m.conflict})${m.rank ? ` · Rank: ${m.rank}` : ''}${
            m.unit ? ` · Unit: ${m.unit}` : ''
          }${m.serviceDates ? ` · ${m.serviceDates}` : ''}`,
          { bold: true, size: 9.6, gapAfter: 2 }
        );
        if (m.medals || m.stations || m.notes) {
          addParagraph(
            [m.medals && `Honors: ${m.medals}`, m.stations && `Stations: ${m.stations}`, m.notes]
              .filter(Boolean)
              .join(' · '),
            { size: 8.8, color: [82, 82, 91], indent: 12, gapAfter: 6 }
          );
        }
      });
    }

    if (filtered.includedBurials.length > 0) {
      addSectionHeader('CEMETERY & BURIALS', 'Burial & Memorial Registry');
      filtered.includedBurials.forEach((b) => {
        addParagraph(
          `${nameOf(b.personId)} — ${b.cemeteryName}${b.isVeteran ? ' (Veteran)' : ''}${
            b.cemeteryLocation ? ` · ${b.cemeteryLocation}` : ''
          }${b.plotInfo ? ` · Plot: ${b.plotInfo}` : ''}${b.burialDate ? ` · ${b.burialDate}` : ''}`,
          { bold: true, size: 9.6, gapAfter: 2 }
        );
        if (b.inscription || b.notes) {
          addParagraph(
            [b.inscription && `"${b.inscription}"`, b.notes].filter(Boolean).join(' — '),
            { size: 8.8, italic: true, color: [82, 82, 91], indent: 12, gapAfter: 6 }
          );
        }
      });
    }

    if (filtered.includedVoyages.length > 0) {
      addSectionHeader('MIGRATION', 'Immigration Voyages & Ship Manifests');
      filtered.includedVoyages.forEach((v) => {
        addParagraph(
          `${v.title}${v.shipOrRoute ? ` · ${v.shipOrRoute}` : ''}${
            v.arrivalDate ? ` · Arrived: ${v.arrivalDate}` : ''
          }`,
          { bold: true, size: 9.6, gapAfter: 2 }
        );
        const meta = [
          v.departurePort && `Departed: ${v.departurePort} ${v.departureDate || ''}`,
          v.arrivalPort && `Arrived: ${v.arrivalPort}`,
          v.naturalizationDate && `Naturalized: ${v.naturalizationDate}`,
          v.linkedPersonIds.length > 0 && `Passengers: ${v.linkedPersonIds.map(nameOf).join(', ')}`,
          v.manifestNotes,
        ]
          .filter(Boolean)
          .join(' · ');
        if (meta) addParagraph(meta, { size: 8.8, color: [82, 82, 91], indent: 12, gapAfter: 6 });
      });
    }

    if (filtered.includedResidences.length > 0) {
      addSectionHeader('RESIDENCES', 'Family Homes & Homesteads');
      filtered.includedResidences.forEach((r) => {
        addParagraph(
          `${r.label} [${r.homeType}]${r.yearsLived ? ` · ${r.yearsLived}` : ''}`,
          { bold: true, size: 9.6, gapAfter: 2 }
        );
        const meta = [
          r.address,
          r.cityRegion,
          r.linkedPersonIds.length > 0 && `Residents: ${r.linkedPersonIds.map(nameOf).join(', ')}`,
          r.notes,
        ]
          .filter(Boolean)
          .join(' · ');
        if (meta) addParagraph(meta, { size: 8.8, color: [82, 82, 91], indent: 12, gapAfter: 6 });
      });
    }

    if (filtered.includedEstates.length > 0) {
      addSectionHeader('ESTATES & PROBATE', 'Wills, Deeds & Property Ledgers');
      filtered.includedEstates.forEach((e) => {
        addParagraph(
          `${e.title} [${e.recordType.toUpperCase()}]${e.recordDate ? ` · ${e.recordDate}` : ''}`,
          { bold: true, size: 9.6, gapAfter: 2 }
        );
        const meta = [
          e.location,
          e.valueNote && `Value: ${e.valueNote}`,
          e.linkedPersonIds.length > 0 && `Named: ${e.linkedPersonIds.map(nameOf).join(', ')}`,
          e.transcript?.slice(0, 320),
        ]
          .filter(Boolean)
          .join(' · ');
        if (meta) addParagraph(meta, { size: 8.8, color: [82, 82, 91], indent: 12, gapAfter: 6 });
      });
    }

    if (filtered.includedMilestones.length > 0) {
      addSectionHeader('CAREER & EDUCATION', 'Schools, Trades & Achievements');
      filtered.includedMilestones.forEach((ms) =>
        addParagraph(
          `${nameOf(ms.personId)}: ${ms.title} [${ms.milestoneType}]${
            ms.institution ? ` — ${ms.institution}` : ''
          }${ms.yearRange ? ` (${ms.yearRange})` : ''}${ms.location ? ` · ${ms.location}` : ''}`,
          { size: 9.3 }
        )
      );
    }

    if (filtered.includedClippings.length > 0) {
      addSectionHeader('NEWSPAPER ARCHIVE', 'Press Clippings & Notices');
      filtered.includedClippings.forEach((cl) => {
        addParagraph(
          `${cl.title} [${cl.clippingType.toUpperCase()}]${cl.publication ? ` · ${cl.publication}` : ''}${
            cl.publishDate ? ` (${cl.publishDate})` : ''
          }`,
          { bold: true, size: 9.5, gapAfter: 2 }
        );
        if (cl.transcript) {
          addParagraph(cl.transcript.slice(0, 420), {
            size: 8.8,
            serif: true,
            indent: 12,
            gapAfter: 6,
          });
        }
      });
    }

    if (filtered.includedInterviews.length > 0) {
      addSectionHeader('ORAL HISTORY', 'Recorded Family Interviews');
      filtered.includedInterviews.forEach((iv) => {
        addParagraph(
          `${nameOf(iv.personId)} — ${iv.question}${iv.interviewDate ? ` (${iv.interviewDate})` : ''}`,
          { bold: true, size: 9.5, gapAfter: 2 }
        );
        addParagraph(iv.answer.slice(0, 500), {
          size: 9.1,
          serif: true,
          indent: 12,
          gapAfter: 6,
        });
      });
    }

    addCitationsBlock(filtered.includedCitations);
  } else if (config.reportType === 'photos_documents') {
    addReportBannerHeader(
      `${dataset.tree.title} · Authorized Photograph & Document Plates (${filtered.includedPhotos.length} photos, ${filtered.includedHeirlooms.length} heirlooms)`
    );

    const visualItems: Array<{
      title: string;
      meta: string;
      caption?: string;
      imageSrc?: string;
    }> = [];

    filtered.includedPhotos.forEach((ph) => {
      const tagged = ph.taggedPersonIds.map(nameOf).join(', ');
      visualItems.push({
        title: ph.title || ph.caption || 'Archival Family Photograph',
        meta: [ph.dateTaken ? `Date: ${ph.dateTaken}` : '', ph.location, tagged && `Pictured: ${tagged}`]
          .filter(Boolean)
          .join(' · '),
        caption: ph.title && ph.caption ? ph.caption : undefined,
        imageSrc: ph.imageData,
      });
    });

    filtered.includedHeirlooms.forEach((h) => {
      visualItems.push({
        title: `${h.title} (Heirloom — ${h.category})`,
        meta: [
          h.originYear ? `Origin: ${h.originYear}` : '',
          h.caretaker ? `Caretaker: ${h.caretaker}` : '',
          h.location,
        ]
          .filter(Boolean)
          .join(' · '),
        caption: h.story,
        imageSrc: h.imageData,
      });
    });

    filtered.includedBurials
      .filter((b) => Boolean(b.imageData))
      .forEach((b) => {
        visualItems.push({
          title: `Memorial / Gravestone — ${nameOf(b.personId)}`,
          meta: [b.cemeteryName, b.cemeteryLocation, b.plotInfo].filter(Boolean).join(' · '),
          caption: b.inscription,
          imageSrc: b.imageData,
        });
      });

    filtered.includedClippings.forEach((c) => {
      visualItems.push({
        title: `Document / Clipping — ${c.title}`,
        meta: [c.clippingType.toUpperCase(), c.publication, c.publishDate, c.sourceUrl]
          .filter(Boolean)
          .join(' · '),
        caption: c.transcript,
        imageSrc: c.imageData,
      });
    });

    filtered.includedEstates.forEach((e) => {
      visualItems.push({
        title: `Estate Document — ${e.title}`,
        meta: [e.recordType.toUpperCase(), e.recordDate, e.location].filter(Boolean).join(' · '),
        caption: e.transcript,
        imageSrc: e.imageData,
      });
    });

    renderPhotoCardsGrid(visualItems);
  } else if (config.reportType === 'source_citations') {
    addReportBannerHeader(
      `${dataset.tree.title} · Source Citations & Research References (${filtered.includedCitations.length} citations, ${filtered.includedSearchLogs.length} archive logs)`
    );

    if (filtered.includedCitations.length === 0) {
      addParagraph('No source citations match the selected relatives and privacy settings.', {
        italic: true,
        color: [113, 113, 122],
      });
    } else {
      const grouped = {
        primary: filtered.includedCitations.filter((c) => c.confidence === 'primary'),
        secondary: filtered.includedCitations.filter((c) => c.confidence === 'secondary'),
        unverified: filtered.includedCitations.filter((c) => c.confidence === 'unverified'),
      };
      if (grouped.primary.length > 0) addCitationsBlock(grouped.primary, 'Primary Evidence Citations');
      if (grouped.secondary.length > 0) addCitationsBlock(grouped.secondary, 'Secondary Evidence Citations');
      if (grouped.unverified.length > 0) addCitationsBlock(grouped.unverified, 'Unverified / Working Citations');
    }

    if (filtered.includedSearchLogs.length > 0) {
      addSectionHeader('RESEARCH LOGS', 'Archive Search References');
      filtered.includedSearchLogs.forEach((log) => {
        addParagraph(
          `[${log.outcome.toUpperCase()}] ${log.repository} — "${log.searchQuery}"${
            log.personId ? ` (${nameOf(log.personId)})` : ''
          }${log.searchDate ? ` · ${log.searchDate}` : ''}`,
          { bold: true, size: 9.2, gapAfter: 2 }
        );
        if (log.notes) {
          addParagraph(log.notes, { size: 8.6, color: [82, 82, 91], indent: 12, gapAfter: 5 });
        }
      });
    }
  } else {
    // ========================================================================
    // COMPLETE FAMILY HISTORY BOOK
    // ========================================================================
    const { pageW, pageH, maxW } = getPageDims();
    const startBookChapter = (numeral: string, title: string): number => {
      doc.addPage('letter', 'portrait');
      drawPageTopAccent();
      const pg = doc.getNumberOfPages();
      y = 70;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(20, 83, 45);
      doc.text(`CHAPTER ${numeral}`, margin, y);
      y += 20;
      doc.setFont('times', 'bold');
      doc.setFontSize(21);
      doc.setTextColor(24, 24, 27);
      doc.text(title, margin, y);
      y += 10;
      doc.setDrawColor(20, 83, 45);
      doc.setLineWidth(1.2);
      doc.line(margin, y, margin + 62, y);
      doc.setDrawColor(212, 212, 216);
      doc.setLineWidth(0.5);
      doc.line(margin + 68, y, pageW - margin, y);
      y += 24;
      return pg;
    };

    // Cover Page
    doc.setFillColor(6, 78, 59);
    doc.rect(0, 0, pageW, 14, 'F');
    doc.rect(0, pageH - 14, pageW, 14, 'F');
    doc.setDrawColor(20, 83, 45);
    doc.setLineWidth(0.8);
    doc.rect(34, 34, pageW - 68, pageH - 68);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(20, 83, 45);
    doc.text('HERITAGE LEDGER  ·  COMPLETE FAMILY HISTORY EDITION', pageW / 2, 170, {
      align: 'center',
    });

    doc.setFont('times', 'bold');
    doc.setFontSize(30);
    doc.setTextColor(24, 24, 27);
    const coverTitleLines = doc.splitTextToSize(reportTitle, maxW - 44);
    doc.text(coverTitleLines, pageW / 2, 232, { align: 'center' });

    const sepY = 232 + coverTitleLines.length * 34;
    doc.setDrawColor(161, 161, 170);
    doc.line(pageW / 2 - 54, sepY, pageW / 2 + 54, sepY);

    if (dataset.tree.description) {
      doc.setFont('times', 'italic');
      doc.setFontSize(12);
      doc.setTextColor(82, 82, 91);
      const dLines = doc.splitTextToSize(dataset.tree.description, maxW - 72);
      doc.text(dLines, pageW / 2, sepY + 30, { align: 'center' });
    }

    const realYears = filtered.includedPeople
      .filter((p) => privacy !== 'mask_living' || !p.isLiving)
      .map((p) => extractYearFromText(p.birthDate))
      .filter((yr): yr is number => yr !== null);
    const spanText =
      realYears.length > 0 ? `${Math.min(...realYears)} – ${Math.max(...realYears)}` : 'Recorded Family Lineage';

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.setTextColor(63, 63, 70);
    doc.text(spanText, pageW / 2, pageH - 166, { align: 'center' });
    doc.setFontSize(9);
    doc.setTextColor(113, 113, 122);
    doc.text(
      `${filtered.includedPeople.length} Relatives  ·  ${filtered.includedMarriages.length} Unions  ·  ${filtered.includedPhotos.length} Photos  ·  ${filtered.includedCitations.length} Citations`,
      pageW / 2,
      pageH - 140,
      { align: 'center' }
    );
    doc.text(
      `Compiled ${new Date().toLocaleDateString()} · ${
        privacy === 'exclude_living'
          ? 'Living Relatives Excluded'
          : privacy === 'mask_living'
          ? 'Living-Person Privacy Mode Active'
          : 'Authorized Full Archive'
      }`,
      pageW / 2,
      pageH - 118,
      { align: 'center' }
    );

    // TOC Placeholder Page
    doc.addPage('letter', 'portrait');
    drawPageTopAccent();
    const tocPage = doc.getNumberOfPages();

    // Chapter I: Overview
    const ch1Page = startBookChapter('I', 'Family Overview & Lineage Summary');
    const livingInSelection = filtered.includedPeople.filter((p) => p.isLiving).length;
    const overviewStats: [string, string][] = [
      ['Selected Family Members', String(filtered.includedPeople.length)],
      ['Living / Deceased in Report', `${livingInSelection} living · ${filtered.includedPeople.length - livingInSelection} deceased`],
      ['Documented Unions', String(filtered.includedMarriages.length)],
      ['Documented Birth Span', spanText],
      ['Photographs & Heirlooms', String(filtered.includedPhotos.length + filtered.includedHeirlooms.length)],
      ['Historical Records', String(filtered.includedMilitary.length + filtered.includedBurials.length + filtered.includedVoyages.length + filtered.includedResidences.length + filtered.includedEstates.length + filtered.includedClippings.length)],
      ['Source Citations', String(filtered.includedCitations.length)],
    ];
    overviewStats.forEach(([lbl, val]) => {
      doc.setFillColor(244, 244, 245);
      doc.rect(margin, y - 10, maxW, 22, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(63, 63, 70);
      doc.text(lbl, margin + 10, y + 4);
      doc.setFont('times', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(24, 24, 27);
      doc.text(val, pageW - margin - 10, y + 4, { align: 'right' });
      y += 27;
    });

    // Chapter II: Family Tree Diagrams (if enabled & focus person available)
    let ch2Page: number | null = null;
    if (includes.diagrams && filtered.focusPerson) {
      doc.addPage('letter', 'landscape');
      drawPageTopAccent();
      ch2Page = doc.getNumberOfPages();
      drawPedigreeDiagramOnPage(
        doc,
        filtered.focusPerson,
        filtered.allAccessiblePeople,
        privacy,
        `Ancestor Pedigree — ${formatDisplayName(filtered.focusPerson, privacy)}`,
        `${dataset.tree.title} · Ahnentafel Generations #1–#15`,
        72,
        3
      );

      doc.addPage('letter', 'landscape');
      drawPageTopAccent();
      drawDescendantTreeDiagramOnPage(
        doc,
        filtered.focusPerson,
        filtered.allAccessiblePeople,
        filtered.includedMarriages,
        privacy,
        `Descendant Tree — ${formatDisplayName(filtered.focusPerson, privacy)}`,
        `${dataset.tree.title} · Documented Descendants`,
      );
    }

    // Chapter III: Member Biographies & Directory
    const ch3Page = startBookChapter('III', 'Family Member Directory & Biographies');
    const sortedDirectory = [...filtered.includedPeople].sort((a, b) => {
      const ya = extractYearFromText(a.birthDate) ?? 9999;
      const yb = extractYearFromText(b.birthDate) ?? 9999;
      if (ya !== yb) return ya - yb;
      return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`);
    });
    sortedDirectory.forEach((p) => {
      const redacted = privacy === 'mask_living' && p.isLiving;
      ensureSpace(redacted ? 42 : 76);
      addParagraph(`${formatDisplayName(p, privacy)}  —  ${formatLifeSpan(p, privacy)}`, {
        bold: true,
        serif: true,
        size: 12,
        gapAfter: 2,
      });
      const meta: string[] = [];
      if (!redacted && includes.vitalsAndBio) {
        if (p.birthPlace) meta.push(`Born: ${p.birthPlace}`);
        if (!p.isLiving && p.deathPlace) meta.push(`Died: ${p.deathPlace}`);
        if (p.occupation) meta.push(`Occupation: ${p.occupation}`);
      }
      if (p.parentIds.length > 0) {
        const pNames = p.parentIds.filter((pid) => personMap.has(pid)).map(nameOf);
        if (pNames.length > 0) meta.push(`Parents: ${pNames.join(' & ')}`);
      }
      if (p.spouseIds.length > 0) {
        const sNames = p.spouseIds.filter((sid) => personMap.has(sid)).map(nameOf);
        if (sNames.length > 0) meta.push(`Spouse(s): ${sNames.join(', ')}`);
      }
      if (meta.length > 0) {
        addParagraph(meta.join('  ·  '), { size: 8.8, color: [82, 82, 91], gapAfter: 3 });
      }
      if (!redacted && includes.vitalsAndBio && p.bio) {
        addParagraph(p.bio.slice(0, 750), { size: 9.5, serif: true, gapAfter: 8 });
      } else {
        y += 4;
      }
    });

    // Chapter IV: Chronicles & Stories
    let ch4Page: number | null = null;
    if (filtered.includedStories.length > 0) {
      ch4Page = startBookChapter('IV', 'Family Chronicles & Stories');
      [...filtered.includedStories]
        .sort((a, b) => a.year - b.year)
        .forEach((s) => {
          addParagraph(`${s.year} — ${s.title}${s.location ? ` (${s.location})` : ''}`, {
            bold: true,
            serif: true,
            size: 12.5,
            gapAfter: 3,
          });
          addParagraph(s.content.slice(0, 1800), { serif: true, size: 9.8, gapAfter: 12 });
        });
    }

    // Chapter V: Photographs & Heirlooms
    let ch5Page: number | null = null;
    if (filtered.includedPhotos.length + filtered.includedHeirlooms.length > 0) {
      ch5Page = startBookChapter('V', 'Photographs, Heirlooms & Document Plates');
      renderPhotoCardsGrid([
        ...filtered.includedPhotos.map((ph) => ({
          title: ph.title || ph.caption || 'Family Photograph',
          meta: [ph.dateTaken ? `Date: ${ph.dateTaken}` : '', ph.location].filter(Boolean).join(' · '),
          caption: ph.title && ph.caption ? ph.caption : undefined,
          imageSrc: ph.imageData,
        })),
        ...filtered.includedHeirlooms.map((h) => ({
          title: `${h.title} (${h.category})`,
          meta: [h.originYear && `Origin: ${h.originYear}`, h.caretaker && `Keeper: ${h.caretaker}`]
            .filter(Boolean)
            .join(' · '),
          caption: h.story,
          imageSrc: h.imageData,
        })),
      ]);
    }

    // Chapter VI: Historical Records Appendix
    let ch6Page: number | null = null;
    if (
      filtered.includedMilitary.length +
        filtered.includedBurials.length +
        filtered.includedVoyages.length +
        filtered.includedResidences.length +
        filtered.includedEstates.length +
        filtered.includedClippings.length >
      0
    ) {
      ch6Page = startBookChapter('VI', 'Historical Record Collections');
      filtered.includedMilitary.forEach((m) =>
        addParagraph(
          `Military: ${nameOf(m.personId)} · ${m.branch} (${m.conflict})${m.rank ? ` · ${m.rank}` : ''}${
            m.serviceDates ? ` · ${m.serviceDates}` : ''
          }`,
          { size: 9.3 }
        )
      );
      filtered.includedBurials.forEach((b) =>
        addParagraph(
          `Burial: ${nameOf(b.personId)} · ${b.cemeteryName}${
            b.cemeteryLocation ? ` (${b.cemeteryLocation})` : ''
          }${b.plotInfo ? ` · Plot ${b.plotInfo}` : ''}`,
          { size: 9.3 }
        )
      );
      filtered.includedVoyages.forEach((v) =>
        addParagraph(
          `Voyage: ${v.title}${v.shipOrRoute ? ` · ${v.shipOrRoute}` : ''}${
            v.arrivalDate ? ` · ${v.arrivalDate}` : ''
          }`,
          { size: 9.3 }
        )
      );
      filtered.includedResidences.forEach((r) =>
        addParagraph(
          `Residence: ${r.label}${r.cityRegion ? ` · ${r.cityRegion}` : ''}${
            r.yearsLived ? ` (${r.yearsLived})` : ''
          }`,
          { size: 9.3 }
        )
      );
      filtered.includedEstates.forEach((e) =>
        addParagraph(
          `Estate: ${e.title} (${e.recordType})${e.recordDate ? ` · ${e.recordDate}` : ''}`,
          { size: 9.3 }
        )
      );
      filtered.includedClippings.forEach((c) =>
        addParagraph(
          `Press: ${c.title}${c.publication ? ` · ${c.publication}` : ''}${
            c.publishDate ? ` (${c.publishDate})` : ''
          }`,
          { size: 9.3 }
        )
      );
    }

    // Chapter VII: Master Citation Index
    let ch7Page: number | null = null;
    if (filtered.includedCitations.length > 0) {
      ch7Page = startBookChapter('VII', 'Source Citation & Reference Index');
      addCitationsBlock(filtered.includedCitations, 'Verified Documentary Sources');
    }

    // Fill Dynamic Table of Contents
    doc.setPage(tocPage);
    doc.setFont('times', 'bold');
    doc.setFontSize(22);
    doc.setTextColor(24, 24, 27);
    doc.text('Contents', margin, 86);
    doc.setDrawColor(20, 83, 45);
    doc.setLineWidth(1);
    doc.line(margin, 98, margin + 52, 98);

    const tocEntries: Array<{ label: string; page: number }> = [
      { label: 'I.  Family Overview & Lineage Summary', page: ch1Page },
    ];
    if (ch2Page) tocEntries.push({ label: 'II.  Ancestor & Descendant Tree Diagrams', page: ch2Page });
    tocEntries.push({ label: 'III.  Family Member Directory & Biographies', page: ch3Page });
    if (ch4Page) tocEntries.push({ label: 'IV.  Family Chronicles & Stories', page: ch4Page });
    if (ch5Page) tocEntries.push({ label: 'V.  Photographs, Heirlooms & Document Plates', page: ch5Page });
    if (ch6Page) tocEntries.push({ label: 'VI.  Historical Record Collections', page: ch6Page });
    if (ch7Page) tocEntries.push({ label: 'VII.  Source Citation & Reference Index', page: ch7Page });

    let tocY = 142;
    tocEntries.forEach((entry) => {
      doc.setFont('times', 'normal');
      doc.setFontSize(12.5);
      doc.setTextColor(39, 39, 42);
      doc.text(entry.label, margin, tocY);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(113, 113, 122);
      doc.text(String(entry.page), pageW - margin, tocY, { align: 'right' });
      doc.setDrawColor(228, 228, 231);
      doc.setLineDashPattern([2, 3], 0);
      doc.line(margin, tocY + 6, pageW - margin, tocY + 6);
      doc.setLineDashPattern([], 0);
      tocY += 32;
    });
  }

  // ============================================================================
  // Running Page Numbers & Institutional Footer on All Pages
  // ============================================================================
  const totalPages = doc.getNumberOfPages();
  const skipCoverFooter = config.reportType === 'complete_book' && totalPages > 1;
  const generatedLabel = new Date().toLocaleDateString();

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    if (skipCoverFooter && pageNum === 1) continue;
    doc.setPage(pageNum);
    const curW = doc.internal.pageSize.getWidth();
    const curH = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(140, 140, 150);

    if (pageNum > 1 && config.reportType !== 'ancestor_chart' && config.reportType !== 'descendant_chart') {
      doc.text(reportTitle.slice(0, 68), margin, 26);
      doc.text('Heritage Ledger', curW - margin, 26, { align: 'right' });
      doc.setDrawColor(228, 228, 231);
      doc.setLineWidth(0.4);
      doc.line(margin, 33, curW - margin, 33);
    }

    doc.text(
      `Heritage Ledger  ·  ${generatedLabel}`,
      margin,
      curH - 22
    );
    doc.text(`Page ${pageNum} of ${totalPages}`, curW - margin, curH - 22, { align: 'right' });
  }

  const slugTitle = sanitizeDownloadFilename(reportTitle, 'heritage-ledger-report');
  const privacySuffix =
    privacy === 'exclude_living' ? '-public' : privacy === 'mask_living' ? '-private' : '';
  const filename = `${slugTitle}${privacySuffix}.pdf`;
  const blob = doc.output('blob');

  return {
    doc,
    blob,
    filename,
    pageCount: totalPages,
    sizeBytes: blob.size,
    title: reportTitle,
    dataset: filtered,
  };
}

export async function generateAndDownloadFamilyReportPdf(
  dataset: FamilyReportDataset,
  config: FamilyReportConfig
): Promise<GeneratedReportResult> {
  const filtered = selectReportDataset(dataset, config);
  const preloaded = await preloadReportImages(filtered);
  const result = generateFamilyReportPdf(dataset, config, preloaded);
  triggerAndroidSafeDownload(result.blob, result.filename);
  return result;
}
