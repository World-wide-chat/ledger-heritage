import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  CheckCircle2,
  Compass,
  ExternalLink,
  Globe,
  KeyRound,
  Landmark,
  Languages,
  Loader2,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { isSafeHttpUrl } from '../lib/deepSearch';
import {
  apiFetchJson,
  CALENDAR_SYSTEM_OPTIONS,
  calendarSystemLabel,
  INSTITUTION_TYPE_OPTIONS,
  institutionTypeLabel,
  WORLD_REGIONS_META,
  WORLDWIDE_SOURCE_CATEGORIES,
  worldwideCategoryLabel,
  type CalendarSystemId,
  type InstitutionType,
  type InternationalCatalogEntry,
  type InternationalOverviewData,
  type WorldRegionId,
} from '../lib/historicalDbClient';

interface InternationalGenealogyHubProps {
  isAdmin: boolean;
  configured: boolean;
  schemaReady: boolean;
  onSearchCountryOrRegion: (opts: {
    worldRegion?: WorldRegionId;
    country?: string;
    historicalJurisdiction?: string;
    q?: string;
  }) => void;
  onBannerError: (msg: string | null) => void;
  onBannerNotice: (msg: string | null) => void;
}

interface NormalizePreviewResult {
  name: {
    originalName: string | null;
    normalizedName: string | null;
    variants: string[];
  };
  date: {
    originalDateText: string | null;
    calendarSystem: CalendarSystemId;
    eventYear: number | null;
    yearStart: number | null;
    yearEnd: number | null;
    note: string | null;
  };
  location: {
    worldRegion: WorldRegionId | null;
    modernCountry: string | null;
    historicalJurisdiction: string | null;
    locationVariants: string[];
  };
}

