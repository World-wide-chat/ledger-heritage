import { MAX_LENGTHS, type CitationConfidence, type WebRecordCandidate } from '../types';

export type SearchCategory =
  | 'all'
  | 'census'
  | 'military'
  | 'obituary'
  | 'cemetery'
  | 'immigration'
  | 'newspaper'
  | 'probate'
  | 'surname'
  | 'vital'
  | 'place';

export const SEARCH_CATEGORIES: Array<{
  id: SearchCategory;
  label: string;
  shortLabel: string;
}> = [
  { id: 'all', label: 'All Archives', shortLabel: 'All' },
  { id: 'census', label: 'Census & Directories', shortLabel: 'Census' },
  { id: 'military', label: 'Military & Draft', shortLabel: 'Military' },
  { id: 'obituary', label: 'Obituaries', shortLabel: 'Obituaries' },
  { id: 'cemetery', label: 'Cemeteries & Burials', shortLabel: 'Cemeteries' },
  { id: 'immigration', label: 'Immigration & Ships', shortLabel: 'Immigration' },
  { id: 'newspaper', label: 'Historic Newspapers', shortLabel: 'Newspapers' },
  { id: 'probate', label: 'Probate, Wills & Deeds', shortLabel: 'Probate' },
  { id: 'vital', label: 'Vital Records', shortLabel: 'Vital' },
  { id: 'surname', label: 'Surname Origins', shortLabel: 'Surnames' },
  { id: 'place', label: 'Places & Landmarks', shortLabel: 'Places' },
];

export interface DeepSearchPreset {
  title?: string;
  firstName?: string;
  lastName?: string;
  birthYear?: string;
  birthPlace?: string;
  deathYear?: string;
  deathPlace?: string;
  spouseName?: string;
  parentNames?: string;
  occupation?: string;
  extraContext?: string;
  query?: string;
  category?: SearchCategory;
  personId?: string;
  autoRun?: boolean;
  deepMode?: boolean;
}

export interface DeepSearchSource {
  url: string;
  title?: string;
}

export interface DeepSearchResponse {
  candidates?: WebRecordCandidate[];
  sources?: DeepSearchSource[];
  researchBrief?: string;
  suggestedQueries?: string[];
  publicApiCount?: number;
  deepMode?: boolean;
  category?: SearchCategory;
  warning?: string | null;
  error?: string;
}

export function safeStr(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

export function normalizeUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().includes('familysearch.org')) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, MAX_LENGTHS.url);
  if (/^www\./i.test(trimmed) || /^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
    return `https://${trimmed}`.slice(0, MAX_LENGTHS.url);
  }
  return '';
}

export function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.toLowerCase().includes('familysearch.org')) return false;
  return /^https?:\/\//i.test(trimmed);
}

export function safeConfidence(val?: string): CitationConfidence {
  if (val === 'primary' || val === 'secondary' || val === 'unverified') return val;
  return 'secondary';
}

export function getCategoryLabel(category: SearchCategory): string {
  return SEARCH_CATEGORIES.find((c) => c.id === category)?.label || 'All Archives';
}

export async function safeReadJson<T extends { error?: string }>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const raw = await res.text();
  if (!raw.trim()) {
    return {} as T;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
    return {
      error:
        res.status === 504 || res.status === 502 || res.status === 408
          ? 'The search server timed out while contacting historical archives. Please try again in a moment.'
          : `${fallbackError} (Server returned an unexpected HTML response, status ${res.status}.)`,
    } as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return { error: fallbackError } as T;
  }
}
