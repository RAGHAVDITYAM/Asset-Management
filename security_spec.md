# Firestore Security Specification (Phase 0 TDD)

## Data Invariants
1. **Default Deny**: All unmatched document paths are rejected by the global catch-all rule.
2. **Verified Identity**: Every read/write on operational collections requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Owner & Bootstrap Admin Isolation**: `ownerUid` on creation must equal `request.auth.uid` and is immutable on updates. Queries (`allow list`) evaluate `resource.data.ownerUid == request.auth.uid || isBootstrapAdmin()`.
4. **PII Isolation**: User profiles (`/users/{userId}`) containing email and branch identity are readable and writable only by the profile owner or verified admin.
5. **Temporal Integrity**: `createdAt` must equal `request.time` on creation and remain immutable; `updatedAt` must equal `request.time` on both creation and update.
6. **Strict Schema & Bounds**: Every string enforces `.size()` bounds, IDs match `^[a-zA-Z0-9_\-]+$`, arrays are bounded (`<= 4` items), and unknown/shadow keys are rejected via `hasAll` + `hasOnly` and `affectedKeys().hasOnly()`.

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/account_casework/NPA_0691856002813`.
2. Verified user creating `/account_casework/NPA_0691856002813` with `ownerUid` spoofed to another UID.
3. Unverified email claim spoofing admin email (`email_verified: false`).
4. Shadow field injection (`isSuperAdmin: true`) during `/empanelled_persons` creation.
5. Oversized string payload (> 8000 chars) in `/outreach_logs` `messageBody`.
6. Invalid document ID containing path traversal or > 128 chars.
7. Client-forged `createdAt` timestamp not equal to `request.time`.
8. Mutating immutable `ownerUid` or `createdAt` during an update on `/assignment_charges`.
9. Non-admin reading another user's `/users/{otherUid}` PII profile.
10. Blanket `list` query on `/outreach_logs` without matching `ownerUid` when non-admin.
11. Negative fee (`prescribedBaseFee: -500`) on `/empanelled_persons`.
12. Creating `/assignment_charges` referencing a non-existent `personId` (`!exists(...)`).
