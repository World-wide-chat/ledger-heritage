import { calculateRelationship, type RelationshipResult } from './relationshipUtils';
import type { Person } from '../types';

export interface SharedAncestorInfo {
  ancestors: Person[];
  upDepth: number;
  downDepth: number;
  isCouple: boolean;
}

export interface DnaRangeEstimate {
  avgCm: number;
  minCm: number;
  maxCm: number;
  pctShared: string;
  label: string;
  isBiological: boolean;
}

export interface SharedAncestorDnaResult {
  relationship: RelationshipResult | null;
  sharedAncestors: SharedAncestorInfo | null;
  dnaEstimate: DnaRangeEstimate;
}

const TOTAL_AUTOSOMAL_CM = 6800;

function collectAncestorDepths(
  startId: string,
  personMap: Map<string, Person>,
  maxDepth = 12
): Map<string, number> {
  const depths = new Map<string, number>();
  const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];
  depths.set(startId, 0);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.depth >= maxDepth) continue;
    const person = personMap.get(cur.id);
    if (!person) continue;
    for (const parentId of person.parentIds) {
      if (!personMap.has(parentId) || depths.has(parentId)) continue;
      depths.set(parentId, cur.depth + 1);
      queue.push({ id: parentId, depth: cur.depth + 1 });
    }
  }

  return depths;
}

function findClosestSharedAncestors(
  people: Person[],
  fromId: string,
  toId: string
): SharedAncestorInfo | null {
  const personMap = new Map(people.map((p) => [p.id, p]));
  if (!personMap.has(fromId) || !personMap.has(toId)) return null;

  if (fromId === toId) {
    const self = personMap.get(fromId)!;
    return {
      ancestors: [self],
      upDepth: 0,
      downDepth: 0,
      isCouple: false,
    };
  }

  const fromDepths = collectAncestorDepths(fromId, personMap);
  const toDepths = collectAncestorDepths(toId, personMap);

  let bestScore = Infinity;
  let bestUp = 0;
  let bestDown = 0;
  const candidates: Array<{ person: Person; up: number; down: number; score: number }> = [];

  fromDepths.forEach((up, ancId) => {
    const down = toDepths.get(ancId);
    if (down === undefined) return;
    const score = up + down;
    const person = personMap.get(ancId);
    if (!person) return;
    candidates.push({ person, up, down, score });
    if (score < bestScore) {
      bestScore = score;
      bestUp = up;
      bestDown = down;
    }
  });

  if (candidates.length === 0) return null;

  const closest = candidates
    .filter((c) => c.up === bestUp && c.down === bestDown)
    .map((c) => c.person)
    .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`));

  const isCouple =
    closest.length === 2 &&
    (closest[0].spouseIds.includes(closest[1].id) ||
      closest[1].spouseIds.includes(closest[0].id) ||
      people.some(
        (p) => p.parentIds.includes(closest[0].id) && p.parentIds.includes(closest[1].id)
      ));

  return {
    ancestors: closest,
    upDepth: bestUp,
    downDepth: bestDown,
    isCouple,
  };
}

function formatPct(avgCm: number): string {
  const pct = (avgCm / TOTAL_AUTOSOMAL_CM) * 100;
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  if (pct >= 1) return `${pct.toFixed(2)}%`;
  if (pct >= 0.1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(3)}%`;
}

/**
 * Estimates typical expected shared autosomal DNA (cM) based on Shared cM Project benchmarks.
 */
