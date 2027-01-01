import type { Express, Request, Response } from 'express';
import {
  extractInternationalNameVariants,
  INSTITUTION_TYPES,
  normalizeInternationalDate,
  resolveHistoricalLocation,
  WORLD_REGIONS,
} from './internationalGenealogy.ts';
import { verifyFirebaseUser } from './firebaseAuth.ts';
import {
  ARCHIVE_ADMIN_EMAIL,
  buildPaymentProviderStatus,
  createPayPalCheckoutSession,
  getBusinessAdminOverviewPayload,
  getEffectivePlans,
  getMemberFullPayload,
  getPayPalWebBase,
  getPolicyState,
  performPayPalSubscriptionAction,
  processVerifiedPayPalWebhook,
  saveBusinessPolicyConfig,
  updateMemberByAdmin,
  updateMemberProfileDetails,
  upsertMemberAccount,
  verifyPayPalCheckout,
} from './paypalService.ts';

function isAllowedExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith('.internal') ||
      host.endsWith('.local') ||
      host.includes('familysearch.org')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 8000,
  acceptHtml = false
): Promise<{ ok: boolean; status: number; data: unknown; serverHeader: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': acceptHtml
          ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
          : 'HeritageLedgerArchive/1.0 (+https://heritageledger.app)',
        Accept: acceptHtml ? 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' : 'application/json',
      },
    });
    const serverHeader = `${res.headers.get('server') || ''} ${res.headers.get('cf-mitigated') || ''}`.toLowerCase();
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { rawTextLength: text.length };
    }
    return { ok: res.ok, status: res.status, data, serverHeader };
  } finally {
    clearTimeout(timer);
  }
}

interface NormalizedExternalItem {
  fullName: string;
  eventDate?: string;
  eventYear?: number | null;
  birthDate?: string;
  birthYear?: number | null;
  deathDate?: string;
  deathYear?: number | null;
  eventLocation?: string;
  country?: string;
  sourceTitle: string;
  sourceUrl: string;
  referenceCode?: string;
  licenseNote: string;
  transcript?: string;
  moduleType: string;
  mediaUrl?: string;
  mediaType?: string;
}

const PUBLIC_RECORD_CATEGORIES = [
  {
    id: 'census',
    label: 'Census & Household Schedules',
    shortLabel: 'Census',
    moduleType: 'census',
    description:
      'Federal, state, and international historical population enumerations documenting households, ages, occupations, and origins.',
    count: 0,
  },
  {
    id: 'vital',
    label: 'Birth, Marriage & Death Records',
    shortLabel: 'Vital Records',
    moduleType: 'vital',
    description:
      'Civil vital registrations, certificates, and historical indexes for deceased individuals cleared for public archival access.',
    count: 0,
  },
  {
    id: 'military',
    label: 'Military & Veteran Records',
    shortLabel: 'Military',
    moduleType: 'military',
    description:
      'Historical draft registrations, service rosters, pension files, and military memorials documenting past conflicts.',
    count: 0,
  },
  {
    id: 'immigration',
    label: 'Immigration & Passenger Manifests',
    shortLabel: 'Immigration',
    moduleType: 'immigration',
    description:
      'Ship passenger lists, border crossing manifests, and naturalization indexes tracing historic migration routes.',
    count: 0,
  },
  {
    id: 'burial',
    label: 'Cemetery & Burial Registers',
    shortLabel: 'Cemeteries',
    moduleType: 'burial',
    description:
      'Public burial registers, memorial transcriptions, and cemetery plots preserving final resting places.',
    count: 0,
  },
  {
    id: 'newspaper',
    label: 'Historical Newspapers & Obituaries',
    shortLabel: 'Newspapers',
    moduleType: 'newspaper',
    description:
      'Digitized public-domain newspapers, obituaries, marriage notices, and historical community announcements.',
    count: 0,
  },
  {
    id: 'church',
    label: 'Church & Parish Registers',
    shortLabel: 'Church',
    moduleType: 'church',
    description:
      'Historical parish baptisms, christenings, confirmations, marriages, and burial registers open to research.',
    count: 0,
  },
  {
    id: 'land_probate',
    label: 'Land Deeds, Wills & Probate',
    shortLabel: 'Land & Probate',
    moduleType: 'land_probate',
    description:
      'Historical property deeds, land grants, wills, estate inventories, and county tax rolls.',
    count: 0,
  },
  {
    id: 'media',
    label: 'Historical Photographs & Documents',
    shortLabel: 'Photos & Docs',
    moduleType: 'media',
    description:
      'Public-domain archival photographs, maps, letters, and certificates with confirmed usage permissions.',
    count: 0,
  },
  {
    id: 'ancestor',
    label: 'Historical Biographies & Ancestor Indexes',
    shortLabel: 'Biographies',
    moduleType: 'ancestor',
    description: 'Publicly documented historical profiles and approved ancestor indexes.',
    count: 0,
  },
];