export const InternationalGenealogyHub: React.FC<InternationalGenealogyHubProps> = ({
  isAdmin,
  configured,
  schemaReady,
  onSearchCountryOrRegion,
  onBannerError,
  onBannerNotice,
}) => {
  const [overview, setOverview] = useState<InternationalOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRegionId, setSelectedRegionId] = useState<WorldRegionId>('europe');
  const [catalogRegionFilter, setCatalogRegionFilter] = useState<'all' | WorldRegionId>('all');
  const [catalogInstitutionFilter, setCatalogInstitutionFilter] = useState<'all' | InstitutionType>('all');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Connection Testing & Custom Source Removal
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [deletingKey, setDeletingKey] = useState<string | null>(null);

  // Admin Add New Source Modal State
  const [showAddSource, setShowAddSource] = useState(false);
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newWorldRegion, setNewWorldRegion] = useState<WorldRegionId>('europe');
  const [newCountry, setNewCountry] = useState('');
  const [newInstitutionType, setNewInstitutionType] = useState<InstitutionType>('national_archive');
  const [newAccessMethod, setNewAccessMethod] = useState<'open_dataset' | 'public_api' | 'government_api' | 'bulk_download'>('open_dataset');
  const [newBaseUrl, setNewBaseUrl] = useState('');
  const [newDocUrl, setNewDocUrl] = useState('');
  const [newAuthEnvVar, setNewAuthEnvVar] = useState('');
  const [newLanguages, setNewLanguages] = useState('');
  const [newTerritories, setNewTerritories] = useState('');
  const [newCalendars, setNewCalendars] = useState<CalendarSystemId[]>(['gregorian']);
  const [newCategories, setNewCategories] = useState<string[]>(['international_archives']);
  const [newTerms, setNewTerms] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [newConnectionNotes, setNewConnectionNotes] = useState('');
  const [submittingSource, setSubmittingSource] = useState(false);

  // Interactive Name / Calendar / Boundary Helper
  const [sampleName, setSampleName] = useState('Łukasz Müller');
  const [sampleDate, setSampleDate] = useState('12 Feb 1731/32');
  const [sampleCal, setSampleCal] = useState<CalendarSystemId>('julian_os');
  const [samplePlace, setSamplePlace] = useState('Danzig, Prussia');
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<NormalizePreviewResult | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetchJson<InternationalOverviewData>('/api/historical-db/international/overview');
      setOverview(data);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to load International Genealogy Directory.');
    } finally {
      setLoading(false);
    }
  }, [onBannerError]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const activeRegion = useMemo(
    () => overview?.regions.find((r) => r.id === selectedRegionId) || overview?.regions[0] || null,
    [overview, selectedRegionId]
  );

  const filteredCatalog = useMemo(() => {
    const list = overview?.catalog || [];
    const q = catalogSearch.trim().toLowerCase();
    return list.filter((item) => {
      if (catalogRegionFilter !== 'all' && item.worldRegion !== catalogRegionFilter) return false;
      if (catalogInstitutionFilter !== 'all' && item.institutionType !== catalogInstitutionFilter) return false;
      if (q) {
        const hay = [
          item.displayName,
          item.country,
          item.regionLabel,
          item.notes,
          item.termsAndLicensing,
          ...item.languages,
          ...item.historicalTerritories,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalogInstitutionFilter, catalogRegionFilter, catalogSearch, overview?.catalog]);

  const handleRunNormalizePreview = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setPreviewing(true);
    try {
      const res = await apiFetchJson<NormalizePreviewResult>('/api/historical-db/international/normalize-preview', {
        method: 'POST',
        body: JSON.stringify({
          fullName: sampleName,
          dateText: sampleDate,
          calendarSystem: sampleCal,
          locationText: samplePlace,
        }),
      });
      setPreviewResult(res);
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Normalization check failed.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleTestSource = async (src: InternationalCatalogEntry) => {
    if (!isAdmin) return;
    setTestingKey(src.providerKey);
    try {
      const res = await apiFetchJson<{ ok: boolean; message: string }>(
        `/api/historical-db/sources/${encodeURIComponent(src.providerKey)}/test`,
        { method: 'POST' }
      );
      setTestResults((p) => ({ ...p, [src.providerKey]: { ok: res.ok, msg: res.message } }));
      await loadOverview();
    } catch (err) {
      setTestResults((p) => ({
        ...p,
        [src.providerKey]: { ok: false, msg: err instanceof Error ? err.message : 'Endpoint check failed.' },
      }));
    } finally {
      setTestingKey(null);
    }
  };

  const handleCreateCustomSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || submittingSource) return;
    setSubmittingSource(true);
    onBannerError(null);
    onBannerNotice(null);
    try {
      await apiFetchJson('/api/historical-db/sources', {
        method: 'POST',
        body: JSON.stringify({
          displayName: newDisplayName.trim(),
          worldRegion: newWorldRegion,
          country: newCountry.trim(),
          institutionType: newInstitutionType,
          accessMethod: newAccessMethod,
          baseUrl: newBaseUrl.trim(),
          documentationUrl: newDocUrl.trim() || newBaseUrl.trim(),
          authEnvVar: newAuthEnvVar.trim() || undefined,
          languages: newLanguages
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          historicalTerritories: newTerritories
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          calendarSystems: newCalendars,
          recordCategories: newCategories,
          termsAndLicensing: newTerms.trim() || 'Public / Authorized Archive Terms',
          notes: newNotes.trim(),
          connectionNotes: newConnectionNotes.trim() || undefined,
        }),
      });
      setShowAddSource(false);
      setNewDisplayName('');
      setNewCountry('');
      setNewBaseUrl('');
      setNewDocUrl('');
      setNewAuthEnvVar('');
      setNewLanguages('');
      setNewTerritories('');
      setNewTerms('');
      setNewNotes('');
      setNewConnectionNotes('');
      onBannerNotice('Added new international archive source to the catalog.');
      await loadOverview();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Failed to add source.');
    } finally {
      setSubmittingSource(false);
    }
  };

  const handleDeleteCustomSource = async (src: InternationalCatalogEntry) => {
    if (!isAdmin || !src.isCustom) return;
    setDeletingKey(src.providerKey);
    onBannerError(null);
    try {
      await apiFetchJson(`/api/historical-db/sources/${encodeURIComponent(src.providerKey)}`, {
        method: 'DELETE',
      });
      onBannerNotice(`Removed custom source "${src.displayName}".`);
      await loadOverview();
    } catch (err) {
      onBannerError(err instanceof Error ? err.message : 'Unable to remove source.');
    } finally {
      setDeletingKey(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-10 flex items-center justify-center gap-2 text-sm text-zinc-500">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading Worldwide 10-Region Genealogy Catalog...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Banner & Honesty Transparency */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-lg sm:text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Globe className="w-5 h-5 text-emerald-800 dark:text-emerald-400 shrink-0" />
              International Genealogy Regions & Global Archive Catalog
            </h3>
            <p className="text-xs text-zinc-600 dark:text-zinc-400 max-w-3xl">
              Organized across all 10 world regions with local name-script preservation, multi-calendar date conversion (Gregorian, Julian Old Style, French Republican, Hebrew, Hijri, Japanese Imperial), and historical boundary cross-referencing. Regions with <span className="font-mono font-medium">0</span> imported records accurately show archive catalog links only until records are imported.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh Counts
            </button>
            {isAdmin && configured && schemaReady && (
              <button
                type="button"
                onClick={() => {
                  setNewWorldRegion(selectedRegionId);
                  setShowAddSource(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add International Source
              </button>
            )}
          </div>
        </div>

        {/* Truthful Database Coverage Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">World Regions Supported</p>
            <p className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {overview?.regions.length || 10}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Cataloged Global Archives</p>
            <p className="text-lg font-semibold tabular-nums text-emerald-800 dark:text-emerald-400">
              {overview?.catalog.length || 0}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Countries with Real Records</p>
            <p className="text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
              {(overview?.regions || []).reduce((acc, r) => acc + r.coveredCountriesCount, 0) +
                (overview?.additionalImportedCountries.length || 0)}
            </p>
          </div>
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3">
            <p className="text-[11px] text-zinc-500">Indexed Worldwide Records</p>
            <p className="text-lg font-semibold tabular-nums font-mono text-zinc-900 dark:text-zinc-100">
              {(overview?.totalIndexedRecords || 0).toLocaleString()}
            </p>
          </div>
        </div>
      </div>

      {/* Section 1: 10 World Regions Matrix */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {(overview?.regions || []).map((reg) => {
          const isSelected = reg.id === selectedRegionId;
          return (
            <button
              key={reg.id}
              type="button"
              onClick={() => {
                setSelectedRegionId(reg.id);
                setCatalogRegionFilter(reg.id);
              }}
              className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer space-y-1.5 ${
                isSelected
                  ? 'border-emerald-700 bg-emerald-50/60 dark:border-emerald-500 dark:bg-emerald-950/30'
                  : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-zinc-300 dark:hover:border-zinc-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-serif font-medium text-zinc-900 dark:text-zinc-100 leading-snug">
                  {reg.label}
                </span>
                <span
                  className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                    reg.covered
                      ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-300'
                      : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                  }`}
                >
                  {reg.actualRecordCount}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {reg.catalogSourceCount} catalog archive{reg.catalogSourceCount === 1 ? '' : 's'}
                {reg.covered
                  ? ` · ${reg.coveredCountriesCount} covered countr${reg.coveredCountriesCount === 1 ? 'y' : 'ies'}`
                  : ' · 0 imported records'}
              </p>
            </button>
          );
        })}
      </div>

      {/* Selected Region Detail: Countries, Historical Boundaries, Languages, Calendars */}
      {activeRegion && (
        <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="text-base sm:text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  {activeRegion.label}
                </h4>
                <span
                  className={`px-2 py-0.5 text-[10px] font-medium rounded uppercase tracking-wide ${
                    activeRegion.covered
                      ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300'
                      : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300'
                  }`}
                >
                  {activeRegion.covered
                    ? `${activeRegion.actualRecordCount} Imported Record${activeRegion.actualRecordCount === 1 ? '' : 's'}`
                    : 'Archive Catalog Only — 0 Records Imported'}
                </span>
              </div>
              <p className="text-xs text-zinc-600 dark:text-zinc-400">{activeRegion.description}</p>
            </div>
            {activeRegion.covered && (
              <button
                type="button"
                onClick={() => onSearchCountryOrRegion({ worldRegion: activeRegion.id })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer shrink-0"
              >
                <Search className="w-3.5 h-3.5" />
                Search {activeRegion.shortLabel} Records
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
            {/* Countries & Live Counts */}
            <div className="lg:col-span-2 space-y-2">
              <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" />
                Countries & Territories (Actual PostgreSQL Coverage)
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 max-h-56 overflow-y-auto pr-1">
                {activeRegion.countries.map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() =>
                      onSearchCountryOrRegion({
                        worldRegion: activeRegion.id,
                        country: c.name,
                      })
                    }
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                      c.covered
                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 text-zinc-900 dark:text-zinc-100 hover:bg-emerald-100/60'
                        : 'border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-900/30 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                    }`}
                    title={
                      c.covered
                        ? `Search ${c.actualRecordCount} imported records in ${c.name}`
                        : `${c.name}: 0 imported records in database yet`
                    }
                  >
                    <span className="truncate">{c.name}</span>
                    <span className="font-mono text-[11px] shrink-0">
                      {c.covered ? c.actualRecordCount : '0'}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Historical Boundaries, Languages & Calendars */}
            <div className="space-y-3">
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Compass className="w-3.5 h-3.5" />
                  Historical Boundaries & Former States
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {activeRegion.historicalTerritories.map((territory) => (
                    <button
                      key={territory}
                      type="button"
                      onClick={() =>
                        onSearchCountryOrRegion({
                          worldRegion: activeRegion.id,
                          historicalJurisdiction: territory,
                        })
                      }
                      className="px-2 py-0.5 text-[11px] rounded border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 hover:border-emerald-700 cursor-pointer"
                      title={`Search records linked to historical jurisdiction "${territory}"`}
                    >
                      {territory}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Languages className="w-3.5 h-3.5" />
                  Archival Languages
                </p>
                <p className="text-zinc-700 dark:text-zinc-300">{activeRegion.languages.join(', ')}</p>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  Supported Historical Calendars
                </p>
                <p className="text-zinc-700 dark:text-zinc-300">
                  {activeRegion.calendars.map((c) => calendarSystemLabel(c)).join(' · ')}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Section 2: Name Script, Calendar & Historical Boundary Converter */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-3">
        <div>
          <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Languages className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
            Original Name, Multi-Calendar & Historical Border Normalizer
          </h4>
          <p className="text-xs text-zinc-500 mt-0.5">
            Verifies how Heritage Ledger preserves original scripts/spellings while indexing normalized variants, converting Julian Old Style, French Republican, Hebrew, Hijri, and Japanese Era dates, and cross-linking former borders to modern countries.
          </p>
        </div>

        <form onSubmit={(e) => void handleRunNormalizePreview(e)} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <input
            type="text"
            value={sampleName}
            onChange={(e) => setSampleName(e.target.value)}
            placeholder="Original name (e.g. Łukasz Müller, Иванов)"
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          />
          <input
            type="text"
            value={sampleDate}
            onChange={(e) => setSampleDate(e.target.value)}
            placeholder="Date (12 Feb 1731/32, An III, Meiji 22, 1310 AH)"
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          />
          <select
            value={sampleCal}
            onChange={(e) => setSampleCal(e.target.value as CalendarSystemId)}
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          >
            {CALENDAR_SYSTEM_OPTIONS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={samplePlace}
            onChange={(e) => setSamplePlace(e.target.value)}
            placeholder="Historical place (e.g. Danzig, Prussia)"
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
          />
          <button
            type="submit"
            disabled={previewing}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
          >
            {previewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Compass className="w-3.5 h-3.5" />}
            Test & Cross-Reference
          </button>
        </form>

        {previewResult && (
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/40 p-3.5 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-zinc-500">Preserved Name & Variants</p>
              <p className="text-zinc-900 dark:text-zinc-100">
                Original: <span className="font-medium">{previewResult.name.originalName || '—'}</span>
              </p>
              <p className="text-zinc-700 dark:text-zinc-300 font-mono">
                Normalized: {previewResult.name.normalizedName || '—'}
              </p>
              <p className="text-[11px] text-zinc-500">
                Indexed Tokens: {previewResult.name.variants.join(', ')}
              </p>
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-zinc-500">Normalized Calendar Span</p>
              <p className="text-zinc-900 dark:text-zinc-100">
                Original Date: <span className="font-mono">{previewResult.date.originalDateText || '—'}</span>
              </p>
              <p className="text-zinc-700 dark:text-zinc-300">
                Gregorian Year Range:{' '}
                <span className="font-mono font-semibold">
                  {previewResult.date.yearStart
                    ? previewResult.date.yearEnd && previewResult.date.yearEnd !== previewResult.date.yearStart
                      ? `${previewResult.date.yearStart}–${previewResult.date.yearEnd}`
                      : previewResult.date.yearStart
                    : '—'}
                </span>
              </p>
              {previewResult.date.note && <p className="text-[11px] text-emerald-800 dark:text-emerald-400">{previewResult.date.note}</p>}
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-zinc-500">Historical Boundary Resolution</p>
              <p className="text-zinc-900 dark:text-zinc-100">
                Historical Jurisdiction: <span className="font-medium">{previewResult.location.historicalJurisdiction || '—'}</span>
              </p>
              <p className="text-zinc-700 dark:text-zinc-300">
                Cross-Linked Places: {previewResult.location.locationVariants.join(', ') || '—'}
              </p>
              {(previewResult.location.worldRegion || previewResult.location.historicalJurisdiction) && (
                <button
                  type="button"
                  onClick={() =>
                    onSearchCountryOrRegion({
                      worldRegion: previewResult.location.worldRegion || undefined,
                      historicalJurisdiction: previewResult.location.historicalJurisdiction || undefined,
                      q: previewResult.name.normalizedName || undefined,
                    })
                  }
                  className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline font-medium pt-0.5 cursor-pointer"
                >
                  Search Matching Records
                  <Search className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Section 3: Worldwide Source Catalog by Region, Country & Institution Type */}
      <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl bg-white dark:bg-[#121821] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              <Landmark className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
              Country & Regional Source Catalog ({filteredCatalog.length})
            </h4>
            <p className="text-xs text-zinc-500">
              Government archives, national archives, public libraries, historical societies, and authorized open collections.
            </p>
          </div>
          {isAdmin && configured && schemaReady && (
            <button
              type="button"
              onClick={() => {
                setNewWorldRegion(catalogRegionFilter === 'all' ? selectedRegionId : catalogRegionFilter);
                setShowAddSource(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-700 text-emerald-900 dark:text-emerald-300 dark:border-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Source & Connection Info
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.target.value)}
              placeholder="Filter archive, country, language, empire..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
            />
          </div>
          <select
            value={catalogRegionFilter}
            onChange={(e) => setCatalogRegionFilter(e.target.value as 'all' | WorldRegionId)}
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All 10 world regions</option>
            {WORLD_REGIONS_META.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <select
            value={catalogInstitutionFilter}
            onChange={(e) => setCatalogInstitutionFilter(e.target.value as 'all' | InstitutionType)}
            className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
          >
            <option value="all">All archive & institution types</option>
            {INSTITUTION_TYPE_OPTIONS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filteredCatalog.map((src) => {
            const tr = testResults[src.providerKey];
            return (
              <div
                key={src.providerKey}
                className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 flex flex-col justify-between gap-3 bg-zinc-50/40 dark:bg-zinc-900/20"
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h5 className="text-sm sm:text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                        {src.displayName}
                      </h5>
                      <p className="text-[11px] text-zinc-500">
                        {src.country} · {src.regionLabel} · {institutionTypeLabel(src.institutionType)}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {src.isCustom && (
                        <span className="px-2 py-0.5 text-[10px] font-medium rounded bg-indigo-100 text-indigo-900 dark:bg-indigo-900/40 dark:text-indigo-300 uppercase">
                          Admin Added
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 text-[10px] font-medium rounded uppercase ${
                          src.connectionStatus === 'connected'
                            ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-300'
                            : src.connectionStatus === 'disabled'
                              ? 'bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300'
                              : 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-300'
                        }`}
                      >
                        {src.connectionStatus === 'connected'
                          ? src.supportsLiveConnector
                            ? 'Live API Sync'
                            : 'Catalog Ready'
                          : src.connectionStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>

                  {src.notes && (
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">{src.notes}</p>
                  )}

                  <div className="flex flex-wrap gap-1">
                    {src.recordCategories.slice(0, 5).map((cat) => (
                      <span
                        key={cat}
                        className="px-2 py-0.5 text-[10px] rounded bg-white dark:bg-[#121821] border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300"
                      >
                        {worldwideCategoryLabel(cat)}
                      </span>
                    ))}
                  </div>

                  <div className="rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-[#121821] p-2.5 space-y-1 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="text-zinc-500">Imported Records in DB:</span>{' '}
                        <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {src.recordsImported}
                        </span>
                      </span>
                      <span className="text-zinc-500">
                        Languages: {src.languages.join(', ')}
                      </span>
                    </div>
                    {src.historicalTerritories.length > 0 && (
                      <p className="text-zinc-600 dark:text-zinc-400">
                        <strong>Historical Boundaries:</strong> {src.historicalTerritories.join(', ')}
                      </p>
                    )}
                    <p className="text-zinc-600 dark:text-zinc-400">
                      <ShieldCheck className="w-3 h-3 inline mr-1 text-emerald-700 dark:text-emerald-400" />
                      {src.termsAndLicensing}
                    </p>
                    {src.authEnvVar && (
                      <p className={src.hasApiKey ? 'text-emerald-800 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'}>
                        <KeyRound className="w-3 h-3 inline mr-1" />
                        Server Secret: <code className="font-mono">{src.authEnvVar}</code>{' '}
                        {src.hasApiKey ? '(Configured)' : '(Missing in Settings > Secrets)'}
                      </p>
                    )}
                    {src.connectionNotes && (
                      <p className="text-zinc-500">Connection Note: {src.connectionNotes}</p>
                    )}
                  </div>

                  {tr && (
                    <p
                      className={`text-[11px] flex items-center gap-1.5 ${
                        tr.ok ? 'text-emerald-800 dark:text-emerald-400' : 'text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {tr.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                      {tr.msg}
                    </p>
                  )}
                </div>

                <div className="pt-2 border-t border-zinc-200/70 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-xs">
                  {src.recordsImported > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onSearchCountryOrRegion({
                          worldRegion: src.worldRegion,
                          country: src.country,
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer"
                    >
                      <Search className="w-3 h-3" />
                      Search Records
                    </button>
                  )}
                  {isAdmin && configured && schemaReady && (
                    <button
                      type="button"
                      disabled={testingKey === src.providerKey}
                      onClick={() => void handleTestSource(src)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                    >
                      {testingKey === src.providerKey ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wifi className="w-3 h-3" />}
                      Test URL
                    </button>
                  )}
                  {isAdmin && src.isCustom && (
                    <button
                      type="button"
                      disabled={deletingKey === src.providerKey}
                      onClick={() => void handleDeleteCustomSource(src)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3 h-3" />
                      Remove
                    </button>
                  )}
                  {isSafeHttpUrl(src.documentationUrl || src.baseUrl) && (
                    <a
                      href={src.documentationUrl || src.baseUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-[11px] text-emerald-800 dark:text-emerald-400 hover:underline"
                    >
                      <BookOpen className="w-3 h-3" />
                      Archive Docs
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Modal: Administrator Add New International Source */}
      {showAddSource && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-2xl p-6 space-y-4 my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 border-b border-zinc-100 dark:border-zinc-800 pb-3">
              <div>
                <h4 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Add International Archive Source
                </h4>
                <p className="text-xs text-zinc-500 mt-0.5">
                  Register a government archive, national library, historical society, or authorized open collection. Secrets are referenced by server environment variable name only—never store raw keys here.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddSource(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateCustomSource(e)} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Archive / Source Name *</span>
                  <input
                    type="text"
                    required
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="e.g. Riksarkivet — Swedish National Archives"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">World Region (10 Regions) *</span>
                  <select
                    value={newWorldRegion}
                    onChange={(e) => setNewWorldRegion(e.target.value as WorldRegionId)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    {WORLD_REGIONS_META.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Country *</span>
                  <input
                    type="text"
                    required
                    value={newCountry}
                    onChange={(e) => setNewCountry(e.target.value)}
                    placeholder="e.g. Sweden"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Institution Type</span>
                  <select
                    value={newInstitutionType}
                    onChange={(e) => setNewInstitutionType(e.target.value as InstitutionType)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    {INSTITUTION_TYPE_OPTIONS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Base HTTPS API / Catalog URL *</span>
                  <input
                    type="url"
                    required
                    value={newBaseUrl}
                    onChange={(e) => setNewBaseUrl(e.target.value)}
                    placeholder="https://sok.riksarkivet.se/"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Documentation / Terms URL</span>
                  <input
                    type="url"
                    value={newDocUrl}
                    onChange={(e) => setNewDocUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Access Method</span>
                  <select
                    value={newAccessMethod}
                    onChange={(e) => setNewAccessMethod(e.target.value as typeof newAccessMethod)}
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  >
                    <option value="open_dataset">Open Historical Dataset</option>
                    <option value="government_api">Government Historical API</option>
                    <option value="public_api">Official Public API</option>
                    <option value="bulk_download">Authorized Bulk Download</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Server Secret Env Var Name (optional)</span>
                  <input
                    type="text"
                    value={newAuthEnvVar}
                    onChange={(e) => setNewAuthEnvVar(e.target.value)}
                    placeholder="e.g. RIKSARKIVET_API_KEY (name only)"
                    className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Languages (comma-separated)</span>
                  <input
                    type="text"
                    value={newLanguages}
                    onChange={(e) => setNewLanguages(e.target.value)}
                    placeholder="Swedish, Latin, Finnish"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Historical Territories (comma-separated)</span>
                  <input
                    type="text"
                    value={newTerritories}
                    onChange={(e) => setNewTerritories(e.target.value)}
                    placeholder="Swedish Empire, Pomerania"
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
              </div>

              <div className="space-y-1">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">Calendar Systems Supported</span>
                <div className="flex flex-wrap gap-2">
                  {CALENDAR_SYSTEM_OPTIONS.map((cal) => {
                    const checked = newCalendars.includes(cal.id);
                    return (
                      <label key={cal.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setNewCalendars((p) => Array.from(new Set([...p, cal.id])));
                            else setNewCalendars((p) => p.filter((x) => x !== cal.id));
                          }}
                        />
                        <span>{cal.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">Record Categories</span>
                <div className="flex flex-wrap gap-2 max-h-24 overflow-y-auto">
                  {WORLDWIDE_SOURCE_CATEGORIES.map((cat) => {
                    const checked = newCategories.includes(cat.id);
                    return (
                      <label key={cat.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setNewCategories((p) => Array.from(new Set([...p, cat.id])));
                            else setNewCategories((p) => p.filter((x) => x !== cat.id));
                          }}
                        />
                        <span>{cat.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <label className="block space-y-1">
                <span className="font-medium text-zinc-700 dark:text-zinc-300">Terms & Licensing</span>
                <input
                  type="text"
                  value={newTerms}
                  onChange={(e) => setNewTerms(e.target.value)}
                  placeholder="e.g. CC0 Open Government Archival Data"
                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Holdings Summary</span>
                  <textarea
                    rows={2}
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="Scope of census, parish books, emigration lists..."
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-medium text-zinc-700 dark:text-zinc-300">Connection / Endpoint Notes</span>
                  <textarea
                    rows={2}
                    value={newConnectionNotes}
                    onChange={(e) => setNewConnectionNotes(e.target.value)}
                    placeholder="OAI-PMH / REST endpoints, pagination notes, rate limits..."
                    className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddSource(false)}
                  className="px-4 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingSource}
                  className="inline-flex items-center gap-1.5 px-4 py-2 font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 cursor-pointer disabled:opacity-50"
                >
                  {submittingSource && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save International Source
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
