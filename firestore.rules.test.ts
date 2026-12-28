/**
 * Phase 0 TDD Security Spec Verification Suite ("Dirty Dozen")
 * Verifies identity isolation, shadow update blocking, ID poisoning guards,
 * terminal state locking, and PII isolation against firestore.rules.
 */
export const dirtyDozenPayloads = [
  { name: 'Cross-user PII read', path: '/users/userA', operation: 'get', actor: 'userB', expect: 'PERMISSION_DENIED' },
  { name: 'Shadow field on Tree create', path: '/trees/t1', operation: 'create', payload: { id: 't1', title: 'Test', ownerId: 'userA', memberIds: ['userA'], editorIds: ['userA'], isAdmin: true }, expect: 'PERMISSION_DENIED' },
  { name: 'Blanket tree list', path: '/trees', operation: 'list', queryWithoutMemberFilter: true, expect: 'PERMISSION_DENIED' },
  { name: 'ID Poisoning', path: '/trees/t1/people/' + 'a'.repeat(300), operation: 'create', expect: 'PERMISSION_DENIED' },
  { name: 'Owner Hijack', path: '/trees/t1', operation: 'update', payload: { ownerId: 'userB' }, expect: 'PERMISSION_DENIED' },
  { name: 'Viewer Escalation', path: '/trees/t1/people/p1', operation: 'create', actorRole: 'viewer', expect: 'PERMISSION_DENIED' },
  { name: 'Orphaned Cross-tree Person', path: '/trees/t1/people/p1', operation: 'create', payload: { id: 'p1', treeId: 't2' }, expect: 'PERMISSION_DENIED' },
  { name: 'Timestamp Forgery', path: '/trees/t1', operation: 'create', payload: { createdAt: '2020-01-01T00:00:00Z' }, expect: 'PERMISSION_DENIED' },
  { name: 'Unverified Email Write', path: '/dnaProfiles/d1', operation: 'create', emailVerified: false, expect: 'PERMISSION_DENIED' },
  { name: 'Terminal Hint Tampering', path: '/trees/t1/hints/h1', operation: 'update', existingStatus: 'accepted', payload: { status: 'pending' }, expect: 'PERMISSION_DENIED' },
  { name: 'DNA Chat Hijack', path: '/dnaChats/c1/messages/m1', operation: 'create', actor: 'userC', expect: 'PERMISSION_DENIED' },
  { name: 'Oversized Array DoS', path: '/trees/t1/photos/ph1', operation: 'create', payload: { tags: Array.from({ length: 50 }, (_, i) => `t${i}`) }, expect: 'PERMISSION_DENIED' },
];
