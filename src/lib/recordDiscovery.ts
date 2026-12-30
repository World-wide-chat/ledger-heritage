import {
  collection,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { isSafeHttpUrl, normalizeUrl } from './deepSearch';
import type { ProfileMatchItem } from './historicalDbClient';
import {
  MAX_LENGTHS,
  type BurialRecord,
  type CareerMilestone,
  type Citation,
  type CitationConfidence,
  type EstateRecord,
  type FamilyResidence,
  type Hint,
  type Marriage,
  type MilitaryRecord,
  type Person,
  type ResearchTask,
} from '../types';

export interface DiscoveryContext {
  allPeople: Person[];
  marriages?: Marriage[];
  burials?: BurialRecord[];
  militaryRecords?: MilitaryRecord[];
  milestones?: CareerMilestone[];
  estates?: EstateRecord[];
  residences?: FamilyResidence[];
}

export interface DiscoveryProfilePayload {
  id: string;
  firstName: string;
  lastName: string;
  maidenName?: string;
  alternateNames: string[];
  birthDate?: string;
  deathDate?: string;
  birthPlace?: string;
  deathPlace?: string;
  placesOfResidence: string[];
  parentNames: string[];
  spouseNames: string[];
  childrenNames: string[];
  otherRelationships: string[];
  relatedNames: string[];
  eventHints: string[];
}

function makeDocId(prefix: string): string {
  const rand = doc(collection(db, '_ids')).id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 18);
  return `${prefix}_${rand || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`}`;
}

export function extractAlternateNames(person: Person): string[] {
  const out = new Set<string>();
  const primaryFull = `${person.firstName || ''} ${person.lastName || ''}`.trim().toLowerCase();

  if (person.maidenName && person.maidenName.trim()) {
    const mn = person.maidenName.trim();
    out.add(mn);
    if (person.firstName?.trim()) {
      out.add(`${person.firstName.trim()} ${mn}`);
    }
  }

  // Extract quoted nicknames or aliases from first/last name (e.g., William "Bill")
  for (const field of [person.firstName, person.lastName]) {
    if (!field) continue;
    const quoted = field.match(/["'“”]([^"'“”]{2,40})["'“”]/g) || [];
    for (const q of quoted) {
      const clean = q.replace(/["'“”]/g, '').trim();
      if (clean) out.add(clean);
    }
  }

  // Extract documented aliases in bio ("aka ...", "also known as ...", "née ...", "formerly ...")
  if (person.bio) {
    const patterns = [
      /(?:also known as|a\.k\.a\.?|aka|née|nee|formerly|known as|born as)\s+([A-Z][a-zA-ZÀ-ÿ'’\-]+(?:\s+[A-Z][a-zA-ZÀ-ÿ'’\-]+){0,2})/gi,
    ];
    for (const re of patterns) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(person.bio)) !== null) {
        const candidate = match[1]?.trim();
        if (candidate && candidate.length >= 2 && candidate.toLowerCase() !== primaryFull) {
          out.add(candidate);
        }
      }
    }
  }

  return Array.from(out)
    .filter((n) => n.toLowerCase() !== primaryFull && n.length >= 2)
    .slice(0, 10);
}

export function buildDiscoveryProfilePayload(
  person: Person,
  ctx: DiscoveryContext
): DiscoveryProfilePayload {
  const byId = new Map(ctx.allPeople.map((p) => [p.id, p]));
  const fullName = (p: Person) => `${p.firstName || ''} ${p.lastName || ''}`.trim();

  // Parents
  const parentNames: string[] = [];
  for (const pid of person.parentIds || []) {
    const rel = byId.get(pid);
    if (rel) {
      const nm = fullName(rel);
      if (nm) parentNames.push(nm);
      if (rel.maidenName?.trim() && rel.firstName?.trim()) {
        parentNames.push(`${rel.firstName.trim()} ${rel.maidenName.trim()}`);
      }
    }
  }

  // Spouses & marriage dates/places
  const spouseNames: string[] = [];
  const marriageHints: string[] = [];
  const spouseIds = new Set(person.spouseIds || []);
  for (const m of ctx.marriages || []) {
    if (m.spouseAId === person.id) spouseIds.add(m.spouseBId);
    if (m.spouseBId === person.id) spouseIds.add(m.spouseAId);
    if (m.spouseAId === person.id || m.spouseBId === person.id) {
      if (m.marriagePlace?.trim()) marriageHints.push(m.marriagePlace.trim());
      if (m.marriageDate?.trim()) marriageHints.push(m.marriageDate.trim());
    }
  }
  for (const sid of spouseIds) {
    const rel = byId.get(sid);
    if (rel) {
      const nm = fullName(rel);
      if (nm) spouseNames.push(nm);
      if (rel.maidenName?.trim() && rel.firstName?.trim()) {
        spouseNames.push(`${rel.firstName.trim()} ${rel.maidenName.trim()}`);
      }
    }
  }

  // Known children
  const childrenNames: string[] = [];
  for (const p of ctx.allPeople) {
    if ((p.parentIds || []).includes(person.id)) {
      const nm = fullName(p);
      if (nm) childrenNames.push(nm);
    }
  }

  // Other documented relationships: siblings + co-linked estate/residence individuals
  const otherRelSet = new Set<string>();
  const myParents = new Set(person.parentIds || []);
  if (myParents.size > 0) {
    for (const p of ctx.allPeople) {
      if (p.id === person.id) continue;
      if ((p.parentIds || []).some((pid) => myParents.has(pid))) {
        const nm = fullName(p);
        if (nm) otherRelSet.add(nm);
      }
    }
  }
  for (const est of ctx.estates || []) {
    if ((est.linkedPersonIds || []).includes(person.id)) {
      for (const lid of est.linkedPersonIds || []) {
        if (lid === person.id) continue;
        const rel = byId.get(lid);
        if (rel) {
          const nm = fullName(rel);
          if (nm) otherRelSet.add(nm);
        }
      }
    }
  }

  // Places of residence (residences, milestones, burials, estates)
  const residencePlaces = new Set<string>();
  for (const r of ctx.residences || []) {
    if ((r.linkedPersonIds || []).includes(person.id)) {
      if (r.cityRegion?.trim()) residencePlaces.add(r.cityRegion.trim());
      if (r.address?.trim()) residencePlaces.add(r.address.trim());
    }
  }
  for (const ms of ctx.milestones || []) {
    if (ms.personId === person.id && ms.location?.trim()) {
      residencePlaces.add(ms.location.trim());
    }
  }
  for (const b of ctx.burials || []) {
    if (b.personId === person.id && b.cemeteryLocation?.trim()) {
      residencePlaces.add(b.cemeteryLocation.trim());
    }
  }
  for (const e of ctx.estates || []) {
    if ((e.linkedPersonIds || []).includes(person.id) && e.location?.trim()) {
      residencePlaces.add(e.location.trim());
    }
  }

  // Event / context hints
  const eventHints = new Set<string>();
  for (const val of [person.occupation, person.birthPlace, person.deathPlace, ...marriageHints]) {
    if (val && val.trim().length >= 3) eventHints.add(val.trim());
  }
  for (const b of ctx.burials || []) {
    if (b.personId === person.id && b.cemeteryName?.trim()) eventHints.add(b.cemeteryName.trim());
  }
  for (const mil of ctx.militaryRecords || []) {
    if (mil.personId === person.id) {
      if (mil.conflict?.trim()) eventHints.add(mil.conflict.trim());
      if (mil.branch?.trim()) eventHints.add(mil.branch.trim());
      if (mil.unit?.trim()) eventHints.add(mil.unit.trim());
    }
  }
  for (const ms of ctx.milestones || []) {
    if (ms.personId === person.id && ms.institution?.trim()) eventHints.add(ms.institution.trim());
  }

  const dedupedParents = Array.from(new Set(parentNames)).slice(0, 6);
  const dedupedSpouses = Array.from(new Set(spouseNames)).slice(0, 8);
  const dedupedChildren = Array.from(new Set(childrenNames)).slice(0, 16);
  const dedupedOther = Array.from(otherRelSet).slice(0, 16);
  const relatedNames = Array.from(
    new Set([...dedupedParents, ...dedupedSpouses, ...dedupedChildren, ...dedupedOther])
  ).slice(0, 24);

  return {
    id: person.id,
    firstName: person.firstName,
    lastName: person.lastName,
    maidenName: person.maidenName,
    alternateNames: extractAlternateNames(person),
    birthDate: person.birthDate,
    deathDate: person.deathDate,
    birthPlace: person.birthPlace,
    deathPlace: person.deathPlace,
    placesOfResidence: Array.from(residencePlaces).slice(0, 12),
    parentNames: dedupedParents,
    spouseNames: dedupedSpouses,
    childrenNames: dedupedChildren,
    otherRelationships: dedupedOther,
    relatedNames,
    eventHints: Array.from(eventHints).slice(0, 16),
  };
}

export function discoveryRecordMarker(recordId: string): string {
  return `[hr:${recordId}]`;
}

export function isRecordDismissedForPerson(
  personId: string,
  recordId: string,
  hints: Hint[]
): boolean {
  const marker = discoveryRecordMarker(recordId);
  return hints.some(
    (h) =>
      h.personId === personId &&
      h.status === 'dismissed' &&
      (h.summary?.includes(marker) ?? false)
  );
}

export function isRecordSavedForPerson(
  personId: string,
  recordId: string,
  citations: Citation[]
): boolean {
  const marker = discoveryRecordMarker(recordId);
  return citations.some(
    (c) => c.personId === personId && (c.notes?.includes(marker) ?? false)
  );
}

export function isRecordReviewRequestedForPerson(
  personId: string,
  recordId: string,
  tasks: ResearchTask[]
): boolean {
  const marker = discoveryRecordMarker(recordId);
  return tasks.some(
    (t) => t.personId === personId && (t.notes?.includes(marker) ?? false)
  );
}

export async function saveHistoricalRecordAsCitation(params: {
  treeId: string;
  userId: string;
  personId: string;
  match: ProfileMatchItem;
}): Promise<string> {
  const { treeId, userId, personId, match } = params;
  const citId = makeDocId('cit');
  const rec = match.record;
  const marker = discoveryRecordMarker(rec.id);

  const sourceTitle = (
    rec.source_title ||
    rec.collection_title ||
    rec.full_name ||
    'Historical Archive Record'
  ).slice(0, MAX_LENGTHS.citationTitle);
  const repository = (
    rec.repository_name ||
    rec.collection_title ||
    'Historical Records Database'
  ).slice(0, MAX_LENGTHS.repository);
  const recordType = (rec.module_type || 'Historical Record')
    .replace(/_/g, ' ')
    .toUpperCase()
    .slice(0, MAX_LENGTHS.recordType);
  const safeUrl = isSafeHttpUrl(rec.source_url || '') ? normalizeUrl(rec.source_url || '') : '';
  const confidence: CitationConfidence =
    match.confidenceLevel === 'high' ? 'primary' : match.confidenceLevel === 'moderate' ? 'secondary' : 'unverified';

  const parts = [
    `${marker} ${match.score}% ${match.confidenceLevel} confidence match for ${rec.full_name}.`,
    match.evidence.length > 0 ? `Matches: ${match.evidence.join('; ')}.` : '',
    match.differences && match.differences.length > 0
      ? `Conflicts to note: ${match.differences.join('; ')}.`
      : '',
  ].filter(Boolean);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'trees', treeId, 'citations', citId), {
      id: citId,
      treeId,
      personId,
      title: sourceTitle,
      repository,
      recordType,
      url: safeUrl,
      confidence,
      notes: parts.join(' ').slice(0, MAX_LENGTHS.notes),
      createdBy: userId,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return citId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/citations/${citId}`);
    throw err;
  }
}

