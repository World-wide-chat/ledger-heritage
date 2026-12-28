import type { Marriage, Person } from '../types';

export interface DocSnapshot<T> {
  id: string;
  /** null means the document did not exist (so undo deletes it, or redo deletes it) */
  data: T | null;
}

export interface UndoEntry {
  id: string;
  label: string;
  treeId: string;
  timestamp: number;
  peopleBefore: Array<DocSnapshot<Omit<Person, 'createdAt' | 'updatedAt'>>>;
  peopleAfter: Array<DocSnapshot<Omit<Person, 'createdAt' | 'updatedAt'>>>;
  marriagesBefore: Array<DocSnapshot<Omit<Marriage, 'createdAt' | 'updatedAt'>>>;
  marriagesAfter: Array<DocSnapshot<Omit<Marriage, 'createdAt' | 'updatedAt'>>>;
}

/**
 * Strips Firestore Timestamp/FieldValue fields so documents can be safely restored via setDoc.
 */
export function sanitizePersonForSnapshot(
  p: Person
): Omit<Person, 'createdAt' | 'updatedAt'> {
  return {
    id: p.id,
    treeId: p.treeId,
    firstName: p.firstName || '',
    lastName: p.lastName || '',
    maidenName: p.maidenName || '',
    gender: p.gender || 'unknown',
    isLiving: Boolean(p.isLiving),
    birthDate: p.birthDate || '',
    birthPlace: p.birthPlace || '',
    deathDate: p.deathDate || '',
    deathPlace: p.deathPlace || '',
    occupation: p.occupation || '',
    bio: p.bio || '',
    avatarUrl: p.avatarUrl || '',
    avatarPhotoId: p.avatarPhotoId || '',
    parentIds: Array.isArray(p.parentIds) ? [...p.parentIds] : [],
    spouseIds: Array.isArray(p.spouseIds) ? [...p.spouseIds] : [],
    createdBy: p.createdBy || '',
  };
}

export function sanitizeMarriageForSnapshot(
  m: Marriage
): Omit<Marriage, 'createdAt' | 'updatedAt'> {
  return {
    id: m.id,
    treeId: m.treeId,
    spouseAId: m.spouseAId,
    spouseBId: m.spouseBId,
    marriageDate: m.marriageDate || '',
    marriagePlace: m.marriagePlace || '',
    status: m.status || 'married',
    notes: m.notes || '',
    createdBy: m.createdBy || '',
  };
}
