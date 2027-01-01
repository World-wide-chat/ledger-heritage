import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Loader2,
  MapPin,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
} from 'lucide-react';
import { isSafeHttpUrl } from '../lib/deepSearch';
import { applyPageSeo } from '../lib/seo';

export interface PublicDiscoveryRoute {
  view:
    | 'landing'
    | 'collections'
    | 'collection_detail'
    | 'archives'
    | 'resources'
    | 'locations'
    | 'countries'
    | 'region_detail'
    | 'categories'
    | 'category_detail'
    | 'record_detail';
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

interface PublicRepository {
  id: string;
  name: string;
  repositoryType: string;
  country: string | null;
  stateProvince: string | null;
  county: string | null;
  city: string | null;
  websiteUrl: string | null;
  holdingsSummary: string | null;
}

interface PublicResource {
  id: string;
  title: string;
  organization: string;
  country: string;
  url: string;
  category: string;
  description: string;
  accessNote: string;
}

interface PublicLocationSummary {
  label: string;
  country: string | null;
  count: number;
}

interface PublicCollectionSummary {
  id: string;
  title: string;
  description: string | null;
  category: string;
  sourceName: string | null;
  sourceUrl: string | null;
  licenseNote?: string | null;
  historicalPeriod?: string | null;
  dateStartYear?: number | null;
  dateEndYear?: number | null;
  country?: string | null;
  worldRegion?: string | null;
  repositoryName: string | null;
  repositoryCountry?: string | null;
  repositoryWebsiteUrl?: string | null;
  updatedAt?: string | null;
}

interface PublicRecord {
  id: string;
  collectionId: string | null;
  collectionTitle: string | null;
  repositoryName: string | null;
  moduleType: string;
  fullName: string;
  firstName?: string | null;
  surname?: string | null;
  maidenName?: string | null;
  nameVariants?: string[];
  relatedNames?: string[];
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
  recordsTableMissing?: boolean;
  totalPublicRecords: number;
  totalApprovedCollections: number;
  totalPublicRepositories: number;
  totalResources?: number;
  categories: PublicCategory[];
  regions: PublicRegion[];
  countries: Array<{ country: string; count: number }>;
  featuredCollections: PublicCollectionSummary[];
  featuredRepositories?: PublicRepository[];
}

export function parsePublicDiscoveryPath(pathname: string): PublicDiscoveryRoute | null {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/discover') return { view: 'landing' };
  if (clean === '/discover/collections') return { view: 'collections' };
  if (clean.startsWith('/discover/collections/')) {
    return { view: 'collection_detail', id: decodeURIComponent(clean.slice('/discover/collections/'.length)) };
  }
  if (clean === '/discover/archives') return { view: 'archives' };
  if (clean === '/discover/resources') return { view: 'resources' };
  if (clean === '/discover/locations') return { view: 'locations' };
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
    case 'archives': return '/discover/archives';
    case 'resources': return '/discover/resources';
    case 'locations': return '/discover/locations';
    case 'countries': return '/discover/countries';
    case 'region_detail': return `/discover/regions/${encodeURIComponent(route.id || '')}`;
    case 'categories': return '/discover/categories';
    case 'category_detail': return `/discover/categories/${encodeURIComponent(route.id || '')}`;
    case 'record_detail': return `/discover/records/${encodeURIComponent(route.id || '')}`;
  }
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

interface PaginationBarProps {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  loading?: boolean;
}

const PaginationBar: React.FC<PaginationBarProps> = ({ page, totalPages, total, onPageChange, loading }) => {
  if (totalPages <= 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs">
      <span className="text-zinc-500 tabular-nums">
        Page <strong className="text-zinc-800 dark:text-zinc-200">{page}</strong> of{' '}
        <strong className="text-zinc-800 dark:text-zinc-200">{totalPages}</strong> ({total.toLocaleString()} total)
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={loading || page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Previous
        </button>
        <button
          type="button"
          disabled={loading || page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-40 cursor-pointer"
        >
          Next
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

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

  // Search form state
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFirstName, setSearchFirstName] = useState('');
  const [searchLastName, setSearchLastName] = useState('');
  const [searchLocation, setSearchLocation] = useState('');
  const [searchRelationship, setSearchRelationship] = useState('');
  const [searchCategory, setSearchCategory] = useState('');
  const [searchCollectionId, setSearchCollectionId] = useState('');
  const [searchCountry, setSearchCountry] = useState('');
  const [searchYearFrom, setSearchYearFrom] = useState('');
  const [searchYearTo, setSearchYearTo] = useState('');
  const [searchBirthFrom, setSearchBirthFrom] = useState('');
  const [searchBirthTo, setSearchBirthTo] = useState('');
  const [searchDeathFrom, setSearchDeathFrom] = useState('');
  const [searchDeathTo, setSearchDeathTo] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [searchResults, setSearchResults] = useState<PublicRecord[]>([]);
  const [searchTotal, setSearchTotal] = useState(0);
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotalPages, setSearchTotalPages] = useState(1);
  const [searchMissingTable, setSearchMissingTable] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  const [collectionsList, setCollectionsList] = useState<PublicCollectionSummary[]>([]);
  const [repositoriesList, setRepositoriesList] = useState<PublicRepository[]>([]);
  const [resourcesList, setResourcesList] = useState<PublicResource[]>([]);
  const [locationsList, setLocationsList] = useState<PublicLocationSummary[]>([]);
  const [locationFilter, setLocationFilter] = useState('');
  const [archiveFilter, setArchiveFilter] = useState('');

  const [collectionDetail, setCollectionDetail] = useState<{
    collection: PublicCollectionSummary;
    totalPublicRecords: number;
    page: number;
    totalPages: number;
    records: PublicRecord[];
  } | null>(null);
  const [collectionPage, setCollectionPage] = useState(1);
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

  const runPublicSearch = useCallback(
    async (opts?: {
      q?: string;
      firstName?: string;
      lastName?: string;
      location?: string;
      relationship?: string;
      category?: string;
      collectionId?: string;
      country?: string;
      region?: string;
      yearFrom?: string;
      yearTo?: string;
      birthYearFrom?: string;
      birthYearTo?: string;
      deathYearFrom?: string;
      deathYearTo?: string;
      page?: number;
    }) => {
      setSearching(true);
      setHasSearched(true);
      const nextPage = opts?.page ?? 1;
      try {
        const params = new URLSearchParams();
        const q = opts?.q ?? searchQuery;
        const firstName = opts?.firstName ?? searchFirstName;
        const lastName = opts?.lastName ?? searchLastName;
        const location = opts?.location ?? searchLocation;
        const relationship = opts?.relationship ?? searchRelationship;
        const category = opts?.category ?? searchCategory;
        const collectionId = opts?.collectionId ?? searchCollectionId;
        const country = opts?.country ?? searchCountry;
        const yearFrom = opts?.yearFrom ?? searchYearFrom;
        const yearTo = opts?.yearTo ?? searchYearTo;
        const birthYearFrom = opts?.birthYearFrom ?? searchBirthFrom;
        const birthYearTo = opts?.birthYearTo ?? searchBirthTo;
        const deathYearFrom = opts?.deathYearFrom ?? searchDeathFrom;
        const deathYearTo = opts?.deathYearTo ?? searchDeathTo;

        if (q.trim()) params.set('q', q.trim());
        if (firstName.trim()) params.set('firstName', firstName.trim());
        if (lastName.trim()) params.set('lastName', lastName.trim());
        if (location.trim()) params.set('location', location.trim());
        if (relationship.trim()) params.set('relationship', relationship.trim());
        if (category) params.set('category', category);
        if (collectionId) params.set('collectionId', collectionId);
        if (country.trim()) params.set('country', country.trim());
        if (opts?.region) params.set('region', opts.region);
        if (yearFrom.trim()) params.set('yearFrom', yearFrom.trim());
        if (yearTo.trim()) params.set('yearTo', yearTo.trim());
        if (birthYearFrom.trim()) params.set('birthYearFrom', birthYearFrom.trim());
        if (birthYearTo.trim()) params.set('birthYearTo', birthYearTo.trim());
        if (deathYearFrom.trim()) params.set('deathYearFrom', deathYearFrom.trim());
        if (deathYearTo.trim()) params.set('deathYearTo', deathYearTo.trim());
        params.set('page', String(nextPage));
        params.set('pageSize', '20');

        const res = await fetch(`/api/public/archive/search?${params.toString()}`);
        if (!res.ok) throw new Error('Search unavailable.');
        const data = (await res.json()) as {
          results: PublicRecord[];
          total: number;
          page: number;
          totalPages: number;
          recordsTableMissing?: boolean;
        };
        setSearchResults(data.results || []);
        setSearchTotal(data.total || 0);
        setSearchPage(data.page || nextPage);
        setSearchTotalPages(data.totalPages || 1);
        setSearchMissingTable(Boolean(data.recordsTableMissing));
      } catch {
        setSearchResults([]);
        setSearchTotal(0);
        setSearchPage(1);
        setSearchTotalPages(1);
      } finally {
        setSearching(false);
      }
    },
    [
      searchBirthFrom,
      searchBirthTo,
      searchCategory,
      searchCollectionId,
      searchCountry,
      searchDeathFrom,
      searchDeathTo,
      searchFirstName,
      searchLastName,
      searchLocation,
      searchQuery,
      searchRelationship,
      searchYearFrom,
      searchYearTo,
    ]
  );

  const loadCollectionDetail = useCallback(async (collectionId: string, pageNum: number) => {
    setDetailLoading(true);
    setDetailError(null);
    try {
      const r = await fetch(
        `/api/public/archive/collections/${encodeURIComponent(collectionId)}?page=${pageNum}&pageSize=20`
      );
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || 'Collection not found.');
      setCollectionDetail(body);
      setCollectionPage(body.page || pageNum);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to load collection.');
    } finally {
      setDetailLoading(false);
    }
  }, []);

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
    } else if (route.view === 'archives') {
      setDetailLoading(true);
      fetch('/api/public/archive/repositories')
        .then((r) => r.json())
        .then((data) => { if (!cancelled) setRepositoriesList(data.repositories || []); })
        .catch(() => { if (!cancelled) setRepositoriesList([]); })
        .finally(() => { if (!cancelled) setDetailLoading(false); });
    } else if (route.view === 'resources') {
      setDetailLoading(true);
      fetch('/api/public/archive/resources')
        .then((r) => r.json())
        .then((data) => { if (!cancelled) setResourcesList(data.resources || []); })
        .catch(() => { if (!cancelled) setResourcesList([]); })
        .finally(() => { if (!cancelled) setDetailLoading(false); });
    } else if (route.view === 'locations') {
      setDetailLoading(true);
      fetch('/api/public/archive/locations')
        .then((r) => r.json())
        .then((data) => { if (!cancelled) setLocationsList(data.locations || []); })
        .catch(() => { if (!cancelled) setLocationsList([]); })
        .finally(() => { if (!cancelled) setDetailLoading(false); });
    } else if (route.view === 'collection_detail' && route.id) {
      setCollectionPage(1);
      void loadCollectionDetail(route.id, 1);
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
      void runPublicSearch({ q: '', category: route.id, country: '', location: '', page: 1 });
    } else if (route.view === 'region_detail' && route.id) {
      setSearchCategory('');
      void runPublicSearch({ q: '', category: '', region: route.id, page: 1 });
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

  const filteredRepositories = useMemo(() => {
    const q = archiveFilter.trim().toLowerCase();
    if (!q) return repositoriesList;
    return repositoriesList.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.country || '').toLowerCase().includes(q) ||
        (r.holdingsSummary || '').toLowerCase().includes(q)
    );
  }, [archiveFilter, repositoriesList]);

  const filteredLocations = useMemo(() => {
    const q = locationFilter.trim().toLowerCase();
    if (!q) return locationsList;
    return locationsList.filter(
      (l) => l.label.toLowerCase().includes(q) || (l.country || '').toLowerCase().includes(q)
    );
  }, [locationFilter, locationsList]);

  // SEO titles, descriptions, canonical URLs, robots directives, & Schema.org JSON-LD
  useEffect(() => {
    const canonicalPath = buildPath(route);
    if (route.view === 'landing') {
      applyPageSeo({
        title: 'Public Genealogy Discovery — Heritage Ledger',
        description:
          'Search approved public historical records, browse archive collections, participating libraries, and genealogy resources with privacy protection.',
        canonicalPath,
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'CollectionPage',
          name: 'Heritage Ledger Public Historical Record Discovery',
          description: 'Searchable directory of approved, non-living public historical records, collections, and archives.',
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (route.view === 'collections') {
      applyPageSeo({
        title: 'Approved Historical Collections — Heritage Ledger',
        description: 'Explore approved public historical collections with archive attribution, licensing information, and source citations.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'archives') {
      applyPageSeo({
        title: 'Participating Libraries & Archives — Heritage Ledger',
        description: 'Browse national archives, historical libraries, and public repositories referenced by Heritage Ledger.',
        canonicalPath,
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'ItemList',
          name: 'Participating Libraries and Archives',
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (route.view === 'resources') {
      applyPageSeo({
        title: 'Public Genealogy Resources — Heritage Ledger',
        description: 'Curated directory of free public-access genealogy archives, historic newspaper portals, land offices, and reference catalogs.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'locations') {
      applyPageSeo({
        title: 'Historical Locations & Communities — Heritage Ledger',
        description: 'Browse public historical locations, jurisdictions, and regional archive communities worldwide.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'collection_detail' && collectionDetail) {
      applyPageSeo({
        title: `${collectionDetail.collection.title} — Heritage Ledger`,
        description:
          collectionDetail.collection.description ||
          `Browse approved public historical records from ${collectionDetail.collection.title} with source citations.`,
        canonicalPath,
        ogType: 'article',
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'Dataset',
          name: collectionDetail.collection.title,
          description: collectionDetail.collection.description || 'Approved public historical record collection.',
          creator: collectionDetail.collection.repositoryName || collectionDetail.collection.sourceName || 'Heritage Ledger',
          license: collectionDetail.collection.licenseNote || undefined,
          temporalCoverage:
            collectionDetail.collection.dateStartYear && collectionDetail.collection.dateEndYear
              ? `${collectionDetail.collection.dateStartYear}/${collectionDetail.collection.dateEndYear}`
              : collectionDetail.collection.historicalPeriod || undefined,
          spatialCoverage: collectionDetail.collection.country || undefined,
          dateModified: collectionDetail.collection.updatedAt || undefined,
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (route.view === 'countries') {
      applyPageSeo({
        title: 'Countries & Regions Directory — Heritage Ledger',
        description: 'Discover global genealogy archives organized across world regions and countries.',
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'region_detail' && activeRegion) {
      applyPageSeo({
        title: `${activeRegion.label} Archives — Heritage Ledger`,
        description: activeRegion.description,
        canonicalPath,
        indexable: true,
      });
    } else if (route.view === 'categories') {
      applyPageSeo({
        title: 'Historical Record Categories — Heritage Ledger',
        description: 'Browse census schedules, vital registrations, military rosters, immigration manifests, photos, and biographies.',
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
        title: `${recordDetail.fullName} — Public Record | Heritage Ledger`,
        description: `Public historical record description and source citation for ${recordDetail.fullName}${recordDetail.eventLocation ? ` (${recordDetail.eventLocation})` : ''}.`,
        canonicalPath,
        ogType: 'article',
        indexable: true,
        jsonLd: {
          '@context': 'https://schema.org',
          '@type': 'ArchiveComponent',
          name: recordDetail.fullName,
          description: recordDetail.description || recordDetail.citation,
          holdingArchive: recordDetail.repositoryName || recordDetail.sourceTitle || 'Heritage Ledger Public Archive',
          dateModified: recordDetail.updatedAt || undefined,
          url: window.location.origin + canonicalPath,
        },
      });
    } else if (detailError) {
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

  const renderRecordCard = (rec: PublicRecord) => (
    <article
      key={rec.id}
      className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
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
          <span className="font-mono text-xs text-zinc-500 tabular-nums shrink-0">{rec.eventYear}</span>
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
      {rec.collectionTitle && (
        <p className="text-[11px] text-zinc-500 truncate">
          Collection: {rec.collectionTitle}
          {rec.repositoryName ? ` · ${rec.repositoryName}` : ''}
        </p>
      )}
      <p className="text-[11px] text-zinc-500 line-clamp-2">{rec.citation}</p>
      <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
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
  );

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
          {route.view === 'archives' && (
            <>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">Participating Archives</span>
            </>
          )}
          {route.view === 'resources' && (
            <>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">Genealogy Resources</span>
            </>
          )}
          {route.view === 'locations' && (
            <>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">Historical Locations</span>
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
          <button type="button" onClick={() => onNavigate({ view: 'archives' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
            Archives
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'locations' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
            Locations
          </button>
          <button type="button" onClick={() => onNavigate({ view: 'resources' })} className="hover:text-emerald-800 dark:hover:text-emerald-400 cursor-pointer">
            Resources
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
          <strong>Public-Access Guarantee:</strong> Only approved collections and non-living historical records cleared for public access appear here or in <a href="/sitemap.xml" className="underline">sitemap.xml</a>. Private family trees, member profiles, emails, pending submissions, living individuals, and restricted documents are excluded from public discovery and search indexing.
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
              Search approved public genealogy records, browse archive collections, discover participating libraries, and copy standardized source citations—built with living-person privacy by design.
            </p>

            {/* Mobile-Friendly Public Search Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void runPublicSearch({ page: 1 });
              }}
              aria-label="Search public historical records"
              className="p-3 sm:p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] shadow-sm space-y-3"
            >
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <input
                    type="search"
                    aria-label="Search name or alternate spelling"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search ancestor name or alternate spelling..."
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                <select
                  aria-label="Filter by record category"
                  value={searchCategory}
                  onChange={(e) => setSearchCategory(e.target.value)}
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                >
                  <option value="">All Record Types</option>
                  {(overview?.categories || []).map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Filter by historical location"
                  value={searchLocation}
                  onChange={(e) => setSearchLocation(e.target.value)}
                  placeholder="Location (city, county, state)"
                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                />
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  {showAdvanced ? 'Hide Advanced Filters' : 'More Search Filters'}
                </button>
              </div>

              {showAdvanced && (
                <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                  <input
                    type="text"
                    aria-label="First name"
                    value={searchFirstName}
                    onChange={(e) => setSearchFirstName(e.target.value)}
                    placeholder="First name"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="text"
                    aria-label="Last or maiden name"
                    value={searchLastName}
                    onChange={(e) => setSearchLastName(e.target.value)}
                    placeholder="Last / maiden name"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="text"
                    aria-label="Country"
                    value={searchCountry}
                    onChange={(e) => setSearchCountry(e.target.value)}
                    placeholder="Country"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="text"
                    aria-label="Public family relationship"
                    value={searchRelationship}
                    onChange={(e) => setSearchRelationship(e.target.value)}
                    placeholder="Relative name (when public)"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="number"
                    aria-label="Birth year from"
                    min={1000}
                    max={2100}
                    value={searchBirthFrom}
                    onChange={(e) => setSearchBirthFrom(e.target.value)}
                    placeholder="Birth year from"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="number"
                    aria-label="Birth year to"
                    min={1000}
                    max={2100}
                    value={searchBirthTo}
                    onChange={(e) => setSearchBirthTo(e.target.value)}
                    placeholder="Birth year to"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="number"
                    aria-label="Death year from"
                    min={1000}
                    max={2100}
                    value={searchDeathFrom}
                    onChange={(e) => setSearchDeathFrom(e.target.value)}
                    placeholder="Death year from"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="number"
                    aria-label="Death year to"
                    min={1000}
                    max={2100}
                    value={searchDeathTo}
                    onChange={(e) => setSearchDeathTo(e.target.value)}
                    placeholder="Death year to"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <select
                    aria-label="Filter by archive collection"
                    value={searchCollectionId}
                    onChange={(e) => setSearchCollectionId(e.target.value)}
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  >
                    <option value="">All Approved Collections</option>
                    {(overview?.featuredCollections || []).map((c) => (
                      <option key={c.id} value={c.id}>{c.title}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    aria-label="Event year from"
                    min={1000}
                    max={2100}
                    value={searchYearFrom}
                    onChange={(e) => setSearchYearFrom(e.target.value)}
                    placeholder="Event from year"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                  <input
                    type="number"
                    aria-label="Event year to"
                    min={1000}
                    max={2100}
                    value={searchYearTo}
                    onChange={(e) => setSearchYearTo(e.target.value)}
                    placeholder="Event to year"
                    className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18202c]"
                  />
                </div>
              )}
            </form>

            {/* Real Metrics Strip */}
            {overview && (
              <div className="flex flex-wrap gap-6 text-xs text-zinc-600 dark:text-zinc-400 pt-1">
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.totalPublicRecords.toLocaleString()}</strong> public records</span>
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.totalApprovedCollections.toLocaleString()}</strong> approved collections</span>
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.totalPublicRepositories.toLocaleString()}</strong> participating archives</span>
                <span><strong className="font-mono text-zinc-900 dark:text-zinc-100 tabular-nums">{overview.totalResources ?? 8}</strong> public resources</span>
              </div>
            )}

            {/* Direct Public Discovery Links */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => onNavigate({ view: 'category_detail', id: 'ancestor' })}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 text-left cursor-pointer"
              >
                <Users className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">People &amp; Biographies</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'category_detail', id: 'media' })}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 text-left cursor-pointer"
              >
                <ImageIcon className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">Photos &amp; Documents</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'collections' })}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 text-left cursor-pointer"
              >
                <Layers className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">Collections</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'locations' })}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 text-left cursor-pointer"
              >
                <MapPin className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">Locations</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'archives' })}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 text-left cursor-pointer"
              >
                <Building2 className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">Libraries &amp; Archives</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'resources' })}
                className="flex flex-col items-start gap-1.5 p-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 text-left cursor-pointer"
              >
                <Compass className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                <span className="text-xs font-medium text-zinc-900 dark:text-zinc-100">Resources</span>
              </button>
            </div>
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
                  onClick={() => { setHasSearched(false); setSearchResults([]); setSearchTotal(0); }}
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
                    ? 'The public historical records database is not connected yet.'
                    : searchMissingTable || overview?.recordsTableMissing
                      ? 'The historical_records table has not been installed in Supabase yet. Run migration 001_historical_records_schema.sql in the Supabase SQL Editor, then approve public records to make them searchable here.'
                      : 'No approved public records matched your search criteria.'}
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {searchResults.map(renderRecordCard)}
                  </div>
                  <PaginationBar
                    page={searchPage}
                    totalPages={searchTotalPages}
                    total={searchTotal}
                    loading={searching}
                    onPageChange={(p) => void runPublicSearch({ page: p })}
                  />
                </>
              )}
            </section>
          )}

          {/* Participating Libraries & Archives Preview */}
          {(overview?.featuredRepositories || []).length > 0 && (
            <section className="space-y-4">
              <div className="flex items-end justify-between gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-2">
                <h2 className="text-xl font-serif font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-emerald-800 dark:text-emerald-400" />
                  Participating Libraries &amp; Archives
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate({ view: 'archives' })}
                  className="text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
                >
                  View all ({overview?.totalPublicRepositories})
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                {(overview?.featuredRepositories || []).slice(0, 4).map((repo) => (
                  <article key={repo.id} className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-1.5">
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">
                      {repo.country || repo.repositoryType.replace(/_/g, ' ')}
                    </p>
                    <h3 className="text-sm font-serif font-medium text-zinc-900 dark:text-zinc-100">
                      {repo.name}
                    </h3>
                    {repo.websiteUrl && isSafeHttpUrl(repo.websiteUrl) && (
                      <a
                        href={repo.websiteUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline pt-1"
                      >
                        Visit archive <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </article>
                ))}
              </div>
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
                  {overview?.connected && !overview?.recordsTableMissing && (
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
                  <p className="text-[11px] text-zinc-500">
                    {col.repositoryName || col.sourceName || 'Public Archive'}
                    {col.updatedAt ? ` · Updated ${formatShortDate(col.updatedAt)}` : ''}
                  </p>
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
              <header className="space-y-3 border-b border-zinc-200 dark:border-zinc-800 pb-5">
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
                <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2">
                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                    <dt className="text-[10px] uppercase tracking-wider text-zinc-500">Historical Period</dt>
                    <dd className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                      {collectionDetail.collection.historicalPeriod
                        || (collectionDetail.collection.dateStartYear || collectionDetail.collection.dateEndYear
                          ? `${collectionDetail.collection.dateStartYear ?? '?'} – ${collectionDetail.collection.dateEndYear ?? '?'}`
                          : 'Not specified')}
                    </dd>
                  </div>
                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                    <dt className="text-[10px] uppercase tracking-wider text-zinc-500">Geographic Coverage</dt>
                    <dd className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                      {collectionDetail.collection.country || collectionDetail.collection.repositoryCountry || 'Multi-region'}
                    </dd>
                  </div>
                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                    <dt className="text-[10px] uppercase tracking-wider text-zinc-500">Public Records</dt>
                    <dd className="font-mono font-medium text-zinc-900 dark:text-zinc-100 mt-0.5 tabular-nums">
                      {collectionDetail.totalPublicRecords.toLocaleString()}
                    </dd>
                  </div>
                  <div className="p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#18202c]">
                    <dt className="text-[10px] uppercase tracking-wider text-zinc-500">Last Updated</dt>
                    <dd className="font-medium text-zinc-900 dark:text-zinc-100 mt-0.5">
                      {collectionDetail.collection.updatedAt ? formatShortDate(collectionDetail.collection.updatedAt) : 'Not recorded'}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-4 text-xs text-zinc-500 pt-1">
                  {collectionDetail.collection.repositoryName && (
                    <span>Repository: <strong>{collectionDetail.collection.repositoryName}</strong></span>
                  )}
                  {collectionDetail.collection.sourceName && (
                    <span>Source: <strong>{collectionDetail.collection.sourceName}</strong></span>
                  )}
                  {collectionDetail.collection.licenseNote && (
                    <span>License: <strong>{collectionDetail.collection.licenseNote}</strong></span>
                  )}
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
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {collectionDetail.records.map(renderRecordCard)}
                  </div>
                  <PaginationBar
                    page={collectionPage}
                    totalPages={collectionDetail.totalPages}
                    total={collectionDetail.totalPublicRecords}
                    loading={detailLoading}
                    onPageChange={(nextPage) => {
                      if (route.id) void loadCollectionDetail(route.id, nextPage);
                    }}
                  />
                </>
              )}
            </>
          ) : null}
        </div>
      )}

      {/* 4. PARTICIPATING LIBRARIES & ARCHIVES DIRECTORY */}
      {route.view === 'archives' && (
        <div className="space-y-6">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Participating Libraries &amp; Archives
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Public national archives, libraries, and repositories cataloged for historical provenance and source attribution.
            </p>
          </header>

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Filter archives"
              value={archiveFilter}
              onChange={(e) => setArchiveFilter(e.target.value)}
              placeholder="Filter by archive name or country..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
            />
          </div>

          {detailLoading ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading archives...</p>
          ) : filteredRepositories.length === 0 ? (
            <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-600 dark:text-zinc-400">
              No public repositories matched your filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredRepositories.map((repo) => (
                <article key={repo.id} className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] flex flex-col justify-between gap-3">
                  <div className="space-y-1.5">
                    <p className="text-[11px] uppercase tracking-wider text-zinc-500">
                      {repo.repositoryType.replace(/_/g, ' ')}
                      {repo.country ? ` · ${repo.country}` : ''}
                    </p>
                    <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">{repo.name}</h2>
                    {repo.holdingsSummary && (
                      <p className="text-xs text-zinc-600 dark:text-zinc-400">{repo.holdingsSummary}</p>
                    )}
                    {(repo.city || repo.stateProvince) && (
                      <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                        <MapPin className="w-3 h-3" aria-hidden="true" />
                        {[repo.city, repo.stateProvince, repo.country].filter(Boolean).join(', ')}
                      </p>
                    )}
                  </div>
                  {repo.websiteUrl && isSafeHttpUrl(repo.websiteUrl) && (
                    <a
                      href={repo.websiteUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 dark:text-emerald-400 hover:underline pt-2 border-t border-zinc-100 dark:border-zinc-800"
                    >
                      Visit Official Website <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. PUBLIC GENEALOGY RESOURCES DIRECTORY */}
      {route.view === 'resources' && (
        <div className="space-y-6">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Public Genealogy Resources
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Curated public-access external archives and research guides. External links open the official repository directly; Heritage Ledger does not claim ownership or live synchronization with third-party portals.
            </p>
          </header>

          {detailLoading ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading resources...</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {resourcesList.map((resItem) => (
                <article key={resItem.id} className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] uppercase tracking-wider text-zinc-500">
                    <span>{resItem.category}</span>
                    <span>{resItem.country}</span>
                  </div>
                  <h2 className="text-lg font-serif font-medium text-zinc-900 dark:text-zinc-100">{resItem.title}</h2>
                  <p className="text-xs text-zinc-500">{resItem.organization}</p>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{resItem.description}</p>
                  <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-zinc-500">{resItem.accessNote}</span>
                    {isSafeHttpUrl(resItem.url) && (
                      <a
                        href={resItem.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-emerald-800 dark:text-emerald-400 hover:underline"
                      >
                        Open Resource <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. HISTORICAL LOCATIONS & COMMUNITIES DIRECTORY */}
      {route.view === 'locations' && (
        <div className="space-y-6">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Historical Locations &amp; Communities
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Browse indexed public locations and regional historical communities from approved non-living records.
            </p>
          </header>

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              aria-label="Filter locations"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              placeholder="Filter historical place or country..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#121821]"
            />
          </div>

          {detailLoading ? (
            <p className="text-xs text-zinc-500"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />Loading locations...</p>
          ) : filteredLocations.length === 0 ? (
            <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] text-xs text-zinc-600 dark:text-zinc-400 space-y-2">
              <p>
                {overview?.recordsTableMissing
                  ? 'Location indexes will populate automatically once the historical_records migration is run and approved public records are published.'
                  : 'No public historical locations have been indexed yet.'}
              </p>
              <button
                type="button"
                onClick={() => onNavigate({ view: 'countries' })}
                className="font-medium text-emerald-800 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Explore regional archive directories instead
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredLocations.map((loc) => (
                <button
                  key={`${loc.label}-${loc.country || ''}`}
                  type="button"
                  onClick={() => {
                    setSearchLocation(loc.label);
                    onNavigate({ view: 'landing' });
                    void runPublicSearch({ location: loc.label, q: '', page: 1 });
                  }}
                  className="text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#121821] hover:border-emerald-800 dark:hover:border-emerald-500 cursor-pointer flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">{loc.label}</p>
                    {loc.country && <p className="text-[11px] text-zinc-500">{loc.country}</p>}
                  </div>
                  <span className="font-mono text-xs text-emerald-800 dark:text-emerald-400 tabular-nums shrink-0">
                    {loc.count.toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 7. COUNTRIES & REGIONS DIRECTORY */}
      {route.view === 'countries' && (
        <div className="space-y-8">
          <header className="space-y-1.5">
            <h1 className="text-3xl font-serif font-medium text-zinc-900 dark:text-zinc-100">
              Country &amp; Region Archive Directory
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Explore public genealogical record directories organized by world regions and countries.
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

      {/* 8. REGION DETAIL */}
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
                : searchMissingTable || overview?.recordsTableMissing
                  ? 'The historical_records table has not been installed in Supabase yet.'
                  : 'No approved public records are currently indexed for this region.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {searchResults.map(renderRecordCard)}
              </div>
              <PaginationBar
                page={searchPage}
                totalPages={searchTotalPages}
                total={searchTotal}
                loading={searching}
                onPageChange={(p) => void runPublicSearch({ region: route.id, q: '', category: '', page: p })}
              />
            </>
          )}
        </div>
      )}

      {/* 9. ALL CATEGORIES DIRECTORY */}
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
                  {overview?.connected && !overview?.recordsTableMissing && (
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

      {/* 10. SINGLE CATEGORY PAGE */}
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
                : searchMissingTable || overview?.recordsTableMissing
                  ? 'The historical_records table has not been installed in Supabase yet.'
                  : 'No approved public records are indexed in this category yet.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {searchResults.map(renderRecordCard)}
              </div>
              <PaginationBar
                page={searchPage}
                totalPages={searchTotalPages}
                total={searchTotal}
                loading={searching}
                onPageChange={(p) => void runPublicSearch({ category: route.id, q: '', page: p })}
              />
            </>
          )}
        </div>
      )}

      {/* 11. SINGLE PUBLIC RECORD DESCRIPTION PAGE */}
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
                {recordDetail.nameVariants && recordDetail.nameVariants.length > 0 && (
                  <p className="text-xs text-zinc-500">
                    Alternate names / spellings: {recordDetail.nameVariants.join(', ')}
                  </p>
                )}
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

              {recordDetail.relatedNames && recordDetail.relatedNames.length > 0 && (
                <section className="space-y-1.5">
                  <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-emerald-800 dark:text-emerald-400" />
                    Publicly Listed Family Relationships
                  </h2>
                  <p className="text-xs text-zinc-700 dark:text-zinc-300">
                    {recordDetail.relatedNames.join(' · ')}
                  </p>
                </section>
              )}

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
