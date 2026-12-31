import { triggerAndroidSafeDownload } from './downloadUtils';
import type { Citation, FamilyTree, Marriage, Person } from '../types';

function formatGedcomSex(gender: Person['gender']): string {
  if (gender === 'male') return 'M';
  if (gender === 'female') return 'F';
  return 'U';
}

function sanitizeLine(val?: string): string {
  return (val || '').replace(/[\r\n]+/g, ' ').trim();
}

export interface GedcomExportOptions {
  maskLiving?: boolean;
  excludeLiving?: boolean;
  selectedPersonIds?: string[];
  filenamePrefix?: string;
}

function getMaskedGedcomName(p: Person, maskLiving: boolean): { first: string; last: string } {
  if (maskLiving && p.isLiving) {
    const initial = (p.firstName || '').trim()[0]?.toUpperCase();
    return { first: initial ? `Living (${initial}.)` : 'Living', last: 'Private' };
  }
  return { first: sanitizeLine(p.firstName), last: sanitizeLine(p.lastName) };
}

export function generateGedcomContent(
  tree: FamilyTree,
  people: Person[],
  marriages: Marriage[],
  citations: Citation[],
  options?: GedcomExportOptions
): string {
  const maskLiving = Boolean(options?.maskLiving);
  const excludeLiving = Boolean(options?.excludeLiving);
  const selectedSet =
    options?.selectedPersonIds && options.selectedPersonIds.length > 0
      ? new Set(options.selectedPersonIds)
      : null;

  const scopedPeople = people.filter((p) => {
    if (selectedSet && !selectedSet.has(p.id)) return false;
    if (excludeLiving && p.isLiving) return false;
    return true;
  });

  const scopedIds = new Set(scopedPeople.map((p) => p.id));
  const scopedMarriages = marriages.filter(
    (m) => scopedIds.has(m.spouseAId) && scopedIds.has(m.spouseBId)
  );
  const scopedCitations = citations.filter((c) => scopedIds.has(c.personId));

  const lines: string[] = [];
  const today = new Date().toISOString().slice(0, 10);

  lines.push('0 HEAD');
  lines.push('1 SOUR HERITAGE_LEDGER');
  lines.push('2 NAME Heritage Ledger Genealogy Archive');
  lines.push('2 VERS 1.0');
  lines.push(`1 DATE ${today}`);
  lines.push('1 GEDC');
  lines.push('2 VERS 5.5.1');
  lines.push('2 FORM LINEAGE-LINKED');
  lines.push('1 CHAR UTF-8');
  lines.push(
    `1 NOTE ${sanitizeLine(tree.title)}${
      excludeLiving
        ? ' (Living people excluded)'
        : maskLiving
        ? ' (Living-person privacy mode enabled)'
        : ''
    }`
  );

  // Assign deterministic GEDCOM XREFs
  const personRefMap = new Map<string, string>();
  const personById = new Map<string, Person>();
  scopedPeople.forEach((p, idx) => {
    personRefMap.set(p.id, `@I${idx + 1}@`);
    personById.set(p.id, p);
  });

  // Build Family groups (either from explicit marriages or parent pairs)
  interface FamGroup {
    xref: string;
    husbRef?: string;
    wifeRef?: string;
    childRefs: string[];
    marriage?: Marriage;
    hasLivingSpouse: boolean;
  }

  const families: FamGroup[] = [];
  const personFamsSpouse = new Map<string, string[]>();
  const personFamsChild = new Map<string, string>();

  const addSpouseFam = (personId: string, famRef: string) => {
    const arr = personFamsSpouse.get(personId) || [];
    if (!arr.includes(famRef)) arr.push(famRef);
    personFamsSpouse.set(personId, arr);
  };

  // Explicit marriages first
  const pairToFam = new Map<string, FamGroup>();
  scopedMarriages.forEach((m) => {
    const key = [m.spouseAId, m.spouseBId].sort().join('__');
    if (pairToFam.has(key)) return;
    const xref = `@F${families.length + 1}@`;
    const personA = personById.get(m.spouseAId);
    const personB = personById.get(m.spouseBId);
    const refA = personRefMap.get(m.spouseAId);
    const refB = personRefMap.get(m.spouseBId);

    let husbRef = refA;
    let wifeRef = refB;
    if (personA?.gender === 'female' && personB?.gender === 'male') {
      husbRef = refB;
      wifeRef = refA;
    }

    const fam: FamGroup = {
      xref,
      husbRef,
      wifeRef,
      childRefs: [],
      marriage: m,
      hasLivingSpouse: Boolean(personA?.isLiving || personB?.isLiving),
    };
    families.push(fam);
    pairToFam.set(key, fam);
    addSpouseFam(m.spouseAId, xref);
    addSpouseFam(m.spouseBId, xref);
  });

  // Also capture spouseIds without explicit marriage docs (strictly within scopedPeople)
  scopedPeople.forEach((p) => {
    p.spouseIds
      .filter((spId) => scopedIds.has(spId))
      .forEach((spId) => {
        const key = [p.id, spId].sort().join('__');
        if (!pairToFam.has(key)) {
          const sp = personById.get(spId);
          const xref = `@F${families.length + 1}@`;
          const fam: FamGroup = {
            xref,
            husbRef: personRefMap.get(p.id),
            wifeRef: personRefMap.get(spId),
            childRefs: [],
            hasLivingSpouse: Boolean(p.isLiving || sp?.isLiving),
          };
          families.push(fam);
          pairToFam.set(key, fam);
          addSpouseFam(p.id, xref);
          addSpouseFam(spId, xref);
        }
      });
  });

  // Attach children to parent family records (strictly for parents inside scopedIds)
  scopedPeople.forEach((child) => {
    const validParents = child.parentIds.filter((pid) => scopedIds.has(pid)).slice(0, 2);
    if (validParents.length === 0) return;
    const childRef = personRefMap.get(child.id);
    if (!childRef) return;

    const sortedParents = [...validParents].sort();
    const pairKey =
      sortedParents.length === 2 ? sortedParents.join('__') : `${sortedParents[0]}__SINGLE`;

    let fam = pairToFam.get(pairKey);
    if (!fam) {
      const xref = `@F${families.length + 1}@`;
      const p0 = personById.get(sortedParents[0]);
      const p1 = sortedParents[1] ? personById.get(sortedParents[1]) : undefined;
      fam = {
        xref,
        husbRef: personRefMap.get(sortedParents[0]),
        wifeRef: sortedParents[1] ? personRefMap.get(sortedParents[1]) : undefined,
        childRefs: [],
        hasLivingSpouse: Boolean(p0?.isLiving || p1?.isLiving),
      };
      families.push(fam);
      pairToFam.set(pairKey, fam);
      addSpouseFam(sortedParents[0], xref);
      if (sortedParents[1]) addSpouseFam(sortedParents[1], xref);
    }

    if (!fam.childRefs.includes(childRef)) {
      fam.childRefs.push(childRef);
    }
    personFamsChild.set(child.id, fam.xref);
  });

  // Citations as SOUR records (skip citations for living people when privacy mode is on)
  const exportableCitations = maskLiving
    ? scopedCitations.filter((c) => !personById.get(c.personId)?.isLiving)
    : scopedCitations;

  const citationRefMap = new Map<string, string>();
  exportableCitations.forEach((c, idx) => {
    citationRefMap.set(c.id, `@S${idx + 1}@`);
  });

  // Emit INDI records
  scopedPeople.forEach((p) => {
    const xref = personRefMap.get(p.id)!;
    const isMasked = maskLiving && p.isLiving;
    const { first, last } = getMaskedGedcomName(p, maskLiving);

    lines.push(`0 ${xref} INDI`);
    lines.push(`1 NAME ${first} /${last}/`);
    lines.push(`2 GIVN ${first}`);
    lines.push(`2 SURN ${last}`);
    lines.push(`1 SEX ${formatGedcomSex(p.gender)}`);

    if (!isMasked) {
      if (p.birthDate || p.birthPlace) {
        lines.push('1 BIRT');
        if (p.birthDate) lines.push(`2 DATE ${sanitizeLine(p.birthDate)}`);
        if (p.birthPlace) lines.push(`2 PLAC ${sanitizeLine(p.birthPlace)}`);
      }

      if (!p.isLiving && (p.deathDate || p.deathPlace)) {
        lines.push('1 DEAT');
        if (p.deathDate) lines.push(`2 DATE ${sanitizeLine(p.deathDate)}`);
        if (p.deathPlace) lines.push(`2 PLAC ${sanitizeLine(p.deathPlace)}`);
      }

      if (p.occupation) {
        lines.push(`1 OCCU ${sanitizeLine(p.occupation)}`);
      }

      if (p.bio) {
        lines.push(`1 NOTE ${sanitizeLine(p.bio).slice(0, 400)}`);
      }
    } else {
      lines.push('1 NOTE Private record omitted for living individual.');
    }

    const famc = personFamsChild.get(p.id);
    if (famc) lines.push(`1 FAMC ${famc}`);

    const famsList = personFamsSpouse.get(p.id) || [];
    famsList.forEach((f) => lines.push(`1 FAMS ${f}`));

    if (!isMasked) {
      exportableCitations
        .filter((c) => c.personId === p.id)
        .forEach((c) => {
          const sRef = citationRefMap.get(c.id);
          if (sRef) lines.push(`1 SOUR ${sRef}`);
        });
    }
  });

  // Emit FAM records
  families.forEach((fam) => {
    lines.push(`0 ${fam.xref} FAM`);
    if (fam.husbRef) lines.push(`1 HUSB ${fam.husbRef}`);
    if (fam.wifeRef) lines.push(`1 WIFE ${fam.wifeRef}`);
    fam.childRefs.forEach((cRef) => lines.push(`1 CHIL ${cRef}`));
    if (
      fam.marriage &&
      !(maskLiving && fam.hasLivingSpouse) &&
      (fam.marriage.marriageDate || fam.marriage.marriagePlace)
    ) {
      lines.push('1 MARR');
      if (fam.marriage.marriageDate) lines.push(`2 DATE ${sanitizeLine(fam.marriage.marriageDate)}`);
      if (fam.marriage.marriagePlace) lines.push(`2 PLAC ${sanitizeLine(fam.marriage.marriagePlace)}`);
    }
  });

  // Emit SOUR records
  exportableCitations.forEach((c) => {
    const sRef = citationRefMap.get(c.id)!;
    lines.push(`0 ${sRef} SOUR`);
    lines.push(`1 TITL ${sanitizeLine(c.title)}`);
    if (c.repository) lines.push(`1 REPO ${sanitizeLine(c.repository)}`);
    if (c.url) lines.push(`1 NOTE URL: ${sanitizeLine(c.url)}`);
  });

  lines.push('0 TRLR');
  return lines.join('\n');
}

export function buildGedcomBlob(
  tree: FamilyTree,
  people: Person[],
  marriages: Marriage[],
  citations: Citation[],
  options?: GedcomExportOptions
): { blob: Blob; filename: string; content: string } {
  const ged = generateGedcomContent(tree, people, marriages, citations, options);
  const blob = new Blob([ged], { type: 'text/plain;charset=utf-8' });
  const slug =
    (options?.filenamePrefix || tree.title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'family-tree';
  const suffix = options?.excludeLiving ? '-public' : options?.maskLiving ? '-private' : '';
  return {
    blob,
    filename: `${slug}${suffix}.ged`,
    content: ged,
  };
}

export function downloadGedcom(
  tree: FamilyTree,
  people: Person[],
  marriages: Marriage[],
  citations: Citation[],
  options?: GedcomExportOptions
): { filename: string; sizeBytes: number } {
  const { blob, filename } = buildGedcomBlob(tree, people, marriages, citations, options);
  return triggerAndroidSafeDownload(blob, filename);
}
