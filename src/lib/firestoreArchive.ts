import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { safeStr, normalizeUrl } from './deepSearch';
import type { ArchiveRecord, ArchiveRecordType, Person } from '../types';
import type { ProfileMatchItem } from './historicalDbClient';

export type ContributionStatus = 'pending' | 'approved' | 'rejected' | 'needs_correction';

export interface ArchiveContribution {
  id: string;
  ownerId: string;
  contributorName: string;
  fullName: string;
  recordType: ArchiveRecordType;
  eventDate?: string;
  location?: string;
  sourceTitle: string;
  sourceUrl?: string;
  originalLocation: string;
  licensingInfo: string;
  transcript?: string;
  rightsConfirmed: boolean;
  privacyConfirmed: boolean;
  status: ContributionStatus;
  adminNotes?: string;
  createdAt?: { seconds?: number; toDate?: () => Date } | Date | null;
  updatedAt?: { seconds?: number; toDate?: () => Date } | Date | null;
}

export const ARCHIVE_ADMIN_EMAIL = 'donaldridley41@gmail.com';

function extractYear(raw?: string): number | null {
  if (!raw) return null;
  const match = raw.match(/\b(1[0-9]{3}|20[0-9]{2}|2100)\b/);
  return match ? parseInt(match[1], 10) : null;
}

