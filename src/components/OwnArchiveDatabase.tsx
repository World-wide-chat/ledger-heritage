import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Database,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isSafeHttpUrl, normalizeUrl, safeStr } from '../lib/deepSearch';
import {
  MAX_LENGTHS,
  type ArchiveRecord,
  type ArchiveRecordType,
  type Person,
} from '../types';

interface OwnArchiveDatabaseProps {
  treeId: string;
  userId: string;
  people: Person[];
  canEdit: boolean;
  onImportedPerson: (personId: string) => void;
}

const RECORD_TYPES: { id: ArchiveRecordType; label: string }[] = [
  { id: 'census', label: 'Census' },
  { id: 'birth', label: 'Birth' },
  { id: 'marriage', label: 'Marriage' },
  { id: 'death', label: 'Death' },
  { id: 'military', label: 'Military' },
  { id: 'newspaper', label: 'Newspaper' },
  { id: 'immigration', label: 'Immigration' },
  { id: 'directory', label: 'Directory' },
  { id: 'probate', label: 'Probate / Deed' },
  { id: 'other', label: 'Other' },
];

const VALID_RECORD_TYPES = new Set<ArchiveRecordType>(RECORD_TYPES.map((t) => t.id));

function recordTypeLabel(type: ArchiveRecordType): string {
  return RECORD_TYPES.find((t) => t.id === type)?.label || 'Other';
}

function normalizeRecordType(raw: unknown): ArchiveRecordType {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (VALID_RECORD_TYPES.has(s as ArchiveRecordType)) return s as ArchiveRecordType;
  if (s.includes('census')) return 'census';
  if (s.includes('birth') || s.includes('baptism')) return 'birth';
  if (s.includes('marr') || s.includes('wed')) return 'marriage';
  if (s.includes('death') || s.includes('burial') || s.includes('obit')) return 'death';
  if (s.includes('mil') || s.includes('draft') || s.includes('war')) return 'military';
  if (s.includes('news') || s.includes('paper') || s.includes('clip')) return 'newspaper';
  if (s.includes('immig') || s.includes('pass') || s.includes('ship') || s.includes('natur')) {
    return 'immigration';
  }
  if (s.includes('dir')) return 'directory';
  if (s.includes('probate') || s.includes('will') || s.includes('deed') || s.includes('land')) {
    return 'probate';
  }
  return 'other';
}

function parseEventYear(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = typeof raw === 'number' ? Math.trunc(raw) : parseInt(String(raw).trim(), 10);
  if (Number.isFinite(n) && n >= 1000 && n <= 2100) return n;
  const match = String(raw).match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  if (match) return parseInt(match[1], 10);
  return undefined;
}

