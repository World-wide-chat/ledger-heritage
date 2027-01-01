import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isLikelyLiving } from './genealogyMatching.ts';
import { WORLD_REGIONS } from './internationalGenealogy.ts';

export interface PublicDiscoveryRouteDeps {
  getSupabaseClient: () => SupabaseClient | null;
  isUuid: (val: string) => boolean;
  cleanStr: (val: unknown, maxLen: number) => string;
}

export interface PublicCategoryDefinition {
  id: string;
  label: string;
  shortLabel: string;
  moduleType: string;
  description: string;
}

export interface PublicResourceDefinition {
  id: string;
  title: string;
  organization: string;
  country: string;
  url: string;
  category: string;
  description: string;
  accessNote: string;
}

export const PUBLIC_RECORD_CATEGORIES: PublicCategoryDefinition[] = [
  {
    id: 'census',
    label: 'Census & Household Schedules',
    shortLabel: 'Census',
    moduleType: 'census',
    description: 'Federal, state, and international historical population enumerations documenting households, ages, occupations, and origins.',
  },
  {
    id: 'vital',
    label: 'Birth, Marriage & Death Records',
    shortLabel: 'Vital Records',
    moduleType: 'vital',
    description: 'Civil vital registrations, certificates, and historical indexes for deceased individuals cleared for public archival access.',
  },
  {
    id: 'military',
    label: 'Military & Veteran Records',
    shortLabel: 'Military',
    moduleType: 'military',
    description: 'Historical draft registrations, service rosters, pension files, and military memorials documenting past conflicts.',
  },
  {
    id: 'immigration',
    label: 'Immigration & Passenger Manifests',
    shortLabel: 'Immigration',
    moduleType: 'immigration',
    description: 'Ship passenger lists, border crossing manifests, and naturalization indexes tracing historic migration routes.',
  },
  {
    id: 'burial',
    label: 'Cemetery & Burial Registers',
    shortLabel: 'Cemeteries',
    moduleType: 'burial',
    description: 'Public burial registers, memorial transcriptions, and cemetery plots preserving final resting places.',
  },
  {
    id: 'newspaper',
    label: 'Historical Newspapers & Obituaries',
    shortLabel: 'Newspapers',
    moduleType: 'newspaper',
    description: 'Digitized public-domain newspapers, obituaries, marriage notices, and historical community announcements.',
  },
  {
    id: 'church',
    label: 'Church & Parish Registers',
    shortLabel: 'Church',
    moduleType: 'church',
    description: 'Historical parish baptisms, christenings, confirmations, marriages, and burial registers open to research.',
  },
  {
    id: 'land_probate',
    label: 'Land Deeds, Wills & Probate',
    shortLabel: 'Land & Probate',
    moduleType: 'land_probate',
    description: 'Historical property deeds, land grants, wills, estate inventories, and county tax rolls.',
  },
  {
    id: 'media',
    label: 'Historical Photographs & Documents',
    shortLabel: 'Photos & Docs',
    moduleType: 'media',
    description: 'Public-domain archival photographs, maps, letters, and certificates with confirmed usage permissions.',
  },
  {
    id: 'ancestor',
    label: 'Historical Biographies & Ancestor Indexes',
    shortLabel: 'Biographies',
    moduleType: 'ancestor',
    description: 'Publicly documented historical profiles and approved ancestor indexes.',
  },
];

export const PUBLIC_GENEALOGY_RESOURCES: PublicResourceDefinition[] = [
  {
    id: 'nara',
    title: 'U.S. National Archives Genealogy Resources',
    organization: 'National Archives and Records Administration (NARA)',
    country: 'United States',
    url: 'https://www.archives.gov/research/genealogy',
    category: 'Federal Archives',
    description: 'Official guides to U.S. census schedules, military service and pension files, immigration manifests, and naturalization records.',
    accessNote: 'Public federal archive portal',
  },
  {
    id: 'loc-chronicling-america',
    title: 'Chronicling America Historic Newspapers',
    organization: 'Library of Congress',
    country: 'United States',
    url: 'https://chroniclingamerica.loc.gov',
    category: 'Newspapers & Periodicals',
    description: 'Free searchable digitized American historic newspapers and national newspaper directory spanning 1770–1963.',
    accessNote: 'Public access, free to search',
  },
  {
    id: 'blm-glo',
    title: 'BLM General Land Office Records',
    organization: 'Bureau of Land Management',
    country: 'United States',
    url: 'https://glorecords.blm.gov',
    category: 'Land & Property',
    description: 'Live federal land conveyance records including land patents, survey plats, and tract books for public land states.',
    accessNote: 'Public federal database',
  },
  {
    id: 'tna-uk',
    title: 'The National Archives (UK) Discovery Catalog',
    organization: 'The National Archives (United Kingdom)',
    country: 'United Kingdom',
    url: 'https://www.nationalarchives.gov.uk/help-with-your-research/',
    category: 'National Archives',
    description: 'Research guides for British censuses, parish records, military service, wills, and colonial migration records.',
    accessNote: 'Open catalog metadata; some images licensed separately',
  },
  {
    id: 'bac-lac',
    title: 'Library and Archives Canada — Family History',
    organization: 'Library and Archives Canada',
    country: 'Canada',
    url: 'https://library-archives.canada.ca/eng/collection/research-help/genealogy-family-history/pages/genealogy-family-history.aspx',
    category: 'National Archives',
    description: 'Free Canadian census indexes, passenger lists, First World War personnel files, and homestead records.',
    accessNote: 'Public national archive portal',
  },
  {
    id: 'naa-au',
    title: 'National Archives of Australia — Family History',
    organization: 'National Archives of Australia',
    country: 'Australia',
    url: 'https://www.naa.gov.au/explore-collection/immigration-and-citizenship',
    category: 'National Archives',
    description: 'Australian immigration arrivals, naturalization files, and historical defense service dossiers.',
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
    description: 'Open catalog of public-domain town chronicles, county histories, city directories, and family genealogies.',
    accessNote: 'Free catalog; full-text availability varies by title',
  },
];