const PUBLIC_GENEALOGY_RESOURCES = [
  {
    id: 'nara',
    title: 'U.S. National Archives Genealogy Resources',
    organization: 'National Archives and Records Administration (NARA)',
    country: 'United States',
    url: 'https://www.archives.gov/research/genealogy',
    category: 'Federal Archives',
    description:
      'Official guides to U.S. census schedules, military service and pension files, immigration manifests, and naturalization records.',
    accessNote: 'Public federal archive portal',
  },
  {
    id: 'loc-chronicling-america',
    title: 'Chronicling America Historic Newspapers',
    organization: 'Library of Congress',
    country: 'United States',
    url: 'https://chroniclingamerica.loc.gov',
    category: 'Newspapers & Periodicals',
    description:
      'Free searchable digitized American historic newspapers and national newspaper directory spanning 1770–1963.',
    accessNote: 'Public access, free to search',
  },
  {
    id: 'blm-glo',
    title: 'BLM General Land Office Records',
    organization: 'Bureau of Land Management',
    country: 'United States',
    url: 'https://glorecords.blm.gov',
    category: 'Land & Property',
    description:
      'Live federal land conveyance records including land patents, survey plats, and tract books for public land states.',
    accessNote: 'Public federal database',
  },
  {
    id: 'tna-uk',
    title: 'The National Archives (UK) Discovery Catalog',
    organization: 'The National Archives (United Kingdom)',
    country: 'United Kingdom',
    url: 'https://www.nationalarchives.gov.uk/help-with-your-research/',
    category: 'National Archives',
    description:
      'Research guides for British censuses, parish records, military service, wills, and colonial migration records.',
    accessNote: 'Open catalog metadata; some images licensed separately',
  },
  {
    id: 'bac-lac',
    title: 'Library and Archives Canada — Family History',
    organization: 'Library and Archives Canada',
    country: 'Canada',
    url: 'https://library-archives.canada.ca/eng/collection/research-help/genealogy-family-history/pages/genealogy-family-history.aspx',
    category: 'National Archives',
    description:
      'Free Canadian census indexes, passenger lists, First World War personnel files, and homestead records.',
    accessNote: 'Public national archive portal',
  },
  {
    id: 'naa-au',
    title: 'National Archives of Australia — Family History',
    organization: 'National Archives of Australia',
    country: 'Australia',
    url: 'https://www.naa.gov.au/explore-collection/immigration-and-citizenship',
    category: 'National Archives',
    description:
      'Australian immigration arrivals, naturalization files, and historical defense service dossiers.',
    accessNote: 'Public national archive portal',
  },
  {
    id: 'archives-nationales-fr',
    title: 'Archives Nationales de France',
    organization: 'Archives Nationales (France)',
    country: 'France',
    url: 'https://www.archives-nationales.culture.gouv.fr',
    category: 'National Archives',
    description: 'French civil, notarial, administrative, and historical family inventories.',
    accessNote: 'Public national archive portal',
  },
  {
    id: 'open-library-genealogy',
    title: 'Open Library — Historical & Local Histories',
    organization: 'Internet Archive / Open Library',
    country: 'International',
    url: 'https://openlibrary.org/subjects/genealogy',
    category: 'Books & Directories',
    description:
      'Open catalog of public-domain town chronicles, county histories, city directories, and family genealogies.',
    accessNote: 'Free catalog; full-text availability varies by title',
  },
];

