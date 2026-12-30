import React, { useEffect, useState, useRef } from 'react';
import {
  Check,
  Edit3,
  FileText,
  Globe,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Send,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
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
  birth_date?: string;
  birth_place?: string;
  death_date?: string;
  death_place?: string;
  event_date?: string;
  event_location?: string;
  source_title: string;
  source_url?: string;
  original_location: string;
  licensing_info: string;
  transcript?: string;
  status: 'pending' | 'approved' | 'rejected' | 'needs_correction';
  admin_notes?: string;
  created_at: string;
}

interface LeaderboardEntry {
  name: string;
  approvedCount: number;
  lastSubmitted: string;
}

export const CommunityContributionCenter: React.FC<CommunityContributionCenterProps> = ({
  treeId,
  userId,
  userName,
  canEdit,
}) => {
  const [subTab, setSubTab] = useState<'submit' | 'queue' | 'leaderboard'>('submit');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);

  // Submission form state
  const [moduleType, setModuleType] = useState<HistoricalModuleType>('ancestor');
  const [fullName, setFullName] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [deathDate, setDeathDate] = useState('');
  const [deathPlace, setDeathPlace] = useState('');
  const [sourceTitle, setSourceTitle] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [originalLocation, setOriginalLocation] = useState('');
  const [licensingInfo, setLicensingInfo] = useState('Family Archive - Authorized & Owned');
  const [transcript, setTranscript] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Admin review modal / notes state
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [adminNotes, setAdminNotes] = useState('');
  const [busyReviewId, setBusyReviewId] = useState<string | null>(null);

  // Edit Contribution State
  const [editingItem, setEditingItem] = useState<Contribution | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editBirthDate, setEditBirthDate] = useState('');
  const [editBirthPlace, setEditBirthPlace] = useState('');
  const [editDeathDate, setEditDeathDate] = useState('');
  const [editDeathPlace, setEditDeathPlace] = useState('');
  const [editSourceTitle, setEditSourceTitle] = useState('');
  const [editSourceUrl, setEditSourceUrl] = useState('');
  const [editOriginalLocation, setEditOriginalLocation] = useState('');
  const [editLicensingInfo, setEditLicensingInfo] = useState('');
  const [editTranscript, setEditTranscript] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [contribRes, leaderRes] = await Promise.all([
        apiFetchJson<{ contributions: Contribution[]; admin: boolean }>('/api/historical-db/contributions'),
        apiFetchJson<{ leaderboard: LeaderboardEntry[] }>('/api/historical-db/contributors/leaderboard'),
      ]);
      setContributions(contribRes.contributions || []);
      setIsAdmin(contribRes.admin || false);
      setLeaderboard(leaderRes.leaderboard || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load community contributions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (evt) => {
      const text = evt.target?.result as string;
      if (text) {
        if (file.name.endsWith('.csv')) {
          const lines = text.split('\n');
          if (lines.length > 1) {
            const parts = lines[1].split(',');
            if (parts.length >= 1 && parts[0].trim()) setFullName(parts[0].trim());
            if (parts.length >= 2 && parts[1].trim()) setBirthDate(parts[1].trim());
            if (parts.length >= 3 && parts[2].trim()) setBirthPlace(parts[2].trim());
            if (parts.length >= 4 && parts[3].trim()) setSourceTitle(parts[3].trim());
          }
          setTranscript(text.slice(0, 4000));
          setSuccessMsg('CSV file parsed and loaded into submission form.');
        } else {
          setTranscript(text.slice(0, 4000));
          setSuccessMsg('Document text/transcript loaded into form.');
        }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSubmitContribution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !sourceTitle.trim() || !originalLocation.trim() || !licensingInfo.trim() || submitting) {
      setErrorMsg('Please fill in Full Name, Source Name, Original Location, and Licensing Information.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await apiFetchJson<{ contribution: Contribution; message: string }>('/api/historical-db/contributions', {
        method: 'POST',
        body: JSON.stringify({
          moduleType,
          fullName: fullName.trim(),
          birthDate: birthDate.trim(),
          birthPlace: birthPlace.trim(),
          deathDate: deathDate.trim(),
          deathPlace: deathPlace.trim(),
          sourceTitle: sourceTitle.trim(),
          sourceUrl: sourceUrl.trim(),
          originalLocation: originalLocation.trim(),
          licensingInfo: licensingInfo.trim(),
          transcript: transcript.trim(),
        }),
      });

      setSuccessMsg(res.message || 'Contribution submitted successfully!');
      setFullName('');
      setBirthDate('');
      setBirthPlace('');
      setDeathDate('');
      setDeathPlace('');
      setSourceTitle('');
      setSourceUrl('');
      setOriginalLocation('');
      setTranscript('');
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
      await apiFetchJson(`/api/historical-db/contributions/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          adminNotes: adminNotes.trim(),
          publishToDatabase: status === 'approved',
        }),
      });
      setSuccessMsg(`Contribution ${status} successfully.`);
      setReviewingId(null);
      setAdminNotes('');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update review status.');
    } finally {
      setBusyReviewId(null);
    }
  };

  const openEditModal = (c: Contribution) => {
    setEditingItem(c);
    setEditFullName(c.full_name || '');
    setEditBirthDate(c.birth_date || '');
    setEditBirthPlace(c.birth_place || '');
    setEditDeathDate(c.death_date || '');
    setEditDeathPlace(c.death_place || '');
    setEditSourceTitle(c.source_title || '');
    setEditSourceUrl(c.source_url || '');
    setEditOriginalLocation(c.original_location || '');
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
      await apiFetchJson(`/api/historical-db/contributions/${editingItem.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          fullName: editFullName.trim(),
          birthDate: editBirthDate.trim(),
          birthPlace: editBirthPlace.trim(),
          deathDate: editDeathDate.trim(),
          deathPlace: editDeathPlace.trim(),
          sourceTitle: editSourceTitle.trim(),
          sourceUrl: editSourceUrl.trim(),
          originalLocation: editOriginalLocation.trim(),
          licensingInfo: editLicensingInfo.trim(),
          transcript: editTranscript.trim(),
        }),
      });
      setSuccessMsg('Contribution updated successfully.');
      setEditingItem(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update contribution.');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Users className="w-5 h-5 text-emerald-800 dark:text-emerald-400 shrink-0" />
              Community Record Contribution Center
            </h2>
            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 mt-1 max-w-2xl">
              Collaborate with fellow genealogists by contributing authorized family documents, transcriptions, and historical records. Submissions are reviewed by administrators before publication to ensure accuracy and respect privacy.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubTab('submit')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors ${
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
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors ${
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
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer transition-colors ${
                subTab === 'leaderboard'
                  ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                  : 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
              }`}
            >
              Contributor Leaderboard
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}
        {successMsg && (
          <div className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-800 dark:text-emerald-300">
            {successMsg}
          </div>
        )}
      </div>

      {loading ? (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 flex items-center justify-center gap-2 text-sm text-zinc-500">
          <Loader2 className="w-4 h-4 animate-spin" />
          Loading contributions...
        </div>
      ) : (
        <>
          {/* TAB 1: SUBMIT RECORD */}
          {subTab === 'submit' && (
            <form onSubmit={handleSubmitContribution} className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-6 space-y-5">
              <div className="border-b border-zinc-200 dark:border-zinc-800 pb-3">
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Contribute Historical Record, Document or Transcription
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Only submit material you own or are legally permitted to share. Private family tree data or living individuals are protected.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Record Category / Module</span>
                  <select
                    value={moduleType}
                    onChange={(e) => setModuleType(e.target.value as HistoricalModuleType)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  >
                    <option value="ancestor">Historical Ancestor</option>
                    <option value="vital">Birth, Marriage & Death</option>
                    <option value="census">Census Record</option>
                    <option value="military">Military & Veteran</option>
                    <option value="immigration">Immigration & Passenger</option>
                    <option value="burial">Cemetery & Burial</option>
                    <option value="newspaper">Newspaper & Obituary</option>
                    <option value="church">Church & Baptism</option>
                    <option value="land_probate">Land & Probate</option>
                    <option value="media">Historical Photo / Document</option>
                  </select>
                </label>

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
              </div>

              {/* Source & Licensing Info (Mandatory) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Source Name / Collection Title *</span>
                  <input
                    type="text"
                    required
                    value={sourceTitle}
                    onChange={(e) => setSourceTitle(e.target.value)}
                    placeholder="e.g. 1880 Federal Census Roll 412"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Location / Archive Reference *</span>
                  <input
                    type="text"
                    required
                    value={originalLocation}
                    onChange={(e) => setOriginalLocation(e.target.value)}
                    placeholder="e.g. National Archives, Washington D.C."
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

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Licensing &amp; Authorization *</span>
                  <input
                    type="text"
                    required
                    value={licensingInfo}
                    onChange={(e) => setLicensingInfo(e.target.value)}
                    placeholder="e.g. Public Domain / Authorized Family Archive"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </label>
              </div>

              {/* Transcription & Upload */}
              <div className="space-y-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    Record Transcription / Notes (CSV text or document transcript)
                  </span>
                  <div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv,.txt"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Import CSV / Text File
                    </button>
                  </div>
                </div>
                <textarea
                  rows={5}
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Enter verbatim transcription, census line details, or document notes here..."
                  className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-mono"
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer shadow-sm"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <Send className="w-3.5 h-3.5" />
                  Submit Contribution for Review
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: QUEUE / SUBMISSIONS */}
          {subTab === 'queue' && (
            <div className="space-y-4">
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mb-1">
                  {isAdmin ? 'Administrator Review Queue' : 'My Submitted Records'}
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {isAdmin
                    ? 'Review member submissions, approve them to publish into the searchable historical database, request corrections, or reject invalid records.'
                    : 'Track the review status of records and documents you have contributed to the Heritage Ledger community.'}
                </p>
              </div>

              {contributions.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center text-xs text-zinc-500">
                  No contributions found. Click &quot;Submit Record&quot; to share your first historical document.
                </div>
              ) : (
                <div className="space-y-3">
                  {contributions.map((c) => (
                    <div
                      key={c.id}
                      className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3 shadow-xs"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                            {c.full_name}
                          </h4>
                          <p className="text-xs text-zinc-500 mt-0.5">
                            Category: <span className="font-medium text-zinc-700 dark:text-zinc-300">{c.module_type.toUpperCase()}</span> · Contributed by {c.contributor_name} on {new Date(c.created_at).toLocaleDateString()}
                          </p>
                        </div>
                        <span
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-full uppercase tracking-wider ${
                            c.status === 'approved' ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300' :
                            c.status === 'rejected' ? 'bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-300' :
                            c.status === 'needs_correction' ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300' :
                            'bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-300'
                          }`}
                        >
                          {c.status.replace('_', ' ')}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/50 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800">
                        <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Source:</span> {c.source_title}</p>
                        <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Location:</span> {c.original_location}</p>
                        <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Dates:</span> {c.birth_date || '?'} – {c.death_date || '?'}</p>
                        <p><span className="font-medium text-zinc-700 dark:text-zinc-300">Licensing:</span> {c.licensing_info}</p>
                      </div>

                      {c.transcript && (
                        <div className="text-xs text-zinc-600 dark:text-zinc-400 bg-zinc-50 dark:bg-zinc-900/30 p-2.5 rounded border border-zinc-200 dark:border-zinc-800 font-mono max-h-32 overflow-y-auto whitespace-pre-wrap">
                          {c.transcript}
                        </div>
                      )}

                      {c.admin_notes && (
                        <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded border border-amber-200 dark:border-amber-900/50">
                          <span className="font-semibold">Admin Feedback:</span> {c.admin_notes}
                        </p>
                      )}

                      <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                        {(isAdmin || c.contributor_user_id === userId) && (
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                            Edit Record
                          </button>
                        )}

                        {isAdmin && (
                          <div className="w-full sm:w-auto">
                            {reviewingId === c.id ? (
                              <div className="space-y-2">
                                <input
                                  type="text"
                                  value={adminNotes}
                                  onChange={(e) => setAdminNotes(e.target.value)}
                                  placeholder="Admin feedback or correction notes..."
                                  className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={Boolean(busyReviewId)}
                                    onClick={() => handleReviewAction(c.id, 'approved')}
                                    className="px-3 py-1 text-xs font-medium rounded bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                                  >
                                    Approve &amp; Publish
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(busyReviewId)}
                                    onClick={() => handleReviewAction(c.id, 'needs_correction')}
                                    className="px-3 py-1 text-xs font-medium rounded bg-amber-600 text-white hover:bg-amber-500 cursor-pointer disabled:opacity-50"
                                  >
                                    Request Correction
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(busyReviewId)}
                                    onClick={() => handleReviewAction(c.id, 'rejected')}
                                    className="px-3 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-500 cursor-pointer disabled:opacity-50"
                                  >
                                    Reject
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReviewingId(null)}
                                    className="px-2 py-1 text-xs text-zinc-500 hover:text-zinc-800 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setReviewingId(c.id);
                                  setAdminNotes(c.admin_notes || '');
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 cursor-pointer"
                              >
                                Review &amp; Moderate
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: LEADERBOARD */}
          {subTab === 'leaderboard' && (
            <div className="space-y-4">
              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5">
                <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mb-1">
                  Top Contributors &amp; Leaderboard
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Recognizing members who have successfully contributed and transcribed historical records to expand the Heritage Ledger database.
                </p>
              </div>

              {leaderboard.length === 0 ? (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-12 text-center text-xs text-zinc-500">
                  No approved contributor credits yet. Be the first to contribute a verified historical record!
                </div>
              ) : (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                      <tr>
                        <th className="px-4 py-3">Rank</th>
                        <th className="px-4 py-3">Member Contributor</th>
                        <th className="px-4 py-3">Approved Records</th>
                        <th className="px-4 py-3">Last Contribution</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                      {leaderboard.map((entry, idx) => (
                        <tr key={entry.name + idx} className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/30">
                          <td className="px-4 py-3 font-semibold text-zinc-900 dark:text-zinc-100">#{idx + 1}</td>
                          <td className="px-4 py-3 font-medium text-zinc-800 dark:text-zinc-200">{entry.name}</td>
                          <td className="px-4 py-3">
                            <span className="px-2 py-0.5 text-[11px] font-medium rounded-full bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300">
                              {entry.approvedCount} approved
                            </span>
                          </td>
                          <td className="px-4 py-3 text-zinc-500">{new Date(entry.lastSubmitted).toLocaleDateString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Edit Contribution Modal */}
          {editingItem && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
              <form
                onSubmit={handleSaveEdit}
                className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
              >
                <div className="flex items-center justify-between border-b border-zinc-100 dark:border-zinc-800 pb-3">
                  <div>
                    <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                      Edit Contributed Record
                    </h3>
                    <p className="text-xs text-zinc-500">
                      Update record details, source information, or transcription notes.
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
                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Full Name *</span>
                    <input
                      type="text"
                      required
                      value={editFullName}
                      onChange={(e) => setEditFullName(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Birth Date / Year</span>
                    <input
                      type="text"
                      value={editBirthDate}
                      onChange={(e) => setEditBirthDate(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Birthplace</span>
                    <input
                      type="text"
                      value={editBirthPlace}
                      onChange={(e) => setEditBirthPlace(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Death Date / Year</span>
                    <input
                      type="text"
                      value={editDeathDate}
                      onChange={(e) => setEditDeathDate(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Deathplace</span>
                    <input
                      type="text"
                      value={editDeathPlace}
                      onChange={(e) => setEditDeathPlace(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Source Name *</span>
                    <input
                      type="text"
                      required
                      value={editSourceTitle}
                      onChange={(e) => setEditSourceTitle(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Location *</span>
                    <input
                      type="text"
                      required
                      value={editOriginalLocation}
                      onChange={(e) => setEditOriginalLocation(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Licensing Info *</span>
                    <input
                      type="text"
                      required
                      value={editLicensingInfo}
                      onChange={(e) => setEditLicensingInfo(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Original Source URL</span>
                    <input
                      type="url"
                      value={editSourceUrl}
                      onChange={(e) => setEditSourceUrl(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                    />
                  </label>

                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">Transcription / Details</span>
                    <textarea
                      rows={4}
                      value={editTranscript}
                      onChange={(e) => setEditTranscript(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs rounded border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 font-mono"
                    />
                  </label>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setEditingItem(null)}
                    className="px-3 py-1.5 text-xs text-zinc-600 hover:text-zinc-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingEdit}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 disabled:opacity-50 cursor-pointer shadow-sm"
                  >
                    {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Save Changes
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
