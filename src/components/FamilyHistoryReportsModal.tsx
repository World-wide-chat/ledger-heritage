import React, { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Camera,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  GitBranch,
  GitFork,
  History,
  Loader2,
  Search,
  Shield,
  User,
  Users,
  X,
} from 'lucide-react';
import { triggerAndroidSafeDownload } from '../lib/downloadUtils';
import { downloadGedcom } from '../lib/gedcom';
import {
  generateAndDownloadFamilyReportPdf,
  REPORT_CATALOG,
  selectReportDataset,
  type FamilyReportDataset,
  type GeneratedReportResult,
  type MemberSelectionMode,
  type ReportPrivacyMode,
  type ReportRecordIncludes,
  type ReportType,
} from '../lib/familyReportsPdf';

interface FamilyHistoryReportsModalProps {
  dataset: FamilyReportDataset;
  currentUserId: string;
  canEdit: boolean;
  isOwner: boolean;
  initialReportType?: ReportType;
  initialFocusPersonId?: string | null;
  onClose: () => void;
}

const REPORT_ICONS: Record<ReportType, React.ReactNode> = {
  individual_ancestor: <User className="w-4 h-4" />,
  family_group: <Users className="w-4 h-4" />,
  ancestor_chart: <GitBranch className="w-4 h-4" />,
  descendant_chart: <GitFork className="w-4 h-4" />,
  family_timeline: <Calendar className="w-4 h-4" />,
  historical_records: <History className="w-4 h-4" />,
  photos_documents: <Camera className="w-4 h-4" />,
  source_citations: <FileText className="w-4 h-4" />,
  complete_book: <BookOpen className="w-4 h-4" />,
};