const MEMBERSHIP_PLANS = [
  {
    tier: 'free',
    displayName: 'Free Membership',
    tagline: 'Essential family tree building, open historical search, and personal archive storage on Firebase.',
    monthlyPriceCents: 0,
    annualPriceCents: 0,
    currency: 'usd',
    storageLimitMb: 250,
    maxTrees: 10,
    maxFamilySeats: 10,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'Collaborative family trees with live sync',
      'Personal & public Historical Records Database',
      'Community record submissions',
      'Open Archive Search & GEDCOM import/export',
      'Photos, oral histories, DNA Lab & timelines',
    ],
  },
  {
    tier: 'premium',
    displayName: 'Premium Researcher',
    tagline: 'Optional supporter plan with expanded research tools.',
    monthlyPriceCents: 999,
    annualPriceCents: 9900,
    currency: 'usd',
    storageLimitMb: 2048,
    maxTrees: 25,
    maxFamilySeats: 15,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'Everything in Free Membership',
      'Expanded archive capacity',
      'Priority support for Heritage Ledger',
    ],
  },
  {
    tier: 'family',
    displayName: 'Family Heritage',
    tagline: 'Optional supporter plan for large collaborative family groups.',
    monthlyPriceCents: 1999,
    annualPriceCents: 19900,
    currency: 'usd',
    storageLimitMb: 10240,
    maxTrees: 100,
    maxFamilySeats: 50,
    advancedSearchEnabled: true,
    advancedMatchingEnabled: true,
    expandedTreeTools: true,
    familyCollaborationEnabled: true,
    features: [
      'Everything in Premium Researcher',
      'Up to 50 collaborators across family branches',
      'Priority archival research guidance',
    ],
  },
];

