import type { Citation, Marriage, Person } from '../types';

export type HealthIssueCategory =
  | 'timeline-conflict'
  | 'missing-birth'
  | 'missing-death'
  | 'unsourced'
  | 'unconnected';

export type HealthSeverity = 'error' | 'warning' | 'info';

export interface HealthIssue {
  id: string;
  personId: string;
  personName: string;
  category: HealthIssueCategory;
  severity: HealthSeverity;
  title: string;
  description: string;
}

export interface TreeHealthReport {
  score: number;
  issues: HealthIssue[];
  counts: {
    error: number;
    warning: number;
    info: number;
    byCategory: Record<HealthIssueCategory, number>;
  };
}

function parseYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const match = dateStr.match(/\b(\d{4})\b/);
  if (!match) return null;
  const yr = parseInt(match[1], 10);
  if (Number.isNaN(yr) || yr < 1000 || yr > 2100) return null;
  return yr;
}

function parseFullDate(dateStr?: string): { year: number; month: number; day: number } | null {
  if (!dateStr) return null;
  const iso = dateStr.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  }
  return null;
}

function compareDates(a?: string, b?: string): number | null {
  const da = parseFullDate(a);
  const db = parseFullDate(b);
  if (da && db) {
    const va = da.year * 10000 + da.month * 100 + da.day;
    const vb = db.year * 10000 + db.month * 100 + db.day;
    return va - vb;
  }
  const ya = parseYear(a);
  const yb = parseYear(b);
  if (ya !== null && yb !== null && ya !== yb) {
    return ya - yb;
  }
  return null;
}

