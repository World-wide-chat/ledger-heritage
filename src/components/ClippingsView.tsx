import React, { useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Loader2,
  Newspaper,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageFile } from '../lib/imageUtils';
import type { DeepSearchPreset } from '../lib/deepSearch';
import {
  MAX_LENGTHS,
  type ClippingType,
  type NewspaperClipping,
  type Person,
} from '../types';

interface ClippingsViewProps {
  treeId: string;
  userId: string;
  people: Person[];
  clippings: NewspaperClipping[];
  canEdit: boolean;
  onSelectPersonInTree: (personId: string) => void;
  onLogActivity?: (action: string, summary: string, personId?: string) => void;
  onOpenDeepSearch?: (preset: DeepSearchPreset) => void;
}

const CLIPPING_TYPES: Array<{ id: ClippingType; label: string }> = [
  { id: 'obituary', label: 'Obituary' },
  { id: 'wedding', label: 'Wedding Notice' },
  { id: 'birth', label: 'Birth Announcement' },
  { id: 'article', label: 'News Article' },
  { id: 'other', label: 'Other' },
];

function makeId(): string {
  return `clp_${doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18)}`;
}

function isSafeHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

export const ClippingsView: React.FC<ClippingsViewProps> = ({
  treeId,
  userId,
  people,
  clippings,
  canEdit,
  onSelectPersonInTree,
  onLogActivity,
  onOpenDeepSearch,
}) => {
  const [filterType, setFilterType] = useState<'all' | ClippingType>('all');
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [clippingType, setClippingType] = useState<ClippingType>('obituary');
  const [publication, setPublication] = useState('');
  const [publishDate, setPublishDate] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [transcript, setTranscript] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [linkedPersonIds, setLinkedPersonIds] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const filtered = useMemo(
    () =>
      clippings
        .filter((c) => (filterType === 'all' ? true : c.clippingType === filterType))
        .sort((a, b) => (b.publishDate || '').localeCompare(a.publishDate || '')),
    [clippings, filterType]
  );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    const cleanTitle = title.trim().slice(0, MAX_LENGTHS.clippingTitle);
    if (!cleanTitle) {
      setErrorMsg('Please enter a headline or title.');
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    let imageData = '';
    if (imageFile) {
      try {
        imageData = await compressImageFile(imageFile, 900, 0.78);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not process clipping image.');
        setSaving(false);
        return;
      }
    }

    try {
      const id = makeId();
      await setDoc(doc(db, 'trees', treeId, 'clippings', id), {
        id,
        treeId,
        title: cleanTitle,
        clippingType,
        publication: publication.trim().slice(0, MAX_LENGTHS.publication),
        publishDate: publishDate.trim().slice(0, MAX_LENGTHS.date),
        transcript: transcript.trim().slice(0, MAX_LENGTHS.transcriptLong),
        sourceUrl: sourceUrl.trim().slice(0, MAX_LENGTHS.url),
        imageData,
        linkedPersonIds: linkedPersonIds.slice(0, 20),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onLogActivity?.('clipping_added', `Archived newspaper clipping "${cleanTitle}"`);
      setTitle('');
      setPublication('');
      setPublishDate('');
      setSourceUrl('');
      setTranscript('');
      setImageFile(null);
      setLinkedPersonIds([]);
      setShowForm(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `trees/${treeId}/clippings`);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit || deletingId) return;
    setDeletingId(id);
    try {
      await deleteDoc(doc(db, 'trees', treeId, 'clippings', id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `trees/${treeId}/clippings/${id}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Newspaper className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
            Newspaper Clippings &amp; Obituaries
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
            Preserve wedding notices, birth announcements, obituaries, and articles with scans or transcripts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value as 'all' | ClippingType)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All Types</option>
            {CLIPPING_TYPES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
          {onOpenDeepSearch && (
            <button
              type="button"
              onClick={() =>
                onOpenDeepSearch({
                  title: 'Deep Search: Historic Newspapers & Obituaries',
                  category: filterType === 'obituary' ? 'obituary' : 'newspaper',
                  deepMode: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Deep Search
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                setShowForm((v) => !v);
                setErrorMsg(null);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Clipping
            </button>
          )}
        </div>
      </div>

      {showForm && canEdit && (
        <form
          onSubmit={handleSave}
          className="border border-emerald-200 dark:border-emerald-900/60 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4"
        >
          {errorMsg && (
            <p className="text-xs px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900">
              {errorMsg}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              required
              maxLength={MAX_LENGTHS.clippingTitle}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Headline or title *"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <select
              value={clippingType}
              onChange={(e) => setClippingType(e.target.value as ClippingType)}
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            >
              {CLIPPING_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              maxLength={MAX_LENGTHS.publication}
              value={publication}
              onChange={(e) => setPublication(e.target.value)}
              placeholder="Publication (e.g. Chicago Tribune)"
              className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
            <input
              type="text"
              maxLength={MAX_LENGTHS.date}
              value={publishDate}
              onChange={(e) => setPublishDate(e.target.value)}
              placeholder="Publication date (e.g. 1954-06-12)"
              className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>

          <input
            type="url"
            maxLength={MAX_LENGTHS.url}
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            placeholder="Source link URL (optional)"
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          />

          <textarea
            rows={4}
            maxLength={MAX_LENGTHS.transcriptLong}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Full transcription or excerpt from the clipping..."
            className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 leading-relaxed"
          />

          <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/40">
            <span className="text-xs text-zinc-600 dark:text-zinc-300 truncate">
              {imageFile ? imageFile.name : 'Optional scanned clipping image'}
            </span>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => setImageFile(e.target.files?.[0] || null)}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {imageFile ? 'Change Scan' : 'Upload Scan'}
            </button>
          </div>

          {people.length > 0 && (
            <div>
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                Mentioned relatives
              </p>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {people.map((p) => {
                  const selected = linkedPersonIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setLinkedPersonIds((prev) =>
                          prev.includes(p.id)
                            ? prev.filter((id) => id !== p.id)
                            : [...prev, p.id].slice(0, 20)
                        )
                      }
                      className={`px-2 py-1 text-xs rounded border cursor-pointer ${
                        selected
                          ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600'
                          : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300'
                      }`}
                    >
                      {p.firstName} {p.lastName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Clipping
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center space-y-2">
          <Newspaper className="w-8 h-8 text-zinc-400 mx-auto" />
          <p className="text-sm text-zinc-600 dark:text-zinc-400">
            No newspaper clippings archived yet. Save obituaries, announcements, and articles for future generations.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filtered.map((clp) => (
            <article
              key={clp.id}
              className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden flex flex-col"
            >
              {clp.imageData && (
                <img
                  src={clp.imageData}
                  alt={clp.title}
                  className="w-full max-h-60 object-cover border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900"
                />
              )}
              <div className="p-5 flex-1 flex flex-col justify-between space-y-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-800 dark:text-emerald-400">
                        {[
                          CLIPPING_TYPES.find((t) => t.id === clp.clippingType)?.label || clp.clippingType,
                          clp.publication,
                          clp.publishDate,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                        {clp.title}
                      </h3>
                    </div>
                    {canEdit &&
                      (confirmDeleteId === clp.id ? (
                        <div className="flex items-center gap-1 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-md px-2 py-0.5 shrink-0">
                          <button
                            type="button"
                            disabled={deletingId === clp.id}
                            onClick={() => handleDelete(clp.id)}
                            className="text-[11px] font-semibold text-red-700 dark:text-red-300 cursor-pointer"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="text-[11px] text-zinc-500 cursor-pointer"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(clp.id)}
                          aria-label="Delete clipping"
                          className="p-1 text-zinc-400 hover:text-red-500 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                  {clp.transcript && (
                    <p className="text-xs text-zinc-700 dark:text-zinc-300 whitespace-pre-line leading-relaxed">
                      {clp.transcript}
                    </p>
                  )}
                  {isSafeHttpUrl(clp.sourceUrl) && (
                    <a
                      href={clp.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline"
                    >
                      View original archive
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {clp.linkedPersonIds.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                    {clp.linkedPersonIds.map((pid) => {
                      const rel = personMap.get(pid);
                      if (!rel) return null;
                      return (
                        <button
                          key={pid}
                          type="button"
                          onClick={() => onSelectPersonInTree(pid)}
                          className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          {rel.firstName} {rel.lastName}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