function parseCsvList(raw: unknown, maxItems: number, maxLen = 80): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => safeStr(String(item || ''), maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  return String(raw || '')
    .split(/[;|,]/)
    .map((item) => safeStr(item, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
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
      if (row.some((v) => v.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
      if (ch === '\r') i++;
    } else if (ch === '\r') {
      row.push(cell);
      if (row.some((v) => v.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((v) => v.trim().length > 0)) rows.push(row);
  return rows;
}

function escapeCsvCell(val: string | number | boolean | undefined): string {
  const s = val === undefined || val === null ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function timestampToMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && val !== null) {
    if ('toMillis' in val && typeof (val as { toMillis?: unknown }).toMillis === 'function') {
      return (val as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
      return (val as { seconds: number }).seconds * 1000;
    }
  }
  return 0;
}

interface DraftRecord {
  id?: string;
  fullName: string;
  recordType: ArchiveRecordType;
  eventDate: string;
  eventYear: string;
  location: string;
  collectionTitle: string;
  repository: string;
  referenceCode: string;
  sourceUrl: string;
  transcript: string;
  linkedNamesText: string;
  tagsText: string;
  isPublic: boolean;
}

const EMPTY_DRAFT: DraftRecord = {
  fullName: '',
  recordType: 'census',
  eventDate: '',
  eventYear: '',
  location: '',
  collectionTitle: '',
  repository: '',
  referenceCode: '',
  sourceUrl: '',
  transcript: '',
  linkedNamesText: '',
  tagsText: '',
  isPublic: false,
};

type ImportPreviewRow = Omit<ArchiveRecord, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export const OwnArchiveDatabase: React.FC<OwnArchiveDatabaseProps> = ({
  treeId,
  userId,
  people,
  canEdit,
  onImportedPerson,
}) => {
  const [records, setRecords] = useState<ArchiveRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ArchiveRecordType>('all');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine' | 'public' | 'private'>('all');
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');

  const [editorOpen, setEditorOpen] = useState(false);
  const [draft, setDraft] = useState<DraftRecord>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [mergeTargetById, setMergeTargetById] = useState<Record<string, string>>({});
  const [citedIds, setCitedIds] = useState<Set<string>>(new Set());

  const [importOpen, setImportOpen] = useState(false);
  const [importRows, setImportRows] = useState<ImportPreviewRow[]>([]);
  const [importDefaultPublic, setImportDefaultPublic] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRecords = useCallback(async () => {
    if (!userId) {
      setRecords([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const colRef = collection(db, 'archiveRecords');
    try {
      const [mineSnap, pubSnap] = await Promise.all([
        getDocs(query(colRef, where('ownerId', '==', userId), limit(250))),
        getDocs(query(colRef, where('isPublic', '==', true), limit(250))),
      ]);
      const byId = new Map<string, ArchiveRecord>();
      for (const snap of [mineSnap, pubSnap]) {
        snap.forEach((docSnap) => {
          const data = docSnap.data() as ArchiveRecord;
          byId.set(docSnap.id, {
            ...data,
            id: docSnap.id,
            linkedNames: Array.isArray(data.linkedNames) ? data.linkedNames : [],
            tags: Array.isArray(data.tags) ? data.tags : [],
          });
        });
      }
      const list = Array.from(byId.values()).sort(
        (a, b) => timestampToMs(b.updatedAt) - timestampToMs(a.updatedAt)
      );
      setRecords(list);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load archive records.';
      setError(msg);
      try {
        handleFirestoreError(err, OperationType.LIST, 'archiveRecords');
      } catch {
        // Logged by handleFirestoreError; display message inline.
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadRecords();
  }, [loadRecords]);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const minY = yearFrom.trim() ? parseInt(yearFrom.trim(), 10) : NaN;
    const maxY = yearTo.trim() ? parseInt(yearTo.trim(), 10) : NaN;

    return records.filter((rec) => {
      if (typeFilter !== 'all' && rec.recordType !== typeFilter) return false;
      if (scopeFilter === 'mine' && rec.ownerId !== userId) return false;
      if (scopeFilter === 'public' && !rec.isPublic) return false;
      if (scopeFilter === 'private' && (rec.isPublic || rec.ownerId !== userId)) return false;

      if (Number.isFinite(minY) && (rec.eventYear === undefined || rec.eventYear < minY)) {
        return false;
      }
      if (Number.isFinite(maxY) && (rec.eventYear === undefined || rec.eventYear > maxY)) {
        return false;
      }

      if (!q) return true;
      const haystack = [
        rec.fullName,
        rec.recordType,
        rec.eventDate,
        rec.eventYear !== undefined ? String(rec.eventYear) : '',
        rec.location,
        rec.collectionTitle,
        rec.repository,
        rec.referenceCode,
        rec.transcript,
        ...(rec.linkedNames || []),
        ...(rec.tags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [records, scopeFilter, searchTerm, typeFilter, userId, yearFrom, yearTo]);

  const stats = useMemo(() => {
    let mine = 0;
    let pub = 0;
    let priv = 0;
    for (const r of records) {
      if (r.ownerId === userId) mine++;
      if (r.isPublic) pub++;
      else if (r.ownerId === userId) priv++;
    }
    return { total: records.length, mine, pub, priv };
  }, [records, userId]);

  const openCreateModal = () => {
    setDraft(EMPTY_DRAFT);
    setError(null);
    setNotice(null);
    setEditorOpen(true);
  };

  const openEditModal = (rec: ArchiveRecord) => {
    setDraft({
      id: rec.id,
      fullName: rec.fullName || '',
      recordType: rec.recordType || 'other',
      eventDate: rec.eventDate || '',
      eventYear: rec.eventYear !== undefined ? String(rec.eventYear) : '',
      location: rec.location || '',
      collectionTitle: rec.collectionTitle || '',
      repository: rec.repository || '',
      referenceCode: rec.referenceCode || '',
      sourceUrl: rec.sourceUrl || '',
      transcript: rec.transcript || '',
      linkedNamesText: (rec.linkedNames || []).join(', '),
      tagsText: (rec.tags || []).join(', '),
      isPublic: Boolean(rec.isPublic),
    });
    setError(null);
    setNotice(null);
    setEditorOpen(true);
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || saving) return;

    const fullName = safeStr(draft.fullName, MAX_LENGTHS.archiveFullName);
    if (!fullName) {
      setError('Full name is required.');
      return;
    }

    const parsedYear = draft.eventYear.trim() ? parseEventYear(draft.eventYear) : undefined;
    if (draft.eventYear.trim() && parsedYear === undefined) {
      setError('Event year must be a valid 4-digit year between 1000 and 2100.');
      return;
    }

    const rawUrl = draft.sourceUrl.trim();
    const safeUrl = rawUrl ? normalizeUrl(rawUrl) : '';
    if (rawUrl && !safeUrl) {
      setError('Source URL must start with http:// or https://.');
      return;
    }

    const linkedNames = parseCsvList(draft.linkedNamesText, 20, 80);
    const tags = parseCsvList(draft.tagsText, 15, 40);

    setSaving(true);
    setError(null);
    setNotice(null);

    try {
      if (draft.id) {
        const updatePayload: Record<string, unknown> = {
          isPublic: Boolean(draft.isPublic),
          fullName,
          recordType: draft.recordType,
          eventDate: safeStr(draft.eventDate, MAX_LENGTHS.archiveEventDate),
          eventYear: parsedYear !== undefined ? parsedYear : deleteField(),
          location: safeStr(draft.location, MAX_LENGTHS.archiveLocation),
          collectionTitle: safeStr(draft.collectionTitle, MAX_LENGTHS.archiveCollectionTitle),
          repository: safeStr(draft.repository, MAX_LENGTHS.archiveRepository),
          referenceCode: safeStr(draft.referenceCode, MAX_LENGTHS.archiveReferenceCode),
          sourceUrl: safeUrl,
          transcript: safeStr(draft.transcript, MAX_LENGTHS.archiveTranscript),
          linkedNames,
          tags,
          updatedAt: serverTimestamp(),
        };
        await updateDoc(doc(db, 'archiveRecords', draft.id), updatePayload);
        setNotice(`Updated record "${fullName}".`);
      } else {
        const newId = `ar_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
        const createPayload: Record<string, unknown> = {
          id: newId,
          ownerId: userId,
          isPublic: Boolean(draft.isPublic),
          fullName,
          recordType: draft.recordType,
          eventDate: safeStr(draft.eventDate, MAX_LENGTHS.archiveEventDate),
          location: safeStr(draft.location, MAX_LENGTHS.archiveLocation),
          collectionTitle: safeStr(draft.collectionTitle, MAX_LENGTHS.archiveCollectionTitle),
          repository: safeStr(draft.repository, MAX_LENGTHS.archiveRepository),
          referenceCode: safeStr(draft.referenceCode, MAX_LENGTHS.archiveReferenceCode),
          sourceUrl: safeUrl,
          transcript: safeStr(draft.transcript, MAX_LENGTHS.archiveTranscript),
          linkedNames,
          tags,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (parsedYear !== undefined) {
          createPayload.eventYear = parsedYear;
        }
        await setDoc(doc(db, 'archiveRecords', newId), createPayload);
        setNotice(`Saved record "${fullName}" to your database.`);
      }
      setEditorOpen(false);
      setDraft(EMPTY_DRAFT);
      await loadRecords();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save record.';
      setError(msg);
      handleFirestoreError(
        err,
        draft.id ? OperationType.UPDATE : OperationType.CREATE,
        draft.id ? `archiveRecords/${draft.id}` : 'archiveRecords'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    if (!userId || busyId !== null) return;
    setBusyId(recordId);
    setError(null);
    setNotice(null);
    try {
      await deleteDoc(doc(db, 'archiveRecords', recordId));
      setRecords((prev) => prev.filter((r) => r.id !== recordId));
      setConfirmDeleteId(null);
      setNotice('Record deleted from your database.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete record.';
      setError(msg);
      handleFirestoreError(err, OperationType.DELETE, `archiveRecords/${recordId}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCiteToTree = async (rec: ArchiveRecord) => {
    if (!canEdit || !treeId || busyId !== null) return;
    setBusyId(rec.id);
    setError(null);
    setNotice(null);
    const mergeId = mergeTargetById[rec.id];
    const batch = writeBatch(db);

    try {
      let targetPersonId = mergeId;
      const summaryLine = [
        rec.collectionTitle,
        rec.eventDate || (rec.eventYear !== undefined ? String(rec.eventYear) : ''),
        rec.location,
        rec.referenceCode ? `Ref: ${rec.referenceCode}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const notesText = [summaryLine, rec.transcript].filter(Boolean).join('\n\n').slice(0, MAX_LENGTHS.notes);

      if (!targetPersonId) {
        targetPersonId = `p_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
        const parts = rec.fullName.trim().split(/\s+/);
        const fName = (parts[0] || 'Unknown').slice(0, MAX_LENGTHS.firstName);
        const lName = parts.slice(1).join(' ').slice(0, MAX_LENGTHS.lastName);
        const isBirth = rec.recordType === 'birth';
        const isDeath = rec.recordType === 'death';

        batch.set(doc(db, 'trees', treeId, 'people', targetPersonId), {
          id: targetPersonId,
          treeId,
          firstName: fName,
          lastName: lName,
          maidenName: '',
          gender: 'unknown',
          isLiving: false,
          birthDate: isBirth ? safeStr(rec.eventDate || String(rec.eventYear || ''), MAX_LENGTHS.date) : '',
          birthPlace: isBirth ? safeStr(rec.location || '', MAX_LENGTHS.place) : '',
          deathDate: isDeath ? safeStr(rec.eventDate || String(rec.eventYear || ''), MAX_LENGTHS.date) : '',
          deathPlace: isDeath ? safeStr(rec.location || '', MAX_LENGTHS.place) : '',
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
      const citTitle = safeStr(
        rec.collectionTitle || `${recordTypeLabel(rec.recordType)} Record: ${rec.fullName}`,
        MAX_LENGTHS.citationTitle
      );
      batch.set(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: targetPersonId,
        title: citTitle,
        repository: safeStr(rec.repository || 'Heritage Ledger Records Database', MAX_LENGTHS.repository),
        recordType: safeStr(recordTypeLabel(rec.recordType), MAX_LENGTHS.recordType),
        url: rec.sourceUrl && isSafeHttpUrl(rec.sourceUrl) ? normalizeUrl(rec.sourceUrl) : '',
        confidence: 'primary',
        notes: notesText,
        createdBy: userId,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setCitedIds((prev) => new Set(prev).add(rec.id));
      onImportedPerson(targetPersonId);
      setNotice(`Cited "${rec.fullName}" to your active family tree.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to cite record to tree.';
      setError(msg);
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/citations`);
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadTemplate = () => {
    const headers = [
      'fullName',
      'recordType',
      'eventDate',
      'eventYear',
      'location',
      'collectionTitle',
      'repository',
      'referenceCode',
      'sourceUrl',
      'transcript',
      'linkedNames',
      'tags',
      'isPublic',
    ];
    const sample = [
      'Clara Mae Holloway',
      'census',
      '1920-01-12',
      '1920',
      'Augusta, Kennebec, Maine',
      '1920 U.S. Federal Census',
      'Heritage Ledger Archive',
      'Roll T625_644, ED 38, Page 4B',
      '',
      'Head of household Thomas Holloway (42), wife Clara Mae (39), daughter Edith (14).',
      'Thomas Holloway; Edith Holloway',
      'maine; census-1920',
      'false',
    ];
    const csv = [headers.join(','), sample.map(escapeCsvCell).join(',')].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'heritage-ledger-archive-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const headers = [
      'fullName',
      'recordType',
      'eventDate',
      'eventYear',
      'location',
      'collectionTitle',
      'repository',
      'referenceCode',
      'sourceUrl',
      'transcript',
      'linkedNames',
      'tags',
      'isPublic',
    ];
    const lines = [
      headers.join(','),
      ...filteredRecords.map((r) =>
        [
          r.fullName,
          r.recordType,
          r.eventDate || '',
          r.eventYear ?? '',
          r.location || '',
          r.collectionTitle || '',
          r.repository || '',
          r.referenceCode || '',
          r.sourceUrl || '',
          r.transcript || '',
          (r.linkedNames || []).join('; '),
          (r.tags || []).join('; '),
          r.isPublic ? 'true' : 'false',
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'heritage-ledger-records-export.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportRows([]);

    try {
      const text = await file.text();
      let rawObjects: Record<string, unknown>[] = [];

      if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('[')) {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) {
          throw new Error('JSON file must contain an array of record objects.');
        }
        rawObjects = parsed.filter((x): x is Record<string, unknown> => x && typeof x === 'object');
      } else {
        const rows = parseCsvRows(text);
        if (rows.length < 2) {
          throw new Error('CSV must include a header row and at least one data row.');
        }
        const headers = rows[0].map((h) => h.trim().toLowerCase());
        rawObjects = rows.slice(1).map((cols) => {
          const obj: Record<string, unknown> = {};
          headers.forEach((h, idx) => {
            obj[h] = cols[idx] ?? '';
          });
          return obj;
        });
      }

      const mapKey = (obj: Record<string, unknown>, keys: string[]): unknown => {
        for (const k of keys) {
          if (k in obj && obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
            return obj[k];
          }
          const lower = k.toLowerCase();
          if (lower in obj && obj[lower] !== undefined && obj[lower] !== null && String(obj[lower]).trim() !== '') {
            return obj[lower];
          }
        }
        return '';
      };

      const mapped: ImportPreviewRow[] = [];
      for (const obj of rawObjects) {
        const fullName = safeStr(
          String(mapKey(obj, ['fullName', 'full_name', 'name', 'person']) || ''),
          MAX_LENGTHS.archiveFullName
        );
        if (!fullName) continue;

        const eventDateRaw = String(mapKey(obj, ['eventDate', 'event_date', 'date']) || '');
        const eventYear = parseEventYear(mapKey(obj, ['eventYear', 'event_year', 'year']) || eventDateRaw);
        const rawUrl = String(mapKey(obj, ['sourceUrl', 'source_url', 'url', 'link']) || '').trim();
        const isPubRaw = String(mapKey(obj, ['isPublic', 'is_public', 'public', 'visibility']) || '')
          .trim()
          .toLowerCase();
        const hasExplicitVisibility = isPubRaw === 'true' || isPubRaw === 'yes' || isPubRaw === '1' || isPubRaw === 'public'
          ? true
          : isPubRaw === 'false' || isPubRaw === 'no' || isPubRaw === '0' || isPubRaw === 'private'
            ? false
            : null;

        mapped.push({
          fullName,
          recordType: normalizeRecordType(mapKey(obj, ['recordType', 'record_type', 'type', 'category'])),
          eventDate: safeStr(eventDateRaw, MAX_LENGTHS.archiveEventDate),
          eventYear,
          location: safeStr(String(mapKey(obj, ['location', 'place', 'county', 'city']) || ''), MAX_LENGTHS.archiveLocation),
          collectionTitle: safeStr(
            String(mapKey(obj, ['collectionTitle', 'collection_title', 'collection', 'title', 'source']) || ''),
            MAX_LENGTHS.archiveCollectionTitle
          ),
          repository: safeStr(
            String(mapKey(obj, ['repository', 'archive', 'institution']) || ''),
            MAX_LENGTHS.archiveRepository
          ),
          referenceCode: safeStr(
            String(mapKey(obj, ['referenceCode', 'reference_code', 'reference', 'callNumber', 'roll']) || ''),
            MAX_LENGTHS.archiveReferenceCode
          ),
          sourceUrl: rawUrl ? normalizeUrl(rawUrl) : '',
          transcript: safeStr(
            String(mapKey(obj, ['transcript', 'notes', 'text', 'summary', 'description']) || ''),
            MAX_LENGTHS.archiveTranscript
          ),
          linkedNames: parseCsvList(mapKey(obj, ['linkedNames', 'linked_names', 'relatives']), 20, 80),
          tags: parseCsvList(mapKey(obj, ['tags', 'keywords']), 15, 40),
          isPublic: hasExplicitVisibility ?? importDefaultPublic,
        });
      }

      if (mapped.length === 0) {
        throw new Error('No valid records found (each row needs a fullName / name column).');
      }
      if (mapped.length > 1000) {
        setImportError(`Loaded the first 1,000 of ${mapped.length} rows.`);
        setImportRows(mapped.slice(0, 1000));
      } else {
        setImportRows(mapped);
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse import file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleCommitImport = async () => {
    if (!userId || importing || importRows.length === 0) return;
    setImporting(true);
    setImportError(null);
    setError(null);

    try {
      const CHUNK = 200;
      for (let i = 0; i < importRows.length; i += CHUNK) {
        const chunk = importRows.slice(i, i + CHUNK);
        const batch = writeBatch(db);
        for (const row of chunk) {
          const newId = `ar_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
          const payload: Record<string, unknown> = {
            id: newId,
            ownerId: userId,
            isPublic: row.isPublic,
            fullName: row.fullName,
            recordType: row.recordType,
            eventDate: row.eventDate || '',
            location: row.location || '',
            collectionTitle: row.collectionTitle || '',
            repository: row.repository || '',
            referenceCode: row.referenceCode || '',
            sourceUrl: row.sourceUrl || '',
            transcript: row.transcript || '',
            linkedNames: row.linkedNames,
            tags: row.tags,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (row.eventYear !== undefined) {
            payload.eventYear = row.eventYear;
          }
          batch.set(doc(db, 'archiveRecords', newId), payload);
        }
        await batch.commit();
      }

      const count = importRows.length;
      setImportRows([]);
      setImportOpen(false);
      setNotice(`Imported ${count} historical record${count === 1 ? '' : 's'} into your database.`);
      await loadRecords();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk import failed.';
      setImportError(msg);
      handleFirestoreError(err, OperationType.WRITE, 'archiveRecords');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2.5">
              <Database className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              My Historical Records Database
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
              Store, index, bulk-import, and search your own census entries, vital certificates, military records, clippings, and probate files—keep them private or mark them publicly searchable for Heritage Ledger members.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadRecords()}
              disabled={loading}
              title="Refresh database"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredRecords.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setImportRows([]);
                setImportOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Bulk Import
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Record
            </button>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-3.5 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Total Indexed
            </p>
            <p className="text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
              {stats.total}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-3.5 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              My Records
            </p>
            <p className="text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
              {stats.mine}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-3.5 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Public Archive
            </p>
            <p className="text-xl font-semibold tabular-nums text-emerald-800 dark:text-emerald-400 mt-0.5">
              {stats.pub}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 px-3.5 py-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Private Drafts
            </p>
            <p className="text-xl font-semibold tabular-nums text-zinc-900 dark:text-zinc-100 mt-0.5">
              {stats.priv}
            </p>
          </div>
        </div>

        {/* Search & Filter Bar */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800">
          <div className="relative md:col-span-4">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name, place, collection, transcript, ref..."
              className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | ArchiveRecordType)}
            className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          >
            <option value="all">All types</option>
            {RECORD_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          <select
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as 'all' | 'mine' | 'public' | 'private')}
            className="md:col-span-2 px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          >
            <option value="all">All accessible</option>
            <option value="mine">My records</option>
            <option value="public">Public only</option>
            <option value="private">Private drafts</option>
          </select>
          <input
            type="text"
            inputMode="numeric"
            value={yearFrom}
            onChange={(e) => setYearFrom(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            placeholder="From yr"
            className="md:col-span-2 px-2.5 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          />
          <input
            type="text"
            inputMode="numeric"
            value={yearTo}
            onChange={(e) => setYearTo(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
            placeholder="To yr"
            className="md:col-span-2 px-2.5 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          />
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Results */}
      {loading ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading historical records...
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl bg-white dark:bg-[#121821] p-10 text-center space-y-3">
          <Database className="w-8 h-8 text-zinc-400 mx-auto" />
          <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
            {records.length === 0 ? 'Your archive database is ready' : 'No matching records found'}
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
            {records.length === 0
              ? 'Add your first census, vital certificate, or newspaper record—or upload a CSV/JSON batch to start building your own searchable archive.'
              : 'Try clearing a filter or broadening your search term.'}
          </p>
          {records.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Record
              </button>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download CSV Template
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredRecords.map((rec) => {
            const isMine = rec.ownerId === userId;
            const isCited = citedIds.has(rec.id);
            return (
              <div
                key={rec.id}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                        <span className="font-medium text-zinc-700 dark:text-zinc-300">
                          {recordTypeLabel(rec.recordType)}
                        </span>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          {rec.isPublic ? (
                            <>
                              <Globe className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                              Public
                            </>
                          ) : (
                            <>
                              <Lock className="w-3 h-3 text-zinc-400" />
                              Private
                            </>
                          )}
                        </span>
                        {rec.eventYear !== undefined && (
                          <>
                            <span>·</span>
                            <span className="font-mono tabular-nums">{rec.eventYear}</span>
                          </>
                        )}
                      </div>
                      <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5 break-words">
                        {rec.fullName}
                      </h3>
                    </div>

                    {isMine && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          title="Edit record"
                          aria-label="Edit record"
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {confirmDeleteId === rec.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyId === rec.id}
                              onClick={() => void handleDeleteRecord(rec.id)}
                              className="px-2 py-1 text-[11px] font-medium rounded bg-red-600 text-white hover:bg-red-700 cursor-pointer disabled:opacity-60"
                            >
                              {busyId === rec.id ? '...' : 'Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-1.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(rec.id)}
                            title="Delete record"
                            aria-label="Delete record"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-zinc-600 dark:text-zinc-400">
                    {[
                      rec.eventDate && `Date: ${rec.eventDate}`,
                      rec.location && `Location: ${rec.location}`,
                      rec.collectionTitle && `Collection: ${rec.collectionTitle}`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'No date or location recorded.'}
                  </p>

                  {(rec.repository || rec.referenceCode) && (
                    <p className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                      {[rec.repository, rec.referenceCode && `Ref: ${rec.referenceCode}`]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}

                  {rec.transcript && (
                    <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed line-clamp-4 whitespace-pre-line">
                      {rec.transcript}
                    </p>
                  )}

                  {(rec.linkedNames.length > 0 || rec.tags.length > 0) && (
                    <div className="space-y-1 text-xs text-zinc-500 dark:text-zinc-400">
                      {rec.linkedNames.length > 0 && (
                        <p>
                          <span className="font-medium text-zinc-600 dark:text-zinc-300">
                            Related people:
                          </span>{' '}
                          {rec.linkedNames.join(', ')}
                        </p>
                      )}
                      {rec.tags.length > 0 && (
                        <p>
                          <span className="font-medium text-zinc-600 dark:text-zinc-300">Tags:</span>{' '}
                          {rec.tags.join(', ')}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 space-y-2.5">
                  {rec.sourceUrl && isSafeHttpUrl(rec.sourceUrl) && (
                    <a
                      href={rec.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline break-all"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span>{rec.sourceUrl}</span>
                    </a>
                  )}

                  {canEdit && treeId && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={mergeTargetById[rec.id] || ''}
                        onChange={(e) =>
                          setMergeTargetById((prev) => ({ ...prev, [rec.id]: e.target.value }))
                        }
                        className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                      >
                        <option value="">Create new person & cite</option>
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            Cite onto {p.firstName} {p.lastName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={isCited || busyId !== null}
                        onClick={() => void handleCiteToTree(rec)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                          isCited
                            ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-900 dark:text-emerald-300'
                            : 'bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500'
                        }`}
                      >
                        {busyId === rec.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isCited ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Cited
                          </>
                        ) : mergeTargetById[rec.id] ? (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            Cite to Person
                          </>
                        ) : (
                          <>
                            <Plus className="w-3.5 h-3.5" />
                            Add & Cite
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Record Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                {draft.id ? 'Edit Historical Record' : 'Add Historical Record'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveDraft(e)} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="sm:col-span-2 block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Full Name *
                  </span>
                  <input
                    type="text"
                    required
                    maxLength={MAX_LENGTHS.archiveFullName}
                    value={draft.fullName}
                    onChange={(e) => setDraft((d) => ({ ...d, fullName: e.target.value }))}
                    placeholder="e.g. Clara Mae Holloway"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Record Type *
                  </span>
                  <select
                    value={draft.recordType}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, recordType: e.target.value as ArchiveRecordType }))
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  >
                    {RECORD_TYPES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Event Date
                  </span>
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.archiveEventDate}
                    value={draft.eventDate}
                    onChange={(e) => setDraft((d) => ({ ...d, eventDate: e.target.value }))}
                    placeholder="e.g. 12 Jan 1920"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Event Year
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={draft.eventYear}
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, eventYear: e.target.value.replace(/[^0-9]/g, '').slice(0, 4) }))
                    }
                    placeholder="e.g. 1920"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Location
                  </span>
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.archiveLocation}
                    value={draft.location}
                    onChange={(e) => setDraft((d) => ({ ...d, location: e.target.value }))}
                    placeholder="City, County, State"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Collection Title
                  </span>
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.archiveCollectionTitle}
                    value={draft.collectionTitle}
                    onChange={(e) => setDraft((d) => ({ ...d, collectionTitle: e.target.value }))}
                    placeholder="e.g. 1920 U.S. Federal Census"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Repository / Archive
                  </span>
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.archiveRepository}
                    value={draft.repository}
                    onChange={(e) => setDraft((d) => ({ ...d, repository: e.target.value }))}
                    placeholder="e.g. Maine State Archives"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Reference Code / Call Number
                  </span>
                  <input
                    type="text"
                    maxLength={MAX_LENGTHS.archiveReferenceCode}
                    value={draft.referenceCode}
                    onChange={(e) => setDraft((d) => ({ ...d, referenceCode: e.target.value }))}
                    placeholder="Roll, ED, Page, Box, Folder"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Source URL (optional)
                  </span>
                  <input
                    type="url"
                    maxLength={MAX_LENGTHS.archiveSourceUrl}
                    value={draft.sourceUrl}
                    onChange={(e) => setDraft((d) => ({ ...d, sourceUrl: e.target.value }))}
                    placeholder="https://..."
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  Transcript / Extracted Notes
                </span>
                <textarea
                  rows={4}
                  maxLength={MAX_LENGTHS.archiveTranscript}
                  value={draft.transcript}
                  onChange={(e) => setDraft((d) => ({ ...d, transcript: e.target.value }))}
                  placeholder="Verbatim transcription, household members, occupation, or source notes..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Related Names (comma-separated, max 20)
                  </span>
                  <input
                    type="text"
                    value={draft.linkedNamesText}
                    onChange={(e) => setDraft((d) => ({ ...d, linkedNamesText: e.target.value }))}
                    placeholder="Thomas Holloway, Edith Holloway"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Tags (comma-separated, max 15)
                  </span>
                  <input
                    type="text"
                    value={draft.tagsText}
                    onChange={(e) => setDraft((d) => ({ ...d, tagsText: e.target.value }))}
                    placeholder="maine, census-1920"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.isPublic}
                  onChange={(e) => setDraft((d) => ({ ...d, isPublic: e.target.checked }))}
                  className="mt-0.5 rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                />
                <span className="text-xs text-zinc-700 dark:text-zinc-300">
                  <strong className="font-medium">Make publicly searchable</strong> — signed-in Heritage Ledger members can search and cite this record. Leave unchecked to keep it as a private draft.
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {draft.id ? 'Save Changes' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Bulk Import CSV or JSON
              </h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Upload a CSV or JSON file with columns such as <code className="font-mono">fullName</code>, <code className="font-mono">recordType</code>, <code className="font-mono">eventDate</code>, <code className="font-mono">eventYear</code>, <code className="font-mono">location</code>, <code className="font-mono">collectionTitle</code>, <code className="font-mono">repository</code>, <code className="font-mono">referenceCode</code>, <code className="font-mono">sourceUrl</code>, <code className="font-mono">transcript</code>, <code className="font-mono">linkedNames</code>, <code className="font-mono">tags</code>, and <code className="font-mono">isPublic</code>.
              </p>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  onChange={(e) => void handleImportFile(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Choose CSV / JSON File
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download CSV Template
                </button>
              </div>

              <label className="flex items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importDefaultPublic}
                  onChange={(e) => setImportDefaultPublic(e.target.checked)}
                  className="rounded border-zinc-300 text-emerald-800 focus:ring-emerald-700"
                />
                Mark imported records publicly searchable (unless row specifies false)
              </label>

              {importError && (
                <div className="p-3 rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300">
                  {importError}
                </div>
              )}

              {importRows.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                    Ready to import {importRows.length} record{importRows.length === 1 ? '' : 's'} (showing first {Math.min(8, importRows.length)}):
                  </p>
                  <div className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400">
                        <tr>
                          <th className="px-3 py-2 font-medium">Name</th>
                          <th className="px-3 py-2 font-medium">Type</th>
                          <th className="px-3 py-2 font-medium">Year</th>
                          <th className="px-3 py-2 font-medium">Location</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                        {importRows.slice(0, 8).map((row, idx) => (
                          <tr key={`${row.fullName}-${idx}`}>
                            <td className="px-3 py-2 text-zinc-900 dark:text-zinc-100">
                              {row.fullName}
                            </td>
                            <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400">
                              {recordTypeLabel(row.recordType)}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums text-zinc-600 dark:text-zinc-400">
                              {row.eventYear ?? '—'}
                            </td>
                            <td className="px-3 py-2 text-zinc-600 dark:text-zinc-400 truncate max-w-[180px]">
                              {row.location || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importing || importRows.length === 0}
                onClick={() => void handleCommitImport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
              >
                {importing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Import {importRows.length > 0 ? `${importRows.length} Records` : 'Records'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
