# Firestore Security Specification — Vocal Mastery Voice Studio

## 1. Data Invariants
1. **Strict Multi-Tenant Role Isolation (Owner / Admin / Teacher / Client)**:
   - Master Administrator authority is granted ONLY via `/admins/{uid}` existence OR verified bootstrap admin email (`alizesoprano@gmail.com` or `vocalmasteryvoicestudio@gmail.com` with `request.auth.token.email_verified == true`).
   - A standard user MUST NEVER self-assign `'admin'` or `'owner'` roles in `/users/{userId}` on creation or update. Self-service signup allows ONLY `'student'` or `'teacher'` (with `'teacher'` requiring a valid `teacherId`).
2. **Split-Collection PII Isolation**:
   - `/users/{userId}` stores non-PII (`uid`, `displayName`, `role`, optional `teacherId`, `createdAt`, `updatedAt`) readable only by the owner or Master Admin.
   - `/users/{userId}/private/{docId}` stores PII (`email`, `phone`, `street`, `city`, `state`, `postalCode`, `country`, `helcimCustomerCode`, `cardSummary`) strictly readable/writable ONLY by the owning UID or Master Admin.
   - `/teachers/{teacherId}` contains strictly non-PII public profile & scheduling configuration (never email/phone/billing PII) and can only be created/updated by the assigned `ownerUid` teacher or Master Admin.
3. **Appointment & Schedule Ownership**:
   - Every `/appointments/{bookingId}` document MUST belong to an existing `/teachers/{teacherId}` and a valid `/services/{serviceId}`.
   - `clientUid` on creation MUST equal `request.auth.uid` (unless written by Master Admin). `clientUid`, `teacherId`, `createdAt`, `bookingId` are immutable after creation.
   - Terminal appointment statuses (`'cancelled'`, `'no_show'`) are locked against client updates; only Master Admin can override terminal state.
4. **System-Only Payment Schedules & Notifications**:
   - Client SDK users can ONLY read their own `/paymentSchedules/{scheduleId}` (`resource.data.clientUid == request.auth.uid`) or `/notifications/{notificationId}` (`resource.data.recipientUid == request.auth.uid`); payment schedules cannot be created, updated, or deleted directly from client browsers (`create/update/delete: if isAdmin()`).
5. **Path Variable Hardening & Temporal Integrity**:
   - Every single-document target validates `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars), enforces `.size()` limits on every string and array, rejects unknown keys (`hasOnly`), and checks `createdAt == request.time` / `updatedAt == request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Yield PERMISSION_DENIED)
1. **Unauthenticated Write**: Creating `/appointments/bk_attack1` with `request.auth == null`.
2. **Self-Assigned Admin Role Escalation**: Normal user writes `/users/{uid}` with `{ role: "admin" }`.
3. **Self-Assigned Admin Registry Creation**: Normal user writes `/admins/{uid}` trying to elevate privileges.
4. **Ghost / Shadow Field Injection**: Authenticated user writes `/users/{uid}` with valid keys plus `{ isVerified: true }`.
5. **Unverified Admin Email Spoof**: User with admin email but `email_verified: false` reads `/users/otherUid/private/info`.
6. **Cross-Tenant PII Snooping**: Authenticated Student A reads `/users/studentB/private/info`.
7. **Appointment Owner Spoofing**: Student A creates `/appointments/bk_spoof` with `clientUid: "studentB"`.
8. **Appointment Ghost Status/Payment Tampering**: Student A updates `/appointments/bk_valid` to set `{ paymentStatus: "paid" }` or `{ amountUsd: 0 }`.
9. **Terminal State Mutation**: Student A updates `/appointments/bk_cancelled` (`existing.status == 'cancelled'`) back to `{ status: "confirmed" }`.
10. **Forged Payment Schedule Creation**: Student A creates `/paymentSchedules/sched_fake` directly via client SDK.
11. **Oversized ID Poisoning**: User writes `/users/${"A".repeat(300)}` attempting resource exhaustion / ID poisoning.
12. **Teacher Profile Hijack by Student**: Student A with `role == 'student'` attempts to create `/teachers/teacher_fake` or overwrite `/teachers/alize`.
