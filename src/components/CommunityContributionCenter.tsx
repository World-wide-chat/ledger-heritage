import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Check,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { apiFetchJson, type HistoricalModuleType } from '../lib/historicalDbClient';

interface CommunityContributionCenterProps {
  treeId: string;
  userId: string;
  userName?: string;
  canEdit: boolean;
}

interface Contribution {
  id: string;
  contributor_user_id: string;
  contributor_name: string;
  module_type: HistoricalModuleType;
  full_name: string;
  birth_date?: string | null;
  birth_place?: string | null;
  death_date?: string | null;
  death_place?: string | null;
  event_date?: string | null;
  event_location?: string | null;
  source_title: string;
  source_url?: string | null;
  original_location: string;
  description?: string | null;
  licensing_info: string;
  rights_confirmed?: boolean;
  privacy_confirmed?: boolean;
  transcript?: string | null;
  document_data?: string | null;
  document_name?: string | null;
  document_mime_type?: string | null;
  document_size_bytes?: number | null;
  published_record_id?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'needs_correction';
  admin_notes?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  source_verified?: boolean | null;
  source_verified_by?: string | null;
  source_verified_at?: string | null;
  created_at: string;
}

interface LeaderboardEntry {
  name: string;
  approvedCount: number;
  lastSubmitted: string;
}

interface ContributorActivityEntry {
  contributorUserId: string;
  contributorName: string;
  total: number;
  approved: number;
  pending: number;
  needsCorrection: number;
  rejected: number;
  lastSubmitted: string;
}

interface DuplicateCheckResult {
  hasDuplicates: boolean;
  queueMatches: Array<{
    id: string;
    fullName: string;
    sourceTitle: string;
    status: string;
    contributorName: string;
    createdAt: string;
    reason: string;
  }>;
  publishedMatches: Array<{
    id: string;
    fullName: string;
    sourceTitle: string;
    eventYear?: number | null;
    referenceCode?: string | null;
  }>;
  publishedWarning?: string | null;
}

interface MyContributorStats {
  total: number;
  approved: number;
  pending: number;
  needsCorrection: number;
  rejected: number;
}

interface ParsedCsvRow {
  fullName: string;
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  eventDate: string;
  eventLocation: string;
  sourceTitle: string;
  originalLocation: string;
  description: string;
  licensingInfo: string;
  transcript: string;
  moduleType: HistoricalModuleType;
}

const LICENSE_OPTIONS = [
  { value: '', label: 'Select license or authorization…' },
  { value: 'Public Domain (Expired Copyright)', label: 'Public Domain (Expired Copyright)' },
  { value: 'Open Government / Public Archive Record', label: 'Open Government / Public Archive Record' },
  { value: 'Creative Commons CC0 (No Rights Reserved)', label: 'Creative Commons CC0' },
  { value: 'Creative Commons CC-BY (Attribution)', label: 'Creative Commons CC-BY (Attribution)' },
  { value: 'Owned by Contributor (Family Archive)', label: 'Owned by Me (Original Family Archive)' },
  { value: 'Written Permission from Rights Holder', label: 'Written Permission from Rights Holder' },
  { value: 'Other Authorized Open License', label: 'Other Authorized Open License' },
];

const MODULE_OPTIONS: Array<{ value: HistoricalModuleType; label: string }> = [
  { value: 'ancestor', label: 'Historical Ancestor' },
  { value: 'vital', label: 'Birth, Marriage & Death' },
  { value: 'census', label: 'Census Record' },
  { value: 'military', label: 'Military & Veteran' },
  { value: 'immigration', label: 'Immigration & Passenger' },
  { value: 'burial', label: 'Cemetery & Burial' },
  { value: 'newspaper', label: 'Newspaper & Obituary' },
  { value: 'church', label: 'Church & Baptism' },
  { value: 'land_probate', label: 'Land & Probate' },
  { value: 'media', label: 'Historical Photo / Document' },
];

const STATUS_BADGE: Record<Contribution['status'], string> = {
  approved: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300',
  needs_correction: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300',
  pending: 'bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-300',
};

const MAX_UPLOAD_BYTES = 1_400_000; // ~1.4MB raw -> ~1.87MB base64 data URL

function isSafeHttpUrl(url?: string | null): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

function parseCsvTable(text: string): string[][] {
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

function headerIndex(headers: string[], candidates: string[]): number {
  const norm = headers.map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]/g, ''));
  for (const cand of candidates) {
    const idx = norm.indexOf(cand.replace(/[^a-z0-9]/g, ''));
    if (idx !== -1) return idx;
  }
  return -1;
}

