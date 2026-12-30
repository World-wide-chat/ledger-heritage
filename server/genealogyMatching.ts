import crypto from 'node:crypto';
import {
  extractInternationalNameVariants,
  normalizeInternationalDate,
  normalizeInternationalText,
} from './internationalGenealogy.ts';

// Common historical English / European given-name variants & spelling equivalences
const NAME_EQUIVALENTS: Record<string, string[]> = {
  william: ['wm', 'will', 'willy', 'willie', 'bill', 'billy', 'liam', 'wilhelm'],
  john: ['jno', 'jack', 'johnny', 'johan', 'johann', 'jonathan', 'jehan'],
  james: ['jas', 'jim', 'jimmy', 'jamie', 'jacob', 'jacobus'],
  robert: ['robt', 'bob', 'bobby', 'rob', 'robbie', 'rupert'],
  thomas: ['thos', 'tom', 'tommy', 'thom'],
  charles: ['chas', 'charlie', 'charley', 'carl', 'karl'],
  george: ['geo', 'georgie', 'jorge', 'georg'],
  richard: ['rich', 'rick', 'dick', 'ricardo'],
  henry: ['hy', 'harry', 'hank', 'heinrich', 'henri'],
  edward: ['ed', 'eddie', 'edwin', 'ned', 'ted', 'eduard'],
  joseph: ['jos', 'joe', 'joey', 'josef', 'jose'],
  samuel: ['sam', 'sammy', 'saml'],
  benjamin: ['ben', 'benj', 'benny'],
  alexander: ['alex', 'alec', 'sandy', 'xander'],
  elizabeth: ['eliza', 'liz', 'lizzie', 'betsy', 'betty', 'beth', 'lisa', 'elisabeth', 'libby'],
  margaret: ['maggie', 'peggy', 'marge', 'margie', 'meg', 'gretchen', 'marguerite'],
  catherine: ['katherine', 'katharine', 'kate', 'katie', 'cathy', 'kathy', 'kitty', 'catalina'],
  katherine: ['catherine', 'katharine', 'kate', 'katie', 'cathy', 'kathy', 'kitty'],
  mary: ['marie', 'maria', 'polly', 'molly', 'mae', 'may', 'mamie'],
  ann: ['anne', 'anna', 'annie', 'nancy', 'nan'],
  anne: ['ann', 'anna', 'annie', 'nancy', 'nan'],
  sarah: ['sally', 'sadie', 'sara'],
  jane: ['jennie', 'jenny', 'janet', 'jean', 'joan'],
  rebecca: ['becky', 'becca', 'rebekah'],
  abigail: ['abby', 'abbie', 'gail'],
  francis: ['frank', 'frances', 'fanny'],
  frances: ['fanny', 'fannie', 'fran', 'francis'],
  dorothy: ['dot', 'dottie', 'dolly', 'dorothea'],
  eleanor: ['ellen', 'nell', 'nellie', 'nora', 'eleanora'],
  helen: ['helena', 'ellen', 'nell', 'nellie', 'lena'],
  susannah: ['susan', 'susie', 'sue', 'sukey'],
  susan: ['susannah', 'susie', 'sue', 'sukey'],
  patrick: ['pat', 'paddy', 'patsy'],
  michael: ['mike', 'mick', 'mickey', 'miguel'],
  daniel: ['dan', 'danny'],
  david: ['dave', 'davey'],
  peter: ['pete', 'pietro', 'pedro'],
  andrew: ['andy', 'drew', 'andreas'],
  frederick: ['fred', 'freddie', 'friedrich'],
  nicholas: ['nick', 'nico', 'nicolas'],
  christopher: ['chris', 'kit', 'kristopher'],
  jacob: ['jake', 'jakob', 'james'],
  stephen: ['steven', 'steve', 'stefan'],
  steven: ['stephen', 'steve', 'stefan'],
  philip: ['phillip', 'phil', 'felipe'],
  phillip: ['philip', 'phil', 'felipe'],
  mathilda: ['matilda', 'tillie', 'mattie', 'maud'],
  matilda: ['mathilda', 'tillie', 'mattie', 'maud'],
  amanda: ['mandy'],
  caroline: ['carrie', 'carol', 'carolina', 'lina'],
  charlotte: ['lottie', 'charlie'],
  emily: ['emma', 'emmie', 'emilia'],
  hannah: ['anna', 'annie', 'hannah'],
  harriet: ['hattie', 'henrietta'],
  julia: ['julie', 'juliet'],
  laura: ['laurie', 'lora'],
  lucy: ['lucia', 'lucille'],
  martha: ['mattie', 'patsy', 'patty'],
  rachel: ['racheal', 'rachael'],
  theresa: ['teresa', 'tess', 'tessie', 'tracy'],
};

