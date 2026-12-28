import type { Person } from '../types';

export interface RelationshipResult {
  label: string;
  description: string;
  pathIds: string[];
  pathEdges: Array<{ from: string; to: string; kind: 'parent' | 'child' | 'spouse' }>;
  distance: number;
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function greatPrefix(count: number): string {
  if (count <= 0) return '';
  if (count === 1) return 'Great-';
  return `${count}× Great-`;
}

function ancestorLabel(depth: number, gender: Person['gender']): string {
  if (depth === 1) {
    if (gender === 'male') return 'Father';
    if (gender === 'female') return 'Mother';
    return 'Parent';
  }
  const base =
    gender === 'male' ? 'Grandfather' : gender === 'female' ? 'Grandmother' : 'Grandparent';
  return `${greatPrefix(depth - 2)}${base}`;
}

function descendantLabel(depth: number, gender: Person['gender']): string {
  if (depth === 1) {
    if (gender === 'male') return 'Son';
    if (gender === 'female') return 'Daughter';
    return 'Child';
  }
  const base =
    gender === 'male' ? 'Grandson' : gender === 'female' ? 'Granddaughter' : 'Grandchild';
  return `${greatPrefix(depth - 2)}${base}`;
}

function getAncestorsWithDepth(
  startId: string,
  personMap: Map<string, Person>,
  maxDepth = 12
): Map<string, { depth: number; via: string[] }> {
  const result = new Map<string, { depth: number; via: string[] }>();
  const queue: Array<{ id: string; depth: number; via: string[] }> = [
    { id: startId, depth: 0, via: [startId] },
  ];
  result.set(startId, { depth: 0, via: [startId] });

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.depth >= maxDepth) continue;
    const p = personMap.get(cur.id);
    if (!p) continue;
    for (const pid of p.parentIds) {
      if (!personMap.has(pid) || result.has(pid)) continue;
      const next = { id: pid, depth: cur.depth + 1, via: [...cur.via, pid] };
      result.set(pid, { depth: next.depth, via: next.via });
      queue.push(next);
    }
  }
  return result;
}

function buildEdgesFromPath(
  pathIds: string[],
  personMap: Map<string, Person>
): Array<{ from: string; to: string; kind: 'parent' | 'child' | 'spouse' }> {
  const edges: Array<{ from: string; to: string; kind: 'parent' | 'child' | 'spouse' }> = [];
  for (let i = 0; i < pathIds.length - 1; i++) {
    const aId = pathIds[i];
    const bId = pathIds[i + 1];
    const a = personMap.get(aId);
    const b = personMap.get(bId);
    if (!a || !b) continue;
    if (a.parentIds.includes(bId)) {
      edges.push({ from: aId, to: bId, kind: 'parent' });
    } else if (b.parentIds.includes(aId)) {
      edges.push({ from: aId, to: bId, kind: 'child' });
    } else {
      edges.push({ from: aId, to: bId, kind: 'spouse' });
    }
  }
  return edges;
}

