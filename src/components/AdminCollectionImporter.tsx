import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  CopyCheck,
  Database,
  Download,
  ExternalLink,
  Eye,
  FileUp,
  FolderKanban,
  Globe,
  History,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { HistoricalDocumentsArchive } from './HistoricalDocumentsArchive';
import { HistoricalRecordSources } from './HistoricalRecordSources';
import { isSafeHttpUrl } from '../lib/deepSearch';
import { parseTreeFile } from '../lib/treeImport';
import {
  apiFetchJson,
  COLLECTION_CATEGORIES,
  collectionCategoryLabel,
  getAuthHeaders,
  moduleLabel,
  type AdminCitationItem,
  type AdminOverviewData,
  type CollectionApprovalStatus,
  type CollectionCategory,
  type HistoricalCollection,
  type HistoricalDbRecord,
  type HistoricalModuleType,
  type ImportJob,
  type ImportRowError,
} from '../lib/historicalDbClient';

export type AdminPageTab =
  | 'collections'
  | 'connectors'
  | 'import'
  | 'documents'
  | 'sources'
  | 'history'
  | 'duplicates';

interface AdminCollectionImporterProps {
  adminData: AdminOverviewData | null;
  adminLoading: boolean;
  migrationVersion: string | null;
  dupStatusFilter: string;
  onChangeDupStatusFilter: (next: string) => void;
  onRefresh: () => Promise<void>;
  onStatusRefresh: () => Promise<void>;
  onBannerError: (msg: string | null) => void;
  onBannerNotice: (msg: string | null) => void;
}

