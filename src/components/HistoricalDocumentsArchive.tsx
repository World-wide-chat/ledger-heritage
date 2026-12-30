import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  Calendar,
  Check,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  FileUp,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  RefreshCw,
  Search,
  Shield,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { isSafeHttpUrl, normalizeUrl, safeStr } from '../lib/deepSearch';
import {
  apiFetchJson,
  DOCUMENT_CATEGORIES,
  documentCategoryLabel,
  getAuthHeaders,
  LICENSE_TYPE_OPTIONS,
  type ArchiveRepository,
  type DocumentAccessInfo,
  type DocumentCategory,
  type HistoricalCollection,
  type HistoricalDocumentItem,
} from '../lib/historicalDbClient';
import { MAX_LENGTHS, type Person } from '../types';

interface HistoricalDocumentsArchiveProps {
  treeId?: string;
  userId?: string;
  people?: Person[];
  canEdit?: boolean;
  isAdmin: boolean;
  configured: boolean;
  schemaReady: boolean;
  collections: HistoricalCollection[];
  repositories?: ArchiveRepository[];
  onImportedPerson?: (personId: string) => void;
  onStatusRefresh?: () => Promise<void>;
  onBannerError: (msg: string | null) => void;
  onBannerNotice: (msg: string | null) => void;
  defaultOpenUpload?: boolean;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const HistoricalDocumentsArchive: React.FC<HistoricalDocumentsArchiveProps> = ({
  treeId = '',
  userId = '',
  people = [],
  canEdit = false,
  isAdmin,
  configured,
  schemaReady,
  collections,
  repositories = [],
  onImportedPerson,
  onStatusRefresh,
  onBannerError,
  onBannerNotice,
  defaultOpenUpload = false,
}) => {
  const [items, setItems] = useState<HistoricalDocumentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);

  // Search & Tag Filters
  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState<'all' | DocumentCategory>('all');
  const [tagPerson, setTagPerson] = useState('');
  const [tagPlace, setTagPlace] = useState('');
  const [tagDate, setTagDate] = useState('');
  const [tagEvent, setTagEvent] = useState('');
  const [colFilter, setColFilter] = useState('');
  const [downloadOnly, setDownloadOnly] = useState(false);

  // Upload Form (Admin)
  const [showUploadPanel, setShowUploadPanel] = useState(defaultOpenUpload);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [upTitle, setUpTitle] = useState('');
  const [upCategory, setUpCategory] = useState<DocumentCategory>('photograph');
  const [upCollectionId, setUpCollectionId] = useState('');
  const [upRepositoryId, setUpRepositoryId] = useState('');
  const [upDate, setUpDate] = useState('');
  const [upLocation, setUpLocation] = useState('');
  const [upCity, setUpCity] = useState('');
  const [upCounty, setUpCounty] = useState('');
  const [upState, setUpState] = useState('');
  const [upCountry, setUpCountry] = useState('');
  const [upCreator, setUpCreator] = useState('');
  const [upCaption, setUpCaption] = useState('');
  const [upPeopleTags, setUpPeopleTags] = useState('');
  const [upPlaceTags, setUpPlaceTags] = useState('');
  const [upDateTags, setUpDateTags] = useState('');
  const [upEventTags, setUpEventTags] = useState('');
  const [upSourceTitle, setUpSourceTitle] = useState('');
  const [upSourceUrl, setUpSourceUrl] = useState('');
  const [upRefCode, setUpRefCode] = useState('');
  const [upLicenseType, setUpLicenseType] = useState('public_domain');
  const [upRightsStatement, setUpRightsStatement] = useState('');
  const [upRightsConfirmed, setUpRightsConfirmed] = useState(false);
  const [upAllowDownload, setUpAllowDownload] = useState(true);
  const [upIsLiving, setUpIsLiving] = useState(false);
  const [upIsPrivate, setUpIsPrivate] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Document Viewer Modal + Signed Cloud Access
  const [viewingItem, setViewingItem] = useState<HistoricalDocumentItem | null>(null);
  const [accessInfo, setAccessInfo] = useState<DocumentAccessInfo | null>(null);
  const [accessLoading, setAccessLoading] = useState(false);
  const [zoomFull, setZoomFull] = useState(false);

  // Attach to Firestore Family Tree Person
  const [attachPersonId, setAttachPersonId] = useState('');
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [attachedIds, setAttachedIds] = useState<Set<string>>(new Set());