export function analyzeTreeHealth(
  people: Person[],
  marriages: Marriage[],
  citations: Citation[]
): TreeHealthReport {
  const issues: HealthIssue[] = [];
  const byCategory: Record<HealthIssueCategory, number> = {
    'timeline-conflict': 0,
    'missing-birth': 0,
    'missing-death': 0,
    unsourced: 0,
    unconnected: 0,
  };

  if (people.length === 0) {
    return {
      score: 100,
      issues: [],
      counts: { error: 0, warning: 0, info: 0, byCategory },
    };
  }

  const personMap = new Map(people.map((p) => [p.id, p]));
  const citeCounts = new Map<string, number>();
  citations.forEach((c) => {
    citeCounts.set(c.personId, (citeCounts.get(c.personId) || 0) + 1);
  });

  // Build undirected graph to find unconnected components
  const adj = new Map<string, Set<string>>();
  people.forEach((p) => adj.set(p.id, new Set()));
  const link = (a: string, b: string) => {
    if (a === b || !adj.has(a) || !adj.has(b)) return;
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  people.forEach((p) => {
    p.parentIds.forEach((pid) => link(p.id, pid));
    p.spouseIds.forEach((sid) => link(p.id, sid));
  });
  marriages.forEach((m) => link(m.spouseAId, m.spouseBId));

  const components: string[][] = [];
  const visited = new Set<string>();
  people.forEach((p) => {
    if (visited.has(p.id)) return;
    const comp: string[] = [];
    const stack = [p.id];
    visited.add(p.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(cur);
      adj.get(cur)?.forEach((nxt) => {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      });
    }
    components.push(comp);
  });

  let largestCompIds = new Set<string>();
  if (components.length > 1) {
    components.sort((a, b) => b.length - a.length);
    largestCompIds = new Set(components[0]);
  }

  const currentYear = new Date().getFullYear();

  const pushIssue = (issue: Omit<HealthIssue, 'id'>) => {
    byCategory[issue.category]++;
    issues.push({
      ...issue,
      id: `${issue.category}_${issue.personId}_${issues.length}`,
    });
  };

  people.forEach((p) => {
    const fullName = `${p.firstName} ${p.lastName}`.trim() || 'Unnamed Relative';
    const bYear = parseYear(p.birthDate);
    const dYear = parseYear(p.deathDate);

    // 1. Missing birth date
    if (!p.birthDate || bYear === null) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'missing-birth',
        severity: 'warning',
        title: 'Missing birth date',
        description: `No valid birth year recorded for ${fullName}.`,
      });
    }

    // 2. Missing death date (deceased or born > 110 yrs ago and marked living)
    if (!p.isLiving && (!p.deathDate || dYear === null)) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'missing-death',
        severity: 'warning',
        title: 'Missing death date',
        description: `${fullName} is marked deceased without a recorded death date.`,
      });
    } else if (p.isLiving && bYear !== null && currentYear - bYear > 110) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'missing-death',
        severity: 'warning',
        title: `Marked living (age ${currentYear - bYear})`,
        description: `Born in ${bYear} and still marked as living — verify whether a death date should be added.`,
      });
    }

    // 3. Died before born / future dates
    if (bYear !== null && bYear > currentYear) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'timeline-conflict',
        severity: 'error',
        title: 'Future birth date',
        description: `Birth year (${bYear}) is in the future.`,
      });
    }
    if (!p.isLiving && dYear !== null && dYear > currentYear) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'timeline-conflict',
        severity: 'error',
        title: 'Future death date',
        description: `Death year (${dYear}) is in the future.`,
      });
    }
    if (!p.isLiving && p.birthDate && p.deathDate) {
      const cmp = compareDates(p.deathDate, p.birthDate);
      if (cmp !== null && cmp < 0) {
        pushIssue({
          personId: p.id,
          personName: fullName,
          category: 'timeline-conflict',
          severity: 'error',
          title: 'Died before birth date',
          description: `Recorded death (${p.deathDate}) occurs before birth (${p.birthDate}).`,
        });
      }
    }

    // 4. Parent-child timeline anomalies
    if (bYear !== null) {
      p.parentIds.forEach((pid) => {
        const parent = personMap.get(pid);
        if (!parent) return;
        const pName = `${parent.firstName} ${parent.lastName}`.trim() || 'Parent';
        const pBirth = parseYear(parent.birthDate);
        const pDeath = !parent.isLiving ? parseYear(parent.deathDate) : null;

        if (pBirth !== null) {
          const diff = bYear - pBirth;
          if (diff < 0) {
            pushIssue({
              personId: p.id,
              personName: fullName,
              category: 'timeline-conflict',
              severity: 'error',
              title: 'Born before parent',
              description: `${fullName} (b. ${bYear}) is listed as born before parent ${pName} (b. ${pBirth}).`,
            });
          } else if (diff < 12) {
            pushIssue({
              personId: p.id,
              personName: fullName,
              category: 'timeline-conflict',
              severity: 'error',
              title: `Parent very young (age ${diff})`,
              description: `${pName} (b. ${pBirth}) would have been ${diff} when ${fullName} was born (${bYear}).`,
            });
          } else if (diff > 75) {
            pushIssue({
              personId: p.id,
              personName: fullName,
              category: 'timeline-conflict',
              severity: 'warning',
              title: `Unusually old parent (age ${diff})`,
              description: `${pName} (b. ${pBirth}) would have been ${diff} when ${fullName} was born (${bYear}).`,
            });
          }
        }

        if (pDeath !== null && bYear > pDeath + 1) {
          pushIssue({
            personId: p.id,
            personName: fullName,
            category: 'timeline-conflict',
            severity: 'error',
            title: 'Born after parent passed',
            description: `${fullName} (b. ${bYear}) is listed after parent ${pName}'s death (${pDeath}).`,
          });
        }
      });
    }

    // 5. Unsourced facts
    if ((citeCounts.get(p.id) || 0) === 0) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'unsourced',
        severity: 'info',
        title: 'No source citations yet',
        description: `Attach at least one vital record, census, or archive citation to verify ${fullName}.`,
      });
    }

    // 6. Unconnected branch
    if (components.length > 1 && !largestCompIds.has(p.id)) {
      pushIssue({
        personId: p.id,
        personName: fullName,
        category: 'unconnected',
        severity: 'warning',
        title: 'Unconnected branch',
        description: `${fullName} is not linked to the main family branch by any parent or spouse edge.`,
      });
    }
  });

  // Sort: errors first, then warnings, then info
  const rank: Record<HealthSeverity, number> = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => rank[a.severity] - rank[b.severity]);

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  const infoCount = issues.filter((i) => i.severity === 'info').length;

  // Weighted health score 0–100 scaled by tree size
  const penalty =
    (errorCount * 10 + warningCount * 4 + infoCount * 1.5) /
    Math.max(1, Math.sqrt(people.length));
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty * 4)));

  return {
    score,
    issues,
    counts: {
      error: errorCount,
      warning: warningCount,
      info: infoCount,
      byCategory,
    },
  };
}
