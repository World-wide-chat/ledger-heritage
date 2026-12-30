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
    description: 'Public-domain archival photographs, maps, letters, and certificates with verified usage permissions.',
  },
  {
    id: 'ancestor',
    label: 'Historical Biographies & Ancestor Indexes',
    shortLabel: 'Biographies',
    moduleType: 'ancestor',
    description: 'Publicly documented historical profiles and community-verified ancestor indexes.',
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
  if (record.source_url && /^https?:\/\//i.test(record.source_url)) {
    parts.push(`Available at ${record.source_url}.`);
  }
  if (record.license_note) {
    parts.push(`Permissions: ${record.license_note}.`);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Strictly verify a record is eligible for public discovery & search engine indexing.
 * Living, private, non-public, or unapproved records MUST never pass this check.
 */
export function isRecordPubliclyIndexable(record: Record<string, unknown>): boolean {
  if (record.is_public !== true) return false;
  if (record.is_private === true) return false;
  if (record.is_living === true) return false;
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
 * Project strictly non-sensitive, publicly permissible fields from a database record.
 */
function sanitizePublicRecord(
  row: Record<string, unknown>,
  collectionTitle?: string | null,
  repositoryName?: string | null
) {
  const safeUrl =
    typeof row.source_url === 'string' && /^https?:\/\//i.test(row.source_url.trim())
      ? row.source_url.trim()
      : null;

  return {
    id: String(row.id || ''),
    collectionId: row.collection_id ? String(row.collection_id) : null,
    collectionTitle: collectionTitle || null,
    repositoryName: repositoryName || null,
    moduleType: String(row.module_type || 'ancestor'),
    fullName: String(row.full_name || 'Historical Record'),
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

        for (const rec of (recRes.data || []) as Array<Record<string, unknown>>) {
          if (!isRecordPubliclyIndexable(rec)) continue;
          urls.push({
            loc: `${origin}/discover/records/${encodeURIComponent(String(rec.id))}`,
            lastmod: rec.updated_at ? String(rec.updated_at).slice(0, 10) : undefined,
            changefreq: 'monthly',
            priority: '0.6',
          });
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
    res.setHeader('X-Robots-Tag', 'noindex');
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
        totalPublicRecords: 0,
        totalApprovedCollections: 0,
        totalPublicRepositories: 0,
        categories: PUBLIC_RECORD_CATEGORIES.map((c) => ({ ...c, count: 0 })),
        regions,
        countries: [],
        featuredCollections: [],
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
          .select('id, name, country, repository_level, website_url')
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

      const repoMap = new Map<string, string>();
      for (const repo of (repoRes.data || []) as Array<Record<string, unknown>>) {
        repoMap.set(String(repo.id), String(repo.name));
      }

      const approvedCollections = ((colRes.data || []) as Array<Record<string, unknown>>)
        .filter((c) => c.is_public === true && (!c.approval_status || c.approval_status === 'approved'))
        .map((c) => ({
          id: String(c.id),
          title: String(c.title || 'Historical Collection'),
          description: c.description ? String(c.description) : null,
          category: String(c.category || 'international'),
          sourceName: c.source_name ? String(c.source_name) : null,
          sourceUrl:
            typeof c.source_url === 'string' && /^https?:\/\//i.test(c.source_url)
              ? c.source_url
              : null,
          repositoryName: c.repository_id ? repoMap.get(String(c.repository_id)) || null : null,
        }));

      const categoryCounts = new Map<string, number>();
      const countryCounts = new Map<string, number>();
      for (const row of (sampleRes.data || []) as Array<Record<string, unknown>>) {
        const mod = String(row.module_type || '');
        if (mod) categoryCounts.set(mod, (categoryCounts.get(mod) || 0) + 1);
        const c = String(row.modern_country || row.country || '').trim();
        if (c) countryCounts.set(c, (countryCounts.get(c) || 0) + 1);
      }

      return res.json({
        connected: true,
        totalPublicRecords: recCountRes.count ?? 0,
        totalApprovedCollections: approvedCollections.length,
        totalPublicRepositories: (repoRes.data || []).length,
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
      });
    } catch {
      return res.status(500).json({ error: 'Unable to load public archive overview.' });
    }
  });

  // 4. Public Approved Collections Directory
  app.get('/api/public/archive/collections', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    const supabase = getSupabaseClient();
    if (!supabase) return res.json({ connected: false, collections: [] });

    const q = cleanStr(req.query.q, 100).toLowerCase();
    const category = cleanStr(req.query.category, 50);

    try {
      const [colRes, repoRes] = await Promise.all([
        supabase
          .from('historical_collections')
          .select('id, title, description, category, source_name, source_url, is_public, approval_status, repository_id, created_at')
          .eq('is_public', true)
          .order('title', { ascending: true })
          .limit(300),
        supabase.from('archive_repositories').select('id, name, country').eq('is_public', true).limit(300),
      ]);

      const repoMap = new Map<string, { name: string; country: string | null }>();
      for (const r of (repoRes.data || []) as Array<Record<string, unknown>>) {
        repoMap.set(String(r.id), { name: String(r.name), country: r.country ? String(r.country) : null });
      }

      let list = ((colRes.data || []) as Array<Record<string, unknown>>)
        .filter((c) => c.is_public === true && (!c.approval_status || c.approval_status === 'approved'))
        .map((c) => {
          const repo = c.repository_id ? repoMap.get(String(c.repository_id)) : undefined;
          return {
            id: String(c.id),
            title: String(c.title || 'Historical Collection'),
            description: c.description ? String(c.description) : null,
            category: String(c.category || 'international'),
            sourceName: c.source_name ? String(c.source_name) : null,
            sourceUrl:
              typeof c.source_url === 'string' && /^https?:\/\//i.test(c.source_url)
                ? c.source_url
                : null,
            repositoryName: repo?.name || null,
            repositoryCountry: repo?.country || null,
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

  // 5. Public Single Collection Page + Approved Non-Living Records
  app.get('/api/public/archive/collections/:id', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Public historical archive database is not configured yet.' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid collection ID.' });

    try {
      const { data: col, error: colErr } = await supabase
        .from('historical_collections')
        .select('id, title, description, category, source_name, source_url, is_public, approval_status, repository_id, created_at, updated_at')
        .eq('id', req.params.id)
        .eq('is_public', true)
        .maybeSingle();

      if (colErr || !col || (col.approval_status && col.approval_status !== 'approved')) {
        return res.status(404).json({ error: 'Public collection not found or not approved for public access.' });
      }

      let repository: Record<string, unknown> | null = null;
      if (col.repository_id) {
        const { data: repo } = await supabase
          .from('archive_repositories')
          .select('id, name, country, repository_level, website_url, holdings_summary')
          .eq('id', col.repository_id)
          .eq('is_public', true)
          .maybeSingle();
        repository = repo || null;
      }

      const { data: recRows, count } = await supabase
        .from('historical_records')
        .select(
          'id, collection_id, module_type, full_name, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, modern_country, state_province, county, source_title, source_url, reference_code, license_note, transcript, is_public, is_private, is_living, updated_at, created_at',
          { count: 'exact' }
        )
        .eq('collection_id', req.params.id)
        .eq('is_public', true)
        .eq('is_private', false)
        .eq('is_living', false)
        .order('full_name', { ascending: true })
        .limit(60);

      const safeRecords = ((recRows || []) as Array<Record<string, unknown>>)
        .filter((r) => isRecordPubliclyIndexable(r))
        .map((r) => sanitizePublicRecord(r, col.title, repository?.name as string | null));

      return res.json({
        collection: {
          id: String(col.id),
          title: String(col.title),
          description: col.description ? String(col.description) : null,
          category: String(col.category || 'international'),
          sourceName: col.source_name ? String(col.source_name) : null,
          sourceUrl:
            typeof col.source_url === 'string' && /^https?:\/\//i.test(col.source_url)
              ? col.source_url
              : null,
          repositoryName: repository?.name ? String(repository.name) : null,
          repositoryCountry: repository?.country ? String(repository.country) : null,
          updatedAt: col.updated_at ? String(col.updated_at) : null,
        },
        totalPublicRecords: count ?? safeRecords.length,
        records: safeRecords,
      });
    } catch {
      return res.status(500).json({ error: 'Unable to load public collection.' });
    }
  });

  // 6. Mobile-Friendly Public Archive Search (strictly public, non-private, non-living records)
  app.get('/api/public/archive/search', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    const supabase = getSupabaseClient();
    if (!supabase) return res.json({ connected: false, total: 0, results: [] });

    const q = cleanStr(req.query.q, 100);
    const category = cleanStr(req.query.category, 40);
    const country = cleanStr(req.query.country, 80);
    const region = cleanStr(req.query.region, 50);
    const yearFrom = Number(req.query.yearFrom);
    const yearTo = Number(req.query.yearTo);
    const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 60);

    try {
      let query = supabase
        .from('historical_records')
        .select(
          'id, collection_id, module_type, full_name, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, modern_country, state_province, county, source_title, source_url, reference_code, license_note, transcript, is_public, is_private, is_living, updated_at, created_at',
          { count: 'exact' }
        )
        .eq('is_public', true)
        .eq('is_private', false)
        .eq('is_living', false)
        .order('event_year', { ascending: true, nullsFirst: false })
        .limit(limit);

      if (category && PUBLIC_MODULE_SET.has(category)) {
        query = query.eq('module_type', category);
      }
      if (country) {
        const safeCountry = country.replace(/[%_,()]/g, ' ').trim();
        if (safeCountry) query = query.ilike('country', `%${safeCountry}%`);
      }
      if (region && WORLD_REGION_ID_SET.has(region)) {
        query = query.eq('world_region', region);
      }
      if (Number.isFinite(yearFrom) && yearFrom >= 1000 && yearFrom <= 2100) {
        query = query.gte('event_year', Math.floor(yearFrom));
      }
      if (Number.isFinite(yearTo) && yearTo >= 1000 && yearTo <= 2100) {
        query = query.lte('event_year', Math.floor(yearTo));
      }
      if (q) {
        const safeToken = q.replace(/[%_,()]/g, ' ').trim();
        if (safeToken) query = query.ilike('full_name', `%${safeToken}%`);
      }

      const { data, count, error } = await query;
      if (error) return res.status(500).json({ error: 'Public archive search failed.' });

      const results = ((data || []) as Array<Record<string, unknown>>)
        .filter((r) => isRecordPubliclyIndexable(r))
        .map((r) => sanitizePublicRecord(r));

      return res.json({
        connected: true,
        total: count ?? results.length,
        results,
      });
    } catch {
      return res.status(500).json({ error: 'Public archive search failed.' });
    }
  });

  // 7. Single Public Record Description Page (strictly blocks private, restricted, or living persons)
  app.get('/api/public/archive/records/:id', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex');
    const supabase = getSupabaseClient();
    if (!supabase) return res.status(503).json({ error: 'Public historical archive database is not configured yet.' });
    if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid record ID.' });

    try {
      const { data: row, error } = await supabase
        .from('historical_records')
        .select(
          'id, collection_id, repository_id, module_type, full_name, birth_date, birth_year, birth_place, death_date, death_year, death_place, event_date, event_year, event_location, country, modern_country, state_province, county, historical_jurisdiction, source_title, source_url, reference_code, license_note, transcript, is_public, is_private, is_living, updated_at, created_at'
        )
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
