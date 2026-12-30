import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Flag,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Shield,
  Sparkles,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isSafeHttpUrl, normalizeUrl, safeStr } from '../lib/deepSearch';
import { parseTreeFile } from '../lib/treeImport';
import {
  apiFetchJson,
  calendarSystemLabel,
  COLLECTION_CATEGORIES,
  collectionCategoryLabel,
  moduleLabel,
  WORLD_REGIONS_META,
  worldRegionLabel,
  type AdminOverviewData,
  type ArchiveRepository,
  type CollectionCategory,
  type HistoricalCollection,
  type HistoricalDbRecord,
  type HistoricalDbStatus,
  type HistoricalMediaRow,
  type HistoricalModuleType,
  type ProfileMatchGroup,
  type ProfileMatchItem,
  type RecordComparisonResult,
  type WorldRegionId,
} from '../lib/historicalDbClient';
import {
  buildDiscoveryProfilePayload,
  dismissHistoricalMatch,
  isRecordDismissedForPerson,
  isRecordReviewRequestedForPerson,
  isRecordSavedForPerson,
  requestHistoricalMatchReview,
  saveHistoricalRecordAsCitation,
} from '../lib/recordDiscovery';
import { MasterAdminDashboard } from './MasterAdminDashboard';
import { HistoricalDocumentsArchive } from './HistoricalDocumentsArchive';
import { InternationalGenealogyHub } from './InternationalGenealogyHub';
import { CommunityContributionCenter } from './CommunityContributionCenter';
import {
  MAX_LENGTHS,
  type BurialRecord,
  type CareerMilestone,
  type Citation,
  type EstateRecord,
  type FamilyResidence,
  type Hint,
  type Marriage,
  type MilitaryRecord,
  type Person,
  type ResearchTask,
} from '../types';

interface HistoricalRecordsDatabaseProps {
  treeId: string;
  userId: string;
  userName?: string;
  people: Person[];
  marriages?: Marriage[];
  hints?: Hint[];
  citations?: Citation[];
  tasks?: ResearchTask[];
  burials?: BurialRecord[];
  militaryRecords?: MilitaryRecord[];
  milestones?: CareerMilestone[];
  estates?: EstateRecord[];
  residences?: FamilyResidence[];
  canEdit: boolean;
  onImportedPerson: (personId: string) => void;
}

type SubTab = 'search' | 'international' | 'documents' | 'matches' | 'import' | 'contributions' | 'admin';

const MODULE_OPTIONS: Array<{ id: HistoricalModuleType; label: string }> = [
  { id: 'ancestor', label: 'Historical Ancestors' },
  { id: 'vital', label: 'Birth, Marriage & Death' },
  { id: 'census', label: 'Federal, State & Intl Census' },
  { id: 'military', label: 'Military & Veteran' },
  { id: 'immigration', label: 'Immigration & Passenger' },
  { id: 'burial', label: 'Cemetery & Burial' },
  { id: 'newspaper', label: 'Newspapers & Obituaries' },
  { id: 'church', label: 'Church & Baptism' },
  { id: 'land_probate', label: 'Land Deeds, Wills & Probate' },
  { id: 'media', label: 'Historical Photos & Docs' },
  { id: 'repository', label: 'Archive Repositories' },
  { id: 'citation', label: 'Source Citations' },
];

interface ParsedImportItem {
  moduleType: HistoricalModuleType;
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
  details?: Record<string, unknown>;
}

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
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

