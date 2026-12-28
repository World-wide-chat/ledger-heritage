import type { Person } from '../types';

export interface DuplicateCandidate {
  id: string;
  personA: Person;
  personB: Person;
  score: number;
  confidence: 'high' | 'medium';
  reasons: string[];
}

function norm(val?: string): string {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractYear(val?: string): number | null {
  const m = (val || '').match(/\b(1\d{3}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function strSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  return maxLen === 0 ? 0 : 1 - levenshtein(a, b) / maxLen;
}

/**
 * Scans the family tree and returns ranked likely duplicate pairs.
 */
export function detectDuplicatePeople(people: Person[]): DuplicateCandidate[] {
  const results: DuplicateCandidate[] = [];
  if (people.length < 2) return results;

  for (let i = 0; i < people.length; i++) {
    const a = people[i];
    const aFirst = norm(a.firstName);
    const aLast = norm(a.lastName);
    const aMaiden = norm(a.maidenName);
    const aBirthYear = extractYear(a.birthDate);
    const aDeathYear = extractYear(a.deathDate);
    const aPlace = norm(a.birthPlace);

    for (let j = i + 1; j < people.length; j++) {
      const b = people[j];
      const bFirst = norm(b.firstName);
      const bLast = norm(b.lastName);
      const bMaiden = norm(b.maidenName);
      const bBirthYear = extractYear(b.birthDate);
      const bDeathYear = extractYear(b.deathDate);
      const bPlace = norm(b.birthPlace);

      let score = 0;
      const reasons: string[] = [];

      // Don't flag obvious parent-child pairs (same name, 18+ years apart)
      if (a.parentIds.includes(b.id) || b.parentIds.includes(a.id)) continue;
      if (a.spouseIds.includes(b.id) || b.spouseIds.includes(a.id)) continue;

      const firstSim = strSimilarity(aFirst, bFirst);
      const lastSim = Math.max(
        strSimilarity(aLast, bLast),
        aMaiden ? strSimilarity(aMaiden, bLast) : 0,
        bMaiden ? strSimilarity(aLast, bMaiden) : 0
      );

      if (firstSim === 1 && lastSim === 1) {
        score += 55;
        reasons.push('Exact same name');
      } else if (firstSim >= 0.8 && lastSim >= 0.8) {
        score += 40;
        reasons.push('Very similar name');
      } else if (firstSim >= 0.72 && lastSim === 1) {
        score += 32;
        reasons.push('Same surname & similar first name');
      } else {
        continue;
      }

      if (aBirthYear !== null && bBirthYear !== null) {
        const diff = Math.abs(aBirthYear - bBirthYear);
        if (diff === 0) {
          score += 30;
          reasons.push(`Same birth year (${aBirthYear})`);
        } else if (diff <= 2) {
          score += 18;
          reasons.push(`Birth years within ${diff} yr${diff === 1 ? '' : 's'}`);
        } else if (diff >= 12) {
          // Very unlikely to be duplicates (probably Jr./Sr. or namesake cousin)
          continue;
        }
      }

      if (aDeathYear !== null && bDeathYear !== null) {
        const dDiff = Math.abs(aDeathYear - bDeathYear);
        if (dDiff === 0) {
          score += 15;
          reasons.push(`Same death year (${aDeathYear})`);
        } else if (dDiff > 4) {
          continue;
        }
      }

      if (aPlace && bPlace) {
        const aTokens = aPlace.split(' ').filter((t) => t.length > 2);
        const bTokens = bPlace.split(' ').filter((t) => t.length > 2);
        const overlap = aTokens.some((t) => bTokens.includes(t));
        if (aPlace === bPlace) {
          score += 15;
          reasons.push('Identical birthplace');
        } else if (overlap) {
          score += 8;
          reasons.push('Similar birthplace');
        }
      }

      if (score >= 52) {
        results.push({
          id: [a.id, b.id].sort().join('__'),
          personA: a,
          personB: b,
          score: Math.min(100, score),
          confidence: score >= 75 ? 'high' : 'medium',
          reasons,
        });
      }
    }
  }

  return results.sort((x, y) => y.score - x.score);
}