export function normalizeText(raw: string | undefined | null): string {
  return normalizeInternationalText(raw);
}

export function soundex(raw: string | undefined | null): string {
  const cleaned = normalizeText(raw).replace(/[^a-z]/g, '');
  if (!cleaned) return '';
  const first = cleaned[0].toUpperCase();
  const map: Record<string, string> = {
    b: '1', f: '1', p: '1', v: '1',
    c: '2', g: '2', j: '2', k: '2', q: '2', s: '2', x: '2', z: '2',
    d: '3', t: '3',
    l: '4',
    m: '5', n: '5',
    r: '6',
  };
  let code = first;
  let prev = map[cleaned[0]] || '';
  for (let i = 1; i < cleaned.length && code.length < 4; i++) {
    const ch = cleaned[i];
    const digit = map[ch] || '';
    if (digit && digit !== prev) {
      code += digit;
    }
    prev = digit;
  }
  return code.padEnd(4, '0');
}

export function expandNameVariants(firstName?: string | null, middleName?: string | null, surname?: string | null, maidenName?: string | null): string[] {
  const out = new Set<string>();
  const f = normalizeText(firstName);
  const m = normalizeText(middleName);
  const s = normalizeText(surname);
  const mn = normalizeText(maidenName);

  if (f) {
    out.add(f);
    for (const v of NAME_EQUIVALENTS[f] || []) out.add(v);
    // Reverse lookup for nicknames (e.g. "bill" -> "william")
    for (const [canon, alts] of Object.entries(NAME_EQUIVALENTS)) {
      if (alts.includes(f)) {
        out.add(canon);
        for (const a of alts) out.add(a);
      }
    }
  }
  if (m) out.add(m);
  if (s) {
    out.add(s);
    // Common surname spelling variants (e.g. Smith/Smyth, Mac/Mc, -son/-sen)
    if (s.startsWith('mac') && s.length > 4) out.add(`mc${s.slice(3)}`);
    if (s.startsWith('mc') && s.length > 3) out.add(`mac${s.slice(2)}`);
    if (s.endsWith('son')) out.add(`${s.slice(0, -3)}sen`);
    if (s.endsWith('sen')) out.add(`${s.slice(0, -3)}son`);
    if (s.includes('y')) out.add(s.replace(/y/g, 'i'));
    if (s.includes('i')) out.add(s.replace(/i/g, 'y'));
    if (s.endsWith('e') && s.length > 3) out.add(s.slice(0, -1));
  }
  if (mn) {
    out.add(mn);
    if (mn.startsWith('mac') && mn.length > 4) out.add(`mc${mn.slice(3)}`);
    if (mn.startsWith('mc') && mn.length > 3) out.add(`mac${mn.slice(2)}`);
  }
  const intl = extractInternationalNameVariants({
    firstName,
    middleName,
    surname,
    maidenName,
  });
  for (const v of intl.variants) {
    const nv = normalizeText(v);
    if (nv) out.add(nv);
  }
  return Array.from(out).slice(0, 32);
}

export function extractYear(raw: string | number | undefined | null): number | null {
  return normalizeInternationalDate(raw).eventYear;
}

export function isLikelyLiving(input: {
  isLiving?: boolean | null;
  birthYear?: number | null;
  birthDate?: string | null;
  deathYear?: number | null;
  deathDate?: string | null;
}): boolean {
  if (input.isLiving === true) return true;
  if (input.deathYear || (input.deathDate && input.deathDate.trim().length > 0)) return false;
  const bYear = input.birthYear ?? extractYear(input.birthDate);
  const currentYear = new Date().getUTCFullYear();
  if (bYear !== null && bYear >= currentYear - 110) {
    return true;
  }
  return false;
}

