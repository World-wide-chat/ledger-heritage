# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **PII Isolation**: `/users/{userId}` contains email and account metadata and is readable/writable ONLY by `request.auth.uid == userId` with verified email.
2. **Tree Membership Gate**: All subcollections under `/trees/{treeId}` (`people`, `marriages`, `photos`, `citations`, `stories`, `hints`) are strictly gated by checking the parent `/trees/{treeId}` document (`memberIds` for read, `editorIds` or `ownerId` for write).
3. **Invite-Gated Join**: A user cannot add themselves to `trees/{treeId}.memberIds` unless they atomically create `/trees/{treeId}/members/{uid}` referencing an active invite code in `/trees/{treeId}/invites/{inviteCode}` (`existsAfter`).
4. **Immutable Ownership & Temporal Integrity**: `ownerId`, `createdBy`, `treeId`, and `createdAt` cannot be modified after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **DNA Match Privacy & Chat Isolation**: `/dnaProfiles/{dnaId}` contains zero PII (no email/phone/address) and can only be listed where `discoverable == true` or `ownerId == request.auth.uid`. `/dnaChats/{chatId}` and `/messages` are strictly readable/writable by users listed in `participantIds` (bounded to exactly 2 participants).

## 2. "Dirty Dozen" Adversarial Payloads
1. **Cross-user PII read**: User B attempts `get(/users/userA)` -> `PERMISSION_DENIED`.
2. **Shadow field on Tree creation**: User injects `{ isAdmin: true }` into `/trees/t1` -> `PERMISSION_DENIED` (`hasOnly` check).
3. **Blanket tree list**: Unscoped `list(/trees)` without `memberIds` / `ownerId` match -> `PERMISSION_DENIED`.
4. **ID Poisoning**: User creates `/trees/t1/people/` with 1.5KB string or invalid characters `../admin` -> `PERMISSION_DENIED` (`isValidId`).
5. **Owner Hijack**: Collaborator updates `trees/t1` trying to change `ownerId` to their own UID -> `PERMISSION_DENIED`.
6. **Viewer Escalation**: Tree viewer attempts to write to `/trees/t1/people/p1` -> `PERMISSION_DENIED`.
7. **Orphaned / Cross-tree Person**: Editor of `t1` writes a person doc with `treeId: "t2"` -> `PERMISSION_DENIED`.
8. **Timestamp Forgery**: User submits `createdAt: "2020-01-01T00:00:00Z"` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
9. **Unverified Email Write**: Token with `email_verified: false` tries to create a DNA profile -> `PERMISSION_DENIED`.
10. **Terminal Hint Tampering**: User tries to mutate an accepted hint's `status` back to `pending` or change `sourceTitle` -> `PERMISSION_DENIED`.
11. **DNA Chat Hijack**: User C not in `participantIds` attempts to read or post a message in `dnaChats/c1/messages/m1` -> `PERMISSION_DENIED`.
12. **Oversized Array / String DoS**: User submits `tags` array with 50 items or `firstName` with 500 characters -> `PERMISSION_DENIED`.