function estimateSharedCmRange(
  shared: SharedAncestorInfo | null,
  relationshipLabel: string
): DnaRangeEstimate {
  if (!shared) {
    return {
      avgCm: 0,
      minCm: 0,
      maxCm: 0,
      pctShared: '0%',
      label: relationshipLabel
        ? `${relationshipLabel} — No shared biological DNA expected`
        : 'No biological link found in tree',
      isBiological: false,
    };
  }

  const { upDepth, downDepth, ancestors } = shared;
  const a = Math.min(upDepth, downDepth);
  const b = Math.max(upDepth, downDepth);
  const isHalf = a >= 1 && ancestors.length < 2;

  if (a === 0 && b === 0) {
    return {
      avgCm: TOTAL_AUTOSOMAL_CM,
      minCm: TOTAL_AUTOSOMAL_CM,
      maxCm: TOTAL_AUTOSOMAL_CM,
      pctShared: '100%',
      label: 'Self (identical DNA)',
      isBiological: true,
    };
  }

  // Exact Shared cM Project lookup keyed by "minDepth,maxDepth" (full / direct line)
  const fullTable: Record<string, [number, number, number]> = {
    '0,1': [3487, 2376, 3720], // Parent / Child
    '0,2': [1754, 984, 2462],  // Grandparent / Grandchild
    '0,3': [887, 485, 1486],   // Great-Grandparent / Great-Grandchild
    '0,4': [444, 180, 860],    // 2x Great-Grandparent
    '0,5': [222, 60, 480],     // 3x Great-Grandparent
    '1,1': [2613, 1613, 3488], // Full Sibling
    '1,2': [1741, 1201, 2282], // Aunt/Uncle / Niece/Nephew
    '1,3': [850, 330, 1467],   // Great-Aunt/Uncle / Great-Niece/Nephew
    '1,4': [420, 184, 668],    // 2x Great-Aunt/Uncle
    '1,5': [210, 60, 420],     // 3x Great-Aunt/Uncle
    '2,2': [866, 396, 1397],   // 1st Cousin
    '2,3': [433, 102, 980],    // 1C1R
    '2,4': [221, 33, 471],     // 1C2R
    '2,5': [117, 16, 269],     // 1C3R
    '3,3': [229, 41, 592],     // 2nd Cousin
    '3,4': [122, 14, 353],     // 2C1R
    '3,5': [71, 0, 244],       // 2C2R
    '4,4': [73, 0, 234],       // 3rd Cousin
    '4,5': [48, 0, 192],       // 3C1R
    '4,6': [27, 0, 140],       // 3C2R
    '5,5': [35, 0, 139],       // 4th Cousin
    '5,6': [21, 0, 113],       // 4C1R
    '6,6': [18, 0, 104],       // 5th Cousin
  };

  // Half-relative Shared cM Project lookup (single shared ancestor)
  const halfTable: Record<string, [number, number, number]> = {
    '1,1': [1759, 1160, 2436], // Half-Sibling
    '1,2': [871, 492, 1315],   // Half Aunt/Uncle / Half Niece/Nephew
    '1,3': [431, 184, 712],    // Half Great-Aunt/Uncle
    '2,2': [449, 156, 979],    // Half 1st Cousin
    '2,3': [224, 62, 469],     // Half 1C1R
    '2,4': [125, 16, 270],     // Half 1C2R
    '3,3': [120, 10, 325],     // Half 2nd Cousin
    '3,4': [66, 0, 190],       // Half 2C1R
    '4,4': [48, 0, 148],       // Half 3rd Cousin
  };

  const key = `${a},${b}`;
  const entry = (isHalf ? halfTable[key] : undefined) || fullTable[key];

  let avgCm: number;
  let minCm: number;
  let maxCm: number;

  if (entry) {
    [avgCm, minCm, maxCm] = entry;
    if (isHalf && !halfTable[key] && a >= 1) {
      avgCm = Math.round(avgCm * 0.5);
      minCm = Math.max(0, Math.round(minCm * 0.4));
      maxCm = Math.round(maxCm * 0.65);
    }
  } else {
    // Fallback exponential decay for very distant branches
    const factor = (a === 0 ? 1 : ancestors.length >= 2 ? 2 : 1) * Math.pow(0.5, a + b);
    avgCm = Math.max(0, Math.round(TOTAL_AUTOSOMAL_CM * factor));
    minCm = avgCm > 40 ? Math.round(avgCm * 0.35) : 0;
    maxCm = Math.max(minCm + 10, Math.round(avgCm * 2.8));
  }

  const qualifier = isHalf && !relationshipLabel.toLowerCase().includes('half') ? ' (1 shared ancestor)' : '';

  return {
    avgCm,
    minCm,
    maxCm,
    pctShared: formatPct(avgCm),
    label: `${relationshipLabel}${qualifier}`,
    isBiological: true,
  };
}

/**
 * Computes the genealogical relationship, closest shared ancestor(s), and expected shared DNA range
 * between any two people in the family tree.
 */
export function findSharedAncestorsAndDna(
  people: Person[],
  fromId: string,
  toId: string
): SharedAncestorDnaResult {
  const relationship = calculateRelationship(people, fromId, toId);
  const sharedAncestors = findClosestSharedAncestors(people, fromId, toId);
  const dnaEstimate = estimateSharedCmRange(sharedAncestors, relationship?.label || '');

  return {
    relationship,
    sharedAncestors,
    dnaEstimate,
  };
}
