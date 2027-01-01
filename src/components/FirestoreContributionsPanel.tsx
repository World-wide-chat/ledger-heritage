import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  ARCHIVE_ADMIN_EMAIL,
  createArchiveContribution,
  deleteArchiveContribution,
  listArchiveContributions,
  reviewArchiveContribution,
  type ArchiveContribution,
} from '../lib/firestoreArchive';
import { auth } from '../lib/firebase';
import { isSafeHttpUrl } from '../lib/deepSearch';
import type { ArchiveRecordType } from '../types';

interface FirestoreContributionsPanelProps {
  userId: string;
  userName?: string;
}

const RECORD_TYPE_OPTIONS: { id: ArchiveRecordType; label: string }[] = [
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

export const FirestoreContributionsPanel: React.FC<FirestoreContributionsPanelProps> = ({
  userId,
  userName,
}) => {
  const isAdmin =
    Boolean(auth.currentUser?.emailVerified) &&
    auth.currentUser?.email?.toLowerCase() === ARCHIVE_ADMIN_EMAIL;

  const [items, setItems] = useState<ArchiveContribution[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'mine' | 'approved' | 'pending'>('all');

  const [fullName, setFullName] = useState('');
  const [recordType, setRecordType] = useState<ArchiveRecordType>('census');
  const [eventDate, setEventDate] = useState('');
  const [location, setLocation] = useState('');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [originalLocation, setOriginalLocation] = useState('');
  const [licensingInfo, setLicensingInfo] = useState('Public Domain / Family Transcription');
  const [transcript, setTranscript] = useState('');
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listArchiveContributions({ userId, isAdmin, maxItems: 100 });
      setItems(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load community contributions.');
    } finally {
      setLoading(false);
    }
  }, [userId, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !sourceTitle.trim() || !originalLocation.trim() || !licensingInfo.trim()) {
      setError('Please complete the person name, source title, original archive location, and licensing.');
      return;
    }
    if (!rightsConfirmed || !privacyConfirmed) {
      setError('Please confirm usage rights and living-person privacy before submitting.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await createArchiveContribution({
        ownerId: userId,
        contributorName: userName || auth.currentUser?.displayName || 'Community Researcher',
        fullName: fullName.trim(),
        recordType,
        eventDate: eventDate.trim() || undefined,
        location: location.trim() || undefined,
        sourceTitle: sourceTitle.trim(),
        sourceUrl: sourceUrl.trim() || undefined,
        originalLocation: originalLocation.trim(),
        licensingInfo: licensingInfo.trim(),
        transcript: transcript.trim() || undefined,
        rightsConfirmed,
        privacyConfirmed,
      });
      setFullName('');
      setEventDate('');
      setLocation('');
      setSourceTitle('');
      setSourceUrl('');
      setOriginalLocation('');
      setTranscript('');
      setRightsConfirmed(false);
      setPrivacyConfirmed(false);
      setShowForm(false);
      setNotice('Submission received and placed in the review queue.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit record.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (id: string, status: 'approved' | 'rejected' | 'needs_correction') => {
    setError(null);
    try {
      await reviewArchiveContribution(id, status);
      setNotice(`Submission marked as ${status.replace('_', ' ')}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update submission status.');
    }
  };

  const handleDelete = async (id: string) => {
    setError(null);
    try {
      await deleteArchiveContribution(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      setNotice('Submission removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove submission.');
    }
  };

  const filtered = items.filter((item) => {
    if (filter === 'mine') return item.ownerId === userId;
    if (filter === 'approved') return item.status === 'approved';
    if (filter === 'pending') return item.status === 'pending' || item.status === 'needs_correction';
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="p-4 sm:p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
            Community Historical Contributions
          </h3>
          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 max-w-xl">
            Submit transcribed historical records for deceased ancestors with verified source details. Every submission stays private in review until approved.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 cursor-pointer"
          >
            {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {showForm ? 'Close Form' : 'Submit Record'}
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          {notice}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="p-5 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-white dark:bg-[#121821] space-y-4"
        >
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Ancestor Full Name *
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Thomas Henry Ridley"
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Record Type *
              </label>
              <select
                value={recordType}
                onChange={(e) => setRecordType(e.target.value as ArchiveRecordType)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              >
                {RECORD_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Event Date
              </label>
              <input
                type="text"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                placeholder="e.g. 1910 or 14 May 1882"
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Event Location
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Franklin County, Ohio"
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Source Title *
              </label>
              <input
                type="text"
                required
                value={sourceTitle}
                onChange={(e) => setSourceTitle(e.target.value)}
                placeholder="e.g. 1910 U.S. Federal Census"
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Repository / Original Location *
              </label>
              <input
                type="text"
                required
                value={originalLocation}
                onChange={(e) => setOriginalLocation(e.target.value)}
                placeholder="e.g. National Archives, Roll T624"
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Source URL (optional)
              </label>
              <input
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
                Rights / Licensing *
              </label>
              <input
                type="text"
                required
                value={licensingInfo}
                onChange={(e) => setLicensingInfo(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-zinc-600 dark:text-zinc-400 mb-1">
              Transcription / Notes
            </label>
            <textarea
              rows={3}
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              placeholder="Transcribe relevant details, household members, or reference numbers..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-2 text-xs text-zinc-700 dark:text-zinc-300">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={rightsConfirmed}
                onChange={(e) => setRightsConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>I confirm this record is public domain or I hold permission to share it.</span>
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={privacyConfirmed}
                onChange={(e) => setPrivacyConfirmed(e.target.checked)}
                className="mt-0.5"
              />
              <span>I confirm this submission contains no private data about living individuals.</span>
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-3.5 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-60 cursor-pointer"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              {submitting ? 'Submitting...' : 'Submit for Review'}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {(['all', 'mine', 'approved', 'pending'] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize cursor-pointer ${
              filter === f
                ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                : 'border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800'
            }`}
          >
            {f === 'mine' ? 'My Submissions' : f}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 text-center text-xs text-zinc-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading submissions...
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-12 px-6 text-center rounded-xl border border-dashed border-zinc-300 dark:border-zinc-700 text-xs text-zinc-500">
          No community submissions yet. Click &ldquo;Submit Record&rdquo; to contribute a historical transcription.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <div
              key={item.id}
              className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-sm font-serif font-medium text-zinc-900 dark:text-zinc-100">
                      {item.fullName}
                    </h4>
                    <span className="text-[11px] uppercase tracking-wider px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
                      {item.recordType}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded ${
                        item.status === 'approved'
                          ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : item.status === 'rejected'
                          ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                          : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                      }`}
                    >
                      {item.status === 'approved' ? (
                        <ShieldCheck className="w-3 h-3" />
                      ) : item.status === 'rejected' ? (
                        <XCircle className="w-3 h-3" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      {item.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500 mt-1">
                    {item.sourceTitle} · {item.originalLocation}
                    {item.eventDate ? ` · ${item.eventDate}` : ''}
                    {item.location ? ` · ${item.location}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {isAdmin && item.status !== 'approved' && (
                    <button
                      type="button"
                      onClick={() => void handleReview(item.id, 'approved')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 cursor-pointer"
                    >
                      <Check className="w-3 h-3" />
                      Approve
                    </button>
                  )}
                  {isAdmin && item.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => void handleReview(item.id, 'rejected')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 cursor-pointer"
                    >
                      Reject
                    </button>
                  )}
                  {(isAdmin || (item.ownerId === userId && item.status !== 'approved')) && (
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="p-1.5 text-zinc-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Remove submission"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {item.transcript && (
                <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                  {item.transcript}
                </p>
              )}

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                <span>Contributed by {item.contributorName}</span>
                <span>License: {item.licensingInfo}</span>
                {item.sourceUrl && isSafeHttpUrl(item.sourceUrl) && (
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
                  >
                    Source Link <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
