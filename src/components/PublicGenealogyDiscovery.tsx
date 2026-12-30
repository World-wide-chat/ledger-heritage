import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { isSafeHttpUrl } from '../lib/deepSearch';
import { applyPageSeo } from '../lib/seo';

export interface PublicDiscoveryRoute {
  view: 'landing' | 'collections' | 'collection_detail' | 'countries' | 'region_detail' | 'categories' | 'category_detail' | 'record_detail';
  id?: string;
}

interface PublicCategory {
  id: string;
  label: string;
  shortLabel: string;
  moduleType: string;
  description: string;
  count: number;
}

interface PublicRegion {
  id: string;
  label: string;
  description: string;
  countries: string[];
}

interface PublicCollectionSummary {
  id: string;
  title: string;
  description: string | null;
  category: string;
  sourceName: string | null;
  sourceUrl: string | null;
  repositoryName: string | null;
  repositoryCountry?: string | null;
  updatedAt?: string | null;
}

interface PublicRecord {
  id: string;
  collectionId: string | null;
  collectionTitle: string | null;
  repositoryName: string | null;
  moduleType: string;
  fullName: string;
  birthYear: number | null;
  birthPlace: string | null;
  deathYear: number | null;
  deathPlace: string | null;
  eventDate: string | null;
  eventYear: number | null;
  eventLocation: string | null;
  country: string | null;
  stateProvince: string | null;
  county: string | null;
  historicalJurisdiction: string | null;
  sourceTitle: string | null;
  sourceUrl: string | null;
  referenceCode: string | null;
  licenseNote: string | null;
  description: string | null;
  citation: string;
  updatedAt: string | null;
}

interface OverviewPayload {
  connected: boolean;
  totalPublicRecords: number;
  totalApprovedCollections: number;
  totalPublicRepositories: number;
  categories: PublicCategory[];
  regions: PublicRegion[];
  countries: Array<{ country: string; count: number }>;
  featuredCollections: PublicCollectionSummary[];
}

export function parsePublicDiscoveryPath(pathname: string): PublicDiscoveryRoute | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/discover') return { view: 'landing' };
  if (clean === '/discover/collections') return { view: 'collections' };
  if (clean.startsWith('/discover/collections/')) {
    return { view: 'collection_detail', id: decodeURIComponent(clean.slice('/discover/collections/'.length)) };
  }
  if (clean === '/discover/countries') return { view: 'countries' };
  if (clean.startsWith('/discover/regions/')) {
    return { view: 'region_detail', id: decodeURIComponent(clean.slice('/discover/regions/'.length)) };
  }
  if (clean === '/discover/categories') return { view: 'categories' };
  if (clean.startsWith('/discover/categories/')) {
    return { view: 'category_detail', id: decodeURIComponent(clean.slice('/discover/categories/'.length)) };
  }
  if (clean.startsWith('/discover/records/')) {
    return { view: 'record_detail', id: decodeURIComponent(clean.slice('/discover/records/'.length)) };
  }
  return null;
}

function buildPath(route: PublicDiscoveryRoute): string {
  switch (route.view) {
    case 'landing': return '/discover';
    case 'collections': return '/discover/collections';
    case 'collection_detail': return `/discover/collections/${encodeURIComponent(route.id || '')}`;
    case 'countries': return '/discover/countries';
    case 'region_detail': return `/discover/regions/${encodeURIComponent(route.id || '')}`;
    case 'categories': return '/discover/categories';
    case 'category_detail': return `/discover/categories/${encodeURIComponent(route.id || '')}`;
    case 'record_detail': return `/discover/records/${encodeURIComponent(route.id || '')}`;
  }
}

interface PublicGenealogyDiscoveryProps {
  route: PublicDiscoveryRoute;
  onNavigate: (next: PublicDiscoveryRoute) => void;
  onBackHome: () => void;
  onOpenWorkspaceArchives?: () => void;
  isSignedIn?: boolean;
}

