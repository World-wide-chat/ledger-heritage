import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { MAX_LENGTHS, type CitationConfidence, type Gender, type MarriageStatus } from '../types';

export type ImportFormat = 'gedcom' | 'csv' | 'json';

export interface ParsedPerson {
  tempId: string;
  firstName: string;
  lastName: string;
  maidenName: string;
  gender: Gender;
  isLiving: boolean;
  birthDate: string;
  birthPlace: string;
  deathDate: string;
  deathPlace: string;
  occupation: string;
  bio: string;
  parentTempIds: string[];
  spouseTempIds: string[];
}

export interface ParsedMarriage {
  tempId: string;
  spouseATempId: string;
  spouseBTempId: string;
  marriageDate: string;
  marriagePlace: string;
  status: MarriageStatus;
  notes: string;
}

export interface ParsedCitation {
  tempId: string;
  personTempId: string;
  title: string;
  repository: string;
  recordType: string;
  url: string;
  confidence: CitationConfidence;
  notes: string;
}

export interface ParsedTreeData {
  format: ImportFormat;
  sourcePlatform: string;
  suggestedTitle: string;
  suggestedDescription: string;
  people: ParsedPerson[];
  marriages: ParsedMarriage[];
  citations: ParsedCitation[];
  warnings: string[];
  truncatedCount: number;
}

export const MAX_IMPORT_PEOPLE = 500;
export const MAX_IMPORT_MARRIAGES = 300;
export const MAX_IMPORT_CITATIONS = 300;

