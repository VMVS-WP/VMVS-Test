import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import nodemailer from 'nodemailer';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AuthUser,
  BlockedTimeSlot,
  BookingRecord,
  ForumPost,
  GameProgress,
  LessonArchive,
  PortalAccessStatus,
  PracticeLogEntry,
  PrepaidLessonCredit,
  ReminderLog,
  SavedPaymentMethod,
  ServiceItem,
  StudentAddress,
  StudentNote,
  TeacherProfile,
  TeacherRemark,
  ToolboxVideoSubmission,
  WhiteboardSnapshot,
} from './src/types.ts';
import {
  formatShortName,
  getLevelForStars,
  hashPassword,
  loadDb,
  saveDb,
  verifyPassword,
} from './server/store.ts';

dotenv.config();

const PORT = 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOOLBOX_CLIP_PRICE_USD = 15;
const TOOLBOX_VIDEO_DIR = path.resolve(process.cwd(), 'data', 'toolbox-videos');
const STUDIO_SMS_DISPLAY_NUMBER = process.env.STUDIO_PRACTICE_SMS_NUMBER || '(484) 474-0883';

interface SessionTokenPayload {
  uid: string;
  exp: number;
}

interface PendingCheckout {
  checkoutToken: string;
  secretToken?: string;
  bookingDraft: {
    serviceId: string;
    teacherId: string;
    studentName: string;
    studentEmail: string;
    studentPhone: string;
    password?: string;
    address?: StudentAddress;
    format: 'in-person' | 'online';
    date: string;
    startTime: string;
    extraSlots?: { date: string; startTime: string }[];
    useCreditId?: string;
    notes: string;
    bookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly';
    unitRateUsd: number;
  };
  amountUsd: number;
  createdAt: number;
}

const pendingCheckouts = new Map<string, PendingCheckout>();

interface PendingToolboxCheckout {
  checkoutToken: string;
  draft: {
    studentId?: string;
    studentName: string;
    studentEmail: string;
    exerciseTitle: string;
    repertoireOrFocus: string;
    studentNotes: string;
    videoDataBase64?: string;
    videoMimeType?: string;
    externalVideoUrl?: string;
    durationSeconds?: number;
  };
  createdAt: number;
}

const pendingToolboxCheckouts = new Map<string, PendingToolboxCheckout>();

const FAMOUS_SINGER_QUOTES: { text: string; author: string }[] = [
  {
    text: "Just don't give up trying to do what you really want to do. Where there is love and inspiration, I don't think you can go wrong.",
    author: 'Ella Fitzgerald',
  },
  {
    text: 'I decided long ago never to walk in anyone’s shadow; your voice was meant to be heard—keep singing and keep dreaming.',
    author: 'Whitney Houston',
  },
  {
    text: 'If you are not afraid to work for your art, every note you sing brings your dream closer to life.',
    author: 'Luciano Pavarotti',
  },
  {
    text: 'Music is a world within itself, with a language we all understand. Keep showing up for your gift.',
    author: 'Stevie Wonder',
  },
];

function getMondayWeekKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  if (Number.isNaN(dt.getTime())) return dateStr;
  const daysSinceMonday = (dt.getDay() + 6) % 7;
  dt.setDate(dt.getDate() - daysSinceMonday);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function getLessonTimestampMs(dateStr: string, timeStr: string): number {
  return new Date(`${dateStr}T${timeStr}:00`).getTime();
}

function computeUnitRateUsd(
  service: ServiceItem,
  format: 'in-person' | 'online',
  bookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly'
): number {
  if (service.priceUsd === 0) return 0;
  const getsDiscount = bookingType === 'recurring_weekly' || bookingType === 'pack_5';
  if (format === 'in-person') {
    if (getsDiscount) {
      return (
        service.inPersonRecurringPriceUsd ??
        (service.recurringPriceUsd ? service.recurringPriceUsd + 10 : service.priceUsd + 10)
      );
    }
    return service.inPersonPriceUsd ?? service.priceUsd + 10;
  }
  return getsDiscount ? service.recurringPriceUsd ?? service.priceUsd : service.priceUsd;
}

function computeStudentPortalAccess(user: AuthUser): PortalAccessStatus {
  if (user.role === 'teacher' || user.role === 'owner') {
    return { locked: false, hasRecurringActive: true };
  }
  const db = loadDb();
  const storedUser = db.users.find((u) => u.id === user.id);
  const myBookings = db.bookings.filter(
    (b) =>
      b.status !== 'cancelled' &&
      (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
  );
  const hasRecurringActive = myBookings.some(
    (b) => b.bookingType === 'recurring_weekly' || b.bookingType === 'pack_5'
  );
  const hasPrepaidCredits = Boolean(storedUser?.prepaidCredits?.some((c) => c.remainingCount > 0));

  const nowMs = Date.now();
  const sixMonthsMs = 183 * 24 * 60 * 60 * 1000;
  let latestLessonMs = storedUser?.lastLessonDate ? new Date(storedUser.lastLessonDate).getTime() : 0;
  let latestLessonDateStr = storedUser?.lastLessonDate;

  for (const bk of myBookings) {
    const ms = getLessonTimestampMs(bk.date, bk.startTime);
    if (!Number.isNaN(ms) && ms > latestLessonMs) {
      latestLessonMs = ms;
      latestLessonDateStr = bk.date;
    }
  }

  const hasRecentOrUpcomingLesson =
    (latestLessonMs > 0 && nowMs - latestLessonMs <= sixMonthsMs) || hasPrepaidCredits;

  if (hasRecurringActive || hasRecentOrUpcomingLesson) {
    return {
      locked: false,
      hasRecurringActive,
      lastLessonDate: latestLessonDateStr,
    };
  }

  const quoteIdx = Math.abs(user.id.charCodeAt(user.id.length - 1) || 0) % FAMOUS_SINGER_QUOTES.length;
  return {
    locked: true,
    hasRecurringActive: false,
    lastLessonDate: latestLessonDateStr,
    reason:
      'Your student portal is paused because you have not had a lesson in the last 6 months (or no recurring weekly slot is active yet). Standalone subscriptions are coming soon—book a lesson to reactivate full portal access immediately!',
    quote: FAMOUS_SINGER_QUOTES[quoteIdx],
  };
}

function signSessionToken(uid: string): string {
  const payload: SessionTokenPayload = {
    uid,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySessionToken(token: string): SessionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function toAuthUser(userId: string): AuthUser | null {
  const db = loadDb();
  const u = db.users.find((item) => item.id === userId);
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastInitial: u.lastName ? u.lastName.charAt(0).toUpperCase() : '',
    displayName: formatShortName(u.firstName, u.lastName),
    role: u.role,
    teacherId: u.teacherId,
    phone: u.phone,
    address: u.address,
    savedPaymentMethod: u.savedPaymentMethod
      ? {
          id: u.savedPaymentMethod.id,
          brand: u.savedPaymentMethod.brand,
          last4: u.savedPaymentMethod.last4,
          expMonth: u.savedPaymentMethod.expMonth,
          expYear: u.savedPaymentMethod.expYear,
          cardholderName: u.savedPaymentMethod.cardholderName,
          billingAddress: u.savedPaymentMethod.billingAddress,
          savedAt: u.savedPaymentMethod.savedAt,
        }
      : undefined,
    prepaidCredits: u.prepaidCredits?.filter((c) => c.remainingCount > 0),
    hasCompletedTour: Boolean(u.hasCompletedTour),
  };
}

function getUserFromRequest(req: express.Request): AuthUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  const verified = verifySessionToken(token);
  if (!verified) return null;
  return toAuthUser(verified.uid);
}

function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function minutesToTime(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function parseIcalEvents(icsText: string): BlockedTimeSlot[] {
  const slots: BlockedTimeSlot[] = [];
  const blocks = icsText.split('BEGIN:VEVENT').slice(1);
  for (const block of blocks) {
    const endIdx = block.indexOf('END:VEVENT');
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const dtStartMatch = body.match(/DTSTART(?:;[^:]*)?:(\d{8}T\d{6}Z?)/);
    const dtEndMatch = body.match(/DTEND(?:;[^:]*)?:(\d{8}T\d{6}Z?)/);
    const summaryMatch = body.match(/SUMMARY:([^\r\n]+)/);
    if (!dtStartMatch || !dtEndMatch) continue;

    const parseIcsDate = (raw: string): Date => {
      const y = Number(raw.slice(0, 4));
      const mo = Number(raw.slice(4, 6)) - 1;
      const d = Number(raw.slice(6, 8));
      const h = Number(raw.slice(9, 11));
      const mi = Number(raw.slice(11, 13));
      const s = Number(raw.slice(13, 15));
      if (raw.endsWith('Z')) {
        return new Date(Date.UTC(y, mo, d, h, mi, s));
      }
      return new Date(y, mo, d, h, mi, s);
    };

    const start = parseIcsDate(dtStartMatch[1]);
    const end = parseIcsDate(dtEndMatch[1]);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;

    const dateStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    const startTime = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
    const endTime = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;

    slots.push({
      id: `ical_${crypto.createHash('md5').update(dtStartMatch[1] + dtEndMatch[1]).digest('hex').slice(0, 10)}`,
      date: dateStr,
      startTime,
      endTime,
      reason: summaryMatch?.[1]?.trim() || 'Google Calendar Busy',
      source: 'ical',
    });
  }
  return slots;
}

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return host.endsWith('google.com') || host.endsWith('googleusercontent.com') || host.endsWith('icloud.com') || host.endsWith('outlook.live.com');
  } catch {
    return false;
  }
}

function computeAvailableSlots(teacher: TeacherProfile, dateStr: string, durationMinutes: number): string[] {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3) return [];
  const targetDate = new Date(parts[0], parts[1] - 1, parts[2]);
  if (Number.isNaN(targetDate.getTime())) return [];

  const dayOfWeek = targetDate.getDay();
  const dayRule = teacher.weeklyHours.find((d) => d.dayIndex === dayOfWeek);
  if (!dayRule || !dayRule.enabled) return [];

  const startMin = timeToMinutes(dayRule.startTime);
  const endMin = timeToMinutes(dayRule.endTime);
  const db = loadDb();

  const existingBookings = db.bookings.filter(
    (b) =>
      b.teacherId === teacher.id &&
      b.date === dateStr &&
      b.status !== 'cancelled' &&
      b.paymentStatus !== 'pending'
  );
  const blocked = teacher.blockedSlots.filter((s) => s.date === dateStr);

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentMins = now.getHours() * 60 + now.getMinutes();

  const slots: string[] = [];
  for (let cursor = startMin; cursor + durationMinutes <= endMin; cursor += 30) {
    if (dateStr === todayStr && cursor <= currentMins + 30) {
      continue;
    }
    const candidateEnd = cursor + durationMinutes;
    const overlapsBooking = existingBookings.some((b) => {
      const bStart = timeToMinutes(b.startTime);
      const bEnd = timeToMinutes(b.endTime);
      return cursor < bEnd && candidateEnd > bStart;
    });
    const overlapsBlocked = blocked.some((blk) => {
      const blkStart = timeToMinutes(blk.startTime);
      const blkEnd = timeToMinutes(blk.endTime);
      return cursor < blkEnd && candidateEnd > blkStart;
    });
    if (!overlapsBooking && !overlapsBlocked) {
      slots.push(minutesToTime(cursor));
    }
  }
  return slots;
}

function sanitizeTeacherPublic(t: TeacherProfile) {
  const db = loadDb();
  const teacherUser = db.users.find((u) => u.teacherId === t.id);
  return {
    id: t.id,
    name: t.name,
    shortName: t.shortName,
    title: t.title,
    credentials: t.credentials,
    specialties: t.specialties,
    bio: t.bio,
    imageUrl: t.imageUrl,
    weeklyHours: t.weeklyHours,
    googleConnectedEmail: t.googleConnectedEmail ? 'Connected' : '',
    passwordClaimed: Boolean(teacherUser?.passwordHash),
    teachesInPerson: t.teachesInPerson !== false,
    phone: t.phone || '',
    isActive: t.isActive,
  };
}

async function sendSmtpReminderEmail(params: {
  to: string;
  subject: string;
  html: string;
}): Promise<boolean> {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) return false;

  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT || '587'),
    secure: Number(process.env.SMTP_PORT || '587') === 465,
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || user,
    to: params.to,
    subject: params.subject,
    html: params.html,
  });
  return true;
}

const roomClients = new Map<string, Set<{ ws: WebSocket; displayName: string; role: string }>>();
const globalWsClients = new Set<WebSocket>();

function broadcastGlobal(event: Record<string, unknown>) {
  const payload = JSON.stringify(event);
  for (const client of globalWsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

function normalizePhoneDigits(raw?: string): string {
  if (!raw) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('1')) {
    return digits.slice(1);
  }
  return digits;
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseInboundPracticeSms(body: string): {
  minutesPracticed: number;
  focusSummary: string;
  questionsForTeacher: string;
} {
  const clean = body.trim().slice(0, 1200);
  let minutesPracticed = 0;

  const hrMatch = clean.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|hr)\b/i);
  const minMatch = clean.match(/(\d+)\s*(?:minutes?|mins?|min|m)\b/i) || clean.match(/\bpracticed?\s+(\d{1,3})\b/i);

  if (hrMatch) {
    minutesPracticed = Math.round(parseFloat(hrMatch[1]) * 60);
  }
  if (minMatch) {
    const mins = parseInt(minMatch[1], 10);
    if (!Number.isNaN(mins)) {
      minutesPracticed = hrMatch ? minutesPracticed + mins : mins;
    }
  }
  minutesPracticed = Math.max(0, Math.min(360, minutesPracticed));

  let questionsForTeacher = '';
  let focusSummary = clean;

  const qMarkerMatch = clean.match(/(?:questions?|q)\s*[:\-]\s*(.+)$/is);
  if (qMarkerMatch) {
    questionsForTeacher = qMarkerMatch[1].trim();
    focusSummary = clean.slice(0, qMarkerMatch.index).trim() || 'Practice logged via SMS';
  } else if (clean.includes('?')) {
    const sentences = clean.split(/(?<=[.!?])\s+/);
    const qSentences = sentences.filter((s) => s.includes('?'));
    const otherSentences = sentences.filter((s) => !s.includes('?'));
    questionsForTeacher = qSentences.join(' ').trim();
    focusSummary = otherSentences.join(' ').trim() || (minutesPracticed > 0 ? `${minutesPracticed} min practice` : 'Lesson question sent via SMS');
  }

  return { minutesPracticed, focusSummary, questionsForTeacher };
}

async function sendTwilioSms(toPhone: string, body: string): Promise<boolean> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const auth = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.TWILIO_PHONE_NUMBER;
  const digits = normalizePhoneDigits(toPhone);
  if (!sid || !auth || !from || digits.length < 10) return false;

  const formattedTo = toPhone.trim().startsWith('+') ? toPhone.trim() : `+1${digits}`;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${auth}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      To: formattedTo,
      From: from,
      Body: body,
    }),
  });
  return res.ok;
}

function getInPersonAddressInstruction(teacher: TeacherProfile): string {
  const firstName = teacher.id === 'alize' ? 'Alize' : teacher.name.split(' ')[0] || teacher.name;
  const phonePart = teacher.phone ? ` at ${teacher.phone}` : '';
  return `Since this is an in-person lesson, please text ${firstName}${phonePart} for the address if you do not already have it.`;
}

