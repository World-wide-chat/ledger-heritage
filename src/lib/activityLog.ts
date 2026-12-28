import { collection, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { MAX_LENGTHS } from '../types';

export async function logTreeActivity(
  treeId: string | null | undefined,
  actorId: string | null | undefined,
  actorName: string | null | undefined,
  action: string,
  summary: string,
  personId?: string
): Promise<void> {
  if (!treeId || !actorId) return;
  try {
    const ref = doc(collection(db, 'trees', treeId, 'activity'));
    const payload: Record<string, unknown> = {
      id: ref.id,
      treeId,
      actorId,
      actorName: (actorName || 'Member').slice(0, MAX_LENGTHS.firstName),
      action: action.slice(0, 60),
      summary: summary.slice(0, MAX_LENGTHS.activitySummary),
      createdAt: serverTimestamp(),
    };
    if (personId) {
      payload.personId = personId;
    }
    await setDoc(ref, payload);
  } catch (err) {
    console.warn('Activity log skipped:', err);
  }
}