  // Admin Edit & Remove inside Viewer Modal
  const [editMode, setEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<DocumentCategory>('photograph');
  const [editCollectionId, setEditCollectionId] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editCreator, setEditCreator] = useState('');
  const [editSourceTitle, setEditSourceTitle] = useState('');
  const [editSourceUrl, setEditSourceUrl] = useState('');
  const [editRefCode, setEditRefCode] = useState('');
  const [editLicenseType, setEditLicenseType] = useState('public_domain');
  const [editRightsStatement, setEditRightsStatement] = useState('');
  const [editAllowDownload, setEditAllowDownload] = useState(true);
  const [editIsLiving, setEditIsLiving] = useState(false);
  const [editIsPrivate, setEditIsPrivate] = useState(false);
  const [editPeopleTags, setEditPeopleTags] = useState('');
  const [editPlaceTags, setEditPlaceTags] = useState('');
  const [editDateTags, setEditDateTags] = useState('');
  const [editEventTags, setEditEventTags] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeReason, setRemoveReason] = useState('');
  const [removing, setRemoving] = useState(false);

  const PAGE_SIZE = 18;

  const loadDocuments = useCallback(
    async (targetPage = 1) => {
      if (!configured || !schemaReady) return;
      setLoading(true);
      onBannerError(null);
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set('q', q.trim());
        if (catFilter !== 'all') params.set('documentCategory', catFilter);
        if (tagPerson.trim()) params.set('taggedPerson', tagPerson.trim());
        if (tagPlace.trim()) params.set('taggedPlace', tagPlace.trim());
        if (tagDate.trim()) params.set('taggedDate', tagDate.trim());
        if (tagEvent.trim()) params.set('taggedEvent', tagEvent.trim());
        if (colFilter) params.set('collectionId', colFilter);
        if (downloadOnly) params.set('allowDownload', 'true');
        params.set('limit', String(PAGE_SIZE));
        params.set('offset', String((targetPage - 1) * PAGE_SIZE));

        const res = await apiFetchJson<{
          items: HistoricalDocumentItem[];
          total: number;
          page: number;
          totalPages: number;
        }>(`/api/historical-db/media?${params.toString()}`);

        setItems(res.items || []);
        setTotal(res.total || 0);
        setPage(res.page || targetPage);
        setTotalPages(res.totalPages || 1);
      } catch (err) {
        onBannerError(err instanceof Error ? err.message : 'Unable to load historical documents and photographs.');
      } finally {
        setLoading(false);
      }
    },
    [catFilter, colFilter, configured, downloadOnly, onBannerError, q, schemaReady, tagDate, tagEvent, tagPerson, tagPlace]
  );

  useEffect(() => {
    void loadDocuments(1);
  }, [loadDocuments]);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  const handleSelectUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl);
      setLocalPreviewUrl(null);
    }
    setUploadFile(file);
    if (file) {
      if (!upTitle.trim()) {
        setUpTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
      }
      if (file.type.startsWith('image/')) {
        setLocalPreviewUrl(URL.createObjectURL(file));
      }
    }
  };

  const resetUploadForm = () => {
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setLocalPreviewUrl(null);
    setUploadFile(null);
    if (uploadInputRef.current) uploadInputRef.current.value = '';
    setUpTitle('');
    setUpDate('');
    setUpLocation('');
    setUpCity('');
    setUpCounty('');
    setUpState('');
    setUpCountry('');
    setUpCreator('');
    setUpCaption('');
    setUpPeopleTags('');
    setUpPlaceTags('');
    setUpDateTags('');
    setUpEventTags('');
    setUpSourceTitle('');
    setUpSourceUrl('');
    setUpRefCode('');
    setUpRightsStatement('');
    setUpRightsConfirmed(false);
    setUpAllowDownload(true);
    setUpIsLiving(false);
    setUpIsPrivate(false);
  };

  const handleUploadDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !uploadFile || uploading) return;
    onBannerError(null);
    onBannerNotice(null);

    if (!upRightsConfirmed) {
      onBannerError('Please confirm the authorization & rights statement before uploading.');
      return;
    }

    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', uploadFile);
      form.append('title', upTitle.trim());
      form.append('documentCategory', upCategory);
      if (upCollectionId) form.append('collectionId', upCollectionId);
      if (upRepositoryId) form.append('repositoryId', upRepositoryId);
      if (upDate.trim()) form.append('eventDate', upDate.trim());
      if (upLocation.trim()) form.append('eventLocation', upLocation.trim());
      if (upCity.trim()) form.append('city', upCity.trim());
      if (upCounty.trim()) form.append('county', upCounty.trim());
      if (upState.trim()) form.append('stateProvince', upState.trim());
      if (upCountry.trim()) form.append('country', upCountry.trim());
      if (upCreator.trim()) form.append('photographerOrCreator', upCreator.trim());
      if (upCaption.trim()) form.append('caption', upCaption.trim());
      if (upPeopleTags.trim()) form.append('taggedPeople', upPeopleTags.trim());
      if (upPlaceTags.trim()) form.append('taggedPlaces', upPlaceTags.trim());
      if (upDateTags.trim()) form.append('taggedDates', upDateTags.trim());
      if (upEventTags.trim()) form.append('taggedEvents', upEventTags.trim());
      if (upSourceTitle.trim()) form.append('sourceTitle', upSourceTitle.trim());
      if (upSourceUrl.trim()) form.append('sourceUrl', upSourceUrl.trim());
      if (upRefCode.trim()) form.append('referenceCode', upRefCode.trim());
      form.append('licenseType', upLicenseType);
      form.append('rightsStatement', upRightsStatement.trim());
      form.append('rightsConfirmed', 'true');
      form.append('allowDownload', String(upAllowDownload));
      form.append('isLiving', String(upIsLiving));
      form.append('isPrivate', String(upIsPrivate));

      const headers = await getAuthHeaders(false);
      const res = await fetch('/api/historical-db/media/upload', {
        method: 'POST',
        headers,
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; originalFilename?: string };
      if (!res.ok) {
        throw new Error(data.error || `Upload failed (HTTP ${res.status}).`);
      }

      onBannerNotice(
        `Uploaded "${upTitle.trim()}" (${data.originalFilename || uploadFile.name}) to secure cloud storage and indexed metadata.`
      );
      resetUploadForm();
      setShowUploadPanel(false);
      await loadDocuments(1);
      if (onStatusRefresh) await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to upload archival material.');
    } finally {
      setUploading(false);
    }
  };

  const openDocumentViewer = async (item: HistoricalDocumentItem) => {
    setViewingItem(item);
    setAccessInfo(null);
    setZoomFull(false);
    setEditMode(false);
    setConfirmRemove(false);
    setRemoveReason('');
    setAttachPersonId(people[0]?.id || '');

    // Seed admin edit fields
    setEditTitle(item.title);
    setEditCategory(item.documentCategory);
    setEditCollectionId(item.collectionId || '');
    setEditDate(item.eventDate || '');
    setEditLocation(item.eventLocation || '');
    setEditCaption(item.caption || '');
    setEditCreator(item.photographerOrCreator || '');
    setEditSourceTitle(item.sourceTitle || '');
    setEditSourceUrl(item.sourceUrl || '');
    setEditRefCode(item.referenceCode || '');
    setEditLicenseType(item.licenseType || 'public_domain');
    setEditRightsStatement(item.rightsStatement || '');
    setEditAllowDownload(item.allowDownload);
    setEditIsLiving(item.isLiving);
    setEditIsPrivate(item.isPrivate);
    setEditPeopleTags(item.taggedPeople.join(', '));
    setEditPlaceTags(item.taggedPlaces.join(', '));
    setEditDateTags(item.taggedDates.join(', '));
    setEditEventTags(item.taggedEvents.join(', '));

    if (item.masked) return;

    setAccessLoading(true);
    try {
      const access = await apiFetchJson<DocumentAccessInfo>(`/api/historical-db/media/${item.recordId}/access`);
      setAccessInfo(access);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to obtain secure document access.');
    } finally {
      setAccessLoading(false);
    }
  };

  const handleAttachToTreePerson = async (item: HistoricalDocumentItem, explicitPersonId?: string) => {
    if (!canEdit || !treeId || !userId || attachingId) return;
    const targetPersonId = explicitPersonId || attachPersonId || people[0]?.id;
    if (!targetPersonId) {
      onBannerError('Select or create a person in your family tree first to attach this document.');
      return;
    }

    setAttachingId(item.recordId);
    onBannerError(null);
    onBannerNotice(null);

    try {
      const batch = writeBatch(db);
      const citId = `cit_${doc(collection(db, '_ids')).id.slice(0, 18)}`;
      const archivalUrl = item.sourceUrl && isSafeHttpUrl(item.sourceUrl)
        ? normalizeUrl(item.sourceUrl)
        : typeof window !== 'undefined'
          ? `${window.location.origin}/api/historical-db/media/${item.recordId}/file`
          : '';

      const summaryParts = [
        item.citationText || item.sourceTitle,
        item.eventDate,
        item.eventLocation,
        item.originalFilename ? `File: ${item.originalFilename}` : '',
        item.referenceCode ? `Ref: ${item.referenceCode}` : '',
        item.rightsStatement ? `Rights: ${item.rightsStatement}` : '',
        item.taggedPeople.length ? `People: ${item.taggedPeople.join(', ')}` : '',
      ].filter(Boolean);

      batch.set(doc(db, 'trees', treeId, 'citations', citId), {
        id: citId,
        treeId,
        personId: targetPersonId,
        title: safeStr(`${documentCategoryLabel(item.documentCategory)}: ${item.title}`, MAX_LENGTHS.citationTitle),
        repository: safeStr(
          item.repositoryName || item.collectionTitle || 'Heritage Ledger Document & Photo Archive',
          MAX_LENGTHS.repository
        ),
        recordType: safeStr(documentCategoryLabel(item.documentCategory), MAX_LENGTHS.recordType),
        url: archivalUrl.slice(0, MAX_LENGTHS.url),
        confidence: 'primary',
        notes: safeStr([summaryParts.join(' · '), item.caption].filter(Boolean).join('\n\n'), MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setAttachedIds((prev) => new Set(prev).add(item.recordId));
      const matchedPerson = people.find((p) => p.id === targetPersonId);
      const personLabel = matchedPerson ? `${matchedPerson.firstName} ${matchedPerson.lastName}`.trim() : 'tree person';
      onBannerNotice(`Attached "${item.title}" to ${personLabel} as an authorized source citation.`);
      if (onImportedPerson) onImportedPerson(targetPersonId);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to attach document to tree person.');
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/citations`);
    } finally {
      setAttachingId(null);
    }
  };

  const handleSaveAdminEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !viewingItem || savingEdit) return;
    setSavingEdit(true);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/media/${viewingItem.recordId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editTitle.trim(),
          documentCategory: editCategory,
          collectionId: editCollectionId,
          eventDate: editDate.trim(),
          eventLocation: editLocation.trim(),
          caption: editCaption.trim(),
          photographerOrCreator: editCreator.trim(),
          sourceTitle: editSourceTitle.trim(),
          sourceUrl: editSourceUrl.trim(),
          referenceCode: editRefCode.trim(),
          licenseType: editLicenseType,
          rightsStatement: editRightsStatement.trim(),
          allowDownload: editAllowDownload,
          isLiving: editIsLiving,
          isPrivate: editIsPrivate,
          isPublic: !editIsPrivate,
          taggedPeople: editPeopleTags,
          taggedPlaces: editPlaceTags,
          taggedDates: editDateTags,
          taggedEvents: editEventTags,
        }),
      });
      onBannerNotice(`Updated metadata, tags, and permissions for "${editTitle.trim()}".`);
      setEditMode(false);
      await loadDocuments(page);
      setViewingItem(null);
      if (onStatusRefresh) await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to update document metadata.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemoveMaterial = async () => {
    if (!isAdmin || !viewingItem || removing) return;
    setRemoving(true);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/media/${viewingItem.recordId}?reason=${encodeURIComponent(removeReason.trim() || 'Removed by administrator')}`, {
        method: 'DELETE',
      });
      onBannerNotice(`Removed "${viewingItem.title}" from cloud storage and database records.`);
      setViewingItem(null);
      await loadDocuments(page);
      if (onStatusRefresh) await onStatusRefresh();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to remove archival material.');
    } finally {
      setRemoving(false);
    }
  };

  const previewSrc = accessInfo?.previewUrl || viewingItem?.previewUrl || null;
  const downloadSrc = accessInfo?.downloadUrl || null;

  return (
    <div className="space-y-4">
      {/* Header & Admin Upload Toggle */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <ImageIcon className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
              Historical Documents & Photograph Archive
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 max-w-2xl">
              Original historical photographs, vital certificates, newspaper pages, census sheets, military scans, and cemetery photographs stored securely in private cloud storage with preserved source citations, rights licensing, and family tree attachments.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDocuments(page)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowUploadPanel((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5" />
                {showUploadPanel ? 'Hide Upload Form' : 'Upload Archival Material'}
              </button>
            )}
          </div>
        </div>

        {/* Admin Cloud Storage Upload Panel */}
        {isAdmin && showUploadPanel && (
          <form
            onSubmit={(e) => void handleUploadDocument(e)}
            className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Import Authorized Photograph or Archival Document (Cloud Storage)
                </h4>
                <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                  Accepts verified JPG, PNG, PDF, WebP, GIF, and TIFF up to 20 MB. Files are stored in private cloud storage—never as database row blobs—and original source/rights details are preserved.
                </p>
              </div>
            </div>

            {/* File Selector & Live Local Preview */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821] p-3.5">
              <input
                ref={uploadInputRef}
                type="file"
                accept=".jpg,.jpeg,.png,.pdf,.webp,.tif,.tiff,.gif,image/jpeg,image/png,application/pdf,image/webp,image/gif,image/tiff"
                onChange={handleSelectUploadFile}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
              >
                <FileUp className="w-4 h-4" />
                Select JPG, PNG, PDF, or TIFF
              </button>
              {uploadFile ? (
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  {localPreviewUrl && (
                    <img
                      src={localPreviewUrl}
                      alt="Selected preview"
                      className="w-12 h-12 rounded object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                    />
                  )}
                  <div className="min-w-0 text-xs">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{uploadFile.name}</p>
                    <p className="text-[11px] text-zinc-500 font-mono">
                      {uploadFile.type || 'document'} · {formatBytes(uploadFile.size)}
                    </p>
                  </div>
                </div>
              ) : (
                <span className="text-xs text-zinc-500">No file selected yet (works with desktop & Android camera/files)</span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <input
                type="text"
                required
                value={upTitle}
                onChange={(e) => setUpTitle(e.target.value)}
                placeholder="Document / Photo Title *"
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <select
                value={upCategory}
                onChange={(e) => setUpCategory(e.target.value as DocumentCategory)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                {DOCUMENT_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
              <select
                value={upCollectionId}
                onChange={(e) => setUpCollectionId(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                <option value="">Assign Collection (optional)</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={upDate}
                onChange={(e) => setUpDate(e.target.value)}
                placeholder="Date taken / created (e.g. 1914 or May 1898)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upLocation}
                onChange={(e) => setUpLocation(e.target.value)}
                placeholder="Location (City, County, State, Country)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upCreator}
                onChange={(e) => setUpCreator(e.target.value)}
                placeholder="Photographer / Issuing Office"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <select
                value={upRepositoryId}
                onChange={(e) => setUpRepositoryId(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                <option value="">Archive Repository (optional)</option>
                {repositories.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={upCity}
                onChange={(e) => setUpCity(e.target.value)}
                placeholder="City / Town"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upCounty}
                onChange={(e) => setUpCounty(e.target.value)}
                placeholder="County / Parish"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upState}
                onChange={(e) => setUpState(e.target.value)}
                placeholder="State / Province"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upCountry}
                onChange={(e) => setUpCountry(e.target.value)}
                placeholder="Country"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />

              {/* Tagging People, Places, Dates & Events */}
              <input
                type="text"
                value={upPeopleTags}
                onChange={(e) => setUpPeopleTags(e.target.value)}
                placeholder="Tagged people (comma-separated)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upPlaceTags}
                onChange={(e) => setUpPlaceTags(e.target.value)}
                placeholder="Tagged places (comma-separated)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upDateTags}
                onChange={(e) => setUpDateTags(e.target.value)}
                placeholder="Tagged dates (e.g. 1910, 1918-11-11)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upEventTags}
                onChange={(e) => setUpEventTags(e.target.value)}
                placeholder="Tagged events (e.g. Immigration, WWI Draft)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />

              {/* Original Source & Rights */}
              <input
                type="text"
                value={upSourceTitle}
                onChange={(e) => setUpSourceTitle(e.target.value)}
                placeholder="Original archive / source citation title"
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="url"
                value={upSourceUrl}
                onChange={(e) => setUpSourceUrl(e.target.value)}
                placeholder="Original source URL (https://...)"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
              <input
                type="text"
                value={upRefCode}
                onChange={(e) => setUpRefCode(e.target.value)}
                placeholder="Archive call no. / reference ID"
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />

              <select
                value={upLicenseType}
                onChange={(e) => setUpLicenseType(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              >
                {LICENSE_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={upRightsStatement}
                onChange={(e) => setUpRightsStatement(e.target.value)}
                placeholder="Rights / permission statement * (e.g. Pre-1929 Public Domain, NARA)"
                className="sm:col-span-2 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />

              <textarea
                rows={2}
                value={upCaption}
                onChange={(e) => setUpCaption(e.target.value)}
                placeholder="Description, inscription transcription, or historical context notes..."
                className="sm:col-span-4 px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
              />
            </div>

            <div className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={upRightsConfirmed}
                  onChange={(e) => setUpRightsConfirmed(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-300 text-emerald-800"
                />
                <span>
                  <strong>Authorization Attestation (Required):</strong> I confirm this file is public domain, openly licensed, or explicitly authorized for archival use. Never upload restricted or unlicensed copyrighted material.
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={upAllowDownload}
                    onChange={(e) => setUpAllowDownload(e.target.checked)}
                    className="rounded border-zinc-300 text-emerald-800"
                  />
                  Allow authorized members to download original file
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={upIsLiving}
                    onChange={(e) => {
                      setUpIsLiving(e.target.checked);
                      if (e.target.checked) setUpIsPrivate(true);
                    }}
                    className="rounded border-zinc-300 text-emerald-800"
                  />
                  Living individual (redact from public members)
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={upIsPrivate}
                    onChange={(e) => setUpIsPrivate(e.target.checked)}
                    className="rounded border-zinc-300 text-emerald-800"
                  />
                  Keep private (admin-only)
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={!uploadFile || uploading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer"
              >
                {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                {uploading ? 'Uploading to Cloud Storage...' : 'Upload & Index Material'}
              </button>
              <button
                type="button"
                onClick={resetUploadForm}
                className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              >
                Clear Form
              </button>
            </div>
          </form>
        )}

        {/* Filter & Tag Search Controls */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadDocuments(1);
          }}
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800"
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search titles, captions, sources..."
              className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={catFilter}
            onChange={(e) => setCatFilter(e.target.value as 'all' | DocumentCategory)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All document & photo types</option>
            {DOCUMENT_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select
            value={colFilter}
            onChange={(e) => setColFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="">All approved collections</option>
            {collections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={tagPerson}
            onChange={(e) => setTagPerson(e.target.value)}
            placeholder="Filter by tagged person"
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
          <input
            type="text"
            value={tagPlace}
            onChange={(e) => setTagPlace(e.target.value)}
            placeholder="Filter by tagged place"
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
          <input
            type="text"
            value={tagDate}
            onChange={(e) => setTagDate(e.target.value)}
            placeholder="Filter by tagged date / year"
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
          <input
            type="text"
            value={tagEvent}
            onChange={(e) => setTagEvent(e.target.value)}
            placeholder="Filter by tagged event"
            className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer">
              <input
                type="checkbox"
                checked={downloadOnly}
                onChange={(e) => setDownloadOnly(e.target.checked)}
                className="rounded border-zinc-300 text-emerald-800"
              />
              Downloadable only
            </label>
            <button
              type="submit"
              className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              Filter
            </button>
          </div>
        </form>
      </div>

      {/* Gallery & Document Results */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
            {loading ? 'Loading archival documents...' : `${total} archived document${total === 1 ? '' : 's'} & photograph${total === 1 ? '' : 's'}`}
          </p>
          <span className="text-[11px] text-zinc-500">
            Page {page} of {totalPages}
          </span>
        </div>

        {!configured || !schemaReady ? (
          <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-8 text-center text-xs text-zinc-500">
            Configure Supabase secrets and run migrations <code className="font-mono">001</code>–<code className="font-mono">005_historical_documents_archive.sql</code> to store and browse cloud archival materials.
          </div>
        ) : loading ? (
          <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading archive...
          </div>
        ) : items.length === 0 ? (
          <div className="border border-dashed border-zinc-300 dark:border-zinc-700 rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              No archival photographs or documents match these filters yet
            </p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Authorized administrators can upload verified historical photographs, scanned certificates, census documents, newspapers, military records, or cemetery photos above.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((item) => {
              const attached = attachedIds.has(item.recordId);
              return (
                <div
                  key={item.recordId}
                  className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden flex flex-col bg-zinc-50/40 dark:bg-zinc-900/30"
                >
                  {/* Visual Preview Area */}
                  <div className="h-44 bg-zinc-100 dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-center relative overflow-hidden">
                    {item.masked ? (
                      <div className="text-center p-4 space-y-1">
                        <Lock className="w-6 h-6 text-amber-600 mx-auto" />
                        <p className="text-[11px] text-zinc-500">Protected living-individual material</p>
                      </div>
                    ) : item.isPdf ? (
                      <div className="text-center p-4 space-y-1.5">
                        <FileText className="w-10 h-10 text-emerald-800 dark:text-emerald-400 mx-auto" />
                        <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Archival PDF Document</p>
                        <p className="text-[11px] font-mono text-zinc-500 truncate max-w-[220px]">
                          {item.originalFilename || 'document.pdf'} · {formatBytes(item.fileSizeBytes)}
                        </p>
                      </div>
                    ) : item.previewUrl && item.isImage ? (
                      <img
                        src={item.previewUrl}
                        alt={item.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center p-4 space-y-1">
                        <ImageIcon className="w-8 h-8 text-zinc-400 mx-auto" />
                        <p className="text-[11px] text-zinc-500">Metadata Entry</p>
                      </div>
                    )}
                    <span className="absolute top-2 left-2 px-2 py-0.5 text-[10px] font-medium rounded bg-black/70 text-white">
                      {documentCategoryLabel(item.documentCategory)}
                    </span>
                    <span
                      className={`absolute top-2 right-2 px-2 py-0.5 text-[10px] font-medium rounded ${
                        item.allowDownload
                          ? 'bg-emerald-900/90 text-white'
                          : 'bg-zinc-900/85 text-amber-200'
                      }`}
                    >
                      {item.allowDownload ? 'Downloadable' : 'View-Only'}
                    </span>
                  </div>

                  {/* Card Details */}
                  <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <h4 className="font-serif font-medium text-sm text-zinc-900 dark:text-zinc-100 line-clamp-2">
                        {item.title}
                      </h4>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                        {item.eventDate && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Calendar className="w-3 h-3" />
                            {item.eventDate}
                          </span>
                        )}
                        {item.eventLocation && (
                          <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                            <MapPin className="w-3 h-3 shrink-0" />
                            {item.eventLocation}
                          </span>
                        )}
                      </div>
                      {item.caption && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2">{item.caption}</p>
                      )}
                      {(item.taggedPeople.length > 0 || item.taggedEvents.length > 0) && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {item.taggedPeople.slice(0, 3).map((tp) => (
                            <span
                              key={tp}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900/50"
                            >
                              <Users className="w-2.5 h-2.5" />
                              {tp}
                            </span>
                          ))}
                          {item.taggedEvents.slice(0, 2).map((te) => (
                            <span
                              key={te}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300"
                            >
                              <Tag className="w-2.5 h-2.5" />
                              {te}
                            </span>
                          ))}
                        </div>
                      )}
                      <p className="text-[11px] text-zinc-500 truncate pt-1">
                        Source: {item.sourceTitle || item.collectionTitle || 'Heritage Ledger Archive'}
                        {item.rightsStatement ? ` · ${item.rightsStatement}` : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200/70 dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => void openDocumentViewer(item)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#121821] hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        View Document
                      </button>
                      {canEdit && treeId && people.length > 0 && !item.masked && (
                        <button
                          type="button"
                          disabled={attached || attachingId === item.recordId}
                          onClick={() => void openDocumentViewer(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
                        >
                          {attached ? <Check className="w-3.5 h-3.5" /> : <BookmarkPlus className="w-3.5 h-3.5" />}
                          {attached ? 'Attached' : 'Attach'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-3 border-t border-zinc-100 dark:border-zinc-800 text-xs">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => void loadDocuments(page - 1)}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 disabled:opacity-40 cursor-pointer"
            >
              Previous
            </button>
            <span className="text-zinc-500">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => void loadDocuments(page + 1)}
              className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        )}
      </div>

      {/* Full Document / Photograph Viewer + Tree Attachment + Admin Organizer Modal */}
      {viewingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-5 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-5 sm:p-6 space-y-4 my-auto max-h-[94vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-medium text-emerald-800 dark:text-emerald-400">
                  {documentCategoryLabel(viewingItem.documentCategory)}
                  {viewingItem.collectionTitle ? ` · ${viewingItem.collectionTitle}` : ''}
                </p>
                <h3 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  {viewingItem.title}
                </h3>
                <p className="text-[11px] text-zinc-500 font-mono">
                  {viewingItem.originalFilename || 'archival-item'} · {formatBytes(viewingItem.fileSizeBytes)}
                  {viewingItem.mimeType ? ` · ${viewingItem.mimeType}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingItem(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                aria-label="Close document viewer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {viewingItem.masked ? (
              <div className="p-8 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30 text-center space-y-2">
                <Lock className="w-8 h-8 text-amber-700 dark:text-amber-400 mx-auto" />
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                  Protected Living-Individual Material
                </p>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  This document or photograph is withheld from general viewing under Heritage Ledger living-person privacy controls.
                </p>
              </div>
            ) : (
              <>
                {/* Signed / Authorized Cloud Storage Preview Stage */}
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-950 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {!viewingItem.isPdf && previewSrc && (
                        <button
                          type="button"
                          onClick={() => setZoomFull((z) => !z)}
                          className="px-2.5 py-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 cursor-pointer"
                        >
                          {zoomFull ? 'Fit to Frame' : 'Expand Full Width'}
                        </button>
                      )}
                      {previewSrc && (isSafeHttpUrl(previewSrc) || previewSrc.startsWith('/api/historical-db/')) && (
                        <a
                          href={previewSrc}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50"
                        >
                          Open Preview Tab
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    {(accessInfo?.allowDownload ?? viewingItem.allowDownload) && downloadSrc ? (
                      <a
                        href={downloadSrc}
                        download={viewingItem.originalFilename || undefined}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 font-medium"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Original File
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 text-[11px]">
                        <Lock className="w-3 h-3" />
                        View-Only (Download Restricted)
                      </span>
                    )}
                  </div>

                  {accessLoading ? (
                    <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-500">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Authorizing cloud storage stream...
                    </div>
                  ) : previewSrc ? (
                    viewingItem.isPdf ? (
                      <iframe
                        src={previewSrc}
                        title={viewingItem.title}
                        className="w-full h-[460px] rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white"
                      />
                    ) : (
                      <div className="overflow-auto max-h-[520px] flex justify-center">
                        <img
                          src={previewSrc}
                          alt={viewingItem.title}
                          className={
                            zoomFull
                              ? 'w-full h-auto rounded-lg object-contain bg-white dark:bg-zinc-900'
                              : 'max-h-[480px] w-auto rounded-lg object-contain bg-white dark:bg-zinc-900'
                          }
                        />
                      </div>
                    )
                  ) : (
                    <p className="text-xs text-zinc-500 py-8 text-center">No preview file attached to this record.</p>
                  )}
                </div>

                {/* Metadata, Source, Citation & Tags */}
                {!editMode ? (
                  <div className="space-y-3 text-xs">
                    {viewingItem.caption && (
                      <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-line">
                        {viewingItem.caption}
                      </p>
                    )}

                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <span className="text-zinc-500">Date:</span>{' '}
                        <span className="font-mono text-zinc-900 dark:text-zinc-100">{viewingItem.eventDate || '—'}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500">Location:</span>{' '}
                        <span className="text-zinc-900 dark:text-zinc-100">
                          {viewingItem.eventLocation ||
                            [viewingItem.city, viewingItem.county, viewingItem.stateProvince, viewingItem.country]
                              .filter(Boolean)
                              .join(', ') ||
                            '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">Source / Repository:</span>{' '}
                        <span className="text-zinc-900 dark:text-zinc-100">
                          {viewingItem.sourceTitle || viewingItem.repositoryName || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">Reference ID:</span>{' '}
                        <span className="font-mono text-zinc-900 dark:text-zinc-100">{viewingItem.referenceCode || '—'}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500">Photographer / Creator:</span>{' '}
                        <span className="text-zinc-900 dark:text-zinc-100">
                          {viewingItem.photographerOrCreator || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-zinc-500">Rights & License:</span>{' '}
                        <span className="text-zinc-900 dark:text-zinc-100">
                          {viewingItem.rightsStatement || viewingItem.licenseType || '—'}
                        </span>
                      </div>
                      {viewingItem.sourceUrl && isSafeHttpUrl(viewingItem.sourceUrl) && (
                        <div className="sm:col-span-2 flex items-center justify-between gap-2">
                          <span className="text-zinc-500 truncate">Original Source URL: {viewingItem.sourceUrl}</span>
                          <a
                            href={viewingItem.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline shrink-0"
                          >
                            Open Original
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                      )}
                      {isAdmin && viewingItem.sha256Checksum && (
                        <div className="sm:col-span-2">
                          <span className="text-zinc-500">Original File SHA-256:</span>{' '}
                          <span className="font-mono text-[11px] break-all text-zinc-700 dark:text-zinc-300">
                            {viewingItem.sha256Checksum}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Tags Display */}
                    {(viewingItem.taggedPeople.length > 0 ||
                      viewingItem.taggedPlaces.length > 0 ||
                      viewingItem.taggedDates.length > 0 ||
                      viewingItem.taggedEvents.length > 0) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                        {viewingItem.taggedPeople.length > 0 && (
                          <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">Tagged People:</span>{' '}
                            {viewingItem.taggedPeople.join(', ')}
                          </div>
                        )}
                        {viewingItem.taggedPlaces.length > 0 && (
                          <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">Tagged Places:</span>{' '}
                            {viewingItem.taggedPlaces.join(', ')}
                          </div>
                        )}
                        {viewingItem.taggedDates.length > 0 && (
                          <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">Tagged Dates:</span>{' '}
                            {viewingItem.taggedDates.join(', ')}
                          </div>
                        )}
                        {viewingItem.taggedEvents.length > 0 && (
                          <div className="p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800">
                            <span className="font-medium text-zinc-700 dark:text-zinc-300">Tagged Events:</span>{' '}
                            {viewingItem.taggedEvents.join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  /* Admin Metadata, Tag & Rights Editor */
                  <form onSubmit={(e) => void handleSaveAdminEdit(e)} className="space-y-3 rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 bg-zinc-50/50 dark:bg-zinc-900/30">
                    <h4 className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                      Correct Metadata, Tags & Permissions
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      <input
                        type="text"
                        required
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Title *"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as DocumentCategory)}
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      >
                        {DOCUMENT_CATEGORIES.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={editCollectionId}
                        onChange={(e) => setEditCollectionId(e.target.value)}
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      >
                        <option value="">No collection assigned</option>
                        {collections.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.title}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={editDate}
                        onChange={(e) => setEditDate(e.target.value)}
                        placeholder="Date"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editLocation}
                        onChange={(e) => setEditLocation(e.target.value)}
                        placeholder="Location"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editCreator}
                        onChange={(e) => setEditCreator(e.target.value)}
                        placeholder="Photographer / Creator"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editPeopleTags}
                        onChange={(e) => setEditPeopleTags(e.target.value)}
                        placeholder="Tagged people (comma-separated)"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editPlaceTags}
                        onChange={(e) => setEditPlaceTags(e.target.value)}
                        placeholder="Tagged places (comma-separated)"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editDateTags}
                        onChange={(e) => setEditDateTags(e.target.value)}
                        placeholder="Tagged dates (comma-separated)"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editEventTags}
                        onChange={(e) => setEditEventTags(e.target.value)}
                        placeholder="Tagged events (comma-separated)"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editSourceTitle}
                        onChange={(e) => setEditSourceTitle(e.target.value)}
                        placeholder="Source title"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="url"
                        value={editSourceUrl}
                        onChange={(e) => setEditSourceUrl(e.target.value)}
                        placeholder="Original source URL"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <input
                        type="text"
                        value={editRefCode}
                        onChange={(e) => setEditRefCode(e.target.value)}
                        placeholder="Archive reference code"
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <select
                        value={editLicenseType}
                        onChange={(e) => setEditLicenseType(e.target.value)}
                        className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      >
                        {LICENSE_TYPE_OPTIONS.map((opt) => (
                          <option key={opt.id} value={opt.id}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={editRightsStatement}
                        onChange={(e) => setEditRightsStatement(e.target.value)}
                        placeholder="Rights statement"
                        className="sm:col-span-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                      <textarea
                        rows={2}
                        value={editCaption}
                        onChange={(e) => setEditCaption(e.target.value)}
                        placeholder="Caption / transcription"
                        className="sm:col-span-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-xs">
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editAllowDownload}
                          onChange={(e) => setEditAllowDownload(e.target.checked)}
                        />
                        Allow downloads
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editIsLiving}
                          onChange={(e) => setEditIsLiving(e.target.checked)}
                        />
                        Living protection
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editIsPrivate}
                          onChange={(e) => setEditIsPrivate(e.target.checked)}
                        />
                        Private (admin-only)
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                      >
                        {savingEdit ? 'Saving...' : 'Save Corrections'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMode(false)}
                        className="px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}

                {/* Attach Authorized Document to Family Tree Person */}
                {canEdit && treeId && people.length > 0 && (
                  <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-zinc-600 dark:text-zinc-400">
                      Attach this archival document to a person in your family tree:
                    </span>
                    <div className="flex flex-wrap items-center gap-2 ml-auto">
                      <select
                        value={attachPersonId}
                        onChange={(e) => setAttachPersonId(e.target.value)}
                        className="max-w-[220px] px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                      >
                        {people.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.firstName} {p.lastName}
                            {p.birthDate ? ` (b. ${p.birthDate})` : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={attachedIds.has(viewingItem.recordId) || attachingId === viewingItem.recordId}
                        onClick={() => void handleAttachToTreePerson(viewingItem)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 font-medium disabled:opacity-60 cursor-pointer"
                      >
                        {attachedIds.has(viewingItem.recordId) ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <BookmarkPlus className="w-3.5 h-3.5" />
                        )}
                        {attachedIds.has(viewingItem.recordId) ? 'Attached to Person' : 'Attach to Family Tree'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Administrator Tools: Organize/Edit & Remove Improper Material */}
                {isAdmin && (
                  <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-1.5 text-zinc-500">
                      <Shield className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                      Administrator Controls
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {!editMode && (
                        <button
                          type="button"
                          onClick={() => setEditMode(true)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit Metadata & Tags
                        </button>
                      )}
                      {!confirmRemove ? (
                        <button
                          type="button"
                          onClick={() => setConfirmRemove(true)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove Improper Material
                        </button>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={removeReason}
                            onChange={(e) => setRemoveReason(e.target.value)}
                            placeholder="Reason for removal..."
                            className="px-2.5 py-1 text-xs rounded border border-red-300 dark:border-red-800 bg-white dark:bg-zinc-900"
                          />
                          <button
                            type="button"
                            disabled={removing}
                            onClick={() => void handleRemoveMaterial()}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded bg-red-700 text-white hover:bg-red-800 cursor-pointer disabled:opacity-50"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            {removing ? 'Removing...' : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemove(false)}
                            className="px-2 py-1 rounded border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
