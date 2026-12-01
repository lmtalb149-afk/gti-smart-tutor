# GTI Smart Tutor — Firestore Security Specification

## 1. Data Invariants
- Every teacher account in `/teachers/{teacherId}` must have a valid ID (`^[a-zA-Z0-9_\-]+$`, max 128 chars), matching `incoming().id == teacherId`, a non-empty `name` / `normalizedName` (<= 120 chars), a server-generated `scrypt` `passwordHash` (20..300 chars, never plaintext), and one of the 4 valid departments (`graphics`, `programming`, `networks`, `ai_systems`).
- Existing teacher accounts in `/teachers/{teacherId}` cannot be modified or deleted by clients (`allow update, delete: if false`).
- Every lesson document in `/lessons/{lessonId}` must have a valid ID (`^[a-zA-Z0-9_\-]+$`, max 128 chars), matching `incoming().id == lessonId`.
- Every newly created lesson must include a `teacherId` referencing an existing teacher in `/teachers/{teacherId}` whose `department` matches the lesson's `department`.
- Once set, `teacherId` and `createdAt` are immutable across updates.
- Every string field has strict `.size()` upper bounds, and `files` is strictly bounded (`size() >= 1 && size() <= 10`).
- `viewsCount` must be a non-negative integer (`>= 0`) and on a student view-increment action can only increase by `+1`.

## 2. Adversarial Payloads Blocked by Rules
1. Creating a lesson without a registered `teacherId` -> `PERMISSION_DENIED` (`exists(/teachers/$(teacherId))`).
2. Creating a lesson under a different department than the teacher's registered specialty -> `PERMISSION_DENIED`.
3. Reassigning `teacherId` on an existing lesson during update -> `PERMISSION_DENIED`.
4. Overwriting or deleting a registered teacher's account in `/teachers/{teacherId}` -> `PERMISSION_DENIED`.
5. Storing an empty or short plaintext password as `passwordHash` (< 20 chars) -> `PERMISSION_DENIED`.
6. Injecting oversized `lessonId` / `teacherId` (> 128 chars) or invalid characters -> `PERMISSION_DENIED` (`isValidId`).
7. Writing unknown shadow keys (e.g., `isAdmin: true`) -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
8. Creating a lesson with an invalid `department` (`"hacking"`) -> `PERMISSION_DENIED`.
9. Creating a lesson with negative `viewsCount: -5` -> `PERMISSION_DENIED`.
10. Uploading more than 10 files in `files` array -> `PERMISSION_DENIED`.
11. Mutating `createdAt` during an update -> `PERMISSION_DENIED`.
12. Writing to any undeclared collection (e.g., `/admins/me`) -> `PERMISSION_DENIED` (default-deny catch-all).
