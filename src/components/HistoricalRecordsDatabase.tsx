import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  Database,
  Download,
  ExternalLink,
  FileUp,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isSafeHttpUrl, normalizeUrl, safeStr } from '../lib/deepSearch';
import { parseTreeFile } from '../lib/treeImport';
import {
  apiFetchJson,
  getAuthHeaders,
  moduleLabel,
  type AdminOverviewData,
  type HistoricalCollection,
  type HistoricalDbRecord,
  type HistoricalDbStatus,
  type HistoricalModuleType,
  type ProfileMatchGroup,
} from '../lib/historicalDbClient';
import { MAX_LENGTHS, type Person } from '../types';

interface HistoricalRecordsDatabaseProps {
  treeId: string;
  userId: string;
  people: Person[];
  canEdit: boolean;
  onImportedPerson: (personId: string) => void;
}

type SubTab = 'search' | 'matches' | 'import' | 'admin';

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
  canEdit,
  onImportedPerson,
}) => {
  const [subTab, setSubTab] = useState<SubTab>('search');
  const [status, setStatus] = useState<HistoricalDbStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  // Search state
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [surname, setSurname] = useState('');
  const [maidenName, setMaidenName] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [deathYear, setDeathYear] = useState('');
  const [location, setLocation] = useState('');
  const [country, setCountry] = useState('');
  const [stateProvince, setStateProvince] = useState('');
  const [county, setCounty] = useState('');
  const [moduleFilter, setModuleFilter] = useState<'all' | HistoricalModuleType>('all');
  const [includeVariants, setIncludeVariants] = useState(true);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<HistoricalDbRecord[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);
  const [citedIds, setCitedIds] = useState<Set<string>>(new Set());
  const [mergeTargetById, setMergeTargetById] = useState<Record<string, string>>({});
  const [citingId, setCitingId] = useState<string | null>(null);

  // Record detail modal
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<{
    record: HistoricalDbRecord;
    details: Record<string, unknown> | null;
    citations: Array<{ id: string; citation_text: string; source_url?: string | null; reference_code?: string | null; confidence?: string }>;
    collection: HistoricalCollection | null;
  } | null>(null);

  // Tree Matching state
  const [matching, setMatching] = useState(false);
  const [matchGroups, setMatchGroups] = useState<ProfileMatchGroup[]>([]);
  const [matchNote, setMatchNote] = useState('');

  // Import state
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [importFormat, setImportFormat] = useState<'gedcom' | 'csv' | 'json'>('csv');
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
  const [newColTitle, setNewColTitle] = useState('');
  const [newColModule, setNewColModule] = useState<HistoricalModuleType>('census');
  const [newColCountry, setNewColCountry] = useState('');
  const [newColSourceUrl, setNewColSourceUrl] = useState('');
  const [newRepoName, setNewRepoName] = useState('');
  const [newRepoLevel, setNewRepoLevel] = useState('national');
  const [newRepoCountry, setNewRepoCountry] = useState('');
  const [syncProvider, setSyncProvider] = useState('chronicling_america');
  const [syncQuery, setSyncQuery] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);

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
      const data = await apiFetchJson<AdminOverviewData>('/api/historical-db/admin/overview');
      setAdminData(data);
      setCollections(data.collections || []);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to load admin overview.');
    } finally {
      setAdminLoading(false);
    }
  }, [status?.isAdmin]);

  useEffect(() => {
    if (subTab === 'admin' && status?.isAdmin) {
      void loadAdminOverview();
    }
  }, [loadAdminOverview, status?.isAdmin, subTab]);

  const runSearch = async (e?: React.FormEvent, overrideModule?: 'all' | HistoricalModuleType) => {
    if (e) e.preventDefault();
    if (!status?.configured || !status.schemaReady) return;
    const mod = overrideModule ?? moduleFilter;
    if (overrideModule) setModuleFilter(overrideModule);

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
      if (location.trim()) params.set('location', location.trim());
      if (country.trim()) params.set('country', country.trim());
      if (stateProvince.trim()) params.set('state', stateProvince.trim());
      if (county.trim()) params.set('county', county.trim());
      if (mod !== 'all') params.set('moduleType', mod);
      params.set('includeVariants', String(includeVariants));
      params.set('limit', '40');

      const res = await apiFetchJson<{ records: HistoricalDbRecord[]; total: number }>(
        `/api/historical-db/search?${params.toString()}`
      );
      setSearchResults(res.records || []);
      setSearchTotal(res.total || 0);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearching(false);
    }
  };

  const openRecordDetail = async (rec: HistoricalDbRecord) => {
    setDetailLoading(true);
    setDetailData({ record: rec, details: null, citations: [], collection: null });
    try {
      const data = await apiFetchJson<{
        record: HistoricalDbRecord;
        details: Record<string, unknown> | null;
        citations: Array<{ id: string; citation_text: string; source_url?: string | null; reference_code?: string | null; confidence?: string }>;
        collection: HistoricalCollection | null;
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
    setMatching(true);
    setBannerError(null);
    try {
      const payloadProfiles = people.slice(0, 20).map((p) => ({
        id: p.id,
        firstName: p.firstName,
        lastName: p.lastName,
        maidenName: p.maidenName,
        birthDate: p.birthDate,
        deathDate: p.deathDate,
        birthPlace: p.birthPlace,
        deathPlace: p.deathPlace,
      }));
      const res = await apiFetchJson<{ results: ProfileMatchGroup[]; note: string }>('/api/historical-db/match', {
        method: 'POST',
        body: JSON.stringify({ profiles: payloadProfiles }),
      });
      setMatchGroups(res.results || []);
      setMatchNote(res.note || '');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Matching failed.');
    } finally {
      setMatching(false);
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
            sourceFormat: importFormat,
            sourceName: importSourceName.trim() || `${importFormat.toUpperCase()} Import`,
            sourceUrl: importSourceUrl.trim() || undefined,
            collectionId: importCollectionId || undefined,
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

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColTitle.trim()) return;
    setBannerError(null);
    try {
      await apiFetchJson('/api/historical-db/collections', {
        method: 'POST',
        body: JSON.stringify({
          title: newColTitle.trim(),
          moduleType: newColModule,
          country: newColCountry.trim() || undefined,
          sourceUrl: newColSourceUrl.trim() || undefined,
        }),
      });
      setNewColTitle('');
      setNewColCountry('');
      setNewColSourceUrl('');
      setBannerNotice('Collection created.');
      await loadAdminOverview();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to create collection.');
    }
  };

  const handleCreateRepository = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRepoName.trim()) return;
    setBannerError(null);
    try {
      await apiFetchJson('/api/historical-db/repositories', {
        method: 'POST',
        body: JSON.stringify({
          name: newRepoName.trim(),
          repositoryLevel: newRepoLevel,
          country: newRepoCountry.trim() || undefined,
        }),
      });
      setNewRepoName('');
      setNewRepoCountry('');
      setBannerNotice('Archive repository added.');
      await loadAdminOverview();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to create repository.');
    }
  };

  const handleToggleCollectionVisibility = async (col: HistoricalCollection) => {
    try {
      await apiFetchJson(`/api/historical-db/collections/${col.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isPublic: !col.is_public }),
      });
      await loadAdminOverview();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to update collection.');
    }
  };

  const handleDeleteCollection = async (colId: string) => {
    try {
      await apiFetchJson(`/api/historical-db/collections/${colId}`, { method: 'DELETE' });
      await loadAdminOverview();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to delete collection.');
    }
  };

  const handleReviewDuplicate = async (dupId: string, nextStatus: string) => {
    try {
      await apiFetchJson(`/api/historical-db/admin/duplicates/${dupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadAdminOverview();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Failed to update duplicate.');
    }
  };

  const handleSyncExternalArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!syncQuery.trim() || syncBusy) return;
    setSyncBusy(true);
    setBannerError(null);
    setBannerNotice(null);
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
          collectionId: importCollectionId || undefined,
        }),
      });
      setBannerNotice(
        res.message ||
          `Synced ${res.fetchedCount} live result(s): imported ${res.importedCount}, flagged ${res.duplicateCount} possible duplicate(s).`
      );
      await loadAdminOverview();
      await loadStatus();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'External sync failed.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleDownloadBackup = async () => {
    setBannerError(null);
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
      setBannerError(err instanceof Error ? err.message : 'Backup download failed.');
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
            { id: 'matches' as SubTab, label: 'Tree Matches', icon: Sparkles },
            { id: 'import' as SubTab, label: 'Import (GEDCOM/CSV/JSON)', icon: FileUp },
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
              <strong>Settings &gt; Secrets</strong> (never in browser code). Then run{' '}
              <code className="font-mono">supabase/migrations/001_historical_records_schema.sql</code> in your Supabase SQL Editor. No fabricated records are displayed until real collections are imported.
            </p>
          ) : (
            <p className="text-xs leading-relaxed">
              Connected to Supabase, but the 12-module tables were not found yet. Open your Supabase Dashboard → SQL Editor and execute{' '}
              <code className="font-mono font-semibold">supabase/migrations/001_historical_records_schema.sql</code>, then click <strong>Refresh</strong> above.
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
          {/* 12 Database Modules Directory */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
            {(status?.modules || []).map((mod) => {
              const selected = moduleFilter === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => void runSearch(undefined, selected ? 'all' : mod.id)}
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
            onSubmit={(e) => void runSearch(e)}
            className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3"
          >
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
                placeholder="Surname"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={maidenName}
                onChange={(e) => setMaidenName(e.target.value)}
                placeholder="Maiden name"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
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
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Location (city/parish)"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <select
                value={moduleFilter}
                onChange={(e) => setModuleFilter(e.target.value as 'all' | HistoricalModuleType)}
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              >
                <option value="all">All 12 modules</option>
                {MODULE_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder="Country"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={stateProvince}
                onChange={(e) => setStateProvince(e.target.value)}
                placeholder="State / Province"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <input
                type="text"
                value={county}
                onChange={(e) => setCounty(e.target.value)}
                placeholder="County / District"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
              <button
                type="submit"
                disabled={searching || !status?.configured || !status?.schemaReady}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
              >
                {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                Search Database
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={includeVariants}
                onChange={(e) => setIncludeVariants(e.target.checked)}
                className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
              />
              Include spelling variations & historical name variants (Soundex + nicknames like William/Wm/Bill, Elizabeth/Eliza/Betsy)
            </label>
          </form>

          {hasSearched && (
            <div className="space-y-3">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Showing {searchResults.length} of {searchTotal} record{searchTotal === 1 ? '' : 's'}.
              </p>
              {searchResults.length === 0 ? (
                <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center text-sm text-zinc-500 dark:text-zinc-400">
                  No matching historical records found in Supabase PostgreSQL. Import collections via the Import or Admin tab to populate records.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {searchResults.map((rec) => {
                    const isCited = citedIds.has(rec.id);
                    return (
                      <div
                        key={rec.id}
                        className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 flex flex-col justify-between gap-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                            <span className="font-medium text-emerald-800 dark:text-emerald-400">
                              {moduleLabel(rec.module_type)}
                            </span>
                            {rec.is_living && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 dark:text-amber-300">
                                <Lock className="w-3 h-3" />
                                Living (Protected)
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void openRecordDetail(rec)}
                            className="text-left text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer"
                          >
                            {rec.full_name}
                          </button>
                          <p className="text-xs font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                            {[
                              rec.birth_year ? `b. ${rec.birth_year}` : '',
                              rec.death_year ? `d. ${rec.death_year}` : '',
                              rec.event_year ? `evt. ${rec.event_year}` : '',
                              rec.event_location || rec.birth_place || rec.death_place || rec.country || '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                          {rec.source_title && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                              Source: {rec.source_title}
                            </p>
                          )}
                        </div>

                        <div className="pt-2.5 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2">
                          {rec.source_url && isSafeHttpUrl(rec.source_url) && (
                            <a
                              href={rec.source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-emerald-800 dark:text-emerald-400 hover:underline mr-auto"
                            >
                              Original Source
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {canEdit && treeId && !rec.is_living && (
                            <>
                              <select
                                value={mergeTargetById[rec.id] || ''}
                                onChange={(e) =>
                                  setMergeTargetById((p) => ({ ...p, [rec.id]: e.target.value }))
                                }
                                className="max-w-[160px] px-2 py-1 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                              >
                                <option value="">New person + cite</option>
                                {people.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    Cite: {p.firstName} {p.lastName}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={isCited || citingId === rec.id}
                                onClick={() => void handleCiteToTree(rec)}
                                className="inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                              >
                                {isCited ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                                {isCited ? 'Cited' : 'Cite'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TREE MATCHES */}
      {subTab === 'matches' && (
        <div className="space-y-4">
          <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Match Family Tree Profiles to Historical Records
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1">
                Compares up to 20 profiles from your active Firestore tree using phonetic Soundex, spelling variations, maiden names, date proximity, and location overlap. Uncertain identities are never auto-merged.
              </p>
            </div>
            <button
              type="button"
              disabled={matching || !status?.configured || !status?.schemaReady}
              onClick={() => void runTreeMatching()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
            >
              {matching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              Scan Tree for Matches
            </button>
          </div>

          {matchNote && <p className="text-xs text-zinc-500 dark:text-zinc-400">{matchNote}</p>}

          {matchGroups.map((group) => (
            <div
              key={group.profileId}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3"
            >
              <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                {group.profileName}{' '}
                <span className="text-xs font-sans font-normal text-zinc-500">
                  ({group.matches.length} possible match{group.matches.length === 1 ? '' : 'es'})
                </span>
              </h4>
              {group.matches.length === 0 ? (
                <p className="text-xs text-zinc-500">No probable matches found in the indexed records.</p>
              ) : (
                <div className="space-y-2.5">
                  {group.matches.map((m) => (
                    <div
                      key={`${group.profileId}-${m.record.id}`}
                      className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-medium text-sm text-zinc-900 dark:text-zinc-100">
                            {m.record.full_name}
                          </span>
                          <span className="text-xs text-zinc-500 ml-2">
                            {moduleLabel(m.record.module_type)}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-medium rounded-md uppercase tracking-wide ${
                            confidenceClasses[m.confidenceLevel]
                          }`}
                        >
                          {m.confidenceLevel} · {m.score}%
                        </span>
                      </div>
                      <ul className="list-disc list-inside text-xs text-zinc-600 dark:text-zinc-400 space-y-0.5">
                        {m.evidence.map((ev) => (
                          <li key={ev}>{ev}</li>
                        ))}
                      </ul>
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        {m.record.source_url && isSafeHttpUrl(m.record.source_url) && (
                          <a
                            href={m.record.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-emerald-800 dark:text-emerald-400 hover:underline"
                          >
                            {m.record.source_title || 'View original source'}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            disabled={citedIds.has(m.record.id) || citingId === m.record.id}
                            onClick={() => void handleCiteToTree(m.record, group.profileId)}
                            className="ml-auto inline-flex items-center gap-1 px-3 py-1 text-xs font-medium rounded-lg border border-emerald-700 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer disabled:opacity-50"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            {citedIds.has(m.record.id) ? 'Cited' : 'Cite to Profile'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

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
              <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Default Module</span>
              <select
                value={importModule}
                onChange={(e) => setImportModule(e.target.value as HistoricalModuleType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              >
                {MODULE_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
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

      {/* TAB 4: ADMINISTRATOR DASHBOARD */}
      {subTab === 'admin' && (
        <div className="space-y-4">
          {!status?.isAdmin ? (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-8 text-center space-y-3">
              <Shield className="w-8 h-8 text-zinc-400 mx-auto" />
              <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Administrator Access Required
              </h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
                Only authorized administrators listed in <code className="font-mono">HISTORICAL_ADMIN_EMAILS</code> or the database <code className="font-mono">admin_users</code> table can manage collections, run bulk imports, review duplicates, or download backups.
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
          ) : adminLoading && !adminData ? (
            <div className="p-10 flex items-center justify-center gap-2 text-sm text-zinc-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading admin dashboard...
            </div>
          ) : adminData ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {[
                  { label: 'Total Records', value: adminData.stats.totalRecords },
                  { label: 'Living Protected', value: adminData.stats.livingProtectedCount },
                  { label: 'Private', value: adminData.stats.privateCount },
                  { label: 'Collections', value: adminData.stats.collectionsCount },
                  { label: 'Pending Dups', value: adminData.stats.pendingDuplicatesCount },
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-zinc-500">
                  Migration: <code className="font-mono">{status.migrationVersion || '001'}</code>
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDownloadBackup()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download JSON Backup
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadAdminOverview()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh
                  </button>
                </div>
              </div>

              {/* Manage Collections */}
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
                <h3 className="text-base font-serif font-medium">Collections</h3>
                <form onSubmit={(e) => void handleCreateCollection(e)} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  <input
                    type="text"
                    required
                    value={newColTitle}
                    onChange={(e) => setNewColTitle(e.target.value)}
                    placeholder="Collection title"
                    className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                  <select
                    value={newColModule}
                    onChange={(e) => setNewColModule(e.target.value as HistoricalModuleType)}
                    className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    {MODULE_OPTIONS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newColCountry}
                    onChange={(e) => setNewColCountry(e.target.value)}
                    placeholder="Country"
                    className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                  >
                    Create Collection
                  </button>
                </form>
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {adminData.collections.map((c) => (
                    <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.title}</span>
                        <span className="text-zinc-500 ml-2">
                          {moduleLabel(c.module_type)} · {c.record_count} rec
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleToggleCollectionVisibility(c)}
                          className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                        >
                          {c.is_public ? 'Public' : 'Hidden'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCollection(c.id)}
                          className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                          aria-label="Delete collection"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Repositories */}
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
                <h3 className="text-base font-serif font-medium flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                  Archive Repositories (County, State, National, International)
                </h3>
                <form onSubmit={(e) => void handleCreateRepository(e)} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <input
                    type="text"
                    required
                    value={newRepoName}
                    onChange={(e) => setNewRepoName(e.target.value)}
                    placeholder="Repository name"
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
                  <button
                    type="submit"
                    className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 cursor-pointer"
                  >
                    Add Repository
                  </button>
                </form>
              </div>

              {/* Authorized Open-Archive API Sync */}
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
                <h3 className="text-base font-serif font-medium">Authorized Open-Archive API Sync</h3>
                <p className="text-xs text-zinc-500">
                  Pulls live records directly from allowlisted public archive APIs (no fake records).
                </p>
                <form onSubmit={(e) => void handleSyncExternalArchive(e)} className="flex flex-wrap gap-2">
                  <select
                    value={syncProvider}
                    onChange={(e) => setSyncProvider(e.target.value)}
                    className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    {adminData.integrations.map((item) => (
                      <option key={item.provider_key} value={item.provider_key}>
                        {item.display_name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={syncQuery}
                    onChange={(e) => setSyncQuery(e.target.value)}
                    placeholder="Surname, town, or topic..."
                    className="flex-1 min-w-[180px] px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                  <button
                    type="submit"
                    disabled={syncBusy}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                  >
                    {syncBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Sync Live Records
                  </button>
                </form>
              </div>

              {/* Pending Duplicates Queue */}
              {adminData.duplicates.length > 0 && (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
                  <h3 className="text-base font-serif font-medium">Duplicate Review Queue</h3>
                  {adminData.duplicates.map((d) => (
                    <div key={d.id} className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-2 text-xs">
                      <p className="font-medium">
                        {d.primary?.full_name || 'Primary'} ↔ {d.duplicate?.full_name || 'Candidate'}
                      </p>
                      <p className="text-zinc-500">{d.reason}</p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleReviewDuplicate(d.id, 'confirmed_duplicate')}
                          className="px-2.5 py-1 rounded border border-amber-400 text-amber-800 dark:text-amber-300 cursor-pointer"
                        >
                          Confirm Duplicate
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewDuplicate(d.id, 'not_duplicate')}
                          className="px-2.5 py-1 rounded border border-zinc-300 dark:border-zinc-700 cursor-pointer"
                        >
                          Not a Duplicate
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Import Jobs Log */}
              {adminData.importJobs.length > 0 && (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-2">
                  <h3 className="text-base font-serif font-medium">Recent Import Jobs</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-zinc-500 border-b border-zinc-100 dark:border-zinc-800">
                        <tr>
                          <th className="py-2 pr-3">Source</th>
                          <th className="py-2 pr-3">Format</th>
                          <th className="py-2 pr-3">Imported</th>
                          <th className="py-2 pr-3">Dups</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                        {adminData.importJobs.map((j) => (
                          <tr key={j.id}>
                            <td className="py-2 pr-3">{j.source_name}</td>
                            <td className="py-2 pr-3 uppercase font-mono">{j.source_format}</td>
                            <td className="py-2 pr-3 font-mono tabular-nums">{j.imported_rows}</td>
                            <td className="py-2 pr-3 font-mono tabular-nums">{j.duplicate_rows}</td>
                            <td className="py-2 capitalize">{j.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* Record Detail Modal */}
      {detailData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div>
                <p className="text-xs text-emerald-800 dark:text-emerald-400 font-medium">
                  {moduleLabel(detailData.record.module_type)}
                </p>
                <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  {detailData.record.full_name}
                </h3>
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
                {detailData.record.transcript && (
                  <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                    {detailData.record.transcript}
                  </p>
                )}

                {detailData.details && Object.keys(detailData.details).length > 0 && (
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
                )}

                {detailData.citations.length > 0 && (
                  <div className="space-y-1.5">
                    <h4 className="font-medium text-zinc-900 dark:text-zinc-100">Source Citations</h4>
                    {detailData.citations.map((c) => (
                      <div key={c.id} className="p-2.5 rounded border border-zinc-200 dark:border-zinc-800">
                        <p>{c.citation_text}</p>
                        {c.source_url && isSafeHttpUrl(c.source_url) && (
                          <a
                            href={c.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline mt-1"
                          >
                            {c.source_url}
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    ))}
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