async function dispatchTeacherReminder(
  booking: BookingRecord,
  windowLabel: '24 hours' | '1 hour' | '10 minutes' | 'Manual test'
) {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === booking.teacherId);
  if (!teacher) return;

  const targetEmail = teacher.googleConnectedEmail || teacher.calendarEmail;
  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const studioLink = `${appUrl}/#studio/${booking.roomId}`;

  const subject = `Vocal Mastery Lesson Reminder (${windowLabel}): ${booking.studentDisplay} at ${booking.startTime}`;
  const html = `
    <div style="font-family: Georgia, serif; color: #18181B; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #E6E1D8;">
      <h2 style="margin: 0 0 12px; color: #09090B;">Upcoming Vocal Mastery Lesson (${windowLabel})</h2>
      <p style="font-family: sans-serif; line-height: 1.6;">
        Hello ${escapeHtmlText(teacher.name)},<br/><br/>
        You have a confirmed <strong>${escapeHtmlText(booking.serviceName)}</strong> with <strong>${escapeHtmlText(booking.studentDisplay)}</strong> on
        <strong>${escapeHtmlText(booking.date)}</strong> from <strong>${escapeHtmlText(booking.startTime)}</strong> to <strong>${escapeHtmlText(booking.endTime)}</strong> (${escapeHtmlText(booking.format)}).
      </p>
      <p style="font-family: sans-serif; margin: 20px 0;">
        <a href="${studioLink}" style="background: #97ECFA; color: #09090B; font-weight: bold; padding: 12px 20px; text-decoration: none; display: inline-block;">
          Enter Musician Video Studio
        </a>
      </p>
      <p style="font-family: sans-serif; font-size: 13px; color: #57534E;">
        Direct Room Link: ${studioLink}
      </p>
    </div>
  `;

  let channel: ReminderLog['channel'] = 'in_app_queue';
  try {
    const sentSmtp = await sendSmtpReminderEmail({ to: targetEmail, subject, html });
    if (sentSmtp) channel = 'smtp';
  } catch (err) {
    console.error('SMTP reminder failed, queuing in-app/Gmail dispatch:', err);
  }

  const logEntry: ReminderLog = {
    id: `rem_${crypto.randomUUID().slice(0, 8)}`,
    bookingId: booking.id,
    teacherId: teacher.id,
    teacherEmail: targetEmail,
    studentDisplay: booking.studentDisplay,
    lessonDateTime: `${booking.date} ${booking.startTime}`,
    windowLabel,
    channel,
    recipientType: 'teacher',
    recipientContact: targetEmail,
    studioLink,
    sentAt: new Date().toISOString(),
  };

  db.reminderLogs.unshift(logEntry);
  if (db.reminderLogs.length > 150) db.reminderLogs.length = 150;
  saveDb(db);

  broadcastGlobal({
    type: 'reminder:dispatched',
    reminder: logEntry,
    emailPayload: { to: targetEmail, subject, html },
  });
}

async function dispatchTeacher12hPracticeReport(booking: BookingRecord) {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === booking.teacherId);
  if (!teacher) return;

  const targetEmail = teacher.googleConnectedEmail || teacher.calendarEmail;
  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const studioLink = `${appUrl}/#studio/${booking.roomId}`;
  const sevenDaysAgoMs = Date.now() - 7 * 24 * 60 * 60 * 1000;

  const matchingLogs = db.practiceLogs.filter((entry) => {
    const belongsToStudent =
      (booking.studentId && entry.studentId === booking.studentId) ||
      entry.studentEmail.toLowerCase() === booking.studentEmail.toLowerCase();
    if (!belongsToStudent) return false;
    if (entry.includedInReportBookingId && entry.includedInReportBookingId !== booking.id) return false;
    return new Date(entry.practicedAt).getTime() >= sevenDaysAgoMs;
  });

  const totalMinutes = matchingLogs.reduce((sum, l) => sum + (l.minutesPracticed || 0), 0);
  const questionsList = matchingLogs.filter((l) => Boolean(l.questionsForTeacher?.trim()));

  for (const l of matchingLogs) {
    l.includedInReportBookingId = booking.id;
  }

  const logsHtml =
    matchingLogs.length === 0
      ? '<p style="font-family: sans-serif; color: #52525B;">No practice minutes or questions were logged yet since the prior session.</p>'
      : `<ul style="font-family: sans-serif; line-height: 1.6; padding-left: 18px;">${matchingLogs
          .map(
            (l) =>
              `<li><strong>${l.minutesPracticed} min</strong> (${l.source === 'sms' ? 'Text/SMS' : 'Student Portal'} · ${new Date(
                l.practicedAt
              ).toLocaleDateString()}): ${escapeHtmlText(l.focusSummary)}${
                l.questionsForTeacher
                  ? `<br/><em>Question for lesson:</em> "${escapeHtmlText(l.questionsForTeacher)}"`
                  : ''
              }</li>`
          )
          .join('')}</ul>`;

  const subject = `12-Hour Practice & Questions Report: ${booking.studentDisplay} (${booking.date} ${booking.startTime})`;
  const html = `
    <div style="font-family: Georgia, serif; color: #18181B; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #E6E1D8;">
      <h2 style="margin: 0 0 8px; color: #09090B;">12-Hour Pre-Lesson Student Practice Report</h2>
      <p style="font-family: sans-serif; line-height: 1.6;">
        Hello ${escapeHtmlText(teacher.name)},<br/><br/>
        Your upcoming <strong>${escapeHtmlText(booking.serviceName)}</strong> with <strong>${escapeHtmlText(
    booking.studentDisplay
  )}</strong> is in 12 hours (${escapeHtmlText(booking.date)} at ${escapeHtmlText(booking.startTime)}).
      </p>
      <p style="font-family: sans-serif; background: #F4F4F5; padding: 12px; font-weight: bold;">
        Total Logged Practice: ${totalMinutes} minutes across ${matchingLogs.length} session(s) · Questions Logged: ${
    questionsList.length
  }
      </p>
      ${logsHtml}
      <p style="font-family: sans-serif; margin-top: 18px;">
        <a href="${studioLink}" style="background: #97ECFA; color: #09090B; font-weight: bold; padding: 10px 18px; text-decoration: none; display: inline-block;">
          Open Musician Video Studio
        </a>
      </p>
    </div>
  `;

  let channel: ReminderLog['channel'] = 'in_app_queue';
  try {
    const sentSmtp = await sendSmtpReminderEmail({ to: targetEmail, subject, html });
    if (sentSmtp) channel = 'smtp';
  } catch (err) {
    console.error('SMTP 12h practice report warning:', err);
  }

  const previewSummary =
    questionsList.length > 0
      ? `${totalMinutes} min practiced · Questions: ${questionsList.map((q) => q.questionsForTeacher).join(' | ')}`
      : `${totalMinutes} min practiced across ${matchingLogs.length} log(s) · No questions logged.`;

  const logEntry: ReminderLog = {
    id: `rem_${crypto.randomUUID().slice(0, 8)}`,
    bookingId: booking.id,
    teacherId: teacher.id,
    teacherEmail: targetEmail,
    studentDisplay: booking.studentDisplay,
    lessonDateTime: `${booking.date} ${booking.startTime}`,
    windowLabel: '12 hours (Practice Report)',
    channel,
    recipientType: 'teacher',
    recipientContact: targetEmail,
    messagePreview: previewSummary.slice(0, 260),
    studioLink,
    sentAt: new Date().toISOString(),
  };

  db.reminderLogs.unshift(logEntry);
  if (db.reminderLogs.length > 150) db.reminderLogs.length = 150;
  saveDb(db);

  broadcastGlobal({
    type: 'reminder:dispatched',
    reminder: logEntry,
    emailPayload: { to: targetEmail, subject, html },
  });
}

async function dispatchStudent48hEmailReminder(booking: BookingRecord) {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === booking.teacherId);
  if (!teacher) return;

  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const studioLink = `${appUrl}/#studio/${booking.roomId}`;
  const portalLink = `${appUrl}/#portal`;
  const isInPerson = booking.format === 'in-person';
  const addressLine = getInPersonAddressInstruction(teacher);

  const subject = `Reminder: Your ${booking.serviceName} with ${teacher.name} is in 48 Hours (${booking.date} at ${booking.startTime})`;
  const html = `
    <div style="font-family: Georgia, serif; color: #18181B; max-width: 580px; margin: 0 auto; padding: 24px; border: 1px solid #E6E1D8;">
      <h2 style="margin: 0 0 12px; color: #09090B;">Your Vocal Mastery Lesson Is Coming Up in 48 Hours</h2>
      <p style="font-family: sans-serif; line-height: 1.6;">
        Hello ${escapeHtmlText(booking.studentName)},<br/><br/>
        This is a friendly 48-hour reminder that your <strong>${escapeHtmlText(booking.serviceName)}</strong> with
        <strong>${escapeHtmlText(teacher.name)}</strong> is scheduled for <strong>${escapeHtmlText(booking.date)}</strong> at
        <strong>${escapeHtmlText(booking.startTime)}</strong> (${escapeHtmlText(booking.format)}).
      </p>
      ${
        isInPerson
          ? `<p style="font-family: sans-serif; line-height: 1.6; background: #F4F4F5; padding: 12px; border-left: 3px solid #97ECFA;"><strong>In-Person Lesson Note:</strong> ${escapeHtmlText(
              addressLine
            )}</p>
             <p style="font-family: sans-serif; margin: 18px 0;"><a href="${portalLink}" style="background: #97ECFA; color: #09090B; font-weight: bold; padding: 11px 18px; text-decoration: none; display: inline-block;">Open Student Portal (Log Practice &amp; Questions)</a></p>`
          : `<p style="font-family: sans-serif; margin: 18px 0;">
               <a href="${studioLink}" style="background: #97ECFA; color: #09090B; font-weight: bold; padding: 12px 20px; text-decoration: none; display: inline-block;">
                 Enter Student Portal Video Chat Room
               </a>
             </p>
             <p style="font-family: sans-serif; font-size: 13px; color: #57534E;">
               Portal &amp; Video Chat Link: ${studioLink}
             </p>`
      }
      <p style="font-family: sans-serif; font-size: 13px; color: #52525B;">
        Tip: Log your practice minutes or lesson questions inside your Student Portal (or text them to ${STUDIO_SMS_DISPLAY_NUMBER}) at least 12 hours before class so your teacher receives your practice report!
      </p>
    </div>
  `;

  let channel: ReminderLog['channel'] = 'in_app_queue';
  try {
    const sentSmtp = await sendSmtpReminderEmail({ to: booking.studentEmail, subject, html });
    if (sentSmtp) channel = 'smtp';
  } catch (err) {
    console.error('SMTP 48h student email warning:', err);
  }

  const logEntry: ReminderLog = {
    id: `rem_${crypto.randomUUID().slice(0, 8)}`,
    bookingId: booking.id,
    teacherId: teacher.id,
    teacherEmail: booking.studentEmail,
    studentDisplay: booking.studentDisplay,
    lessonDateTime: `${booking.date} ${booking.startTime}`,
    windowLabel: '48 hours (Student Email)',
    channel,
    recipientType: 'student',
    recipientContact: booking.studentEmail,
    messagePreview: isInPerson ? addressLine : `Video Room Link: ${studioLink}`,
    studioLink: isInPerson ? portalLink : studioLink,
    sentAt: new Date().toISOString(),
  };

  db.reminderLogs.unshift(logEntry);
  if (db.reminderLogs.length > 150) db.reminderLogs.length = 150;
  saveDb(db);

  broadcastGlobal({
    type: 'reminder:dispatched',
    reminder: logEntry,
    emailPayload: { to: booking.studentEmail, subject, html },
  });
}

async function dispatchStudent1hSmsReminder(booking: BookingRecord) {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === booking.teacherId);
  if (!teacher) return;

  const studentUser = db.users.find(
    (u) => u.id === booking.studentId || u.email.toLowerCase() === booking.studentEmail.toLowerCase()
  );
  const studentPhone = booking.studentPhone || studentUser?.phone || '';
  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const studioLink = `${appUrl}/#studio/${booking.roomId}`;
  const portalLink = `${appUrl}/#portal`;
  const isInPerson = booking.format === 'in-person';

  const smsBody = isInPerson
    ? `Vocal Mastery Voice Studio: Reminder that your in-person ${booking.serviceName} with ${teacher.name} starts in 1 hour (${booking.startTime}). ${getInPersonAddressInstruction(
        teacher
      )} Portal: ${portalLink}`
    : `Vocal Mastery Voice Studio: Your online ${booking.serviceName} with ${teacher.name} starts in 1 hour (${booking.startTime}). Enter your Portal Video Chat Room here: ${studioLink}`;

  let channel: ReminderLog['channel'] = 'in_app_queue';
  if (studentPhone) {
    try {
      const sentTwilio = await sendTwilioSms(studentPhone, smsBody);
      if (sentTwilio) channel = 'twilio_sms';
    } catch (err) {
      console.error('Twilio 1h SMS warning:', err);
    }
  }

  const logEntry: ReminderLog = {
    id: `rem_${crypto.randomUUID().slice(0, 8)}`,
    bookingId: booking.id,
    teacherId: teacher.id,
    teacherEmail: studentPhone || booking.studentEmail,
    studentDisplay: booking.studentDisplay,
    lessonDateTime: `${booking.date} ${booking.startTime}`,
    windowLabel: '1 hour (Student SMS)',
    channel,
    recipientType: 'student',
    recipientContact: studentPhone || 'No cell phone on file',
    messagePreview: smsBody,
    studioLink: isInPerson ? portalLink : studioLink,
    sentAt: new Date().toISOString(),
  };

  db.reminderLogs.unshift(logEntry);
  if (db.reminderLogs.length > 150) db.reminderLogs.length = 150;
  saveDb(db);

  broadcastGlobal({ type: 'reminder:dispatched', reminder: logEntry });
}

async function checkUpcomingReminders() {
  const db = loadDb();
  const nowMs = Date.now();
  let modified = false;

  for (const booking of db.bookings) {
    if (booking.status === 'cancelled' || booking.paymentStatus === 'pending') continue;
    const lessonStart = new Date(`${booking.date}T${booking.startTime}:00`);
    const diffMins = (lessonStart.getTime() - nowMs) / (1000 * 60);
    if (Number.isNaN(diffMins) || diffMins < -5) continue;

    if (!booking.remindersSent.studentEmail48h && diffMins <= 48 * 60 && diffMins > 60) {
      booking.remindersSent.studentEmail48h = true;
      modified = true;
      await dispatchStudent48hEmailReminder(booking);
    }
    if (!booking.remindersSent.h24 && diffMins <= 24 * 60 && diffMins > 60) {
      booking.remindersSent.h24 = true;
      modified = true;
      await dispatchTeacherReminder(booking, '24 hours');
    }
    if (!booking.remindersSent.h12PracticeReport && diffMins <= 12 * 60 && diffMins > 0) {
      booking.remindersSent.h12PracticeReport = true;
      modified = true;
      await dispatchTeacher12hPracticeReport(booking);
    }
    if (!booking.remindersSent.h1 && diffMins <= 60 && diffMins > 10) {
      booking.remindersSent.h1 = true;
      modified = true;
      await dispatchTeacherReminder(booking, '1 hour');
    }
    if (!booking.remindersSent.studentSms1h && diffMins <= 60 && diffMins >= 0) {
      booking.remindersSent.studentSms1h = true;
      modified = true;
      await dispatchStudent1hSmsReminder(booking);
    }
    if (!booking.remindersSent.m10 && diffMins <= 10 && diffMins >= 0) {
      booking.remindersSent.m10 = true;
      modified = true;
      await dispatchTeacherReminder(booking, '10 minutes');
    }
  }

  if (modified) saveDb(db);
}