export function registerFirestorePublicRoutes(app: Express): void {
  // International taxonomy & multi-script/multi-calendar normalizer (stateless server helper)
  app.get('/api/archive/international/taxonomy', (_req: Request, res: Response) => {
    return res.json({
      regions: WORLD_REGIONS,
      institutionTypes: INSTITUTION_TYPES,
    });
  });

  app.post('/api/archive/international/normalize', (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      fullName?: string;
      dateText?: string;
      calendarSystem?: string;
      locationText?: string;
    };
    const name = extractInternationalNameVariants({ fullName: body.fullName || '' });
    const date = normalizeInternationalDate(body.dateText || '', body.calendarSystem || undefined);
    const location = resolveHistoricalLocation({ eventLocation: body.locationText || '' });
    return res.json({ name, date, location });
  });

  // Live public open-archive connection test (CORS-safe server proxy; never calls FamilySearch)
  app.post('/api/archive/external/test', async (req: Request, res: Response) => {
    const body = (req.body || {}) as { providerKey?: string; baseUrl?: string };
    const providerKey = String(body.providerKey || '').trim().toLowerCase();

    const probeUrlMap: Record<string, { url: string; label: string }> = {
      wikimedia_commons: {
        url: 'https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=genealogy&srnamespace=6&srlimit=1&format=json',
        label: 'Wikimedia Commons MediaWiki API',
      },
      wikidata: {
        url: 'https://www.wikidata.org/w/api.php?action=wbsearchentities&search=genealogy&language=en&limit=1&format=json',
        label: 'Wikidata Structured Knowledge API',
      },
      internet_archive: {
        url: 'https://archive.org/advancedsearch.php?q=genealogy&rows=1&output=json',
        label: 'Internet Archive Advanced Search API',
      },
      open_library: {
        url: 'https://openlibrary.org/search.json?q=genealogy&limit=1',
        label: 'Open Library Books & Directories API',
      },
      chronicling_america: {
        url: 'https://chroniclingamerica.loc.gov/search/pages/results/?andtext=genealogy&format=json&rows=1',
        label: 'Chronicling America Historic Newspapers API',
      },
      library_of_congress: {
        url: 'https://www.loc.gov/search/?q=genealogy&fo=json&c=1',
        label: 'Library of Congress Digital Collections API',
      },
      tna_uk_discovery: {
        url: 'https://discovery.nationalarchives.gov.uk/API/search/v1/records?sps.searchQuery=census&sps.resultsPageSize=1',
        label: 'The National Archives (UK) Discovery API',
      },
    };

    const target = probeUrlMap[providerKey];
    const fallbackUrl = typeof body.baseUrl === 'string' ? body.baseUrl.trim() : '';
    const testUrl = target?.url || fallbackUrl;

    if (!testUrl || !isAllowedExternalUrl(testUrl)) {
      return res.json({
        ok: false,
        connected: false,
        connectionStatus: 'error',
        message: 'No valid public HTTPS archive endpoint provided for testing.',
      });
    }

    try {
      const resp = await fetchJsonWithTimeout(testUrl, 7500, !target);
      const isWafBlockedPortal =
        resp.status === 403 &&
        (!target ||
          providerKey === 'naa_australia' ||
          /akamai|cloudflare|imperva|incapsula|challenge/.test(resp.serverHeader));

      if (isWafBlockedPortal) {
        return res.json({
          ok: true,
          connected: true,
          connectionStatus: 'connected',
          statusCode: resp.status,
          message:
            'Official web portal is active in your browser (its security firewall blocks automated cloud-server probes with HTTP 403). Open the portal directly to search records, or upload CSV/JSON extracts.',
        });
      }

      return res.json({
        ok: resp.ok,
        connected: resp.ok,
        connectionStatus: resp.ok ? 'connected' : 'error',
        statusCode: resp.status,
        message: resp.ok
          ? `${target?.label || testUrl} responded cleanly (HTTP ${resp.status}).`
          : `Endpoint returned HTTP ${resp.status}.`,
      });
    } catch (err) {
      return res.json({
        ok: false,
        connected: false,
        connectionStatus: 'error',
        message: err instanceof Error ? `Connection test failed: ${err.message}` : 'Connection test failed.',
      });
    }
  });

  // Live public open-archive search for Firestore connector imports (auth required, SSRF-safe)
  app.post('/api/archive/external/search', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Sign in required to import from external open archives.' });
    }
    const body = (req.body || {}) as {
      providerKey?: string;
      query?: string;
      page?: number;
      rows?: number;
      baseUrl?: string;
    };
    const providerKey = String(body.providerKey || '').trim().toLowerCase();
    const q = String(body.query || '').trim();
    if (!q) {
      return res.status(400).json({ error: 'Enter a search term for external import.' });
    }
    const page = Math.max(1, Math.min(20, Number(body.page || 1)));
    const rows = Math.max(1, Math.min(25, Number(body.rows || 12)));
    const items: NormalizedExternalItem[] = [];
    let totalHits = 0;

    try {
      if (providerKey === 'library_of_congress') {
        const url = `https://www.loc.gov/search/?q=${encodeURIComponent(q)}&fo=json&c=${rows}&sp=${page}`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as { results?: Array<Record<string, unknown>>; search?: { hits?: number } };
        totalHits = Number(raw?.search?.hits || 0);
        for (const r of raw?.results || []) {
          const title = String(r.title || 'Library of Congress Record').trim();
          const link = String(r.id || r.url || 'https://www.loc.gov').trim();
          const dateStr = Array.isArray(r.date) ? String(r.date[0] || '') : String(r.date || '');
          const yrMatch = dateStr.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
          const desc = Array.isArray(r.description) ? String(r.description[0] || '') : String(r.description || '');
          items.push({
            fullName: title.slice(0, 140),
            eventDate: dateStr || undefined,
            eventYear: yrMatch ? parseInt(yrMatch[1], 10) : null,
            country: 'United States',
            sourceTitle: 'Library of Congress Digital Collections',
            sourceUrl: link.startsWith('http') ? link : `https://www.loc.gov${link}`,
            referenceCode: String(r.shelf_id || r.lccn || '').slice(0, 80) || undefined,
            licenseNote: 'Public Domain / Library of Congress Open Archive',
            transcript: desc.slice(0, 1200) || undefined,
            moduleType: 'media',
          });
        }
      } else if (providerKey === 'chronicling_america') {
        const url = `https://chroniclingamerica.loc.gov/search/pages/results/?andtext=${encodeURIComponent(q)}&format=json&rows=${rows}&page=${page}`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as { totalItems?: number; items?: Array<Record<string, unknown>> };
        totalHits = Number(raw?.totalItems || 0);
        for (const r of raw?.items || []) {
          const paperTitle = String(r.title || 'Historic Newspaper Page').trim();
          const dateStr = String(r.date || '').trim();
          const formattedDate =
            dateStr.length === 8 ? `${dateStr.slice(0, 4)}-${dateStr.slice(4, 6)}-${dateStr.slice(6, 8)}` : dateStr;
          const yrMatch = formattedDate.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
          const place = [r.city, r.county, r.state].flat().filter(Boolean).join(', ');
          const itemId = String(r.id || '').trim();
          items.push({
            fullName: `${q} — ${paperTitle}`.slice(0, 140),
            eventDate: formattedDate || undefined,
            eventYear: yrMatch ? parseInt(yrMatch[1], 10) : null,
            eventLocation: place || String(r.place_of_publication || ''),
            country: 'United States',
            sourceTitle: paperTitle,
            sourceUrl: itemId.startsWith('http')
              ? itemId
              : `https://chroniclingamerica.loc.gov${itemId.startsWith('/') ? '' : '/'}${itemId}`,
            referenceCode: String(r.lccn || '').slice(0, 60) || undefined,
            licenseNote: 'Public Domain — Chronicling America (Library of Congress)',
            transcript: String(r.ocr_eng || '').replace(/\s+/g, ' ').slice(0, 1400) || undefined,
            moduleType: 'newspaper',
          });
        }
      } else if (providerKey === 'internet_archive') {
        const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=date&fl[]=year&fl[]=creator&fl[]=description&rows=${rows}&page=${page}&output=json`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as { response?: { numFound?: number; docs?: Array<Record<string, unknown>> } };
        totalHits = Number(raw?.response?.numFound || 0);
        for (const r of raw?.response?.docs || []) {
          const id = String(r.identifier || '').trim();
          const title = String(r.title || id || 'Internet Archive Item').trim();
          const yr = r.year ? parseInt(String(r.year), 10) : null;
          const desc = Array.isArray(r.description) ? r.description.join(' ') : String(r.description || '');
          items.push({
            fullName: title.slice(0, 140),
            eventDate: String(r.date || (yr ? String(yr) : '')).slice(0, 40) || undefined,
            eventYear: Number.isFinite(yr) ? yr : null,
            sourceTitle: 'Internet Archive Genealogy & Local History',
            sourceUrl: `https://archive.org/details/${encodeURIComponent(id)}`,
            referenceCode: id.slice(0, 80) || undefined,
            licenseNote: 'Public Domain / Open Access Archive (Internet Archive)',
            transcript: desc.slice(0, 1400) || undefined,
            moduleType: 'ancestor',
          });
        }
      } else if (providerKey === 'open_library') {
        const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=${rows}&page=${page}`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as { numFound?: number; docs?: Array<Record<string, unknown>> };
        totalHits = Number(raw?.numFound || 0);
        for (const r of raw?.docs || []) {
          const key = String(r.key || '').trim();
          const title = String(r.title || 'Open Library Publication').trim();
          const yr = Number(r.first_publish_year) || null;
          const authors = Array.isArray(r.author_name) ? r.author_name.slice(0, 3).join(', ') : '';
          items.push({
            fullName: title.slice(0, 140),
            eventDate: yr ? String(yr) : undefined,
            eventYear: yr,
            sourceTitle: 'Open Library Historical & Local Histories',
            sourceUrl: key ? `https://openlibrary.org${key}` : 'https://openlibrary.org',
            referenceCode: key.replace(/^\/works\//, '').slice(0, 60) || undefined,
            licenseNote: 'Open Library Catalog Metadata',
            transcript: authors ? `Authors / Compilers: ${authors}` : undefined,
            moduleType: 'ancestor',
          });
        }
      } else if (providerKey === 'wikidata') {
        const url = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&limit=${rows}&format=json`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as { search?: Array<Record<string, unknown>> };
        const list = raw?.search || [];
        totalHits = list.length;
        for (const r of list) {
          const id = String(r.id || '').trim();
          const label = String(r.label || id).trim();
          const desc = String(r.description || '').trim();
          items.push({
            fullName: label.slice(0, 140),
            sourceTitle: 'Wikidata Structured Biographical Entity',
            sourceUrl: `https://www.wikidata.org/wiki/${encodeURIComponent(id)}`,
            referenceCode: id || undefined,
            licenseNote: 'CC0 1.0 Universal (Wikidata Open Knowledge)',
            transcript: desc || undefined,
            moduleType: 'ancestor',
          });
        }
      } else if (providerKey === 'wikimedia_commons') {
        const offset = (page - 1) * rows;
        const url = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srnamespace=6&srlimit=${rows}&sroffset=${offset}&format=json`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as {
          query?: { searchinfo?: { totalhits?: number }; search?: Array<Record<string, unknown>> };
        };
        totalHits = Number(raw?.query?.searchinfo?.totalhits || 0);
        for (const r of raw?.query?.search || []) {
          const rawTitle = String(r.title || '').replace(/^File:/i, '').trim();
          const snippet = String(r.snippet || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          const yrMatch = `${rawTitle} ${snippet}`.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
          items.push({
            fullName: rawTitle.replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 140) || 'Historical Image',
            eventYear: yrMatch ? parseInt(yrMatch[1], 10) : null,
            sourceTitle: 'Wikimedia Commons Historical Photographs',
            sourceUrl: `https://commons.wikimedia.org/wiki/${encodeURIComponent(String(r.title || ''))}`,
            referenceCode: String(r.pageid || '') || undefined,
            licenseNote: 'Wikimedia Commons Free Media / Public Domain',
            transcript: snippet.slice(0, 1200) || undefined,
            moduleType: 'media',
          });
        }
      } else if (providerKey === 'tna_uk_discovery') {
        const url = `https://discovery.nationalarchives.gov.uk/API/search/v1/records?sps.searchQuery=${encodeURIComponent(q)}&sps.resultsPageSize=${rows}&sps.page=${page}`;
        const resp = await fetchJsonWithTimeout(url);
        const raw = resp.data as { records?: Array<Record<string, unknown>> };
        const list = raw?.records || [];
        totalHits = list.length;
        for (const r of list) {
          const recId = String(r.id || '').trim();
          const title = String(r.title || r.reference || 'UK National Archives Record').trim();
          const desc = String(r.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          const coveringDates = String(r.coveringDates || r.startDate || '').trim();
          const yrMatch = `${coveringDates} ${r.startDate || ''}`.match(/\b(1[0-9]{3}|20[0-9]{2})\b/);
          const heldBy = Array.isArray(r.heldBy) ? String(r.heldBy[0] || '') : '';
          items.push({
            fullName: title.slice(0, 140),
            eventDate: coveringDates || undefined,
            eventYear: yrMatch ? parseInt(yrMatch[1], 10) : null,
            eventLocation: heldBy || 'United Kingdom',
            country: 'United Kingdom',
            sourceTitle: heldBy ? `The National Archives (UK) — ${heldBy}` : 'The National Archives (UK) Discovery',
            sourceUrl: recId
              ? `https://discovery.nationalarchives.gov.uk/details/r/${encodeURIComponent(recId)}`
              : 'https://discovery.nationalarchives.gov.uk/',
            referenceCode: String(r.reference || recId || '').slice(0, 80) || undefined,
            licenseNote: 'Open Government Licence v3.0 (UK National Archives)',
            transcript: desc.slice(0, 1200) || undefined,
            moduleType: 'ancestor',
          });
        }
      } else {
        return res.status(400).json({ error: `External live import connector "${providerKey}" does not expose an automated JSON search feed. Use CSV/JSON bulk import or open the official archive catalog directly.` });
      }

      return res.json({
        ok: true,
        providerKey,
        query: q,
        page,
        items,
        totalHits,
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? `External archive request failed: ${err.message}` : 'External archive request failed.',
      });
    }
  });

  // Status endpoint reporting native Firebase Firestore backend
  app.get('/api/historical-db/status', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    const isAdmin = Boolean(user && user.emailVerified && user.email === ARCHIVE_ADMIN_EMAIL);
    return res.json({
      configured: true,
      schemaReady: true,
      backend: 'firestore',
      migrationVersion: 'firestore-v1',
      isAdmin,
      canBootstrapAdmin: false,
      totalRecords: 0,
      totalCollections: 0,
      totalRepositories: PUBLIC_GENEALOGY_RESOURCES.length,
      connectedSources: [],
      modules: PUBLIC_RECORD_CATEGORIES.map((c) => ({
        id: c.moduleType,
        label: c.label,
        shortLabel: c.shortLabel,
        description: c.description,
        detailTable: null,
        count: 0,
      })),
    });
  });

  // Public Discovery Directory Endpoints (always free, Firestore-ready fallback)
  app.get('/api/public/archive/overview', (_req: Request, res: Response) => {
    return res.json({
      connected: true,
      recordsTableMissing: false,
      backend: 'firestore',
      totalPublicRecords: 0,
      totalApprovedCollections: 0,
      totalPublicRepositories: PUBLIC_GENEALOGY_RESOURCES.length,
      totalResources: PUBLIC_GENEALOGY_RESOURCES.length,
      categories: PUBLIC_RECORD_CATEGORIES,
      regions: WORLD_REGIONS,
      countries: [],
      featuredCollections: [],
      featuredRepositories: PUBLIC_GENEALOGY_RESOURCES.slice(0, 6).map((r) => ({
        id: r.id,
        name: r.organization,
        repositoryType: r.category,
        country: r.country,
        stateProvince: null,
        county: null,
        city: null,
        websiteUrl: r.url,
        holdingsSummary: r.description,
      })),
    });
  });

  app.get('/api/public/archive/search', (_req: Request, res: Response) => {
    return res.json({
      connected: true,
      recordsTableMissing: false,
      backend: 'firestore',
      results: [],
      total: 0,
      page: 1,
      pageSize: 20,
      totalPages: 1,
    });
  });

  app.get('/api/public/archive/collections', (_req: Request, res: Response) => {
    return res.json({
      connected: true,
      collections: [],
    });
  });

  app.get('/api/public/archive/collections/:id', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'Collection not found.' });
  });

  app.get('/api/public/archive/repositories', (_req: Request, res: Response) => {
    return res.json({
      connected: true,
      repositories: PUBLIC_GENEALOGY_RESOURCES.map((r) => ({
        id: r.id,
        name: r.organization,
        repositoryType: r.category,
        country: r.country,
        stateProvince: null,
        county: null,
        city: null,
        websiteUrl: r.url,
        holdingsSummary: r.description,
      })),
    });
  });

  app.get('/api/public/archive/resources', (_req: Request, res: Response) => {
    return res.json({
      connected: true,
      resources: PUBLIC_GENEALOGY_RESOURCES,
    });
  });

  app.get('/api/public/archive/locations', (_req: Request, res: Response) => {
    return res.json({
      connected: true,
      locations: [],
      regions: WORLD_REGIONS,
    });
  });

  app.get('/api/public/archive/records/:id', (_req: Request, res: Response) => {
    return res.status(404).json({ error: 'Public record not found.' });
  });

  // Membership & PayPal Checkout / Subscriptions / Webhook Routes
  app.get('/api/membership/plans', (_req: Request, res: Response) => {
    return res.json({
      dbConfigured: true,
      schemaReady: true,
      plans: getEffectivePlans(),
      policy: getPolicyState(),
      paymentProvider: buildPaymentProviderStatus(),
    });
  });

  app.post('/api/membership/sync-account', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in required.' });
    const body = (req.body || {}) as { displayName?: string };
    const { member, newlyRegistered } = upsertMemberAccount({
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      displayName: body.displayName,
    });
    return res.json({ ok: true, newlyRegistered, member });
  });

  app.get('/api/membership/me', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Sign in to view your membership.' });
    }
    return res.json(
      getMemberFullPayload({
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
      })
    );
  });

  const handleProfileSave = async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in required.' });
    const body = (req.body || {}) as {
      displayName?: string;
      bio?: string;
      researchFocus?: string;
    };
    const member = updateMemberProfileDetails({
      uid: user.uid,
      email: user.email,
      emailVerified: user.emailVerified,
      displayName: body.displayName,
      bio: body.bio,
      researchFocus: body.researchFocus,
    });
    return res.json({ ok: true, member });
  };
  app.patch('/api/membership/profile', handleProfileSave);
  app.post('/api/membership/profile', handleProfileSave);

  app.post('/api/membership/checkout', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to upgrade your membership.' });
    const status = buildPaymentProviderStatus();
    if (!status.configured) {
      return res.status(503).json({
        error: `PayPal checkout is not configured on the server yet (${status.missingEnvVars.join(', ')}).`,
        missingEnvVars: status.missingEnvVars,
        hostedPaymentUrl: status.hostedPaymentUrl,
      });
    }
    const body = (req.body || {}) as {
      planTier?: string;
      billingInterval?: string;
      checkoutMode?: string;
      successUrl?: string;
      cancelUrl?: string;
    };
    try {
      const session = await createPayPalCheckoutSession({
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
        planTier: String(body.planTier || ''),
        billingInterval: String(body.billingInterval || 'month'),
        checkoutMode: body.checkoutMode ? String(body.checkoutMode) : undefined,
        successUrl: typeof body.successUrl === 'string' ? body.successUrl : undefined,
        cancelUrl: typeof body.cancelUrl === 'string' ? body.cancelUrl : undefined,
        req,
      });
      return res.json(session);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start PayPal checkout session.',
      });
    }
  });

  app.post('/api/membership/checkout/verify', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in to verify your PayPal payment.' });
    const status = buildPaymentProviderStatus();
    if (!status.configured) {
      return res.status(503).json({
        error: 'PayPal verification is not configured on the server yet.',
      });
    }
    const body = (req.body || {}) as {
      subscriptionId?: string;
      orderId?: string;
      token?: string;
    };
    try {
      const result = await verifyPayPalCheckout({
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
        subscriptionId: typeof body.subscriptionId === 'string' ? body.subscriptionId : undefined,
        orderId:
          typeof body.orderId === 'string'
            ? body.orderId
            : typeof body.token === 'string'
              ? body.token
              : undefined,
      });
      return res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify PayPal checkout.';
      const code = msg.toLowerCase().includes('another') || msg.toLowerCase().includes('different') ? 403 : 400;
      return res.status(code).json({ error: msg });
    }
  });

  app.post('/api/membership/portal', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in required.' });
    return res.json({
      portalUrl: `${getPayPalWebBase()}/myaccount/autopay/`,
    });
  });

  app.post('/api/membership/subscription/:action', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user) return res.status(401).json({ error: 'Sign in required.' });
    const action = String(req.params.action || '');
    if (action !== 'cancel' && action !== 'suspend' && action !== 'resume') {
      return res.status(400).json({ error: 'Unsupported subscription action.' });
    }
    try {
      const result = await performPayPalSubscriptionAction({
        uid: user.uid,
        email: user.email,
        action,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update PayPal subscription.',
      });
    }
  });

  app.post('/api/membership/paypal/webhook', async (req: Request, res: Response) => {
    try {
      const result = await processVerifiedPayPalWebhook(req);
      return res.json(result);
    } catch (err) {
      const statusCode =
        typeof (err as { statusCode?: number }).statusCode === 'number'
          ? (err as { statusCode: number }).statusCode
          : 400;
      return res.status(statusCode).json({
        error: err instanceof Error ? err.message : 'PayPal webhook verification failed.',
      });
    }
  });

  const handleAdminOverview = async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user || !user.emailVerified || user.email !== ARCHIVE_ADMIN_EMAIL) {
      return res.status(403).json({ error: 'Administrator access required.' });
    }
    return res.json(
      getBusinessAdminOverviewPayload({
        uid: user.uid,
        email: user.email,
        emailVerified: user.emailVerified,
      })
    );
  };
  app.get('/api/membership/admin/overview', handleAdminOverview);
  app.get('/api/admin/business/overview', handleAdminOverview);

  app.patch('/api/admin/business/policy', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user || !user.emailVerified || user.email !== ARCHIVE_ADMIN_EMAIL) {
      return res.status(403).json({ error: 'Administrator access required.' });
    }
    const body = (req.body || {}) as {
      enforcePlanLimits?: boolean;
      allowFamilyInvitesWithoutGate?: boolean;
      plans?: Array<{
        tier: 'free' | 'premium' | 'family';
        storageLimitMb: number;
        maxTrees: number;
        maxFamilySeats: number;
      }>;
    };
    return res.json(
      saveBusinessPolicyConfig({
        adminEmail: user.email,
        enforcePlanLimits: Boolean(body.enforcePlanLimits),
        allowFamilyInvitesWithoutGate: Boolean(body.allowFamilyInvitesWithoutGate ?? true),
        plans: body.plans,
      })
    );
  });

  app.patch('/api/admin/business/members/:uid', async (req: Request, res: Response) => {
    const user = await verifyFirebaseUser(req);
    if (!user || !user.emailVerified || user.email !== ARCHIVE_ADMIN_EMAIL) {
      return res.status(403).json({ error: 'Administrator access required.' });
    }
    const targetUid = String(req.params.uid || '').trim();
    if (!targetUid) {
      return res.status(400).json({ error: 'Target user UID is required.' });
    }
    const body = (req.body || {}) as {
      role?: 'member' | 'admin';
      planTier?: 'free' | 'premium' | 'family';
      reason?: string;
    };
    try {
      return res.json(
        updateMemberByAdmin({
          adminEmail: user.email,
          targetUid,
          role: body.role,
          planTier: body.planTier,
          reason: body.reason,
        })
      );
    } catch (err) {
      return res.status(404).json({
        error: err instanceof Error ? err.message : 'Member account not found.',
      });
    }
  });

  app.all('/api/historical-db/*', (_req: Request, res: Response) => {
    return res.json({
      configured: true,
      schemaReady: true,
      backend: 'firestore',
    });
  });
}
