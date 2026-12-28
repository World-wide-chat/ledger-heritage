import type { Citation, Marriage, Person } from '../types';

export interface GenerationLifespan {
  gen: number;
  label: string;
  avgLifespan: number;
  sampleCount: number;
  memberCount: number;
}

export interface CountItem {
  label: string;
  count: number;
}

export interface DecadeBirth {
  decade: number;
  label: string;
  count: number;
}

export interface TreeAnalyticsReport {
  totalMembers: number;
  livingCount: number;
  deceasedCount: number;
  totalMarriages: number;
  sourcedPercent: number;
  avgLifespanOverall: number | null;
  lifespanByGeneration: GenerationLifespan[];
  topSurnames: CountItem[];
  topOccupations: CountItem[];
  topOrigins: CountItem[];
  birthsByDecade: DecadeBirth[];
}

function extractYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const match = dateStr.match(/\b(\d{4})\b/);
  if (!match) return null;
  const yr = parseInt(match[1], 10);
  return yr >= 1000 && yr <= 2100 ? yr : null;
}

function extractRegion(place?: string): string | null {
  if (!place) return null;
  const parts = place
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  // Use last segment (country/state) for clean grouping
  return parts[parts.length - 1];
}

function topN(map: Map<string, number>, n = 6): CountItem[] {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([label, count]) => ({ label, count }));
}

export function computeTreeAnalytics(
  people: Person[],
  marriages: Marriage[],
  citations: Citation[]
): TreeAnalyticsReport {
  const totalMembers = people.length;
  const livingCount = people.filter((p) => p.isLiving).length;
  const deceasedCount = totalMembers - livingCount;
  const citedPersonIds = new Set(citations.map((c) => c.personId));
  const sourcedPercent =
    totalMembers === 0 ? 0 : Math.round((people.filter((p) => citedPersonIds.has(p.id)).length / totalMembers) * 100);

  // Compute generation depth
  const genMap = new Map<string, number>();
  people.forEach((p) => {
    if (p.parentIds.length === 0) genMap.set(p.id, 0);
  });
  for (let pass = 0; pass < people.length + 2; pass++) {
    people.forEach((p) => {
      if (!genMap.has(p.id)) genMap.set(p.id, 0);
      const pGen = genMap.get(p.id)!;
      people.forEach((child) => {
        if (child.parentIds.includes(p.id)) {
          if ((genMap.get(child.id) ?? 0) < pGen + 1) genMap.set(child.id, pGen + 1);
        }
      });
      p.spouseIds.forEach((spId) => {
        const spGen = genMap.get(spId);
        if (spGen !== undefined && spGen > pGen) genMap.set(p.id, spGen);
      });
    });
  }

  const genBuckets = new Map<number, { total: number; lifespans: number[] }>();
  const allLifespans: number[] = [];
  const surnames = new Map<string, number>();
  const occupations = new Map<string, number>();
  const origins = new Map<string, number>();
  const decades = new Map<number, number>();

  people.forEach((p) => {
    const gen = genMap.get(p.id) ?? 0;
    const bucket = genBuckets.get(gen) || { total: 0, lifespans: [] };
    bucket.total++;

    const bYear = extractYear(p.birthDate);
    const dYear = !p.isLiving ? extractYear(p.deathDate) : null;
    if (bYear !== null) {
      const dec = Math.floor(bYear / 10) * 10;
      decades.set(dec, (decades.get(dec) || 0) + 1);
    }
    if (bYear !== null && dYear !== null && dYear >= bYear && dYear - bYear <= 125) {
      const age = dYear - bYear;
      bucket.lifespans.push(age);
      allLifespans.push(age);
    }
    genBuckets.set(gen, bucket);

    const last = (p.lastName || '').trim();
    if (last) surnames.set(last, (surnames.get(last) || 0) + 1);
    const maiden = (p.maidenName || '').trim();
    if (maiden && maiden.toLowerCase() !== last.toLowerCase()) {
      surnames.set(maiden, (surnames.get(maiden) || 0) + 1);
    }

    const occ = (p.occupation || '').trim();
    if (occ) occupations.set(occ, (occupations.get(occ) || 0) + 1);

    const region = extractRegion(p.birthPlace);
    if (region) origins.set(region, (origins.get(region) || 0) + 1);
  });

  const lifespanByGeneration: GenerationLifespan[] = Array.from(genBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([gen, data]) => {
      const avg =
        data.lifespans.length > 0
          ? Math.round(data.lifespans.reduce((s, v) => s + v, 0) / data.lifespans.length)
          : 0;
      return {
        gen,
        label: `Gen ${gen + 1}`,
        avgLifespan: avg,
        sampleCount: data.lifespans.length,
        memberCount: data.total,
      };
    });

  const avgLifespanOverall =
    allLifespans.length > 0
      ? Math.round(allLifespans.reduce((s, v) => s + v, 0) / allLifespans.length)
      : null;

  const birthsByDecade: DecadeBirth[] = Array.from(decades.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([decade, count]) => ({
      decade,
      label: `${decade}s`,
      count,
    }));

  return {
    totalMembers,
    livingCount,
    deceasedCount,
    totalMarriages: marriages.length,
    sourcedPercent,
    avgLifespanOverall,
    lifespanByGeneration,
    topSurnames: topN(surnames, 6),
    topOccupations: topN(occupations, 6),
    topOrigins: topN(origins, 6),
    birthsByDecade,
  };
}