const PUBLIC_MODULE_SET = new Set(PUBLIC_RECORD_CATEGORIES.map((c) => c.moduleType));
const WORLD_REGION_ID_SET = new Set<string>(WORLD_REGIONS.map((r) => r.id));

/**
 * Escape XML special characters for safe sitemap generation.
 */
export function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Sanitize untrusted search text before embedding inside PostgREST ilike filters.
 * Strips wildcards, delimiters, and punctuation that could alter filter logic.
 */
export function sanitizeSearchToken(raw: string, maxLen = 80): string {
  return String(raw || '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Detect missing-table PostgREST errors so public routes degrade honestly instead of crashing.
 */
function isMissingRelationError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Resolve canonical public origin from APP_URL or incoming request host.
 */
export function resolvePublicOrigin(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https?:\/\//i.test(configured)) {
    return configured;
  }
  const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const proto = protoHeader === 'http' ? 'http' : 'https';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`.replace(/\/+$/, '');
}

/**
 * Build a clear, standardized genealogical source citation strictly from public metadata.
 */
export function formatPublicSourceCitation(record: {
  full_name?: string | null;
  module_type?: string | null;
  source_title?: string | null;
  repository_name?: string | null;
  collection_title?: string | null;
  reference_code?: string | null;
  event_date?: string | null;
  event_location?: string | null;
  source_url?: string | null;
  license_note?: string | null;
}): string {
  const parts: string[] = [];
  if (record.repository_name) parts.push(`${record.repository_name}.`);
  if (record.collection_title) {
    parts.push(`"${record.collection_title}."`);
  } else if (record.source_title) {
    parts.push(`"${record.source_title}."`);
  } else {
    parts.push('"Heritage Ledger Public Historical Archive."');
  }
  if (record.full_name) {
    const label = record.module_type ? `${record.module_type.replace(/_/g, ' ')} entry for ` : '';
    parts.push(`${label}${record.full_name}`);
  }
  const details: string[] = [];
  if (record.event_date) details.push(record.event_date);
  if (record.event_location) details.push(record.event_location);
  if (record.reference_code) details.push(`Ref. ${record.reference_code}`);
  if (details.length > 0) parts.push(`(${details.join(', ')}).`);
  else if (record.full_name) parts[parts.length - 1] += '.';
  const safeSourceUrl = safeHttpUrl(record.source_url);
  if (safeSourceUrl) {
    parts.push(`Available at ${safeSourceUrl}.`);
  }
  if (record.license_note) {
    parts.push(`Permissions: ${record.license_note}.`);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Strictly verify a record is eligible for public discovery & search engine indexing.
 * Living, private, non-public, quarantined, or unapproved records MUST never pass this check.
 */
export function isRecordPubliclyIndexable(record: Record<string, unknown>): boolean {
  if (record.is_public !== true) return false;
  if (record.is_private === true) return false;
  if (record.is_living === true) return false;
  if (record.quality_status === 'quarantined') return false;
  if (
    isLikelyLiving({
      birthDate: (record.birth_date as string | null) ?? null,
      deathDate: (record.death_date as string | null) ?? null,
    })
  ) {
    return false;
  }
  return true;
}

/**
 * Deduplicate public repositories by normalized name + country so seeded duplicates
 * do not clutter public listings.
 */
function sanitizePublicRepositories(rows: Array<Record<string, unknown>>) {
  const seen = new Set<string>();
  const out: Array<{
    id: string;
    name: string;
    repositoryType: string;
    country: string | null;
    stateProvince: string | null;
    county: string | null;
    city: string | null;
    websiteUrl: string | null;
    holdingsSummary: string | null;
  }> = [];

  for (const row of rows) {
    if (row.is_public === false) continue;
    const name = String(row.name || '').trim();
    if (!name) continue;
    const country = row.country ? String(row.country).trim() : null;
    const dedupeKey = `${name.toLowerCase()}::${(country || '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const rawType = row.repository_type ?? row.repository_level ?? 'archive';
    out.push({
      id: String(row.id || ''),
      name,
      repositoryType: String(rawType),
      country,
      stateProvince: row.state_province ? String(row.state_province) : null,
      county: row.county ? String(row.county) : null,
      city: row.city ? String(row.city) : null,
      websiteUrl: safeHttpUrl(row.website_url),
      holdingsSummary: row.holdings_summary ? String(row.holdings_summary).slice(0, 600) : null,
    });
  }
  return out;
}

function cleanStringArray(val: unknown, maxItems = 10): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((s) => s.length > 0 && s.length <= 120)
    .slice(0, maxItems);
}

/**
 * Project strictly non-sensitive, publicly permissible fields from a database record.
 */
function sanitizePublicRecord(
  row: Record<string, unknown>,
  collectionTitle?: string | null,
  repositoryName?: string | null
) {
  const safeUrl = safeHttpUrl(row.source_url);
  const nameVariants = cleanStringArray(row.name_variants, 10);
  const relatedNames = cleanStringArray(row.related_names, 10);

  return {
    id: String(row.id || ''),
    collectionId: row.collection_id ? String(row.collection_id) : null,
    collectionTitle: collectionTitle || null,
    repositoryName: repositoryName || null,
    moduleType: String(row.module_type || 'ancestor'),
    fullName: String(row.full_name || 'Historical Record'),
    firstName: row.first_name ? String(row.first_name) : null,
    surname: row.surname ? String(row.surname) : null,
    maidenName: row.maiden_name ? String(row.maiden_name) : null,
    nameVariants,
    relatedNames,
    birthYear: typeof row.birth_year === 'number' ? row.birth_year : null,
    birthPlace: row.birth_place ? String(row.birth_place) : null,
    deathYear: typeof row.death_year === 'number' ? row.death_year : null,
    deathPlace: row.death_place ? String(row.death_place) : null,
    eventDate: row.event_date ? String(row.event_date) : null,
    eventYear: typeof row.event_year === 'number' ? row.event_year : null,
    eventLocation: row.event_location ? String(row.event_location) : null,
    country: row.modern_country
      ? String(row.modern_country)
      : row.country
        ? String(row.country)
        : null,
    stateProvince: row.state_province ? String(row.state_province) : null,
    county: row.county ? String(row.county) : null,
    historicalJurisdiction: row.historical_jurisdiction ? String(row.historical_jurisdiction) : null,
    sourceTitle: row.source_title ? String(row.source_title) : null,
    sourceUrl: safeUrl,
    referenceCode: row.reference_code ? String(row.reference_code) : null,
    licenseNote: row.license_note ? String(row.license_note) : null,
    description: row.transcript ? String(row.transcript).slice(0, 1200) : null,
    citation: formatPublicSourceCitation({
      full_name: row.full_name as string | null,
      module_type: row.module_type as string | null,
      source_title: row.source_title as string | null,
      repository_name: repositoryName,
      collection_title: collectionTitle,
      reference_code: row.reference_code as string | null,
      event_date: row.event_date as string | null,
      event_location: row.event_location as string | null,
      source_url: safeUrl,
      license_note: row.license_note as string | null,
    }),
    updatedAt: row.updated_at ? String(row.updated_at) : row.created_at ? String(row.created_at) : null,
  };
}

const PUBLIC_RECORD_SELECT =
  'id, collection_id, repository_id, module_type, full_name, first_name, surname, maiden_name, name_variants, related_names, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, modern_country, state_province, county, historical_jurisdiction, source_title, source_url, reference_code, license_note, transcript, is_public, is_private, is_living, updated_at, created_at';

// Matches live archive_repositories schema (uses repository_type, not repository_level)
const PUBLIC_REPO_SELECT =
  'id, name, repository_type, country, state_province, county, city, website_url, holdings_summary, is_public, updated_at';

export function registerPublicDiscoveryRoutes(app: Express, deps: PublicDiscoveryRouteDeps): void {
  const { getSupabaseClient, isUuid, cleanStr } = deps;

  // 1. Dynamic robots.txt with strict indexing controls (never index private trees, APIs, member profiles, or admin)
  app.get('/robots.txt', (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    const lines = [
      'User-agent: *',
      'Allow: /',
      'Allow: /discover',
      'Allow: /discover/',
      'Disallow: /api/',
      'Disallow: /admin',
      'Disallow: /tree',
      'Disallow: /trees',
      'Disallow: /account',
      'Disallow: /profile',
      'Disallow: /settings',
      'Disallow: /contributions',
      'Disallow: /auth/',
      'Disallow: /member',
      'Disallow: /workspace',
      'Disallow: /research',
      'Disallow: /vault',
      'Disallow: /dna',
      'Disallow: /messages',
      'Disallow: /login',
      'Disallow: /signup',
      '',
      `Sitemap: ${origin}/sitemap.xml`,
      '',
    ];
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(lines.join('\n'));
  });

  // 2. Dynamic sitemap.xml — strictly approved public collections, directories, and public non-living records
  app.get('/sitemap.xml', async (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    const urls: Array<{ loc: string; lastmod?: string; changefreq?: string; priority?: string }> = [
      { loc: `${origin}/`, changefreq: 'weekly', priority: '1.0' },
      { loc: `${origin}/discover`, changefreq: 'daily', priority: '0.9' },
      { loc: `${origin}/discover/collections`, changefreq: 'weekly', priority: '0.8' },
      { loc: `${origin}/discover/archives`, changefreq: 'weekly', priority: '0.8' },
      { loc: `${origin}/discover/resources`, changefreq: 'monthly', priority: '0.7' },
      { loc: `${origin}/discover/locations`, changefreq: 'weekly', priority: '0.8' },
      { loc: `${origin}/discover/countries`, changefreq: 'weekly', priority: '0.8' },
      { loc: `${origin}/discover/categories`, changefreq: 'weekly', priority: '0.8' },
    ];

    for (const cat of PUBLIC_RECORD_CATEGORIES) {
      urls.push({
        loc: `${origin}/discover/categories/${encodeURIComponent(cat.id)}`,
        changefreq: 'weekly',
        priority: '0.7',
      });
    }

    for (const region of WORLD_REGIONS) {
      urls.push({
        loc: `${origin}/discover/regions/${encodeURIComponent(region.id)}`,
        changefreq: 'weekly',
        priority: '0.7',
      });
    }

    const supabase = getSupabaseClient();
    if (supabase) {
      try {
        const [colRes, recRes] = await Promise.all([
          supabase
            .from('historical_collections')
            .select('id, updated_at, approval_status, is_public')
            .eq('is_public', true)
            .limit(500),
          supabase
            .from('historical_records')
            .select('id, updated_at, is_public, is_private, is_living, birth_date, death_date')
            .eq('is_public', true)
            .eq('is_private', false)
            .eq('is_living', false)
            .order('updated_at', { ascending: false })
            .limit(500),
        ]);

        if (!colRes.error) {
          for (const col of (colRes.data || []) as Array<Record<string, unknown>>) {
            if (col.is_public !== true) continue;
            if (col.approval_status && col.approval_status !== 'approved') continue;
            urls.push({
              loc: `${origin}/discover/collections/${encodeURIComponent(String(col.id))}`,
              lastmod: col.updated_at ? String(col.updated_at).slice(0, 10) : undefined,
              changefreq: 'weekly',
              priority: '0.8',
            });
          }
        }

        if (!recRes.error) {
          for (const rec of (recRes.data || []) as Array<Record<string, unknown>>) {
            if (!isRecordPubliclyIndexable(rec)) continue;
            urls.push({
              loc: `${origin}/discover/records/${encodeURIComponent(String(rec.id))}`,
              lastmod: rec.updated_at ? String(rec.updated_at).slice(0, 10) : undefined,
              changefreq: 'monthly',
              priority: '0.6',
            });
          }
        }
      } catch {
        // Return static public directory URLs cleanly if DB query fails
      }
    }

    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls.map((u) => {
        const parts = [`    <loc>${escapeXml(u.loc)}</loc>`];
        if (u.lastmod) parts.push(`    <lastmod>${escapeXml(u.lastmod)}</lastmod>`);
        if (u.changefreq) parts.push(`    <changefreq>${escapeXml(u.changefreq)}</changefreq>`);
        if (u.priority) parts.push(`    <priority>${escapeXml(u.priority)}</priority>`);
        return `  <url>\n${parts.join('\n')}\n  </url>`;
      }),
      '</urlset>',
      '',
    ].join('\n');

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.send(xml);
  });

  // 3. Public Discovery Overview (unauthenticated, strictly approved/public non-living stats)
  app.get('/api/public/archive/overview', async (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'public, max-age=300');

    const supabase = getSupabaseClient();
    const regions = WORLD_REGIONS.map((r) => ({
      id: r.id,
      label: r.label,
      description: r.description,
      countries: r.countries,
    }));

    if (!supabase) {
      return res.json({
        connected: false,
        recordsTableMissing: false,
        totalPublicRecords: 0,
        totalApprovedCollections: 0,
        totalPublicRepositories: 0,
        totalResources: PUBLIC_GENEALOGY_RESOURCES.length,
        categories: PUBLIC_RECORD_CATEGORIES.map((c) => ({ ...c, count: 0 })),
        regions,
        countries: [],
        featuredCollections: [],
        featuredRepositories: [],
      });
    }

    try {
      const [colRes, repoRes, recCountRes, sampleRes] = await Promise.all([
        supabase
          .from('historical_collections')
          .select('id, title, description, category, source_name, source_url, is_public, approval_status, repository_id, created_at')
          .eq('is_public', true)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('archive_repositories')
          .select(PUBLIC_REPO_SELECT)
          .eq('is_public', true)
          .order('name', { ascending: true })
          .limit(200),
        supabase
          .from('historical_records')
          .select('id', { count: 'exact', head: true })
          .eq('is_public', true)
          .eq('is_private', false)
          .eq('is_living', false),
        supabase
          .from('historical_records')
          .select('module_type, country, modern_country')
          .eq('is_public', true)
          .eq('is_private', false)
          .eq('is_living', false)
          .limit(5000),
      ]);

      const recordsTableMissing = isMissingRelationError(recCountRes.error) || isMissingRelationError(sampleRes.error);
      const repositories = repoRes.error
        ? []
        : sanitizePublicRepositories((repoRes.data || []) as Array<Record<string, unknown>>);

      const repoMap = new Map<string, string>();
      for (const repo of repositories) {
        repoMap.set(repo.id, repo.name);
      }

      const approvedCollections = colRes.error
        ? []
        : ((colRes.data || []) as Array<Record<string, unknown>>)
            .filter((c) => c.is_public === true && (!c.approval_status || c.approval_status === 'approved'))
            .map((c) => ({
              id: String(c.id),
              title: String(c.title || 'Historical Collection'),
              description: c.description ? String(c.description) : null,
              category: String(c.category || 'international'),
              sourceName: c.source_name ? String(c.source_name) : null,
              sourceUrl: safeHttpUrl(c.source_url),
              repositoryName: c.repository_id ? repoMap.get(String(c.repository_id)) || null : null,
            }));

      const categoryCounts = new Map<string, number>();
      const countryCounts = new Map<string, number>();
      if (!sampleRes.error) {
        for (const row of (sampleRes.data || []) as Array<Record<string, unknown>>) {
          const mod = String(row.module_type || '');
          if (mod) categoryCounts.set(mod, (categoryCounts.get(mod) || 0) + 1);
          const c = String(row.modern_country || row.country || '').trim();
          if (c) countryCounts.set(c, (countryCounts.get(c) || 0) + 1);
        }
      }

      return res.json({
        connected: true,
        recordsTableMissing,
        totalPublicRecords: recordsTableMissing ? 0 : (recCountRes.count ?? 0),
        totalApprovedCollections: approvedCollections.length,
        totalPublicRepositories: repositories.length,
        totalResources: PUBLIC_GENEALOGY_RESOURCES.length,
        categories: PUBLIC_RECORD_CATEGORIES.map((c) => ({
          ...c,
          count: categoryCounts.get(c.moduleType) || 0,
        })),
        regions,
        countries: Array.from(countryCounts.entries())
          .map(([country, count]) => ({ country, count }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 60),
        featuredCollections: approvedCollections.slice(0, 12),
        featuredRepositories: repositories.slice(0, 8),
      });
    } catch {
      return res.status(500).json({ error: 'Unable to load public archive overview.' });
    }
  });

  // 4. Participating Public Libraries & Archives Directory
  app.get('/api/public/archive/repositories', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'public, max-age=300');
    const supabase = getSupabaseClient();
    if (!supabase) return res.json({ connected: false, repositories: [] });

    const q = cleanStr(req.query.q, 100).toLowerCase();
    const country = cleanStr(req.query.country, 80).toLowerCase();

    try {
      const { data, error } = await supabase
        .from('archive_repositories')
        .select(PUBLIC_REPO_SELECT)
        .eq('is_public', true)
        .order('name', { ascending: true })
        .limit(300);

      if (error) {
        return res.json({ connected: true, tableMissing: isMissingRelationError(error), repositories: [] });
      }

      let list = sanitizePublicRepositories((data || []) as Array<Record<string, unknown>>);
      if (country) {
        list = list.filter((r) => (r.country || '').toLowerCase().includes(country));
      }
      if (q) {
        list = list.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.country || '').toLowerCase().includes(q) ||
            (r.holdingsSummary || '').toLowerCase().includes(q)
        );
      }

      return res.json({ connected: true, tableMissing: false, repositories: list });
    } catch {
      return res.status(500).json({ error: 'Unable to load participating archives.' });
    }
  });

  // 5. Public Genealogy Resources Directory (curated external reference links)
  app.get('/api/public/archive/resources', (_req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.json({ resources: PUBLIC_GENEALOGY_RESOURCES });
  });

  // 6. Public Historical Locations & Communities Index
  app.get('/api/public/archive/locations', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'public, max-age=300');
    const supabase = getSupabaseClient();
    if (!supabase) {
      return res.json({
        connected: false,
        recordsTableMissing: false,
        locations: [],
        regions: WORLD_REGIONS.map((r) => ({ id: r.id, label: r.label, description: r.description, countries: r.countries })),
      });
    }

    const q = cleanStr(req.query.q, 80).toLowerCase();

    try {
      const { data, error } = await supabase
        .from('historical_records')
        .select('country, modern_country, state_province, county, event_location, historical_jurisdiction')
        .eq('is_public', true)
        .eq('is_private', false)
        .eq('is_living', false)
        .limit(5000);

      if (error) {
        return res.json({
          connected: true,
          recordsTableMissing: isMissingRelationError(error),
          locations: [],
          regions: WORLD_REGIONS.map((r) => ({ id: r.id, label: r.label, description: r.description, countries: r.countries })),
        });
      }

      const locMap = new Map<string, { label: string; country: string | null; count: number }>();
      for (const row of (data || []) as Array<Record<string, unknown>>) {
        const country = String(row.modern_country || row.country || '').trim() || null;
        const primary = String(row.event_location || row.county || row.state_province || row.historical_jurisdiction || country || '').trim();
        if (!primary) continue;
        const key = `${primary.toLowerCase()}::${(country || '').toLowerCase()}`;
        const existing = locMap.get(key);
        if (existing) existing.count += 1;
        else locMap.set(key, { label: primary, country, count: 1 });
      }

      let locations = Array.from(locMap.values()).sort((a, b) => b.count - a.count);
      if (q) {
        locations = locations.filter(
          (l) => l.label.toLowerCase().includes(q) || (l.country || '').toLowerCase().includes(q)
        );
      }

      return res.json({
        connected: true,
        recordsTableMissing: false,
        locations: locations.slice(0, 120),
        regions: WORLD_REGIONS.map((r) => ({ id: r.id, label: r.label, description: r.description, countries: r.countries })),
      });
    } catch {
      return res.status(500).json({ error: 'Unable to load public historical locations.' });
    }
  });

  // 7. Public Approved Collections Directory
  app.get('/api/public/archive/collections', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const supabase = getSupabaseClient();
    if (!supabase) return res.json({ connected: false, collections: [] });

    const q = cleanStr(req.query.q, 100).toLowerCase();
    const category = cleanStr(req.query.category, 50);

    try {
      const [colRes, repoRes] = await Promise.all([
        supabase
          .from('historical_collections')
          .select('id, title, description, category, source_name, source_url, is_public, approval_status, repository_id, created_at, updated_at')
          .eq('is_public', true)
          .order('title', { ascending: true })
          .limit(300),
        supabase.from('archive_repositories').select('id, name, country, is_public').eq('is_public', true).limit(300),
      ]);

      const repoMap = new Map<string, { name: string; country: string | null }>();
      if (!repoRes.error) {
        for (const r of (repoRes.data || []) as Array<Record<string, unknown>>) {
          repoMap.set(String(r.id), { name: String(r.name), country: r.country ? String(r.country) : null });
        }
      }

      let list = colRes.error
        ? []
        : ((colRes.data || []) as Array<Record<string, unknown>>)
            .filter((c) => c.is_public === true && (!c.approval_status || c.approval_status === 'approved'))
            .map((c) => {
              const repo = c.repository_id ? repoMap.get(String(c.repository_id)) : undefined;
              return {
                id: String(c.id),
                title: String(c.title || 'Historical Collection'),
                description: c.description ? String(c.description) : null,
                category: String(c.category || 'international'),
                sourceName: c.source_name ? String(c.source_name) : null,
                sourceUrl: safeHttpUrl(c.source_url),
                repositoryName: repo?.name || null,
                repositoryCountry: repo?.country || null,
                updatedAt: c.updated_at ? String(c.updated_at) : null,
              };
            });

      if (category) list = list.filter((c) => c.category === category);
      if (q) {
        list = list.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            (c.description || '').toLowerCase().includes(q) ||
            (c.sourceName || '').toLowerCase().includes(q)
        );
      }

      return res.json({ connected: true, collections: list });
    } catch {
      return res.status(500).json({ error: 'Unable to load public collections.' });
    }
  });

  // 8. Public Single Collection Page + Paginated Approved Non-Living Records
  app.get('/api/public/archive/collections/:id', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Public historical archive database is not configured yet.' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid collection ID.' });

    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(Math.max(Math.floor(Number(req.query.pageSize) || 20), 1), 50);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    try {
      let col: Record<string, unknown> | null = null;
      let colErr: { message?: string } | null = null;

      // Try rich metadata select first; fall back cleanly to core columns if optional columns aren't migrated yet
      const richRes = await supabase
        .from('historical_collections')
        .select('id, title, description, category, source_name, source_url, license_note, date_start_year, date_end_year, country, world_region, historical_period, is_public, approval_status, repository_id, created_at, updated_at')
        .eq('id', req.params.id)
        .eq('is_public', true)
        .maybeSingle();

      if (richRes.error) {
        const basicRes = await supabase
          .from('historical_collections')
          .select('id, title, description, category, source_name, source_url, is_public, approval_status, repository_id, created_at, updated_at')
          .eq('id', req.params.id)
          .eq('is_public', true)
          .maybeSingle();
        col = (basicRes.data as Record<string, unknown> | null) || null;
        colErr = basicRes.error;
      } else {
        col = (richRes.data as Record<string, unknown> | null) || null;
      }

      if (colErr || !col || (col.approval_status && col.approval_status !== 'approved')) {
        return res.status(404).json({ error: 'Public collection not found or not approved for public access.' });
      }

      let repository: Record<string, unknown> | null = null;
      if (col.repository_id) {
        const { data: repo } = await supabase
          .from('archive_repositories')
          .select(PUBLIC_REPO_SELECT)
          .eq('id', col.repository_id)
          .eq('is_public', true)
          .maybeSingle();
        repository = (repo as Record<string, unknown> | null) || null;
      }

      const { data: recRows, count, error: recErr } = await supabase
        .from('historical_records')
        .select(PUBLIC_RECORD_SELECT, { count: 'exact' })
        .eq('collection_id', req.params.id)
        .eq('is_public', true)
        .eq('is_private', false)
        .eq('is_living', false)
        .order('full_name', { ascending: true })
        .range(from, to);

      const safeRecords = recErr
        ? []
        : ((recRows || []) as Array<Record<string, unknown>>)
            .filter((r) => isRecordPubliclyIndexable(r))
            .map((r) => sanitizePublicRecord(r, String(col!.title || ''), repository?.name ? String(repository.name) : null));

      const totalPublicRecords = recErr ? 0 : (count ?? safeRecords.length);

      return res.json({
        collection: {
          id: String(col.id),
          title: String(col.title),
          description: col.description ? String(col.description) : null,
          category: String(col.category || 'international'),
          sourceName: col.source_name ? String(col.source_name) : null,
          sourceUrl: safeHttpUrl(col.source_url),
          licenseNote: col.license_note ? String(col.license_note) : null,
          historicalPeriod: col.historical_period ? String(col.historical_period) : null,
          dateStartYear: typeof col.date_start_year === 'number' ? col.date_start_year : null,
          dateEndYear: typeof col.date_end_year === 'number' ? col.date_end_year : null,
          country: col.country ? String(col.country) : null,
          worldRegion: col.world_region ? String(col.world_region) : null,
          repositoryName: repository?.name ? String(repository.name) : null,
          repositoryCountry: repository?.country ? String(repository.country) : null,
          repositoryWebsiteUrl: safeHttpUrl(repository?.website_url),
          updatedAt: col.updated_at ? String(col.updated_at) : null,
        },
        totalPublicRecords,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(totalPublicRecords / pageSize)),
        records: safeRecords,
      });
    } catch {
      return res.status(500).json({ error: 'Unable to load public collection.' });
    }
  });

  // 9. Paginated Mobile-Friendly Public Archive Search (strictly public, non-private, non-living records)
  app.get('/api/public/archive/search', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const supabase = getSupabaseClient();
    if (!supabase) {
      return res.json({
        connected: false,
        recordsTableMissing: false,
        total: 0,
        page: 1,
        pageSize: 20,
        totalPages: 1,
        results: [],
      });
    }

    const q = sanitizeSearchToken(cleanStr(req.query.q, 100));
    const firstName = sanitizeSearchToken(cleanStr(req.query.firstName, 60));
    const lastName = sanitizeSearchToken(cleanStr(req.query.lastName, 60));
    const location = sanitizeSearchToken(cleanStr(req.query.location, 80));
    const relationship = sanitizeSearchToken(cleanStr(req.query.relationship, 80));
    const category = cleanStr(req.query.category, 40);
    const country = sanitizeSearchToken(cleanStr(req.query.country, 80));
    const region = cleanStr(req.query.region, 50);
    const collectionId = cleanStr(req.query.collectionId, 60);
    const yearFrom = Number(req.query.yearFrom);
    const yearTo = Number(req.query.yearTo);
    const birthYearFrom = Number(req.query.birthYearFrom);
    const birthYearTo = Number(req.query.birthYearTo);
    const deathYearFrom = Number(req.query.deathYearFrom);
    const deathYearTo = Number(req.query.deathYearTo);

    const page = Math.max(1, Math.floor(Number(req.query.page) || 1));
    const pageSize = Math.min(Math.max(Math.floor(Number(req.query.pageSize || req.query.limit) || 20), 1), 50);
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    try {
      let query = supabase
        .from('historical_records')
        .select(PUBLIC_RECORD_SELECT, { count: 'exact' })
        .eq('is_public', true)
        .eq('is_private', false)
        .eq('is_living', false)
        .order('event_year', { ascending: true, nullsFirst: false })
        .range(from, to);

      if (category && PUBLIC_MODULE_SET.has(category)) {
        query = query.eq('module_type', category);
      }
      if (collectionId && isUuid(collectionId)) {
        query = query.eq('collection_id', collectionId);
      }
      if (region && WORLD_REGION_ID_SET.has(region)) {
        query = query.eq('world_region', region);
      }
      if (country) {
        query = query.or(`country.ilike.%${country}%,modern_country.ilike.%${country}%`);
      }
      if (location) {
        query = query.or(
          `event_location.ilike.%${location}%,birth_place.ilike.%${location}%,death_place.ilike.%${location}%,county.ilike.%${location}%,state_province.ilike.%${location}%,country.ilike.%${location}%,historical_jurisdiction.ilike.%${location}%`
        );
      }
      if (firstName) {
        query = query.or(`first_name.ilike.%${firstName}%,full_name.ilike.%${firstName}%`);
      }
      if (lastName) {
        query = query.or(`surname.ilike.%${lastName}%,maiden_name.ilike.%${lastName}%,full_name.ilike.%${lastName}%`);
      }
      if (q) {
        query = query.or(
          `full_name.ilike.%${q}%,first_name.ilike.%${q}%,surname.ilike.%${q}%,maiden_name.ilike.%${q}%,normalized_name.ilike.%${q}%,original_name.ilike.%${q}%`
        );
      }
      if (relationship) {
        query = query.ilike('family_summary', `%${relationship}%`);
      }
      if (Number.isFinite(yearFrom) && yearFrom >= 1000 && yearFrom <= 2100) {
        query = query.gte('event_year', Math.floor(yearFrom));
      }
      if (Number.isFinite(yearTo) && yearTo >= 1000 && yearTo <= 2100) {
        query = query.lte('event_year', Math.floor(yearTo));
      }
      if (Number.isFinite(birthYearFrom) && birthYearFrom >= 1000 && birthYearFrom <= 2100) {
        query = query.gte('birth_year', Math.floor(birthYearFrom));
      }
      if (Number.isFinite(birthYearTo) && birthYearTo >= 1000 && birthYearTo <= 2100) {
        query = query.lte('birth_year', Math.floor(birthYearTo));
      }
      if (Number.isFinite(deathYearFrom) && deathYearFrom >= 1000 && deathYearFrom <= 2100) {
        query = query.gte('death_year', Math.floor(deathYearFrom));
      }
      if (Number.isFinite(deathYearTo) && deathYearTo >= 1000 && deathYearTo <= 2100) {
        query = query.lte('death_year', Math.floor(deathYearTo));
      }

      const { data, count, error } = await query;
      if (error) {
        if (isMissingRelationError(error)) {
          return res.json({
            connected: true,
            recordsTableMissing: true,
            total: 0,
            page,
            pageSize,
            totalPages: 1,
            results: [],
          });
        }
        return res.status(500).json({ error: 'Public archive search failed.' });
      }

      const safeRows = ((data || []) as Array<Record<string, unknown>>).filter((r) => isRecordPubliclyIndexable(r));

      // Attach approved public collection titles & repository names in batch
      const colIds = Array.from(new Set(safeRows.map((r) => String(r.collection_id || '')).filter((id) => isUuid(id))));
      const repoIds = Array.from(new Set(safeRows.map((r) => String(r.repository_id || '')).filter((id) => isUuid(id))));
      const colMap = new Map<string, string>();
      const repoMap = new Map<string, string>();

      if (colIds.length > 0 || repoIds.length > 0) {
        const [colsRes, reposRes] = await Promise.all([
          colIds.length > 0
            ? supabase
                .from('historical_collections')
                .select('id, title, is_public, approval_status')
                .in('id', colIds)
                .eq('is_public', true)
            : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
          repoIds.length > 0
            ? supabase
                .from('archive_repositories')
                .select('id, name, is_public')
                .in('id', repoIds)
                .eq('is_public', true)
            : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
        ]);
        for (const c of (colsRes.data || []) as Array<Record<string, unknown>>) {
          if (!c.approval_status || c.approval_status === 'approved') {
            colMap.set(String(c.id), String(c.title));
          }
        }
        for (const r of (reposRes.data || []) as Array<Record<string, unknown>>) {
          repoMap.set(String(r.id), String(r.name));
        }
      }

      const results = safeRows.map((r) =>
        sanitizePublicRecord(
          r,
          r.collection_id ? colMap.get(String(r.collection_id)) || null : null,
          r.repository_id ? repoMap.get(String(r.repository_id)) || null : null
        )
      );

      const total = count ?? results.length;

      return res.json({
        connected: true,
        recordsTableMissing: false,
        total,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
        results,
      });
    } catch {
      return res.status(500).json({ error: 'Public archive search failed.' });
    }
  });

  // 10. Single Public Record Description Page (strictly blocks private, restricted, or living persons)
  app.get('/api/public/archive/records/:id', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Public historical archive database is not configured yet.' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record ID.' });

    try {
      const { data: row, error } = await supabase
        .from('historical_records')
        .select(PUBLIC_RECORD_SELECT)
        .eq('id', req.params.id)
        .eq('is_public', true)
        .eq('is_private', false)
        .eq('is_living', false)
        .maybeSingle();

      if (error || !row || !isRecordPubliclyIndexable(row as Record<string, unknown>)) {
        return res.status(404).json({ error: 'This record is either unavailable or restricted from public viewing.' });
      }

      let collectionTitle: string | null = null;
      let repositoryName: string | null = null;

      if (row.collection_id) {
        const { data: col } = await supabase
          .from('historical_collections')
          .select('title, is_public, approval_status')
          .eq('id', row.collection_id)
          .eq('is_public', true)
          .maybeSingle();
        if (col && (!col.approval_status || col.approval_status === 'approved')) {
          collectionTitle = col.title;
        }
      }

      if (row.repository_id) {
        const { data: repo } = await supabase
          .from('archive_repositories')
          .select('name, is_public')
          .eq('id', row.repository_id)
          .eq('is_public', true)
          .maybeSingle();
        if (repo) repositoryName = repo.name;
      }

      return res.json({
        record: sanitizePublicRecord(row as Record<string, unknown>, collectionTitle, repositoryName),
      });
    } catch {
      return res.status(500).json({ error: 'Unable to load public record description.' });
    }
  });
}