export const HistoricalRecordsDatabase: React.FC<HistoricalRecordsDatabaseProps> = ({
  treeId,
  userId,
  people,
  marriages = [],
  hints = [],
  citations = [],
  tasks = [],
  burials = [],
  militaryRecords = [],
  milestones = [],
  estates = [],
  residences = [],
  canEdit,
  onImportedPerson,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('search');
  const [status, setStatus] = useState<HistoricalDbStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  // Search state (Worldwide Genealogy Search Engine)
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [surname, setSurname] = useState('');
  const [maidenName, setMaidenName] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [deathYear, setDeathYear] = useState('');
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');
  const [yearTolerance, setYearTolerance] = useState('2');
  const [birthPlace, setBirthPlace] = useState('');
  const [residence, setResidence] = useState('');
  const [city, setCity] = useState('');
  const [county, setCounty] = useState('');
  const [stateProvince, setStateProvince] = useState('');
  const [country, setCountry] = useState('');
  const [worldRegionFilter, setWorldRegionFilter] = useState<'all' | WorldRegionId>('all');
  const [historicalJurisdiction, setHistoricalJurisdiction] = useState('');
  const [parentName, setParentName] = useState('');
  const [spouseName, setSpouseName] = useState('');
  const [childName, setChildName] = useState('');
  const [eventKeyword, setEventKeyword] = useState('');
  const [moduleFilter, setModuleFilter] = useState<'all' | HistoricalModuleType>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | CollectionCategory>('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest_event' | 'newest_event' | 'name_asc' | 'name_desc'>('newest');
  const [hasMediaOnly, setHasMediaOnly] = useState(false);
  const [includeVariants, setIncludeVariants] = useState(true);
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotalPages, setSearchTotalPages] = useState(1);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<HistoricalDbRecord[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);
  const [citedIds, setCitedIds] = useState<Set<string>>(new Set());
  const [mergeTargetById, setMergeTargetById] = useState<Record<string, string>>({});
  const [citingId, setCitingId] = useState<string | null>(null);

  // Record detail modal & single-record comparison state
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<{
    record: HistoricalDbRecord;
    details: Record<string, unknown> | null;
    media: HistoricalMediaRow | null;
    citations: Array<{
      id: string;
      citation_text: string;
      source_title?: string | null;
      source_url?: string | null;
      reference_code?: string | null;
      confidence?: string;
      accessed_at?: string | null;
    }>;
    collection: HistoricalCollection | null;
    repository: ArchiveRepository | null;
    accessedAt?: string | null;
  } | null>(null);
  const [comparePersonId, setComparePersonId] = useState('');
  const [comparingRecord, setComparingRecord] = useState(false);
  const [comparisonResult, setComparisonResult] = useState<RecordComparisonResult | null>(null);

  // Tree Matching state (Step 7 full-tree discovery with progress tracking)
  const [matching, setMatching] = useState(false);
  const [matchGroups, setMatchGroups] = useState<ProfileMatchGroup[]>([]);
  const [matchNote, setMatchNote] = useState('');
  const [matchProgress, setMatchProgress] = useState({
    scanned: 0,
    total: 0,
    currentLabel: '',
    matchesFound: 0,
    peopleWithMatches: 0,
    cancelled: false,
    failedBatches: 0,
  });
  const [matchFilter, setMatchFilter] = useState<'all' | 'with_matches' | 'with_conflicts'>('all');
  const [showDismissedMatches, setShowDismissedMatches] = useState(false);
  const [expandedMatchProfiles, setExpandedMatchProfiles] = useState<Set<string>>(() => new Set());
  const [busyMatchActionKey, setBusyMatchActionKey] = useState<string | null>(null);
  const [localSavedMatchKeys, setLocalSavedMatchKeys] = useState<Set<string>>(() => new Set());
  const [localDismissedMatchKeys, setLocalDismissedMatchKeys] = useState<Set<string>>(() => new Set());
  const [localReviewMatchKeys, setLocalReviewMatchKeys] = useState<Set<string>>(() => new Set());
  const cancelMatchRef = useRef(false);

  // Import state
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importFormat, setImportFormat] = useState<'gedcom' | 'csv' | 'json'>('csv');
  const [importCategory, setImportCategory] = useState<CollectionCategory>('us_census');
  const [importModule, setImportModule] = useState<HistoricalModuleType>('census');
  const [importCollectionId, setImportCollectionId] = useState('');
  const [importSourceName, setImportSourceName] = useState('');
  const [importSourceUrl, setImportSourceUrl] = useState('');
  const [parsedItems, setParsedItems] = useState<ParsedImportItem[]>([]);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });
  const [collections, setCollections] = useState<HistoricalCollection[]>([]);

  // Admin Dashboard state
  const [adminData, setAdminData] = useState<AdminOverviewData | null>(null);
  const [adminLoading, setAdminLoading] = useState(false);
  const [dupStatusFilter, setDupStatusFilter] = useState('pending');

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setBannerError(null);
    try {
      const data = await apiFetchJson<HistoricalDbStatus>('/api/historical-db/status');
      setStatus(data);
      if (data.configured && data.schemaReady) {
        const colData = await apiFetchJson<{ collections: HistoricalCollection[] }>('/api/historical-db/collections');
        setCollections(colData.collections || []);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to check database status.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const loadAdminOverview = useCallback(async () => {
    if (!status?.isAdmin) return;
    setAdminLoading(true);
    setBannerError(null);
    try {
      const data = await apiFetchJson<AdminOverviewData>(
        `/api/historical-db/admin/overview?dupStatus=${encodeURIComponent(dupStatusFilter)}`
      );
      setAdminData(data);
      setCollections(data.collections || []);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setAdminLoading(false);
    }
  }, [dupStatusFilter, status?.isAdmin]);

  useEffect(() => {
    if (subTab === 'admin' && status?.isAdmin) {
      void loadAdminOverview();
    }
  }, [loadAdminOverview, status?.isAdmin, subTab]);

  const PAGE_SIZE = 24;

  const runSearch = async (
    e?: React.FormEvent,
    opts?: {
      overrideModule?: 'all' | HistoricalModuleType;
      overrideWorldRegion?: 'all' | WorldRegionId;
      overrideCountry?: string;
      overrideHistoricalJurisdiction?: string;
      overrideEventKeyword?: string;
      page?: number;
      overrideSort?: 'newest' | 'oldest_event' | 'newest_event' | 'name_asc' | 'name_desc';
      overrideMediaOnly?: boolean;
    }
  ) => {
    if (e) e.preventDefault();
    if (!status?.configured || !status.schemaReady) return;
    const mod = opts?.overrideModule ?? moduleFilter;
    const nextWorldRegion = opts?.overrideWorldRegion ?? worldRegionFilter;
    const nextCountry = opts?.overrideCountry !== undefined ? opts.overrideCountry : country;
    const nextHistJurisdiction =
      opts?.overrideHistoricalJurisdiction !== undefined ? opts.overrideHistoricalJurisdiction : historicalJurisdiction;
    const nextEventKeyword = opts?.overrideEventKeyword !== undefined ? opts.overrideEventKeyword : eventKeyword;
    const nextPage = opts?.page ?? 1;
    const nextSort = opts?.overrideSort ?? sortBy;
    const nextMediaOnly = opts?.overrideMediaOnly ?? hasMediaOnly;
    if (opts?.overrideModule) setModuleFilter(opts.overrideModule);

    setSearching(true);
    setBannerError(null);
    setHasSearched(true);
    try {
      const params = new URLSearchParams();
      if (firstName.trim()) params.set('firstName', firstName.trim());
      if (middleName.trim()) params.set('middleName', middleName.trim());
      if (surname.trim()) params.set('surname', surname.trim());
      if (maidenName.trim()) params.set('maidenName', maidenName.trim());
      if (birthYear.trim()) params.set('birthYear', birthYear.trim());
      if (deathYear.trim()) params.set('deathYear', deathYear.trim());
      if (yearFrom.trim()) params.set('yearFrom', yearFrom.trim());
      if (yearTo.trim()) params.set('yearTo', yearTo.trim());
      params.set('yearTolerance', yearTolerance);
      if (birthPlace.trim()) params.set('birthPlace', birthPlace.trim());
      if (residence.trim()) params.set('residence', residence.trim());
      if (city.trim()) params.set('city', city.trim());
      if (county.trim()) params.set('county', county.trim());
      if (stateProvince.trim()) params.set('state', stateProvince.trim());
      if (nextCountry.trim()) params.set('country', nextCountry.trim());
      if (nextWorldRegion !== 'all') params.set('worldRegion', nextWorldRegion);
      if (nextHistJurisdiction.trim()) params.set('historicalJurisdiction', nextHistJurisdiction.trim());
      if (parentName.trim()) params.set('parentName', parentName.trim());
      if (spouseName.trim()) params.set('spouseName', spouseName.trim());
      if (childName.trim()) params.set('childName', childName.trim());
      if (nextEventKeyword.trim()) params.set('eventKeyword', nextEventKeyword.trim());
      if (mod !== 'all') params.set('moduleType', mod);
      if (categoryFilter !== 'all') params.set('collectionCategory', categoryFilter);
      if (sourceFilter !== 'all') params.set('sourceProviderKey', sourceFilter);
      if (nextMediaOnly) params.set('hasMediaOnly', 'true');
      params.set('sortBy', nextSort);
      params.set('includeVariants', String(includeVariants));
      params.set('limit', String(PAGE_SIZE));
      params.set('offset', String((nextPage - 1) * PAGE_SIZE));

      const res = await apiFetchJson<{
        records: HistoricalDbRecord[];
        total: number;
        page?: number;
        totalPages?: number;
      }>(`/api/historical-db/search?${params.toString()}`);
      setSearchResults(res.records || []);
      setSearchTotal(res.total || 0);
      setSearchPage(res.page || nextPage);
      setSearchTotalPages(res.totalPages || Math.max(1, Math.ceil((res.total || 0) / PAGE_SIZE)));
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const resetSearchForm = () => {
    setFirstName('');
    setMiddleName('');
    setSurname('');
    setMaidenName('');
    setBirthYear('');
    setDeathYear('');
    setYearFrom('');
    setYearTo('');
    setYearTolerance('2');
    setBirthPlace('');
    setResidence('');
    setCity('');
    setCounty('');
    setStateProvince('');
    setCountry('');
    setWorldRegionFilter('all');
    setHistoricalJurisdiction('');
    setParentName('');
    setSpouseName('');
    setChildName('');
    setEventKeyword('');
    setModuleFilter('all');
    setCategoryFilter('all');
    setSourceFilter('all');
    setSortBy('newest');
    setHasMediaOnly(false);
    setIncludeVariants(true);
    setSearchResults([]);
    setSearchTotal(0);
    setSearchPage(1);
    setSearchTotalPages(1);
    setHasSearched(false);
  };

  const buildPayloadForPerson = (p: Person) => {
    const byId = new Map(people.map((item) => [item.id, item]));
    const relatedNames: string[] = [];
    for (const pid of p.parentIds || []) {
      const rel = byId.get(pid);
      if (rel) relatedNames.push(`${rel.firstName} ${rel.lastName}`.trim());
    }
    for (const sid of p.spouseIds || []) {
      const rel = byId.get(sid);
      if (rel) relatedNames.push(`${rel.firstName} ${rel.lastName}`.trim());
    }
    const eventHints: string[] = [p.occupation, p.birthPlace, p.deathPlace]
      .map((x) => (x || '').trim())
      .filter((x) => x.length >= 3);

    return {
      id: p.id,
      firstName: p.firstName,
      lastName: p.lastName,
      maidenName: p.maidenName,
      birthDate: p.birthDate,
      deathDate: p.deathDate,
      birthPlace: p.birthPlace,
      deathPlace: p.deathPlace,
      relatedNames: Array.from(new Set(relatedNames)).filter(Boolean),
      eventHints: Array.from(new Set(eventHints)),
    };
  };

  const compareRecordWithSelectedPerson = async (recordId: string, personId: string) => {
    const person = people.find((p) => p.id === personId);
    if (!person) return;
    setComparingRecord(true);
    setComparisonResult(null);
    setBannerError(null);
    try {
      const res = await apiFetchJson<RecordComparisonResult>(`/api/historical-db/records/${recordId}/compare`, {
        method: 'POST',
        body: JSON.stringify({ profile: buildPayloadForPerson(person) }),
      });
      setComparisonResult(res);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to compare record with selected profile.');
    } finally {
      setComparingRecord(false);
    }
  };

  const openRecordDetail = async (rec: HistoricalDbRecord) => {
    setDetailLoading(true);
    setComparisonResult(null);
    const defaultTarget = mergeTargetById[rec.id] || (people[0]?.id ?? '');
    setComparePersonId(defaultTarget);
    setDetailData({
      record: rec,
      details: null,
      media: null,
      citations: [],
      collection: null,
      repository: null,
      accessedAt: rec.accessed_at || rec.created_at || null,
    });
    try {
      const data = await apiFetchJson<{
        record: HistoricalDbRecord;
        details: Record<string, unknown> | null;
        media: HistoricalMediaRow | null;
        citations: Array<{
          id: string;
          citation_text: string;
          source_title?: string | null;
          source_url?: string | null;
          reference_code?: string | null;
          confidence?: string;
          accessed_at?: string | null;
        }>;
        collection: HistoricalCollection | null;
        repository: ArchiveRepository | null;
        accessedAt?: string | null;
      }>(`/api/historical-db/records/${rec.id}`);
      setDetailData(data);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load record detail.');
      setDetailData(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const handleCiteToTree = async (rec: HistoricalDbRecord, explicitTargetPersonId?: string) => {
    if (!canEdit || !treeId || citingId !== null) return;
    setCitingId(rec.id);
    setBannerError(null);
    setBannerNotice(null);
    const mergeId = explicitTargetPersonId || mergeTargetById[rec.id];
    const batch = writeBatch(db);
    try {
      let targetPersonId = mergeId;
      const summaryLine = [
        rec.source_title,
        rec.event_date || (rec.event_year ? String(rec.event_year) : ''),
        rec.event_location || rec.birth_place || rec.death_place,
        rec.reference_code ? `Ref: ${rec.reference_code}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const notesText = [summaryLine, rec.transcript].filter(Boolean).join('\n\n').slice(0, MAX_LENGTHS.notes);

      if (!targetPersonId) {
        targetPersonId = `p_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
        const parts = rec.full_name.trim().split(/\s+/);
        batch.set(doc(db, 'trees', treeId, 'people', targetPersonId), {
          id: targetPersonId,
          treeId,
          firstName: (rec.first_name || parts[0] || 'Unknown').slice(0, MAX_LENGTHS.firstName),
          lastName: (rec.surname || parts.slice(1).join(' ') || '').slice(0, MAX_LENGTHS.lastName),
          maidenName: (rec.maiden_name || '').slice(0, MAX_LENGTHS.maidenName),
          gender: 'unknown',
          isLiving: Boolean(rec.is_living),
          birthDate: safeStr(rec.birth_date || (rec.birth_year ? String(rec.birth_year) : ''), MAX_LENGTHS.date),
          birthPlace: safeStr(rec.birth_place || '', MAX_LENGTHS.place),
          deathDate: safeStr(rec.death_date || (rec.death_year ? String(rec.death_year) : ''), MAX_LENGTHS.date),
          deathPlace: safeStr(rec.death_place || '', MAX_LENGTHS.place),
          occupation: '',
          bio: notesText.slice(0, MAX_LENGTHS.bio),
          avatarUrl: '',
          avatarPhotoId: '',
          parentIds: [],
          spouseIds: [],
          createdBy: userId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const citId = `cit_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      batch.set(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: targetPersonId,
        title: safeStr(rec.source_title || `${moduleLabel(rec.module_type)}: ${rec.full_name}`, MAX_LENGTHS.citationTitle),
        repository: safeStr('Heritage Ledger Historical Database (PostgreSQL)', MAX_LENGTHS.repository),
        recordType: safeStr(moduleLabel(rec.module_type), MAX_LENGTHS.recordType),
        url: rec.source_url && isSafeHttpUrl(rec.source_url) ? normalizeUrl(rec.source_url) : '',
        confidence: 'secondary',
        notes: notesText,
        createdBy: userId,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setCitedIds((prev) => new Set(prev).add(rec.id));
      onImportedPerson(targetPersonId);
      setBannerNotice(`Cited "${rec.full_name}" onto your family tree (never auto-merged).`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to cite record.');
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/citations`);
    } finally {
      setCitingId(null);
    }
  };

  const runTreeMatching = async () => {
    if (people.length === 0) {
      setBannerError('Add at least one person to your family tree first.');
      return;
    }
    cancelMatchRef.current = false;
    setMatching(true);
    setBannerError(null);
    setBannerNotice(null);
    setMatchGroups([]);
    setMatchNote('');
    setExpandedMatchProfiles(new Set());

    const chunkSize = 5;
    const total = people.length;
    let scanned = 0;
    let matchesFound = 0;
    let peopleWithMatches = 0;
    let failedBatches = 0;
    const collected: ProfileMatchGroup[] = [];
    const autoExpand = new Set<string>();

    setMatchProgress({
      scanned: 0,
      total,
      currentLabel: 'Preparing family tree profiles…',
      matchesFound: 0,
      peopleWithMatches: 0,
      cancelled: false,
      failedBatches: 0,
    });

    try {
      for (let i = 0; i < total; i += chunkSize) {
        if (cancelMatchRef.current) {
          setMatchProgress((prev) => ({ ...prev, cancelled: true, currentLabel: 'Scan paused by member.' }));
          setBannerNotice(`Scan cancelled after checking ${scanned} of ${total} family members.`);
          break;
        }
        const batchPeople = people.slice(i, i + chunkSize);
        const currentLabel = batchPeople
          .map((p) => `${p.firstName} ${p.lastName}`.trim())
          .filter(Boolean)
          .join(', ');

        setMatchProgress({
          scanned,
          total,
          currentLabel,
          matchesFound,
          peopleWithMatches,
          cancelled: false,
          failedBatches,
        });

        const payloadProfiles = batchPeople.map((p) =>
          buildDiscoveryProfilePayload(p, {
            allPeople: people,
            marriages,
            burials,
            militaryRecords,
            milestones,
            estates,
            residences,
          })
        );

        try {
          const res = await apiFetchJson<{ results: ProfileMatchGroup[]; note: string }>(
            '/api/historical-db/match',
            {
              method: 'POST',
              body: JSON.stringify({ profiles: payloadProfiles }),
            }
          );
          const batchGroups = res.results || [];
          for (const g of batchGroups) {
            collected.push(g);
            if (g.matches.length > 0) {
              peopleWithMatches += 1;
              matchesFound += g.matches.length;
              autoExpand.add(g.profileId);
            }
          }
          if (res.note) setMatchNote(res.note);
          setMatchGroups([...collected]);
          setExpandedMatchProfiles(new Set(autoExpand));
        } catch (err) {
          failedBatches += 1;
          const msg = err instanceof Error ? err.message : 'Batch scan failed.';
          if (/not configured|sign in|401|503/i.test(msg)) {
            setBannerError(msg);
            break;
          }
          setBannerError(`Some batches could not be scanned: ${msg}`);
        }

        scanned += batchPeople.length;
        setMatchProgress({
          scanned,
          total,
          currentLabel,
          matchesFound,
          peopleWithMatches,
          cancelled: false,
          failedBatches,
        });
      }

      if (!cancelMatchRef.current && failedBatches === 0) {
        setBannerNotice(
          `Completed full-tree scan of ${scanned} family member${scanned === 1 ? '' : 's'}: ${matchesFound} possible match${matchesFound === 1 ? '' : 'es'} across ${peopleWithMatches} profile${peopleWithMatches === 1 ? '' : 's'}.`
        );
      }
    } finally {
      setMatching(false);
    }
  };

  const handleSaveDiscoveredMatch = async (personId: string, m: ProfileMatchItem) => {
    if (!canEdit || busyMatchActionKey) return;
    const pairKey = `${personId}:${m.record.id}`;
    setBusyMatchActionKey(`save:${pairKey}`);
    setBannerError(null);
    try {
      await saveHistoricalRecordAsCitation({
        treeId,
        userId,
        personId,
        match: m,
      });
      setLocalSavedMatchKeys((prev) => new Set(prev).add(pairKey));
      setCitedIds((prev) => new Set(prev).add(m.record.id));
      setBannerNotice(`Saved "${m.record.source_title || m.record.full_name}" to Sources (family tree not auto-changed).`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to save record.');
    } finally {
      setBusyMatchActionKey(null);
    }
  };

  const handleDismissDiscoveredMatch = async (personId: string, m: ProfileMatchItem) => {
    if (busyMatchActionKey) return;
    const pairKey = `${personId}:${m.record.id}`;
    if (!canEdit) {
      setLocalDismissedMatchKeys((prev) => new Set(prev).add(pairKey));
      return;
    }
    setBusyMatchActionKey(`dismiss:${pairKey}`);
    setBannerError(null);
    try {
      await dismissHistoricalMatch({
        treeId,
        userId,
        personId,
        match: m,
        existingHints: hints,
      });
      setLocalDismissedMatchKeys((prev) => new Set(prev).add(pairKey));
      setBannerNotice('Historical match dismissed.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to dismiss match.');
    } finally {
      setBusyMatchActionKey(null);
    }
  };

  const handleRequestReviewDiscoveredMatch = async (
    personId: string,
    personName: string,
    m: ProfileMatchItem
  ) => {
    if (!canEdit || busyMatchActionKey) return;
    const pairKey = `${personId}:${m.record.id}`;
    setBusyMatchActionKey(`review:${pairKey}`);
    setBannerError(null);
    try {
      await requestHistoricalMatchReview({
        treeId,
        userId,
        personId,
        personName,
        match: m,
      });
      setLocalReviewMatchKeys((prev) => new Set(prev).add(pairKey));
      setBannerNotice(`Review task created for ${personName}. No automatic changes were made.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to request review.');
    } finally {
      setBusyMatchActionKey(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBannerError(null);
    setBannerNotice(null);
    setParsedItems([]);

    try {
      const text = await file.text();
      const lowerName = file.name.toLowerCase();
      if (lowerName.endsWith('.ged') || lowerName.endsWith('.gedcom')) {
        setImportFormat('gedcom');
        const treeData = parseTreeFile(text, file.name);
        setImportSourceName((prev) => prev || treeData.suggestedTitle || file.name);
        const mapped: ParsedImportItem[] = treeData.people.map((p) => ({
          moduleType: 'ancestor',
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
          sourceTitle: treeData.suggestedTitle,
          transcript: p.bio,
          isLiving: p.isLiving,
          details: { occupation: p.occupation, biography: p.bio },
        }));
        setParsedItems(mapped);
      } else if (lowerName.endsWith('.json') || text.trim().startsWith('[')) {
        setImportFormat('json');
        const raw = JSON.parse(text);
        if (!Array.isArray(raw)) throw new Error('JSON file must be an array of record objects.');
        setImportSourceName((prev) => prev || file.name.replace(/\.json$/i, ''));
        setParsedItems(
          raw
            .filter((x): x is Record<string, unknown> => x && typeof x === 'object')
            .map((obj) => ({
              moduleType: (String(obj.moduleType || importModule) as HistoricalModuleType),
              fullName: String(obj.fullName || obj.name || '').trim(),
              firstName: String(obj.firstName || '').trim() || undefined,
              middleName: String(obj.middleName || '').trim() || undefined,
              surname: String(obj.surname || obj.lastName || '').trim() || undefined,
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
              referenceCode: String(obj.referenceCode || '').trim() || undefined,
              sourceTitle: String(obj.sourceTitle || obj.collection || '').trim() || undefined,
              sourceUrl: String(obj.sourceUrl || obj.url || '').trim() || undefined,
              transcript: String(obj.transcript || obj.notes || '').trim() || undefined,
              isLiving: Boolean(obj.isLiving),
            }))
            .filter((x) => x.fullName.length > 0)
        );
      } else {
        setImportFormat('csv');
        const rows = parseCsvRows(text);
        if (rows.length < 2) throw new Error('CSV needs a header row and at least one record.');
        const headers = rows[0].map((h) => h.trim().toLowerCase());
        const pick = (row: string[], keys: string[]): string => {
          for (const k of keys) {
            const idx = headers.indexOf(k.toLowerCase());
            if (idx >= 0 && row[idx]?.trim()) return row[idx].trim();
          }
          return '';
        };
        setImportSourceName((prev) => prev || file.name.replace(/\.csv$/i, ''));
        setParsedItems(
          rows
            .slice(1)
            .map((r) => ({
              moduleType: (pick(r, ['moduleType', 'module_type', 'module']) || importModule) as HistoricalModuleType,
              fullName: pick(r, ['fullName', 'full_name', 'name']),
              firstName: pick(r, ['firstName', 'first_name']) || undefined,
              middleName: pick(r, ['middleName', 'middle_name']) || undefined,
              surname: pick(r, ['surname', 'lastName', 'last_name']) || undefined,
              maidenName: pick(r, ['maidenName', 'maiden_name']) || undefined,
              birthDate: pick(r, ['birthDate', 'birth_date']) || undefined,
              birthPlace: pick(r, ['birthPlace', 'birth_place']) || undefined,
              deathDate: pick(r, ['deathDate', 'death_date']) || undefined,
              deathPlace: pick(r, ['deathPlace', 'death_place']) || undefined,
              eventDate: pick(r, ['eventDate', 'event_date', 'date']) || undefined,
              eventLocation: pick(r, ['eventLocation', 'event_location', 'location']) || undefined,
              country: pick(r, ['country']) || undefined,
              stateProvince: pick(r, ['stateProvince', 'state_province', 'state']) || undefined,
              county: pick(r, ['county']) || undefined,
              referenceCode: pick(r, ['referenceCode', 'reference_code', 'reference']) || undefined,
              sourceTitle: pick(r, ['sourceTitle', 'source_title', 'source', 'collection']) || undefined,
              sourceUrl: pick(r, ['sourceUrl', 'source_url', 'url']) || undefined,
              transcript: pick(r, ['transcript', 'notes', 'text']) || undefined,
              isLiving: ['true', '1', 'yes'].includes(pick(r, ['isLiving', 'is_living']).toLowerCase()),
            }))
            .filter((x) => x.fullName.length > 0)
        );
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to parse file.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleCommitBulkImport = async () => {
    if (!status?.isAdmin || parsedItems.length === 0 || importing) return;
    setImporting(true);
    setBannerError(null);
    setBannerNotice(null);
    setImportProgress({ done: 0, total: parsedItems.length });

    try {
      const BATCH = 100;
      let jobId: string | undefined;
      let totalImported = 0;
      let totalDups = 0;
      let totalSkipped = 0;

      for (let i = 0; i < parsedItems.length; i += BATCH) {
        const chunk = parsedItems.slice(i, i + BATCH);
        const isFinalBatch = i + BATCH >= parsedItems.length;
        const res = await apiFetchJson<{
          jobId: string;
          importedCount: number;
          duplicateCount: number;
          skippedCount: number;
        }>('/api/historical-db/import', {
          method: 'POST',
          body: JSON.stringify({
            jobId,
            rowOffset: i,
            sourceFormat: importFormat,
            sourceName: importSourceName.trim() || `${importFormat.toUpperCase()} Import`,
            sourceUrl: importSourceUrl.trim() || undefined,
            collectionId: importCollectionId || undefined,
            collectionCategory: importCategory,
            defaultModuleType: importModule,
            totalRowsHint: parsedItems.length,
            isFinalBatch,
            records: chunk,
          }),
        });
        jobId = res.jobId;
        totalImported += res.importedCount;
        totalDups += res.duplicateCount;
        totalSkipped += res.skippedCount;
        setImportProgress({ done: Math.min(parsedItems.length, i + chunk.length), total: parsedItems.length });
      }

      setParsedItems([]);
      setBannerNotice(
        `Imported ${totalImported} record(s). Flagged ${totalDups} potential duplicate(s) for review, skipped ${totalSkipped}.`
      );
      await loadStatus();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleBootstrapAdmin = async () => {
    setBannerError(null);
    try {
      await apiFetchJson('/api/historical-db/admin/bootstrap', { method: 'POST' });
      setBannerNotice('Administrator access enabled for your verified account.');
      await loadStatus();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Unable to claim admin access.');
    }
  };

  const confidenceClasses = useMemo(
    () => ({
      high: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
      moderate: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
      low: 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300',
    }),
    []
  );

  if (statusLoading) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Checking Historical Records Database...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Sub-navigation (mobile-friendly horizontal scroll for Android) */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-xl sm:text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Database className="w-5 h-5 text-emerald-800 dark:text-emerald-400 shrink-0" />
              Historical Genealogy Records Database
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
              Independent 12-module PostgreSQL archive powered by Supabase—integrated alongside your Firebase Firestore family trees with spelling-variation search, evidence-based matching, and living-person privacy protection.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadStatus()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {[
            { id: 'search' as SubTab, label: 'Search & 12 Modules', icon: Search },
            { id: 'international' as SubTab, label: 'International & Regions', icon: Globe },
            { id: 'documents' as SubTab, label: 'Documents & Photos', icon: ImageIcon },
            { id: 'matches' as SubTab, label: 'Tree Matches', icon: Sparkles },
            { id: 'import' as SubTab, label: 'Import (GEDCOM/CSV/JSON)', icon: FileUp },
            { id: 'contributions' as SubTab, label: 'Contributions & Queue', icon: Users },
            { id: 'admin' as SubTab, label: 'Admin Dashboard', icon: Shield },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                    : 'border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Honest Setup Notice when Supabase credentials or migration are missing */}
      {(!status?.configured || !status?.schemaReady) && (
        <div className="border border-amber-300 dark:border-amber-800 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 p-5 space-y-2.5 text-sm text-amber-950 dark:text-amber-100">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {!status?.configured
              ? 'Supabase PostgreSQL connection not configured yet'
              : 'Database migration not yet applied in Supabase'}
          </div>
          {!status?.configured ? (
            <p className="text-xs leading-relaxed">
              Add your server-only secrets <code className="font-mono font-semibold">SUPABASE_URL</code>,{' '}
              <code className="font-mono font-semibold">SUPABASE_SERVICE_ROLE_KEY</code>, and optional{' '}
              <code className="font-mono font-semibold">HISTORICAL_ADMIN_EMAILS</code> in AI Studio{' '}
              <strong>Settings &gt; Secrets</strong> (never in browser code). Then run migrations{' '}
              <code className="font-mono">001</code>–<code className="font-mono">006_international_genealogy.sql</code>{' '}
              in your Supabase SQL Editor. No fabricated records are displayed until real collections are imported.
            </p>
          ) : (
            <p className="text-xs leading-relaxed">
              Connected to Supabase, but the historical schema tables were not found yet. Open your Supabase Dashboard → SQL Editor and execute migrations{' '}
              <code className="font-mono font-semibold">001</code>–<code className="font-mono font-semibold">006_international_genealogy.sql</code>, then click <strong>Refresh</strong> above.
            </p>
          )}
        </div>
      )}

      {bannerError && (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {bannerError}
        </div>
      )}
      {bannerNotice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-300">
          {bannerNotice}
        </div>
      )}

      {/* TAB 1: SEARCH & 12 MODULES */}
      {subTab === 'search' && (
        <div className="space-y-5">
          {/* Connected Sources Transparency Strip */}
          {status?.configured && status.schemaReady && (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-zinc-50/70 dark:bg-zinc-900/40 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-zinc-700 dark:text-zinc-300">
                <span className="font-medium">Connected Sources:</span>
                {(status.connectedSources || []).length === 0 ? (
                  <span className="text-zinc-500">None connected yet</span>
                ) : (
                  (status.connectedSources || []).map((src) => (
                    <span
                      key={src.providerKey}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121821] text-[11px]"
                    >
                      {src.displayName}
                      <span className="font-mono text-emerald-800 dark:text-emerald-400">
                        ({src.recordsImported})
                      </span>
                    </span>
                  ))
                )}
              </div>
              <span className="font-mono text-[11px] text-zinc-500">
                Indexed Total: {status.totalRecords.toLocaleString()}
              </span>
            </div>
          )}

          {/* 12 Database Modules Directory */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {(status?.modules || []).map((mod) => {
              const selected = moduleFilter === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => void runSearch(undefined, { overrideModule: selected ? 'all' : mod.id, page: 1 })}
                  className={`text-left p-3 rounded-xl border transition-colors cursor-pointer ${
                    selected
                      ? 'border-emerald-700 bg-emerald-50/60 dark:border-emerald-500 dark:bg-emerald-950/30'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-zinc-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                      {mod.shortLabel}
                    </span>
                    <span className="text-xs font-mono tabular-nums text-emerald-800 dark:text-emerald-400">
                      {mod.count}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 line-clamp-2">
                    {mod.description}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Worldwide Search Form */}
          <form
            onSubmit={(e) => void runSearch(e, { page: 1 })}
            className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4"
          >
            {/* Row 1: Person Names */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Person & Name Variations
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="First name"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={middleName}
                  onChange={(e) => setMiddleName(e.target.value)}
                  placeholder="Middle name"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={surname}
                  onChange={(e) => setSurname(e.target.value)}
                  placeholder="Last name / surname"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={maidenName}
                  onChange={(e) => setMaidenName(e.target.value)}
                  placeholder="Maiden name"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            {/* Row 2: Dates & Date Range */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Birth, Death & Historical Date Ranges
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={birthYear}
                  onChange={(e) => setBirthYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="Birth year"
                  className="px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={deathYear}
                  onChange={(e) => setDeathYear(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="Death year"
                  className="px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={yearFrom}
                  onChange={(e) => setYearFrom(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="Event from year"
                  className="px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  value={yearTo}
                  onChange={(e) => setYearTo(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  placeholder="Event to year"
                  className="px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <select
                  value={yearTolerance}
                  onChange={(e) => setYearTolerance(e.target.value)}
                  className="col-span-2 sm:col-span-1 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="0">Exact year (±0)</option>
                  <option value="2">Approx. ±2 years</option>
                  <option value="5">Approx. ±5 years</option>
                  <option value="10">Approx. ±10 years</option>
                </select>
              </div>
            </div>

            {/* Row 3: Worldwide Locations */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Birthplace, Residence & Geographic Jurisdiction
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  value={birthPlace}
                  onChange={(e) => setBirthPlace(e.target.value)}
                  placeholder="Birthplace"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={residence}
                  onChange={(e) => setResidence(e.target.value)}
                  placeholder="Residence / event location"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="City / town / parish"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={county}
                  onChange={(e) => setCounty(e.target.value)}
                  placeholder="County / district"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={stateProvince}
                  onChange={(e) => setStateProvince(e.target.value)}
                  placeholder="State / province"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="Modern / recorded country"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <select
                  value={worldRegionFilter}
                  onChange={(e) => setWorldRegionFilter(e.target.value as 'all' | WorldRegionId)}
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="all">All 10 world regions</option>
                  {WORLD_REGIONS_META.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={historicalJurisdiction}
                  onChange={(e) => setHistoricalJurisdiction(e.target.value)}
                  placeholder="Historical empire / border (e.g. Prussia, Galicia)"
                  className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </div>
            </div>

            {/* Row 4: Family Relationships, Events & Record Filters */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
                Family Relationships, Historical Event & Source Filters
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={parentName}
                  onChange={(e) => setParentName(e.target.value)}
                  placeholder="Parents (father or mother)"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={spouseName}
                  onChange={(e) => setSpouseName(e.target.value)}
                  placeholder="Spouse name"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={childName}
                  onChange={(e) => setChildName(e.target.value)}
                  placeholder="Child name"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <input
                  type="text"
                  value={eventKeyword}
                  onChange={(e) => setEventKeyword(e.target.value)}
                  placeholder="Event / regiment / ship / ref #"
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
                <select
                  value={moduleFilter}
                  onChange={(e) => setModuleFilter(e.target.value as 'all' | HistoricalModuleType)}
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="all">All 12 record modules</option>
                  {MODULE_OPTIONS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value as 'all' | CollectionCategory)}
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="all">All collection categories</option>
                  {COLLECTION_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                >
                  <option value="all">All connected sources</option>
                  {(status?.connectedSources || []).map((src) => (
                    <option key={src.providerKey} value={src.providerKey}>
                      {src.displayName} ({src.recordsImported})
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={searching || !status?.configured || !status?.schemaReady}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
                  >
                    {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                    Search Database
                  </button>
                  <button
                    type="button"
                    onClick={resetSearchForm}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-zinc-100 dark:border-zinc-800">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeVariants}
                  onChange={(e) => setIncludeVariants(e.target.checked)}
                  className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                />
                Include spelling variations & historical name variants (Soundex + nicknames like William/Wm/Bill, Elizabeth/Eliza/Betsy)
              </label>
              <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasMediaOnly}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setHasMediaOnly(checked);
                    if (hasSearched) {
                      void runSearch(undefined, { page: 1, overrideMediaOnly: checked });
                    }
                  }}
                  className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                />
                With attached photo/document only
              </label>
            </div>
          </form>

          {/* Honest Empty State before any search if database currently has 0 records */}
          {!hasSearched && status?.configured && status.schemaReady && status.totalRecords === 0 && (
            <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center space-y-2 text-sm text-zinc-600 dark:text-zinc-400">
              <p className="font-medium text-zinc-900 dark:text-zinc-100">
                Your Historical Genealogy Records Database currently contains 0 imported records.
              </p>
              <p className="text-xs max-w-xl mx-auto">
                No placeholder people are generated. Import GEDCOM, CSV, or JSON collections or run a public source connector sync in the Admin Dashboard to begin searching real records.
              </p>
            </div>
          )}

          {hasSearched && (
            <div className="space-y-3.5">
              {/* Results Header & Sort Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Showing <span className="font-mono font-medium">{searchResults.length}</span> of{' '}
                  <span className="font-mono font-medium">{searchTotal.toLocaleString()}</span> record
                  {searchTotal === 1 ? '' : 's'} (Page {searchPage} of {searchTotalPages}).
                </p>
                <div className="flex items-center gap-2">
                  <label className="text-xs text-zinc-500">Sort by:</label>
                  <select
                    value={sortBy}
                    onChange={(e) => {
                      const next = e.target.value as 'newest' | 'oldest_event' | 'newest_event' | 'name_asc' | 'name_desc';
                      setSortBy(next);
                      void runSearch(undefined, { page: 1, overrideSort: next });
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121821] text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="newest">Most Recently Indexed</option>
                    <option value="oldest_event">Event Year (Oldest First)</option>
                    <option value="newest_event">Event Year (Newest First)</option>
                    <option value="name_asc">Name (A–Z)</option>
                    <option value="name_desc">Name (Z–A)</option>
                  </select>
                </div>
              </div>

              {searchResults.length === 0 ? (
                <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  No matching historical records were found in the connected PostgreSQL database for those criteria. Try widening the date range, enabling spelling variations, or importing collections via the Import or Admin tab.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                    {searchResults.map((rec) => {
                      const isCited = citedIds.has(rec.id);
                      const hasSafeMedia = Boolean(rec.media_url && isSafeHttpUrl(rec.media_url));
                      const dateParts = [
                        rec.birth_date || (rec.birth_year ? `b. ${rec.birth_year}` : ''),
                        rec.death_date || (rec.death_year ? `d. ${rec.death_year}` : ''),
                        rec.event_date || (rec.event_year ? `evt. ${rec.event_year}` : ''),
                      ].filter(Boolean);
                      const placeSummary =
                        rec.event_location ||
                        [rec.city, rec.county, rec.state_province, rec.country].filter(Boolean).join(', ') ||
                        rec.birth_place ||
                        rec.death_place ||
                        '';
                      return (
                        <div
                          key={rec.id}
                          className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 flex flex-col justify-between gap-3"
                        >
                          <div className="flex items-start gap-3">
                            {hasSafeMedia && (
                              <button
                                type="button"
                                onClick={() => void openRecordDetail(rec)}
                                className="w-16 h-16 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-900 overflow-hidden shrink-0 cursor-pointer flex items-center justify-center"
                                title="Open attached archival image or document"
                              >
                                <img
                                  src={rec.media_url!}
                                  alt={rec.media_caption || rec.full_name}
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                  onError={(ev) => {
                                    ev.currentTarget.style.display = 'none';
                                  }}
                                />
                              </button>
                            )}
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                                <span className="font-medium text-emerald-800 dark:text-emerald-400">
                                  {rec.collection_category
                                    ? `${collectionCategoryLabel(rec.collection_category)} · ${moduleLabel(rec.module_type)}`
                                    : moduleLabel(rec.module_type)}
                                </span>
                                <div className="flex items-center gap-2">
                                  {hasSafeMedia && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-zinc-600 dark:text-zinc-300">
                                      <ImageIcon className="w-3 h-3" />
                                      {rec.media_type || 'Media'}
                                    </span>
                                  )}
                                  {rec.is_living && (
                                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                                      <Lock className="w-3 h-3" />
                                      Living (Protected)
                                    </span>
                                  )}
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => void openRecordDetail(rec)}
                                className="text-left text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer block"
                              >
                                {rec.original_name && rec.original_name !== rec.full_name
                                  ? `${rec.original_name} (${rec.full_name})`
                                  : rec.full_name}
                              </button>

                              <p className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                                {[...dateParts, placeSummary].filter(Boolean).join(' · ') || 'No date or location indexed'}
                              </p>

                              {(rec.historical_jurisdiction || rec.original_language || (rec.calendar_system && rec.calendar_system !== 'gregorian')) && (
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                                  {[
                                    rec.world_region ? worldRegionLabel(rec.world_region) : null,
                                    rec.historical_jurisdiction ? `Border: ${rec.historical_jurisdiction}` : null,
                                    rec.original_language ? `Language: ${rec.original_language}` : null,
                                    rec.calendar_system && rec.calendar_system !== 'gregorian'
                                      ? `${calendarSystemLabel(rec.calendar_system)}${rec.original_date_text ? ` (${rec.original_date_text})` : ''}`
                                      : null,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              )}

                              {(rec.source_title || rec.collection_title || rec.repository_name) && (
                                <p className="text-xs text-zinc-600 dark:text-zinc-400 truncate">
                                  Source: {rec.source_title || rec.collection_title}
                                  {rec.repository_name ? ` (${rec.repository_name})` : ''}
                                </p>
                              )}

                              {(rec.primary_citation || rec.reference_code) && (
                                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 line-clamp-2">
                                  Citation: {rec.primary_citation || `Ref ${rec.reference_code}`}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="pt-2.5 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void openRecordDetail(rec)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View Full Record
                            </button>
                            {rec.source_url && isSafeHttpUrl(rec.source_url) && (
                              <a
                                href={rec.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-emerald-800 dark:text-emerald-400 hover:underline mr-auto"
                              >
                                Source URL
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {canEdit && treeId && !rec.is_living && (
                              <div className="flex items-center gap-1.5 ml-auto">
                                <select
                                  value={mergeTargetById[rec.id] || ''}
                                  onChange={(e) =>
                                    setMergeTargetById((p) => ({ ...p, [rec.id]: e.target.value }))
                                  }
                                  className="max-w-[155px] px-2 py-1 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                                >
                                  <option value="">New person + cite</option>
                                  {people.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      Attach: {p.firstName} {p.lastName}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  disabled={isCited || citingId === rec.id}
                                  onClick={() => void handleCiteToTree(rec)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                                >
                                  {isCited ? <Check className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                                  {isCited ? 'Saved' : 'Save'}
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Pagination Bar */}
                  {searchTotalPages > 1 && (
                    <div className="flex items-center justify-between pt-2 border-t border-zinc-200 dark:border-zinc-800">
                      <button
                        type="button"
                        disabled={searching || searchPage <= 1}
                        onClick={() => void runSearch(undefined, { page: searchPage - 1 })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Previous
                      </button>
                      <span className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                        Page {searchPage} of {searchTotalPages}
                      </span>
                      <button
                        type="button"
                        disabled={searching || searchPage >= searchTotalPages}
                        onClick={() => void runSearch(undefined, { page: searchPage + 1 })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 1B: INTERNATIONAL REGIONS & GLOBAL ARCHIVE CATALOG */}
      {subTab === 'international' && (
        <InternationalGenealogyHub
          isAdmin={Boolean(status?.isAdmin)}
          configured={Boolean(status?.configured)}
          schemaReady={Boolean(status?.schemaReady)}
          onSearchCountryOrRegion={(opts) => {
            if (opts.worldRegion) setWorldRegionFilter(opts.worldRegion);
            if (opts.country !== undefined) setCountry(opts.country);
            if (opts.historicalJurisdiction !== undefined) setHistoricalJurisdiction(opts.historicalJurisdiction);
            if (opts.q !== undefined) setEventKeyword(opts.q);
            setSubTab('search');
            if (status?.configured && status.schemaReady) {
              void runSearch(undefined, {
                overrideWorldRegion: opts.worldRegion || 'all',
                overrideCountry: opts.country,
                overrideHistoricalJurisdiction: opts.historicalJurisdiction,
                overrideEventKeyword: opts.q,
                page: 1,
              });
            }
          }}
          onBannerError={setBannerError}
          onBannerNotice={setBannerNotice}
        />
      )}

      {/* TAB 1C: HISTORICAL DOCUMENTS & PHOTOGRAPHS ARCHIVE */}
      {subTab === 'documents' && (
        <HistoricalDocumentsArchive
          treeId={treeId}
          userId={userId}
          people={people}
          canEdit={canEdit}
          isAdmin={Boolean(status?.isAdmin)}
          configured={Boolean(status?.configured)}
          schemaReady={Boolean(status?.schemaReady)}
          collections={collections}
          repositories={adminData?.repositories || []}
          onImportedPerson={onImportedPerson}
          onStatusRefresh={loadStatus}
          onBannerError={setBannerError}
          onBannerNotice={setBannerNotice}
        />
      )}

      {/* TAB 2: TREE MATCHES (Full-Tree Discovery with Progress Tracking) */}
      {subTab === 'matches' && (() => {
        const peopleById = new Map(people.map((p) => [p.id, p]));
        const progressPct =
          matchProgress.total > 0
            ? Math.min(100, Math.round((matchProgress.scanned / matchProgress.total) * 100))
            : 0;

        const filteredGroups = matchGroups.filter((group) => {
          if (matchFilter === 'with_matches') return group.matches.length > 0;
          if (matchFilter === 'with_conflicts') {
            return group.matches.some((m) => (m.differences?.length || 0) > 0);
          }
          return true;
        });

        return (
          <div className="space-y-4">
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                    Automatic Family History Discovery — Entire Tree ({people.length} {people.length === 1 ? 'person' : 'people'})
                  </h3>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 max-w-3xl">
                    Scans every member in your family tree against connected historical records using names, alternate names, birth/death dates, places of residence, parents, spouses, known children, and other documented relationships. Never automatically edits your tree or merges people.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {matching && (
                    <button
                      type="button"
                      onClick={() => {
                        cancelMatchRef.current = true;
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Stop Scan
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={matching || !status?.configured || !status?.schemaReady || people.length === 0}
                    onClick={() => void runTreeMatching()}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
                  >
                    {matching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                    {matching ? 'Scanning Tree…' : matchGroups.length > 0 ? 'Re-scan Entire Tree' : 'Find Records for Entire Tree'}
                  </button>
                </div>
              </div>

              {(!status?.configured || !status?.schemaReady) && (
                <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <span>
                    No connected historical records database is configured yet. Only actual connected records are searched — connect your PostgreSQL credentials to run full-tree discovery.
                  </span>
                </div>
              )}

              {/* Live Progress Bar */}
              {(matching || matchProgress.total > 0) && (
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-zinc-800 dark:text-zinc-200">
                      {matching
                        ? `Scanning ${matchProgress.currentLabel || 'family profiles'}…`
                        : matchProgress.cancelled
                        ? 'Scan stopped before completion'
                        : 'Scan complete'}
                    </span>
                    <span className="text-zinc-500 dark:text-zinc-400 tabular-nums">
                      {matchProgress.scanned} / {matchProgress.total} people ({progressPct}%) ·{' '}
                      {matchProgress.matchesFound} match{matchProgress.matchesFound === 1 ? '' : 'es'} across{' '}
                      {matchProgress.peopleWithMatches} {matchProgress.peopleWithMatches === 1 ? 'person' : 'people'}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-700 dark:bg-emerald-500 transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Filter & Dismissed controls */}
              {matchGroups.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: `All Scanned (${matchGroups.length})` },
                        { id: 'with_matches', label: `With Matches (${matchGroups.filter((g) => g.matches.length > 0).length})` },
                        {
                          id: 'with_conflicts',
                          label: `With Conflicts (${matchGroups.filter((g) => g.matches.some((m) => (m.differences?.length || 0) > 0)).length})`,
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMatchFilter(opt.id)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                          matchFilter === opt.id
                            ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowDismissedMatches((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    {showDismissedMatches ? 'Hide dismissed matches' : 'Show dismissed matches'}
                  </button>
                </div>
              )}
            </div>

            {matchNote && <p className="text-xs text-zinc-500 dark:text-zinc-400 italic">{matchNote}</p>}

            {filteredGroups.map((group) => {
              const treePerson = peopleById.get(group.profileId);
              const isExpanded = expandedMatchProfiles.has(group.profileId);
              const enrichedMatches = group.matches.map((m) => {
                const pairKey = `${group.profileId}:${m.record.id}`;
                return {
                  m,
                  pairKey,
                  saved:
                    localSavedMatchKeys.has(pairKey) ||
                    isRecordSavedForPerson(group.profileId, m.record.id, citations),
                  dismissed:
                    localDismissedMatchKeys.has(pairKey) ||
                    isRecordDismissedForPerson(group.profileId, m.record.id, hints),
                  reviewRequested:
                    localReviewMatchKeys.has(pairKey) ||
                    isRecordReviewRequestedForPerson(group.profileId, m.record.id, tasks),
                };
              });
              const visibleMatches = showDismissedMatches
                ? enrichedMatches
                : enrichedMatches.filter((x) => !x.dismissed);
              const conflictCount = enrichedMatches.filter(
                (x) => !x.dismissed && (x.m.differences?.length || 0) > 0
              ).length;

              return (
                <div
                  key={group.profileId}
                  className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedMatchProfiles((prev) => {
                        const next = new Set(prev);
                        if (next.has(group.profileId)) next.delete(group.profileId);
                        else next.add(group.profileId);
                        return next;
                      })
                    }
                    className="w-full px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                        {group.profileName}
                        {treePerson && (treePerson.birthDate || treePerson.deathDate) && (
                          <span className="text-xs font-sans font-normal text-zinc-500 ml-2">
                            ({treePerson.birthDate || '?'} – {treePerson.deathDate || (treePerson.isLiving ? 'Living' : '?')})
                          </span>
                        )}
                      </h4>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 text-xs">
                      {conflictCount > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 text-[11px] font-medium">
                          <AlertTriangle className="w-3 h-3" />
                          {conflictCount} with conflicts
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                          visibleMatches.length > 0
                            ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                        }`}
                      >
                        {visibleMatches.length} match{visibleMatches.length === 1 ? '' : 'es'}
                      </span>
                      <span className="text-zinc-400 text-xs">{isExpanded ? 'Hide' : 'Show'}</span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-5 pb-5 pt-2 border-t border-zinc-100 dark:border-zinc-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-zinc-500">
                          Review carefully — matches are never automatically applied to this profile.
                        </span>
                        <button
                          type="button"
                          onClick={() => onImportedPerson(group.profileId)}
                          className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          Open Profile in Tree
                        </button>
                      </div>

                      {visibleMatches.length === 0 ? (
                        <p className="text-xs text-zinc-500">No active matches to display for this person.</p>
                      ) : (
                        <div className="space-y-2.5">
                          {visibleMatches.map(({ m, pairKey, saved, dismissed, reviewRequested }) => {
                            const isSaving = busyMatchActionKey === `save:${pairKey}`;
                            const isDismissing = busyMatchActionKey === `dismiss:${pairKey}`;
                            const isReviewing = busyMatchActionKey === `review:${pairKey}`;
                            const anyBusy = isSaving || isDismissing || isReviewing;
                            const conflicts = m.differences || [];
                            const sourceName =
                              m.record.source_title ||
                              m.record.collection_title ||
                              m.record.repository_name ||
                              moduleLabel(m.record.module_type);

                            return (
                              <div
                                key={pairKey}
                                className={`rounded-lg border p-3.5 space-y-2 ${
                                  dismissed
                                    ? 'border-zinc-200/70 dark:border-zinc-800 bg-zinc-50/40 dark:bg-zinc-900/20 opacity-65'
                                    : conflicts.length > 0
                                    ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/20 dark:bg-amber-950/10'
                                    : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40'
                                }`}
                              >
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div>
                                    <span className="font-medium text-sm text-zinc-900 dark:text-zinc-100">
                                      {m.record.full_name}
                                    </span>
                                    {m.record.original_name && m.record.original_name !== m.record.full_name && (
                                      <span className="text-xs text-zinc-500 ml-1.5">
                                        ({m.record.original_name})
                                      </span>
                                    )}
                                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                      {sourceName} · {moduleLabel(m.record.module_type)}
                                      {m.record.birth_date || m.record.birth_year
                                        ? ` · b. ${m.record.birth_date || m.record.birth_year}`
                                        : ''}
                                      {m.record.death_date || m.record.death_year
                                        ? ` · d. ${m.record.death_date || m.record.death_year}`
                                        : ''}
                                    </p>
                                  </div>
                                  <span
                                    className={`px-2 py-0.5 text-[11px] font-medium rounded-md uppercase tracking-wide shrink-0 ${
                                      confidenceClasses[m.confidenceLevel]
                                    }`}
                                  >
                                    {m.confidenceLevel} · {m.score}%
                                  </span>
                                </div>

                                {m.evidence.length > 0 && (
                                  <div className="space-y-0.5">
                                    <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                                      Matching Details
                                    </p>
                                    <ul className="list-disc list-inside text-xs text-zinc-600 dark:text-zinc-300 space-y-0.5">
                                      {m.evidence.map((ev, idx) => (
                                        <li key={idx}>{ev}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {conflicts.length > 0 && (
                                  <div className="p-2.5 rounded-md bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-0.5">
                                    <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300 flex items-center gap-1">
                                      <AlertTriangle className="w-3 h-3" />
                                      Differences &amp; Conflicts ({conflicts.length})
                                    </p>
                                    <ul className="list-disc list-inside text-xs text-amber-900 dark:text-amber-200/90 space-y-0.5">
                                      {conflicts.map((cf, idx) => (
                                        <li key={idx}>{cf}</li>
                                      ))}
                                    </ul>
                                  </div>
                                )}

                                {(saved || reviewRequested || dismissed) && (
                                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium">
                                    {saved && (
                                      <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">
                                        Saved to Sources
                                      </span>
                                    )}
                                    {reviewRequested && (
                                      <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-300">
                                        Review Requested
                                      </span>
                                    )}
                                    {dismissed && (
                                      <span className="px-2 py-0.5 rounded bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                                        Dismissed
                                      </span>
                                    )}
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-zinc-200/60 dark:border-zinc-800">
                                  {m.record.source_url && isSafeHttpUrl(m.record.source_url) ? (
                                    <a
                                      href={m.record.source_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline"
                                    >
                                      View Original Record
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  ) : (
                                    <span className="text-xs text-zinc-400">
                                      {m.record.reference_code ? `Ref: ${m.record.reference_code}` : 'No external link'}
                                    </span>
                                  )}

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {canEdit && (
                                      <button
                                        type="button"
                                        disabled={anyBusy || saved}
                                        onClick={() => void handleSaveDiscoveredMatch(group.profileId, m)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-emerald-700 bg-emerald-900 text-white dark:bg-emerald-600 hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                                      >
                                        {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                                        {saved ? 'Saved' : 'Save Record'}
                                      </button>
                                    )}
                                    {canEdit && !reviewRequested && (
                                      <button
                                        type="button"
                                        disabled={anyBusy}
                                        onClick={() => void handleRequestReviewDiscoveredMatch(group.profileId, group.profileName, m)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-blue-200 dark:border-blue-800 text-blue-800 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer disabled:opacity-50"
                                      >
                                        {isReviewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Flag className="w-3.5 h-3.5" />}
                                        Request Review
                                      </button>
                                    )}
                                    {!dismissed && (
                                      <button
                                        type="button"
                                        disabled={anyBusy}
                                        onClick={() => void handleDismissDiscoveredMatch(group.profileId, m)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                                      >
                                        {isDismissing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                        Dismiss
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* TAB 3: BULK IMPORT (GEDCOM / CSV / JSON) */}
      {subTab === 'import' && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
          <div>
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Bulk Import Historical Collections (GEDCOM, CSV & JSON)
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
              Administrator role required to import into the shared PostgreSQL database. Duplicate hashes are automatically flagged for human review without overwriting or auto-merging.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Collection Category</span>
              <select
                value={importCategory}
                onChange={(e) => {
                  const cat = e.target.value as CollectionCategory;
                  setImportCategory(cat);
                  const matched = COLLECTION_CATEGORIES.find((c) => c.id === cat);
                  if (matched) setImportModule(matched.defaultModule);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              >
                {COLLECTION_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Target Collection</span>
              <select
                value={importCollectionId}
                onChange={(e) => setImportCollectionId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              >
                <option value="">Unassigned collection</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Collection / Source Name</span>
              <input
                type="text"
                value={importSourceName}
                onChange={(e) => setImportSourceName(e.target.value)}
                placeholder="e.g. 1910 Maine Census"
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Source URL</span>
              <input
                type="url"
                value={importSourceUrl}
                onChange={(e) => setImportSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileRef}
              type="file"
              accept=".ged,.gedcom,.csv,.json"
              onChange={(e) => void handleFileUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <FileUp className="w-4 h-4" />
              Select GEDCOM, CSV, or JSON File
            </button>
            <button
              type="button"
              disabled={!status?.isAdmin || parsedItems.length === 0 || importing}
              onClick={() => void handleCommitBulkImport()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
            >
              {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {importing
                ? `Importing ${importProgress.done}/${importProgress.total}...`
                : `Import ${parsedItems.length} Parsed Record${parsedItems.length === 1 ? '' : 's'}`}
            </button>
          </div>

          {!status?.isAdmin && (
            <p className="text-xs text-amber-800 dark:text-amber-300">
              You need administrator access to run imports into the shared historical database. Check the Admin Dashboard tab.
            </p>
          )}

          {parsedItems.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
              <table className="w-full text-xs text-left">
                <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                  <tr>
                    <th className="px-3 py-2">Name</th>
                    <th className="px-3 py-2">Module</th>
                    <th className="px-3 py-2">Birth / Event</th>
                    <th className="px-3 py-2">Location</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {parsedItems.slice(0, 10).map((it, idx) => (
                    <tr key={`${it.fullName}-${idx}`}>
                      <td className="px-3 py-2 text-zinc-900 dark:text-zinc-100">{it.fullName}</td>
                      <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">{moduleLabel(it.moduleType)}</td>
                      <td className="px-3 py-2 font-mono">{it.birthDate || it.eventDate || '—'}</td>
                      <td className="px-3 py-2 truncate max-w-[200px]">{it.eventLocation || it.birthPlace || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3B: COMMUNITY RECORD CONTRIBUTION CENTER (STEP 8) */}
      {subTab === 'contributions' && (
        <CommunityContributionCenter
          treeId={treeId}
          userId={userId}
          userName={userId}
          canEdit={canEdit}
        />
      )}

      {/* TAB 4: ADMINISTRATOR DASHBOARD (5 Collection Importer Pages) */}
      {subTab === 'admin' && (
        <div className="space-y-4">
          {!status?.isAdmin ? (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-8 text-center space-y-3">
              <Shield className="w-8 h-8 text-zinc-400 mx-auto" />
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Administrator Access Required
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
                Only authorized administrators listed in <code className="font-mono">HISTORICAL_ADMIN_EMAILS</code> or the database <code className="font-mono">admin_users</code> table can access Historical Collections, Import Records, Manage Sources, Import History, and Duplicate Review.
              </p>
              {status?.canBootstrapAdmin && (
                <button
                  type="button"
                  onClick={() => void handleBootstrapAdmin()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                >
                  <Shield className="w-3.5 h-3.5" />
                  Claim Initial Administrator Access
                </button>
              )}
            </div>
          ) : (
            <MasterAdminDashboard
              adminData={adminData}
              adminLoading={adminLoading}
              migrationVersion={status?.migrationVersion || null}
              dupStatusFilter={dupStatusFilter}
              onChangeDupStatusFilter={(next) => setDupStatusFilter(next)}
              onRefresh={loadAdminOverview}
              onStatusRefresh={loadStatus}
              onBannerError={setBannerError}
              onBannerNotice={setBannerNotice}
              userId={userId}
              treeId={treeId}
            />
          )}
        </div>
      )}

      {/* Enriched Record Detail Modal with Media Viewer, Citations, Access Date, Person Comparison & Save to Tree */}
      {detailData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div className="space-y-1">
                <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                  {detailData.record.collection_category
                    ? `${collectionCategoryLabel(detailData.record.collection_category)} · ${moduleLabel(detailData.record.module_type)}`
                    : moduleLabel(detailData.record.module_type)}
                </p>
                <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  {detailData.record.full_name}
                </h3>
                <p className="text-xs text-zinc-500">
                  {detailData.collection?.title || detailData.record.source_title || 'Historical Record'}
                  {detailData.repository?.name ? ` · ${detailData.repository.name}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailData(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-8 flex items-center justify-center gap-2 text-sm text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading record details...
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* Core Biographical / Archival Fields */}
                <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <span className="text-zinc-500">Birth:</span>{' '}
                    <span className="text-zinc-900 dark:text-zinc-100 font-mono">
                      {detailData.record.birth_date || detailData.record.birth_year || '—'}
                    </span>
                    {detailData.record.birth_place && (
                      <span className="text-zinc-700 dark:text-zinc-300"> ({detailData.record.birth_place})</span>
                    )}
                  </div>
                  <div>
                    <span className="text-zinc-500">Death:</span>{' '}
                    <span className="text-zinc-900 dark:text-zinc-100 font-mono">
                      {detailData.record.death_date || detailData.record.death_year || '—'}
                    </span>
                    {detailData.record.death_place && (
                      <span className="text-zinc-700 dark:text-zinc-300"> ({detailData.record.death_place})</span>
                    )}
                  </div>
                  <div>
                    <span className="text-zinc-500">Event Date & Location:</span>{' '}
                    <span className="text-zinc-900 dark:text-zinc-100">
                      {[
                        detailData.record.event_date || detailData.record.event_year,
                        detailData.record.event_location ||
                          [detailData.record.city, detailData.record.county, detailData.record.state_province, detailData.record.country]
                            .filter(Boolean)
                            .join(', '),
                      ]
                        .filter(Boolean)
                        .join(' · ') || '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-zinc-500">Date Accessed / Imported:</span>{' '}
                    <span className="text-zinc-900 dark:text-zinc-100 font-mono">
                      {detailData.accessedAt
                        ? new Date(detailData.accessedAt).toLocaleDateString()
                        : detailData.record.created_at
                          ? new Date(detailData.record.created_at).toLocaleDateString()
                          : '—'}
                    </span>
                  </div>
                  {detailData.record.maiden_name && (
                    <div>
                      <span className="text-zinc-500">Maiden Name:</span>{' '}
                      <span className="text-zinc-900 dark:text-zinc-100">{detailData.record.maiden_name}</span>
                    </div>
                  )}
                  {detailData.record.reference_code && (
                    <div>
                      <span className="text-zinc-500">Archive Reference ID:</span>{' '}
                      <span className="text-zinc-900 dark:text-zinc-100 font-mono">{detailData.record.reference_code}</span>
                    </div>
                  )}
                  {(detailData.record.original_name || detailData.record.original_language || detailData.record.world_region) && (
                    <div>
                      <span className="text-zinc-500">Region & Script:</span>{' '}
                      <span className="text-zinc-900 dark:text-zinc-100">
                        {[
                          detailData.record.world_region ? worldRegionLabel(detailData.record.world_region) : null,
                          detailData.record.original_name ? `Original: ${detailData.record.original_name}` : null,
                          detailData.record.original_language ? `Language: ${detailData.record.original_language}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                  )}
                  {(detailData.record.historical_jurisdiction || detailData.record.original_date_text || (detailData.record.calendar_system && detailData.record.calendar_system !== 'gregorian')) && (
                    <div>
                      <span className="text-zinc-500">Historical Border / Calendar:</span>{' '}
                      <span className="text-zinc-900 dark:text-zinc-100">
                        {[
                          detailData.record.historical_jurisdiction ? `Border: ${detailData.record.historical_jurisdiction}` : null,
                          detailData.record.modern_country ? `Modern: ${detailData.record.modern_country}` : null,
                          detailData.record.calendar_system ? calendarSystemLabel(detailData.record.calendar_system) : null,
                          detailData.record.original_date_text ? `Recorded date: ${detailData.record.original_date_text}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                  )}
                  {(detailData.record.related_names?.length ?? 0) > 0 && (
                    <div className="sm:col-span-2">
                      <span className="text-zinc-500">Related Family / Household Members:</span>{' '}
                      <span className="text-zinc-900 dark:text-zinc-100">
                        {detailData.record.related_names!.join(', ')}
                      </span>
                    </div>
                  )}
                </div>

                {/* Attached Legal Document or Historical Photograph */}
                {detailData.media?.file_url &&
                  (isSafeHttpUrl(detailData.media.file_url) ||
                    detailData.media.file_url.startsWith('/api/historical-db/')) && (
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 space-y-2 bg-zinc-50/40 dark:bg-zinc-900/30">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-zinc-900 dark:text-zinc-100">
                          Attached Archival {detailData.media.media_type || 'Document'}
                          {detailData.media.original_filename ? ` (${detailData.media.original_filename})` : ''}
                        </span>
                        <div className="flex items-center gap-3">
                          {detailData.media.allow_download !== false && (
                            <a
                              href={
                                detailData.media.file_url.startsWith('/api/historical-db/')
                                  ? `${detailData.media.file_url}?download=1`
                                  : detailData.media.file_url
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline"
                            >
                              Open / Download
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                      {detailData.media.mime_type === 'application/pdf' ? (
                        <iframe
                          src={detailData.media.file_url}
                          title={detailData.media.caption || detailData.record.full_name}
                          className="w-full h-80 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white"
                        />
                      ) : (
                        <img
                          src={detailData.media.file_url}
                          alt={detailData.media.caption || detailData.record.full_name}
                          className="max-h-72 rounded-lg border border-zinc-200 dark:border-zinc-700 object-contain mx-auto bg-white dark:bg-zinc-950"
                        />
                      )}
                      {(detailData.media.caption || detailData.media.rights_statement) && (
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                          {detailData.media.caption}
                          {detailData.media.rights_statement ? ` · Rights: ${detailData.media.rights_statement}` : ''}
                        </p>
                      )}
                    </div>
                  )}

                {detailData.record.transcript && (
                  <div className="space-y-1">
                    <h4 className="font-medium text-zinc-900 dark:text-zinc-100">Transcript & Notes</h4>
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                      {detailData.record.transcript}
                    </p>
                  </div>
                )}

                {detailData.details && Object.keys(detailData.details).length > 0 && (
                  <div className="space-y-1">
                    <h4 className="font-medium text-zinc-900 dark:text-zinc-100">Module Record Fields</h4>
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {Object.entries(detailData.details)
                        .filter(([k, v]) => k !== 'record_id' && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))
                        .map(([k, v]) => (
                          <div key={k}>
                            <span className="text-zinc-500 capitalize">{k.replace(/_/g, ' ')}:</span>{' '}
                            <span className="text-zinc-900 dark:text-zinc-100">
                              {Array.isArray(v) ? v.join(', ') : String(v)}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {/* Original Archive, Source URL & Citations */}
                <div className="space-y-1.5">
                  <h4 className="font-medium text-zinc-900 dark:text-zinc-100">Source & Citation Details</h4>
                  {detailData.record.source_url && isSafeHttpUrl(detailData.record.source_url) && (
                    <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                      <span className="text-zinc-600 dark:text-zinc-400 truncate">
                        Original Source URL: {detailData.record.source_url}
                      </span>
                      <a
                        href={detailData.record.source_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline shrink-0"
                      >
                        Open
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                  {detailData.record.license_note && (
                    <p className="text-[11px] text-zinc-500">License / Terms: {detailData.record.license_note}</p>
                  )}
                  {detailData.citations.map((c) => (
                    <div key={c.id} className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 space-y-1">
                      <p className="text-zinc-800 dark:text-zinc-200">{c.citation_text}</p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                        {c.confidence && <span>Confidence: {c.confidence}</span>}
                        {c.accessed_at && <span>Accessed: {c.accessed_at}</span>}
                        {c.source_url && isSafeHttpUrl(c.source_url) && (
                          <a
                            href={c.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline"
                          >
                            Source link
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Compare Record with Existing Family Tree Person (Never Auto-Merges) */}
                {people.length > 0 && !detailData.record.is_living && (
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 space-y-3 bg-zinc-50/50 dark:bg-zinc-900/30">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-medium text-zinc-900 dark:text-zinc-100">
                        <Scale className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                        Compare with Family Tree Person
                      </div>
                      <span className="text-[11px] text-zinc-500">Uncertain matches are never auto-merged</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={comparePersonId}
                        onChange={(e) => {
                          setComparePersonId(e.target.value);
                          setComparisonResult(null);
                        }}
                        className="flex-1 min-w-[200px] px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                      >
                        <option value="">Select person in your family tree...</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.firstName} {p.lastName}
                            {p.birthDate ? ` (b. ${p.birthDate})` : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!comparePersonId || comparingRecord}
                        onClick={() => void compareRecordWithSelectedPerson(detailData.record.id, comparePersonId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-800 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 disabled:opacity-50 cursor-pointer"
                      >
                        {comparingRecord ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                        Check Match Score
                      </button>
                    </div>

                    {comparisonResult && (
                      <div className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121821] p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-zinc-900 dark:text-zinc-100">
                            Match Confidence Score
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-medium rounded-md uppercase ${
                              confidenceClasses[comparisonResult.confidenceLevel]
                            }`}
                          >
                            {comparisonResult.confidenceLevel} · {comparisonResult.score}%
                          </span>
                        </div>
                        {comparisonResult.evidence.length > 0 ? (
                          <div>
                            <p className="text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
                              Matching Evidence:
                            </p>
                            <ul className="list-disc list-inside text-zinc-600 dark:text-zinc-300 space-y-0.5 mt-0.5">
                              {comparisonResult.evidence.map((ev) => (
                                <li key={ev}>{ev}</li>
                              ))}
                            </ul>
                          </div>
                        ) : (
                          <p className="text-[11px] text-zinc-500">No strong matching fields identified.</p>
                        )}
                        {comparisonResult.differences.length > 0 && (
                          <div>
                            <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                              Differences to Review Carefully:
                            </p>
                            <ul className="list-disc list-inside text-amber-800 dark:text-amber-300 space-y-0.5 mt-0.5">
                              {comparisonResult.differences.map((df) => (
                                <li key={df}>{df}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Manual Save to Family Tree Action Bar */}
                {canEdit && treeId && !detailData.record.is_living && (
                  <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-zinc-500">
                      Attach this archival record as a source citation on your Firestore family tree:
                    </span>
                    <div className="flex items-center gap-2 ml-auto">
                      <select
                        value={comparePersonId || mergeTargetById[detailData.record.id] || ''}
                        onChange={(e) => {
                          setComparePersonId(e.target.value);
                          setMergeTargetById((p) => ({ ...p, [detailData.record.id]: e.target.value }));
                        }}
                        className="max-w-[200px] px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                      >
                        <option value="">Create New Person + Citation</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            Attach to: {p.firstName} {p.lastName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={citedIds.has(detailData.record.id) || citingId === detailData.record.id}
                        onClick={() =>
                          void handleCiteToTree(
                            detailData.record,
                            comparePersonId || mergeTargetById[detailData.record.id] || undefined
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                      >
                        {citedIds.has(detailData.record.id) ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <BookmarkPlus className="w-3.5 h-3.5" />
                        )}
                        {citedIds.has(detailData.record.id) ? 'Saved to Family Tree' : 'Save Record to Family Tree'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
