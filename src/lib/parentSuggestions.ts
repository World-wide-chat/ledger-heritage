import type { DeepSearchPreset, SearchCategory } from './deepSearch';
import type { Citation, Hint, Marriage, Person } from '../types';

export type SuggestionConfidence = 'high' | 'medium' | 'low';

export interface ParentSuggestion {
  id: string;
  child: Person;
  candidate: Person;
  suggestedRole: 'Father' | 'Mother' | 'Parent';
  score: number;
  confidence: SuggestionConfidence;
  reasons: string[];
}

export interface SmartTreeHint {
  id: string;
  person: Person;
  kind: 'missing_parents' | 'census_clue' | 'military_clue' | 'vital_clue' | 'unsourced';
  title: string;
  description: string;
  recordType: string;
  category: SearchCategory;
  searchQuery: string;
  searchPreset: DeepSearchPreset | null; // null for living people to protect privacy
  priority: 'high' | 'medium';
  alreadySaved: boolean;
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

export function extractYear(val?: string): number | null {
  const m = (val || '').match(/\b(1[4-9]\d{2}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

function placeTokens(val?: string): Set<string> {
  const stop = new Set([
    'county',
    'co',
    'town',
    'township',
    'city',
    'state',
    'usa',
    'us',
    'united',
    'states',
    'of',
    'the',
    'parish',
    'province',
    'region',
    'district',
    'near',
  ]);
  const tokens = norm(val)
    .split(' ')
    .filter((t) => t.length >= 3 && !stop.has(t));
  return new Set(tokens);
}

function sharedPlaceWord(a?: string, b?: string): string | null {
  const setA = placeTokens(a);
  const setB = placeTokens(b);
  for (const tok of setA) {
    if (setB.has(tok)) return tok.charAt(0).toUpperCase() + tok.slice(1);
  }
  return null;
}

function collectDescendantIds(personId: string, people: Person[]): Set<string> {
  const visited = new Set<string>();
  const stack = [personId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const p of people) {
      if (p.parentIds.includes(cur) && !visited.has(p.id)) {
        stack.push(p.id);
      }
    }
  }
  visited.delete(personId);
  return visited;
}

function buildSpouseMap(people: Person[], marriages: Marriage[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const addPair = (a: string, b: string) => {
    if (!a || !b || a === b) return;
    if (!map.has(a)) map.set(a, new Set());
    if (!map.has(b)) map.set(b, new Set());
    map.get(a)!.add(b);
    map.get(b)!.add(a);
  };
  for (const p of people) {
    for (const sid of p.spouseIds || []) addPair(p.id, sid);
  }
  for (const m of marriages) {
    addPair(m.spouseAId, m.spouseBId);
  }
  return map;
}

function roleForCandidate(candidate: Person): 'Father' | 'Mother' | 'Parent' {
  if (candidate.gender === 'male') return 'Father';
  if (candidate.gender === 'female') return 'Mother';
  return 'Parent';
}

/**
 * Infers ranked likely parent candidates for a single relative using existing
 * tree links, marriage edges, surnames/maiden names, generation gaps, shared
 * places, and biography clues. Prevents circular ancestry cycles.
 */
export function suggestParentsForPerson(
  child: Person,
  allPeople: Person[],
  marriages: Marriage[] = []
): ParentSuggestion[] {
  if ((child.parentIds || []).length >= 2) return [];

  const descendants = collectDescendantIds(child.id, allPeople);
  const existingParentIds = new Set(child.parentIds || []);
  const spouseMap = buildSpouseMap(allPeople, marriages);
  const childSpouses = spouseMap.get(child.id) || new Set<string>();
  const existingParents = allPeople.filter((p) => existingParentIds.has(p.id));

  const childBirthYear = extractYear(child.birthDate);
  const childLast = norm(child.lastName);
  const childMaiden = norm(child.maidenName);
  const childFirst = norm(child.firstName);
  const childBio = norm(child.bio);

  const suggestions: ParentSuggestion[] = [];

  for (const cand of allPeople) {
    if (cand.id === child.id) continue;
    if (existingParentIds.has(cand.id)) continue;
    if (descendants.has(cand.id)) continue;
    if (childSpouses.has(cand.id)) continue;

    const candBirthYear = extractYear(cand.birthDate);
    const candDeathYear = extractYear(cand.deathDate);

    // Chronological feasibility checks
    if (childBirthYear !== null && candBirthYear !== null) {
      const gap = childBirthYear - candBirthYear;
      if (gap < 14 || gap > 75) continue;
    }
    if (childBirthYear !== null && candDeathYear !== null && candDeathYear < childBirthYear - 1) {
      // Allow up to 1 year before birth for posthumous father, reject earlier deaths
      continue;
    }

    let score = 0;
    const reasons: string[] = [];

    // 1. Married to an already linked parent (strongest real-world clue)
    const marriedToExistingParent = existingParents.find((ep) =>
      (spouseMap.get(ep.id) || new Set()).has(cand.id)
    );
    if (marriedToExistingParent) {
      score += 58;
      reasons.push(
        `Spouse of linked parent ${marriedToExistingParent.firstName} ${marriedToExistingParent.lastName}`.trim()
      );
    }

    // 2. Shared surname or maiden name
    const candLast = norm(cand.lastName);
    const candMaiden = norm(cand.maidenName);
    const surnameMatch =
      (childLast && (childLast === candLast || childLast === candMaiden)) ||
      (childMaiden && (childMaiden === candLast || childMaiden === candMaiden));
    if (surnameMatch) {
      score += 22;
      reasons.push(`Shares surname (${child.lastName || child.maidenName})`);
    }

    // 3. Plausible parent-child age gap
    if (childBirthYear !== null && candBirthYear !== null) {
      const gap = childBirthYear - candBirthYear;
      if (gap >= 16 && gap <= 50) {
        score += 24;
        reasons.push(`Born ${gap} years before ${child.firstName}`);
      } else if (gap >= 14 && gap <= 60) {
        score += 10;
        reasons.push(`Plausible age gap (${gap} years)`);
      }
    }

    // 4. Shared birthplace / deathplace region
    const birthShared = sharedPlaceWord(child.birthPlace, cand.birthPlace);
    const resShared = birthShared || sharedPlaceWord(child.birthPlace, cand.deathPlace);
    if (resShared) {
      score += 14;
      reasons.push(`Shared location (${resShared})`);
    }

    // 5. Complementary gender slot when 1 parent is already linked
    if (existingParents.length === 1) {
      const epGender = existingParents[0].gender;
      if (
        (epGender === 'male' && cand.gender === 'female') ||
        (epGender === 'female' && cand.gender === 'male')
      ) {
        score += 10;
        reasons.push(`Fills ${cand.gender === 'female' ? 'mother' : 'father'} slot`);
      }
    }

    // 6. Bio mentions
    const candBio = norm(cand.bio);
    const candFirst = norm(cand.firstName);
    if (
      (childFirst.length >= 3 && candBio.includes(childFirst)) ||
      (candFirst.length >= 3 && childBio.includes(candFirst) && candLast && childBio.includes(candLast))
    ) {
      score += 18;
      reasons.push('Mentioned in biography notes');
    }

    if (score >= 30 && reasons.length > 0) {
      const confidence: SuggestionConfidence =
        score >= 60 ? 'high' : score >= 44 ? 'medium' : 'low';
      suggestions.push({
        id: `${child.id}__${cand.id}`,
        child,
        candidate: cand,
        suggestedRole: roleForCandidate(cand),
        score,
        confidence,
        reasons,
      });
    }
  }

  return suggestions.sort((a, b) => b.score - a.score).slice(0, 4);
}

/**
 * Scans the entire family tree for every relative missing 1 or both parents
 * and returns ranked parent-link suggestions.
 */
export function suggestAllMissingParents(
  people: Person[],
  marriages: Marriage[] = []
): ParentSuggestion[] {
  const all: ParentSuggestion[] = [];
  for (const person of people) {
    if ((person.parentIds || []).length >= 2) continue;
    all.push(...suggestParentsForPerson(person, people, marriages));
  }
  return all.sort((a, b) => b.score - a.score);
}

/**
 * Builds deterministic, zero-quota research hints directly from the user's tree
 * data so users always get actionable clues even when AI search quota is paused.
 * Living relatives never receive external archive search presets.
 */
export function buildSmartTreeHints(
  people: Person[],
  marriages: Marriage[] = [],
  citations: Citation[] = [],
  savedHints: Hint[] = [],
  targetPersonId?: string
): SmartTreeHint[] {
  const citedCounts = new Map<string, number>();
  for (const c of citations) {
    citedCounts.set(c.personId, (citedCounts.get(c.personId) || 0) + 1);
  }

  const savedTitlesByPerson = new Map<string, Set<string>>();
  for (const h of savedHints) {
    if (!savedTitlesByPerson.has(h.personId)) savedTitlesByPerson.set(h.personId, new Set());
    savedTitlesByPerson.get(h.personId)!.add(norm(h.sourceTitle));
  }

  const spouseMap = buildSpouseMap(people, marriages);
  const scope = targetPersonId ? people.filter((p) => p.id === targetPersonId) : people;
  const output: SmartTreeHint[] = [];

  for (const p of scope) {
    const fullName = `${p.firstName} ${p.lastName}`.trim();
    if (!fullName) continue;
    const birthYear = extractYear(p.birthDate);
    const deathYear = extractYear(p.deathDate);
    const parentCount = (p.parentIds || []).length;
    const isDeceased = !p.isLiving;
    const existingSet = savedTitlesByPerson.get(p.id) || new Set<string>();
    const firstSpouseId = Array.from(spouseMap.get(p.id) || [])[0];
    const firstSpouse = firstSpouseId ? people.find((x) => x.id === firstSpouseId) : undefined;
    const spouseName = firstSpouse ? `${firstSpouse.firstName} ${firstSpouse.lastName}`.trim() : '';

    // Hint 1: Missing parents -> suggest census/birth record lookup (deceased only for web search)
    if (parentCount < 2) {
      const title =
        parentCount === 0
          ? `Find parents for ${fullName}`
          : `Find second parent for ${fullName}`;
      const censusYear =
        birthYear !== null && birthYear >= 1780 && birthYear <= 1945
          ? Math.min(1950, Math.ceil((birthYear + 5) / 10) * 10)
          : null;
      const clueQuery = [
        fullName,
        censusYear ? `${censusYear} census` : birthYear ? `${birthYear}` : 'parents birth record',
        p.birthPlace || '',
      ]
        .filter(Boolean)
        .join(' ');
      output.push({
        id: `hint_par_${p.id}`,
        person: p,
        kind: 'missing_parents',
        title,
        description: isDeceased
          ? censusYear
            ? `Search the ${censusYear} census or childhood household records${p.birthPlace ? ` near ${p.birthPlace}` : ''} to identify ${parentCount === 0 ? 'both parents' : 'the missing parent'}.`
            : `Look up birth, baptism, or obituary records${p.birthPlace ? ` in ${p.birthPlace}` : ''} to identify ${parentCount === 0 ? 'both parents' : 'the missing parent'}.`
          : `Marked as living — add parent links privately inside your family tree (excluded from public archive queries).`,
        recordType: censusYear ? `${censusYear} Census Lead` : 'Parentage Research Lead',
        category: censusYear ? 'census' : 'vital',
        searchQuery: clueQuery,
        searchPreset: isDeceased
          ? {
              title: `Find Parents: ${fullName}`,
              firstName: p.firstName,
              lastName: p.lastName,
              birthYear: birthYear ? String(birthYear) : '',
              birthPlace: p.birthPlace || '',
              deathYear: deathYear ? String(deathYear) : '',
              deathPlace: p.deathPlace || '',
              spouseName,
              extraContext: censusYear
                ? `Search for childhood household in ${censusYear} census listing parents`
                : 'Search for parents names on birth, marriage, or death record',
              category: censusYear ? 'census' : 'vital',
              personId: p.id,
              deepMode: true,
            }
          : null,
        priority: 'high',
        alreadySaved: existingSet.has(norm(title)),
      });
    }

    // Hint 2: Historic military draft / service clue (males deceased, right age window)
    if (isDeceased && p.gender === 'male' && birthYear !== null) {
      let conflict: string | null = null;
      if (birthYear >= 1872 && birthYear <= 1900) conflict = 'WWI draft registration';
      else if (birthYear >= 1898 && birthYear <= 1928) conflict = 'WWII draft or enlistment';
      else if (birthYear >= 1820 && birthYear <= 1848) conflict = 'Civil War service & pension';

      if (conflict) {
        const title = `Check ${conflict} for ${fullName}`;
        output.push({
          id: `hint_mil_${p.id}`,
          person: p,
          kind: 'military_clue',
          title,
          description: `Born in ${birthYear}, ${p.firstName} falls within the age range for ${conflict} records—often listing exact birthdates, parents, or next of kin.`,
          recordType: 'Military Lead',
          category: 'military',
          searchQuery: [fullName, conflict, p.birthPlace || p.deathPlace || ''].filter(Boolean).join(' '),
          searchPreset: {
            title: `Military Records: ${fullName}`,
            firstName: p.firstName,
            lastName: p.lastName,
            birthYear: String(birthYear),
            birthPlace: p.birthPlace || '',
            deathYear: deathYear ? String(deathYear) : '',
            deathPlace: p.deathPlace || '',
            spouseName,
            extraContext: conflict,
            category: 'military',
            personId: p.id,
            deepMode: true,
          },
          priority: 'medium',
          alreadySaved: existingSet.has(norm(title)),
        });
      }
    }

    // Hint 3: Obituary & death record clue for deceased relatives
    if (isDeceased && (deathYear !== null || p.deathPlace)) {
      const title = `Look up obituary for ${fullName}`;
      output.push({
        id: `hint_obit_${p.id}`,
        person: p,
        kind: 'vital_clue',
        title,
        description: `Obituaries${deathYear ? ` from ${deathYear}` : ''}${p.deathPlace ? ` in ${p.deathPlace}` : ''} frequently list surviving parents, siblings, maiden names, and burial grounds.`,
        recordType: 'Obituary Lead',
        category: 'obituary',
        searchQuery: [fullName, 'obituary', deathYear ? String(deathYear) : '', p.deathPlace || '']
          .filter(Boolean)
          .join(' '),
        searchPreset: {
          title: `Obituary Search: ${fullName}`,
          firstName: p.firstName,
          lastName: p.lastName,
          birthYear: birthYear ? String(birthYear) : '',
          birthPlace: p.birthPlace || '',
          deathYear: deathYear ? String(deathYear) : '',
          deathPlace: p.deathPlace || '',
          spouseName,
          extraContext: 'Find obituary naming parents, siblings, or burial place',
          category: 'obituary',
          personId: p.id,
          deepMode: true,
        },
        priority: parentCount < 2 ? 'high' : 'medium',
        alreadySaved: existingSet.has(norm(title)),
      });
    }

    // Hint 4: Unsourced deceased relative with dates
    if (isDeceased && (citedCounts.get(p.id) || 0) === 0 && (birthYear !== null || deathYear !== null)) {
      const title = `Add a source citation for ${fullName}`;
      output.push({
        id: `hint_src_${p.id}`,
        person: p,
        kind: 'unsourced',
        title,
        description: `${fullName} has vital dates recorded but no linked source citations yet. Verify dates against an open archive or family document.`,
        recordType: 'Citation Needed',
        category: 'all',
        searchQuery: [fullName, birthYear ? String(birthYear) : '', p.birthPlace || '']
          .filter(Boolean)
          .join(' '),
        searchPreset: {
          title: `Verify Sources: ${fullName}`,
          firstName: p.firstName,
          lastName: p.lastName,
          birthYear: birthYear ? String(birthYear) : '',
          birthPlace: p.birthPlace || '',
          deathYear: deathYear ? String(deathYear) : '',
          deathPlace: p.deathPlace || '',
          spouseName,
          category: 'all',
          personId: p.id,
          deepMode: true,
        },
        priority: 'medium',
        alreadySaved: existingSet.has(norm(title)),
      });
    }
  }

  return output.sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'high' ? -1 : 1));
}