function classifyBlood(
  fromPerson: Person,
  toPerson: Person,
  upDepth: number,
  downDepth: number,
  sharedAncestorsCount: number
): { label: string; description: string } {
  const toName = `${toPerson.firstName} ${toPerson.lastName}`.trim();
  const fromName = `${fromPerson.firstName} ${fromPerson.lastName}`.trim();

  if (upDepth === 0 && downDepth === 0) {
    return { label: 'Self', description: `${fromName} and ${toName} are the same person.` };
  }

  if (upDepth > 0 && downDepth === 0) {
    const label = ancestorLabel(upDepth, toPerson.gender);
    return {
      label,
      description: `${toName} is ${fromName}'s ${label.toLowerCase()} (${upDepth} generation${upDepth === 1 ? '' : 's'} up).`,
    };
  }

  if (upDepth === 0 && downDepth > 0) {
    const label = descendantLabel(downDepth, toPerson.gender);
    return {
      label,
      description: `${toName} is ${fromName}'s ${label.toLowerCase()} (${downDepth} generation${downDepth === 1 ? '' : 's'} down).`,
    };
  }

  if (upDepth === 1 && downDepth === 1) {
    const half = sharedAncestorsCount < 2;
    const base =
      toPerson.gender === 'male'
        ? 'Brother'
        : toPerson.gender === 'female'
        ? 'Sister'
        : 'Sibling';
    const label = half ? `Half-${base}` : base;
    return {
      label,
      description: `${toName} is ${fromName}'s ${label.toLowerCase()}${half ? ' (one shared parent in tree)' : ''}.`,
    };
  }

  if (upDepth === 1 && downDepth >= 2) {
    const base =
      toPerson.gender === 'male'
        ? 'Nephew'
        : toPerson.gender === 'female'
        ? 'Niece'
        : 'Niece / Nephew';
    const label = `${greatPrefix(downDepth - 2)}${base}`;
    return {
      label,
      description: `${toName} is ${fromName}'s ${label.toLowerCase()}.`,
    };
  }

  if (upDepth >= 2 && downDepth === 1) {
    const base =
      toPerson.gender === 'male'
        ? 'Uncle'
        : toPerson.gender === 'female'
        ? 'Aunt'
        : 'Aunt / Uncle';
    const label = `${greatPrefix(upDepth - 2)}${base}`;
    return {
      label,
      description: `${toName} is ${fromName}'s ${label.toLowerCase()}.`,
    };
  }

  const cousinDegree = Math.min(upDepth, downDepth) - 1;
  const removed = Math.abs(upDepth - downDepth);
  const removedText =
    removed === 0
      ? ''
      : removed === 1
      ? ' Once Removed'
      : removed === 2
      ? ' Twice Removed'
      : ` ${removed}× Removed`;
  const label = `${ordinal(cousinDegree)} Cousin${removedText}`;
  return {
    label,
    description: `${toName} is ${fromName}'s ${label.toLowerCase()} (common ancestor ${upDepth} up, ${downDepth} down).`,
  };
}

/**
 * Computes the genealogical relationship label and shortest visual path between two people.
 */