async function chargeSavedCardWithHelcim(
  studentUser: { savedPaymentMethod?: SavedPaymentMethod } | undefined,
  totalUsd: number,
  prefix: string
): Promise<{
  chargeSucceeded: boolean;
  processor: BookingRecord['paymentProcessor'];
  transactionId: string;
}> {
  const helcimToken = process.env.HELCIM_API_TOKEN;
  const cardToken = studentUser?.savedPaymentMethod?.helcimCardToken;
  if (helcimToken && cardToken) {
    try {
      const payRes = await fetch('https://api.helcim.com/v2/payment/purchase', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-token': helcimToken,
        },
        body: JSON.stringify({
          amount: totalUsd,
          currency: 'USD',
          ipAddress: '127.0.0.1',
          customerCode: studentUser?.savedPaymentMethod?.helcimCustomerCode,
          cardData: { cardToken },
        }),
      });
      const payData = (await payRes.json()) as { transactionId?: string | number; status?: string };
      if (payRes.ok && (payData.status === 'APPROVED' || payData.transactionId)) {
        return {
          chargeSucceeded: true,
          processor: 'helcim',
          transactionId: String(payData.transactionId || `${prefix}-${Date.now()}`),
        };
      }
      return { chargeSucceeded: false, processor: 'helcim', transactionId: '' };
    } catch {
      return { chargeSucceeded: false, processor: 'helcim', transactionId: '' };
    }
  }
  return {
    chargeSucceeded: true,
    processor: 'helcim_preview',
    transactionId: `${prefix}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
  };
}

/**
 * Automatic 24-hour Helcim credit-card charging with Monday–Sunday week batching:
 * Charges each saved card 24h before the lesson UNLESS the same student has another
 * active lesson later in the same Monday–Sunday week — in which case all uncharged
 * recurring lessons for that week are charged together at the 24h mark of the week's LAST lesson.
 */
async function evaluateWeeklyAutoCharges(): Promise<{ chargedBatches: number; chargedCount: number }> {
  const db = loadDb();
  const nowMs = Date.now();
  let modified = false;
  let chargedBatches = 0;
  let chargedCount = 0;

  const activeUncharged = db.bookings.filter(
    (b) =>
      b.status !== 'cancelled' &&
      b.status !== 'no_show' &&
      b.paymentStatus === 'card_on_file_scheduled' &&
      b.amountUsd > 0
  );

  // Group by studentKey + Monday-Sunday weekKey
  const groups = new Map<string, BookingRecord[]>();
  for (const bk of activeUncharged) {
    const studentKey = bk.studentId || bk.studentEmail.toLowerCase();
    const weekKey = bk.batchedWeekKey || getMondayWeekKey(bk.date);
    bk.batchedWeekKey = weekKey;
    const mapKey = `${studentKey}::${weekKey}`;
    const list = groups.get(mapKey) || [];
    list.push(bk);
    groups.set(mapKey, list);
  }

  for (const [mapKey, batchBookings] of groups.entries()) {
    const [studentKey, weekKey] = mapKey.split('::');

    // Consider ALL non-cancelled lessons (recurring or a la carte) for this client in this Mon–Sun week
    const allClientWeekLessons = db.bookings.filter(
      (b) =>
        b.status !== 'cancelled' &&
        b.status !== 'no_show' &&
        (b.studentId || b.studentEmail.toLowerCase()) === studentKey &&
        getMondayWeekKey(b.date) === weekKey
    );

    let lastLessonStartMs = 0;
    for (const item of allClientWeekLessons) {
      const startMs = getLessonTimestampMs(item.date, item.startTime);
      if (!Number.isNaN(startMs) && startMs > lastLessonStartMs) {
        lastLessonStartMs = startMs;
      }
    }
    if (lastLessonStartMs === 0) continue;

    // Trigger automatic batch charge at 24 hours prior to the LAST scheduled lesson of the Mon–Sun week
    const triggerAtMs = lastLessonStartMs - 24 * 60 * 60 * 1000;
    if (nowMs < triggerAtMs) continue;

    const studentUser = db.users.find(
      (u) => u.id === studentKey || u.email.toLowerCase() === studentKey
    );
    const totalUsd = batchBookings.reduce((sum, b) => sum + b.amountUsd, 0);
    const { chargeSucceeded, processor, transactionId } = await chargeSavedCardWithHelcim(
      studentUser,
      totalUsd,
      `HX-AUTO-${batchBookings.length}X`
    );

    const batchIds = batchBookings.map((b) => b.id);
    const chargedAt = new Date().toISOString();
    for (const bk of batchBookings) {
      bk.paymentStatus = chargeSucceeded ? 'charged_24h' : 'charge_failed';
      bk.paymentProcessor = processor;
      if (transactionId) bk.helcimTransactionId = transactionId;
      bk.chargedBatchBookingIds = batchIds;
      bk.chargedAt = chargedAt;
    }

    if (studentUser && chargeSucceeded) {
      const latestDate = batchBookings.reduce((maxD, b) => (b.date > maxD ? b.date : maxD), batchBookings[0].date);
      studentUser.lastLessonDate = latestDate;
    }

    modified = true;
    if (chargeSucceeded) {
      chargedBatches += 1;
      chargedCount += batchBookings.length;
    }
  }

  if (modified) {
    saveDb(db);
    broadcastGlobal({ type: 'billing:auto-charged', chargedBatches, chargedCount });
  }
  return { chargedBatches, chargedCount };
}

function getOrCreateLessonArchive(roomId: string): LessonArchive {
  const db = loadDb();
  let archive = db.lessonArchives.find((a) => a.roomId === roomId);
  if (archive) return archive;
  const booking = db.bookings.find((b) => b.roomId === roomId);
  archive = {
    roomId,
    bookingId: booking?.id,
    date: booking?.date || new Date().toISOString().slice(0, 10),
    serviceName: booking?.serviceName || 'Vocal Mastery Live Studio Session',
    teacherName: booking?.teacherName || 'Alize Francheska Rozsnyai',
    studentId: booking?.studentId,
    studentEmail: booking?.studentEmail,
    studentDisplay: booking?.studentDisplay || 'Vocalist Student',
    studentNotes: '',
    teacherRemarks: [],
    aiTranscript: '',
    aiStructuredNotes: '',
    whiteboards: [],
    updatedAt: new Date().toISOString(),
  };
  db.lessonArchives.unshift(archive);
  saveDb(db);
  return archive;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '45mb' }));
  app.use(express.urlencoded({ extended: false }));

  // --- Public Studio Data ---
  app.get('/api/studio/public', (_req, res) => {
    const db = loadDb();
    res.json({
      teachers: db.teachers.filter((t) => t.isActive).map(sanitizeTeacherPublic),
      services: db.services,
      helcimConfigured: Boolean(process.env.HELCIM_API_TOKEN),
      reviews: [
        {
          id: 'rev_google_1',
          author: 'O Mills',
          role: 'Verified Google Review · West Philadelphia',
          quote:
            'Alize is an awesome teacher! She is very patient and can accommodate any skill level in singing, I already feel more confident after just a few lessons!',
          rating: 5,
          dateLabel: 'May 5, 2026',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlvT2twSllqQlVTRlEyUm5WM1RXTTVlbkp1TFdOSGRFRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CAIQACodChtycF9oOkpJYjBUSFQ2RnV3TWM5enJuLWNHdEE%7C%7C',
        },
        {
          id: 'rev_google_2',
          author: 'Jean Q',
          role: 'Verified Google Review · Studio Parent',
          quote:
            "Great lesson! My daughter loves her teacher. Most patient and passionate voice teacher we've ever met!",
          rating: 5,
          dateLabel: 'Sep 19, 2025',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlvT25wc01FdFNNRXQ1V1RCQ00wZEtWbVpXWkMxRkxVRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CAIQACodChtycF9oOnpsMEtSMEt5WTBCM0dKVmZWZC1FLUE%7C%7C',
        },
        {
          id: 'rev_google_3',
          author: 'Rickie Miglin',
          role: 'Verified Google Review · Musical Theatre Vocalist',
          quote:
            'I have been taking voice lessons with Alize for the past 6 months, and she has been an incredible coach. I have heard significant improvement in my voice in a relatively short period of time. Alize tailors the goals of the lessons for each student, and my goals have to do with developing my musical theater vocal style. Alize draws from a significant body of education and expertise, and is able to explain the mechanics of the voice so effectively. She also emphasizes healthy, sustainable vocal techniques. As a teacher, she is very warm and compassionate, providing both positive feedback in addition to constructive feedback and areas for growth. Alize herself has a beautiful sound, she is immensely talented, versatile, and accomplished in her vocal career, which is evidenced by her resume. If you are looking for a vocal coach, look no further!',
          rating: 5,
          dateLabel: 'Jun 14, 2025',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChdDSUhNMG9nS0VJU2FwWlhzbUkzNndBRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEISapZXsmI36wAE%7C%7C',
        },
        {
          id: 'rev_google_4',
          author: 'Yanni “Yanni The Star”',
          role: 'Verified Google Review · Recording Artist',
          quote:
            'Alize is an excellent teacher! She’s very passionate and patient about her teaching! Thank you so much!',
          rating: 5,
          dateLabel: 'Jun 12, 2025',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlvT2xSUGJWWlZlRXN4WkRaVGVGUkZORlJ2Y3preFUwRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CAIQACodChtycF9oOlRPbVZVeEsxZDZTeFRFNFRvczkxU0E%7C%7C',
        },
        {
          id: 'rev_google_5',
          author: 'Petra Stanev',
          role: 'Verified Google Review · West Philadelphia',
          quote:
            'Alize is a phenomenal teacher: kind, dedicated and above all, knowledgeable. She skillfully guides the development of proper technique and puts a tremendous amount of consideration into repertoire choices and vocal development. She empathizes with her students and is available for additional coaching in a pinch. I trust her completely and can not possibly say enough good things about her as a teacher and a person.',
          rating: 5,
          dateLabel: 'Dec 30, 2024',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChdDSUhNMG9nS0VJQ0FnSUNmLWQ2SHd3RRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICf-d6HwwE%7C%7C',
        },
        {
          id: 'rev_google_6',
          author: 'Jeff Siegel',
          role: 'Verified Google Review · Vocalist & Songwriter',
          quote:
            "I've taken voice lessons with Alize for about five years, and she has helped me not only greatly improve my singing but also become a more courageous and comfortable performer and a more thoughtful songwriter. She is a wonderful teacher who always knows what to pull out of her bag of tricks for the issue that appears during the lesson. She has the right balance of encouragement and toughness, always pushing you to become better than you imagined you could be. And, I couldn’t imagine a better voice teacher and would encourage anyone of any age to study with her.",
          rating: 5,
          dateLabel: 'Dec 28, 2024',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChdDSUhNMG9nS0VJQ0FnSUNmNXNXSXRRRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICf5sWItQE%7C%7C',
        },
        {
          id: 'rev_google_7',
          author: 'M. S.',
          role: 'Verified Google Review · Studio Parent',
          quote:
            'Alize taught my daughter beginning at age 8 for the last 5 years. Alize was able to convey her knowlege in a way that a young student could understand. Alize also engaged with my daughter on a personal level to find out what her interests were so that she could select pieces to work on that were of interest to her. My daughter had no musical background when she began and now sings beautifully (in my non biased mother’s opinion :) ) My daughter joined her school’s choir at a new school this year - something I don’t think she would have considered without having studied with Alize. On another note, Alize herself is an amazing and accomplished performer. I have always thought my daughter is so fortunate that someone as talented as Alize takes the time to teach others.',
          rating: 5,
          dateLabel: 'Dec 28, 2024',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChZDSUhNMG9nS0VJQ0FnSUNmcHJLY0hREAE!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICfprKcHQ%7C%7C',
        },
        {
          id: 'rev_google_8',
          author: 'Kristin Witbeck Lee',
          role: 'Verified Google Review · Educator & Performer',
          quote:
            "Alize is a phenomenal vocal instructor! I've had several teachers over the years and some singing experience, mostly in order to teach drama in original productions. I also had an issue with voice weakness recently. Alize was able to instantly identify areas that needed help, and she opened up my voice to an amazing degree. Her obvious care, kindness and professionalism made working with her a delightful (if very challenging!) experience. When I was tapped at the last minute for a local production, she coached me intensively and I received excellent feedback for the performance. I'm so grateful to Alize and can't wait to work with her more!",
          rating: 5,
          dateLabel: 'Dec 27, 2024',
          googleUrl:
            'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChZDSUhNMG9nS0VJQ0FnSUNmeXVxcmJnEAE!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICfyuqrbg%7C%7C',
        },
      ],
    });
  });

  // --- Dynamic Availability Slots ---
  app.get('/api/availability', (req, res) => {
    const teacherId = String(req.query.teacherId || '');
    const date = String(req.query.date || '');
    const duration = Math.max(15, Math.min(120, Number(req.query.duration || 60)));
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found' });
      return;
    }
    const slots = computeAvailableSlots(teacher, date, duration);
    res.json({ teacherId, date, duration, slots });
  });

  // --- Outbound iCal Feed per Teacher (for 2-way Google Calendar subscription) ---
  app.get('/api/calendar/feed/:teacherId.ics', (req, res) => {
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === req.params.teacherId);
    if (!teacher) {
      res.status(404).send('Teacher calendar not found');
      return;
    }

    const bookings = db.bookings.filter((b) => b.teacherId === teacher.id && b.status !== 'cancelled');
    const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
    const formatIcsStamp = (dateStr: string, timeStr: string) =>
      `${dateStr.replace(/-/g, '')}T${timeStr.replace(':', '')}00`;

    const events = bookings
      .map((b) => {
        const link = `${appUrl}/#studio/${b.roomId}`;
        return [
          'BEGIN:VEVENT',
          `UID:${b.id}@vocalmasteryvoicestudio.com`,
          `DTSTAMP:${new Date(b.createdAt).toISOString().replace(/[-:]/g, '').split('.')[0]}Z`,
          `DTSTART:${formatIcsStamp(b.date, b.startTime)}`,
          `DTEND:${formatIcsStamp(b.date, b.endTime)}`,
          `SUMMARY:${b.serviceName} - ${b.studentDisplay}`,
          `DESCRIPTION:Format: ${b.format}\\nVideo Studio: ${link}`,
          `LOCATION:${b.format === 'in-person' ? '600 Block S. Conestoga St., Philadelphia, PA 19143' : link}`,
          'END:VEVENT',
        ].join('\r\n');
      })
      .join('\r\n');

    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Vocal Mastery Voice Studio//Scheduling//EN',
      `X-WR-CALNAME:Vocal Mastery - ${teacher.name}`,
      events,
      'END:VCALENDAR',
    ].join('\r\n');

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.send(ics);
  });

  // --- Authentication (Students + Teachers + Google OAuth Sign-In) ---
  app.post('/api/auth/register', (req, res) => {
    const { email, password, firstName, lastName, phone, address } = req.body || {};
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof firstName !== 'string' ||
      typeof lastName !== 'string'
    ) {
      res.status(400).json({ error: 'All fields are required.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }
    const db = loadDb();
    if (db.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
    const cleanAddress =
      address && typeof address === 'object' && address.street
        ? {
            street: String(address.street || '').trim(),
            city: String(address.city || '').trim(),
            state: String(address.state || '').trim(),
            postalCode: String(address.postalCode || '').trim(),
          }
        : undefined;
    const newUser = {
      id,
      email: cleanEmail,
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      role: 'student' as const,
      phone: typeof phone === 'string' && phone.trim() ? phone.trim() : undefined,
      address: cleanAddress,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    db.users.push(newUser);

    // Link any previous guest bookings matching this email
    for (const b of db.bookings) {
      if (b.studentEmail.toLowerCase() === cleanEmail && !b.studentId) {
        b.studentId = id;
      }
    }

    // Initialize game progress
    db.gameProgress.push({
      userId: id,
      displayName: formatShortName(newUser.firstName, newUser.lastName),
      stars: 0,
      level: 1,
      levelTitle: 'Breath & Pitch Apprentice',
      earTrainingCorrect: 0,
      earTrainingAttempts: 0,
      pianoIntervalCorrect: 0,
      pianoIntervalAttempts: 0,
      vocalPitchMatches: 0,
      scalesCompleted: 0,
      arpeggiosCompleted: 0,
      streak: 0,
      bestStreak: 0,
      updatedAt: new Date().toISOString(),
    });

    saveDb(db);
    const authUser = toAuthUser(id);
    const token = signSessionToken(id);
    res.json({ token, user: authUser });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const db = loadDb();
    const user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (!user.passwordHash) {
      res.status(409).json({
        error: 'This faculty account has not set a studio password yet. Use "Claim Faculty Password" below or sign in with Google.',
        needsClaim: true,
        teacherId: user.teacherId,
      });
      return;
    }
    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    const token = signSessionToken(user.id);
    res.json({ token, user: toAuthUser(user.id) });
  });

  // First-run faculty password claim (only works once when passwordHash is unset)
  app.post('/api/auth/claim-teacher', (req, res) => {
    const { teacherId, password } = req.body || {};
    if (typeof teacherId !== 'string' || typeof password !== 'string' || password.length < 6) {
      res.status(400).json({ error: 'Select a faculty profile and enter a password of at least 6 characters.' });
      return;
    }
    const db = loadDb();
    const user = db.users.find((u) => u.teacherId === teacherId);
    if (!user) {
      res.status(404).json({ error: 'Teacher account not found.' });
      return;
    }
    if (user.passwordHash) {
      res.status(409).json({ error: 'Faculty password has already been claimed. Please sign in normally.' });
      return;
    }
    user.passwordHash = hashPassword(password);
    saveDb(db);
    const token = signSessionToken(user.id);
    res.json({ token, user: toAuthUser(user.id) });
  });

  // Verify Google OAuth access token via Google userinfo API and issue app session
  app.post('/api/auth/google', async (req, res) => {
    const { googleAccessToken, targetTeacherId } = req.body || {};
    if (typeof googleAccessToken !== 'string' || !googleAccessToken) {
      res.status(400).json({ error: 'Missing Google access token.' });
      return;
    }
    try {
      const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${googleAccessToken}` },
      });
      if (!infoRes.ok) {
        res.status(401).json({ error: 'Unable to verify Google account.' });
        return;
      }
      const profile = (await infoRes.json()) as {
        email?: string;
        email_verified?: boolean;
        given_name?: string;
        family_name?: string;
        name?: string;
      };
      if (!profile.email || !profile.email_verified) {
        res.status(401).json({ error: 'Google account email must be verified.' });
        return;
      }
      const cleanEmail = profile.email.toLowerCase();
      const db = loadDb();

      // Match existing user or teacher email
      let user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
      if (!user && targetTeacherId) {
        const teacher = db.teachers.find((t) => t.id === targetTeacherId);
        if (teacher) {
          teacher.googleConnectedEmail = profile.email;
          teacher.calendarEmail = profile.email;
          user = db.users.find((u) => u.teacherId === teacher.id);
          saveDb(db);
        }
      }
      if (!user) {
        // Check if this matches studio owner email
        const isStudioOwner =
          cleanEmail === 'alizesoprano@gmail.com' || cleanEmail === 'vocalmasteryvoicestudio@gmail.com';
        if (isStudioOwner) {
          user = db.users.find((u) => u.teacherId === 'alize');
          if (user) {
            const teacher = db.teachers.find((t) => t.id === 'alize');
            if (teacher) {
              teacher.googleConnectedEmail = profile.email;
              saveDb(db);
            }
          }
        }
      }
      if (!user) {
        const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
        const firstName = profile.given_name || profile.name?.split(' ')[0] || 'Student';
        const lastName = profile.family_name || profile.name?.split(' ').slice(1).join(' ') || '';
        user = {
          id,
          email: cleanEmail,
          firstName,
          lastName,
          role: 'student',
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);
        db.gameProgress.push({
          userId: id,
          displayName: formatShortName(firstName, lastName),
          stars: 0,
          level: 1,
          levelTitle: 'Breath & Pitch Apprentice',
          earTrainingCorrect: 0,
          earTrainingAttempts: 0,
          pianoIntervalCorrect: 0,
          pianoIntervalAttempts: 0,
          vocalPitchMatches: 0,
          scalesCompleted: 0,
          arpeggiosCompleted: 0,
          streak: 0,
          bestStreak: 0,
          updatedAt: new Date().toISOString(),
        });
        saveDb(db);
      }
      const token = signSessionToken(user.id);
      res.json({ token, user: toAuthUser(user.id), googleEmail: profile.email });
    } catch (err) {
      console.error('Google auth verification failed:', err);
      res.status(500).json({ error: 'Google verification failed.' });
    }
  });

  app.get('/api/auth/me', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    res.json({ user });
  });

  // --- Booking + Helcim Payment Integration (À La Carte vs 5-Pack Upfront vs Weekly Recurring) ---
  app.post('/api/payments/helcim/initialize', async (req, res) => {
    const {
      serviceId,
      teacherId,
      studentName,
      studentEmail,
      studentPhone,
      password,
      address,
      format,
      date,
      startTime,
      extraSlots,
      useCreditId,
      notes,
      bookingType,
      isRecurring,
    } = req.body || {};

    let resolvedBookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly' =
      bookingType === 'recurring_weekly' || isRecurring
        ? 'recurring_weekly'
        : bookingType === 'pack_5'
        ? 'pack_5'
        : 'a_la_carte';

    if (!serviceId || !teacherId || !studentName || !studentEmail || !date || !startTime) {
      res.status(400).json({ error: 'Please complete all required booking details.' });
      return;
    }

    const cleanEmail = String(studentEmail).trim().toLowerCase();
    const db = loadDb();
    const service = db.services.find((s) => s.id === serviceId);
    const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
    if (!service || !teacher) {
      res.status(404).json({ error: 'Selected service or teacher was not found.' });
      return;
    }

    if (service.priceUsd === 0) {
      resolvedBookingType = 'a_la_carte';
    }

    // Consultations for brand-new studio students are always with Alize online
    if (service.id === 'consult-15' && teacher.id !== 'alize') {
      res.status(400).json({
        error: '15-minute new-student consultations are always with Founder Alize Francheska Rozsnyai.',
      });
      return;
    }

    // Alan does not teach in-person
    const requestedFormat: 'in-person' | 'online' =
      service.format === 'online' ? 'online' : format === 'in-person' ? 'in-person' : 'online';
    if (requestedFormat === 'in-person' && teacher.teachesInPerson === false) {
      res.status(400).json({
        error: `${teacher.name} teaches online studio sessions exclusively. Please choose Online Musician Studio.`,
      });
      return;
    }

    const available = computeAvailableSlots(teacher, String(date), service.durationMinutes);
    if (!available.includes(String(startTime))) {
      res.status(409).json({ error: 'That time slot is no longer available. Please select another slot.' });
      return;
    }

    const loggedUser = getUserFromRequest(req);

    // Case 1: Redeeming a prepaid 5-pack credit at $0.00 due
    if (typeof useCreditId === 'string' && useCreditId) {
      if (!loggedUser) {
        res.status(401).json({ error: 'Sign in to redeem your prepaid 5-lesson pack credit.' });
        return;
      }
      const storedUser = db.users.find((u) => u.id === loggedUser.id);
      const credit = storedUser?.prepaidCredits?.find(
        (c) =>
          c.id === useCreditId &&
          c.remainingCount > 0 &&
          c.serviceId === service.id &&
          c.format === requestedFormat
      );
      if (!credit) {
        res.status(400).json({
          error: 'No matching prepaid credit was found for this lesson length and format.',
        });
        return;
      }
      const unitRateUsd = computeUnitRateUsd(service, requestedFormat, 'pack_5');
      const checkoutToken = `credit_${crypto.randomUUID()}`;
      pendingCheckouts.set(checkoutToken, {
        checkoutToken,
        bookingDraft: {
          serviceId,
          teacherId,
          studentName: String(studentName).trim(),
          studentEmail: cleanEmail,
          studentPhone: String(studentPhone || '').trim(),
          format: requestedFormat,
          date: String(date),
          startTime: String(startTime),
          useCreditId,
          notes: String(notes || '').slice(0, 500),
          bookingType: 'pack_5',
          unitRateUsd,
        },
        amountUsd: 0,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'credit_redemption',
        checkoutToken,
        amountUsd: 0,
        unitRateUsd,
        bookingType: 'pack_5',
      });
      return;
    }

    if (service.requiresCardOnFile && !String(studentPhone || '').trim()) {
      res.status(400).json({
        error: 'Please enter a mobile phone number along with your card on file for the 15-minute consultation.',
      });
      return;
    }

    if (resolvedBookingType === 'recurring_weekly') {
      const cleanPhone = String(studentPhone || '').trim();
      const addr = address as Partial<StudentAddress> | undefined;
      if (
        !cleanPhone ||
        !addr?.street?.trim() ||
        !addr?.city?.trim() ||
        !addr?.state?.trim() ||
        !addr?.postalCode?.trim()
      ) {
        res.status(400).json({
          error: 'Weekly recurring registration requires your full name, email, phone number, and street address.',
        });
        return;
      }
      const existingUser = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
      if (!existingUser && !loggedUser && (typeof password !== 'string' || password.length < 6)) {
        res.status(400).json({
          error: 'Please choose a password (at least 6 characters) to register your weekly recurring student account.',
        });
        return;
      }
    }

    if (resolvedBookingType === 'pack_5') {
      const existingUser = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
      if (!existingUser && !loggedUser && (typeof password !== 'string' || password.length < 6)) {
        res.status(400).json({
          error: 'Please choose a password (at least 6 characters) so any unscheduled 5-pack credits save to your Student Portal.',
        });
        return;
      }
    }

    // Validate up to 4 optional extra slots for a 5-lesson pack
    const cleanExtraSlots: { date: string; startTime: string }[] = [];
    if (resolvedBookingType === 'pack_5' && Array.isArray(extraSlots)) {
      const seenKeys = new Set<string>([`${date}::${startTime}`]);
      for (const item of extraSlots.slice(0, 4)) {
        if (!item || typeof item.date !== 'string' || typeof item.startTime !== 'string') continue;
        const k = `${item.date}::${item.startTime}`;
        if (seenKeys.has(k)) continue;
        const openForSlot = computeAvailableSlots(teacher, item.date, service.durationMinutes);
        if (!openForSlot.includes(item.startTime)) {
          res.status(409).json({
            error: `Selected pack slot ${item.date} at ${item.startTime} is no longer available.`,
          });
          return;
        }
        seenKeys.add(k);
        cleanExtraSlots.push({ date: item.date, startTime: item.startTime });
      }
    }

    const unitRateUsd = computeUnitRateUsd(service, requestedFormat, resolvedBookingType);
    const amountUsd = resolvedBookingType === 'pack_5' ? unitRateUsd * 5 : unitRateUsd;
    const requiresCardVerify = resolvedBookingType === 'recurring_weekly' || Boolean(service.requiresCardOnFile);

    const bookingDraft: PendingCheckout['bookingDraft'] = {
      serviceId,
      teacherId,
      studentName: String(studentName).trim(),
      studentEmail: cleanEmail,
      studentPhone: String(studentPhone || '').trim(),
      password: typeof password === 'string' && password.length >= 6 ? password : undefined,
      address: address
        ? {
            street: String(address.street || '').trim(),
            city: String(address.city || '').trim(),
            state: String(address.state || '').trim(),
            postalCode: String(address.postalCode || '').trim(),
          }
        : undefined,
      format: requestedFormat,
      date: String(date),
      startTime: String(startTime),
      extraSlots: cleanExtraSlots,
      notes: String(notes || '').slice(0, 500),
      bookingType: resolvedBookingType,
      unitRateUsd,
    };

    // Only skip Helcim if neither upfront payment nor mandatory card-on-file applies
    if (amountUsd === 0 && !requiresCardVerify) {
      const checkoutToken = `free_${crypto.randomUUID()}`;
      pendingCheckouts.set(checkoutToken, {
        checkoutToken,
        bookingDraft,
        amountUsd: 0,
        createdAt: Date.now(),
      });
      res.json({ mode: 'complimentary', checkoutToken, amountUsd: 0, unitRateUsd: 0, bookingType: 'a_la_carte' });
      return;
    }

    const helcimToken = process.env.HELCIM_API_TOKEN;
    if (!helcimToken) {
      const checkoutToken = `preview_${crypto.randomUUID()}`;
      pendingCheckouts.set(checkoutToken, {
        checkoutToken,
        bookingDraft,
        amountUsd,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'helcim_preview',
        checkoutToken,
        amountUsd,
        unitRateUsd,
        extraSlotsCount: cleanExtraSlots.length,
        bookingType: resolvedBookingType,
        requiresCardOnFile: requiresCardVerify,
        noShowFeeUsd: service.noShowFeeUsd || 0,
        message: 'HELCIM_API_TOKEN is not configured in Secrets yet; Helcim sandbox card checkout/vault is ready.',
      });
      return;
    }

    try {
      // Recurring weekly students & 15-min consultations verify & save card on file ($0 immediate charge)
      // A la carte single lessons & 5-lesson upfront packs purchase immediately via Helcim.
      const helcimRes = await fetch('https://api.helcim.com/v2/helcim-pay/initialize', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-token': helcimToken,
        },
        body: JSON.stringify({
          paymentType: requiresCardVerify ? 'verify' : 'purchase',
          amount: requiresCardVerify ? 0 : amountUsd,
          currency: 'USD',
          paymentMethod: 'cc',
          confirmationScreen: false,
          hasConvenienceFee: 0,
        }),
      });
      const helcimData = (await helcimRes.json()) as { checkoutToken?: string; secretToken?: string; errors?: unknown };
      if (!helcimRes.ok || !helcimData.checkoutToken) {
        res.status(502).json({ error: 'Helcim checkout initialization failed. Verify HELCIM_API_TOKEN in Secrets.' });
        return;
      }

      pendingCheckouts.set(helcimData.checkoutToken, {
        checkoutToken: helcimData.checkoutToken,
        secretToken: helcimData.secretToken,
        bookingDraft,
        amountUsd,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'helcim_live',
        checkoutToken: helcimData.checkoutToken,
        amountUsd,
        unitRateUsd,
        extraSlotsCount: cleanExtraSlots.length,
        bookingType: resolvedBookingType,
        requiresCardOnFile: requiresCardVerify,
        noShowFeeUsd: service.noShowFeeUsd || 0,
      });
    } catch (err) {
      console.error('Helcim initialize error:', err);
      res.status(500).json({ error: 'Unable to reach Helcim payment gateway.' });
    }
  });

  app.post('/api/payments/helcim/confirm', async (req, res) => {
    const { checkoutToken, helcimResponse, savedCardInput } = req.body || {};
    if (typeof checkoutToken !== 'string' || !pendingCheckouts.has(checkoutToken)) {
      res.status(400).json({ error: 'Checkout session expired or invalid.' });
      return;
    }
    const pending = pendingCheckouts.get(checkoutToken)!;
    const db = loadDb();
    const service = db.services.find((s) => s.id === pending.bookingDraft.serviceId);
    const teacher = db.teachers.find((t) => t.id === pending.bookingDraft.teacherId);
    if (!service || !teacher) {
      res.status(404).json({ error: 'Service or teacher missing.' });
      return;
    }

    // Re-verify primary slot is still open
    const available = computeAvailableSlots(teacher, pending.bookingDraft.date, service.durationMinutes);
    if (!available.includes(pending.bookingDraft.startTime)) {
      res.status(409).json({ error: 'Selected slot was just booked by someone else.' });
      return;
    }

    const isCreditRedemption = Boolean(pending.bookingDraft.useCreditId);
    const isRecurring = pending.bookingDraft.bookingType === 'recurring_weekly';
    const isPack5 = pending.bookingDraft.bookingType === 'pack_5' && !isCreditRedemption;
    const requiresCardVerify = isRecurring || Boolean(service.requiresCardOnFile);

    let processor: BookingRecord['paymentProcessor'] = 'none';
    let paymentStatus: BookingRecord['paymentStatus'] = 'complimentary';
    let transactionId: string | undefined;
    let savedPaymentMethod: SavedPaymentMethod | undefined;

    if (isCreditRedemption) {
      processor = 'helcim';
      paymentStatus = 'paid';
      transactionId = `PACK-CREDIT-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    } else if (pending.amountUsd > 0 || requiresCardVerify) {
      if (checkoutToken.startsWith('preview_') && !process.env.HELCIM_API_TOKEN) {
        processor = 'helcim_preview';
        if (requiresCardVerify) {
          paymentStatus = 'card_on_file_scheduled';
          const last4Clean = String(savedCardInput?.last4 || '4242').replace(/\D/g, '').slice(-4).padStart(4, '4');
          savedPaymentMethod = {
            id: `pm_${crypto.randomUUID().slice(0, 8)}`,
            brand: String(savedCardInput?.brand || 'Visa').slice(0, 24),
            last4: last4Clean,
            expMonth: String(savedCardInput?.expMonth || '09').slice(0, 2),
            expYear: String(savedCardInput?.expYear || '2029').slice(0, 4),
            cardholderName: String(savedCardInput?.cardholderName || pending.bookingDraft.studentName).slice(0, 80),
            helcimCardToken: `hx_vault_${crypto.randomUUID().slice(0, 12)}`,
            billingAddress: pending.bookingDraft.address || {
              street: '',
              city: '',
              state: '',
              postalCode: '',
            },
            savedAt: new Date().toISOString(),
          };
        } else {
          paymentStatus = 'paid';
          transactionId = `HX-PREVIEW-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        }
      } else {
        // Verify Helcim live response
        const data = helcimResponse?.data || helcimResponse;
        if (!data || (data.status !== 'APPROVED' && helcimResponse?.status !== 'APPROVED')) {
          res.status(402).json({ error: 'Helcim payment or card verification was not approved.' });
          return;
        }
        processor = 'helcim';
        if (requiresCardVerify) {
          paymentStatus = 'card_on_file_scheduled';
          savedPaymentMethod = {
            id: `pm_${crypto.randomUUID().slice(0, 8)}`,
            brand: String(data.cardType || 'Card').slice(0, 24),
            last4: String(data.cardNumber || '0000').slice(-4),
            expMonth: String(data.cardExpiry || '1229').slice(0, 2),
            expYear: `20${String(data.cardExpiry || '1229').slice(2, 4)}`,
            cardholderName: pending.bookingDraft.studentName,
            helcimCustomerCode: data.customerCode ? String(data.customerCode) : undefined,
            helcimCardToken: data.cardToken ? String(data.cardToken) : undefined,
            billingAddress: pending.bookingDraft.address || {
              street: '',
              city: '',
              state: '',
              postalCode: '',
            },
            savedAt: new Date().toISOString(),
          };
        } else {
          paymentStatus = 'paid';
          transactionId = String(data.transactionId || data.cardTransactionId || `HX-${Date.now()}`);
        }
      }
    }

    const nameParts = pending.bookingDraft.studentName.split(' ');
    const first = nameParts[0] || 'Student';
    const last = nameParts.slice(1).join(' ');
    let linkedStudent = db.users.find((u) => u.email.toLowerCase() === pending.bookingDraft.studentEmail);

    // Register or update student profile whenever card-on-file OR 5-lesson pack applies
    let issuedToken: string | undefined;
    let issuedUser: AuthUser | undefined;
    if (requiresCardVerify || isPack5) {
      if (!linkedStudent) {
        const newId = `usr_${crypto.randomUUID().slice(0, 10)}`;
        linkedStudent = {
          id: newId,
          email: pending.bookingDraft.studentEmail,
          firstName: first,
          lastName: last,
          role: 'student',
          phone: pending.bookingDraft.studentPhone,
          address: pending.bookingDraft.address,
          savedPaymentMethod,
          prepaidCredits: [],
          lastLessonDate: pending.bookingDraft.date,
          passwordHash: pending.bookingDraft.password ? hashPassword(pending.bookingDraft.password) : undefined,
          createdAt: new Date().toISOString(),
        };
        db.users.push(linkedStudent);
        db.gameProgress.push({
          userId: newId,
          displayName: formatShortName(first, last),
          stars: 0,
          level: 1,
          levelTitle: 'Breath & Pitch Apprentice',
          earTrainingCorrect: 0,
          earTrainingAttempts: 0,
          pianoIntervalCorrect: 0,
          pianoIntervalAttempts: 0,
          vocalPitchMatches: 0,
          scalesCompleted: 0,
          arpeggiosCompleted: 0,
          streak: 0,
          bestStreak: 0,
          updatedAt: new Date().toISOString(),
        });
      } else {
        if (pending.bookingDraft.studentPhone) linkedStudent.phone = pending.bookingDraft.studentPhone;
        if (pending.bookingDraft.address) linkedStudent.address = pending.bookingDraft.address;
        if (savedPaymentMethod) linkedStudent.savedPaymentMethod = savedPaymentMethod;
        linkedStudent.lastLessonDate = pending.bookingDraft.date;
        if (!linkedStudent.passwordHash && pending.bookingDraft.password) {
          linkedStudent.passwordHash = hashPassword(pending.bookingDraft.password);
        }
      }
      issuedToken = signSessionToken(linkedStudent.id);
    } else if (linkedStudent) {
      linkedStudent.lastLessonDate = pending.bookingDraft.date;
      if (pending.bookingDraft.studentPhone) linkedStudent.phone = pending.bookingDraft.studentPhone;
    }

    if (isCreditRedemption && linkedStudent) {
      const credit = linkedStudent.prepaidCredits?.find((c) => c.id === pending.bookingDraft.useCreditId);
      if (!credit || credit.remainingCount <= 0) {
        res.status(400).json({ error: 'Selected prepaid lesson credit is no longer available.' });
        return;
      }
      credit.remainingCount -= 1;
      linkedStudent.prepaidCredits = linkedStudent.prepaidCredits?.filter((c) => c.remainingCount > 0);
      issuedToken = signSessionToken(linkedStudent.id);
    }

    const recurringSeriesId = isRecurring ? `rec_${crypto.randomUUID().slice(0, 8)}` : undefined;
    const packId = isPack5 ? `pack_${crypto.randomUUID().slice(0, 8)}` : undefined;
    const createdBookings: BookingRecord[] = [];
    const [baseY, baseM, baseD] = pending.bookingDraft.date.split('-').map(Number);

    // Determine exact slots to reserve right now
    const slotsToCreate: { date: string; startTime: string }[] = [
      { date: pending.bookingDraft.date, startTime: pending.bookingDraft.startTime },
    ];

    if (isRecurring) {
      for (const weekOffset of [1, 2, 3]) {
        const occDateObj = new Date(baseY, (baseM || 1) - 1, (baseD || 1) + weekOffset * 7);
        const occDateStr = `${occDateObj.getFullYear()}-${String(occDateObj.getMonth() + 1).padStart(
          2,
          '0'
        )}-${String(occDateObj.getDate()).padStart(2, '0')}`;
        const weekSlots = computeAvailableSlots(teacher, occDateStr, service.durationMinutes);
        if (weekSlots.includes(pending.bookingDraft.startTime)) {
          slotsToCreate.push({ date: occDateStr, startTime: pending.bookingDraft.startTime });
        }
      }
    } else if (isPack5 && Array.isArray(pending.bookingDraft.extraSlots)) {
      for (const ex of pending.bookingDraft.extraSlots.slice(0, 4)) {
        const exOpen = computeAvailableSlots(teacher, ex.date, service.durationMinutes);
        if (exOpen.includes(ex.startTime)) {
          slotsToCreate.push({ date: ex.date, startTime: ex.startTime });
        }
      }
    }

    for (const slot of slotsToCreate) {
      const endMinutes = timeToMinutes(slot.startTime) + service.durationMinutes;
      const booking: BookingRecord = {
        id: `bk_${crypto.randomUUID().slice(0, 10)}`,
        roomId: `vmvs-${crypto.randomUUID().slice(0, 8)}`,
        serviceId: service.id,
        serviceName: service.name,
        teacherId: teacher.id,
        teacherName: teacher.name,
        studentId: linkedStudent?.id,
        studentName: pending.bookingDraft.studentName,
        studentDisplay: formatShortName(first, last),
        studentEmail: pending.bookingDraft.studentEmail,
        studentPhone: pending.bookingDraft.studentPhone,
        format: pending.bookingDraft.format,
        bookingType: pending.bookingDraft.bookingType,
        recurringSeriesId,
        packId,
        status: 'confirmed',
        date: slot.date,
        startTime: slot.startTime,
        endTime: minutesToTime(endMinutes),
        amountUsd: pending.bookingDraft.unitRateUsd,
        paymentStatus,
        paymentProcessor: processor,
        helcimTransactionId: transactionId,
        batchedWeekKey: getMondayWeekKey(slot.date),
        remindersSent: {
          h24: false,
          h1: false,
          m10: false,
          h12PracticeReport: false,
          studentEmail48h: false,
          studentSms1h: false,
        },
        notes: pending.bookingDraft.notes,
        createdAt: new Date().toISOString(),
      };

      db.bookings.unshift(booking);
      db.lessonArchives.unshift({
        roomId: booking.roomId,
        bookingId: booking.id,
        date: booking.date,
        serviceName: booking.serviceName,
        teacherName: booking.teacherName,
        studentId: booking.studentId,
        studentEmail: booking.studentEmail,
        studentDisplay: booking.studentDisplay,
        studentNotes: '',
        teacherRemarks: [],
        aiTranscript: '',
        aiStructuredNotes: '',
        whiteboards: [],
        updatedAt: new Date().toISOString(),
      });
      createdBookings.push(booking);
    }

    // Grant remaining unscheduled lessons in a 5-pack as Student Portal Prepaid Credits
    let creditsGranted = 0;
    if (isPack5 && linkedStudent) {
      creditsGranted = Math.max(0, 5 - createdBookings.length);
      if (creditsGranted > 0) {
        if (!Array.isArray(linkedStudent.prepaidCredits)) linkedStudent.prepaidCredits = [];
        const creditEntry: PrepaidLessonCredit = {
          id: `cred_${crypto.randomUUID().slice(0, 8)}`,
          serviceId: service.id,
          serviceName: service.name,
          format: pending.bookingDraft.format,
          remainingCount: creditsGranted,
          purchasedAt: new Date().toISOString(),
        };
        linkedStudent.prepaidCredits.push(creditEntry);
      }
    }

    saveDb(db);
    if (linkedStudent && issuedToken) {
      issuedUser = toAuthUser(linkedStudent.id) || undefined;
    }
    pendingCheckouts.delete(checkoutToken);

    // Evaluate auto-charge right away in case a recurring lesson is already within 24 hours
    await evaluateWeeklyAutoCharges();

    const updatedPrimaryBooking =
      loadDb().bookings.find((b) => b.id === createdBookings[0]?.id) || createdBookings[0];

    broadcastGlobal({ type: 'booking:created', teacherId: teacher.id, date: pending.bookingDraft.date });
    res.json({
      booking: updatedPrimaryBooking,
      recurringBookings: createdBookings,
      creditsGranted,
      token: issuedToken,
      user: issuedUser,
    });
  });

  // --- Teacher Portal Routes ---
  app.get('/api/teacher/dashboard', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const db = loadDb();
    const targetTeacherId =
      typeof req.query.teacherId === 'string' && user.role === 'owner'
        ? req.query.teacherId
        : user.teacherId || 'alize';
    const teacher = db.teachers.find((t) => t.id === targetTeacherId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher profile not found.' });
      return;
    }

    const bookings = db.bookings.filter((b) => b.teacherId === teacher.id);
    const bookingRoomIds = new Set(bookings.map((b) => b.roomId));
    const lessonArchives = db.lessonArchives.filter(
      (a) => bookingRoomIds.has(a.roomId) || a.teacherName === teacher.name || a.roomId === 'vmvs-studio-demo-01'
    );
    const reminderLogs = db.reminderLogs.filter((r) => r.teacherId === teacher.id);
    const studentScores = db.gameProgress.slice().sort((a, b) => b.stars - a.stars);
    const allTeachers = user.role === 'owner' ? db.teachers.map(sanitizeTeacherPublic) : [sanitizeTeacherPublic(teacher)];

    res.json({
      teacher,
      allTeachers,
      bookings,
      lessonArchives,
      reminderLogs,
      studentScores,
      applications: user.role === 'owner' ? db.applications : [],
      toolboxSubmissions: db.toolboxSubmissions,
      practiceLogs: db.practiceLogs,
    });
  });

  app.put('/api/teacher/schedule', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, weeklyHours, blockedSlots, calendarEmail, icalFeedUrl, phone } = req.body || {};
    const targetId = user.role === 'owner' && teacherId ? teacherId : user.teacherId;
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    if (Array.isArray(weeklyHours) && weeklyHours.length === 7) {
      teacher.weeklyHours = weeklyHours;
    }
    if (Array.isArray(blockedSlots)) {
      teacher.blockedSlots = blockedSlots.slice(0, 200);
    }
    if (typeof calendarEmail === 'string' && calendarEmail.includes('@')) {
      teacher.calendarEmail = calendarEmail.trim();
    }
    if (typeof icalFeedUrl === 'string') {
      teacher.icalFeedUrl = icalFeedUrl.trim();
    }
    if (typeof phone === 'string') {
      teacher.phone = phone.trim().slice(0, 40);
    }
    saveDb(db);
    res.json({ teacher });
  });

  // Sync busy blocks pushed from teacher's authenticated Google Calendar session
  app.post('/api/teacher/google-calendar-sync', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, googleEmail, busyBlocks, bookingGoogleEventUpdates } = req.body || {};
    const targetId = user.role === 'owner' && teacherId ? teacherId : user.teacherId;
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    if (typeof googleEmail === 'string' && googleEmail.includes('@')) {
      teacher.googleConnectedEmail = googleEmail.trim();
      teacher.calendarEmail = googleEmail.trim();
    }

    if (Array.isArray(busyBlocks)) {
      const manualAndIcal = teacher.blockedSlots.filter((s) => s.source !== 'google_calendar');
      const incoming = (busyBlocks as BlockedTimeSlot[])
        .slice(0, 150)
        .map((b) => ({ ...b, source: 'google_calendar' as const }));
      teacher.blockedSlots = [...manualAndIcal, ...incoming];
    }

    if (Array.isArray(bookingGoogleEventUpdates)) {
      for (const upd of bookingGoogleEventUpdates as { bookingId: string; googleEventId: string }[]) {
        const bk = db.bookings.find((b) => b.id === upd.bookingId && b.teacherId === teacher.id);
        if (bk) bk.googleEventId = upd.googleEventId;
      }
    }

    // Optional backup iCal URL sync if provided
    if (teacher.icalFeedUrl && isSafeExternalHttpsUrl(teacher.icalFeedUrl)) {
      try {
        const icsRes = await fetch(teacher.icalFeedUrl);
        if (icsRes.ok) {
          const icsText = await icsRes.text();
          const icalSlots = parseIcalEvents(icsText);
          const nonIcal = teacher.blockedSlots.filter((s) => s.source !== 'ical');
          teacher.blockedSlots = [...nonIcal, ...icalSlots.slice(0, 150)];
        }
      } catch (err) {
        console.error('iCal backup sync warning:', err);
      }
    }

    teacher.lastCalendarSync = new Date().toISOString();
    saveDb(db);
    res.json({ teacher, bookings: db.bookings.filter((b) => b.teacherId === teacher.id) });
  });

  app.post('/api/teacher/test-reminder', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { bookingId, kind } = req.body || {};
    const db = loadDb();
    const booking = db.bookings.find((b) => b.id === bookingId);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (kind === 'student_48h_email') {
      await dispatchStudent48hEmailReminder(booking);
    } else if (kind === 'teacher_12h_report') {
      await dispatchTeacher12hPracticeReport(booking);
    } else if (kind === 'student_1h_sms') {
      await dispatchStudent1hSmsReminder(booking);
    } else {
      await dispatchTeacherReminder(booking, 'Manual test');
    }
    res.json({ ok: true, reminderLogs: loadDb().reminderLogs.filter((r) => r.teacherId === booking.teacherId) });
  });

  // Owner can invite/add a future Associate Voice Teacher
  app.post('/api/teacher/add-associate', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || user.role !== 'owner') {
      res.status(403).json({ error: 'Studio owner authorization required.' });
      return;
    }
    const { name, email, phone, teachesInPerson, credentials, specialties, bio } = req.body || {};
    if (typeof name !== 'string' || typeof email !== 'string' || !name.trim() || !email.includes('@')) {
      res.status(400).json({ error: 'Valid name and email are required.' });
      return;
    }
    const db = loadDb();
    const cleanEmail = email.trim().toLowerCase();
    const parts = name.trim().split(' ');
    const firstName = parts[0];
    const lastName = parts.slice(1).join(' ');
    const teacherId = `teacher_${crypto.randomUUID().slice(0, 6)}`;

    const newTeacher: TeacherProfile = {
      id: teacherId,
      name: name.trim(),
      shortName: formatShortName(firstName, lastName),
      title: 'Associate Voice Teacher',
      credentials: String(credentials || 'Vocal Pedagogy & Performance'),
      specialties: Array.isArray(specialties) && specialties.length > 0 ? specialties : ['Voice Lessons', 'In-Person Philadelphia'],
      bio: String(bio || 'Associate Voice Teacher at Vocal Mastery Voice Studio in West Philadelphia.'),
      imageUrl: '/studio/logo.png',
      calendarEmail: cleanEmail,
      phone: typeof phone === 'string' && phone.trim() ? phone.trim().slice(0, 40) : undefined,
      teachesInPerson: teachesInPerson !== false,
      weeklyHours: db.teachers[0].weeklyHours.map((d) => ({ ...d })),
      blockedSlots: [],
      isActive: true,
    };
    db.teachers.push(newTeacher);
    db.users.push({
      id: `usr_${crypto.randomUUID().slice(0, 8)}`,
      email: cleanEmail,
      firstName,
      lastName,
      phone: newTeacher.phone,
      role: 'teacher',
      teacherId,
      createdAt: new Date().toISOString(),
    });
    for (const s of db.services) {
      if (s.id !== 'piano-30') s.teacherIds.push(teacherId);
    }
    saveDb(db);
    res.json({ teacher: sanitizeTeacherPublic(newTeacher) });
  });

  // --- Associate Teacher Job Application ---
  app.post('/api/careers/apply', (req, res) => {
    const { fullName, email, phone, background, genres, inPersonPhilly } = req.body || {};
    if (typeof fullName !== 'string' || typeof email !== 'string' || !fullName.trim() || !email.includes('@')) {
      res.status(400).json({ error: 'Name and valid email are required.' });
      return;
    }
    const db = loadDb();
    const appRecord = {
      id: `app_${crypto.randomUUID().slice(0, 8)}`,
      fullName: fullName.trim().slice(0, 120),
      email: email.trim().slice(0, 120),
      phone: String(phone || '').trim().slice(0, 40),
      background: String(background || '').trim().slice(0, 1000),
      genres: String(genres || '').trim().slice(0, 200),
      inPersonPhilly: Boolean(inPersonPhilly),
      createdAt: new Date().toISOString(),
    };
    db.applications.unshift(appRecord);
    saveDb(db);
    res.json({ ok: true, id: appRecord.id });
  });

  app.post('/api/teacher/run-billing-cycle', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const result = await evaluateWeeklyAutoCharges();
    res.json({ ok: true, ...result });
  });

  // --- Student Portal: Lessons, Cancel/Reschedule (>24h), Private Notes, Forum, Games & 6-Month Gate ---
  app.get('/api/student/portal', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    await evaluateWeeklyAutoCharges();
    const db = loadDb();
    const portalAccess = computeStudentPortalAccess(user);

    const myBookings = db.bookings.filter(
      (b) => b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase()
    );
    const myNotes = db.notes.filter((n) => n.studentId === user.id);
    const progress =
      db.gameProgress.find((g) => g.userId === user.id) ||
      ({
        userId: user.id,
        displayName: user.displayName,
        stars: 0,
        level: 1,
        levelTitle: 'Breath & Pitch Apprentice',
        earTrainingCorrect: 0,
        earTrainingAttempts: 0,
        pianoIntervalCorrect: 0,
        pianoIntervalAttempts: 0,
        vocalPitchMatches: 0,
        scalesCompleted: 0,
        arpeggiosCompleted: 0,
        streak: 0,
        bestStreak: 0,
        updatedAt: new Date().toISOString(),
      } satisfies GameProgress);

    const leaderboard = db.gameProgress
      .slice()
      .sort((a, b) => b.stars - a.stars)
      .slice(0, 15);

    const lessonArchives = portalAccess.locked
      ? []
      : db.lessonArchives.filter(
          (a) =>
            a.studentId === user.id ||
            (a.studentEmail && a.studentEmail.toLowerCase() === user.email.toLowerCase()) ||
            a.roomId === 'vmvs-studio-demo-01'
        );

    const storedUser = db.users.find((u) => u.id === user.id);
    const bookingIds = new Set(myBookings.map((b) => b.id));
    const myPracticeLogs = db.practiceLogs.filter(
      (p) => p.studentId === user.id || p.studentEmail.toLowerCase() === user.email.toLowerCase()
    );
    const studentReminderLogs = db.reminderLogs.filter(
      (r) => r.recipientType === 'student' && bookingIds.has(r.bookingId)
    );

    res.json({
      portalAccess,
      hasCompletedTour: Boolean(storedUser?.hasCompletedTour),
      studioSmsNumber: STUDIO_SMS_DISPLAY_NUMBER,
      savedPaymentMethod: user.savedPaymentMethod || null,
      prepaidCredits: storedUser?.prepaidCredits?.filter((c) => c.remainingCount > 0) || [],
      bookings: myBookings,
      toolboxSubmissions: db.toolboxSubmissions.filter(
        (s) => s.studentId === user.id || s.studentEmail.toLowerCase() === user.email.toLowerCase()
      ),
      practiceLogs: portalAccess.locked ? [] : myPracticeLogs,
      studentReminderLogs,
      notes: portalAccess.locked ? [] : myNotes,
      lessonArchives,
      forumPosts: portalAccess.locked ? [] : db.forumPosts.slice(0, 50),
      progress,
      leaderboard: portalAccess.locked ? [] : leaderboard,
    });
  });

  app.post('/api/student/tour-complete', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const db = loadDb();
    const storedUser = db.users.find((u) => u.id === user.id);
    if (storedUser) {
      storedUser.hasCompletedTour = true;
      saveDb(db);
    }
    res.json({ ok: true, hasCompletedTour: true });
  });

  app.post('/api/student/practice-logs', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const { minutesPracticed, focusSummary, questionsForTeacher, phone } = req.body || {};
    const mins = Math.max(0, Math.min(360, Math.round(Number(minutesPracticed || 0))));
    const cleanFocus = typeof focusSummary === 'string' ? focusSummary.trim().slice(0, 500) : '';
    const cleanQuestions = typeof questionsForTeacher === 'string' ? questionsForTeacher.trim().slice(0, 1000) : '';
    if (mins === 0 && !cleanQuestions && !cleanFocus) {
      res.status(400).json({ error: 'Enter practice minutes or a question for your next lesson.' });
      return;
    }

    const db = loadDb();
    const storedUser = db.users.find((u) => u.id === user.id);
    if (storedUser && typeof phone === 'string' && phone.trim()) {
      storedUser.phone = phone.trim().slice(0, 40);
    }

    const entry: PracticeLogEntry = {
      id: `prac_${crypto.randomUUID().slice(0, 8)}`,
      studentId: user.id,
      studentEmail: user.email,
      studentPhone: storedUser?.phone || user.phone,
      studentDisplay: user.displayName,
      minutesPracticed: mins,
      focusSummary: cleanFocus || (cleanQuestions ? 'Lesson question logged' : `${mins} minutes vocal practice`),
      questionsForTeacher: cleanQuestions,
      source: 'portal',
      practicedAt: new Date().toISOString(),
    };
    db.practiceLogs.unshift(entry);
    saveDb(db);
    broadcastGlobal({ type: 'practice:log-created', entry });
    res.json({ entry, phone: storedUser?.phone });
  });

  app.delete('/api/student/practice-logs/:logId', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const db = loadDb();
    db.practiceLogs = db.practiceLogs.filter(
      (p) => !(p.id === req.params.logId && (p.studentId === user.id || p.studentEmail.toLowerCase() === user.email.toLowerCase()))
    );
    saveDb(db);
    res.json({ ok: true });
  });

  // Allows logged-in student to send a text message formatted to studio SMS number (or save their cell phone for 1h reminders)
  app.post('/api/student/practice-sms-text', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const { messageBody, cellPhone } = req.body || {};
    if (typeof messageBody !== 'string' || !messageBody.trim()) {
      res.status(400).json({ error: 'Enter the practice text message to log.' });
      return;
    }

    const db = loadDb();
    const storedUser = db.users.find((u) => u.id === user.id);
    if (storedUser && typeof cellPhone === 'string' && cellPhone.trim()) {
      storedUser.phone = cellPhone.trim().slice(0, 40);
    }

    const parsed = parseInboundPracticeSms(messageBody);
    const entry: PracticeLogEntry = {
      id: `prac_${crypto.randomUUID().slice(0, 8)}`,
      studentId: user.id,
      studentEmail: user.email,
      studentPhone: storedUser?.phone || user.phone,
      studentDisplay: user.displayName,
      minutesPracticed: parsed.minutesPracticed,
      focusSummary: parsed.focusSummary,
      questionsForTeacher: parsed.questionsForTeacher,
      source: 'sms',
      smsRawBody: messageBody.trim().slice(0, 1200),
      practicedAt: new Date().toISOString(),
    };
    db.practiceLogs.unshift(entry);
    saveDb(db);
    broadcastGlobal({ type: 'practice:log-created', entry });
    res.json({ entry, phone: storedUser?.phone });
  });

  // Inbound Twilio SMS webhook: logs practice minutes & questions texted to studio number (484) 474-0883
  app.post('/api/sms/inbound', (req, res) => {
    const fromPhone = String(req.body?.From || req.body?.from || '').trim();
    const bodyText = String(req.body?.Body || req.body?.body || '').trim();
    const fromDigits = normalizePhoneDigits(fromPhone);

    if (!fromDigits || !bodyText) {
      res.status(400).send('Missing sender phone or message body.');
      return;
    }

    // Validate Twilio HMAC signature when configured
    const twilioToken = process.env.TWILIO_AUTH_TOKEN;
    const twilioSig = req.headers['x-twilio-signature'];
    if (twilioToken && typeof twilioSig === 'string') {
      const appUrl = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
      const fullUrl = `${appUrl}${req.originalUrl}`;
      const sortedKeys = Object.keys(req.body || {}).sort();
      const dataStr = fullUrl + sortedKeys.map((k) => `${k}${req.body[k]}`).join('');
      const expected = crypto.createHmac('sha1', twilioToken).update(dataStr).digest('base64');
      if (twilioSig !== expected) {
        res.status(403).send('Invalid Twilio signature.');
        return;
      }
    }

    const db = loadDb();
    const matchedUser = db.users.find((u) => normalizePhoneDigits(u.phone) === fromDigits);
    const matchedBooking = db.bookings.find((b) => normalizePhoneDigits(b.studentPhone) === fromDigits);

    if (!matchedUser && !matchedBooking) {
      const reply = 'Vocal Mastery Studio: We did not recognize this cell number. Save your phone in the Student Portal first.';
      if (req.headers.accept?.includes('application/json')) {
        res.status(404).json({ error: reply });
      } else {
        res.type('text/xml').send(`<Response><Message>${escapeHtmlText(reply)}</Message></Response>`);
      }
      return;
    }

    const parsed = parseInboundPracticeSms(bodyText);
    const studentEmail = matchedUser?.email || matchedBooking?.studentEmail || '';
    const studentDisplay =
      matchedUser
        ? formatShortName(matchedUser.firstName, matchedUser.lastName)
        : matchedBooking?.studentDisplay || 'Studio Vocalist';

    const entry: PracticeLogEntry = {
      id: `prac_${crypto.randomUUID().slice(0, 8)}`,
      studentId: matchedUser?.id || matchedBooking?.studentId,
      studentEmail,
      studentPhone: fromPhone,
      studentDisplay,
      minutesPracticed: parsed.minutesPracticed,
      focusSummary: parsed.focusSummary,
      questionsForTeacher: parsed.questionsForTeacher,
      source: 'sms',
      smsRawBody: bodyText.slice(0, 1200),
      practicedAt: new Date().toISOString(),
    };
    db.practiceLogs.unshift(entry);
    saveDb(db);
    broadcastGlobal({ type: 'practice:log-created', entry });

    const confirmText = `Vocal Mastery Studio logged ${entry.minutesPracticed} min${
      entry.questionsForTeacher ? ' & your question' : ''
    } for your next lesson report!`;

    if (req.headers.accept?.includes('application/json')) {
      res.json({ ok: true, entry, message: confirmText });
    } else {
      res.type('text/xml').send(`<Response><Message>${escapeHtmlText(confirmText)}</Message></Response>`);
    }
  });

  app.post('/api/teacher/bookings/:bookingId/charge-consult-noshow', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Faculty authorization required.' });
      return;
    }
    const db = loadDb();
    const booking = db.bookings.find((b) => b.id === req.params.bookingId);
    if (!booking || booking.serviceId !== 'consult-15') {
      res.status(404).json({ error: 'Consultation booking not found.' });
      return;
    }
    if (booking.paymentStatus === 'fee_charged_5') {
      res.status(400).json({ error: '$5.00 no-show fee has already been charged.' });
      return;
    }
    const studentUser = db.users.find(
      (u) => u.id === booking.studentId || u.email.toLowerCase() === booking.studentEmail.toLowerCase()
    );
    const { chargeSucceeded, processor, transactionId } = await chargeSavedCardWithHelcim(
      studentUser,
      5,
      'HX-NOSHOW5'
    );
    if (!chargeSucceeded) {
      booking.paymentStatus = 'charge_failed';
      saveDb(db);
      res.status(502).json({ error: 'Unable to charge saved card for the $5.00 no-show fee.' });
      return;
    }
    booking.status = 'no_show';
    booking.paymentStatus = 'fee_charged_5';
    booking.amountUsd = 5;
    booking.paymentProcessor = processor;
    booking.helcimTransactionId = transactionId;
    booking.chargedAt = new Date().toISOString();
    saveDb(db);
    res.json({ booking });
  });

  app.post('/api/student/bookings/:bookingId/cancel', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const db = loadDb();
    const booking = db.bookings.find(
      (b) =>
        b.id === req.params.bookingId &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    if (!booking) {
      res.status(404).json({ error: 'Lesson booking not found.' });
      return;
    }
    if (booking.status === 'cancelled' || booking.status === 'no_show') {
      res.status(400).json({ error: 'This lesson has already been cancelled.' });
      return;
    }

    const hoursUntil = (getLessonTimestampMs(booking.date, booking.startTime) - Date.now()) / (1000 * 60 * 60);

    // 15-minute consultation: free >24h ahead; $5 cancellation fee if <24h notice
    if (booking.serviceId === 'consult-15') {
      if (hoursUntil <= 24) {
        const studentUser = db.users.find(
          (u) => u.id === booking.studentId || u.email.toLowerCase() === booking.studentEmail.toLowerCase()
        );
        const { chargeSucceeded, processor, transactionId } = await chargeSavedCardWithHelcim(
          studentUser,
          5,
          'HX-FEE5'
        );
        if (!chargeSucceeded) {
          booking.paymentStatus = 'charge_failed';
          saveDb(db);
          res.status(502).json({ error: 'Could not charge $5.00 late cancellation fee to your saved card.' });
          return;
        }
        booking.status = 'cancelled';
        booking.paymentStatus = 'fee_charged_5';
        booking.amountUsd = 5;
        booking.paymentProcessor = processor;
        booking.helcimTransactionId = transactionId;
        booking.chargedAt = new Date().toISOString();
        booking.cancelledAt = new Date().toISOString();
        saveDb(db);
        broadcastGlobal({ type: 'booking:created', teacherId: booking.teacherId, date: booking.date });
        res.json({
          booking,
          feeChargedUsd: 5,
          message: 'Cancelled with less than 24 hours notice: $5.00 cancellation fee charged to your saved Helcim card.',
        });
        return;
      }

      booking.status = 'cancelled';
      booking.paymentStatus = 'cancelled_free';
      booking.cancelledAt = new Date().toISOString();
      saveDb(db);
      broadcastGlobal({ type: 'booking:created', teacherId: booking.teacherId, date: booking.date });
      res.json({ booking, feeChargedUsd: 0 });
      return;
    }

    if (hoursUntil <= 24 || booking.paymentStatus === 'charged_24h') {
      res.status(403).json({
        error:
          'Less than 24 hours remain before this lesson. Per studio policy, the 24-hour window has passed and the card on file is charged automatically.',
      });
      return;
    }

    booking.status = 'cancelled';
    booking.paymentStatus = 'cancelled_free';
    booking.cancelledAt = new Date().toISOString();
    saveDb(db);
    broadcastGlobal({ type: 'booking:created', teacherId: booking.teacherId, date: booking.date });
    res.json({ booking, feeChargedUsd: 0 });
  });

  app.post('/api/student/bookings/:bookingId/reschedule', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const { newDate, newStartTime } = req.body || {};
    if (typeof newDate !== 'string' || typeof newStartTime !== 'string' || !newDate || !newStartTime) {
      res.status(400).json({ error: 'Select a valid new date and time slot.' });
      return;
    }

    const db = loadDb();
    const booking = db.bookings.find(
      (b) =>
        b.id === req.params.bookingId &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    if (!booking || booking.status === 'cancelled') {
      res.status(404).json({ error: 'Active lesson booking not found.' });
      return;
    }

    const hoursUntil = (getLessonTimestampMs(booking.date, booking.startTime) - Date.now()) / (1000 * 60 * 60);
    if (hoursUntil <= 24 || booking.paymentStatus === 'charged_24h') {
      res.status(403).json({
        error:
          'Less than 24 hours remain before this lesson. Rescheduling is only available more than 24 hours ahead.',
      });
      return;
    }

    const teacher = db.teachers.find((t) => t.id === booking.teacherId);
    const service = db.services.find((s) => s.id === booking.serviceId);
    if (!teacher || !service) {
      res.status(404).json({ error: 'Teacher or service not found.' });
      return;
    }

    const available = computeAvailableSlots(teacher, newDate, service.durationMinutes);
    if (!available.includes(newStartTime)) {
      res.status(409).json({ error: 'That time slot is no longer available.' });
      return;
    }

    booking.rescheduledFrom = `${booking.date} ${booking.startTime}`;
    booking.date = newDate;
    booking.startTime = newStartTime;
    booking.endTime = minutesToTime(timeToMinutes(newStartTime) + service.durationMinutes);
    booking.batchedWeekKey = getMondayWeekKey(newDate);
    booking.remindersSent = {
      h24: false,
      h1: false,
      m10: false,
      h12PracticeReport: false,
      studentEmail48h: false,
      studentSms1h: false,
    };

    const archive = db.lessonArchives.find((a) => a.roomId === booking.roomId);
    if (archive) archive.date = newDate;

    saveDb(db);
    broadcastGlobal({ type: 'booking:created', teacherId: teacher.id, date: newDate });
    res.json({ booking });
  });

  app.post('/api/student/notes', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const { title, content, category } = req.body || {};
    if (typeof title !== 'string' || typeof content !== 'string' || !title.trim() || !content.trim()) {
      res.status(400).json({ error: 'Note title and content are required.' });
      return;
    }
    const db = loadDb();
    const note: StudentNote = {
      id: `note_${crypto.randomUUID().slice(0, 8)}`,
      studentId: user.id,
      title: title.trim().slice(0, 120),
      content: content.trim().slice(0, 2000),
      category: ['technique', 'repertoire', 'body_mapping', 'practice_goal'].includes(category)
        ? category
        : 'technique',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.notes.unshift(note);
    saveDb(db);
    res.json({ note });
  });

  app.delete('/api/student/notes/:noteId', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const db = loadDb();
    db.notes = db.notes.filter((n) => !(n.id === req.params.noteId && n.studentId === user.id));
    saveDb(db);
    res.json({ ok: true });
  });

  app.post('/api/forum/posts', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const { topic, content } = req.body || {};
    if (typeof content !== 'string' || !content.trim()) {
      res.status(400).json({ error: 'Post content cannot be empty.' });
      return;
    }
    const db = loadDb();
    const post: ForumPost = {
      id: `fp_${crypto.randomUUID().slice(0, 8)}`,
      authorId: user.id,
      // Enforce strictly First Name + Last Initial
      authorDisplay: user.displayName,
      authorRole: user.role,
      topic: ['Progress Win', 'Audition Prep', 'Body Mapping', 'Ear Training', 'General'].includes(topic)
        ? topic
        : 'General',
      content: content.trim().slice(0, 600),
      likes: 0,
      createdAt: new Date().toISOString(),
    };
    db.forumPosts.unshift(post);
    saveDb(db);
    broadcastGlobal({ type: 'forum:new-post', post });
    res.json({ post });
  });

  app.post('/api/forum/posts/:postId/like', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const db = loadDb();
    const post = db.forumPosts.find((p) => p.id === req.params.postId);
    if (!post) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    post.likes += 1;
    saveDb(db);
    res.json({ post });
  });

  app.post('/api/games/record', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const { gameType, correct, starsEarned, completedPattern } = req.body || {};
    const db = loadDb();
    let progress = db.gameProgress.find((g) => g.userId === user.id);
    if (!progress) {
      progress = {
        userId: user.id,
        displayName: user.displayName,
        stars: 0,
        level: 1,
        levelTitle: 'Breath & Pitch Apprentice',
        earTrainingCorrect: 0,
        earTrainingAttempts: 0,
        pianoIntervalCorrect: 0,
        pianoIntervalAttempts: 0,
        vocalPitchMatches: 0,
        scalesCompleted: 0,
        arpeggiosCompleted: 0,
        streak: 0,
        bestStreak: 0,
        updatedAt: new Date().toISOString(),
      };
      db.gameProgress.push(progress);
    }

    const addedStars = Math.max(0, Math.min(10, Number(starsEarned || 0)));
    progress.stars += addedStars;
    if (correct) {
      progress.streak += 1;
      if (progress.streak > progress.bestStreak) progress.bestStreak = progress.streak;
    } else if (correct === false) {
      progress.streak = 0;
    }

    if (gameType === 'ear') {
      progress.earTrainingAttempts += 1;
      if (correct) progress.earTrainingCorrect += 1;
    } else if (gameType === 'piano') {
      progress.pianoIntervalAttempts += 1;
      if (correct) progress.pianoIntervalCorrect += 1;
    } else if (gameType === 'vocal') {
      if (correct) progress.vocalPitchMatches += 1;
      if (completedPattern === 'scale') progress.scalesCompleted += 1;
      if (completedPattern === 'arpeggio') progress.arpeggiosCompleted += 1;
    }

    const lvl = getLevelForStars(progress.stars);
    progress.level = lvl.level;
    progress.levelTitle = lvl.title;
    progress.updatedAt = new Date().toISOString();
    saveDb(db);

    const leaderboard = db.gameProgress
      .slice()
      .sort((a, b) => b.stars - a.stars)
      .slice(0, 15);
    res.json({ progress, leaderboard });
  });

  // --- Video Studio Room Info ---
  app.get('/api/studio/room/:roomId', (req, res) => {
    const db = loadDb();
    const booking = db.bookings.find((b) => b.roomId === req.params.roomId);
    if (!booking) {
      res.json({
        roomId: req.params.roomId,
        serviceName: 'Vocal Mastery Live Studio Session',
        teacherName: 'Alize Francheska Rozsnyai',
        studentDisplay: 'Guest Vocalist',
        date: new Date().toISOString().slice(0, 10),
        startTime: 'Live',
      });
      return;
    }
    res.json({
      roomId: booking.roomId,
      serviceName: booking.serviceName,
      teacherName: booking.teacherName,
      studentDisplay: booking.studentDisplay,
      date: booking.date,
      startTime: booking.startTime,
      endTime: booking.endTime,
    });
  });

  // --- Lesson Archive, Whiteboards, Teacher Remarks & Gemini AI Meeting Notes ---
  app.get('/api/studio/room/:roomId/archive', (req, res) => {
    const archive = getOrCreateLessonArchive(req.params.roomId);
    res.json({ archive });
  });

  app.post('/api/studio/room/:roomId/archive/remark', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'teacher' && user.role !== 'owner')) {
      res.status(403).json({ error: 'Only faculty can add official teacher remarks.' });
      return;
    }
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text) {
      res.status(400).json({ error: 'Remark text is required.' });
      return;
    }
    const db = loadDb();
    const archive = getOrCreateLessonArchive(req.params.roomId);
    const remark: TeacherRemark = {
      id: `rem_${crypto.randomUUID().slice(0, 8)}`,
      author: user.displayName,
      text: text.slice(0, 2000),
      createdAt: new Date().toISOString(),
    };
    archive.teacherRemarks.push(remark);
    archive.updatedAt = new Date().toISOString();
    saveDb(db);
    broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
    res.json({ archive, remark });
  });

  app.put('/api/studio/room/:roomId/archive/student-notes', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required to save lesson notes.' });
      return;
    }
    const access = computeStudentPortalAccess(user);
    if (access.locked) {
      res.status(403).json({ error: access.reason || 'Portal locked after 6 months without a lesson.' });
      return;
    }
    const notesText = typeof req.body?.studentNotes === 'string' ? req.body.studentNotes.slice(0, 8000) : '';
    const db = loadDb();
    const archive = getOrCreateLessonArchive(req.params.roomId);
    if (user.role === 'student' && !archive.studentId) {
      archive.studentId = user.id;
      archive.studentEmail = user.email;
      archive.studentDisplay = user.displayName;
    }
    archive.studentNotes = notesText;
    archive.updatedAt = new Date().toISOString();
    saveDb(db);
    broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
    res.json({ archive });
  });

  app.post('/api/studio/room/:roomId/archive/whiteboard', (req, res) => {
    const snapshot = req.body?.snapshot as WhiteboardSnapshot | undefined;
    if (!snapshot || !Array.isArray(snapshot.items)) {
      res.status(400).json({ error: 'Valid whiteboard snapshot is required.' });
      return;
    }
    const db = loadDb();
    const archive = getOrCreateLessonArchive(req.params.roomId);
    const sanitized: WhiteboardSnapshot = {
      id: String(snapshot.id || `wb_${Date.now()}`).slice(0, 40),
      title: String(snapshot.title || 'Studio Staff Whiteboard').slice(0, 120),
      staffMode: snapshot.staffMode === 'grand' ? 'grand' : 'treble',
      keySignature: String(snapshot.keySignature || 'C').slice(0, 6),
      items: snapshot.items.slice(0, 200),
      savedAt: snapshot.savedAt || new Date().toISOString(),
    };
    const existingIdx = archive.whiteboards.findIndex((w) => w.id === sanitized.id);
    if (existingIdx >= 0) {
      archive.whiteboards[existingIdx] = sanitized;
    } else {
      archive.whiteboards.push(sanitized);
    }
    archive.updatedAt = new Date().toISOString();
    saveDb(db);
    broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
    res.json({ archive });
  });

  app.post('/api/ai/transcribe-lesson', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: 'GEMINI_API_KEY is not configured on the server.' });
      return;
    }

    const { roomId, audioBase64, mimeType, liveTranscriptLines, chatCues } = req.body || {};
    if (typeof roomId !== 'string' || !roomId.trim()) {
      res.status(400).json({ error: 'roomId is required.' });
      return;
    }

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const db = loadDb();
      const archive = getOrCreateLessonArchive(roomId.trim());
      let transcriptText = Array.isArray(liveTranscriptLines)
        ? liveTranscriptLines.map((l) => String(l)).join('\n')
        : '';

      // 1. Transcribe recorded meeting audio using Gemini audio transcription model
      if (typeof audioBase64 === 'string' && audioBase64.length > 100) {
        const cleanMime = typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0]
          : 'audio/webm';
        const transcribeResp = await ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: audioBase64,
              },
            },
            'Provide a faithful verbatim transcript of this private voice/music lesson audio, distinguishing Teacher and Student cues where clear and noting musical exercises sung or discussed.',
          ],
        });
        const generatedTranscript = (transcribeResp.text || '').trim();
        if (generatedTranscript) {
          transcriptText = generatedTranscript;
        }
      }

      const remarksContext = archive.teacherRemarks
        .map((r) => `${r.author}: ${r.text}`)
        .join('\n');
      const chatContext = Array.isArray(chatCues) ? chatCues.map((c) => String(c)).join('\n') : '';
      const whiteboardContext = archive.whiteboards
        .map((w) => `${w.title} (Key of ${w.keySignature}, ${w.items.length} notation symbols)`)
        .join('; ');

      const notesPrompt = [
        'You are the master studio scribe for Vocal Mastery Voice Studio in Philadelphia.',
        'Create comprehensive, well-structured, student-friendly Full Written Lesson Notes based strictly on the lesson evidence below.',
        'Organize into clear sections: 1) Technique & Body Mapping Takeaways, 2) Repertoire & Musicianship Work, 3) Teacher Action Items for Home Practice.',
        `Lesson Type: ${archive.serviceName}`,
        `Teacher: ${archive.teacherName}`,
        `Student: ${archive.studentDisplay}`,
        transcriptText ? `\nSession Transcript:\n${transcriptText}` : '',
        remarksContext ? `\nTeacher Remarks:\n${remarksContext}` : '',
        chatContext ? `\nLive Chat & Cues:\n${chatContext}` : '',
        whiteboardContext ? `\nWhiteboards Used:\n${whiteboardContext}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const summaryResp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: notesPrompt,
      });

      const structuredNotes = (summaryResp.text || '').trim();
      archive.aiTranscript = transcriptText || archive.aiTranscript;
      archive.aiStructuredNotes = structuredNotes || archive.aiStructuredNotes;
      archive.updatedAt = new Date().toISOString();
      saveDb(db);

      broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
      res.json({ archive });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini lesson transcription failed.';
      res.status(502).json({ error: message });
    }
  });

  // --- The Vocal Toolbox: Self-Paced Video Clip Critique ($15 Helcim, 24h Turnaround from Alize) ---
  app.post('/api/toolbox/helcim/initialize', async (req, res) => {
    const loggedUser = getUserFromRequest(req);
    const {
      studentName,
      studentEmail,
      exerciseTitle,
      repertoireOrFocus,
      studentNotes,
      videoDataBase64,
      videoMimeType,
      externalVideoUrl,
      durationSeconds,
    } = req.body || {};

    const cleanName = typeof studentName === 'string' ? studentName.trim().slice(0, 100) : '';
    const cleanEmail = typeof studentEmail === 'string' ? studentEmail.trim().toLowerCase() : '';
    const cleanExercise = typeof exerciseTitle === 'string' ? exerciseTitle.trim().slice(0, 140) : '';
    const cleanFocus = typeof repertoireOrFocus === 'string' ? repertoireOrFocus.trim().slice(0, 180) : '';

    if (!cleanName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanExercise || !cleanFocus) {
      res.status(400).json({ error: 'Please complete your name, valid email, exercise, and focus area.' });
      return;
    }

    let safeExternalUrl: string | undefined;
    if (typeof externalVideoUrl === 'string' && externalVideoUrl.trim()) {
      try {
        const parsed = new URL(externalVideoUrl.trim());
        if (parsed.protocol !== 'https:') {
          res.status(400).json({ error: 'Video links must use HTTPS.' });
          return;
        }
        safeExternalUrl = parsed.toString();
      } catch {
        res.status(400).json({ error: 'Please provide a valid HTTPS video URL or record/upload a video clip.' });
        return;
      }
    }

    const hasBase64 = typeof videoDataBase64 === 'string' && videoDataBase64.length > 50;
    if (!hasBase64 && !safeExternalUrl) {
      res.status(400).json({ error: 'Please record a performance clip, upload a video file, or paste a valid HTTPS video link.' });
      return;
    }

    if (hasBase64 && videoDataBase64.length > 35 * 1024 * 1024) {
      res.status(413).json({ error: 'Video clip exceeds the 25MB direct upload limit. Please trim your clip or use an unlisted link.' });
      return;
    }

    const draft: PendingToolboxCheckout['draft'] = {
      studentId: loggedUser?.id,
      studentName: cleanName,
      studentEmail: cleanEmail,
      exerciseTitle: cleanExercise,
      repertoireOrFocus: cleanFocus,
      studentNotes: typeof studentNotes === 'string' ? studentNotes.trim().slice(0, 1000) : '',
      videoDataBase64: hasBase64 ? videoDataBase64 : undefined,
      videoMimeType: typeof videoMimeType === 'string' ? videoMimeType.split(';')[0] : 'video/webm',
      externalVideoUrl: safeExternalUrl,
      durationSeconds: typeof durationSeconds === 'number' ? Math.max(1, Math.min(600, Math.round(durationSeconds))) : undefined,
    };

    const helcimToken = process.env.HELCIM_API_TOKEN;
    if (!helcimToken) {
      const checkoutToken = `tbpreview_${crypto.randomUUID()}`;
      pendingToolboxCheckouts.set(checkoutToken, {
        checkoutToken,
        draft,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'helcim_preview',
        checkoutToken,
        amountUsd: TOOLBOX_CLIP_PRICE_USD,
      });
      return;
    }

    try {
      const helcimRes = await fetch('https://api.helcim.com/v2/helcim-pay/initialize', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'api-token': helcimToken,
        },
        body: JSON.stringify({
          paymentType: 'purchase',
          amount: TOOLBOX_CLIP_PRICE_USD,
          currency: 'USD',
          paymentMethod: 'cc',
          confirmationScreen: false,
          hasConvenienceFee: 0,
        }),
      });
      const helcimData = (await helcimRes.json()) as { checkoutToken?: string };
      if (!helcimRes.ok || !helcimData.checkoutToken) {
        res.status(502).json({ error: 'Helcim checkout initialization failed. Verify HELCIM_API_TOKEN in Secrets.' });
        return;
      }

      pendingToolboxCheckouts.set(helcimData.checkoutToken, {
        checkoutToken: helcimData.checkoutToken,
        draft,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'helcim_live',
        checkoutToken: helcimData.checkoutToken,
        amountUsd: TOOLBOX_CLIP_PRICE_USD,
      });
    } catch (err) {
      console.error('Helcim toolbox initialize error:', err);
      res.status(500).json({ error: 'Unable to reach Helcim payment gateway.' });
    }
  });

  app.post('/api/toolbox/helcim/confirm', (req, res) => {
    const { checkoutToken, helcimResponse } = req.body || {};
    if (typeof checkoutToken !== 'string' || !pendingToolboxCheckouts.has(checkoutToken)) {
      res.status(400).json({ error: 'Checkout session expired or invalid.' });
      return;
    }
    const pending = pendingToolboxCheckouts.get(checkoutToken)!;

    let processor: ToolboxVideoSubmission['paymentProcessor'] = 'helcim_preview';
    let transactionId = `HX-TB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    if (!checkoutToken.startsWith('tbpreview_') || process.env.HELCIM_API_TOKEN) {
      const data = helcimResponse?.data || helcimResponse;
      if (!data || (data.status !== 'APPROVED' && helcimResponse?.status !== 'APPROVED')) {
        res.status(402).json({ error: 'Helcim credit card payment was not approved.' });
        return;
      }
      processor = 'helcim';
      transactionId = String(data.transactionId || data.cardTransactionId || transactionId);
    }

    let storedVideoUrl = pending.draft.externalVideoUrl || '';
    if (pending.draft.videoDataBase64) {
      if (!fs.existsSync(TOOLBOX_VIDEO_DIR)) {
        fs.mkdirSync(TOOLBOX_VIDEO_DIR, { recursive: true });
      }
      const mime = (pending.draft.videoMimeType || 'video/webm').toLowerCase();
      const ext: 'mp4' | 'mov' | 'webm' =
        mime.includes('mp4') ? 'mp4' : mime.includes('quicktime') || mime.includes('mov') ? 'mov' : 'webm';
      const safeFileName = `clip_${crypto.randomUUID()}.${ext}`;
      const destPath = path.resolve(TOOLBOX_VIDEO_DIR, safeFileName);
      if (!destPath.startsWith(TOOLBOX_VIDEO_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid video file path.' });
        return;
      }
      const base64Clean = pending.draft.videoDataBase64.replace(/^data:[^;]+;base64,/, '');
      fs.writeFileSync(destPath, Buffer.from(base64Clean, 'base64'));
      storedVideoUrl = `/api/toolbox/video/${safeFileName}`;
    }

    const db = loadDb();
    const matchedStudent =
      (pending.draft.studentId && db.users.find((u) => u.id === pending.draft.studentId)) ||
      db.users.find((u) => u.email.toLowerCase() === pending.draft.studentEmail);

    const now = Date.now();
    const submission: ToolboxVideoSubmission = {
      id: `tb_${crypto.randomUUID().slice(0, 10)}`,
      studentId: matchedStudent?.id || pending.draft.studentId,
      studentName: pending.draft.studentName,
      studentEmail: pending.draft.studentEmail,
      exerciseTitle: pending.draft.exerciseTitle,
      repertoireOrFocus: pending.draft.repertoireOrFocus,
      studentNotes: pending.draft.studentNotes,
      videoUrl: storedVideoUrl,
      mimeType: pending.draft.videoMimeType,
      durationSeconds: pending.draft.durationSeconds,
      amountUsd: TOOLBOX_CLIP_PRICE_USD,
      paymentStatus: 'paid',
      paymentProcessor: processor,
      helcimTransactionId: transactionId,
      status: 'pending_review',
      dueBy: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(now).toISOString(),
    };

    db.toolboxSubmissions.unshift(submission);
    saveDb(db);
    pendingToolboxCheckouts.delete(checkoutToken);

    broadcastGlobal({ type: 'toolbox:submission-created', submission });
    res.json({ submission });
  });

  app.get('/api/toolbox/submissions', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required to view submitted video critiques.' });
      return;
    }
    const db = loadDb();
    if (user.role === 'owner' || user.role === 'teacher') {
      res.json({ submissions: db.toolboxSubmissions });
      return;
    }
    const mine = db.toolboxSubmissions.filter(
      (s) => s.studentId === user.id || s.studentEmail.toLowerCase() === user.email.toLowerCase()
    );
    res.json({ submissions: mine });
  });

  app.post('/api/toolbox/submissions/:submissionId/feedback', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user || (user.role !== 'owner' && user.role !== 'teacher')) {
      res.status(403).json({ error: 'Faculty authorization required to post critique feedback.' });
      return;
    }
    const feedbackText = typeof req.body?.alizeFeedback === 'string' ? req.body.alizeFeedback.trim() : '';
    if (!feedbackText) {
      res.status(400).json({ error: 'Please write your feedback notes before sending.' });
      return;
    }
    const db = loadDb();
    const submission = db.toolboxSubmissions.find((s) => s.id === req.params.submissionId);
    if (!submission) {
      res.status(404).json({ error: 'Submission not found.' });
      return;
    }
    submission.alizeFeedback = feedbackText.slice(0, 4000);
    submission.status = 'reviewed';
    submission.reviewedAt = new Date().toISOString();
    saveDb(db);

    broadcastGlobal({ type: 'toolbox:submission-updated', submission });
    res.json({ submission });
  });

  app.get('/api/toolbox/video/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^clip_[a-f0-9-]+\.(webm|mp4|mov)$/.test(filename)) {
      res.status(400).json({ error: 'Invalid video clip identifier.' });
      return;
    }

    // Support Bearer token OR signed query accessToken for <video src> streaming
    let user = getUserFromRequest(req);
    if (!user && typeof req.query.accessToken === 'string') {
      const verified = verifySessionToken(req.query.accessToken);
      if (verified) user = toAuthUser(verified.uid);
    }

    const db = loadDb();
    const submission = db.toolboxSubmissions.find((s) => s.videoUrl === `/api/toolbox/video/${filename}`);
    if (!submission) {
      res.status(404).json({ error: 'Video clip not found.' });
      return;
    }

    const isFaculty = user && (user.role === 'owner' || user.role === 'teacher');
    const isOwnerStudent =
      user &&
      (submission.studentId === user.id || submission.studentEmail.toLowerCase() === user.email.toLowerCase());

    if (!isFaculty && !isOwnerStudent) {
      res.status(403).json({ error: 'Authorized access required to stream this performance video.' });
      return;
    }

    const filePath = path.resolve(TOOLBOX_VIDEO_DIR, filename);
    if (!filePath.startsWith(TOOLBOX_VIDEO_DIR + path.sep) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'Video file missing.' });
      return;
    }

    const stat = fs.statSync(filePath);
    const contentType = filename.endsWith('.mp4')
      ? 'video/mp4'
      : filename.endsWith('.mov')
      ? 'video/quicktime'
      : 'video/webm';

    const range = req.headers.range;
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      if (Number.isNaN(start) || start >= stat.size || end >= stat.size) {
        res.status(416).send('Requested range not satisfiable');
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
      });
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath).pipe(res);
  });

  // --- Vite Dev / Production Static Serving ---
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    globalWsClients.add(ws);
    let currentRoomId: string | null = null;
    let clientMeta = { displayName: 'Guest', role: 'student' };

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type: string;
          roomId?: string;
          displayName?: string;
          role?: string;
          payload?: unknown;
        };

        if (msg.type === 'join-room' && msg.roomId) {
          currentRoomId = msg.roomId;
          clientMeta = {
            displayName: String(msg.displayName || 'Participant').slice(0, 60),
            role: String(msg.role || 'student'),
          };
          if (!roomClients.has(currentRoomId)) {
            roomClients.set(currentRoomId, new Set());
          }
          const peers = roomClients.get(currentRoomId)!;
          const existingCount = peers.size;
          peers.add({ ws, ...clientMeta });

          ws.send(
            JSON.stringify({
              type: 'room-joined',
              roomId: currentRoomId,
              peerCount: existingCount,
              peers: Array.from(peers).map((p) => ({ displayName: p.displayName, role: p.role })),
            })
          );

          for (const peer of peers) {
            if (peer.ws !== ws && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(
                JSON.stringify({
                  type: 'peer-joined',
                  displayName: clientMeta.displayName,
                  role: clientMeta.role,
                })
              );
            }
          }
          return;
        }

        if (
          currentRoomId &&
          [
            'offer',
            'answer',
            'ice-candidate',
            'studio-chat',
            'piano-note',
            'audio-mode',
            'whiteboard-sync',
            'whiteboard-permission',
            'record-fallback-request',
            'record-fallback-response',
            'lesson-remark',
            'lesson-ended-invite',
          ].includes(msg.type)
        ) {
          const peers = roomClients.get(currentRoomId);
          if (!peers) return;
          for (const peer of peers) {
            if (peer.ws !== ws && peer.ws.readyState === WebSocket.OPEN) {
              peer.ws.send(
                JSON.stringify({
                  type: msg.type,
                  sender: clientMeta.displayName,
                  senderRole: clientMeta.role,
                  payload: msg.payload,
                })
              );
            }
          }
        }
      } catch {
        // Ignore malformed socket payloads
      }
    });

    ws.on('close', () => {
      globalWsClients.delete(ws);
      if (currentRoomId && roomClients.has(currentRoomId)) {
        const peers = roomClients.get(currentRoomId)!;
        for (const p of peers) {
          if (p.ws === ws) peers.delete(p);
        }
        for (const p of peers) {
          if (p.ws.readyState === WebSocket.OPEN) {
            p.ws.send(JSON.stringify({ type: 'peer-left', displayName: clientMeta.displayName }));
          }
        }
        if (peers.size === 0) roomClients.delete(currentRoomId);
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Vocal Mastery Voice Studio server running on http://0.0.0.0:${PORT}`);
  });

  // Start automated 24h / 1h / 10m lesson reminder scheduler & 24h Helcim auto-charge cycle
  setInterval(() => {
    void checkUpcomingReminders();
    void evaluateWeeklyAutoCharges();
  }, 30 * 1000);
}

void startServer();