export async function dismissHistoricalMatch(params: {
  treeId: string;
  userId: string;
  personId: string;
  match: ProfileMatchItem;
  existingHints: Hint[];
}): Promise<string> {
  const { treeId, userId, personId, match, existingHints } = params;
  const rec = match.record;
  const marker = discoveryRecordMarker(rec.id);

  const existing = existingHints.find(
    (h) => h.personId === personId && (h.summary?.includes(marker) ?? false)
  );
  if (existing) {
    if (existing.status === 'pending') {
      try {
        await updateDoc(doc(db, 'trees', treeId, 'hints', existing.id), {
          status: 'dismissed',
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `trees/${treeId}/hints/${existing.id}`);
        throw err;
      }
    }
    return existing.id;
  }

  const hintId = makeDocId('hint');
  const sourceTitle = (
    rec.source_title ||
    rec.collection_title ||
    rec.full_name ||
    'Historical Archive Record'
  ).slice(0, MAX_LENGTHS.citationTitle);
  const safeUrl = isSafeHttpUrl(rec.source_url || '') ? normalizeUrl(rec.source_url || '') : '';
  const summary = `${marker} Dismissed ${match.score}% match. ${match.evidence.slice(0, 3).join(' · ')}`.slice(0, 1200);

  try {
    // Firestore rules require new hints to start as 'pending' before transitioning to 'dismissed'.
    await setDoc(doc(db, 'trees', treeId, 'hints', hintId), {
      id: hintId,
      treeId,
      personId,
      candidateName: (rec.full_name || 'Historical Record').slice(0, 140),
      birthDate: (rec.birth_date || '').slice(0, MAX_LENGTHS.date),
      birthPlace: (rec.birth_place || '').slice(0, MAX_LENGTHS.place),
      deathDate: (rec.death_date || '').slice(0, MAX_LENGTHS.date),
      deathPlace: (rec.death_place || '').slice(0, MAX_LENGTHS.place),
      sourceTitle,
      sourceUrl: safeUrl,
      recordType: (rec.module_type || 'historical').slice(0, MAX_LENGTHS.recordType),
      summary,
      status: 'pending',
      createdBy: userId,
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'trees', treeId, 'hints', hintId), {
      status: 'dismissed',
    });
    return hintId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/hints/${hintId}`);
    throw err;
  }
}

export async function requestHistoricalMatchReview(params: {
  treeId: string;
  userId: string;
  personId: string;
  personName: string;
  match: ProfileMatchItem;
  note?: string;
}): Promise<string> {
  const { treeId, userId, personId, personName, match, note } = params;
  const taskId = makeDocId('task');
  const rec = match.record;
  const marker = discoveryRecordMarker(rec.id);
  const hasConflicts = (match.differences?.length || 0) > 0;
  const sourceLabel = rec.source_title || rec.collection_title || rec.module_type || 'Historical Archive';
  const title = `Review match for ${personName}: ${rec.full_name} (${match.score}%)`.slice(
    0,
    MAX_LENGTHS.taskTitle
  );

  const lines = [
    `${marker} Review requested — Source: ${sourceLabel}.`,
    rec.reference_code ? `Ref: ${rec.reference_code}.` : '',
    rec.source_url && isSafeHttpUrl(rec.source_url) ? `Original URL: ${rec.source_url}` : '',
    match.evidence.length > 0 ? `Matches: ${match.evidence.join('; ')}.` : '',
    hasConflicts ? `Differences/Conflicts: ${match.differences!.join('; ')}.` : 'No major conflicts flagged.',
    note?.trim() ? `Member note: ${note.trim()}` : '',
  ].filter(Boolean);

  try {
    await setDoc(doc(db, 'trees', treeId, 'tasks', taskId), {
      id: taskId,
      treeId,
      personId,
      title,
      notes: lines.join(' ').slice(0, MAX_LENGTHS.taskNotes),
      priority: hasConflicts ? 'high' : 'medium',
      status: 'open',
      createdBy: userId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return taskId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `trees/${treeId}/tasks/${taskId}`);
    throw err;
  }
}