export function calculateRelationship(
  people: Person[],
  fromId: string,
  toId: string
): RelationshipResult | null {
  const personMap = new Map(people.map((p) => [p.id, p]));
  const from = personMap.get(fromId);
  const to = personMap.get(toId);
  if (!from || !to) return null;

  if (fromId === toId) {
    return {
      label: 'Self',
      description: `${from.firstName} ${from.lastName} is the selected starting point.`,
      pathIds: [fromId],
      pathEdges: [],
      distance: 0,
    };
  }

  // 1. Check direct spouse
  if (from.spouseIds.includes(toId) || to.spouseIds.includes(fromId)) {
    const label =
      to.gender === 'male' ? 'Husband' : to.gender === 'female' ? 'Wife' : 'Spouse / Partner';
    return {
      label,
      description: `${to.firstName} ${to.lastName} is ${from.firstName} ${from.lastName}'s ${label.toLowerCase()}.`,
      pathIds: [fromId, toId],
      pathEdges: [{ from: fromId, to: toId, kind: 'spouse' }],
      distance: 1,
    };
  }

  // 2. Check blood relationship via lowest common ancestor (LCA)
  const ancFrom = getAncestorsWithDepth(fromId, personMap);
  const ancTo = getAncestorsWithDepth(toId, personMap);

  let bestLca: { id: string; up: number; down: number; viaFrom: string[]; viaTo: string[] } | null =
    null;
  let sharedCount = 0;

  ancFrom.forEach((fInfo, ancId) => {
    const tInfo = ancTo.get(ancId);
    if (!tInfo) return;
    if (fInfo.depth === 1 && tInfo.depth === 1) sharedCount++;
    const score = fInfo.depth + tInfo.depth;
    if (!bestLca || score < bestLca.up + bestLca.down) {
      bestLca = {
        id: ancId,
        up: fInfo.depth,
        down: tInfo.depth,
        viaFrom: fInfo.via,
        viaTo: tInfo.via,
      };
    }
  });

  if (bestLca) {
    const lca = bestLca as {
      id: string;
      up: number;
      down: number;
      viaFrom: string[];
      viaTo: string[];
    };
    const pathIds = [...lca.viaFrom, ...[...lca.viaTo].reverse().slice(1)];
    const { label, description } = classifyBlood(from, to, lca.up, lca.down, sharedCount);
    const lcaPerson = personMap.get(lca.id);
    const lcaNote =
      lca.up > 0 && lca.down > 0 && lcaPerson
        ? ` Most recent common ancestor: ${lcaPerson.firstName} ${lcaPerson.lastName}.`
        : '';
    return {
      label,
      description: `${description}${lcaNote}`,
      pathIds,
      pathEdges: buildEdgesFromPath(pathIds, personMap),
      distance: pathIds.length - 1,
    };
  }

  // 3. Fallback: BFS across all undirected edges (handles in-laws, step-relations, distant marriage links)
  const adj = new Map<string, string[]>();
  const addEdge = (a: string, b: string) => {
    if (!personMap.has(a) || !personMap.has(b) || a === b) return;
    const list = adj.get(a) || [];
    if (!list.includes(b)) list.push(b);
    adj.set(a, list);
  };
  people.forEach((p) => {
    p.parentIds.forEach((pid) => {
      addEdge(p.id, pid);
      addEdge(pid, p.id);
    });
    p.spouseIds.forEach((spId) => {
      addEdge(p.id, spId);
      addEdge(spId, p.id);
    });
  });

  const visited = new Set<string>([fromId]);
  const queue: string[][] = [[fromId]];
  let shortest: string[] | null = null;

  while (queue.length > 0) {
    const path = queue.shift()!;
    const last = path[path.length - 1];
    if (last === toId) {
      shortest = path;
      break;
    }
    if (path.length > 14) continue;
    for (const next of adj.get(last) || []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push([...path, next]);
    }
  }

  if (!shortest) {
    return null;
  }

  const edges = buildEdgesFromPath(shortest, personMap);
  let label = 'Related by Marriage';
  if (edges.length === 2) {
    if (edges[0].kind === 'spouse' && edges[1].kind === 'parent') {
      label = to.gender === 'male' ? 'Father-in-law' : to.gender === 'female' ? 'Mother-in-law' : 'Parent-in-law';
    } else if (edges[0].kind === 'child' && edges[1].kind === 'spouse') {
      label = to.gender === 'male' ? 'Son-in-law' : to.gender === 'female' ? 'Daughter-in-law' : 'Child-in-law';
    } else if (edges[0].kind === 'spouse' && edges[1].kind === 'child') {
      label = to.gender === 'male' ? 'Stepson' : to.gender === 'female' ? 'Stepdaughter' : 'Stepchild';
    } else if (edges[0].kind === 'parent' && edges[1].kind === 'spouse') {
      label = to.gender === 'male' ? 'Stepfather' : to.gender === 'female' ? 'Stepmother' : 'Stepparent';
    }
  } else if (edges.length === 3) {
    const kinds = edges.map((e) => e.kind).join(',');
    if (kinds === 'spouse,parent,child' || kinds === 'parent,child,spouse') {
      label = to.gender === 'male' ? 'Brother-in-law' : to.gender === 'female' ? 'Sister-in-law' : 'Sibling-in-law';
    }
  }

  const readableSteps = shortest
    .map((id) => {
      const p = personMap.get(id);
      return p ? `${p.firstName} ${p.lastName}`.trim() : 'Relative';
    })
    .join(' → ');

  return {
    label,
    description: `Connected via ${edges.length} steps: ${readableSteps}.`,
    pathIds: shortest,
    pathEdges: edges,
    distance: edges.length,
  };
}