export const CommunityContributionCenter: React.FC<CommunityContributionCenterProps> = ({
  userId,
}) => {
  const [subTab, setSubTab] = useState<'submit' | 'queue' | 'leaderboard'>('submit');
  const [submitMode, setSubmitMode] = useState<'single' | 'csv'>('single');
  const [queueFilter, setQueueFilter] = useState<'all' | Contribution['status']>('all');
  const [loading, setLoading] = useState(true);
  const [dbWarning, setDbWarning] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [myStats, setMyStats] = useState<MyContributorStats>({
    total: 0,
    approved: 0,
    pending: 0,
    needsCorrection: 0,
    rejected: 0,
  });
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [contributorActivity, setContributorActivity] = useState<ContributorActivityEntry[]>([]);
  const [dupResults, setDupResults] = useState<Record<string, DuplicateCheckResult>>({});
  const [checkingDupId, setCheckingDupId] = useState<string | null>(null);
  const [verifyingSourceId, setVerifyingSourceId] = useState<string | null>(null);

  // Shared source / licensing metadata
  const [moduleType, setModuleType] = useState<HistoricalModuleType>('ancestor');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [originalLocation, setOriginalLocation] = useState('');
  const [description, setDescription] = useState('');
  const [licensingChoice, setLicensingChoice] = useState('');
  const [licensingCustom, setLicensingCustom] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);

  // Single submission fields
  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathPlace, setDeathPlace] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [eventLocation, setEventLocation] = useState('');
  const [transcript, setTranscript] = useState('');

  // Document attachment (PDF, PNG, JPEG, WebP, TXT, CSV)
  const [docData, setDocData] = useState<string | null>(null);
  const [docName, setDocName] = useState<string | null>(null);
  const [docMime, setDocMime] = useState<string | null>(null);
  const [docSize, setDocSize] = useState<number | null>(null);

  // Multi-row CSV preview state
  const [csvRows, setCsvRows] = useState<ParsedCsvRow[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Admin review state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [busyReviewId, setBusyReviewId] = useState<string | null>(null);
  const [previewDocItem, setPreviewDocItem] = useState<Contribution | null>(null);

  // Edit Contribution Modal
  const [editingItem, setEditingItem] = useState<Contribution | null>(null);
  const [editModuleType, setEditModuleType] = useState<HistoricalModuleType>('ancestor');
  const [editFullName, setEditFullName] = useState('');
  const [editBirthDate, setEditBirthDate] = useState('');
  const [editBirthPlace, setEditBirthPlace] = useState('');
  const [editDeathDate, setEditDeathDate] = useState('');
  const [editDeathPlace, setEditDeathPlace] = useState('');
  const [editEventDate, setEditEventDate] = useState('');
  const [editEventLocation, setEditEventLocation] = useState('');
  const [editSourceTitle, setEditSourceTitle] = useState('');
  const [editSourceUrl, setEditSourceUrl] = useState('');
  const [editOriginalLocation, setEditOriginalLocation] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editLicensingInfo, setEditLicensingInfo] = useState('');
  const [editTranscript, setEditTranscript] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const docInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const resolvedLicensing =
    licensingChoice === 'Other Authorized Open License'
      ? licensingCustom.trim()
      : licensingChoice.trim();

  const loadData = async () => {
    setLoading(true);
    setErrorMsg(null);
    setDbWarning(null);
    try {
      const [contribRes, leaderRes] = await Promise.all([
        apiFetchJson<{
          contributions: Contribution[];
          admin: boolean;
          schemaMissing?: boolean;
          myStats?: MyContributorStats;
          contributorActivity?: ContributorActivityEntry[];
        }>('/api/historical-db/contributions'),
        apiFetchJson<{ leaderboard: LeaderboardEntry[] }>('/api/historical-db/contributors/leaderboard'),
      ]);
      const rows = contribRes.contributions || [];
      setContributions(rows);
      setIsAdmin(Boolean(contribRes.admin));
      setContributorActivity(contribRes.contributorActivity || []);
      if (contribRes.myStats) {
        setMyStats(contribRes.myStats);
      } else {
        const mine = rows.filter((r) => r.contributor_user_id === userId);
        setMyStats({
          total: mine.length,
          approved: mine.filter((r) => r.status === 'approved').length,
          pending: mine.filter((r) => r.status === 'pending').length,
          needsCorrection: mine.filter((r) => r.status === 'needs_correction').length,
          rejected: mine.filter((r) => r.status === 'rejected').length,
        });
      }
      setLeaderboard(leaderRes.leaderboard || []);
      if (contribRes.schemaMissing) {
        setDbWarning(
          'The Supabase community contributions tables are not installed yet. Run supabase/migrations/012_safe_live_schema_repair.sql in the Supabase SQL Editor (safe and preserves existing data) to enable submissions, reviews, and publishing.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load community contributions.';
      if (/not configured|503/i.test(msg)) {
        setDbWarning(
          'The historical records PostgreSQL database is not configured in this environment yet. Connect your database credentials to store and review community contributions.'
        );
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearDocument = () => {
    setDocData(null);
    setDocName(null);
    setDocMime(null);
    setDocSize(null);
  };

  const handleDocumentUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (file.size > MAX_UPLOAD_BYTES) {
      setErrorMsg('File exceeds the 1.4 MB attachment limit. Please upload a compressed scan, PDF, or text file.');
      return;
    }

    const lower = file.name.toLowerCase();
    const isTextLike = lower.endsWith('.txt') || lower.endsWith('.csv');

    if (isTextLike) {
      const reader = new FileReader();
      reader.onload = (evt) => {
        const text = typeof evt.target?.result === 'string' ? evt.target.result : '';
        if (text) {
          setTranscript((prev) => (prev ? `${prev}\n\n${text}` : text).slice(0, 8000));
          setDocName(file.name);
          setDocMime(lower.endsWith('.csv') ? 'text/csv' : 'text/plain');
          setDocSize(file.size);
          setSuccessMsg(`Loaded text transcript from "${file.name}". Verify source info before submitting.`);
        }
      };
      reader.readAsText(file);
      return;
    }

    const allowedBinary =
      file.type === 'application/pdf' ||
      file.type === 'image/png' ||
      file.type === 'image/jpeg' ||
      file.type === 'image/webp' ||
      /\.(pdf|png|jpe?g|webp)$/i.test(lower);

    if (!allowedBinary) {
      setErrorMsg('Unsupported file type. Upload CSV, TXT, PDF, PNG, JPEG, or WebP.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (evt) => {
      const dataUrl = typeof evt.target?.result === 'string' ? evt.target.result : '';
      if (!dataUrl) {
        setErrorMsg('Could not read uploaded file.');
        return;
      }
      setDocData(dataUrl);
      setDocName(file.name);
      setDocMime(file.type || (lower.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'));
      setDocSize(file.size);
      setSuccessMsg(`Attached "${file.name}" (${Math.round(file.size / 1024)} KB). Add transcription details and required source metadata below.`);
    };
    reader.readAsDataURL(file);
  };

  const handleCsvBatchFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = typeof evt.target?.result === 'string' ? evt.target.result : '';
      const table = parseCsvTable(text);
      if (table.length < 2) {
        setErrorMsg('CSV must include a header row and at least one record row.');
        return;
      }
      const headers = table[0];
      const idxName = headerIndex(headers, ['fullname', 'full_name', 'name', 'person']);
      const idxBirth = headerIndex(headers, ['birthdate', 'birth_date', 'birth', 'born', 'birthyear']);
      const idxBirthPlace = headerIndex(headers, ['birthplace', 'birth_place']);
      const idxDeath = headerIndex(headers, ['deathdate', 'death_date', 'death', 'died', 'deathyear']);
      const idxDeathPlace = headerIndex(headers, ['deathplace', 'death_place']);
      const idxEventDate = headerIndex(headers, ['eventdate', 'event_date', 'date', 'recorddate']);
      const idxEventLoc = headerIndex(headers, ['eventlocation', 'event_location', 'place', 'location']);
      const idxSource = headerIndex(headers, ['sourcetitle', 'source_title', 'source', 'collection']);
      const idxOrigLoc = headerIndex(headers, ['originallocation', 'original_location', 'repository', 'archive']);
      const idxDesc = headerIndex(headers, ['description', 'summary', 'notes']);
      const idxLicense = headerIndex(headers, ['licensinginfo', 'licensing_info', 'license', 'rights']);
      const idxTranscript = headerIndex(headers, ['transcript', 'transcription', 'text']);

      const parsed: ParsedCsvRow[] = table
        .slice(1, 51)
        .map((cols) => ({
          fullName: (idxName >= 0 ? cols[idxName] : cols[0] || '').trim(),
          birthDate: (idxBirth >= 0 ? cols[idxBirth] : '').trim(),
          birthPlace: (idxBirthPlace >= 0 ? cols[idxBirthPlace] : '').trim(),
          deathDate: (idxDeath >= 0 ? cols[idxDeath] : '').trim(),
          deathPlace: (idxDeathPlace >= 0 ? cols[idxDeathPlace] : '').trim(),
          eventDate: (idxEventDate >= 0 ? cols[idxEventDate] : '').trim(),
          eventLocation: (idxEventLoc >= 0 ? cols[idxEventLoc] : '').trim(),
          sourceTitle: (idxSource >= 0 ? cols[idxSource] : '').trim(),
          originalLocation: (idxOrigLoc >= 0 ? cols[idxOrigLoc] : '').trim(),
          description: (idxDesc >= 0 ? cols[idxDesc] : '').trim(),
          licensingInfo: (idxLicense >= 0 ? cols[idxLicense] : '').trim(),
          transcript: (idxTranscript >= 0 ? cols[idxTranscript] : '').trim(),
          moduleType,
        }))
        .filter((r) => r.fullName.length > 0);

      if (parsed.length === 0) {
        setErrorMsg('No valid rows with a full name were found in the CSV.');
        return;
      }
      setCsvRows(parsed);
      setSuccessMsg(`Loaded ${parsed.length} row${parsed.length === 1 ? '' : 's'} from "${file.name}". All rows will enter the admin review queue before publishing.`);
    };
    reader.readAsText(file);
  };

  const resetCommonForm = () => {
    setFullName('');
    setBirthDate('');
    setBirthPlace('');
    setDeathDate('');
    setDeathPlace('');
    setEventDate('');
    setEventLocation('');
    setSourceTitle('');
    setSourceUrl('');
    setOriginalLocation('');
    setDescription('');
    setLicensingChoice('');
    setLicensingCustom('');
    setTranscript('');
    setRightsConfirmed(false);
    setPrivacyConfirmed(false);
    setCsvRows([]);
    clearDocument();
  };

  const handleSubmitContribution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!sourceTitle.trim() || !originalLocation.trim() || !description.trim() || !resolvedLicensing) {
      setErrorMsg('Source Name, Original Location, Description, and Licensing Information are required.');
      return;
    }
    if (!rightsConfirmed) {
      setErrorMsg('Confirm that you own or are authorized to share this material before submitting.');
      return;
    }
    if (!privacyConfirmed) {
      setErrorMsg('Confirm that this submission contains no private family tree or living-person information.');
      return;
    }

    if (submitMode === 'csv') {
      if (csvRows.length === 0) {
        setErrorMsg('Upload a CSV file containing at least one record row.');
        return;
      }
      setSubmitting(true);
      try {
        const items = csvRows.map((row) => ({
          ...row,
          moduleType,
          sourceTitle: row.sourceTitle || sourceTitle.trim(),
          sourceUrl: sourceUrl.trim(),
          originalLocation: row.originalLocation || originalLocation.trim(),
          description: row.description || description.trim(),
          licensingInfo: row.licensingInfo || resolvedLicensing,
          rightsConfirmed: true,
          privacyConfirmed: true,
        }));
        const res = await apiFetchJson<{
          submitted: number;
          duplicates: number;
          errors: Array<{ row: number; name: string; error: string }>;
          message: string;
        }>('/api/historical-db/contributions/batch', {
          method: 'POST',
          body: JSON.stringify({ items }),
        });
        setSuccessMsg(res.message);
        if (res.errors && res.errors.length > 0) {
          setErrorMsg(`Some rows were skipped: ${res.errors.slice(0, 3).map((x) => `Row ${x.row} (${x.name}): ${x.error}`).join(' · ')}`);
        }
        resetCommonForm();
        setSubTab('queue');
        await loadData();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to submit CSV batch.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!fullName.trim()) {
      setErrorMsg('Full Name on Record is required.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetchJson<{ contribution: Contribution; message: string }>(
        '/api/historical-db/contributions',
        {
          method: 'POST',
          body: JSON.stringify({
            moduleType,
            fullName: fullName.trim(),
            birthDate: birthDate.trim(),
            birthPlace: birthPlace.trim(),
            deathDate: deathDate.trim(),
            deathPlace: deathPlace.trim(),
            eventDate: eventDate.trim(),
            eventLocation: eventLocation.trim(),
            sourceTitle: sourceTitle.trim(),
            sourceUrl: sourceUrl.trim(),
            originalLocation: originalLocation.trim(),
            description: description.trim(),
            licensingInfo: resolvedLicensing,
            rightsConfirmed: true,
            privacyConfirmed: true,
            transcript: transcript.trim(),
            documentData: docData,
            documentName: docName,
            documentMimeType: docMime,
          }),
        }
      );

      setSuccessMsg(res.message || 'Contribution submitted to the administrator review queue.');
      resetCommonForm();
      setSubTab('queue');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit record.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewAction = async (id: string, status: 'approved' | 'rejected' | 'needs_correction') => {
    if (busyReviewId) return;
    setBusyReviewId(id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetchJson<{ contribution: Contribution; publishedRecordId?: string | null }>(
        `/api/historical-db/contributions/${id}/review`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            status,
            adminNotes: adminNotes.trim(),
            publishToDatabase: status === 'approved',
          }),
        }
      );
      setSuccessMsg(
        status === 'approved'
          ? res.publishedRecordId
            ? 'Contribution approved and published to the searchable historical records database.'
            : 'Contribution approved.'
          : status === 'needs_correction'
          ? 'Correction requested. The contributor can edit and resubmit.'
          : 'Contribution rejected and kept unpublished.'
      );
      setReviewingId(null);
      setAdminNotes('');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update review status.');
    } finally {
      setBusyReviewId(null);
    }
  };

  const handleCheckDuplicates = async (id: string) => {
    if (checkingDupId) return;
    setCheckingDupId(id);
    setErrorMsg(null);
    try {
      const res = await apiFetchJson<DuplicateCheckResult>(
        `/api/historical-db/contributions/${id}/duplicates`
      );
      setDupResults((prev) => ({ ...prev, [id]: res }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to check for duplicate records.');
    } finally {
      setCheckingDupId(null);
    }
  };

  const handleVerifySource = async (id: string, verified: boolean) => {
    if (verifyingSourceId) return;
    setVerifyingSourceId(id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetchJson<{ contribution: Contribution; message?: string }>(
        `/api/historical-db/contributions/${id}/verify-source`,
        {
          method: 'PATCH',
          body: JSON.stringify({ verified }),
        }
      );
      setContributions((prev) => prev.map((c) => (c.id === id ? { ...c, ...res.contribution } : c)));
      setSuccessMsg(res.message || (verified ? 'Source citation verified.' : 'Source verification cleared.'));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update source verification.');
    } finally {
      setVerifyingSourceId(null);
    }
  };

  const openEditModal = (c: Contribution) => {
    setEditingItem(c);
    setEditModuleType(c.module_type || 'ancestor');
    setEditFullName(c.full_name || '');
    setEditBirthDate(c.birth_date || '');
    setEditBirthPlace(c.birth_place || '');
    setEditDeathDate(c.death_date || '');
    setEditDeathPlace(c.death_place || '');
    setEditEventDate(c.event_date || '');
    setEditEventLocation(c.event_location || '');
    setEditSourceTitle(c.source_title || '');
    setEditSourceUrl(c.source_url || '');
    setEditOriginalLocation(c.original_location || '');
    setEditDescription(c.description || '');
    setEditLicensingInfo(c.licensing_info || '');
    setEditTranscript(c.transcript || '');
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || savingEdit) return;
    if (!editFullName.trim() || !editSourceTitle.trim() || !editOriginalLocation.trim() || !editLicensingInfo.trim()) {
      setErrorMsg('Full Name, Source Name, Original Location, and Licensing Information are required.');
      return;
    }

    setSavingEdit(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await apiFetchJson<{ message?: string }>(
        `/api/historical-db/contributions/${editingItem.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            moduleType: editModuleType,
            fullName: editFullName.trim(),
            birthDate: editBirthDate.trim(),
            birthPlace: editBirthPlace.trim(),
            deathDate: editDeathDate.trim(),
            deathPlace: editDeathPlace.trim(),
            eventDate: editEventDate.trim(),
            eventLocation: editEventLocation.trim(),
            sourceTitle: editSourceTitle.trim(),
            sourceUrl: editSourceUrl.trim(),
            originalLocation: editOriginalLocation.trim(),
            description: editDescription.trim(),
            licensingInfo: editLicensingInfo.trim(),
            transcript: editTranscript.trim(),
          }),
        }
      );
      setSuccessMsg(res.message || 'Contribution updated successfully.');
      setEditingItem(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update contribution.');
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredContributions = contributions.filter((c) =>
    queueFilter === 'all' ? true : c.status === queueFilter
  );

  return (
    <div className="space-y-5">
      {/* Header & Tabs */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Users className="w-5 h-5 text-emerald-800 dark:text-emerald-400 shrink-0" />
              Community Record Contribution Center
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 mt-1 max-w-2xl">
              Share historical records, documents, and transcriptions you own or are authorized to publish. Every submission enters administrator review before becoming searchable — private family tree data stays private.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSubTab('submit')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                subTab === 'submit'
                  ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              Submit Record
            </button>
            <button
              type="button"
              onClick={() => setSubTab('queue')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                subTab === 'queue'
                  ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              {isAdmin ? 'Admin Review Queue' : 'My Submissions'} ({contributions.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('leaderboard')}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                subTab === 'leaderboard'
                  ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              Contributor Credits
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              aria-label="Refresh contributions"
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Personal Credit Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-zinc-500">My Submissions</p>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{myStats.total}</p>
          </div>
          <div className="rounded-lg border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Approved Credits</p>
            <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">{myStats.approved}</p>
          </div>
          <div className="rounded-lg border border-blue-200/80 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/20 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-blue-700 dark:text-blue-400">Pending Review</p>
            <p className="text-sm font-semibold text-blue-900 dark:text-blue-200">{myStats.pending}</p>
          </div>
          <div className="rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-amber-700 dark:text-amber-400">Needs Correction</p>
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">{myStats.needsCorrection}</p>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 px-3 py-2">
            <p className="text-[10px] uppercase tracking-wide text-zinc-500">Rejected</p>
            <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">{myStats.rejected}</p>
          </div>
        </div>

        {dbWarning && (
          <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>{dbWarning}</span>
          </div>
        )}
        {errorMsg && (
          <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-start justify-between gap-2">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-start justify-between gap-2">
            <span className="flex items-start gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              {successMsg}
            </span>
            <button type="button" onClick={() => setSuccessMsg(null)} className="cursor-pointer shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {loading ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading contribution center…
        </div>
      ) : (
        <>
          {/* TAB 1: SUBMIT RECORD */}
          {subTab === 'submit' && (
            <form
              onSubmit={handleSubmitContribution}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-6 space-y-5"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <div>
                  <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                    Contribute Historical Record, Document or Transcription
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Unapproved submissions are never published publicly. Duplicate records are automatically checked and blocked.
                  </p>
                </div>
                <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700 p-0.5 bg-zinc-50 dark:bg-zinc-900 self-start">
                  <button
                    type="button"
                    onClick={() => setSubmitMode('single')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      submitMode === 'single'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Single / Transcribe
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubmitMode('csv')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                      submitMode === 'csv'
                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100 shadow-xs'
                        : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                    }`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    CSV Batch
                  </button>
                </div>
              </div>

              {/* Privacy Reminder */}
              <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 flex items-start gap-2.5 text-xs text-zinc-600 dark:text-zinc-300">
                <Lock className="w-4 h-4 text-emerald-800 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Your private family trees remain completely private. Only submit historical records of deceased individuals or public archival material you own or are authorized to share.
                </span>
              </div>

              {/* Required Source & Licensing Info */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
                  Required Source, Description &amp; Licensing
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Record Category *</span>
                    <select
                      value={moduleType}
                      onChange={(e) => setModuleType(e.target.value as HistoricalModuleType)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      {MODULE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Source Name / Collection Title *</span>
                    <input
                      type="text"
                      required
                      value={sourceTitle}
                      onChange={(e) => setSourceTitle(e.target.value)}
                      placeholder="e.g. 1880 Federal Census Roll 412, Richmond County"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Location / Repository *</span>
                    <input
                      type="text"
                      required
                      value={originalLocation}
                      onChange={(e) => setOriginalLocation(e.target.value)}
                      placeholder="e.g. Virginia State Archives, Box 14"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Record / Source Date</span>
                    <input
                      type="text"
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      placeholder="e.g. 14 Jun 1880 or 1880"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Source URL (optional)</span>
                    <input
                      type="url"
                      value={sourceUrl}
                      onChange={(e) => setSourceUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2 lg:col-span-3">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Description of Record / Source *</span>
                    <textarea
                      rows={2}
                      required
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Describe what this record contains, its provenance, and how you accessed or digitized it…"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Licensing &amp; Authorization *</span>
                    <select
                      required
                      value={licensingChoice}
                      onChange={(e) => setLicensingChoice(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      {LICENSE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>

                  {licensingChoice === 'Other Authorized Open License' && (
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Specify License *</span>
                      <input
                        type="text"
                        required
                        value={licensingCustom}
                        onChange={(e) => setLicensingCustom(e.target.value)}
                        placeholder="e.g. CC-BY-SA 4.0"
                        className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                      />
                    </label>
                  )}
                </div>
              </div>

              {submitMode === 'single' ? (
                <>
                  {/* Person & Record Details */}
                  <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
                      Record Details &amp; Transcription
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                      <label className="block space-y-1 sm:col-span-2">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Full Name on Record *</span>
                        <input
                          type="text"
                          required
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="e.g. John Henry O'Connor"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Event Location</span>
                        <input
                          type="text"
                          value={eventLocation}
                          onChange={(e) => setEventLocation(e.target.value)}
                          placeholder="e.g. Boston, Massachusetts"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Birth Date / Year</span>
                        <input
                          type="text"
                          value={birthDate}
                          onChange={(e) => setBirthDate(e.target.value)}
                          placeholder="e.g. 1845 or 12 Mar 1845"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Birthplace</span>
                        <input
                          type="text"
                          value={birthPlace}
                          onChange={(e) => setBirthPlace(e.target.value)}
                          placeholder="e.g. County Cork, Ireland"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Death Date / Year</span>
                        <input
                          type="text"
                          value={deathDate}
                          onChange={(e) => setDeathDate(e.target.value)}
                          placeholder="e.g. 1912"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                      </label>

                      <label className="block space-y-1 sm:col-span-2 lg:col-span-3">
                        <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Deathplace</span>
                        <input
                          type="text"
                          value={deathPlace}
                          onChange={(e) => setDeathPlace(e.target.value)}
                          placeholder="e.g. Richmond, Virginia"
                          className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Document Upload & Transcription */}
                  <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                        Transcription &amp; Document Attachment (PDF, PNG, JPEG, WebP, CSV, TXT · max 1.4 MB)
                      </span>
                      <div>
                        <input
                          ref={docInputRef}
                          type="file"
                          accept=".csv,.txt,.pdf,.png,.jpg,.jpeg,.webp"
                          onChange={handleDocumentUpload}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => docInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Upload Document / Transcript
                        </button>
                      </div>
                    </div>

                    {docName && (
                      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 text-xs">
                        <div className="flex items-center gap-2 min-w-0">
                          {docMime?.startsWith('image/') ? (
                            <ImageIcon className="w-4 h-4 text-emerald-700 shrink-0" />
                          ) : (
                            <Paperclip className="w-4 h-4 text-emerald-700 shrink-0" />
                          )}
                          <span className="truncate font-medium text-emerald-900 dark:text-emerald-200">{docName}</span>
                          {docSize ? (
                            <span className="text-emerald-700/80 dark:text-emerald-300/80 shrink-0">
                              ({Math.max(1, Math.round(docSize / 1024))} KB)
                            </span>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          onClick={clearDocument}
                          className="text-xs text-zinc-500 hover:text-red-600 cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}

                    <textarea
                      rows={5}
                      value={transcript}
                      onChange={(e) => setTranscript(e.target.value)}
                      placeholder="Transcribe the historical record verbatim (names, household members, witnesses, dates, margins, or archival notes)…"
                      className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-mono"
                    />
                  </div>
                </>
              ) : (
                /* CSV Batch Mode */
                <div className="space-y-3 pt-3 border-t border-zinc-200 dark:border-zinc-800">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-700 dark:text-zinc-300">
                        CSV Batch Upload (up to 50 rows per submission)
                      </h4>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Columns supported: <span className="font-mono">full_name, birth_date, birth_place, death_date, death_place, event_date, event_location, source_title, original_location, description, licensing_info, transcript</span>.
                      </p>
                    </div>
                    <div>
                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleCsvBatchFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => csvInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-700 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        Choose CSV File
                      </button>
                    </div>
                  </div>

                  {csvRows.length > 0 && (
                    <div className="border border-zinc-200 dark:border-zinc-800 rounded-lg overflow-x-auto">
                      <table className="w-full text-xs text-left min-w-[520px]">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                          <tr>
                            <th className="px-3 py-2">#</th>
                            <th className="px-3 py-2">Full Name</th>
                            <th className="px-3 py-2">Birth</th>
                            <th className="px-3 py-2">Death</th>
                            <th className="px-3 py-2">Source Override</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                          {csvRows.slice(0, 12).map((row, idx) => (
                            <tr key={`${row.fullName}-${idx}`}>
                              <td className="px-3 py-1.5 text-zinc-400">{idx + 1}</td>
                              <td className="px-3 py-1.5 font-medium text-zinc-900 dark:text-zinc-100">{row.fullName}</td>
                              <td className="px-3 py-1.5 text-zinc-600 dark:text-zinc-400">{row.birthDate || '—'}</td>
                              <td className="px-3 py-1.5 text-zinc-600 dark:text-zinc-400">{row.deathDate || '—'}</td>
                              <td className="px-3 py-1.5 text-zinc-500 truncate max-w-[180px]">{row.sourceTitle || '(uses form source)'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {csvRows.length > 12 && (
                        <p className="px-3 py-2 text-[11px] text-zinc-500 bg-zinc-50/70 dark:bg-zinc-900/40">
                          Showing first 12 of {csvRows.length} rows ready for review submission.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Mandatory Authorization & Privacy Checkboxes */}
              <div className="space-y-2.5 p-3.5 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/15">
                <label className="flex items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    required
                    checked={rightsConfirmed}
                    onChange={(e) => setRightsConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-300 text-emerald-800 shrink-0"
                  />
                  <span>
                    <strong>Authorization confirmed:</strong> I own this historical material or hold explicit permission/open licensing to share it with Heritage Ledger. I am not uploading copyrighted or unauthorized content.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 text-xs text-zinc-700 dark:text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    required
                    checked={privacyConfirmed}
                    onChange={(e) => setPrivacyConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-300 text-emerald-800 shrink-0"
                  />
                  <span>
                    <strong>Privacy confirmed:</strong> This submission contains no private family tree data and no personal information about living individuals.
                  </span>
                </label>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 pt-2">
                <p className="text-[11px] text-zinc-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  Submitted records stay unpublished until approved by an administrator.
                </p>
                <button
                  type="submit"
                  disabled={submitting || Boolean(dbWarning)}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer shadow-sm w-full sm:w-auto"
                >
                  {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  {submitMode === 'csv'
                    ? `Submit ${csvRows.length || ''} CSV Record${csvRows.length === 1 ? '' : 's'} for Review`
                    : 'Submit Contribution for Review'}
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: ADMIN REVIEW QUEUE / MY SUBMISSIONS */}
          {subTab === 'queue' && (
            <div className="space-y-4">
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-5 space-y-3">
                <div>
                  <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                    {isAdmin ? 'Administrator Review Queue' : 'My Submission History'}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    {isAdmin
                      ? 'Review pending submissions, edit metadata, request corrections, reject unauthorized items, or approve to publish into the searchable historical records database.'
                      : 'Track review decisions, feedback, and published status for your submitted records. Edit and resubmit any item marked "needs correction".'}
                  </p>
                </div>

                {/* Status Filter Chips */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: `All (${contributions.length})` },
                      { id: 'pending', label: `Pending (${contributions.filter((c) => c.status === 'pending').length})` },
                      { id: 'needs_correction', label: `Needs Correction (${contributions.filter((c) => c.status === 'needs_correction').length})` },
                      { id: 'approved', label: `Approved (${contributions.filter((c) => c.status === 'approved').length})` },
                      { id: 'rejected', label: `Rejected (${contributions.filter((c) => c.status === 'rejected').length})` },
                    ] as const
                  ).map((chip) => (
                    <button
                      key={chip.id}
                      type="button"
                      onClick={() => setQueueFilter(chip.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                        queueFilter === chip.id
                          ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                          : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {chip.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredContributions.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-10 text-center text-xs text-zinc-500">
                  No submissions match this filter.
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredContributions.map((c) => {
                    const canMemberEdit =
                      isAdmin ||
                      (c.contributor_user_id === userId &&
                        (c.status === 'pending' || c.status === 'needs_correction'));

                    return (
                      <div
                        key={c.id}
                        className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-5 space-y-3 shadow-xs"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                              {c.full_name}
                            </h4>
                            <p className="text-xs text-zinc-500 mt-0.5">
                              {c.module_type.replace(/_/g, ' ').toUpperCase()} · Contributed by {c.contributor_name} on{' '}
                              {new Date(c.created_at).toLocaleDateString()}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {c.source_verified && (
                              <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-teal-50 text-teal-800 border border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800">
                                Source Verified
                              </span>
                            )}
                            {c.published_record_id && c.status === 'approved' && (
                              <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                                Published &amp; Searchable
                              </span>
                            )}
                            <span
                              className={`px-2.5 py-0.5 text-[11px] font-medium rounded-full uppercase tracking-wider ${STATUS_BADGE[c.status]}`}
                            >
                              {c.status.replace('_', ' ')}
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/50 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800">
                          <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Source:</span> {c.source_title}</p>
                          <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Location:</span> {c.original_location}</p>
                          <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Vital Dates:</span> {c.birth_date || '?'} – {c.death_date || '?'}</p>
                          <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Record Date:</span> {c.event_date || 'Not specified'}</p>
                          <p className="sm:col-span-2"><span className="font-medium text-zinc-700 dark:text-zinc-300">Licensing:</span> {c.licensing_info}</p>
                          {c.description && (
                            <p className="sm:col-span-2"><span className="font-medium text-zinc-700 dark:text-zinc-300">Description:</span> {c.description}</p>
                          )}
                          {c.source_url && isSafeHttpUrl(c.source_url) && (
                            <p className="sm:col-span-2">
                              <a
                                href={c.source_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline"
                              >
                                View External Source Reference
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </p>
                          )}
                        </div>

                        {c.document_data && (
                          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 text-xs">
                            <span className="inline-flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300 truncate">
                              {c.document_mime_type?.startsWith('image/') ? (
                                <ImageIcon className="w-4 h-4 text-emerald-700 shrink-0" />
                              ) : (
                                <Paperclip className="w-4 h-4 text-emerald-700 shrink-0" />
                              )}
                              {c.document_name || 'Attached Document'}
                            </span>
                            <button
                              type="button"
                              onClick={() => setPreviewDocItem(c)}
                              className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                            >
                              Preview Attachment
                            </button>
                          </div>
                        )}

                        {c.transcript && (
                          <div className="text-xs text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/30 p-2.5 rounded border border-zinc-200 dark:border-zinc-800 font-mono max-h-32 overflow-y-auto whitespace-pre-wrap">
                            {c.transcript}
                          </div>
                        )}

                        {c.admin_notes && (
                          <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded border border-amber-200 dark:border-amber-900/50">
                            <span className="font-semibold">Reviewer Feedback:</span> {c.admin_notes}
                          </p>
                        )}

                        {isAdmin && dupResults[c.id] && (
                          <div
                            className={`text-xs p-2.5 rounded border space-y-1 ${
                              dupResults[c.id].hasDuplicates
                                ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/30 dark:border-amber-900/50 dark:text-amber-200'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/30 dark:border-emerald-900/50 dark:text-emerald-200'
                            }`}
                          >
                            <p className="font-semibold">
                              {dupResults[c.id].hasDuplicates
                                ? `Potential duplicates detected (${dupResults[c.id].queueMatches.length} in queue, ${dupResults[c.id].publishedMatches.length} published).`
                                : 'No duplicate records detected in queue or published database.'}
                            </p>
                            {dupResults[c.id].queueMatches.map((m) => (
                              <p key={m.id} className="text-[11px]">
                                Queue ({m.status}): {m.fullName} — {m.sourceTitle} ({m.reason})
                              </p>
                            ))}
                            {dupResults[c.id].publishedMatches.map((m) => (
                              <p key={m.id} className="text-[11px]">
                                Published: {m.fullName} — {m.sourceTitle} {m.eventYear ? `(${m.eventYear})` : ''}
                              </p>
                            ))}
                            {dupResults[c.id].publishedWarning && (
                              <p className="text-[11px] opacity-85">{dupResults[c.id].publishedWarning}</p>
                            )}
                          </div>
                        )}

                        <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                          {canMemberEdit ? (
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                              {c.status === 'needs_correction' && !isAdmin ? 'Edit & Resubmit' : 'Edit Record'}
                            </button>
                          ) : (
                            <span className="text-[11px] text-zinc-400">
                              {c.status === 'approved' ? 'Published — locked for member editing.' : 'Closed submission.'}
                            </span>
                          )}

                          {isAdmin && (
                            <div className="w-full sm:w-auto">
                              {reviewingId === c.id ? (
                                <div className="space-y-2 w-full sm:min-w-[320px]">
                                  <input
                                    type="text"
                                    value={adminNotes}
                                    onChange={(e) => setAdminNotes(e.target.value)}
                                    placeholder="Reviewer feedback or correction request notes…"
                                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                                  />
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={Boolean(busyReviewId)}
                                      onClick={() => void handleReviewAction(c.id, 'approved')}
                                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                                    >
                                      Approve &amp; Publish
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(busyReviewId)}
                                      onClick={() => void handleReviewAction(c.id, 'needs_correction')}
                                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-500 cursor-pointer disabled:opacity-50"
                                    >
                                      Request Correction
                                    </button>
                                    <button
                                      type="button"
                                      disabled={Boolean(busyReviewId)}
                                      onClick={() => void handleReviewAction(c.id, 'rejected')}
                                      className="px-3 py-1.5 text-xs font-medium rounded-lg bg-red-600 text-white hover:bg-red-500 cursor-pointer disabled:opacity-50"
                                    >
                                      Reject
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setReviewingId(null)}
                                      className="px-2 py-1.5 text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={checkingDupId === c.id}
                                    onClick={() => void handleCheckDuplicates(c.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                                  >
                                    {checkingDupId === c.id && <Loader2 className="w-3 h-3 animate-spin" />}
                                    Check Duplicates
                                  </button>
                                  <button
                                    type="button"
                                    disabled={verifyingSourceId === c.id}
                                    onClick={() => void handleVerifySource(c.id, !c.source_verified)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-teal-300 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/30 text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-900/40 cursor-pointer disabled:opacity-50"
                                  >
                                    {verifyingSourceId === c.id && <Loader2 className="w-3 h-3 animate-spin" />}
                                    {c.source_verified ? 'Clear Citation Check' : 'Verify Citation'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReviewingId(c.id);
                                      setAdminNotes(c.admin_notes || '');
                                    }}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                                  >
                                    Review &amp; Moderate
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CONTRIBUTOR CREDITS & LEADERBOARD */}
          {subTab === 'leaderboard' && (
            <div className="space-y-4">
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-5">
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Award className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  Contributor Credits &amp; Recognition
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Only approved and published contributions earn community credits. Unapproved or rejected records are excluded.
                </p>
              </div>

              {leaderboard.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-10 text-center text-xs text-zinc-500">
                  No approved contributor credits yet. Submit a verified historical record to earn the first credit.
                </div>
              ) : (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-x-auto">
                  <table className="w-full text-xs text-left min-w-[440px]">
                    <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                      <tr>
                        <th className="px-4 py-3">Rank</th>
                        <th className="px-4 py-3">Member Contributor</th>
                        <th className="px-4 py-3">Approved Records</th>
                        <th className="px-4 py-3">Last Approved</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                      {leaderboard.map((entry, idx) => (
                        <tr key={`${entry.name}-${idx}`} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30">
                          <td className="px-4 py-3 font-semibold text-zinc-900 dark:text-zinc-100">#{idx + 1}</td>
                          <td className="px-4 py-3 font-medium text-zinc-800 dark:text-zinc-200">{entry.name}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">
                              {entry.approvedCount} credit{entry.approvedCount === 1 ? '' : 's'}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-zinc-500">{new Date(entry.lastSubmitted).toLocaleDateString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {isAdmin && (
                <div className="space-y-3 pt-2">
                  <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-4 sm:p-5">
                    <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                      Contributor Activity (Admin View)
                    </h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                      Complete submission breakdown across pending, correction-requested, approved, and rejected records.
                    </p>
                  </div>
                  {contributorActivity.length === 0 ? (
                    <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 text-center text-xs text-zinc-500">
                      No contributor activity recorded yet.
                    </div>
                  ) : (
                    <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-x-auto">
                      <table className="w-full text-xs text-left min-w-[540px]">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                          <tr>
                            <th className="px-4 py-3">Contributor</th>
                            <th className="px-3 py-3">Total</th>
                            <th className="px-3 py-3">Approved</th>
                            <th className="px-3 py-3">Pending</th>
                            <th className="px-3 py-3">Corrections</th>
                            <th className="px-3 py-3">Rejected</th>
                            <th className="px-4 py-3">Last Submission</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                          {contributorActivity.map((entry) => (
                            <tr key={entry.contributorUserId} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30">
                              <td className="px-4 py-3 font-medium text-zinc-900 dark:text-zinc-100">{entry.contributorName}</td>
                              <td className="px-3 py-3 font-semibold">{entry.total}</td>
                              <td className="px-3 py-3 text-emerald-700 dark:text-emerald-400">{entry.approved}</td>
                              <td className="px-3 py-3 text-blue-700 dark:text-blue-400">{entry.pending}</td>
                              <td className="px-3 py-3 text-amber-700 dark:text-amber-400">{entry.needsCorrection}</td>
                              <td className="px-3 py-3 text-red-700 dark:text-red-400">{entry.rejected}</td>
                              <td className="px-4 py-3 text-zinc-500">{new Date(entry.lastSubmitted).toLocaleDateString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Document Attachment Preview Modal */}
          {previewDocItem && previewDocItem.document_data && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
              <div className="w-full max-w-3xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-4 sm:p-5 space-y-3 max-h-[90vh] flex flex-col">
                <div className="flex items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-2.5">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {previewDocItem.document_name || previewDocItem.full_name}
                    </h3>
                    <p className="text-[11px] text-zinc-500">
                      Source: {previewDocItem.source_title} · {previewDocItem.licensing_info}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewDocItem(null)}
                    className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-auto min-h-[240px] flex items-center justify-center bg-zinc-100 dark:bg-zinc-900 rounded-lg p-2">
                  {previewDocItem.document_mime_type?.startsWith('image/') ? (
                    <img
                      src={previewDocItem.document_data}
                      alt={previewDocItem.document_name || 'Contributed historical document'}
                      className="max-h-[65vh] w-auto object-contain rounded"
                    />
                  ) : previewDocItem.document_mime_type === 'application/pdf' ? (
                    <iframe
                      title={previewDocItem.document_name || 'PDF Preview'}
                      src={previewDocItem.document_data}
                      className="w-full h-[65vh] rounded"
                    />
                  ) : (
                    <a
                      href={previewDocItem.document_data}
                      download={previewDocItem.document_name || 'attachment'}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white"
                    >
                      Download Attachment
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Edit Contribution Modal */}
          {editingItem && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
              <form
                onSubmit={handleSaveEdit}
                className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-4 sm:p-6 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
              >
                <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <div>
                    <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                      Edit Contributed Record
                    </h3>
                    <p className="text-xs text-zinc-500">
                      {editingItem.status === 'needs_correction' && !isAdmin
                        ? 'Saving corrections will resubmit this record to the admin review queue.'
                        : 'Update record details, source information, or transcription notes.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingItem(null)}
                    className="p-1 rounded text-zinc-400 hover:text-zinc-600 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Category</span>
                    <select
                      value={editModuleType}
                      onChange={(e) => setEditModuleType(e.target.value as HistoricalModuleType)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    >
                      {MODULE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Full Name *</span>
                    <input
                      type="text"
                      required
                      value={editFullName}
                      onChange={(e) => setEditFullName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Birth Date / Year</span>
                    <input
                      type="text"
                      value={editBirthDate}
                      onChange={(e) => setEditBirthDate(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Birthplace</span>
                    <input
                      type="text"
                      value={editBirthPlace}
                      onChange={(e) => setEditBirthPlace(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Death Date / Year</span>
                    <input
                      type="text"
                      value={editDeathDate}
                      onChange={(e) => setEditDeathDate(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Deathplace</span>
                    <input
                      type="text"
                      value={editDeathPlace}
                      onChange={(e) => setEditDeathPlace(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Record / Event Date</span>
                    <input
                      type="text"
                      value={editEventDate}
                      onChange={(e) => setEditEventDate(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Event Location</span>
                    <input
                      type="text"
                      value={editEventLocation}
                      onChange={(e) => setEditEventLocation(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Source Name *</span>
                    <input
                      type="text"
                      required
                      value={editSourceTitle}
                      onChange={(e) => setEditSourceTitle(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Location *</span>
                    <input
                      type="text"
                      required
                      value={editOriginalLocation}
                      onChange={(e) => setEditOriginalLocation(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Licensing Info *</span>
                    <input
                      type="text"
                      required
                      value={editLicensingInfo}
                      onChange={(e) => setEditLicensingInfo(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Description</span>
                    <textarea
                      rows={2}
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Source URL</span>
                    <input
                      type="url"
                      value={editSourceUrl}
                      onChange={(e) => setEditSourceUrl(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Transcription / Details</span>
                    <textarea
                      rows={4}
                      value={editTranscript}
                      onChange={(e) => setEditTranscript(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-mono"
                    />
                  </label>
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setEditingItem(null)}
                    className="px-3 py-1.5 text-xs text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer shadow-sm"
                  >
                    {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {editingItem.status === 'needs_correction' && !isAdmin ? 'Save & Resubmit' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </div>
  );
};