function norm(s?: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function makeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Fetch public archive records (and optionally the signed-in user's private records)
 * with bounded queries for free-tier quota efficiency.
 */
export async function fetchAccessibleArchiveRecords(
  userId?: string | null,
  maxItems = 150
): Promise<ArchiveRecord[]> {
  if (!userId) return [];
  const results = new Map<string, ArchiveRecord>();
  try {
    const publicSnap = await getDocs(
      query(collection(db, 'archiveRecords'), where('isPublic', '==', true), limit(maxItems))
    );
    publicSnap.forEach((d) => {
      const data = d.data() as ArchiveRecord;
      results.set(d.id, { ...data, id: d.id });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'archiveRecords');
  }

  try {
    const ownSnap = await getDocs(
      query(collection(db, 'archiveRecords'), where('ownerId', '==', userId), limit(maxItems))
    );
    ownSnap.forEach((d) => {
      const data = d.data() as ArchiveRecord;
      results.set(d.id, { ...data, id: d.id });
    });
  } catch {
    // Non-fatal fallback if owner query returns empty
  }

  return Array.from(results.values());
}

/**
 * Match a family tree person against real Firestore archiveRecords on the client.
 * Never modifies or auto-merges any profile.
 */
export async function matchPersonAgainstFirestoreArchive(
  person: Person,
  userId: string,
  extra?: {
    alternateNames?: string[];
    placesOfResidence?: string[];
    parentNames?: string[];
    spouseNames?: string[];
  }
): Promise<ProfileMatchItem[]> {
  const records = await fetchAccessibleArchiveRecords(userId, 200);
  const fullTarget = norm(`${person.firstName} ${person.lastName}`);
  const firstTarget = norm(person.firstName);
  const lastTarget = norm(person.lastName);
  const altNames = (extra?.alternateNames || []).map(norm).filter(Boolean);
  const maidenTarget = norm(person.maidenName);
  const targetBirthYear = extractYear(person.birthDate);
  const targetDeathYear = extractYear(person.deathDate);
  const targetPlaces = [
    person.birthPlace,
    person.deathPlace,
    ...(extra?.placesOfResidence || []),
  ]
    .map(norm)
    .filter((p) => p.length >= 3);
  const targetRelatives = [
    ...(extra?.parentNames || []),
    ...(extra?.spouseNames || []),
  ]
    .map(norm)
    .filter((n) => n.length >= 3);

  const matches: ProfileMatchItem[] = [];

  for (const rec of records) {
    let score = 0;
    const reasons: string[] = [];
    const recName = norm(rec.fullName);
    const recLoc = norm(rec.location);
    const recTranscript = norm(rec.transcript);
    const recLinked = (rec.linkedNames || []).map(norm).filter(Boolean);

    if (fullTarget && recName === fullTarget) {
      score += 50;
      reasons.push(`Exact full name match: ${rec.fullName}`);
    } else if (lastTarget && recName.includes(lastTarget) && firstTarget && recName.includes(firstTarget)) {
      score += 38;
      reasons.push(`Strong first and surname match: ${rec.fullName}`);
    } else if (maidenTarget && recName.includes(maidenTarget)) {
      score += 28;
      reasons.push(`Matches maiden surname: ${person.maidenName}`);
    } else if (altNames.some((alt) => recName.includes(alt) || alt.includes(recName))) {
      score += 30;
      reasons.push('Matches an alternate recorded name');
    } else if (lastTarget && lastTarget.length >= 3 && recName.includes(lastTarget)) {
      score += 18;
      reasons.push(`Shares surname ${person.lastName}`);
    } else {
      continue;
    }

    const recYear = rec.eventYear ?? extractYear(rec.eventDate);
    if (recYear && targetBirthYear) {
      const diff = recYear - targetBirthYear;
      if (diff >= -2 && diff <= 110) {
        if (Math.abs(diff) <= 3 && rec.recordType === 'birth') {
          score += 22;
          reasons.push(`Birth year aligns (${recYear})`);
        } else {
          score += 8;
          reasons.push(`Event year ${recYear} falls within lifespan`);
        }
      } else {
        score -= 20;
      }
    }
    if (recYear && targetDeathYear && rec.recordType === 'death' && Math.abs(recYear - targetDeathYear) <= 3) {
      score += 22;
      reasons.push(`Death year aligns (${recYear})`);
    }

    if (recLoc && targetPlaces.some((tp) => recLoc.includes(tp) || tp.includes(recLoc))) {
      score += 18;
      reasons.push(`Location match: ${rec.location}`);
    }

    for (const rel of targetRelatives) {
      if (
        recLinked.some((ln) => ln.includes(rel) || rel.includes(ln)) ||
        recTranscript.includes(rel)
      ) {
        score += 14;
        reasons.push('Mentions a related family member');
        break;
      }
    }

    const clamped = Math.max(0, Math.min(100, score));
    if (clamped < 25) continue;

    const confidenceLevel: ProfileMatchItem['confidenceLevel'] =
      clamped >= 75 ? 'high' : clamped >= 50 ? 'moderate' : 'low';
    const moduleMap: Record<ArchiveRecordType, ProfileMatchItem['record']['module_type']> = {
      census: 'census',
      birth: 'vital',
      marriage: 'vital',
      death: 'vital',
      military: 'military',
      newspaper: 'newspaper',
      immigration: 'immigration',
      directory: 'ancestor',
      probate: 'land_probate',
      other: 'ancestor',
    };

    const differences: string[] = [];
    if (recYear && targetBirthYear && rec.recordType === 'birth' && Math.abs(recYear - targetBirthYear) > 2) {
      differences.push(`Birth year differs (record: ${recYear}, tree: ${targetBirthYear})`);
    }
    if (recYear && targetDeathYear && rec.recordType === 'death' && Math.abs(recYear - targetDeathYear) > 2) {
      differences.push(`Death year differs (record: ${recYear}, tree: ${targetDeathYear})`);
    }

    matches.push({
      record: {
        id: rec.id,
        module_type: moduleMap[rec.recordType] || 'ancestor',
        full_name: rec.fullName,
        birth_year: rec.recordType === 'birth' ? recYear : null,
        death_year: rec.recordType === 'death' ? recYear : null,
        event_date: rec.eventDate || null,
        event_year: recYear,
        event_location: rec.location || null,
        source_title: rec.collectionTitle || rec.repository || 'Heritage Ledger Archive',
        source_url: rec.sourceUrl || null,
        reference_code: rec.referenceCode || null,
        transcript: rec.transcript ? rec.transcript.slice(0, 220) : null,
        is_living: false,
        is_public: rec.isPublic,
        is_private: !rec.isPublic,
      },
      score: clamped,
      confidenceLevel,
      evidence: reasons,
      differences,
      autoMerged: false,
    });
  }

  return matches.sort((a, b) => b.score - a.score).slice(0, 20);
}

/**
 * Community Contributions stored directly in Firestore (/archiveContributions).
 */
export async function listArchiveContributions(params: {
  userId: string;
  isAdmin?: boolean;
  maxItems?: number;
}): Promise<ArchiveContribution[]> {
  const maxItems = params.maxItems ?? 100;
  const map = new Map<string, ArchiveContribution>();

  if (params.isAdmin) {
    try {
      const snap = await getDocs(
        query(collection(db, 'archiveContributions'), limit(maxItems))
      );
      snap.forEach((d) => {
        map.set(d.id, { ...(d.data() as ArchiveContribution), id: d.id });
      });
      return Array.from(map.values());
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'archiveContributions');
    }
  }

  try {
    const approvedSnap = await getDocs(
      query(
        collection(db, 'archiveContributions'),
        where('status', '==', 'approved'),
        limit(maxItems)
      )
    );
    approvedSnap.forEach((d) => {
      map.set(d.id, { ...(d.data() as ArchiveContribution), id: d.id });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'archiveContributions');
  }

  try {
    const ownSnap = await getDocs(
      query(
        collection(db, 'archiveContributions'),
        where('ownerId', '==', params.userId),
        limit(maxItems)
      )
    );
    ownSnap.forEach((d) => {
      map.set(d.id, { ...(d.data() as ArchiveContribution), id: d.id });
    });
  } catch {
    // Non-fatal
  }

  return Array.from(map.values());
}

export async function createArchiveContribution(input: {
  ownerId: string;
  contributorName: string;
  fullName: string;
  recordType: ArchiveRecordType;
  eventDate?: string;
  location?: string;
  sourceTitle: string;
  sourceUrl?: string;
  originalLocation: string;
  licensingInfo: string;
  transcript?: string;
  rightsConfirmed: boolean;
  privacyConfirmed: boolean;
}): Promise<string> {
  const id = makeDocId('contrib');
  const payload: Record<string, unknown> = {
    id,
    ownerId: input.ownerId,
    contributorName: safeStr(input.contributorName || 'Community Researcher', 120),
    fullName: safeStr(input.fullName, 160),
    recordType: input.recordType,
    sourceTitle: safeStr(input.sourceTitle, 200),
    originalLocation: safeStr(input.originalLocation, 200),
    licensingInfo: safeStr(input.licensingInfo, 200),
    rightsConfirmed: input.rightsConfirmed === true,
    privacyConfirmed: input.privacyConfirmed === true,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.eventDate?.trim()) payload.eventDate = safeStr(input.eventDate, 60);
  if (input.location?.trim()) payload.location = safeStr(input.location, 160);
  const safeUrl = input.sourceUrl?.trim() ? normalizeUrl(input.sourceUrl) : '';
  if (safeUrl) payload.sourceUrl = safeStr(safeUrl, 500);
  if (input.transcript?.trim()) payload.transcript = safeStr(input.transcript, 6000);

  try {
    await setDoc(doc(db, 'archiveContributions', id), payload);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `archiveContributions/${id}`);
  }
}

export async function reviewArchiveContribution(
  contributionId: string,
  decision: 'approved' | 'rejected' | 'needs_correction',
  adminNotes?: string
): Promise<void> {
  const payload: Record<string, unknown> = {
    status: decision,
    updatedAt: serverTimestamp(),
  };
  if (adminNotes !== undefined) {
    payload.adminNotes = safeStr(adminNotes, 600);
  }
  try {
    await updateDoc(doc(db, 'archiveContributions', contributionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `archiveContributions/${contributionId}`);
  }
}

export async function deleteArchiveContribution(contributionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'archiveContributions', contributionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `archiveContributions/${contributionId}`);
  }
}
