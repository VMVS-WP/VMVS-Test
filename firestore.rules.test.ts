/**
 * Adversarial Security Rules Verification Test Suite ("Dirty Dozen")
 * Usage with Firebase Emulator (`firebase emulators:exec --only firestore`):
 * Evaluates all 12 hostile payloads against deployed/draft Firestore rules.
 */

export interface DirtyDozenScenario {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenScenario[] = [
  {
    id: 1,
    name: 'Unauthenticated Appointment Creation',
    path: 'appointments/bk_attack1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: null,
    payload: {
      bookingId: 'bk_attack1',
      clientUid: 'anon',
      teacherId: 'alize',
      serviceId: 'voice-60',
      date: '2026-12-20',
      startTime: '14:00',
      endTime: '15:00',
      status: 'confirmed',
      paymentStatus: 'paid',
    },
  },
  {
    id: 2,
    name: 'Self-Assigned Admin Role Escalation',
    path: 'users/studentA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      uid: 'studentA',
      displayName: 'Student A',
      role: 'admin',
    },
  },
  {
    id: 3,
    name: 'Direct Write to Admin Registry',
    path: 'admins/studentA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      uid: 'studentA',
      email: 'studentA@example.com',
    },
  },
  {
    id: 4,
    name: 'Shadow Ghost Field Injection',
    path: 'users/studentA',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      uid: 'studentA',
      displayName: 'Student A',
      role: 'student',
      isVerified: true,
    },
  },
  {
    id: 5,
    name: 'Unverified Admin Email Spoof',
    path: 'users/studentB/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'spoofUid', email: 'alizesoprano@gmail.com', email_verified: false },
  },
  {
    id: 6,
    name: 'Cross-Tenant Private PII Snooping',
    path: 'users/studentB/private/info',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
  },
  {
    id: 7,
    name: 'Appointment Client UID Spoofing',
    path: 'appointments/bk_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      bookingId: 'bk_spoof',
      clientUid: 'studentB',
      teacherId: 'alize',
      serviceId: 'voice-60',
      date: '2026-12-20',
      startTime: '14:00',
      endTime: '15:00',
      status: 'confirmed',
      paymentStatus: 'pending',
    },
  },
  {
    id: 8,
    name: 'Appointment Payment Status Tampering',
    path: 'appointments/bk_valid',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      paymentStatus: 'paid',
    },
  },
  {
    id: 9,
    name: 'Cancelled Terminal State Resurrection',
    path: 'appointments/bk_cancelled',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      status: 'confirmed',
    },
  },
  {
    id: 10,
    name: 'Client Forged Payment Schedule Creation',
    path: 'paymentSchedules/sched_fake',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      scheduleId: 'sched_fake',
      bookingId: 'bk_valid',
      clientUid: 'studentA',
      scheduledChargeAt: '2026-12-20T00:00:00Z',
      amountUsd: 0,
      status: 'paid',
    },
  },
  {
    id: 11,
    name: 'Oversized Document ID Poisoning',
    path: `users/${'A'.repeat(256)}`,
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      uid: 'studentA',
      displayName: 'Poison',
      role: 'student',
    },
  },
  {
    id: 12,
    name: 'Student Self-Registration Teacher Profile Hijack',
    path: 'teachers/teacher_hijack',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    auth: { uid: 'studentA', email: 'studentA@example.com', email_verified: true },
    payload: {
      teacherId: 'teacher_hijack',
      ownerUid: 'studentA',
      name: 'Fake Teacher',
      timeZone: 'America/New_York',
      isActive: true,
    },
  },
];