export const PublicGenealogyDiscovery: React.FC<PublicGenealogyDiscoveryProps> = ({
  route,
  onNavigate,
  onBackHome,
  onOpenWorkspaceArchives,
  isSignedIn,
}) => {
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState('');
  const [searchCountry, setSearchCountry] = useState('');
  const [searchYearFrom, setSearchYearFrom] = useState('');
  const [searchYearTo, setSearchYearTo] = useState('');
  const [searchResults, setSearchResults] = useState<PublicRecord[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const [collectionsList, setCollectionsList] = useState<PublicCollectionSummary[]>([]);
  const [collectionDetail, setCollectionDetail] = useState<{
    collection: PublicCollectionSummary;
    totalPublicRecords: number;
    records: PublicRecord[];
  } | null>(null);
  const [recordDetail, setRecordDetail] = useState<PublicRecord | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Load overview once
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingOverview(true);
      try {
        const res = await fetch('/api/public/archive/overview');
        if (!res.ok) throw new Error('Unable to load public archive overview.');
        const data = (await res.json()) as OverviewPayload;
        if (!cancelled) setOverview(data);
      } catch {
        if (!cancelled) setOverview(null);
      } finally {
        if (!cancelled) setLoadingOverview(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const runPublicSearch = useCallback(async (opts?: { q?: string; category?: string; country?: string; region?: string; yearFrom?: string; yearTo?: string }) => {
    setSearching(true);
    setHasSearched(true);
    try {
      const params = new URLSearchParams();
      const q = opts?.q ?? searchQuery;
      const category = opts?.category ?? searchCategory;
      const country = opts?.country ?? searchCountry;
      const yearFrom = opts?.yearFrom ?? searchYearFrom;
      const yearTo = opts?.yearTo ?? searchYearTo;
      if (q.trim()) params.set('q', q.trim());
      if (category) params.set('category', category);
      if (country.trim()) params.set('country', country.trim());
      if (opts?.region) params.set('region', opts.region);
      if (yearFrom.trim()) params.set('yearFrom', yearFrom.trim());
      if (yearTo.trim()) params.set('yearTo', yearTo.trim());
      params.set('limit', '30');
      const res = await fetch(`/api/public/archive/search?${params.toString()}`);
      if (!res.ok) throw new Error('Search unavailable.');
      const data = (await res.json()) as { results: PublicRecord[]; total: number };
      setSearchResults(data.results || []);
      setSearchTotal(data.total || 0);
    } catch {
      setSearchResults([]);
      setSearchTotal(0);
    } finally {
      setSearching(false);
    }
  }, [searchCategory, searchCountry, searchQuery, searchYearFrom, searchYearTo]);

  // Load view-specific data
  useEffect(() => {
    let cancelled = false;
    setDetailError(null);
    setCollectionDetail(null);
    setRecordDetail(null);

    if (route.view === 'collections') {
      setDetailLoading(true);
      fetch('/api/public/archive/collections')
        .then((r) => r.json())
        .then((data) => { if (!cancelled) setCollectionsList(data.collections || []); })
        .catch(() => { if (!cancelled) setCollectionsList([]); })
        .finally(() => { if (!cancelled) setDetailLoading(false); });
    } else if (route.view === 'collection_detail' && route.id) {
      setDetailLoading(true);
      fetch(`/api/public/archive/collections/${encodeURIComponent(route.id)}`)
        .then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || 'Collection not found.');
          return body;
        })
        .then((data) => { if (!cancelled) setCollectionDetail(data); })
        .catch((err) => { if (!cancelled) setDetailError(err instanceof Error ? err.message : 'Unable to load collection.'); })
        .finally(() => { if (!cancelled) setDetailLoading(false); });
    } else if (route.view === 'record_detail' && route.id) {
      setDetailLoading(true);
      fetch(`/api/public/archive/records/${encodeURIComponent(route.id)}`)
        .then(async (r) => {
          const body = await r.json().catch(() => ({}));
          if (!r.ok) throw new Error(body.error || 'Record is unavailable or restricted from public viewing.');
          return body;
        })
        .then((data) => { if (!cancelled) setRecordDetail(data.record || null); })
        .catch((err) => { if (!cancelled) setDetailError(err instanceof Error ? err.message : 'Unable to load record.'); })
        .finally(() => { if (!cancelled) setDetailLoading(false); });
    } else if (route.view === 'category_detail' && route.id) {
      setSearchCategory(route.id);
      void runPublicSearch({ q: '', category: route.id, country: '' });
    } else if (route.view === 'region_detail' && route.id) {
      setSearchCategory('');
      void runPublicSearch({ q: '', category: '', region: route.id });
    }

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.view, route.id]);

  const activeCategory = useMemo(
    () => (route.view === 'category_detail' ? overview?.categories.find((c) => c.id === route.id) || null : null),
    [overview?.categories, route.id, route.view]
  );

  const activeRegion = useMemo(
    () => (route.view === 'region_detail' ? overview?.regions.find((r) => r.id === route.id) || null : null),
    [overview?.regions, route.id, route.view]
  );

  // SEO titles, descriptions, canonical URLs, robots directives, & Schema.org JSON-LD
  useEffect(() => {
    const canonicalPath = buildPath(route);
    if (route.view === 'landing') {
      applyPageSeo({
        title: 'Public Historical Record Collections — Heritage Ledger',
        description:
          'Browse approved public historical genealogy collections, country archive directories, and verified source citations on Heritage Ledger.',
        canonicalPath,
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'Heritage Ledger Public Historical Record Collections',
          description: 'Searchable directory of approved, non-living public historical records and global genealogy archives.',
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (route.view === 'collections') {
      applyPageSeo({
        title: 'Approved Historical Collections Directory — Heritage Ledger',
        description: 'Explore every approved public historical collection with repository attribution, licensing permissions, and citation guidance.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'collection_detail' && collectionDetail) {
      applyPageSeo({
        title: `${collectionDetail.collection.title} — Heritage Ledger`,
        description:
          collectionDetail.collection.description ||
          `Browse approved public historical records from ${collectionDetail.collection.title} with clear source citations.`,
        canonicalPath,
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'Dataset',
          name: collectionDetail.collection.title,
          description: collectionDetail.collection.description || 'Approved public historical record collection.',
          creator: collectionDetail.collection.repositoryName || collectionDetail.collection.sourceName || 'Heritage Ledger',
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (route.view === 'countries') {
      applyPageSeo({
        title: 'Countries & Regions Archive Directory — Heritage Ledger',
        description: 'Discover global genealogy archives organized across 10 world regions and countries with verified public holdings.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'region_detail' && activeRegion) {
      applyPageSeo({
        title: `${activeRegion.label} Genealogy Archives — Heritage Ledger`,
        description: activeRegion.description,
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'categories') {
      applyPageSeo({
        title: 'Historical Record Categories — Heritage Ledger',
        description: 'Browse census schedules, vital registrations, military rosters, immigration manifests, parish registers, and more.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'category_detail' && activeCategory) {
      applyPageSeo({
        title: `${activeCategory.label} — Heritage Ledger`,
        description: activeCategory.description,
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'record_detail' && recordDetail) {
      applyPageSeo({
        title: `${recordDetail.fullName} — Public Historical Record | Heritage Ledger`,
        description: `Public historical record description and source citation for ${recordDetail.fullName}${recordDetail.eventLocation ? ` (${recordDetail.eventLocation})` : ''}.`,
        canonicalPath,
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'ArchiveComponent',
          name: recordDetail.fullName,
          description: recordDetail.description || recordDetail.citation,
          holdingArchive: recordDetail.repositoryName || recordDetail.sourceTitle || 'Heritage Ledger Public Archive',
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (detailError) {
      // Restricted or missing pages must NOT be indexed
      applyPageSeo({
        title: 'Unavailable Record — Heritage Ledger',
        description: 'This record is restricted or unavailable for public viewing.',
        canonicalPath,
        indexable: false,
      });
    }
  }, [activeCategory, activeRegion, collectionDetail, detailError, recordDetail, route]);

  const handleCopyCitation = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="space-y-8 pb-12">
      {/* Top Breadcrumb Navigation */}
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800 pb-4 text-xs">
        <div className="flex flex-wrap items-center gap-2 text-zinc-600 dark:text-zinc-400">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1 hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Home
          </button>
          <span aria-hidden="true">/</span>
          <button
            type="button"
            onClick={() => onNavigate({ view: 'landing' })}
            className={`hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer ${route.view === 'landing' ? 'font-semibold text-zinc-900 dark:text-zinc-100' : ''}`}
          >
            Public Archives
          </button>
          {(route.view === 'collections' || route.view === 'collection_detail') && (
            <>
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => onNavigate({ view: 'collections' })} className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer">
                Collections
              </button>
            </>
          )}
          {(route.view === 'countries' || route.view === 'region_detail') && (
            <>
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => onNavigate({ view: 'countries' })} className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer">
                Countries &amp; Regions
              </button>
            </>
          )}
          {(route.view === 'categories' || route.view === 'category_detail') && (
            <>
              <span aria-hidden="true">/</span>
              <button type="button" onClick={() => onNavigate({ view: 'categories' })} className="hover:text-zinc-900 dark:hover:text-zinc-100 cursor-pointer">
                Categories
              </button>
            </>
          )}
          {route.view === 'record_detail' && recordDetail && (
            <>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate max-w-[200px]">
                {recordDetail.fullName}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => onNavigate({ view: 'collections' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
            Collections
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'countries' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
            Countries
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'categories' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
            Categories
          </button>
          {isSignedIn && onOpenWorkspaceArchives && (
            <button
              type="button"
              onClick={onOpenWorkspaceArchives}
              className="px-2.5 py-1 rounded border border-emerald-800/30 text-emerald-900 dark:border-emerald-500/40 dark:text-emerald-300 font-medium cursor-pointer"
            >
              Open Full Research Suite
            </button>
          )}
        </div>
      </nav>

      {/* Privacy & Public Indexing Guarantee Notice */}
      <div className="flex items-start gap-2.5 p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/50 dark:bg-emerald-950/20 text-xs text-emerald-950 dark:text-emerald-200">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-800 dark:text-emerald-400" />
        <p>
          <strong>Public-Access Guarantee:</strong> Only approved collections and non-living historical records cleared for public access appear here or in <a href="/sitemap.xml" className="underline">sitemap.xml</a>. Private family trees, member profiles, living individuals, and restricted documents are strictly excluded from public discovery and search engine indexing.
        </p>
      </div>

      {/* 1. PUBLIC LANDING PAGE (/discover) */}
      {route.view === 'landing' && (
        <div className="space-y-10">
          <section className="space-y-5 max-w-4xl">
            <p className="text-xs uppercase tracking-wider font-semibold text-emerald-900 dark:text-emerald-400">
              Open Historical Discovery
            </p>
            <h1 className="text-3xl sm:text-5xl font-serif font-medium tracking-tight text-zinc-900 dark:text-zinc-50 leading-tight">
              Public Historical Record Collections &amp; Global Archive Directories
            </h1>
            <p className="text-sm sm:text-base text-zinc-600 dark:text-zinc-400 max-w-2xl leading-relaxed">
              Search approved public genealogy collections, explore regional archive holdings around the world, and copy clear standardized source citations—built with living-person privacy by design.
            </p>

            {/* Mobile-Friendly Public Search Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runPublicSearch();
              }}
              aria-label="Search public historical records"
              className="p-3 sm:p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-sm space-y-3"
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search ancestor name"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search ancestor or historical record name..."
                    className="w-full pl-9 pr-3 py-2.5 text-sm rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c] focus:outline-none focus:ring-2 focus:ring-emerald-800/40"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching}
                  className="px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-900 text-white hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-500 disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {searching ? <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" /> : null}
                  Search Archives
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                <select
                  aria-label="Filter by record category"
                  value={searchCategory}
                  onChange={(e) => setSearchCategory(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                >
                  <option value="">All Record Categories</option>
                  {(overview?.categories || []).map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Filter by country"
                  value={searchCountry}
                  onChange={(e) => setSearchCountry(e.target.value)}
                  placeholder="Country (e.g. United States)"
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
                <input
                  type="number"
                  aria-label="Start year"
                  min={1000}
                  max={2100}
                  value={searchYearFrom}
                  onChange={(e) => setSearchYearFrom(e.target.value)}
                  placeholder="From year"
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
                <input
                  type="number"
                  aria-label="End year"
                  min={1000}
                  max={2100}
                  value={searchYearTo}
                  onChange={(e) => setSearchYearTo(e.target.value)}
                  placeholder="To year"
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
              </div>
            </form>

            {/* Real Metrics Strip */}
            {overview && (
              <div className="flex flex-wrap gap-6 text-xs text-zinc-600 dark:text-zinc-400 pt-1">
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.totalPublicRecords.toLocaleString()}</strong> public non-living records</span>
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.totalApprovedCollections.toLocaleString()}</strong> approved collections</span>
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.regions.length}</strong> global regions</span>
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.categories.length}</strong> record categories</span>
              </div>
            )}
          </section>

          {/* Search Results Panel */}
          {hasSearched && (
            <section aria-label="Search results" className="space-y-3">
              <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-2">
                <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  Public Search Results ({searchTotal.toLocaleString()})
                </h2>
                <button
                  type="button"
                  onClick={() => { setHasSearched(false); setSearchResults([]); }}
                  className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                >
                  Clear results
                </button>
              </div>
              {searching ? (
                <div className="py-8 text-center text-xs text-zinc-500">
                  <Loader2 className="w-4 h-4 animate-spin inline mr-2" />
                  Searching approved public records...
                </div>
              ) : searchResults.length === 0 ? (
                <p className="text-xs text-zinc-500 p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
                  {overview?.connected === false
                    ? 'The public historical records database is not connected yet. Once connected and approved collections are published, matching records will appear here.'
                    : 'No approved public records matched your search criteria.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {searchResults.map((rec) => (
                    <article
                      key={rec.id}
                      className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-[11px] uppercase tracking-wider text-emerald-800 dark:text-emerald-400">
                            {rec.moduleType.replace(/_/g, ' ')}
                          </p>
                          <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                            <button
                              type="button"
                              onClick={() => onNavigate({ view: 'record_detail', id: rec.id })}
                              className="text-left hover:underline cursor-pointer"
                            >
                              {rec.fullName}
                            </button>
                          </h3>
                        </div>
                        {rec.eventYear && (
                          <span className="font-mono text-xs text-zinc-500 tabular-nums">{rec.eventYear}</span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        {[
                          rec.birthYear ? `b. ${rec.birthYear}` : null,
                          rec.deathYear ? `d. ${rec.deathYear}` : null,
                          rec.eventLocation || rec.country,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Historical entry'}
                      </p>
                      <p className="text-[11px] text-zinc-500 line-clamp-2">{rec.citation}</p>
                      <div className="flex items-center gap-3 pt-1 text-xs">
                        <button
                          type="button"
                          onClick={() => onNavigate({ view: 'record_detail', id: rec.id })}
                          className="font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                        >
                          View Description &amp; Citation
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopyCitation(rec.citation, rec.id)}
                          className="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                        >
                          {copiedId === rec.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          {copiedId === rec.id ? 'Copied' : 'Copy citation'}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Featured Approved Collections */}
          <section className="space-y-4">
            <div className="flex items-end justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2">
              <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                Approved Public Collections
              </h2>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'collections' })}
                className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                View all collections
              </button>
            </div>
            {loadingOverview ? (
              <p className="text-xs text-zinc-500 py-4">Loading public catalog...</p>
            ) : (overview?.featuredCollections || []).length === 0 ? (
              <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-600 dark:text-zinc-400">
                {overview?.connected === false
                  ? 'No live collections are published yet because the PostgreSQL historical archive database is not connected in this environment.'
                  : 'No collections have been approved for public discovery yet.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {(overview?.featuredCollections || []).map((col) => (
                  <article
                    key={col.id}
                    className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <p className="text-[11px] uppercase tracking-wider text-zinc-500">{col.category.replace(/_/g, ' ')}</p>
                      <h3 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">{col.title}</h3>
                      {col.description && (
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 line-clamp-3">{col.description}</p>
                      )}
                    </div>
                    <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between text-xs">
                      <span className="text-zinc-500 truncate max-w-[160px]">{col.repositoryName || col.sourceName || 'Public Archive'}</span>
                      <button
                        type="button"
                        onClick={() => onNavigate({ view: 'collection_detail', id: col.id })}
                        className="font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer shrink-0"
                      >
                        Browse
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Browse by Historical Record Category */}
          <section className="space-y-4">
            <div className="flex items-end justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2">
              <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Layers className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
                Browse by Record Category
              </h2>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'categories' })}
                className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Full directory
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {(overview?.categories || []).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onNavigate({ view: 'category_detail', id: cat.id })}
                  className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-sm font-serif font-medium text-zinc-900 dark:text-zinc-100">{cat.shortLabel}</p>
                  <p className="text-[11px] text-zinc-500 line-clamp-2">{cat.description}</p>
                  {overview?.connected && (
                    <p className="text-[11px] font-mono tabular-nums text-emerald-800 dark:text-emerald-400 pt-1">
                      {cat.count.toLocaleString()} public
                    </p>
                  )}
                </button>
              ))}
            </div>
          </section>

          {/* Country & Region Archive Directories Preview */}
          <section className="space-y-4">
            <div className="flex items-end justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2">
              <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                <Globe className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
                Explore by Region &amp; Country
              </h2>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'countries' })}
                className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                All countries &amp; regions
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {(overview?.regions || []).map((region) => (
                <button
                  key={region.id}
                  type="button"
                  onClick={() => onNavigate({ view: 'region_detail', id: region.id })}
                  className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 transition-colors cursor-pointer space-y-1"
                >
                  <p className="text-sm font-serif font-medium text-zinc-900 dark:text-zinc-100">{region.label}</p>
                  <p className="text-[11px] text-zinc-500 line-clamp-2">{region.countries.slice(0, 4).join(', ')}</p>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* 2. ALL COLLECTIONS DIRECTORY */}
      {route.view === 'collections' && (
        <div className="space-y-6">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">Approved Public Collections</h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Every collection listed here is explicitly approved for public discovery with source attribution and usage permissions.
            </p>
          </header>
          {detailLoading ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading collections...</p>
          ) : collectionsList.length === 0 ? (
            <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-600 dark:text-zinc-400">
              No approved public collections are available yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {collectionsList.map((col) => (
                <article key={col.id} className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500">{col.category.replace(/_/g, ' ')}</p>
                  <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">{col.title}</h2>
                  {col.description && <p className="text-xs text-zinc-600 dark:text-zinc-400">{col.description}</p>}
                  <p className="text-[11px] text-zinc-500">{col.repositoryName || col.sourceName || 'Public Archive'}</p>
                  <button
                    type="button"
                    onClick={() => onNavigate({ view: 'collection_detail', id: col.id })}
                    className="inline-block pt-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Open Collection Page
                  </button>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. SINGLE COLLECTION PAGE */}
      {route.view === 'collection_detail' && (
        <div className="space-y-6">
          {detailLoading ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading collection...</p>
          ) : detailError ? (
            <div className="p-6 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/20 text-sm text-amber-900 dark:text-amber-200">
              {detailError}
            </div>
          ) : collectionDetail ? (
            <>
              <header className="space-y-2 border-b border-zinc-200 dark:border-zinc-800 pb-5">
                <p className="text-xs uppercase tracking-wider text-emerald-800 dark:text-emerald-400 font-semibold">
                  {collectionDetail.collection.category.replace(/_/g, ' ')}
                </p>
                <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
                  {collectionDetail.collection.title}
                </h1>
                {collectionDetail.collection.description && (
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-3xl">
                    {collectionDetail.collection.description}
                  </p>
                )}
                <div className="flex flex-wrap gap-4 text-xs text-zinc-500 pt-1">
                  {collectionDetail.collection.repositoryName && (
                    <span>Repository: <strong>{collectionDetail.collection.repositoryName}</strong></span>
                  )}
                  {collectionDetail.collection.sourceName && (
                    <span>Source: <strong>{collectionDetail.collection.sourceName}</strong></span>
                  )}
                  <span><strong className="font-mono">{collectionDetail.totalPublicRecords.toLocaleString()}</strong> public records</span>
                  {collectionDetail.collection.sourceUrl && isSafeHttpUrl(collectionDetail.collection.sourceUrl) && (
                    <a
                      href={collectionDetail.collection.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-800 dark:text-emerald-400 hover:underline"
                    >
                      Original Archive <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              </header>

              {collectionDetail.records.length === 0 ? (
                <p className="text-xs text-zinc-500">No publicly accessible non-living records are indexed in this collection yet.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {collectionDetail.records.map((rec) => (
                    <article key={rec.id} className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1.5">
                      <h2 className="text-base font-serif font-medium text-zinc-900 dark:text-zinc-100">
                        <button
                          type="button"
                          onClick={() => onNavigate({ view: 'record_detail', id: rec.id })}
                          className="hover:underline text-left cursor-pointer"
                        >
                          {rec.fullName}
                        </button>
                      </h2>
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">
                        {[rec.birthYear ? `b. ${rec.birthYear}` : null, rec.deathYear ? `d. ${rec.deathYear}` : null, rec.eventLocation || rec.country]
                          .filter(Boolean)
                          .join(' · ') || 'Historical record'}
                      </p>
                      <p className="text-[11px] text-zinc-500 line-clamp-2">{rec.citation}</p>
                    </article>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* 4. COUNTRIES & REGIONS DIRECTORY */}
      {route.view === 'countries' && (
        <div className="space-y-8">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Country &amp; Region Archive Directory
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Explore public genealogical record directories organized by 10 world regions and countries.
            </p>
          </header>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(overview?.regions || []).map((region) => (
              <article key={region.id} className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">{region.label}</h2>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">{region.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate({ view: 'region_detail', id: region.id })}
                    className="shrink-0 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Explore
                  </button>
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-500">
                  {region.countries.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-zinc-400" aria-hidden="true" />
                      {c}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* 5. REGION DETAIL */}
      {route.view === 'region_detail' && (
        <div className="space-y-6">
          <header className="space-y-1.5 border-b border-zinc-200 dark:border-zinc-800 pb-4">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              {activeRegion?.label || 'Regional Archive Directory'}
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {activeRegion?.description || 'Public historical records and repositories in this region.'}
            </p>
            {activeRegion && (
              <p className="text-xs text-zinc-500 pt-1">
                Key countries: {activeRegion.countries.join(', ')}
              </p>
            )}
          </header>
          {searching ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading regional records...</p>
          ) : searchResults.length === 0 ? (
            <p className="text-xs text-zinc-500 p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
              {overview?.connected === false
                ? 'Regional public records will populate automatically once the PostgreSQL historical database is connected.'
                : 'No approved public records are currently indexed for this region.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {searchResults.map((rec) => (
                <article key={rec.id} className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1">
                  <h2 className="text-base font-serif font-medium">
                    <button type="button" onClick={() => onNavigate({ view: 'record_detail', id: rec.id })} className="hover:underline text-left cursor-pointer">
                      {rec.fullName}
                    </button>
                  </h2>
                  <p className="text-xs text-zinc-500">{rec.eventLocation || rec.country || 'Historical entry'}</p>
                  <p className="text-[11px] text-zinc-500 line-clamp-2">{rec.citation}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. ALL CATEGORIES DIRECTORY */}
      {route.view === 'categories' && (
        <div className="space-y-6">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Historical Record Categories
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Select a historical record type to browse publicly approved descriptions and citations.
            </p>
          </header>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(overview?.categories || []).map((cat) => (
              <article key={cat.id} className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">{cat.label}</h2>
                  {overview?.connected && (
                    <span className="font-mono text-xs text-zinc-500 tabular-nums">{cat.count.toLocaleString()}</span>
                  )}
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">{cat.description}</p>
                <button
                  type="button"
                  onClick={() => onNavigate({ view: 'category_detail', id: cat.id })}
                  className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  Browse {cat.shortLabel}
                </button>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* 7. SINGLE CATEGORY PAGE */}
      {route.view === 'category_detail' && (
        <div className="space-y-6">
          <header className="space-y-1.5 border-b border-zinc-200 dark:border-zinc-800 pb-4">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              {activeCategory?.label || 'Historical Record Category'}
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {activeCategory?.description || 'Publicly approved historical records in this category.'}
            </p>
          </header>
          {searching ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading category records...</p>
          ) : searchResults.length === 0 ? (
            <p className="text-xs text-zinc-500 p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821]">
              {overview?.connected === false
                ? 'Category listings will populate automatically once the PostgreSQL historical database is connected.'
                : 'No approved public records are indexed in this category yet.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {searchResults.map((rec) => (
                <article key={rec.id} className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1.5">
                  <h2 className="text-base font-serif font-medium">
                    <button type="button" onClick={() => onNavigate({ view: 'record_detail', id: rec.id })} className="hover:underline text-left cursor-pointer">
                      {rec.fullName}
                    </button>
                  </h2>
                  <p className="text-xs text-zinc-500">
                    {[rec.eventYear, rec.eventLocation || rec.country].filter(Boolean).join(' · ') || 'Historical record'}
                  </p>
                  <p className="text-[11px] text-zinc-500 line-clamp-2">{rec.citation}</p>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 8. SINGLE PUBLIC RECORD DESCRIPTION PAGE */}
      {route.view === 'record_detail' && (
        <div className="space-y-6 max-w-3xl">
          {detailLoading ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading record description...</p>
          ) : detailError ? (
            <div className="p-6 rounded-xl border border-amber-200 bg-amber-50 dark:border-amber-900/50 dark:bg-amber-950/20 text-sm text-amber-900 dark:text-amber-200">
              {detailError}
            </div>
          ) : recordDetail ? (
            <article className="p-6 sm:p-8 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-6">
              <header className="space-y-2 border-b border-zinc-200 dark:border-zinc-800 pb-4">
                <p className="text-xs uppercase tracking-wider font-semibold text-emerald-800 dark:text-emerald-400">
                  {recordDetail.moduleType.replace(/_/g, ' ')} · Public Historical Record
                </p>
                <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-50">
                  {recordDetail.fullName}
                </h1>
                {recordDetail.collectionTitle && recordDetail.collectionId && (
                  <p className="text-xs text-zinc-500">
                    Collection:{' '}
                    <button
                      type="button"
                      onClick={() => onNavigate({ view: 'collection_detail', id: recordDetail.collectionId! })}
                      className="text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      {recordDetail.collectionTitle}
                    </button>
                  </p>
                )}
              </header>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-zinc-500">Birth</dt>
                  <dd className="text-zinc-900 dark:text-zinc-100">
                    {[recordDetail.birthYear, recordDetail.birthPlace].filter(Boolean).join(' · ') || 'Not recorded'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-zinc-500">Death</dt>
                  <dd className="text-zinc-900 dark:text-zinc-100">
                    {[recordDetail.deathYear, recordDetail.deathPlace].filter(Boolean).join(' · ') || 'Not recorded'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-zinc-500">Event Date &amp; Location</dt>
                  <dd className="text-zinc-900 dark:text-zinc-100">
                    {[recordDetail.eventDate || recordDetail.eventYear, recordDetail.eventLocation || recordDetail.country]
                      .filter(Boolean)
                      .join(' · ') || 'Not recorded'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] uppercase tracking-wider text-zinc-500">Permissions / License</dt>
                  <dd className="text-zinc-900 dark:text-zinc-100">
                    {recordDetail.licenseNote || 'Public Archival Access'}
                  </dd>
                </div>
              </dl>

              {recordDetail.description && (
                <section className="space-y-1.5">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                    Public Record Description
                  </h2>
                  <p className="text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed whitespace-pre-wrap">
                    {recordDetail.description}
                  </p>
                </section>
              )}

              {/* Clear Standardized Source Citation */}
              <section className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#18202c] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    Source Citation
                  </h2>
                  <button
                    type="button"
                    onClick={() => void handleCopyCitation(recordDetail.citation, recordDetail.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    {copiedId === recordDetail.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === recordDetail.id ? 'Citation copied' : 'Copy citation'}
                  </button>
                </div>
                <p className="text-xs text-zinc-700 dark:text-zinc-300 leading-relaxed">{recordDetail.citation}</p>
                {recordDetail.sourceUrl && isSafeHttpUrl(recordDetail.sourceUrl) && (
                  <a
                    href={recordDetail.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline pt-1"
                  >
                    View Original Record Source <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </section>
            </article>
          ) : null}
        </div>
      )}

      {/* Compact Discovery Footer */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800 pt-5 flex flex-wrap items-center justify-between gap-3 text-xs text-zinc-500">
        <span>Heritage Ledger — Independent Public Historical Discovery</span>
        <div className="flex flex-wrap items-center gap-4">
          <a href="/sitemap.xml" className="hover:text-zinc-800 dark:hover:text-zinc-200">Sitemap</a>
          <a href="/robots.txt" className="hover:text-zinc-800 dark:hover:text-zinc-200">Indexing Policy</a>
          <a href="/#/privacy" className="hover:text-zinc-800 dark:hover:text-zinc-200">Privacy Policy</a>
        </div>
      </footer>
    </div>
  );
};