export const FamilyHistoryReportsModal: React.FC<FamilyHistoryReportsModalProps> = ({
  dataset,
  currentUserId,
  canEdit,
  isOwner,
  initialReportType = 'complete_book',
  initialFocusPersonId,
  onClose,
}) => {
  const canExportUnmasked = canEdit || isOwner;
  const [reportType, setReportType] = useState<ReportType>(initialReportType);
  const [customTitle, setCustomTitle] = useState<string>('');
  const [focusPersonId, setFocusPersonId] = useState<string>(
    () => initialFocusPersonId || dataset.people[0]?.id || ''
  );
  const [selectedMarriageId, setSelectedMarriageId] = useState<string>('');
  const [memberSelectionMode, setMemberSelectionMode] = useState<MemberSelectionMode>('all');
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>(() =>
    dataset.people.map((p) => p.id)
  );
  const [personSearch, setPersonSearch] = useState('');
  const [privacyMode, setPrivacyMode] = useState<ReportPrivacyMode>('mask_living');
  const [includes, setIncludes] = useState<ReportRecordIncludes>({
    vitalsAndBio: true,
    marriages: true,
    diagrams: true,
    timelineAndStories: true,
    photosAndDocuments: true,
    historicalRecords: true,
    citations: true,
    privateHealthTraits: false,
  });

  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<GeneratedReportResult | null>(null);
  const [lastGedcomStatus, setLastGedcomStatus] = useState<{
    filename: string;
    sizeBytes: number;
  } | null>(null);

  const activeMeta = useMemo(
    () => REPORT_CATALOG.find((r) => r.id === reportType) || REPORT_CATALOG[0],
    [reportType]
  );

  // Sync focus person default when people list updates
  useEffect(() => {
    if (dataset.people.length === 0) return;
    if (!focusPersonId || !dataset.people.some((p) => p.id === focusPersonId)) {
      setFocusPersonId(initialFocusPersonId || dataset.people[0].id);
    }
  }, [dataset.people, focusPersonId, initialFocusPersonId]);

  const sortedPeople = useMemo(() => {
    return [...dataset.people].sort((a, b) =>
      `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`)
    );
  }, [dataset.people]);

  const filteredPeoplePicker = useMemo(() => {
    const q = personSearch.trim().toLowerCase();
    if (!q) return sortedPeople;
    return sortedPeople.filter((p) =>
      `${p.firstName} ${p.lastName} ${p.maidenName || ''} ${p.birthDate || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [sortedPeople, personSearch]);

  const focusMarriages = useMemo(() => {
    if (!focusPersonId) return [];
    return dataset.marriages.filter(
      (m) => m.spouseAId === focusPersonId || m.spouseBId === focusPersonId
    );
  }, [dataset.marriages, focusPersonId]);

  // Reset selected marriage when focus person changes
  useEffect(() => {
    setSelectedMarriageId(focusMarriages[0]?.id || '');
  }, [focusPersonId, focusMarriages]);

  const previewDataset = useMemo(() => {
    try {
      return selectReportDataset(dataset, {
        reportType,
        customTitle,
        focusPersonId,
        selectedMarriageId,
        memberSelectionMode,
        selectedPersonIds,
        privacyMode,
        includes,
        currentUserId,
        canEdit,
        isOwner,
      });
    } catch {
      return null;
    }
  }, [
    dataset,
    reportType,
    customTitle,
    focusPersonId,
    selectedMarriageId,
    memberSelectionMode,
    selectedPersonIds,
    privacyMode,
    includes,
    currentUserId,
    canEdit,
    isOwner,
  ]);

  const defaultPlaceholderTitle = `${dataset.tree.title} — ${activeMeta.label}`;

  const toggleCustomPerson = (id: string) => {
    setSelectedPersonIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectReportType = (nextType: ReportType) => {
    setReportType(nextType);
    setErrorMsg(null);
    // Keep member scope intuitive when switching between individual/group and tree-wide reports
    if (nextType === 'individual_ancestor') {
      setMemberSelectionMode('all');
    }
  };

  const handleDownloadPdf = async () => {
    setErrorMsg(null);
    setGeneratingPdf(true);
    try {
      const result = await generateAndDownloadFamilyReportPdf(dataset, {
        reportType,
        customTitle: customTitle.trim() || defaultPlaceholderTitle,
        focusPersonId,
        selectedMarriageId,
        memberSelectionMode,
        selectedPersonIds,
        privacyMode,
        includes,
        currentUserId,
        canEdit,
        isOwner,
      });
      setLastResult(result);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate PDF report.');
    } finally {
      setGeneratingPdf(false);
    }
  };

  const handleDownloadGedcom = () => {
    if (!previewDataset) return;
    setErrorMsg(null);
    const effective = previewDataset.effectivePrivacyMode;
    const res = downloadGedcom(
      dataset.tree,
      dataset.people,
      dataset.marriages,
      dataset.citations,
      {
        maskLiving: effective === 'mask_living',
        excludeLiving: effective === 'exclude_living',
        selectedPersonIds: previewDataset.includedPeople.map((p) => p.id),
        filenamePrefix: customTitle.trim() || `${dataset.tree.title}-${activeMeta.shortLabel}`,
      }
    );
    setLastGedcomStatus(res);
  };

  const formatPersonOption = (id: string) => {
    const p = dataset.people.find((item) => item.id === id);
    if (!p) return 'Unknown relative';
    if (!canExportUnmasked && p.isLiving && privacyMode === 'mask_living') {
      const init = p.firstName.trim()[0]?.toUpperCase();
      return init ? `Living (${init}.)` : 'Living';
    }
    return `${p.firstName} ${p.lastName}${p.birthDate ? ` (${p.birthDate})` : ''}`.trim();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Professional Family History Reports Studio"
    >
      <div className="w-full max-w-5xl bg-white dark:bg-[#121821] sm:rounded-2xl rounded-t-2xl border border-zinc-200 dark:border-zinc-800 shadow-2xl max-h-[94vh] sm:max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3 shrink-0 bg-emerald-950/[0.03] dark:bg-emerald-950/20">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-emerald-900 dark:text-emerald-400">
              <BookOpen className="w-4 h-4 shrink-0" />
              <span className="text-[11px] font-semibold uppercase tracking-wider">
                Heritage Ledger · Archival Publishing Studio
              </span>
            </div>
            <h2 className="text-lg sm:text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 truncate mt-0.5">
              Professional Family History Reports
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reports studio"
            className="min-h-[42px] min-w-[42px] inline-flex items-center justify-center rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left Configuration Column */}
            <div className="lg:col-span-7 space-y-6">
              {/* Step 1: Report Type Catalog */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    1. Choose Report Format
                  </h3>
                  <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    9 archival templates
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {REPORT_CATALOG.map((item) => {
                    const selected = reportType === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectReportType(item.id)}
                        className={`min-h-[44px] text-left p-3 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                          selected
                            ? 'border-emerald-800 dark:border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30 ring-1 ring-emerald-800/30 dark:ring-emerald-500/30'
                            : 'border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 bg-white dark:bg-zinc-900/40'
                        }`}
                      >
                        <div
                          className={`p-2 rounded-lg shrink-0 mt-0.5 ${
                            selected
                              ? 'bg-emerald-900 text-white dark:bg-emerald-600'
                              : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                          }`}
                        >
                          {REPORT_ICONS[item.id]}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                              {item.label}
                            </p>
                          </div>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                            {item.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Step 2: Report Title & Focus Subject */}
              <section className="space-y-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  2. Report Title &amp; Focus Relative
                </h3>

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                    Custom Report Title
                  </label>
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder={defaultPlaceholderTitle}
                    className="w-full min-h-[42px] px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                  />
                </div>

                {(activeMeta.needsFocusPerson ||
                  activeMeta.hasDiagram ||
                  memberSelectionMode === 'focus_ancestors' ||
                  memberSelectionMode === 'focus_descendants' ||
                  memberSelectionMode === 'immediate_family') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                        Focus Relative {activeMeta.needsFocusPerson ? '(Required)' : '(For Diagrams)'}
                      </label>
                      <select
                        value={focusPersonId}
                        onChange={(e) => setFocusPersonId(e.target.value)}
                        className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
                      >
                        {sortedPeople.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.firstName} {p.lastName}
                            {p.birthDate ? ` (${p.birthDate})` : ''}
                            {p.isLiving ? ' · Living' : ''}
                          </option>
                        ))}
                      </select>
                    </div>

                    {reportType === 'family_group' && (
                      <div>
                        <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                          Couple / Marriage Union
                        </label>
                        <select
                          value={selectedMarriageId}
                          onChange={(e) => setSelectedMarriageId(e.target.value)}
                          disabled={focusMarriages.length === 0}
                          className="w-full min-h-[42px] px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 disabled:opacity-60"
                        >
                          {focusMarriages.length === 0 ? (
                            <option value="">No recorded marriage (single parent / unlinked)</option>
                          ) : (
                            focusMarriages.map((m) => {
                              const otherId =
                                m.spouseAId === focusPersonId ? m.spouseBId : m.spouseAId;
                              return (
                                <option key={m.id} value={m.id}>
                                  {formatPersonOption(otherId)} ({m.status})
                                </option>
                              );
                            })
                          )}
                        </select>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Step 3: Family Members Selection */}
              <section className="space-y-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    3. Family Members Included
                  </h3>
                  <span className="text-[11px] font-mono text-emerald-800 dark:text-emerald-400">
                    {previewDataset?.includedPeople.length ?? 0} selected
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(
                    [
                      { id: 'all', label: 'All Members' },
                      { id: 'focus_ancestors', label: 'Ancestors' },
                      { id: 'focus_descendants', label: 'Descendants' },
                      { id: 'immediate_family', label: 'Immediate' },
                      { id: 'custom', label: 'Pick Custom' },
                    ] as const
                  ).map((scope) => (
                    <button
                      key={scope.id}
                      type="button"
                      onClick={() => setMemberSelectionMode(scope.id)}
                      className={`min-h-[40px] px-2.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                        memberSelectionMode === scope.id
                          ? 'bg-emerald-900 text-white border-emerald-900 dark:bg-emerald-600 dark:border-emerald-600'
                          : 'border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                      }`}
                    >
                      {scope.label}
                    </button>
                  ))}
                </div>

                {memberSelectionMode === 'custom' && (
                  <div className="space-y-2.5 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px]">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={personSearch}
                          onChange={(e) => setPersonSearch(e.target.value)}
                          placeholder="Filter relatives by name or birth year..."
                          className="w-full min-h-[38px] pl-8 pr-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedPersonIds(dataset.people.map((p) => p.id))}
                        className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedPersonIds(
                            dataset.people.filter((p) => !p.isLiving).map((p) => p.id)
                          )
                        }
                        className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Deceased Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedPersonIds([])}
                        className="min-h-[38px] px-3 py-1.5 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="max-h-48 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                      {filteredPeoplePicker.map((p) => {
                        const checked = selectedPersonIds.includes(p.id);
                        return (
                          <label
                            key={p.id}
                            className={`min-h-[40px] flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                              checked
                                ? 'border-emerald-700/50 bg-emerald-50/60 dark:bg-emerald-950/25'
                                : 'border-zinc-200 dark:border-zinc-800'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCustomPerson(p.id)}
                              className="rounded accent-emerald-800 dark:accent-emerald-500"
                            />
                            <span className="truncate flex-1 font-medium text-zinc-900 dark:text-zinc-100">
                              {p.firstName} {p.lastName}
                            </span>
                            {p.isLiving && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                                Living
                              </span>
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              {/* Step 4: Records & Privacy Protection */}
              <section className="space-y-3 p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/30">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  4. Record Sections &amp; Privacy Protection
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(
                    [
                      { key: 'vitalsAndBio', label: 'Names, Vitals & Biographies' },
                      { key: 'marriages', label: 'Marriages & Union Dates' },
                      { key: 'diagrams', label: 'Family Tree Vector Diagrams' },
                      { key: 'timelineAndStories', label: 'Timelines & Chronicles' },
                      { key: 'photosAndDocuments', label: 'Authorized Photos & Heirlooms' },
                      { key: 'historicalRecords', label: 'Military, Burials, Voyages & Estates' },
                      { key: 'citations', label: 'Source Citations & References' },
                    ] as const
                  ).map((opt) => (
                    <label
                      key={opt.key}
                      className="min-h-[42px] flex items-center gap-2.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900/50"
                    >
                      <input
                        type="checkbox"
                        checked={includes[opt.key]}
                        onChange={(e) =>
                          setIncludes((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                        }
                        className="rounded accent-emerald-800 dark:accent-emerald-500"
                      />
                      <span className="text-zinc-800 dark:text-zinc-200 font-medium">
                        {opt.label}
                      </span>
                    </label>
                  ))}

                  <label
                    className={`min-h-[42px] flex items-center gap-2.5 px-3 py-2 rounded-lg border text-xs ${
                      canExportUnmasked && privacyMode === 'full'
                        ? 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20 cursor-pointer'
                        : 'border-zinc-200 dark:border-zinc-800 opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={!canExportUnmasked || privacyMode !== 'full'}
                      checked={
                        canExportUnmasked && privacyMode === 'full' && includes.privateHealthTraits
                      }
                      onChange={(e) =>
                        setIncludes((prev) => ({ ...prev, privateHealthTraits: e.target.checked }))
                      }
                      className="rounded accent-emerald-800 dark:accent-emerald-500"
                    />
                    <span className="text-zinc-800 dark:text-zinc-200 font-medium">
                      Private Health Traits (Full Archive Only)
                    </span>
                  </label>
                </div>

                {/* Privacy Mode Controls */}
                <div className="pt-2 space-y-2 border-t border-zinc-200 dark:border-zinc-800">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-400" />
                    Living-Person &amp; Private Record Protection
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setPrivacyMode('mask_living')}
                      className={`min-h-[44px] p-2.5 rounded-lg border text-left cursor-pointer ${
                        privacyMode === 'mask_living'
                          ? 'border-emerald-800 dark:border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'border-zinc-200 dark:border-zinc-700'
                      }`}
                    >
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Mask Living (Default)
                      </p>
                      <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Redacts living names, dates, photos &amp; sources
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPrivacyMode('exclude_living')}
                      className={`min-h-[44px] p-2.5 rounded-lg border text-left cursor-pointer ${
                        privacyMode === 'exclude_living'
                          ? 'border-emerald-800 dark:border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'border-zinc-200 dark:border-zinc-700'
                      }`}
                    >
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Exclude Living
                      </p>
                      <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        Omits living relatives &amp; living-linked files
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={!canExportUnmasked}
                      onClick={() => canExportUnmasked && setPrivacyMode('full')}
                      className={`min-h-[44px] p-2.5 rounded-lg border text-left ${
                        !canExportUnmasked
                          ? 'border-zinc-200 dark:border-zinc-800 opacity-50 cursor-not-allowed'
                          : privacyMode === 'full'
                          ? 'border-amber-600 dark:border-amber-500 bg-amber-50/70 dark:bg-amber-950/30 cursor-pointer'
                          : 'border-zinc-200 dark:border-zinc-700 cursor-pointer'
                      }`}
                    >
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Full Authorized
                      </p>
                      <p className="text-[10.5px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                        {canExportUnmasked
                          ? 'Includes all authorized family records'
                          : 'Requires Editor/Owner access'}
                      </p>
                    </button>
                  </div>
                </div>
              </section>
            </div>

            {/* Right Column: Live Factual Database Summary & Download Console */}
            <div className="lg:col-span-5">
              <div className="lg:sticky lg:top-0 space-y-4 p-4 sm:p-5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-[#0D1117]">
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
                    Real Database Preview
                  </span>
                  <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                    {activeMeta.label}
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    Only documented database entries you are authorized to access are included.
                    Unrecorded fields stay blank—no facts are ever invented.
                  </p>
                </div>

                {previewDataset && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                      <p className="text-[10.5px] text-zinc-500">Relatives</p>
                      <p className="text-sm font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {previewDataset.includedPeople.length}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                      <p className="text-[10.5px] text-zinc-500">Marriages</p>
                      <p className="text-sm font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {previewDataset.includedMarriages.length}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                      <p className="text-[10.5px] text-zinc-500">Photos &amp; Heirlooms</p>
                      <p className="text-sm font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {previewDataset.includedPhotos.length + previewDataset.includedHeirlooms.length}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                      <p className="text-[10.5px] text-zinc-500">Source Citations</p>
                      <p className="text-sm font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {previewDataset.includedCitations.length}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-lg bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 col-span-2 flex items-center justify-between">
                      <span className="text-[11px] text-zinc-500">
                        Historical Records (Military, Burials, Voyages, Clippings, Estates)
                      </span>
                      <span className="text-sm font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {previewDataset.includedMilitary.length +
                          previewDataset.includedBurials.length +
                          previewDataset.includedVoyages.length +
                          previewDataset.includedResidences.length +
                          previewDataset.includedEstates.length +
                          previewDataset.includedClippings.length +
                          previewDataset.includedMilestones.length +
                          previewDataset.includedInterviews.length}
                      </span>
                    </div>
                  </div>
                )}

                {previewDataset && previewDataset.withheldLivingCount > 0 && (
                  <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 text-[11px] text-emerald-900 dark:text-emerald-200">
                    Privacy active:{' '}
                    <strong>{previewDataset.withheldLivingCount}</strong> living relative
                    {previewDataset.withheldLivingCount === 1 ? '' : 's'} and linked private photos/citations are{' '}
                    {previewDataset.effectivePrivacyMode === 'exclude_living'
                      ? 'completely omitted'
                      : 'redacted'}.
                  </div>
                )}

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                    {errorMsg}
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  <button
                    type="button"
                    disabled={generatingPdf || !previewDataset || previewDataset.includedPeople.length === 0}
                    onClick={() => void handleDownloadPdf()}
                    className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-emerald-900 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer transition-colors"
                  >
                    {generatingPdf ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Compiling Archival PDF...
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        Download PDF Report
                      </>
                    )}
                  </button>

                  {activeMeta.supportsGedcom && (
                    <button
                      type="button"
                      disabled={!previewDataset || previewDataset.includedPeople.length === 0}
                      onClick={handleDownloadGedcom}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-900 dark:text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                      Download Scoped GEDCOM 5.5.1 (.ged)
                    </button>
                  )}
                </div>

                {lastResult && (
                  <div className="p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-2">
                    <div className="flex items-start gap-2 text-xs text-emerald-950 dark:text-emerald-100">
                      <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <p className="font-semibold">PDF Generated &amp; Download Triggered</p>
                        <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80 break-all">
                          {lastResult.filename} · {lastResult.pageCount} page
                          {lastResult.pageCount === 1 ? '' : 's'} ·{' '}
                          {Math.max(1, Math.round(lastResult.sizeBytes / 1024))} KB
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => triggerAndroidSafeDownload(lastResult.blob, lastResult.filename)}
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-emerald-300 dark:border-emerald-700 text-xs font-medium text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/50 cursor-pointer"
                    >
                      Tap to Save PDF Again
                    </button>
                  </div>
                )}

                {lastGedcomStatus && (
                  <div className="p-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[11px] text-zinc-600 dark:text-zinc-300 flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span className="truncate">
                      GEDCOM saved: {lastGedcomStatus.filename} (
                      {Math.max(1, Math.round(lastGedcomStatus.sizeBytes / 1024))} KB)
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