export function computeRecordDedupeHash(input: {
  moduleType: string;
  fullName: string;
  birthYear?: number | null;
  eventYear?: number | null;
  location?: string | null;
  referenceCode?: string | null;
  sourceUrl?: string | null;
}): string {
  const sourceIdent = normalizeText(input.referenceCode) || normalizeText(input.sourceUrl);
  const key = [
    normalizeText(input.moduleType),
    normalizeText(input.fullName),
    input.birthYear ?? '',
    input.eventYear ?? '',
    normalizeText(input.location),
    sourceIdent,
  ].join('|');
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32);
}

function tokenOverlapScore(a?: string | null, b?: string | null): number {
  const ta = new Set(normalizeText(a).split(' ').filter((t) => t.length >= 2));
  const tb = new Set(normalizeText(b).split(' ').filter((t) => t.length >= 2));
  if (ta.size === 0 || tb.size === 0) return 0;
  let hits = 0;
  for (const t of ta) {
    if (tb.has(t)) hits++;
  }
  return hits / Math.min(ta.size, tb.size);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export interface ProfileQueryInput {
  id?: string;
  firstName?: string;
  middleName?: string;
  lastName?: string;
  maidenName?: string;
  alternateNames?: string[];
  birthDate?: string;
  deathDate?: string;
  birthPlace?: string;
  deathPlace?: string;
  location?: string;
  placesOfResidence?: string[];
  parentNames?: string[];
  spouseNames?: string[];
  childrenNames?: string[];
  otherRelationships?: string[];
  relatedNames?: string[];
  eventHints?: string[];
}

export interface RecordCandidateRow {
  id: string;
  module_type: string;
  subtype?: string | null;
  full_name: string;
  first_name?: string | null;
  middle_name?: string | null;
  surname?: string | null;
  maiden_name?: string | null;
  name_variants?: string[] | null;
  surname_soundex?: string | null;
  first_name_soundex?: string | null;
  birth_date?: string | null;
  birth_year?: number | null;
  birth_place?: string | null;
  death_date?: string | null;
  death_year?: number | null;
  death_place?: string | null;
  event_date?: string | null;
  event_year?: number | null;
  event_location?: string | null;
  country?: string | null;
  state_province?: string | null;
  county?: string | null;
  city?: string | null;
  world_region?: string | null;
  original_name?: string | null;
  original_language?: string | null;
  normalized_name?: string | null;
  calendar_system?: string | null;
  original_date_text?: string | null;
  normalized_year_start?: number | null;
  normalized_year_end?: number | null;
  historical_jurisdiction?: string | null;
  modern_country?: string | null;
  location_variants?: string[] | null;
  collection_id?: string | null;
  repository_id?: string | null;
  created_at?: string | null;
  family_summary?: string | null;
  related_names?: string[] | null;
  source_title?: string | null;
  source_url?: string | null;
  reference_code?: string | null;
  transcript?: string | null;
  is_living?: boolean;
  is_private?: boolean;
}

export interface MatchScoreResult {
  score: number;
  confidenceLevel: 'high' | 'moderate' | 'low';
  evidence: string[];
}

function splitNameParts(fullName: string): { first: string; last: string; normFull: string } {
  const normFull = normalizeText(fullName);
  const tokens = normFull.split(' ').filter(Boolean);
  return {
    first: tokens[0] || '',
    last: tokens.length > 1 ? tokens[tokens.length - 1] : '',
    normFull,
  };
}

function matchNamesAgainstText(names: string[] | undefined, haystack: string): string[] {
  if (!names || names.length === 0 || !haystack) return [];
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const trimmed = raw.trim();
    const norm = normalizeText(trimmed);
    if (norm.length < 3 || seen.has(norm)) continue;
    if (haystack.includes(norm)) {
      seen.add(norm);
      matched.push(trimmed);
    } else {
      const tokens = norm.split(' ').filter((t) => t.length >= 3);
      if (tokens.length >= 2 && tokens.every((t) => haystack.includes(t))) {
        seen.add(norm);
        matched.push(trimmed);
      }
    }
  }
  return matched;
}