function makeId(prefix: string): string {
  const rand = doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  return `${prefix}_${rand || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`}`;
}

function clamp(val: string | undefined | null, max: number): string {
  return (val ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function clampMultiline(val: string | undefined | null, max: number): string {
  return (val ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function extractYear(dateStr: string): number | null {
  const m = dateStr.match(/\b(1\d{3}|20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function extractFirstUrl(text: string): string {
  const m = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  return m ? m[0].slice(0, MAX_LENGTHS.url) : '';
}

function inferPlatform(sourceCode: string, sourceName: string): string {
  const hay = `${sourceCode} ${sourceName}`.toLowerCase();
  if (hay.includes('ancestry')) return 'Ancestry.com';
  if (hay.includes('myheritage')) return 'MyHeritage';
  if (hay.includes('findmypast')) return 'Findmypast';
  if (hay.includes('ftm') || hay.includes('family tree maker')) return 'Family Tree Maker';
  if (hay.includes('rmagic') || hay.includes('rootsmagic')) return 'RootsMagic';
  if (hay.includes('gramps')) return 'Gramps';
  if (hay.includes('wikitree')) return 'WikiTree';
  if (hay.includes('geni')) return 'Geni';
  if (hay.includes('legacy')) return 'Legacy Family Tree';
  if (hay.includes('macfamilytree')) return 'MacFamilyTree';
  if (hay.includes('heritage ledger') || hay.includes('heritage_ledger') || hay.includes('kinfold')) return 'Heritage Ledger';
  if (hay.includes('paf')) return 'Personal Ancestral File';
  if (hay.includes('reunion')) return 'Reunion';
  return sourceName.trim() || sourceCode.trim() || 'GEDCOM Archive';
}

function parseGender(val: string): Gender {
  const g = val.trim().toLowerCase();
  if (g === 'm' || g === 'male' || g === 'man') return 'male';
  if (g === 'f' || g === 'female' || g === 'woman') return 'female';
  if (g === 'x' || g === 'o' || g === 'other' || g === 'nonbinary' || g === 'non-binary') return 'other';
  return 'unknown';
}

function titleFromFilename(fileName: string): string {
  const base = fileName.replace(/\.(ged|gedcom|csv|json|txt)$/i, '');
  const cleaned = base.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Imported Family Tree';
  return cleaned
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ')
    .slice(0, MAX_LENGTHS.title);
}

// --- GEDCOM AST Parser (supports 5.5, 5.5.1, 7.0, CONC/CONT, xrefs) ---

interface GedNode {
  level: number;
  xref?: string;
  tag: string;
  value: string;
  children: GedNode[];
}

function parseGedcomTree(raw: string): GedNode[] {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const roots: GedNode[] = [];
  const stack: GedNode[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) continue;
    const match = line.match(/^\s*(\d+)\s+(?:(@[^@]+@)\s+)?([A-Za-z0-9_]+)(?:[ \t](.*))?$/);
    if (!match) continue;

    const level = Number(match[1]);
    const xref = match[2];
    const tag = match[3].toUpperCase();
    const value = match[4] ?? '';

    if (tag === 'CONC' && stack.length > 0) {
      stack[stack.length - 1].value += value;
      continue;
    }
    if (tag === 'CONT' && stack.length > 0) {
      stack[stack.length - 1].value += `\n${value}`;
      continue;
    }

    const node: GedNode = { level, xref, tag, value, children: [] };

    while (stack.length > 0 && stack[stack.length - 1].level >= level) {
      stack.pop();
    }

    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].children.push(node);
    }
    stack.push(node);
  }

  return roots;
}

function childOf(node: GedNode | undefined, tag: string): GedNode | undefined {
  return node?.children.find((c) => c.tag === tag);
}

function childrenOf(node: GedNode | undefined, tag: string): GedNode[] {
  return node ? node.children.filter((c) => c.tag === tag) : [];
}

function parseGedcomName(rawName: string): { firstName: string; lastName: string } {
  const cleaned = rawName.trim();
  if (!cleaned) return { firstName: '', lastName: '' };

  const slashMatch = cleaned.match(/^(.*?)\/([^/]*)\/(.*)$/);
  if (slashMatch) {
    const before = slashMatch[1].trim();
    const surname = slashMatch[2].trim();
    const after = slashMatch[3].trim();
    const first = [before, after].filter(Boolean).join(' ').trim();
    return { firstName: first, lastName: surname };
  }

  const parts = cleaned.split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: '' };
  return {
    firstName: parts.slice(0, -1).join(' '),
    lastName: parts[parts.length - 1],
  };
}

export function parseGedcomFile(rawText: string, fileName: string): ParsedTreeData {
  const roots = parseGedcomTree(rawText);
  const warnings: string[] = [];

  const indiNodes: GedNode[] = [];
  const famNodes: GedNode[] = [];
  const sourceMap = new Map<string, GedNode>();
  const repoMap = new Map<string, string>();
  const noteMap = new Map<string, string>();

  let sourceCode = '';
  let sourceName = '';
  let headerNote = '';

  for (const node of roots) {
    if (node.tag === 'HEAD') {
      const sour = childOf(node, 'SOUR');
      if (sour) {
        sourceCode = sour.value.trim();
        sourceName = childOf(sour, 'NAME')?.value.trim() || '';
      }
      headerNote = childOf(node, 'NOTE')?.value.trim() || '';
    } else if (node.tag === 'INDI' && node.xref) {
      indiNodes.push(node);
    } else if (node.tag === 'FAM' && node.xref) {
      famNodes.push(node);
    } else if (node.tag === 'SOUR' && node.xref) {
      sourceMap.set(node.xref, node);
    } else if (node.tag === 'REPO' && node.xref) {
      const name = childOf(node, 'NAME')?.value.trim() || node.value.trim();
      if (name) repoMap.set(node.xref, name);
    } else if (node.tag === 'NOTE' && node.xref) {
      if (node.value.trim()) noteMap.set(node.xref, node.value.trim());
    }
  }

  if (indiNodes.length === 0) {
    throw new Error('No individual (INDI) records were found in this GEDCOM file. Make sure it is a valid .ged export.');
  }

  const resolveNoteText = (noteNode: GedNode): string => {
    const val = noteNode.value.trim();
    if (/^@[^@]+@$/.test(val) && noteMap.has(val)) {
      return noteMap.get(val) || '';
    }
    return val;
  };

  const resolveSourceDetails = (sourNode: GedNode): {
    title: string;
    repository: string;
    url: string;
    notes: string;
    recordType: string;
  } => {
    const refVal = sourNode.value.trim();
    const isRef = /^@[^@]+@$/.test(refVal);
    const master = isRef ? sourceMap.get(refVal) : undefined;

    const rawTitle =
      childOf(master, 'TITL')?.value.trim() ||
      childOf(master, 'ABBR')?.value.trim() ||
      childOf(sourNode, 'TITL')?.value.trim() ||
      (!isRef ? refVal : '') ||
      'Historical Source';

    let repo = '';
    const repoNode = childOf(master, 'REPO') || childOf(sourNode, 'REPO');
    if (repoNode) {
      const rVal = repoNode.value.trim();
      repo = /^@[^@]+@$/.test(rVal) ? repoMap.get(rVal) || '' : rVal;
      if (!repo) repo = childOf(repoNode, 'NAME')?.value.trim() || '';
    }
    if (!repo) {
      repo = childOf(master, 'PUBL')?.value.trim() || childOf(master, 'AUTH')?.value.trim() || '';
    }

    const page = childOf(sourNode, 'PAGE')?.value.trim() || '';
    const dataNode = childOf(sourNode, 'DATA');
    const dataText = childOf(dataNode, 'TEXT')?.value.trim() || '';
    const sourNotes = childrenOf(sourNode, 'NOTE').map(resolveNoteText).filter(Boolean).join('\n');
    const masterNotes = childrenOf(master, 'NOTE').map(resolveNoteText).filter(Boolean).join('\n');
    const www =
      childOf(master, 'WWW')?.value.trim() ||
      childOf(master, '_URL')?.value.trim() ||
      childOf(sourNode, 'WWW')?.value.trim() ||
      '';

    const combinedNotes = [page ? `Page/Detail: ${page}` : '', dataText, sourNotes, masterNotes]
      .filter(Boolean)
      .join(' · ');

    const url = www.startsWith('http')
      ? www.slice(0, MAX_LENGTHS.url)
      : extractFirstUrl(`${rawTitle} ${combinedNotes}`);

    let recordType = 'Imported Source';
    const lower = rawTitle.toLowerCase();
    if (lower.includes('census')) recordType = 'Census Record';
    else if (lower.includes('birth')) recordType = 'Birth Record';
    else if (lower.includes('death') || lower.includes('burial') || lower.includes('obituary') || lower.includes('grave')) {
      recordType = 'Vital / Death Record';
    } else if (lower.includes('marriage') || lower.includes('wedding')) recordType = 'Marriage Record';
    else if (lower.includes('draft') || lower.includes('military') || lower.includes('service')) {
      recordType = 'Military Record';
    } else if (lower.includes('immigration') || lower.includes('passenger') || lower.includes('manifest') || lower.includes('naturalization')) {
      recordType = 'Immigration Record';
    }

    return {
      title: clamp(rawTitle, MAX_LENGTHS.citationTitle) || 'Imported Source',
      repository: clamp(repo, MAX_LENGTHS.repository),
      url: clamp(url, MAX_LENGTHS.url),
      notes: clampMultiline(combinedNotes, MAX_LENGTHS.notes),
      recordType: clamp(recordType, MAX_LENGTHS.recordType),
    };
  };

  // Cap imported people to keep workspace snappy and bounded
  let truncatedCount = 0;
  const activeIndiNodes = indiNodes.slice(0, MAX_IMPORT_PEOPLE);
  if (indiNodes.length > MAX_IMPORT_PEOPLE) {
    truncatedCount = indiNodes.length - MAX_IMPORT_PEOPLE;
    warnings.push(
      `This file contains ${indiNodes.length} individuals. Importing the first ${MAX_IMPORT_PEOPLE} to keep your tree fast and responsive.`
    );
  }

  const currentYear = new Date().getFullYear();
  const personByXref = new Map<string, ParsedPerson>();
  const citations: ParsedCitation[] = [];

  for (const indi of activeIndiNodes) {
    const xref = indi.xref!;
    const nameNodes = childrenOf(indi, 'NAME');
    const primaryName = nameNodes[0];

    let firstName = childOf(primaryName, 'GIVN')?.value.trim() || '';
    let lastName = childOf(primaryName, 'SURN')?.value.trim() || '';
    if (!firstName && !lastName && primaryName?.value) {
      const split = parseGedcomName(primaryName.value);
      firstName = split.firstName;
      lastName = split.lastName;
    }

    let maidenName = '';
    if (nameNodes.length > 1) {
      const alt = parseGedcomName(nameNodes[1].value);
      const altType = childOf(nameNodes[1], 'TYPE')?.value.toLowerCase() || '';
      if (alt.lastName && alt.lastName !== lastName && (altType.includes('birth') || altType.includes('maiden') || !maidenName)) {
        maidenName = alt.lastName;
      }
    }

    const gender = parseGender(childOf(indi, 'SEX')?.value || '');

    const birtNode = childOf(indi, 'BIRT') || childOf(indi, 'CHR') || childOf(indi, 'BAPM');
    const birthDate = clamp(childOf(birtNode, 'DATE')?.value, MAX_LENGTHS.date);
    const birthPlace = clamp(childOf(birtNode, 'PLAC')?.value, MAX_LENGTHS.place);

    const deatNode = childOf(indi, 'DEAT');
    const buriNode = childOf(indi, 'BURI');
    const deathDate = clamp(
      childOf(deatNode, 'DATE')?.value || childOf(buriNode, 'DATE')?.value,
      MAX_LENGTHS.date
    );
    const deathPlace = clamp(
      childOf(deatNode, 'PLAC')?.value || childOf(buriNode, 'PLAC')?.value,
      MAX_LENGTHS.place
    );

    const hasExplicitDeath = Boolean(deatNode || buriNode || deathDate || deathPlace);
    const birthYear = extractYear(birthDate);
    const isLiving = !hasExplicitDeath && (birthYear === null || currentYear - birthYear <= 105);

    const occuNode = childOf(indi, 'OCCU');
    const occuText = [occuNode?.value.trim(), childOf(occuNode, 'PLAC')?.value.trim()]
      .filter(Boolean)
      .join(' — ');

    const bioText = childrenOf(indi, 'NOTE').map(resolveNoteText).filter(Boolean).join('\n\n');

    const person: ParsedPerson = {
      tempId: xref,
      firstName: clamp(firstName, MAX_LENGTHS.firstName) || 'Unknown',
      lastName: clamp(lastName, MAX_LENGTHS.lastName),
      maidenName: clamp(maidenName, MAX_LENGTHS.maidenName),
      gender,
      isLiving,
      birthDate,
      birthPlace,
      deathDate: isLiving ? '' : deathDate,
      deathPlace: isLiving ? '' : deathPlace,
      occupation: clamp(occuText, MAX_LENGTHS.occupation),
      bio: clampMultiline(bioText, MAX_LENGTHS.bio),
      parentTempIds: [],
      spouseTempIds: [],
    };
    personByXref.set(xref, person);

    // Individual-level sources
    const sourNodes = childrenOf(indi, 'SOUR');
    for (const sNode of sourNodes) {
      if (citations.length >= MAX_IMPORT_CITATIONS) break;
      const details = resolveSourceDetails(sNode);
      citations.push({
        tempId: `cit_${citations.length + 1}`,
        personTempId: xref,
        ...details,
        confidence: details.url ? 'primary' : 'secondary',
      });
    }
  }

  // Relationships & Marriages from FAM records
  const marriages: ParsedMarriage[] = [];
  const seenMarriagePairs = new Set<string>();

  for (const fam of famNodes) {
    const husbXref = childOf(fam, 'HUSB')?.value.trim() || '';
    const wifeXref = childOf(fam, 'WIFE')?.value.trim() || '';
    const childXrefs = childrenOf(fam, 'CHIL').map((c) => c.value.trim()).filter(Boolean);

    const husb = husbXref ? personByXref.get(husbXref) : undefined;
    const wife = wifeXref ? personByXref.get(wifeXref) : undefined;

    if (husb && wife && husb.tempId !== wife.tempId) {
      if (!husb.spouseTempIds.includes(wife.tempId) && husb.spouseTempIds.length < 8) {
        husb.spouseTempIds.push(wife.tempId);
      }
      if (!wife.spouseTempIds.includes(husb.tempId) && wife.spouseTempIds.length < 8) {
        wife.spouseTempIds.push(husb.tempId);
      }

      const pairKey = [husb.tempId, wife.tempId].sort().join('__');
      if (!seenMarriagePairs.has(pairKey) && marriages.length < MAX_IMPORT_MARRIAGES) {
        seenMarriagePairs.add(pairKey);
        const marrNode = childOf(fam, 'MARR');
        const divNode = childOf(fam, 'DIV');
        const anulNode = childOf(fam, 'ANUL');

        let status: MarriageStatus = 'married';
        if (anulNode) status = 'annulled';
        else if (divNode) status = 'divorced';
        else if (!husb.isLiving || !wife.isLiving) status = 'widowed';

        const notes = childrenOf(fam, 'NOTE').map(resolveNoteText).filter(Boolean).join('\n');

        marriages.push({
          tempId: fam.xref || `mar_${marriages.length + 1}`,
          spouseATempId: husb.tempId,
          spouseBTempId: wife.tempId,
          marriageDate: clamp(childOf(marrNode, 'DATE')?.value, MAX_LENGTHS.date),
          marriagePlace: clamp(childOf(marrNode, 'PLAC')?.value, MAX_LENGTHS.place),
          status,
          notes: clampMultiline(notes, MAX_LENGTHS.notes),
        });
      }
    }

    for (const cXref of childXrefs) {
      const child = personByXref.get(cXref);
      if (!child) continue;
      if (husb && child.tempId !== husb.tempId && !child.parentTempIds.includes(husb.tempId) && child.parentTempIds.length < 4) {
        child.parentTempIds.push(husb.tempId);
      }
      if (wife && child.tempId !== wife.tempId && !child.parentTempIds.includes(wife.tempId) && child.parentTempIds.length < 4) {
        child.parentTempIds.push(wife.tempId);
      }
    }
  }

  const platform = inferPlatform(sourceCode, sourceName);
  const suggestedTitle = clamp(
    headerNote && headerNote.length <= 80 ? headerNote : titleFromFilename(fileName),
    MAX_LENGTHS.title
  );

  return {
    format: 'gedcom',
    sourcePlatform: platform,
    suggestedTitle: suggestedTitle || 'Imported Family Tree',
    suggestedDescription: clamp(
      `Imported from ${platform} (${fileName}) with ${personByXref.size} relatives and ${marriages.length} unions.`,
      MAX_LENGTHS.description
    ),
    people: Array.from(personByXref.values()),
    marriages,
    citations,
    warnings,
    truncatedCount,
  };
}

// --- CSV Parser (quoted RFC 4180 style) ---

function splitCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

export function parseCsvFile(rawText: string, fileName: string): ParsedTreeData {
  const rows = splitCsvRows(rawText);
  if (rows.length < 2) {
    throw new Error('This CSV file needs a header row and at least one person row.');
  }

  const headers = rows[0].map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...candidates: string[]): number => {
    for (const c of candidates) {
      const idx = headers.indexOf(c);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const iFirst = col('firstname', 'givenname', 'given', 'first');
  const iLast = col('lastname', 'surname', 'familyname', 'last');
  const iFull = col('name', 'fullname', 'person');
  const iMaiden = col('maidenname', 'birthsurname', 'maiden');
  const iGender = col('gender', 'sex');
  const iBirthDate = col('birthdate', 'dateofbirth', 'dob', 'born');
  const iBirthPlace = col('birthplace', 'placeofbirth', 'birthlocation');
  const iDeathDate = col('deathdate', 'dateofdeath', 'dod', 'died');
  const iDeathPlace = col('deathplace', 'placeofdeath', 'deathlocation');
  const iOccu = col('occupation', 'job', 'profession');
  const iBio = col('bio', 'biography', 'notes', 'note', 'description');
  const iLiving = col('living', 'isliving', 'alive');
  const iId = col('id', 'personid', 'xref');
  const iFather = col('father', 'fatherid', 'parent1');
  const iMother = col('mother', 'motherid', 'parent2');
  const iSpouse = col('spouse', 'spouseid', 'partner');

  if (iFirst < 0 && iLast < 0 && iFull < 0) {
    throw new Error('Could not find a Name, First Name, or Last Name column in this CSV file.');
  }

  const dataRows = rows.slice(1);
  const limitedRows = dataRows.slice(0, MAX_IMPORT_PEOPLE);
  const truncatedCount = Math.max(0, dataRows.length - MAX_IMPORT_PEOPLE);
  const warnings: string[] = [];
  if (truncatedCount > 0) {
    warnings.push(`Imported the first ${MAX_IMPORT_PEOPLE} of ${dataRows.length} CSV rows.`);
  }

  const currentYear = new Date().getFullYear();
  const people: ParsedPerson[] = [];
  const nameToTempId = new Map<string, string>();
  const rawLinks: { tempId: string; father: string; mother: string; spouse: string }[] = [];

  limitedRows.forEach((r, idx) => {
    const get = (i: number) => (i >= 0 && i < r.length ? r[i].trim() : '');
    let firstName = get(iFirst);
    let lastName = get(iLast);
    if (!firstName && !lastName && iFull >= 0) {
      const split = parseGedcomName(get(iFull));
      firstName = split.firstName;
      lastName = split.lastName;
    }
    if (!firstName && !lastName) return;

    const tempId = get(iId) || `row_${idx + 1}`;
    const birthDate = clamp(get(iBirthDate), MAX_LENGTHS.date);
    const deathDate = clamp(get(iDeathDate), MAX_LENGTHS.date);
    const deathPlace = clamp(get(iDeathPlace), MAX_LENGTHS.place);
    const livingRaw = get(iLiving).toLowerCase();
    const birthYear = extractYear(birthDate);

    let isLiving: boolean;
    if (['true', 'yes', 'y', '1', 'alive'].includes(livingRaw)) isLiving = true;
    else if (['false', 'no', 'n', '0', 'deceased', 'dead'].includes(livingRaw)) isLiving = false;
    else isLiving = !deathDate && !deathPlace && (birthYear === null || currentYear - birthYear <= 105);

    const person: ParsedPerson = {
      tempId,
      firstName: clamp(firstName, MAX_LENGTHS.firstName) || 'Unknown',
      lastName: clamp(lastName, MAX_LENGTHS.lastName),
      maidenName: clamp(get(iMaiden), MAX_LENGTHS.maidenName),
      gender: parseGender(get(iGender)),
      isLiving,
      birthDate,
      birthPlace: clamp(get(iBirthPlace), MAX_LENGTHS.place),
      deathDate: isLiving ? '' : deathDate,
      deathPlace: isLiving ? '' : deathPlace,
      occupation: clamp(get(iOccu), MAX_LENGTHS.occupation),
      bio: clampMultiline(get(iBio), MAX_LENGTHS.bio),
      parentTempIds: [],
      spouseTempIds: [],
    };
    people.push(person);
    const fullLower = `${person.firstName} ${person.lastName}`.trim().toLowerCase();
    if (fullLower) nameToTempId.set(fullLower, tempId);
    nameToTempId.set(tempId.toLowerCase(), tempId);

    rawLinks.push({
      tempId,
      father: get(iFather),
      mother: get(iMother),
      spouse: get(iSpouse),
    });
  });

  if (people.length === 0) {
    throw new Error('No valid relative rows could be parsed from this CSV file.');
  }

  const byId = new Map(people.map((p) => [p.tempId, p]));
  const marriages: ParsedMarriage[] = [];
  const seenPairs = new Set<string>();

  for (const link of rawLinks) {
    const person = byId.get(link.tempId);
    if (!person) continue;
    for (const parentRef of [link.father, link.mother]) {
      if (!parentRef) continue;
      const pid = nameToTempId.get(parentRef.toLowerCase());
      if (pid && pid !== person.tempId && !person.parentTempIds.includes(pid) && person.parentTempIds.length < 4) {
        person.parentTempIds.push(pid);
      }
    }
    if (link.spouse) {
      const sid = nameToTempId.get(link.spouse.toLowerCase());
      const spouse = sid ? byId.get(sid) : undefined;
      if (spouse && spouse.tempId !== person.tempId) {
        if (!person.spouseTempIds.includes(spouse.tempId) && person.spouseTempIds.length < 8) {
          person.spouseTempIds.push(spouse.tempId);
        }
        if (!spouse.spouseTempIds.includes(person.tempId) && spouse.spouseTempIds.length < 8) {
          spouse.spouseTempIds.push(person.tempId);
        }
        const key = [person.tempId, spouse.tempId].sort().join('__');
        if (!seenPairs.has(key) && marriages.length < MAX_IMPORT_MARRIAGES) {
          seenPairs.add(key);
          marriages.push({
            tempId: `mar_${marriages.length + 1}`,
            spouseATempId: person.tempId,
            spouseBTempId: spouse.tempId,
            marriageDate: '',
            marriagePlace: '',
            status: !person.isLiving || !spouse.isLiving ? 'widowed' : 'married',
            notes: '',
          });
        }
      }
    }
  }

  return {
    format: 'csv',
    sourcePlatform: 'CSV Spreadsheet',
    suggestedTitle: titleFromFilename(fileName),
    suggestedDescription: clamp(`Imported from ${fileName} (${people.length} relatives).`, MAX_LENGTHS.description),
    people,
    marriages,
    citations: [],
    warnings,
    truncatedCount,
  };
}

// --- JSON Parser ---

export function parseJsonFile(rawText: string, fileName: string): ParsedTreeData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Could not parse this file as valid JSON.');
  }

  const obj = Array.isArray(parsed) ? { people: parsed } : (parsed as Record<string, unknown>);
  const rawPeople = Array.isArray(obj?.people)
    ? (obj.people as Record<string, unknown>[])
    : Array.isArray(obj?.individuals)
      ? (obj.individuals as Record<string, unknown>[])
      : [];

  if (rawPeople.length === 0) {
    throw new Error('JSON file must contain a "people" array or be a list of person objects.');
  }

  const limitedPeople = rawPeople.slice(0, MAX_IMPORT_PEOPLE);
  const truncatedCount = Math.max(0, rawPeople.length - MAX_IMPORT_PEOPLE);
  const warnings: string[] = [];
  if (truncatedCount > 0) {
    warnings.push(`Imported the first ${MAX_IMPORT_PEOPLE} of ${rawPeople.length} JSON records.`);
  }

  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const people: ParsedPerson[] = [];
  const validTempIds = new Set<string>();

  limitedPeople.forEach((p, idx) => {
    const tempId = str(p.id) || `j_${idx + 1}`;
    const firstName = clamp(str(p.firstName) || str(p.givenName) || str(p.name).split(' ')[0], MAX_LENGTHS.firstName) || 'Unknown';
    const lastName = clamp(str(p.lastName) || str(p.surname), MAX_LENGTHS.lastName);
    const deathDate = clamp(str(p.deathDate), MAX_LENGTHS.date);
    const deathPlace = clamp(str(p.deathPlace), MAX_LENGTHS.place);
    const isLiving = typeof p.isLiving === 'boolean' ? p.isLiving : !deathDate && !deathPlace;

    validTempIds.add(tempId);
    people.push({
      tempId,
      firstName,
      lastName,
      maidenName: clamp(str(p.maidenName), MAX_LENGTHS.maidenName),
      gender: parseGender(str(p.gender) || str(p.sex)),
      isLiving,
      birthDate: clamp(str(p.birthDate), MAX_LENGTHS.date),
      birthPlace: clamp(str(p.birthPlace), MAX_LENGTHS.place),
      deathDate: isLiving ? '' : deathDate,
      deathPlace: isLiving ? '' : deathPlace,
      occupation: clamp(str(p.occupation), MAX_LENGTHS.occupation),
      bio: clampMultiline(str(p.bio) || str(p.notes), MAX_LENGTHS.bio),
      parentTempIds: Array.isArray(p.parentIds)
        ? (p.parentIds.filter((x) => typeof x === 'string') as string[]).slice(0, 4)
        : [],
      spouseTempIds: Array.isArray(p.spouseIds)
        ? (p.spouseIds.filter((x) => typeof x === 'string') as string[]).slice(0, 8)
        : [],
    });
  });

  // Clean dangling references
  for (const p of people) {
    p.parentTempIds = p.parentTempIds.filter((id) => id !== p.tempId && validTempIds.has(id));
    p.spouseTempIds = p.spouseTempIds.filter((id) => id !== p.tempId && validTempIds.has(id));
  }

  const rawMarriages = Array.isArray(obj?.marriages) ? (obj.marriages as Record<string, unknown>[]) : [];
  const marriages: ParsedMarriage[] = [];
  for (const m of rawMarriages) {
    if (marriages.length >= MAX_IMPORT_MARRIAGES) break;
    const a = str(m.spouseAId);
    const b = str(m.spouseBId);
    if (!a || !b || a === b || !validTempIds.has(a) || !validTempIds.has(b)) continue;
    const rawStatus = str(m.status);
    const status: MarriageStatus = ['married', 'divorced', 'widowed', 'annulled'].includes(rawStatus)
      ? (rawStatus as MarriageStatus)
      : 'married';
    marriages.push({
      tempId: str(m.id) || `jm_${marriages.length + 1}`,
      spouseATempId: a,
      spouseBTempId: b,
      marriageDate: clamp(str(m.marriageDate), MAX_LENGTHS.date),
      marriagePlace: clamp(str(m.marriagePlace), MAX_LENGTHS.place),
      status,
      notes: clampMultiline(str(m.notes), MAX_LENGTHS.notes),
    });
  }

  const rawCitations = Array.isArray(obj?.citations) ? (obj.citations as Record<string, unknown>[]) : [];
  const citations: ParsedCitation[] = [];
  for (const c of rawCitations) {
    if (citations.length >= MAX_IMPORT_CITATIONS) break;
    const pid = str(c.personId);
    const title = clamp(str(c.title), MAX_LENGTHS.citationTitle);
    if (!pid || !title || !validTempIds.has(pid)) continue;
    const rawConf = str(c.confidence);
    const confidence: CitationConfidence = ['primary', 'secondary', 'unverified'].includes(rawConf)
      ? (rawConf as CitationConfidence)
      : 'secondary';
    citations.push({
      tempId: str(c.id) || `jc_${citations.length + 1}`,
      personTempId: pid,
      title,
      repository: clamp(str(c.repository), MAX_LENGTHS.repository),
      recordType: clamp(str(c.recordType), MAX_LENGTHS.recordType) || 'Imported Source',
      url: clamp(str(c.url), MAX_LENGTHS.url),
      confidence,
      notes: clampMultiline(str(c.notes), MAX_LENGTHS.notes),
    });
  }

  const title = clamp(
    str(obj?.title) || (obj?.tree as Record<string, unknown> | undefined)?.title as string || titleFromFilename(fileName),
    MAX_LENGTHS.title
  );

  return {
    format: 'json',
    sourcePlatform: 'JSON Export',
    suggestedTitle: title || 'Imported Family Tree',
    suggestedDescription: clamp(
      str(obj?.description) || `Imported from ${fileName} (${people.length} relatives).`,
      MAX_LENGTHS.description
    ),
    people,
    marriages,
    citations,
    warnings,
    truncatedCount,
  };
}

export function parseTreeFile(rawText: string, fileName: string): ParsedTreeData {
  const lower = fileName.toLowerCase();
  const trimmed = rawText.replace(/^\uFEFF/, '').trimStart();

  if (lower.endsWith('.ged') || lower.endsWith('.gedcom') || /^0\s+HEAD\b/i.test(trimmed)) {
    return parseGedcomFile(rawText, fileName);
  }
  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonFile(rawText, fileName);
  }
  if (lower.endsWith('.csv')) {
    return parseCsvFile(rawText, fileName);
  }

  // Fallback sniff
  if (trimmed.includes('\n0 @') || /^0\s+(@[^@]+@\s+)?INDI\b/m.test(trimmed)) {
    return parseGedcomFile(rawText, fileName);
  }
  throw new Error('Unsupported file format. Please upload a .ged (GEDCOM), .csv, or .json family tree file.');
}

// --- Firestore Batch Importer ---

export interface ImportOptions {
  data: ParsedTreeData;
  userId: string;
  displayName: string;
  mode: 'new-tree' | 'merge-active';
  targetTreeId?: string;
  newTreeTitle?: string;
  newTreeDescription?: string;
  includeMarriages: boolean;
  includeCitations: boolean;
  onProgress?: (written: number, total: number, label: string) => void;
}

const CHUNK_SIZE = 180;

export async function commitImportedTree(options: ImportOptions): Promise<{
  treeId: string;
  peopleCount: number;
  marriagesCount: number;
  citationsCount: number;
}> {
  const {
    data,
    userId,
    displayName,
    mode,
    targetTreeId,
    newTreeTitle,
    newTreeDescription,
    includeMarriages,
    includeCitations,
    onProgress,
  } = options;

  const isNewTree = mode === 'new-tree' || !targetTreeId;
  const treeId = isNewTree ? `tree_${makeId('tr')}` : targetTreeId!;

  // Map temporary XREFs/IDs to Firestore-safe IDs
  const tempToRealPerson = new Map<string, string>();
  data.people.forEach((p) => {
    tempToRealPerson.set(p.tempId, makeId('p'));
  });

  const marriagesToWrite = includeMarriages ? data.marriages : [];
  const citationsToWrite = includeCitations ? data.citations : [];
  const totalWrites =
    data.people.length + marriagesToWrite.length + citationsToWrite.length + (isNewTree ? 2 : 0);
  let written = 0;

  // Step 1: When creating a new tree, commit parent tree doc + owner membership FIRST
  if (isNewTree) {
    const rootPersonTemp =
      data.people.find((p) => p.parentTempIds.length === 0) || data.people[0];
    const rootPersonId = rootPersonTemp ? tempToRealPerson.get(rootPersonTemp.tempId) || '' : '';

    const treeBatch = writeBatch(db);
    treeBatch.set(doc(db, 'trees', treeId), {
      id: treeId,
      title: clamp(newTreeTitle || data.suggestedTitle, MAX_LENGTHS.title) || 'Imported Family Tree',
      description: clamp(newTreeDescription ?? data.suggestedDescription, MAX_LENGTHS.description),
      ownerId: userId,
      rootPersonId,
      memberIds: [userId],
      editorIds: [userId],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    treeBatch.set(doc(db, 'trees', treeId, 'members', userId), {
      uid: userId,
      displayName: clamp(displayName || 'Tree Custodian', 120),
      role: 'owner',
      joinedAt: serverTimestamp(),
    });

    try {
      await treeBatch.commit();
      written += 2;
      onProgress?.(written, totalWrites, 'Created new family tree...');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}`);
    }
  }

  // Step 2: Prepare all subcollection write ops
  interface WriteOp {
    path: string;
    payload: Record<string, unknown>;
  }
  const ops: WriteOp[] = [];

  for (const p of data.people) {
    const realId = tempToRealPerson.get(p.tempId)!;
    const parentIds = p.parentTempIds
      .map((tid) => tempToRealPerson.get(tid))
      .filter((id): id is string => Boolean(id) && id !== realId)
      .slice(0, 4);
    const spouseIds = p.spouseTempIds
      .map((tid) => tempToRealPerson.get(tid))
      .filter((id): id is string => Boolean(id) && id !== realId)
      .slice(0, 8);

    ops.push({
      path: `trees/${treeId}/people/${realId}`,
      payload: {
        id: realId,
        treeId,
        firstName: clamp(p.firstName, MAX_LENGTHS.firstName) || 'Unknown',
        lastName: clamp(p.lastName, MAX_LENGTHS.lastName),
        maidenName: clamp(p.maidenName, MAX_LENGTHS.maidenName),
        gender: p.gender,
        isLiving: p.isLiving,
        birthDate: clamp(p.birthDate, MAX_LENGTHS.date),
        birthPlace: clamp(p.birthPlace, MAX_LENGTHS.place),
        deathDate: p.isLiving ? '' : clamp(p.deathDate, MAX_LENGTHS.date),
        deathPlace: p.isLiving ? '' : clamp(p.deathPlace, MAX_LENGTHS.place),
        occupation: clamp(p.occupation, MAX_LENGTHS.occupation),
        bio: clampMultiline(p.bio, MAX_LENGTHS.bio),
        avatarUrl: '',
        avatarPhotoId: '',
        parentIds,
        spouseIds,
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const m of marriagesToWrite) {
    const spouseAId = tempToRealPerson.get(m.spouseATempId);
    const spouseBId = tempToRealPerson.get(m.spouseBTempId);
    if (!spouseAId || !spouseBId || spouseAId === spouseBId) continue;
    const marId = makeId('mar');
    ops.push({
      path: `trees/${treeId}/marriages/${marId}`,
      payload: {
        id: marId,
        treeId,
        spouseAId,
        spouseBId,
        marriageDate: clamp(m.marriageDate, MAX_LENGTHS.date),
        marriagePlace: clamp(m.marriagePlace, MAX_LENGTHS.place),
        status: m.status,
        notes: clampMultiline(m.notes, MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
    });
  }

  for (const c of citationsToWrite) {
    const personId = tempToRealPerson.get(c.personTempId);
    if (!personId) continue;
    const citId = makeId('cit');
    ops.push({
      path: `trees/${treeId}/citations/${citId}`,
      payload: {
        id: citId,
        treeId,
        personId,
        title: clamp(c.title, MAX_LENGTHS.citationTitle) || 'Imported Source',
        repository: clamp(c.repository, MAX_LENGTHS.repository),
        recordType: clamp(c.recordType, MAX_LENGTHS.recordType) || 'Imported Source',
        url: clamp(c.url, MAX_LENGTHS.url),
        confidence: c.confidence,
        notes: clampMultiline(c.notes, MAX_LENGTHS.notes),
        createdBy: userId,
        createdAt: serverTimestamp(),
      },
    });
  }

  // Step 3: Commit in safe chunks
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const slice = ops.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of slice) {
      const segments = op.path.split('/');
      batch.set(doc(db, segments[0], segments[1], segments[2], segments[3]), op.payload);
    }
    try {
      await batch.commit();
      written += slice.length;
      onProgress?.(
        Math.min(written, totalWrites),
        totalWrites,
        `Importing records (${Math.min(i + slice.length, ops.length)} / ${ops.length})...`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}`);
    }
  }

  return {
    treeId,
    peopleCount: data.people.length,
    marriagesCount: marriagesToWrite.length,
    citationsCount: citationsToWrite.length,
  };
}
