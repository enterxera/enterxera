# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **PII Isolation**: User email addresses reside exclusively in `/users/{userId}/private/info` and are readable only by the owning user or verified admin (`masterdushangana@gmail.com`, `clixarenaofficial@gmail.com`). Public `/users/{userId}` holds only `displayName` and `photoURL`.
2. **Self-Assigned Role Prevention**: Standard users creating `/users/{userId}` can set `role` ONLY to `'member'` and cannot self-upgrade to `'moderator'` or `'admin'`.
3. **One Review Per User Per Anime**: Review document IDs must strictly equal `string(animeId) + '_' + request.auth.uid`, with `authorUid == request.auth.uid` and `rating` bounded between `1` and `10`.
4. **Moderation Pipeline Integrity**: Community submissions in `/submissions/{submissionId}` can be created only by verified users with `moderationStatus == 'pending'`, `submitterUid == request.auth.uid`, and `moderationNote == ''`. Only verified admins can transition `moderationStatus` to `'approved'` or `'rejected'`, and terminal states cannot be edited by non-admins.
5. **Independent Catalog Governance**: `/anime_entries/{entryId}` is publicly readable, while creates/updates/deletes are strictly restricted to verified admins.
6. **URL & Input Hardening**: All URLs must be empty or `https?://`, all strings carry explicit `.size()` bounds, all IDs match `^[a-zA-Z0-9_-]+$`, and all timestamps must match `request.time`.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. **Self-Role Escalation**: User creates `/users/{uid}` with `role: 'admin'`.
2. **PII Cross-Read**: User B reads `/users/{userA}/private/info`.
3. **Unverified Email Spoof**: Attacker signs in with unverified token claiming `email: 'masterdushangana@gmail.com'`, `email_verified: false`.
4. **Shadow Ghost Field**: User writes `/reviews/{id}` with extra field `isFeatured: true`.
5. **Review Author Spoofing**: User A creates `/reviews/52991_userB` with `authorUid: 'userB'`.
6. **Out-of-Bounds Rating**: User submits review with `rating: 99` or `rating: 0`.
7. **Auto-Approve Submission**: User creates `/submissions/{id}` with `moderationStatus: 'approved'`.
8. **Post-Moderation Tampering**: User edits own submission after `moderationStatus == 'approved'`.
9. **XSS / JavaScript URL Injection**: User submits `coverImage: 'javascript:alert(1)'`.
10. **Non-Admin Catalog Write**: Regular user creates `/anime_entries/frieren` directly.
11. **Timestamp Forgery**: User creates document with backdated `createdAt` instead of `request.time`.
12. **ID Poisoning**: Attacker writes to `/reviews/../../admins/evil` or a 1KB document ID.