export function scoreRecordMatch(profile: ProfileQueryInput, record: RecordCandidateRow): MatchScoreResult {
  let score = 0;
  const evidence: string[] = [];

  const pf = normalizeText(profile.firstName);
  const pm = normalizeText(profile.middleName);
  const ps = normalizeText(profile.lastName);
  const pmn = normalizeText(profile.maidenName);

  const rf = normalizeText(record.first_name || record.full_name.split(' ')[0]);
  const rm = normalizeText(record.middle_name);
  const rs = normalizeText(record.surname || record.full_name.split(' ').slice(-1)[0]);
  const rmn = normalizeText(record.maiden_name);

  const pFirstVariants = expandNameVariants(pf, pm, ps, pmn);
  const rAltList = [
    ...(record.name_variants || []),
    record.original_name || '',
    record.normalized_name || '',
  ].filter(Boolean);
  const rVariants = new Set(rAltList.map(normalizeText));
  const rFullNorm = normalizeText(record.full_name);
  const rOrigNorm = normalizeText(record.original_name);

  const pAltParts = (profile.alternateNames || [])
    .map((n) => ({ raw: n.trim(), ...splitNameParts(n) }))
    .filter((x) => x.normFull.length >= 2);
  const pAltFirsts = new Set(pAltParts.map((x) => x.first).filter(Boolean));
  const pAltLasts = new Set(pAltParts.map((x) => x.last).filter(Boolean));
  const pAltFullMatched = pAltParts.find(
    (alt) =>
      alt.normFull.length >= 4 &&
      (alt.normFull === rFullNorm ||
        alt.normFull === rOrigNorm ||
        rVariants.has(alt.normFull))
  );

  // First name comparison
  if (pf && rf) {
    if (pf === rf) {
      score += 24;
      evidence.push('Exact given name match');
    } else if (pAltFirsts.has(rf)) {
      score += 20;
      evidence.push(`Alternate name given-name match (${record.first_name || rf})`);
    } else if (pFirstVariants.includes(rf) || rVariants.has(pf)) {
      score += 18;
      evidence.push(`Historical given name variation (${profile.firstName} ≈ ${record.first_name || rf})`);
    } else if (soundex(pf) && soundex(pf) === soundex(rf)) {
      score += 14;
      evidence.push(`Phonetic given name match (${soundex(pf)})`);
    } else if (levenshtein(pf, rf) <= 2 && Math.max(pf.length, rf.length) >= 4) {
      score += 12;
      evidence.push('Close spelling match on given name');
    }
  } else if (pAltFullMatched) {
    score += 22;
    evidence.push(`Alternate name match (${pAltFullMatched.raw})`);
  }

  // Exact alternate full name bonus (if primary first didn't already match exactly)
  if (pAltFullMatched && !(pf && rf && pf === rf && ps && rs && ps === rs)) {
    score += 10;
    evidence.push(`Matches documented alternate name "${pAltFullMatched.raw}"`);
  }

  // Middle name comparison
  if (pm && rm) {
    if (pm === rm || pm[0] === rm[0]) {
      score += pm === rm ? 8 : 4;
      evidence.push(pm === rm ? 'Exact middle name match' : 'Matching middle initial');
    }
  }

  // Surname / Maiden / Alternate surname comparison
  const pSurnames = Array.from(new Set([ps, pmn, ...pAltLasts].filter(Boolean)));
  const rSurnames = Array.from(new Set([rs, rmn].filter(Boolean)));
  let surnameBest = 0;
  let surnameNote = '';
  for (const a of pSurnames) {
    for (const b of rSurnames) {
      const isPrimary = a === ps;
      const isMaiden = a === pmn || b === rmn;
      if (a === b && surnameBest < 32) {
        surnameBest = 32;
        surnameNote = isPrimary && !isMaiden
          ? 'Exact surname match'
          : isMaiden
          ? 'Exact maiden/surname match'
          : 'Alternate name surname match';
      } else if (soundex(a) && soundex(a) === soundex(b) && surnameBest < 22) {
        surnameBest = 22;
        surnameNote = `Phonetic surname match (${soundex(a)})`;
      } else if (levenshtein(a, b) <= 2 && Math.max(a.length, b.length) >= 4 && surnameBest < 20) {
        surnameBest = 20;
        surnameNote = 'Spelling variation match on surname';
      }
    }
  }
  if (surnameBest > 0) {
    score += surnameBest;
    evidence.push(surnameNote);
  }

  // Birth year comparison
  const pBirthYear = extractYear(profile.birthDate);
  const rBirthYear = record.birth_year ?? extractYear(record.birth_date);
  if (pBirthYear !== null && rBirthYear !== null) {
    const diff = Math.abs(pBirthYear - rBirthYear);
    if (diff === 0) {
      score += 20;
      evidence.push(`Exact birth year match (${rBirthYear})`);
    } else if (diff <= 2) {
      score += 14;
      evidence.push(`Birth year within ${diff} year${diff === 1 ? '' : 's'} (${rBirthYear})`);
    } else if (diff <= 5) {
      score += 7;
      evidence.push(`Approximate birth year (${rBirthYear})`);
    }
  }

  // Death year comparison
  const pDeathYear = extractYear(profile.deathDate);
  const rDeathYear = record.death_year ?? extractYear(record.death_date);
  if (pDeathYear !== null && rDeathYear !== null) {
    const diff = Math.abs(pDeathYear - rDeathYear);
    if (diff === 0) {
      score += 16;
      evidence.push(`Exact death year match (${rDeathYear})`);
    } else if (diff <= 2) {
      score += 10;
      evidence.push(`Death year within ${diff} year${diff === 1 ? '' : 's'} (${rDeathYear})`);
    }
  }

  // Location & places of residence overlap
  const pLoc = [
    profile.birthPlace,
    profile.deathPlace,
    profile.location,
    ...(profile.placesOfResidence || []),
  ]
    .filter(Boolean)
    .join(' ');
  const rLoc = [
    record.birth_place,
    record.death_place,
    record.event_location,
    record.city,
    record.county,
    record.state_province,
    record.country,
    record.historical_jurisdiction,
    record.modern_country,
    ...(record.location_variants || []),
  ]
    .filter(Boolean)
    .join(' ');
  const locScore = tokenOverlapScore(pLoc, rLoc);
  const resOnlyLoc = (profile.placesOfResidence || []).filter(Boolean).join(' ');
  const resOverlap = resOnlyLoc ? tokenOverlapScore(resOnlyLoc, rLoc) : 0;
  if (locScore >= 0.6) {
    score += 16;
    evidence.push(
      resOverlap >= 0.5 ? 'Strong match with documented place of residence' : 'Strong geographic location match'
    );
  } else if (locScore >= 0.3 || resOverlap >= 0.4) {
    score += 9;
    evidence.push(
      resOverlap >= 0.4 ? 'Residence place overlap' : 'Partial location match'
    );
  }

  // Family relationships comparison (parents, spouses, children, other relatives)
  const recordRelText = normalizeText([
    ...(record.related_names || []),
    record.family_summary || '',
    record.transcript || '',
  ].join(' '));

  const matchedParents = matchNamesAgainstText(profile.parentNames, recordRelText);
  const matchedSpouses = matchNamesAgainstText(profile.spouseNames, recordRelText);
  const matchedChildren = matchNamesAgainstText(profile.childrenNames, recordRelText);
  const matchedOther = matchNamesAgainstText(profile.otherRelationships, recordRelText);

  const labeledMatchedSet = new Set(
    [...matchedParents, ...matchedSpouses, ...matchedChildren, ...matchedOther].map(normalizeText)
  );
  const fallbackMatched = matchNamesAgainstText(profile.relatedNames, recordRelText).filter(
    (name) => !labeledMatchedSet.has(normalizeText(name))
  );

  const totalRelHits =
    matchedParents.length +
    matchedSpouses.length +
    matchedChildren.length +
    matchedOther.length +
    fallbackMatched.length;

  if (totalRelHits > 0) {
    score += Math.min(20, totalRelHits * 10);
    if (matchedParents.length > 0) {
      evidence.push(`Parent match (${matchedParents.slice(0, 2).join(', ')})`);
    }
    if (matchedSpouses.length > 0) {
      evidence.push(`Spouse match (${matchedSpouses.slice(0, 2).join(', ')})`);
    }
    if (matchedChildren.length > 0) {
      evidence.push(`Child match (${matchedChildren.slice(0, 3).join(', ')})`);
    }
    if (matchedOther.length > 0) {
      evidence.push(`Other relationship match (${matchedOther.slice(0, 2).join(', ')})`);
    }
    if (fallbackMatched.length > 0) {
      evidence.push(`Family relationship overlap (${fallbackMatched.slice(0, 3).join(', ')})`);
    }
  }

  // Historical event / occupation context overlap
  const eventTerms = (profile.eventHints || []).map((h) => normalizeText(h)).filter((h) => h.length >= 3);
  if (eventTerms.length > 0) {
    const rEventContext = normalizeText([
      record.subtype || '',
      record.event_location || '',
      record.event_date || '',
      record.event_year ? String(record.event_year) : '',
      record.source_title || '',
      record.transcript || '',
    ].join(' '));
    const matchedEvents: string[] = [];
    for (const hint of profile.eventHints || []) {
      const normHint = normalizeText(hint);
      if (normHint.length >= 3 && rEventContext.includes(normHint)) {
        matchedEvents.push(hint.trim());
      }
    }
    if (matchedEvents.length > 0) {
      score += Math.min(12, matchedEvents.length * 6);
      evidence.push(`Historical event context match (${matchedEvents.slice(0, 2).join(', ')})`);
    }
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const confidenceLevel: 'high' | 'moderate' | 'low' =
    clamped >= 72 ? 'high' : clamped >= 45 ? 'moderate' : 'low';

  return { score: clamped, confidenceLevel, evidence };
}

export interface ProfileComparisonResult extends MatchScoreResult {
  differences: string[];
  autoMerged: false;
}

export function compareRecordWithProfile(
  profile: ProfileQueryInput,
  record: RecordCandidateRow,
  details?: Record<string, unknown> | null
): ProfileComparisonResult {
  // Enrich related_names & event context from linked module details if available
  const extraRelated: string[] = [...(record.related_names || [])];
  if (record.family_summary) extraRelated.push(record.family_summary);
  if (details) {
    for (const key of [
      'father_name',
      'mother_name',
      'mother_maiden_name',
      'spouse_name',
      'head_of_household',
      'grantor_or_testator',
      'grantee_or_heirs',
      'sponsors_or_godparents',
    ]) {
      const val = details[key];
      if (typeof val === 'string' && val.trim()) extraRelated.push(val.trim());
    }
    if (Array.isArray(details.spouse_names)) {
      for (const s of details.spouse_names) {
        if (typeof s === 'string' && s.trim()) extraRelated.push(s.trim());
      }
    }
  }

  const enrichedRecord: RecordCandidateRow = {
    ...record,
    related_names: Array.from(new Set(extraRelated)).slice(0, 25),
  };

  const base = scoreRecordMatch(profile, enrichedRecord);
  const differences: string[] = [];

  const pf = normalizeText(profile.firstName);
  const ps = normalizeText(profile.lastName);
  const pmn = normalizeText(profile.maidenName);
  const pAltParts = (profile.alternateNames || []).map(splitNameParts);
  const pAltFirsts = pAltParts.map((x) => x.first).filter(Boolean);
  const pAltLasts = pAltParts.map((x) => x.last).filter(Boolean);

  const rf = normalizeText(record.first_name || record.full_name.split(' ')[0]);
  const rs = normalizeText(record.surname || record.full_name.split(' ').slice(-1)[0]);
  const rmn = normalizeText(record.maiden_name);

  if (pf && rf) {
    const firstCompatible =
      pf === rf ||
      pAltFirsts.includes(rf) ||
      expandNameVariants(pf).includes(rf) ||
      (soundex(pf) && soundex(pf) === soundex(rf)) ||
      (levenshtein(pf, rf) <= 2 && Math.max(pf.length, rf.length) >= 4);
    if (!firstCompatible) {
      differences.push(`Given name differs: tree "${profile.firstName}" vs. record "${record.first_name || rf}"`);
    }
  }

  const pSurnames = Array.from(new Set([ps, pmn, ...pAltLasts].filter(Boolean)));
  const rSurnames = Array.from(new Set([rs, rmn].filter(Boolean)));
  if (pSurnames.length > 0 && rSurnames.length > 0) {
    const anySurnameCompatible = pSurnames.some((a) =>
      rSurnames.some((b) => a === b || (soundex(a) && soundex(a) === soundex(b)) || levenshtein(a, b) <= 2)
    );
    if (!anySurnameCompatible) {
      differences.push(`Surname differs: tree "${profile.lastName || profile.maidenName}" vs. record "${record.surname || record.maiden_name || rs}"`);
    }
  }

  const pBirthYear = extractYear(profile.birthDate);
  const rBirthYear = record.birth_year ?? extractYear(record.birth_date);
  if (pBirthYear !== null && rBirthYear !== null && Math.abs(pBirthYear - rBirthYear) > 2) {
    const delta = Math.abs(pBirthYear - rBirthYear);
    differences.push(
      `Birth year differs by ${delta} year${delta === 1 ? '' : 's'}: tree ${pBirthYear} vs. record ${rBirthYear}`
    );
  }

  const pDeathYear = extractYear(profile.deathDate);
  const rDeathYear = record.death_year ?? extractYear(record.death_date);
  if (pDeathYear !== null && rDeathYear !== null && Math.abs(pDeathYear - rDeathYear) > 2) {
    const delta = Math.abs(pDeathYear - rDeathYear);
    differences.push(
      `Death year differs by ${delta} year${delta === 1 ? '' : 's'}: tree ${pDeathYear} vs. record ${rDeathYear}`
    );
  }

  if (pBirthYear !== null && rDeathYear !== null && rDeathYear < pBirthYear) {
    differences.push(`Timeline conflict: record death year (${rDeathYear}) is before tree birth year (${pBirthYear})`);
  }
  if (pDeathYear !== null && record.event_year && record.event_year > pDeathYear + 2 && record.module_type !== 'burial' && record.module_type !== 'land_probate' && record.module_type !== 'newspaper') {
    differences.push(`Timeline conflict: record event year (${record.event_year}) is after tree death year (${pDeathYear})`);
  }

  const pLoc = [
    profile.birthPlace,
    profile.deathPlace,
    profile.location,
    ...(profile.placesOfResidence || []),
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  const rLoc = [
    record.birth_place,
    record.death_place,
    record.event_location,
    record.city,
    record.county,
    record.state_province,
    record.country,
    record.historical_jurisdiction,
    record.modern_country,
  ]
    .filter(Boolean)
    .join(' ')
    .trim();
  if (pLoc && rLoc && tokenOverlapScore(pLoc, rLoc) === 0) {
    differences.push(`Locations do not overlap: tree "${pLoc.slice(0, 80)}${pLoc.length > 80 ? '…' : ''}" vs. record "${rLoc.slice(0, 80)}${rLoc.length > 80 ? '…' : ''}"`);
  }

  // Detail-level spouse / parent conflicts when explicitly recorded
  if (details) {
    if (typeof details.spouse_name === 'string' && details.spouse_name.trim() && (profile.spouseNames || []).length > 0) {
      const recSpouse = details.spouse_name.trim();
      const anySpouseOverlap = (profile.spouseNames || []).some((sp) => tokenOverlapScore(sp, recSpouse) > 0);
      if (!anySpouseOverlap) {
        differences.push(`Spouse differs: tree lists "${profile.spouseNames!.slice(0, 2).join(', ')}" vs. record "${recSpouse}"`);
      }
    }
    const recParents = [details.father_name, details.mother_name]
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
    if (recParents.length > 0 && (profile.parentNames || []).length > 0) {
      const missingParents = recParents.filter(
        (rp) => !(profile.parentNames || []).some((pp) => tokenOverlapScore(pp, rp) > 0)
      );
      if (missingParents.length === recParents.length) {
        differences.push(`Parents differ: tree lists "${profile.parentNames!.slice(0, 2).join(', ')}" vs. record "${recParents.join(', ')}"`);
      }
    }
  }

  return {
    ...base,
    differences,
    autoMerged: false,
  };
}

export function redactLivingRecord<T extends RecordCandidateRow>(record: T, viewerIsAdmin: boolean): T {
  const living = isLikelyLiving({
    isLiving: record.is_living,
    birthYear: record.birth_year,
    birthDate: record.birth_date,
    deathYear: record.death_year,
    deathDate: record.death_date,
  });

  if (viewerIsAdmin || (!living && !record.is_private)) {
    return { ...record, is_living: living };
  }

  return {
    ...record,
    full_name: record.is_private ? 'Private Record' : 'Living Individual (Protected)',
    first_name: null,
    middle_name: null,
    surname: null,
    maiden_name: null,
    name_variants: [],
    birth_date: null,
    birth_year: null,
    birth_place: null,
    death_date: null,
    death_year: null,
    death_place: null,
    event_date: null,
    transcript: null,
    source_url: null,
    is_living: living,
  };
}
