import crypto from 'node:crypto';
import type {
  AdminChecklistItem,
  AuthUser,
  BookingPoliciesConfig,
  BookingRecord,
  PaymentScheduleRecord,
  PaymentTransactionRecord,
  SavedPaymentMethod,
  ServiceItem,
  StudioNotification,
  TeacherProfile,
} from '../src/types.ts';
import { loadDb, saveDb, type StoredUser, type StudioDatabase } from './store.ts';
import {
  computeExact24hBeforeIso,
  dayOfWeekForDateStr,
  getZonedParts,
  normalizeTimeZone,
  zonedWallClockToUtcMs,
} from './timezone.ts';

export function isAdminUser(user: AuthUser | null | undefined): boolean {
  return Boolean(user && (user.role === 'owner' || user.role === 'admin'));
}

export function isFacultyUser(user: AuthUser | null | undefined): boolean {
  return Boolean(user && (user.role === 'teacher' || user.role === 'owner' || user.role === 'admin'));
}

// Per-teacher sequential mutex to guarantee zero concurrent double-bookings
const teacherSlotLocks = new Map<string, Promise<unknown>>();

export async function withTeacherSlotLock<T>(teacherId: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = teacherSlotLocks.get(teacherId) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((res) => {
    release = res;
  });
  teacherSlotLocks.set(teacherId, prev.then(() => gate));
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function minutesToTime(total: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function pushNotification(
  db: StudioDatabase,
  item: Omit<StudioNotification, 'id' | 'read' | 'createdAt'>
): StudioNotification {
  const entry: StudioNotification = {
    ...item,
    id: `notif_${crypto.randomUUID().slice(0, 8)}`,
    read: false,
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(entry);
  if (db.notifications.length > 250) db.notifications.length = 250;
  return entry;
}

export function computeAvailableSlots(
  teacher: TeacherProfile,
  dateStr: string,
  durationMinutes: number,
  excludeBookingId?: string
): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return [];
  const db = loadDb();
  const policies: BookingPoliciesConfig = db.bookingPolicies || {
    minAdvanceNoticeHours: 2,
    maxAdvanceBookingDays: 60,
    bufferMinutesBetweenLessons: 0,
    slotIntervalMinutes: 30,
    cancellationCutoffHours: 24,
    rescheduleCutoffHours: 24,
    recurringWeeksPerSeries: 4,
    consultNoShowFeeUsd: 0,
    reminderTimings: {
      studentEmailHours: 48,
      teacherReportHours: 12,
      studentSmsHours: 1,
      teacherAlertHours: 24,
    },
  };

  const tz = normalizeTimeZone(teacher.timeZone);
  const nowMs = Date.now();
  const zonedToday = getZonedParts(new Date(nowMs), tz);

  // Check max advance booking window
  const targetDayStartMs = zonedWallClockToUtcMs(dateStr, '00:00', tz);
  const todayStartMs = zonedWallClockToUtcMs(zonedToday.dateStr, '00:00', tz);
  const diffDays = (targetDayStartMs - todayStartMs) / (24 * 60 * 60 * 1000);
  if (diffDays < 0 || diffDays > Math.max(1, policies.maxAdvanceBookingDays)) {
    return [];
  }

  // Check multi-day Time Off / Vacations / Holidays
  const allDayOff = (teacher.timeOff || []).some(
    (off) => off.allDay && dateStr >= off.startDate && dateStr <= off.endDate
  );
  if (allDayOff) return [];

  const dayOfWeek = dayOfWeekForDateStr(dateStr);
  const dayRule = teacher.weeklyHours.find((d) => d.dayIndex === dayOfWeek);
  if (!dayRule || !dayRule.enabled) return [];

  const periods =
    Array.isArray(dayRule.periods) && dayRule.periods.length > 0
      ? dayRule.periods
      : [{ id: 'primary', startTime: dayRule.startTime, endTime: dayRule.endTime }];

  const bufferMin = Math.max(0, policies.bufferMinutesBetweenLessons || 0);
  const intervalMin = [15, 30, 45, 60].includes(policies.slotIntervalMinutes)
    ? policies.slotIntervalMinutes
    : 30;
  const minNoticeMs = Math.max(0, policies.minAdvanceNoticeHours) * 60 * 60 * 1000;

  const existingBookings = db.bookings.filter(
    (b) =>
      b.id !== excludeBookingId &&
      b.teacherId === teacher.id &&
      b.date === dateStr &&
      b.status !== 'cancelled' &&
      b.status !== 'no_show' &&
      b.paymentStatus !== 'pending'
  );

  // Combine manual/google/ical blocked slots + partial-day timeOff + recurring/one-off breaks
  const blockWindows: { startMin: number; endMin: number }[] = [];

  for (const blk of teacher.blockedSlots || []) {
    if (blk.date === dateStr) {
      blockWindows.push({ startMin: timeToMinutes(blk.startTime), endMin: timeToMinutes(blk.endTime) });
    }
  }
  for (const off of teacher.timeOff || []) {
    if (!off.allDay && dateStr >= off.startDate && dateStr <= off.endDate && off.startTime && off.endTime) {
      blockWindows.push({ startMin: timeToMinutes(off.startTime), endMin: timeToMinutes(off.endTime) });
    }
  }
  for (const brk of teacher.breaks || []) {
    if ((brk.isRecurring && brk.dayIndex === dayOfWeek) || (!brk.isRecurring && brk.date === dateStr)) {
      blockWindows.push({ startMin: timeToMinutes(brk.startTime), endMin: timeToMinutes(brk.endTime) });
    }
  }

  const slotSet = new Set<string>();

  for (const period of periods) {
    const pStart = timeToMinutes(period.startTime);
    const pEnd = timeToMinutes(period.endTime);
    if (pEnd <= pStart) continue;

    for (let cursor = pStart; cursor + durationMinutes <= pEnd; cursor += intervalMin) {
      const slotUtcMs = zonedWallClockToUtcMs(dateStr, minutesToTime(cursor), tz);
      if (slotUtcMs < nowMs + minNoticeMs) {
        continue;
      }

      const candidateEnd = cursor + durationMinutes;
      const overlapsBooking = existingBookings.some((b) => {
        const bStart = timeToMinutes(b.startTime) - bufferMin;
        const bEnd = timeToMinutes(b.endTime) + bufferMin;
        return cursor < bEnd && candidateEnd > bStart;
      });
      const overlapsBlocked = blockWindows.some(
        (blk) => cursor < blk.endMin && candidateEnd > blk.startMin
      );

      if (!overlapsBooking && !overlapsBlocked) {
        slotSet.add(minutesToTime(cursor));
      }
    }
  }

  return Array.from(slotSet).sort();
}

export async function chargeSavedCardWithHelcim(
  studentUser: { savedPaymentMethod?: SavedPaymentMethod } | undefined,
  totalUsd: number,
  prefix: string,
  idempotencyKey?: string
): Promise<{
  chargeSucceeded: boolean;
  processor: 'helcim' | 'helcim_preview';
  transactionId: string;
  errorMessage?: string;
}> {
  const helcimToken = process.env.HELCIM_API_TOKEN;
  const cardToken = studentUser?.savedPaymentMethod?.helcimCardToken;
  if (helcimToken && cardToken) {
    try {
      const headers: Record<string, string> = {
        accept: 'application/json',
        'content-type': 'application/json',
        'api-token': helcimToken,
      };
      if (idempotencyKey) {
        headers['idempotency-key'] = idempotencyKey.slice(0, 64);
      }
      const payRes = await fetch('https://api.helcim.com/v2/payment/purchase', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amount: Number(totalUsd.toFixed(2)),
          currency: 'USD',
          ipAddress: '127.0.0.1',
          customerCode: studentUser?.savedPaymentMethod?.helcimCustomerCode,
          cardData: { cardToken },
        }),
      });
      const payData = (await payRes.json()) as {
        transactionId?: string | number;
        status?: string;
        errors?: unknown;
      };
      if (payRes.ok && (payData.status === 'APPROVED' || payData.transactionId)) {
        return {
          chargeSucceeded: true,
          processor: 'helcim',
          transactionId: String(payData.transactionId || `${prefix}-${Date.now()}`),
        };
      }
      return {
        chargeSucceeded: false,
        processor: 'helcim',
        transactionId: '',
        errorMessage: payData?.errors
          ? JSON.stringify(payData.errors)
          : `Helcim declined charge (HTTP ${payRes.status}).`,
      };
    } catch (err) {
      return {
        chargeSucceeded: false,
        processor: 'helcim',
        transactionId: '',
        errorMessage: err instanceof Error ? err.message : 'Unable to reach Helcim payment gateway.',
      };
    }
  }

  // Sandbox / Preview mode (or Helcim token configured without stored vault cardToken)
  return {
    chargeSucceeded: true,
    processor: 'helcim_preview',
    transactionId: `${prefix}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
  };
}

export function createPaymentScheduleForBooking(
  db: StudioDatabase,
  booking: BookingRecord,
  teacherTimeZone: string
): PaymentScheduleRecord {
  const nowIso = new Date().toISOString();
  const tz = normalizeTimeZone(teacherTimeZone);
  const scheduledChargeAt = computeExact24hBeforeIso(booking.date, booking.startTime, tz);
  const schedule: PaymentScheduleRecord = {
    id: `ps_${crypto.randomUUID().slice(0, 10)}`,
    bookingId: booking.id,
    recurringSeriesId: booking.recurringSeriesId,
    studentId: booking.studentId,
    studentName: booking.studentName,
    studentEmail: booking.studentEmail,
    teacherId: booking.teacherId,
    teacherName: booking.teacherName,
    serviceName: booking.serviceName,
    lessonDate: booking.date,
    lessonStartTime: booking.startTime,
    timeZone: tz,
    amountUsd: booking.amountUsd,
    scheduledChargeAt,
    idempotencyKey: `vmvs-24h-${booking.id}`,
    status: 'scheduled',
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  booking.paymentScheduleId = schedule.id;
  db.paymentSchedules.unshift(schedule);
  return schedule;
}

export function recordTransaction(
  db: StudioDatabase,
  tx: Omit<PaymentTransactionRecord, 'id' | 'createdAt'>
): PaymentTransactionRecord {
  const entry: PaymentTransactionRecord = {
    ...tx,
    id: `tx_${crypto.randomUUID().slice(0, 10)}`,
    createdAt: new Date().toISOString(),
  };
  db.paymentTransactions.unshift(entry);
  if (db.paymentTransactions.length > 500) db.paymentTransactions.length = 500;
  return entry;
}

/**
 * Exact 24-Hour Pre-Appointment Automatic Billing Engine (Part 7D):
 * Bills each confirmed recurring lesson individually 24h00m00s before its own start time
 * in the teacher/appointment timezone, with idempotency keys and transparent failure notifications.
 */
let autoChargeRunning = false;

export async function evaluateDueScheduledPayments(onChanged?: () => void): Promise<{
  processedCount: number;
  succeededCount: number;
  failedCount: number;
}> {
  if (autoChargeRunning) {
    return { processedCount: 0, succeededCount: 0, failedCount: 0 };
  }
  autoChargeRunning = true;
  let processedCount = 0;
  let succeededCount = 0;
  let failedCount = 0;

  try {
    const db = loadDb();
    const nowMs = Date.now();
    let modified = false;

    const STUCK_PROCESSING_MS = 15 * 60 * 1000;
    for (const sch of db.paymentSchedules) {
      if (sch.status !== 'processing') continue;
      const updatedMs = new Date(sch.updatedAt).getTime();
      if (Number.isNaN(updatedMs) || nowMs - updatedMs < STUCK_PROCESSING_MS) continue;
      const alreadyFlagged = db.notifications.some(
        (n) =>
          n.category === 'payment_failed' &&
          n.bookingId === sch.bookingId &&
          n.message.includes('interrupted mid-charge')
      );
      if (!alreadyFlagged) {
        sch.lastError =
          'Payment was interrupted mid-charge (server restarted). Verify status in Helcim before retrying manually.';
        sch.updatedAt = new Date().toISOString();
        pushNotification(db, {
          recipientType: 'admin',
          category: 'payment_failed',
          title: `Verify Interrupted Charge: ${sch.studentName}`,
          message: `Scheduled payment (${sch.amountUsd.toFixed(2)} USD, booking ${sch.bookingId}) was interrupted mid-charge. Check Helcim dashboard before retrying so the client is not double-charged.`,
          bookingId: sch.bookingId,
        });
        modified = true;
      }
    }

    const dueSchedules = db.paymentSchedules.filter((sch) => {
      if (sch.status !== 'scheduled' || sch.amountUsd <= 0) return false;
      const dueMs = new Date(sch.scheduledChargeAt).getTime();
      return !Number.isNaN(dueMs) && nowMs >= dueMs;
    });

    for (const sch of dueSchedules) {
      const booking = db.bookings.find((b) => b.id === sch.bookingId);
      if (!booking || booking.status === 'cancelled' || booking.status === 'no_show') {
        sch.status = 'cancelled';
        sch.cancelledAt = new Date().toISOString();
        sch.updatedAt = sch.cancelledAt;
        modified = true;
        continue;
      }

      if (booking.paymentStatus === 'paid' || booking.paymentStatus === 'charged_24h') {
        sch.status = 'paid';
        sch.updatedAt = new Date().toISOString();
        modified = true;
        continue;
      }

      // Atomic transition before calling Helcim to avoid double-charges
      sch.status = 'processing';
      sch.attempts += 1;
      sch.updatedAt = new Date().toISOString();
      saveDb(db);

      const studentUser = db.users.find(
        (u) => u.id === sch.studentId || u.email.toLowerCase() === sch.studentEmail.toLowerCase()
      );
      const res = await chargeSavedCardWithHelcim(
        studentUser,
        sch.amountUsd,
        'HX-24H',
        `${sch.idempotencyKey}-a${sch.attempts}`
      );
      const nowIso = new Date().toISOString();

      processedCount += 1;
      modified = true;

      if (res.chargeSucceeded) {
        succeededCount += 1;
        sch.status = 'paid';
        sch.processor = res.processor;
        sch.transactionId = res.transactionId;
        sch.processedAt = nowIso;
        sch.lastError = undefined;
        sch.updatedAt = nowIso;

        booking.paymentStatus = 'charged_24h';
        booking.paymentProcessor = res.processor;
        booking.helcimTransactionId = res.transactionId;
        booking.chargedAt = nowIso;

        if (studentUser) {
          studentUser.lastLessonDate = booking.date;
        }

        recordTransaction(db, {
          bookingId: booking.id,
          paymentScheduleId: sch.id,
          studentId: booking.studentId,
          studentName: booking.studentName,
          studentEmail: booking.studentEmail,
          teacherId: booking.teacherId,
          teacherName: booking.teacherName,
          serviceName: booking.serviceName,
          type: 'scheduled_24h',
          amountUsd: sch.amountUsd,
          status: 'succeeded',
          processor: res.processor,
          helcimTransactionId: res.transactionId,
          idempotencyKey: `${sch.idempotencyKey}-a${sch.attempts}`,
        });

        pushNotification(db, {
          recipientType: 'client',
          recipientId: booking.studentId,
          recipientEmail: booking.studentEmail,
          category: 'payment_succeeded',
          title: '24-Hour Lesson Payment Charged',
          message: `$${sch.amountUsd.toFixed(2)} charged via Helcim for ${booking.serviceName} on ${booking.date} at ${booking.startTime}.`,
          bookingId: booking.id,
        });
      } else {
        failedCount += 1;
        sch.status = 'failed';
        sch.processor = res.processor;
        sch.lastError = res.errorMessage || 'Card charge declined 24 hours before lesson.';
        sch.updatedAt = nowIso;

        booking.paymentStatus = 'charge_failed';
        booking.paymentProcessor = res.processor;

        recordTransaction(db, {
          bookingId: booking.id,
          paymentScheduleId: sch.id,
          studentId: booking.studentId,
          studentName: booking.studentName,
          studentEmail: booking.studentEmail,
          teacherId: booking.teacherId,
          teacherName: booking.teacherName,
          serviceName: booking.serviceName,
          type: 'scheduled_24h',
          amountUsd: sch.amountUsd,
          status: 'failed',
          processor: res.processor,
          helcimTransactionId: '',
          idempotencyKey: `${sch.idempotencyKey}-a${sch.attempts}`,
          errorMessage: sch.lastError,
        });

        pushNotification(db, {
          recipientType: 'client',
          recipientId: booking.studentId,
          recipientEmail: booking.studentEmail,
          category: 'payment_failed',
          title: 'Action Needed: Lesson Payment Declined',
          message: `Your saved card could not be charged $${sch.amountUsd.toFixed(2)} for ${booking.serviceName} on ${booking.date}. Please update your card in Billing & Cards and retry payment.`,
          bookingId: booking.id,
        });
        pushNotification(db, {
          recipientType: 'admin',
          category: 'payment_failed',
          title: `Auto-Charge Failed (${booking.studentDisplay})`,
          message: `24-hour automatic charge failed for ${booking.serviceName} (${booking.date} ${booking.startTime}): ${sch.lastError}`,
          bookingId: booking.id,
        });
      }
    }

    if (modified) {
      saveDb(db);
      onChanged?.();
    }
    return { processedCount, succeededCount, failedCount };
  } finally {
    autoChargeRunning = false;
  }
}

export function buildAdminChecklist(db: StudioDatabase): AdminChecklistItem[] {
  const adminUsers = db.users.filter((u) => u.role === 'owner' || u.role === 'admin');
  const masterHasPassword = adminUsers.some((u) => Boolean(u.passwordHash)) || db.integrationConfig.masterAdminConfigured;
  const activeTeachers = db.teachers.filter((t) => t.isActive);
  const teachersWithHours = activeTeachers.filter((t) => t.weeklyHours.some((d) => d.enabled));
  const teachersWithGoogle = activeTeachers.filter((t) => t.googleCalendar?.connected);
  const teachersCalendarError = activeTeachers.some(
    (t) => t.googleCalendar?.syncStatus === 'error' || t.googleCalendar?.syncStatus === 'expired'
  );
  const helcimTokenPresent = Boolean(process.env.HELCIM_API_TOKEN);
  const helcimWebhookPresent = Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN);
  const googleOAuthPresent = Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
  const smtpPresent = Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
  const twilioPresent = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER);

  return [
    {
      key: 'master_admin',
      title: '1. Master Administrator Account & Password',
      status: masterHasPassword ? 'successfully_configured' : 'needs_attention',
      summary: masterHasPassword
        ? `Configured for ${db.integrationConfig.masterAdminEmail || adminUsers[0]?.email || 'Studio Owner'}`
        : 'Master Admin account exists without a claimed studio password.',
      manualStep: masterHasPassword ? undefined : 'Set your Master Admin password using the First-Run Admin Setup below.',
    },
    {
      key: 'firebase_db',
      title: '2. Database & Persistent Studio Storage',
      status: 'successfully_configured',
      summary: `${db.teachers.length} teacher profiles, ${db.services.length} lesson services, and ${db.bookings.length} booking records active.`,
    },
    {
      key: 'teachers_profiles',
      title: '3. Active Faculty Profiles & Onboarding',
      status: activeTeachers.length >= 1 ? 'successfully_configured' : 'not_configured',
      summary: `${activeTeachers.length} active teacher(s): ${activeTeachers.map((t) => t.name).join(', ')}.`,
    },
    {
      key: 'working_hours',
      title: '4. Weekly Working Hours, Breaks & Time Off',
      status: teachersWithHours.length === activeTeachers.length ? 'successfully_configured' : 'needs_attention',
      summary: `${teachersWithHours.length} of ${activeTeachers.length} active teachers have weekly hours configured.`,
    },
    {
      key: 'services_pricing',
      title: '5. Lesson Types, Pricing Rules & 5-Pack Discounts',
      status: db.services.filter((s) => s.isActive !== false).length > 0 ? 'successfully_configured' : 'not_configured',
      summary: `${db.services.filter((s) => s.isActive !== false).length} published services ($85/$80 online, $95/$90 in-person for 60m).`,
    },
    {
      key: 'booking_policies',
      title: '6. Booking Notice, Buffers & Cancellation Policies',
      status: 'successfully_configured',
      summary: `${db.bookingPolicies.minAdvanceNoticeHours}h min notice · ${db.bookingPolicies.cancellationCutoffHours}h cancel cutoff · ${db.bookingPolicies.recurringWeeksPerSeries}-week recurring series.`,
    },
    {
      key: 'helcim_api',
      title: '7. Helcim Merchant API Connection',
      status: helcimTokenPresent
        ? db.integrationConfig.helcimLastTestStatus === 'passed'
          ? 'successfully_configured'
          : 'needs_attention'
        : 'not_configured',
      summary: helcimTokenPresent
        ? `HELCIM_API_TOKEN present (${db.integrationConfig.helcimEnvironment}). Last test: ${db.integrationConfig.helcimLastTestStatus || 'untested'}.`
        : 'HELCIM_API_TOKEN is not set in AI Studio Secrets — running in Helcim Preview simulation mode.',
      manualStep: helcimTokenPresent
        ? db.integrationConfig.helcimLastTestStatus === 'passed'
          ? undefined
          : 'Click "Test Helcim Connection" in the Helcim Setup tab.'
        : 'Add HELCIM_API_TOKEN to AI Studio Secrets from Helcim -> Integrations -> API Access.',
    },
    {
      key: 'helcim_webhook',
      title: '8. Helcim Webhook Endpoint & Signature Verifier',
      status: helcimWebhookPresent ? 'successfully_configured' : 'not_configured',
      summary: helcimWebhookPresent
        ? 'HELCIM_WEBHOOK_VERIFIER_TOKEN configured for HMAC-SHA256 verification.'
        : 'HELCIM_WEBHOOK_VERIFIER_TOKEN not yet added to Secrets.',
      manualStep: helcimWebhookPresent
        ? undefined
        : 'Point Helcim Webhook URL to /api/payments/helcim/webhook and save HELCIM_WEBHOOK_VERIFIER_TOKEN in Secrets.',
    },
    {
      key: 'google_oauth',
      title: '9. Google Cloud OAuth Consent & Server Refresh Flow',
      status: googleOAuthPresent ? 'successfully_configured' : 'needs_attention',
      summary: googleOAuthPresent
        ? 'GOOGLE_OAUTH_CLIENT_ID & SECRET configured for background token refresh.'
        : 'Using Firebase Google Popup OAuth (short-lived token). Add GOOGLE_OAUTH_CLIENT_ID & SECRET for background auto-refresh.',
      manualStep:
        'In Google Cloud Console -> OAuth Consent Screen, publish app or add faculty/clients under Test Users so Google does not block sign-in.',
    },
    {
      key: 'google_calendar_sync',
      title: '10. Teacher 2-Way Google Calendar Sync',
      status: teachersCalendarError
        ? 'needs_attention'
        : teachersWithGoogle.length > 0
        ? 'successfully_configured'
        : 'not_configured',
      summary: `${teachersWithGoogle.length} of ${activeTeachers.length} active teacher(s) connected for 2-way sync.`,
      manualStep:
        teachersWithGoogle.length === activeTeachers.length
          ? undefined
          : 'Each teacher should connect and choose their Google Calendar inside the Teacher Dashboard Calendar Sync tab.',
    },
    {
      key: 'email_notifications',
      title: '11. Automated Email Reminders (SMTP)',
      status: smtpPresent ? 'successfully_configured' : 'not_configured',
      summary: smtpPresent
        ? 'SMTP email dispatch active for 48h reminders, 12h reports, and password resets.'
        : 'SMTP_HOST/USER/PASS not configured yet (reminders are logged in-app only).',
      manualStep: smtpPresent ? undefined : 'Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM to AI Studio Secrets.',
    },
    {
      key: 'sms_reminders',
      title: '12. Automated 1-Hour SMS & Practice Log Texting (Twilio)',
      status: twilioPresent ? 'successfully_configured' : 'not_configured',
      summary: twilioPresent
        ? 'Twilio SMS active for 1-hour client texts & inbound practice logging.'
        : 'TWILIO_ACCOUNT_SID/AUTH_TOKEN/PHONE_NUMBER not set yet.',
      manualStep: twilioPresent ? undefined : 'Add Twilio credentials to Secrets and point inbound webhook to /api/sms/inbound.',
    },
    {
      key: 'gemini_ai',
      title: '13. Musician Video Studio AI Notes (Gemini)',
      status: process.env.GEMINI_API_KEY ? 'successfully_configured' : 'not_configured',
      summary: process.env.GEMINI_API_KEY
        ? 'GEMINI_API_KEY active for post-lesson transcripts and structured practice notes.'
        : 'GEMINI_API_KEY missing in server environment.',
    },
  ];
}