interface QueuedImportRecord {
  moduleType: HistoricalModuleType;
  collectionCategory: CollectionCategory;
  fullName: string;
  firstName?: string;
  middleName?: string;
  surname?: string;
  maidenName?: string;
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  eventDate?: string;
  eventLocation?: string;
  country?: string;
  stateProvince?: string;
  county?: string;
  referenceCode?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  transcript?: string;
  isLiving?: boolean;
  isPrivate?: boolean;
  details?: Record<string, unknown>;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const clean = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || (ch === '\r' && next === '\n')) {
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = '';
      if (ch === '\r') i++;
    } else if (ch === '\r') {
      row.push(cell);
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

const APPROVAL_BADGE: Record<string, string> = {
  approved: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
  pending_review: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  rejected: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
};

const APPROVAL_LABEL: Record<string, string> = {
  approved: 'Approved',
  pending_review: 'Pending Review',
  rejected: 'Rejected',
};

export const AdminCollectionImporter: React.FC<AdminCollectionImporterProps> = ({
  adminData,
  adminLoading,
  migrationVersion,
  dupStatusFilter,
  onChangeDupStatusFilter,
  onRefresh,
  onStatusRefresh,
  onBannerError,
  onBannerNotice,
}) => {
  const [activePage, setActivePage] = useState<AdminPageTab>('collections');

  // --- Page 1: Historical Collections ---
  const [colCategoryFilter, setColCategoryFilter] = useState<'all' | CollectionCategory>('all');
  const [colStatusFilter, setColStatusFilter] = useState<'all' | CollectionApprovalStatus>('all');
  const [colSearchQuery, setColSearchQuery] = useState('');
  const [newColTitle, setNewColTitle] = useState('');
  const [newColCategory, setNewColCategory] = useState<CollectionCategory>('us_census');
  const [newColRepoId, setNewColRepoId] = useState('');
  const [newColCountry, setNewColCountry] = useState('');
  const [newColState, setNewColState] = useState('');
  const [newColCounty, setNewColCounty] = useState('');
  const [newColStartYear, setNewColStartYear] = useState('');
  const [newColEndYear, setNewColEndYear] = useState('');
  const [newColSourceUrl, setNewColSourceUrl] = useState('');
  const [newColLicenseNote, setNewColLicenseNote] = useState('');
  const [newColProtectLiving, setNewColProtectLiving] = useState(true);
  const [creatingCol, setCreatingCol] = useState(false);

  // Inspect / Review Collection modal
  const [reviewingCol, setReviewingCol] = useState<HistoricalCollection | null>(null);
  const [colRecords, setColRecords] = useState<HistoricalDbRecord[]>([]);
  const [colRecordsTotal, setColRecordsTotal] = useState(0);
  const [colRecordsLoading, setColRecordsLoading] = useState(false);
  const [colRecordsSearch, setColRecordsSearch] = useState('');
  const [reviewNotesDraft, setReviewNotesDraft] = useState('');
  const [updatingColId, setUpdatingColId] = useState<string | null>(null);

  // --- Page 2: Import Records ---
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importFormat, setImportFormat] = useState<'gedcom' | 'csv' | 'json'>('csv');
  const [importCategory, setImportCategory] = useState<CollectionCategory>('us_census');
  const [importCollectionId, setImportCollectionId] = useState('');
  const [importRepositoryId, setImportRepositoryId] = useState('');
  const [importSourceName, setImportSourceName] = useState('');
  const [importSourceUrl, setImportSourceUrl] = useState('');
  const [forcePrivateImport, setForcePrivateImport] = useState(false);
  const [queuedRecords, setQueuedRecords] = useState<QueuedImportRecord[]>([]);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });
  const [lastImportReport, setLastImportReport] = useState<{
    importedCount: number;
    duplicateCount: number;
    skippedCount: number;
    errors: string[];
    errorDetails: ImportRowError[];
  } | null>(null);

  // Live Open-Archive API Sync state
  const [syncProvider, setSyncProvider] = useState('chronicling_america');
  const [syncCategory, setSyncCategory] = useState<CollectionCategory>('historical_newspapers');
  const [syncCollectionId, setSyncCollectionId] = useState('');
  const [syncQuery, setSyncQuery] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);

  // --- Page 3: Manage Sources ---
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoLevel, setNewRepoLevel] = useState('national');
  const [newRepoCountry, setNewRepoCountry] = useState('');
  const [newRepoState, setNewRepoState] = useState('');
  const [newRepoCounty, setNewRepoCounty] = useState('');
  const [newRepoWebsite, setNewRepoWebsite] = useState('');
  const [newRepoHoldings, setNewRepoHoldings] = useState('');
  const [creatingRepo, setCreatingRepo] = useState(false);
  const [citationSearch, setCitationSearch] = useState('');
  const [citationsList, setCitationsList] = useState<AdminCitationItem[] | null>(null);
  const [citationsLoading, setCitationsLoading] = useState(false);

  // --- Page 4: Import History ---
  const [historySearch, setHistorySearch] = useState('');
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);

  // --- Page 5: Duplicate Review ---
  const [resolvingDupId, setResolvingDupId] = useState<string | null>(null);

  const defaultModuleForCategory = useCallback((cat: CollectionCategory): HistoricalModuleType => {
    return COLLECTION_CATEGORIES.find((c) => c.id === cat)?.defaultModule || 'ancestor';
  }, []);

  const filteredCollections = useMemo(() => {
    const list = adminData?.collections || [];
    const q = colSearchQuery.trim().toLowerCase();
    return list.filter((c) => {
      if (colCategoryFilter !== 'all' && (c.category || 'us_census') !== colCategoryFilter) return false;
      if (colStatusFilter !== 'all' && (c.approval_status || 'pending_review') !== colStatusFilter) return false;
      if (q) {
        const hay = `${c.title} ${c.country || ''} ${c.state_province || ''} ${c.county || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [adminData?.collections, colCategoryFilter, colSearchQuery, colStatusFilter]);

  const filteredImportJobs = useMemo(() => {
    const list = adminData?.importJobs || [];
    const q = historySearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((j) =>
      `${j.source_name} ${j.source_format} ${j.collection_category || ''} ${j.status} ${j.started_by || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [adminData?.importJobs, historySearch]);

  const activeCitations = useMemo(() => {
    const raw = citationsList ?? adminData?.citations ?? [];
    const q = citationSearch.trim().toLowerCase();
    if (!q) return raw;
    return raw.filter((c) =>
      `${c.citation_text} ${c.source_title || ''} ${c.reference_code || ''} ${c.source_url || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [adminData?.citations, citationSearch, citationsList]);

  const loadCollectionRecords = async (col: HistoricalCollection, query = '') => {
    setColRecordsLoading(true);
    try {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : '';
      const res = await apiFetchJson<{ records: HistoricalDbRecord[]; total: number }>(
        `/api/historical-db/admin/collections/${col.id}/records${qs}`
      );
      setColRecords(res.records || []);
      setColRecordsTotal(res.total || 0);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load collection records.');
    } finally {
      setColRecordsLoading(false);
    }
  };

  const openCollectionReview = (col: HistoricalCollection) => {
    setReviewingCol(col);
    setReviewNotesDraft(col.review_notes || '');
    setColRecordsSearch('');
    void loadCollectionRecords(col, '');
  };

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColTitle.trim() || creatingCol) return;
    setCreatingCol(true);
    onBannerError(null);
    onBannerNotice(null);
    try {
      await apiFetchJson('/api/historical-db/collections', {
        method: 'POST',
        body: JSON.stringify({
          title: newColTitle.trim(),
          category: newColCategory,
          moduleType: defaultModuleForCategory(newColCategory),
          repositoryId: newColRepoId || undefined,
          country: newColCountry.trim() || undefined,
          stateProvince: newColState.trim() || undefined,
          county: newColCounty.trim() || undefined,
          dateStartYear: newColStartYear.trim() || undefined,
          dateEndYear: newColEndYear.trim() || undefined,
          sourceUrl: newColSourceUrl.trim() || undefined,
          licenseNote: newColLicenseNote.trim() || undefined,
          protectLiving: newColProtectLiving,
          approvalStatus: 'pending_review',
        }),
      });
      setNewColTitle('');
      setNewColCountry('');
      setNewColState('');
      setNewColCounty('');
      setNewColStartYear('');
      setNewColEndYear('');
      setNewColSourceUrl('');
      setNewColLicenseNote('');
      onBannerNotice('Historical collection created (queued for administrator review).');
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to create collection.');
    } finally {
      setCreatingCol(false);
    }
  };

  const handleUpdateCollectionStatus = async (
    col: HistoricalCollection,
    patch: {
      approvalStatus?: CollectionApprovalStatus;
      isPublic?: boolean;
      reviewNotes?: string;
    }
  ) => {
    setUpdatingColId(col.id);
    onBannerError(null);
    try {
      const res = await apiFetchJson<{ collection: HistoricalCollection }>(
        `/api/historical-db/collections/${col.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      if (reviewingCol?.id === col.id && res.collection) {
        setReviewingCol(res.collection);
      }
      if (patch.approvalStatus === 'approved') {
        onBannerNotice(`Collection "${col.title}" approved for database search.`);
      } else if (patch.approvalStatus === 'rejected') {
        onBannerNotice(`Collection "${col.title}" marked rejected and hidden from public search.`);
      }
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to update collection.');
    } finally {
      setUpdatingColId(null);
    }
  };

  const handleDeleteCollection = async (col: HistoricalCollection) => {
    setUpdatingColId(col.id);
    try {
      await apiFetchJson(`/api/historical-db/collections/${col.id}`, { method: 'DELETE' });
      if (reviewingCol?.id === col.id) setReviewingCol(null);
      onBannerNotice(`Deleted collection "${col.title}".`);
      await onRefresh();
      await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to delete collection.');
    } finally {
      setUpdatingColId(null);
    }
  };

  const handleDeleteRecordInsideCollection = async (recordId: string) => {
    try {
      await apiFetchJson(`/api/historical-db/admin/records/${recordId}`, { method: 'DELETE' });
      if (reviewingCol) await loadCollectionRecords(reviewingCol, colRecordsSearch);
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to remove record.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    onBannerError(null);
    onBannerNotice(null);
    setLastImportReport(null);
    setQueuedRecords([]);

    const modForCat = defaultModuleForCategory(importCategory);

    try {
      const text = await file.text();
      const lowerName = file.name.toLowerCase();

      if (lowerName.endsWith('.ged') || lowerName.endsWith('.gedcom')) {
        setImportFormat('gedcom');
        const treeData = parseTreeFile(text, file.name);
        const resolvedTitle = importSourceName.trim() || treeData.suggestedTitle || file.name;
        if (!importSourceName.trim()) setImportSourceName(resolvedTitle);

        const personByTemp = new Map(treeData.people.map((p) => [p.tempId, p]));
        const citationsByPerson = new Map<string, string[]>();
        const urlsByPerson = new Map<string, string>();
        for (const c of treeData.citations) {
          const list = citationsByPerson.get(c.personTempId) || [];
          list.push([c.title, c.repository, c.notes].filter(Boolean).join(' · '));
          citationsByPerson.set(c.personTempId, list);
          if (c.url && !urlsByPerson.has(c.personTempId)) {
            urlsByPerson.set(c.personTempId, c.url);
          }
        }

        const items: QueuedImportRecord[] = treeData.people.map((p) => ({
          moduleType: importCategory === 'international' || importCategory === 'us_census' ? 'ancestor' : modForCat,
          collectionCategory: importCategory,
          fullName: [p.firstName, p.lastName].filter(Boolean).join(' ') || 'Unknown',
          firstName: p.firstName,
          surname: p.lastName,
          maidenName: p.maidenName,
          birthDate: p.birthDate,
          birthPlace: p.birthPlace,
          deathDate: p.deathDate,
          deathPlace: p.deathPlace,
          eventDate: p.birthDate || p.deathDate,
          eventLocation: p.birthPlace || p.deathPlace,
          referenceCode: p.tempId,
          sourceTitle: resolvedTitle,
          sourceUrl: urlsByPerson.get(p.tempId) || importSourceUrl.trim() || undefined,
          transcript: [p.bio, ...(citationsByPerson.get(p.tempId) || [])].filter(Boolean).join('\n\n'),
          isLiving: p.isLiving,
          isPrivate: forcePrivateImport,
          details: { gender: p.gender, occupation: p.occupation, biography: p.bio },
        }));

        // Also index GEDCOM marriages as vital marriage records when present
        for (const m of treeData.marriages) {
          const spouseA = personByTemp.get(m.spouseATempId);
          const spouseB = personByTemp.get(m.spouseBTempId);
          if (!spouseA || !spouseB) continue;
          const nameA = `${spouseA.firstName} ${spouseA.lastName}`.trim();
          const nameB = `${spouseB.firstName} ${spouseB.lastName}`.trim();
          items.push({
            moduleType: 'vital',
            collectionCategory: 'marriage',
            fullName: nameA,
            firstName: spouseA.firstName,
            surname: spouseA.lastName,
            eventDate: m.marriageDate,
            eventLocation: m.marriagePlace,
            referenceCode: m.tempId,
            sourceTitle: `${resolvedTitle} — Marriage`,
            sourceUrl: importSourceUrl.trim() || undefined,
            transcript: [ `Marriage of ${nameA} and ${nameB}`, m.notes ].filter(Boolean).join('. '),
            isLiving: spouseA.isLiving && spouseB.isLiving,
            isPrivate: forcePrivateImport,
            details: {
              vitalType: 'marriage',
              spouseName: nameB,
            },
          });
        }

        setQueuedRecords(items);
      } else if (lowerName.endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{')) {
        setImportFormat('json');
        const parsed = JSON.parse(text);
        const rows = Array.isArray(parsed)
          ? parsed
          : Array.isArray((parsed as { records?: unknown[] })?.records)
            ? (parsed as { records: unknown[] }).records
            : Array.isArray((parsed as { people?: unknown[] })?.people)
              ? (parsed as { people: unknown[] }).people
              : null;
        if (!rows) throw new Error('JSON must be an array of objects or contain a "records" / "people" array.');
        if (!importSourceName.trim()) setImportSourceName(file.name.replace(/\.json$/i, ''));

        const items: QueuedImportRecord[] = rows
          .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
          .map((obj) => {
            const first = String(obj.firstName || obj.givenName || '').trim();
            const last = String(obj.surname || obj.lastName || '').trim();
            const full = String(obj.fullName || obj.name || `${first} ${last}`).trim();
            return {
              moduleType: (String(obj.moduleType || modForCat) as HistoricalModuleType),
              collectionCategory: (String(obj.collectionCategory || importCategory) as CollectionCategory),
              fullName: full,
              firstName: first || undefined,
              middleName: String(obj.middleName || '').trim() || undefined,
              surname: last || undefined,
              maidenName: String(obj.maidenName || '').trim() || undefined,
              birthDate: String(obj.birthDate || '').trim() || undefined,
              birthPlace: String(obj.birthPlace || '').trim() || undefined,
              deathDate: String(obj.deathDate || '').trim() || undefined,
              deathPlace: String(obj.deathPlace || '').trim() || undefined,
              eventDate: String(obj.eventDate || '').trim() || undefined,
              eventLocation: String(obj.eventLocation || obj.location || '').trim() || undefined,
              country: String(obj.country || '').trim() || undefined,
              stateProvince: String(obj.stateProvince || obj.state || '').trim() || undefined,
              county: String(obj.county || '').trim() || undefined,
              referenceCode: String(obj.referenceCode || obj.reference || obj.id || '').trim() || undefined,
              sourceTitle: String(obj.sourceTitle || obj.collection || '').trim() || undefined,
              sourceUrl: String(obj.sourceUrl || obj.url || '').trim() || importSourceUrl.trim() || undefined,
              transcript: String(obj.transcript || obj.notes || obj.bio || '').trim() || undefined,
              isLiving: Boolean(obj.isLiving),
              isPrivate: forcePrivateImport || Boolean(obj.isPrivate),
              details: obj.details && typeof obj.details === 'object' ? (obj.details as Record<string, unknown>) : undefined,
            };
          })
          .filter((x) => x.fullName.length > 0);
        if (items.length === 0) throw new Error('No records with a valid name found in JSON file.');
        setQueuedRecords(items);
      } else {
        setImportFormat('csv');
        const rows = parseCsvRows(text);
        if (rows.length < 2) throw new Error('CSV needs a header row and at least one data row.');
        const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9_]/g, ''));
        const pick = (row: string[], keys: string[]): string => {
          for (const k of keys) {
            const norm = k.toLowerCase().replace(/[^a-z0-9_]/g, '');
            const idx = headers.indexOf(norm);
            if (idx >= 0 && row[idx]?.trim()) return row[idx].trim();
          }
          return '';
        };
        if (!importSourceName.trim()) setImportSourceName(file.name.replace(/\.csv$/i, ''));

        const items: QueuedImportRecord[] = rows.slice(1).map((r) => {
          const first = pick(r, ['firstName', 'first_name', 'givenName', 'first']);
          const last = pick(r, ['surname', 'lastName', 'last_name', 'last']);
          const full = pick(r, ['fullName', 'full_name', 'name']) || `${first} ${last}`.trim();
          return {
            moduleType: (pick(r, ['moduleType', 'module_type', 'module']) || modForCat) as HistoricalModuleType,
            collectionCategory: (pick(r, ['collectionCategory', 'collection_category', 'category']) || importCategory) as CollectionCategory,
            fullName: full,
            firstName: first || undefined,
            middleName: pick(r, ['middleName', 'middle_name']) || undefined,
            surname: last || undefined,
            maidenName: pick(r, ['maidenName', 'maiden_name']) || undefined,
            birthDate: pick(r, ['birthDate', 'birth_date', 'born']) || undefined,
            birthPlace: pick(r, ['birthPlace', 'birth_place']) || undefined,
            deathDate: pick(r, ['deathDate', 'death_date', 'died']) || undefined,
            deathPlace: pick(r, ['deathPlace', 'death_place']) || undefined,
            eventDate: pick(r, ['eventDate', 'event_date', 'date', 'year']) || undefined,
            eventLocation: pick(r, ['eventLocation', 'event_location', 'location', 'place']) || undefined,
            country: pick(r, ['country']) || undefined,
            stateProvince: pick(r, ['stateProvince', 'state_province', 'state', 'province']) || undefined,
            county: pick(r, ['county']) || undefined,
            referenceCode: pick(r, ['referenceCode', 'reference_code', 'reference', 'certificate', 'callNumber']) || undefined,
            sourceTitle: pick(r, ['sourceTitle', 'source_title', 'source', 'collection']) || undefined,
            sourceUrl: pick(r, ['sourceUrl', 'source_url', 'url']) || importSourceUrl.trim() || undefined,
            transcript: pick(r, ['transcript', 'notes', 'text', 'bio']) || undefined,
            isLiving: ['true', '1', 'yes', 'alive'].includes(pick(r, ['isLiving', 'is_living', 'living']).toLowerCase()),
            isPrivate: forcePrivateImport || ['true', '1', 'yes'].includes(pick(r, ['isPrivate', 'is_private', 'private']).toLowerCase()),
          };
        });
        const nonEmpty = items.filter((x) => x.fullName.length > 0);
        if (nonEmpty.length === 0) throw new Error('CSV rows did not contain any valid name columns.');
        setQueuedRecords(nonEmpty);
      }
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to parse selected file.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleCommitImport = async () => {
    if (queuedRecords.length === 0 || importing) return;
    setImporting(true);
    onBannerError(null);
    onBannerNotice(null);
    setImportProgress({ done: 0, total: queuedRecords.length });

    try {
      const BATCH = 100;
      let jobId: string | undefined;
      let totalImported = 0;
      let totalDups = 0;
      let totalSkipped = 0;
      const allErrors: string[] = [];
      const allDetails: ImportRowError[] = [];

      for (let i = 0; i < queuedRecords.length; i += BATCH) {
        const chunk = queuedRecords.slice(i, i + BATCH);
        const isFinalBatch = i + BATCH >= queuedRecords.length;
        const res = await apiFetchJson<{
          jobId: string;
          importedCount: number;
          duplicateCount: number;
          skippedCount: number;
          errors?: string[];
          errorDetails?: ImportRowError[];
        }>('/api/historical-db/import', {
          method: 'POST',
          body: JSON.stringify({
            jobId,
            rowOffset: i,
            sourceFormat: importFormat,
            sourceName: importSourceName.trim() || `${importFormat.toUpperCase()} Historical Import`,
            sourceUrl: importSourceUrl.trim() || undefined,
            collectionId: importCollectionId || undefined,
            repositoryId: importRepositoryId || undefined,
            collectionCategory: importCategory,
            defaultModuleType: defaultModuleForCategory(importCategory),
            totalRowsHint: queuedRecords.length,
            isFinalBatch,
            records: chunk,
          }),
        });
        jobId = res.jobId;
        totalImported += res.importedCount;
        totalDups += res.duplicateCount;
        totalSkipped += res.skippedCount;
        if (res.errors) allErrors.push(...res.errors);
        if (res.errorDetails) allDetails.push(...res.errorDetails);
        setImportProgress({
          done: Math.min(queuedRecords.length, i + chunk.length),
          total: queuedRecords.length,
        });
      }

      setLastImportReport({
        importedCount: totalImported,
        duplicateCount: totalDups,
        skippedCount: totalSkipped,
        errors: allErrors,
        errorDetails: allDetails,
      });
      setQueuedRecords([]);
      onBannerNotice(
        `Import finished: ${totalImported} imported, ${totalDups} potential duplicate(s) flagged, ${totalSkipped} skipped.`
      );
      await onRefresh();
      await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleSyncExternalArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!syncQuery.trim() || syncBusy) return;
    setSyncBusy(true);
    onBannerError(null);
    onBannerNotice(null);
    try {
      const res = await apiFetchJson<{
        fetchedCount: number;
        importedCount: number;
        duplicateCount: number;
        message?: string;
      }>('/api/historical-db/integrations/sync', {
        method: 'POST',
        body: JSON.stringify({
          providerKey: syncProvider,
          query: syncQuery.trim(),
          collectionId: syncCollectionId || undefined,
          collectionCategory: syncCategory,
        }),
      });
      onBannerNotice(
        res.message ||
          `Fetched ${res.fetchedCount} external record(s): imported ${res.importedCount}, flagged ${res.duplicateCount} possible duplicate(s).`
      );
      await onRefresh();
      await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'External archive sync failed.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleCreateRepository = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim() || creatingRepo) return;
    setCreatingRepo(true);
    onBannerError(null);
    try {
      await apiFetchJson('/api/historical-db/repositories', {
        method: 'POST',
        body: JSON.stringify({
          name: newRepoName.trim(),
          repositoryLevel: newRepoLevel,
          country: newRepoCountry.trim() || undefined,
          stateProvince: newRepoState.trim() || undefined,
          county: newRepoCounty.trim() || undefined,
          websiteUrl: newRepoWebsite.trim() || undefined,
          holdingsSummary: newRepoHoldings.trim() || undefined,
        }),
      });
      setNewRepoName('');
      setNewRepoCountry('');
      setNewRepoState('');
      setNewRepoCounty('');
      setNewRepoWebsite('');
      setNewRepoHoldings('');
      onBannerNotice('Archive repository added.');
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to add repository.');
    } finally {
      setCreatingRepo(false);
    }
  };

  const handleDeleteRepository = async (id: string) => {
    try {
      await apiFetchJson(`/api/historical-db/admin/repositories/${id}`, { method: 'DELETE' });
      onBannerNotice('Archive repository removed.');
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to delete repository.');
    }
  };

  const handleToggleIntegration = async (providerKey: string, nextEnabled: boolean) => {
    try {
      await apiFetchJson(`/api/historical-db/admin/integrations/${providerKey}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to update integration setting.');
    }
  };

  const handleSearchCitations = async (e: React.FormEvent) => {
    e.preventDefault();
    setCitationsLoading(true);
    try {
      const res = await apiFetchJson<{ citations: AdminCitationItem[] }>(
        `/api/historical-db/admin/citations?q=${encodeURIComponent(citationSearch.trim())}`
      );
      setCitationsList(res.citations || []);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to search citations.');
    } finally {
      setCitationsLoading(false);
    }
  };

  const handleDeleteCitation = async (id: string) => {
    try {
      await apiFetchJson(`/api/historical-db/admin/citations/${id}`, { method: 'DELETE' });
      setCitationsList((prev) => (prev ? prev.filter((c) => c.id !== id) : null));
      await onRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to delete citation.');
    }
  };

  const handleReviewDuplicate = async (
    dupId: string,
    status: 'confirmed_duplicate' | 'not_duplicate' | 'merged',
    deleteDuplicateRecord = false
  ) => {
    setResolvingDupId(dupId);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/admin/duplicates/${dupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, deleteDuplicateRecord }),
      });
      onBannerNotice(
        deleteDuplicateRecord
          ? 'Duplicate record copy deleted and flagged item resolved.'
          : `Duplicate marked as "${status.replace(/_/g, ' ')}".`
      );
      await onRefresh();
      await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to resolve duplicate.');
    } finally {
      setResolvingDupId(null);
    }
  };

  const handleDownloadBackup = async () => {
    onBannerError(null);
    try {
      const headers = await getAuthHeaders(false);
      const res = await fetch('/api/historical-db/admin/backup', { headers });
      if (!res.ok) throw new Error('Unable to generate backup.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `heritage-ledger-supabase-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Backup download failed.');
    }
  };

  if (adminLoading && !adminData) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading Historical Records Administrator Dashboard...
      </div>
    );
  }

  if (!adminData) return null;

  const adminPages: Array<{ id: AdminPageTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: 'collections', label: 'Historical Collections', icon: FolderKanban, badge: adminData.stats.collectionsCount },
    { id: 'connectors', label: 'Historical Record Sources', icon: Wifi },
    { id: 'import', label: 'Import Records', icon: FileUp },
    { id: 'documents', label: 'Documents & Photos', icon: ImageIcon },
    { id: 'sources', label: 'Manage Sources', icon: Globe },
    { id: 'history', label: 'Import History', icon: History, badge: adminData.importJobs.length },
    { id: 'duplicates', label: 'Duplicate Review', icon: CopyCheck, badge: adminData.stats.pendingDuplicatesCount },
  ];

  return (
    <div className="space-y-4">
      {/* Top KPI summary + Backup */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Total Records', value: adminData.stats.totalRecords },
          { label: 'Living Protected', value: adminData.stats.livingProtectedCount },
          { label: 'Private Records', value: adminData.stats.privateCount },
          { label: 'Collections', value: adminData.stats.collectionsCount },
          { label: 'Pending Duplicates', value: adminData.stats.pendingDuplicatesCount },
        ].map((s) => (
          <div
            key={s.label}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-3.5"
          >
            <p className="text-[11px] uppercase tracking-wide text-zinc-500">{s.label}</p>
            <p className="text-xl font-semibold tabular-nums mt-0.5 text-zinc-900 dark:text-zinc-100">
              {s.value}
            </p>
          </div>
        ))}
      </div>

      {/* 5 Administrator Pages Bar + Backup */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 w-full lg:w-auto">
          {adminPages.map((p) => {
            const Icon = p.icon;
            const active = activePage === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActivePage(p.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                    : 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {p.label}
                {typeof p.badge === 'number' && p.badge > 0 && (
                  <span
                    className={`ml-0.5 px-1.5 py-0.5 text-[10px] rounded font-mono tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300'
                    }`}
                  >
                    {p.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <span className="text-[11px] text-zinc-500 hidden sm:inline">
            Schema: <code className="font-mono">{migrationVersion || '001'}</code>
          </span>
          <button
            type="button"
            onClick={() => void handleDownloadBackup()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            JSON Backup
          </button>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* PAGE 1: HISTORICAL COLLECTIONS */}
      {activePage === 'collections' && (
        <div className="space-y-4">
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
            <div>
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Create Historical Collection
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Organize imported records across 10 genealogy categories. New collections start in <strong>Pending Review</strong> until inspected and approved by an administrator.
              </p>
            </div>
            <form onSubmit={(e) => void handleCreateCollection(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="text"
                required
                value={newColTitle}
                onChange={(e) => setNewColTitle(e.target.value)}
                placeholder="Collection title (e.g. 1910 Maine Federal Census)"
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <select
                value={newColCategory}
                onChange={(e) => setNewColCategory(e.target.value as CollectionCategory)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                {COLLECTION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                value={newColRepoId}
                onChange={(e) => setNewColRepoId(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                <option value="">Link archive repository (optional)</option>
                {adminData.repositories.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newColCountry}
                onChange={(e) => setNewColCountry(e.target.value)}
                placeholder="Country (e.g. United States)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={newColState}
                onChange={(e) => setNewColState(e.target.value)}
                placeholder="State / Province"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={newColCounty}
                onChange={(e) => setNewColCounty(e.target.value)}
                placeholder="County / Parish"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  value={newColStartYear}
                  onChange={(e) => setNewColStartYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="Start yr"
                  className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={newColEndYear}
                  onChange={(e) => setNewColEndYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="End yr"
                  className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
              </div>
              <input
                type="url"
                value={newColSourceUrl}
                onChange={(e) => setNewColSourceUrl(e.target.value)}
                placeholder="Original source URL (https://...)"
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={newColLicenseNote}
                onChange={(e) => setNewColLicenseNote(e.target.value)}
                placeholder="Public domain / license citation note"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <button
                type="submit"
                disabled={creatingCol}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingCol ? 'Creating...' : 'Create Collection'}
              </button>
              <label className="sm:col-span-4 inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newColProtectLiving}
                  onChange={(e) => setNewColProtectLiving(e.target.checked)}
                  className="rounded border-zinc-300 text-emerald-800"
                />
                Enforce automatic living-individual redaction and privacy rules on records in this collection
              </label>
            </form>
          </div>

          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Collection Directory & Approval Queue
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={colSearchQuery}
                    onChange={(e) => setColSearchQuery(e.target.value)}
                    placeholder="Filter collections..."
                    className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </div>
                <select
                  value={colCategoryFilter}
                  onChange={(e) => setColCategoryFilter(e.target.value as 'all' | CollectionCategory)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  <option value="all">All 10 categories</option>
                  {COLLECTION_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select
                  value={colStatusFilter}
                  onChange={(e) => setColStatusFilter(e.target.value as 'all' | CollectionApprovalStatus)}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  <option value="all">All statuses</option>
                  <option value="pending_review">Pending Review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
            </div>

            {filteredCollections.length === 0 ? (
              <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center text-xs text-zinc-500">
                No historical collections found yet. Create a collection above or upload a CSV / JSON / GEDCOM file in <strong>Import Records</strong>.
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {filteredCollections.map((c) => {
                  const statusKey = c.approval_status || 'pending_review';
                  const busy = updatingColId === c.id;
                  return (
                    <div key={c.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-sm text-zinc-900 dark:text-zinc-100">{c.title}</span>
                          <span
                            className={`px-2 py-0.5 text-[10px] font-medium rounded uppercase tracking-wide ${
                              APPROVAL_BADGE[statusKey] || APPROVAL_BADGE.pending_review
                            }`}
                          >
                            {APPROVAL_LABEL[statusKey] || statusKey}
                          </span>
                          {!c.is_public && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                              <Lock className="w-3 h-3" /> Hidden
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          {collectionCategoryLabel(c.category)} · {moduleLabel(c.module_type)} ·{' '}
                          <span className="font-mono tabular-nums">{c.record_count}</span> record{c.record_count === 1 ? '' : 's'}
                          {(c.date_start_year || c.date_end_year) &&
                            ` · ${c.date_start_year || '?'}–${c.date_end_year || '?'}`}
                          {[c.county, c.state_province, c.country].filter(Boolean).length > 0 &&
                            ` · ${[c.county, c.state_province, c.country].filter(Boolean).join(', ')}`}
                        </p>
                        {c.source_url && isSafeHttpUrl(c.source_url) && (
                          <a
                            href={c.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                          >
                            {c.source_url}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openCollectionReview(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Inspect Records
                        </button>
                        {statusKey !== 'approved' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUpdateCollectionStatus(c, { approvalStatus: 'approved', isPublic: true })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Approve
                          </button>
                        )}
                        {statusKey !== 'rejected' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleUpdateCollectionStatus(c, { approvalStatus: 'rejected', isPublic: false })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-amber-300 text-amber-800 dark:border-amber-800 dark:text-amber-300 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            Reject
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUpdateCollectionStatus(c, { isPublic: !c.is_public })}
                          className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 cursor-pointer disabled:opacity-50"
                        >
                          {c.is_public ? 'Hide' : 'Publish'}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeleteCollection(c)}
                          className="p-1.5 text-zinc-400 hover:text-red-600 cursor-pointer"
                          aria-label="Delete collection"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* HISTORICAL RECORD SOURCES CONNECTOR DIRECTORY */}
      {activePage === 'connectors' && (
        <HistoricalRecordSources
          collections={adminData.collections}
          onRefreshOverview={onRefresh}
          onRefreshStatus={onStatusRefresh}
          onBannerError={onBannerError}
          onBannerNotice={onBannerNotice}
        />
      )}

      {/* PAGE 2: IMPORT RECORDS */}
      {activePage === 'import' && (
        <div className="space-y-4">
          {/* File Importer (CSV / JSON / GEDCOM) */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
            <div>
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Import Historical Collection File (CSV, JSON & GEDCOM)
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">
                Assign one of the 10 historical collection categories, link a collection & repository, preserve original source URLs, and protect living individuals automatically. Duplicates are detected and queued for review without overwriting.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Collection Category</span>
                <select
                  value={importCategory}
                  onChange={(e) => setImportCategory(e.target.value as CollectionCategory)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  {COLLECTION_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Target Historical Collection</span>
                <select
                  value={importCollectionId}
                  onChange={(e) => setImportCollectionId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  <option value="">Unassigned / standalone records</option>
                  {adminData.collections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title} ({APPROVAL_LABEL[c.approval_status || 'pending_review']})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Archive Repository</span>
                <select
                  value={importRepositoryId}
                  onChange={(e) => setImportRepositoryId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                >
                  <option value="">Optional repository</option>
                  {adminData.repositories.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 sm:col-span-2 lg:col-span-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Dataset / Source Name</span>
                <input
                  type="text"
                  value={importSourceName}
                  onChange={(e) => setImportSourceName(e.target.value)}
                  placeholder="e.g. NARA M623 · 1900 U.S. Census"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
              </label>

              <label className="block space-y-1 sm:col-span-2">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Source URL (preserved on every record & citation)</span>
                <input
                  type="url"
                  value={importSourceUrl}
                  onChange={(e) => setImportSourceUrl(e.target.value)}
                  placeholder="https://archives.gov/..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
              </label>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={forcePrivateImport}
                onChange={(e) => setForcePrivateImport(e.target.checked)}
                className="rounded border-zinc-300 text-emerald-800"
              />
              Mark entire uploaded batch as private / restricted (admin-only until reviewed)
            </label>

            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.json,.ged,.gedcom"
                onChange={(e) => void handleFileUpload(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <FileUp className="w-4 h-4" />
                Select CSV, JSON, or GEDCOM File
              </button>
              <button
                type="button"
                disabled={queuedRecords.length === 0 || importing}
                onClick={() => void handleCommitImport()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {importing
                  ? `Importing ${importProgress.done}/${importProgress.total}...`
                  : `Import ${queuedRecords.length} Parsed Record${queuedRecords.length === 1 ? '' : 's'}`}
              </button>
            </div>

            {importing && importProgress.total > 0 && (
              <div className="space-y-1">
                <div className="w-full h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-700 transition-all"
                    style={{ width: `${Math.round((importProgress.done / importProgress.total) * 100)}%` }}
                  />
                </div>
                <p className="text-[11px] font-mono text-zinc-500">
                  Progress: {importProgress.done} / {importProgress.total} rows processed
                </p>
              </div>
            )}

            {lastImportReport && (
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4 space-y-2 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <span className="text-zinc-500">Imported:</span>{' '}
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      {lastImportReport.importedCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500">Duplicates Flagged:</span>{' '}
                    <span className="font-mono font-semibold text-amber-700 dark:text-amber-300">
                      {lastImportReport.duplicateCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500">Skipped / Errors:</span>{' '}
                    <span className="font-mono font-semibold text-red-700 dark:text-red-400">
                      {lastImportReport.skippedCount}
                    </span>
                  </div>
                </div>
                {lastImportReport.errorDetails.length > 0 && (
                  <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 space-y-1">
                    <p className="font-medium text-red-700 dark:text-red-400">Row Errors:</p>
                    <ul className="list-disc list-inside text-[11px] text-red-600 dark:text-red-300 space-y-0.5">
                      {lastImportReport.errorDetails.slice(0, 10).map((er) => (
                        <li key={`${er.rowIndex}-${er.name}`}>
                          Row #{er.rowIndex} ({er.name}): {er.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {queuedRecords.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-zinc-500">
                  Previewing first {Math.min(12, queuedRecords.length)} of {queuedRecords.length} parsed rows ({importFormat.toUpperCase()}):
                </p>
                <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                      <tr>
                        <th className="px-3 py-2">Name</th>
                        <th className="px-3 py-2">Category</th>
                        <th className="px-3 py-2">Module</th>
                        <th className="px-3 py-2">Dates</th>
                        <th className="px-3 py-2">Location</th>
                        <th className="px-3 py-2">Privacy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                      {queuedRecords.slice(0, 12).map((r, i) => (
                        <tr key={`${r.fullName}-${i}`}>
                          <td className="px-3 py-2 font-medium text-zinc-900 dark:text-zinc-100">{r.fullName}</td>
                          <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">
                            {collectionCategoryLabel(r.collectionCategory)}
                          </td>
                          <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">{moduleLabel(r.moduleType)}</td>
                          <td className="px-3 py-2 font-mono">{r.birthDate || r.eventDate || '—'}</td>
                          <td className="px-3 py-2 truncate max-w-[180px]">{r.eventLocation || r.birthPlace || '—'}</td>
                          <td className="px-3 py-2">
                            {r.isPrivate ? 'Private' : r.isLiving ? 'Living Protected' : 'Historical'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Live Public Archive Connector */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
            <div>
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Connect to Publicly Accessible Archive APIs
              </h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                Queries legally permitted public endpoints directly. Open archives (Chronicling America, Library of Congress, Internet Archive, Open Library, Wikidata) work immediately; NARA Catalog v2, DPLA, and Europeana require configuring their API key in AI Studio <strong>Settings &gt; Secrets</strong>.
              </p>
            </div>

            <form onSubmit={(e) => void handleSyncExternalArchive(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <select
                value={syncProvider}
                onChange={(e) => setSyncProvider(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                {adminData.integrations.map((item) => {
                  const hasKey = adminData.integrationKeyStatus?.[item.provider_key] ?? !item.auth_env_var;
                  return (
                    <option key={item.provider_key} value={item.provider_key}>
                      {item.display_name} {!item.enabled ? '(Disabled)' : !hasKey ? `(Needs ${item.auth_env_var})` : ''}
                    </option>
                  );
                })}
              </select>

              <select
                value={syncCategory}
                onChange={(e) => setSyncCategory(e.target.value as CollectionCategory)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                {COLLECTION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={syncCollectionId}
                onChange={(e) => setSyncCollectionId(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                <option value="">Target collection (optional)</option>
                {adminData.collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>

              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={syncQuery}
                  onChange={(e) => setSyncQuery(e.target.value)}
                  placeholder="Surname, county, town..."
                  className="flex-1 min-w-[140px] px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
                <button
                  type="submit"
                  disabled={syncBusy}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer shrink-0"
                >
                  {syncBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Sync Live
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PAGE 3: MANAGE SOURCES */}
      {activePage === 'sources' && (
        <div className="space-y-4">
          {/* Archive Repositories */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
            <h3 className="text-lg font-serif font-medium flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
              <Building2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              Archive Repositories (County, State, National & International)
            </h3>
            <form onSubmit={(e) => void handleCreateRepository(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="text"
                required
                value={newRepoName}
                onChange={(e) => setNewRepoName(e.target.value)}
                placeholder="Repository name (e.g. Maine State Archives)"
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <select
                value={newRepoLevel}
                onChange={(e) => setNewRepoLevel(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              >
                <option value="county">County</option>
                <option value="state">State / Province</option>
                <option value="national">National</option>
                <option value="international">International</option>
                <option value="university">University</option>
                <option value="church">Church</option>
              </select>
              <input
                type="text"
                value={newRepoCountry}
                onChange={(e) => setNewRepoCountry(e.target.value)}
                placeholder="Country"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={newRepoState}
                onChange={(e) => setNewRepoState(e.target.value)}
                placeholder="State / Province"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="text"
                value={newRepoCounty}
                onChange={(e) => setNewRepoCounty(e.target.value)}
                placeholder="County"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <input
                type="url"
                value={newRepoWebsite}
                onChange={(e) => setNewRepoWebsite(e.target.value)}
                placeholder="Official repository URL (https://...)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
              <button
                type="submit"
                disabled={creatingRepo}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer disabled:opacity-60"
              >
                <Plus className="w-3.5 h-3.5" />
                {creatingRepo ? 'Adding...' : 'Add Repository'}
              </button>
              <input
                type="text"
                value={newRepoHoldings}
                onChange={(e) => setNewRepoHoldings(e.target.value)}
                placeholder="Holdings summary (vital registers, probate dockets, census microfilm...)"
                className="sm:col-span-4 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
              />
            </form>

            {adminData.repositories.length > 0 && (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {adminData.repositories.map((r) => (
                  <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-medium text-zinc-900 dark:text-zinc-100">{r.name}</span>
                      <span className="text-zinc-500 ml-2 capitalize">
                        {r.repository_level}
                        {[r.county, r.state_province, r.country].filter(Boolean).length > 0 &&
                          ` · ${[r.county, r.state_province, r.country].filter(Boolean).join(', ')}`}
                      </span>
                      {r.website_url && isSafeHttpUrl(r.website_url) && (
                        <a
                          href={r.website_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline ml-3"
                        >
                          Website
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteRepository(r.id)}
                      className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                      aria-label="Delete repository"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* External Public Archive API Endpoints */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
            <h3 className="text-lg font-serif font-medium flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
              <Database className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              External Public Archive APIs
            </h3>
            <p className="text-xs text-zinc-500">
              API secret keys are never stored in browser code or database rows—only referenced via server environment variables in AI Studio <strong>Settings &gt; Secrets</strong>.
            </p>
            <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {adminData.integrations.map((item) => {
                const hasKey = adminData.integrationKeyStatus?.[item.provider_key] ?? !item.auth_env_var;
                return (
                  <div key={item.provider_key} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-0.5 max-w-2xl">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-zinc-900 dark:text-zinc-100">{item.display_name}</span>
                        {item.auth_env_var ? (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded ${
                              hasKey
                                ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300'
                                : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300'
                            }`}
                          >
                            <KeyRound className="w-3 h-3" />
                            {hasKey ? `${item.auth_env_var} configured` : `Needs ${item.auth_env_var}`}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 text-[10px] rounded bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">
                            Open Access (No Key)
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-zinc-500 truncate">{item.base_url}</p>
                      {item.last_status && (
                        <p className="text-[11px] text-zinc-500">Last sync: {item.last_status}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleIntegration(item.provider_key, !item.enabled)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer ${
                        item.enabled
                          ? 'border-emerald-700 text-emerald-900 dark:text-emerald-300'
                          : 'border-zinc-300 text-zinc-500 dark:border-zinc-700'
                      }`}
                    >
                      {item.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Original Source Citations Directory */}
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-serif font-medium flex items-center gap-2 text-zinc-900 dark:text-zinc-100">
                <BookOpen className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                Original Source Citations & Reference URLs
              </h3>
              <form onSubmit={(e) => void handleSearchCitations(e)} className="flex gap-2">
                <input
                  type="text"
                  value={citationSearch}
                  onChange={(e) => setCitationSearch(e.target.value)}
                  placeholder="Search citations or refs..."
                  className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
                <button
                  type="submit"
                  disabled={citationsLoading}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  {citationsLoading ? 'Searching...' : 'Search'}
                </button>
              </form>
            </div>

            {activeCitations.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">No source citations indexed yet.</p>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                {activeCitations.slice(0, 40).map((cit) => (
                  <div key={cit.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="space-y-0.5">
                      <p className="font-medium text-zinc-900 dark:text-zinc-100">{cit.citation_text}</p>
                      <p className="text-[11px] text-zinc-500">
                        {cit.reference_code ? `Ref: ${cit.reference_code}` : 'No reference code'}
                      </p>
                      {cit.source_url && isSafeHttpUrl(cit.source_url) && (
                        <a
                          href={cit.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                        >
                          {cit.source_url}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCitation(cit.id)}
                      className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                      aria-label="Delete citation"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* PAGE 4: IMPORT HISTORY */}
      {activePage === 'history' && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Import History & Audit Jobs
              </h3>
              <p className="text-xs text-zinc-500">
                Tracks every CSV, JSON, GEDCOM, and external API import batch with totals, skipped rows, preserved source URLs, and row-level errors.
              </p>
            </div>
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Filter import history..."
              className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          {filteredImportJobs.length === 0 ? (
            <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center text-xs text-zinc-500">
              No import jobs recorded yet. Run an import in <strong>Import Records</strong> to track history here.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
                  <tr>
                    <th className="py-2 pr-3">Source & Category</th>
                    <th className="py-2 pr-3">Format</th>
                    <th className="py-2 pr-3">Total</th>
                    <th className="py-2 pr-3">Imported</th>
                    <th className="py-2 pr-3">Dups</th>
                    <th className="py-2 pr-3">Skipped</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {filteredImportJobs.map((j: ImportJob) => {
                    const rowErrors = Array.isArray(j.error_details) ? j.error_details : [];
                    const hasErrors = Boolean(j.error_message || rowErrors.length > 0);
                    const expanded = expandedJobId === j.id;
                    return (
                      <React.Fragment key={j.id}>
                        <tr>
                          <td className="py-2.5 pr-3">
                            <p className="font-medium text-zinc-900 dark:text-zinc-100">{j.source_name}</p>
                            <p className="text-[11px] text-zinc-500">
                              {j.collection_category ? collectionCategoryLabel(j.collection_category) : 'General'}
                              {j.source_url && isSafeHttpUrl(j.source_url) && (
                                <>
                                  {' · '}
                                  <a
                                    href={j.source_url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-emerald-800 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5"
                                  >
                                    Source URL
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                </>
                              )}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 uppercase font-mono">{j.source_format}</td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums">{j.total_rows}</td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                            {j.imported_rows}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-amber-700 dark:text-amber-300">
                            {j.duplicate_rows}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-red-700 dark:text-red-400">
                            {j.skipped_rows}
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-1.5">
                              <span className="capitalize">{j.status}</span>
                              {hasErrors && (
                                <button
                                  type="button"
                                  onClick={() => setExpandedJobId(expanded ? null : j.id)}
                                  className="text-[11px] text-red-700 dark:text-red-400 underline cursor-pointer"
                                >
                                  {expanded ? 'Hide log' : 'View errors'}
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 text-[11px] text-zinc-500 whitespace-nowrap">
                            {new Date(j.started_at).toLocaleString()}
                          </td>
                        </tr>
                        {expanded && hasErrors && (
                          <tr className="bg-red-50/40 dark:bg-red-950/20">
                            <td colSpan={8} className="p-3 text-[11px] text-red-800 dark:text-red-300 space-y-1">
                              {j.error_message && <p>{j.error_message}</p>}
                              {rowErrors.map((er, i) => (
                                <p key={`${er.rowIndex}-${i}`}>
                                  Row #{er.rowIndex} ({er.name}): {er.message}
                                </p>
                              ))}
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* PAGE 5: DUPLICATE REVIEW */}
      {activePage === 'duplicates' && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Duplicate Review Queue
              </h3>
              <p className="text-xs text-zinc-500">
                Candidates detected via name variants, phonetic Soundex, event years, locations, and source identifiers. Records are never auto-merged.
              </p>
            </div>
            <select
              value={dupStatusFilter}
              onChange={(e) => onChangeDupStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              <option value="pending">Pending Review</option>
              <option value="confirmed_duplicate">Confirmed Duplicates</option>
              <option value="not_duplicate">Not Duplicates</option>
              <option value="merged">Removed / Resolved</option>
              <option value="all">All Statuses</option>
            </select>
          </div>

          {adminData.duplicates.length === 0 ? (
            <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center text-xs text-zinc-500">
              No duplicate candidates matching this filter.
            </div>
          ) : (
            <div className="space-y-3">
              {adminData.duplicates.map((d) => {
                const busy = resolvingDupId === d.id;
                return (
                  <div
                    key={d.id}
                    className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40 p-4 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-zinc-800 dark:text-zinc-200">{d.reason}</span>
                      <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300">
                        {Math.round((d.confidence || 0.9) * 100)}% match · {d.status.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {[
                        { heading: 'Existing Primary Record', item: d.primary },
                        { heading: 'Incoming Duplicate Candidate', item: d.duplicate },
                      ].map((side) => (
                        <div
                          key={side.heading}
                          className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] p-3 space-y-1"
                        >
                          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{side.heading}</p>
                          {side.item ? (
                            <>
                              <p className="text-sm font-serif font-medium text-zinc-900 dark:text-zinc-100">
                                {side.item.full_name}
                              </p>
                              <p className="text-zinc-600 dark:text-zinc-400 font-mono">
                                {moduleLabel(side.item.module_type)}
                                {side.item.birth_year ? ` · b. ${side.item.birth_year}` : ''}
                                {side.item.event_year ? ` · evt. ${side.item.event_year}` : ''}
                              </p>
                              <p className="text-zinc-500">
                                {side.item.event_location || side.item.birth_place || 'No location'}
                              </p>
                              {side.item.reference_code && (
                                <p className="font-mono text-[11px] text-zinc-500">Ref: {side.item.reference_code}</p>
                              )}
                              {side.item.source_title && (
                                <p className="text-zinc-500 truncate">Source: {side.item.source_title}</p>
                              )}
                              {side.item.source_url && isSafeHttpUrl(side.item.source_url) && (
                                <a
                                  href={side.item.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                                >
                                  Original URL <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </>
                          ) : (
                            <p className="text-zinc-400 italic">Record was already removed.</p>
                          )}
                        </div>
                      ))}
                    </div>

                    {d.status === 'pending' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewDuplicate(d.id, 'not_duplicate', false)}
                          className="px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                        >
                          Not a Duplicate (Keep Both)
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleReviewDuplicate(d.id, 'confirmed_duplicate', false)}
                          className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer disabled:opacity-50"
                        >
                          Confirm Duplicate (Keep Record)
                        </button>
                        {d.duplicate?.id && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReviewDuplicate(d.id, 'merged', true)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-700 text-white hover:bg-red-800 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove Duplicate Copy
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* PAGE 3B: DOCUMENTS & PHOTOGRAPHS MANAGER */}
      {activePage === 'documents' && (
        <HistoricalDocumentsArchive
          isAdmin={true}
          configured={true}
          schemaReady={true}
          collections={adminData.collections}
          repositories={adminData.repositories}
          defaultOpenUpload={true}
          onStatusRefresh={onStatusRefresh}
          onBannerError={onBannerError}
          onBannerNotice={onBannerNotice}
        />
      )}

      {/* Collection Inspection & Approval Drawer/Modal */}
      {reviewingCol && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div>
                <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                  {collectionCategoryLabel(reviewingCol.category)} · {moduleLabel(reviewingCol.module_type)}
                </p>
                <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  {reviewingCol.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewingCol(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-1">
                <p className="text-zinc-500">Approval Status</p>
                <p className="font-medium">{APPROVAL_LABEL[reviewingCol.approval_status || 'pending_review']}</p>
                {reviewingCol.approved_by && (
                  <p className="text-[11px] text-zinc-500">Reviewed by {reviewingCol.approved_by}</p>
                )}
              </div>
              <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-1">
                <p className="text-zinc-500">Original Source</p>
                {reviewingCol.source_url && isSafeHttpUrl(reviewingCol.source_url) ? (
                  <a
                    href={reviewingCol.source_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline break-all"
                  >
                    {reviewingCol.source_url}
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  <p className="text-zinc-400">No collection URL linked</p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Administrator Review Notes</span>
                <input
                  type="text"
                  value={reviewNotesDraft}
                  onChange={(e) => setReviewNotesDraft(e.target.value)}
                  placeholder="Optional verification notes or source provenance..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={updatingColId === reviewingCol.id}
                  onClick={() =>
                    void handleUpdateCollectionStatus(reviewingCol, {
                      approvalStatus: 'approved',
                      isPublic: true,
                      reviewNotes: reviewNotesDraft,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve & Publish Collection
                </button>
                <button
                  type="button"
                  disabled={updatingColId === reviewingCol.id}
                  onClick={() =>
                    void handleUpdateCollectionStatus(reviewingCol, {
                      approvalStatus: 'rejected',
                      isPublic: false,
                      reviewNotes: reviewNotesDraft,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Reject & Hide
                </button>
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-medium text-zinc-900 dark:text-zinc-100">
                  Records in Collection ({colRecordsTotal})
                </h4>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadCollectionRecords(reviewingCol, colRecordsSearch);
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={colRecordsSearch}
                    onChange={(e) => setColRecordsSearch(e.target.value)}
                    placeholder="Search within collection..."
                    className="px-2.5 py-1 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                  >
                    Filter
                  </button>
                </form>
              </div>

              {colRecordsLoading ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-zinc-500">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Loading collection records...
                </div>
              ) : colRecords.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">
                  No records linked to this collection yet.
                </p>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800 max-h-64 overflow-y-auto">
                  {colRecords.map((rec) => (
                    <div key={rec.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {rec.full_name}{' '}
                          {rec.is_living && (
                            <span className="text-[10px] text-amber-700 dark:text-amber-300 font-normal">
                              (Living Protected)
                            </span>
                          )}
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate">
                          {[rec.event_year || rec.birth_year, rec.event_location || rec.birth_place, rec.reference_code]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRecordInsideCollection(rec.id)}
                        className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer shrink-0"
                        aria-label="Delete record"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
