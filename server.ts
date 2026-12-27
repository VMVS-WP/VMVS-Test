import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { GoogleGenAI } from '@google/genai';
import nodemailer from 'nodemailer';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AuthUser,
  BlockedTimeSlot,
  BookingRecord,
  ForumPost,
  GameProgress,
  GameResultEntry,
  GameSectionId,
  LessonArchive,
  PortalAccessStatus,
  PracticeLogEntry,
  PrepaidLessonCredit,
  VoiceRangeMode,
  PromoCodeRecord,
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
  buildAdminChecklist,
  chargeSavedCardWithHelcim,
  computeAvailableSlots,
  createPaymentScheduleForBooking,
  evaluateDueScheduledPayments,
  isAdminUser,
  isFacultyUser,
  minutesToTime,
  pushNotification,
  recordTransaction,
  timeToMinutes,
  withTeacherSlotLock,
} from './server/adminBilling.ts';
import {
  buildServerGoogleOAuthUrl,
  cacheTeacherClientAccessToken,
  exchangeGoogleAuthCodeForTeacher,
  fetchTeacherGoogleCalendars,
  getValidTeacherGoogleAccessToken,
  GOOGLE_CALENDAR_REQUIRED_SCOPES,
  hasServerGoogleOAuthConfig,
  performTwoWayGoogleSync,
  revokeTeacherGoogleToken,
  syncBookingMutationToGoogle,
} from './server/googleCalendar.ts';
import {
  createValidatedSnapshotJson,
  encryptBackupPayload,
  getSanitizedBackupStatus,
  isBackupEncryptionConfigured,
  maybeRunScheduledDailyBackup,
  runEncryptedDatabaseBackup,
} from './server/backups.ts';
import {
  formatShortName,
  getDbHealthState,
  getLevelForStars,
  hashPassword,
  loadDb,
  saveDb,
  validateDatabaseObject,
  verifyPassword,
} from './server/store.ts';
import {
  addDaysToDateStr,
  computeExact24hBeforeIso,
  isValidTimeZone,
  normalizeTimeZone,
  zonedWallClockToUtcMs,
} from './server/timezone.ts';
import { parseAndValidateVideoUrl } from './src/utils/videoLinks.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOOLBOX_CLIP_PRICE_USD = 15;
const STUDIO_SMS_DISPLAY_NUMBER = process.env.STUDIO_PRACTICE_SMS_NUMBER || '(484) 474-0883';

// Shared server-side Gemini clients (audio transcription requires v1beta on @google/genai >= 3.0.0)
const geminiAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function getTeacherAccountEmail(db: ReturnType<typeof loadDb>, teacher: TeacherProfile): string {
  const teacherUser = db.users.find(
    (u) => u.teacherId === teacher.id || (teacher.id === 'alize' && u.role === 'owner')
  );
  return teacherUser?.email || teacher.calendarEmail || teacher.googleConnectedEmail || '';
}

// Direct video file storage has been discontinued in favor of external YouTube, Vimeo, and Google Drive links.

function loadFirebaseWebApiKey(): string {
  if (process.env.FIREBASE_WEB_API_KEY) return process.env.FIREBASE_WEB_API_KEY;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { apiKey?: string };
      return parsed.apiKey || '';
    }
  } catch {
    // ignore missing/invalid config file
  }
  return '';
}

const FIREBASE_WEB_API_KEY = loadFirebaseWebApiKey();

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
    studentId?: string;
    studentName: string;
    studentEmail: string;
    studentPhone: string;
    password?: string;
    address: StudentAddress;
    format: 'in-person' | 'online';
    date: string;
    startTime: string;
    extraSlots?: { date: string; startTime: string }[];
    useCreditId?: string;
    notes: string;
    bookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly';
    unitRateUsd: number;
    recurringConsentAccepted?: boolean;
    isAsyncVideoCourse?: boolean;
    asyncVideoUrl?: string;
    asyncVideoProvider?: 'youtube' | 'google_drive' | 'vimeo';
    asyncFocusArea?: string;
  };
  originalAmountUsd: number;
  promoCode?: string;
  discountAmountUsd: number;
  amountUsd: number;
  paymentEnvironment: 'production' | 'sandbox';
  isLiveCharge: boolean;
  createdAt: number;
}

const pendingCheckouts = new Map<string, PendingCheckout>();
const pendingCardUpdates = new Map<string, { userId: string; createdAt: number }>();
const googleOAuthPendingStates = new Map<string, { teacherId: string; redirectUri: string; createdAt: number }>();

interface PendingToolboxCheckout {
  checkoutToken: string;
  secretToken?: string;
  draft: {
    studentId?: string;
    studentName: string;
    studentEmail: string;
    exerciseTitle: string;
    repertoireOrFocus: string;
    studentNotes: string;
    externalVideoUrl: string;
    videoProvider: 'youtube' | 'google_drive' | 'vimeo';
  };
  createdAt: number;
}

const pendingToolboxCheckouts = new Map<string, PendingToolboxCheckout>();
const toolboxConfirmInFlight = new Set<string>();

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

function getLessonTimestampMs(dateStr: string, timeStr: string): number {
  return new Date(`${dateStr}T${timeStr}:00`).getTime();
}

function computeUnitRateUsd(
  service: ServiceItem,
  format: 'in-person' | 'online',
  bookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly'
): number {
  if (service.priceUsd === 0) return 0;
  if (bookingType === 'pack_5') {
    if (format === 'in-person' && typeof service.pack5InPersonPriceUsd === 'number') {
      return Number((service.pack5InPersonPriceUsd / 5).toFixed(2));
    }
    if (format === 'online' && typeof service.pack5OnlinePriceUsd === 'number') {
      return Number((service.pack5OnlinePriceUsd / 5).toFixed(2));
    }
  }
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

function getPaymentEnvironmentInfo(): {
  hasToken: boolean;
  isProductionEnv: boolean;
  isLiveCharge: boolean;
  paymentEnvironment: 'production' | 'sandbox';
  label: string;
} {
  const hasToken = Boolean(process.env.HELCIM_API_TOKEN && process.env.HELCIM_API_TOKEN.trim());
  const isProductionEnv = String(process.env.HELCIM_ENVIRONMENT || '').trim().toLowerCase() === 'production';
  const isLiveCharge = hasToken && isProductionEnv;
  return {
    hasToken,
    isProductionEnv,
    isLiveCharge,
    paymentEnvironment: isLiveCharge ? 'production' : 'sandbox',
    label: isLiveCharge
      ? 'LIVE CHARGE (Real Card)'
      : hasToken
      ? 'Helcim Sandbox / Non-Production'
      : 'Preview Sandbox (No Real Charge)',
  };
}

function parseAndValidateAsyncVideoUrl(
  rawUrl: unknown
): { ok: true; url: string; provider: 'youtube' | 'google_drive' | 'vimeo' } | { ok: false; error: string } {
  const res = parseAndValidateVideoUrl(rawUrl);
  if (!res.ok) return res;
  return { ok: true, url: res.url, provider: res.provider };
}

function validateAndComputePromo(
  db: ReturnType<typeof loadDb>,
  rawCode: unknown,
  originalAmountUsd: number,
  customerEmail: string,
  isAdminBypass = false
): {
  valid: boolean;
  code?: string;
  promo?: PromoCodeRecord;
  originalAmountUsd: number;
  discountAmountUsd: number;
  finalAmountUsd: number;
  message: string;
} {
  const safeOriginal = Math.max(0, Number(originalAmountUsd.toFixed(2)));
  const cleanCode = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
  if (!cleanCode) {
    return {
      valid: false,
      originalAmountUsd: safeOriginal,
      discountAmountUsd: 0,
      finalAmountUsd: safeOriginal,
      message: 'Enter a promo code.',
    };
  }
  if (safeOriginal <= 0) {
    return {
      valid: false,
      code: cleanCode,
      originalAmountUsd: 0,
      discountAmountUsd: 0,
      finalAmountUsd: 0,
      message: 'Promo codes do not apply to complimentary or $0.00 bookings.',
    };
  }
  const promo = (db.promoCodes || []).find((p) => p.code.toUpperCase() === cleanCode);
  if (!promo) {
    return {
      valid: false,
      code: cleanCode,
      originalAmountUsd: safeOriginal,
      discountAmountUsd: 0,
      finalAmountUsd: safeOriginal,
      message: `Promo code "${cleanCode}" was not found.`,
    };
  }
  if (!promo.enabled) {
    return {
      valid: false,
      code: cleanCode,
      originalAmountUsd: safeOriginal,
      discountAmountUsd: 0,
      finalAmountUsd: safeOriginal,
      message: `Promo code "${cleanCode}" is currently disabled.`,
    };
  }
  if (promo.expiresAt) {
    const expMs = new Date(promo.expiresAt).getTime();
    if (!Number.isNaN(expMs) && Date.now() > expMs) {
      return {
        valid: false,
        code: cleanCode,
        originalAmountUsd: safeOriginal,
        discountAmountUsd: 0,
        finalAmountUsd: safeOriginal,
        message: `Promo code "${cleanCode}" has expired.`,
      };
    }
  }
  if (promo.maxRedemptions > 0 && promo.redemptionCount >= promo.maxRedemptions) {
    return {
      valid: false,
      code: cleanCode,
      originalAmountUsd: safeOriginal,
      discountAmountUsd: 0,
      finalAmountUsd: safeOriginal,
      message: `Promo code "${cleanCode}" has reached its redemption limit.`,
    };
  }
  const cleanEmail = customerEmail.trim().toLowerCase();
  if (promo.requireAuthorizedAccount && !isAdminBypass) {
    const allowed = (promo.allowedEmails || []).map((e) => e.trim().toLowerCase()).filter(Boolean);
    if (!cleanEmail) {
      return {
        valid: false,
        code: cleanCode,
        originalAmountUsd: safeOriginal,
        discountAmountUsd: 0,
        finalAmountUsd: safeOriginal,
        message: `Enter your authorized email address first to validate "${cleanCode}".`,
      };
    }
    if (allowed.length > 0 && !allowed.includes(cleanEmail)) {
      return {
        valid: false,
        code: cleanCode,
        originalAmountUsd: safeOriginal,
        discountAmountUsd: 0,
        finalAmountUsd: safeOriginal,
        message: `Promo code "${cleanCode}" is restricted to authorized testing accounts.`,
      };
    }
  }
  if (promo.singleUsePerCustomer && cleanEmail && (promo.redeemedByEmails || []).map((e) => e.toLowerCase()).includes(cleanEmail)) {
    return {
      valid: false,
      code: cleanCode,
      originalAmountUsd: safeOriginal,
      discountAmountUsd: 0,
      finalAmountUsd: safeOriginal,
      message: `Promo code "${cleanCode}" has already been redeemed by ${cleanEmail}.`,
    };
  }

  let finalAmountUsd = safeOriginal;
  if (typeof promo.fixedFinalPriceUsd === 'number' && promo.fixedFinalPriceUsd >= 0) {
    finalAmountUsd = Math.min(safeOriginal, Number(promo.fixedFinalPriceUsd.toFixed(2)));
  } else if (typeof promo.discountPercent === 'number' && promo.discountPercent > 0) {
    const pct = Math.min(100, promo.discountPercent);
    finalAmountUsd = Math.max(0, Number((safeOriginal * (1 - pct / 100)).toFixed(2)));
  } else if (typeof promo.discountAmountUsd === 'number' && promo.discountAmountUsd > 0) {
    finalAmountUsd = Math.max(0, Number((safeOriginal - promo.discountAmountUsd).toFixed(2)));
  }
  const discountAmountUsd = Number(Math.max(0, safeOriginal - finalAmountUsd).toFixed(2));
  return {
    valid: true,
    code: promo.code.toUpperCase(),
    promo,
    originalAmountUsd: safeOriginal,
    discountAmountUsd,
    finalAmountUsd,
    message: `Promo "${promo.code}" applied! You save $${discountAmountUsd.toFixed(2)} — final total $${finalAmountUsd.toFixed(2)} USD.`,
  };
}

function isTrialBookingRecord(b: BookingRecord): boolean {
  return (
    b.serviceId === 'consult' ||
    /consult|trial/i.test(b.serviceName) ||
    (b.paymentStatus === 'complimentary' && b.promoCode?.toUpperCase() !== 'HELCIMFREE')
  );
}

function computeStudentPortalAccess(user: AuthUser): PortalAccessStatus {
  if (isFacultyUser(user)) {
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
  const hasToolboxSub = Boolean(storedUser?.toolboxSubscribed);
  const hasHelcimFree =
    Boolean(storedUser?.helcimFreeActivatedAt) ||
    myBookings.some((b) => b.promoCode?.toUpperCase() === 'HELCIMFREE');

  const nowMs = Date.now();
  const twentyFourHoursMs = 24 * 60 * 60 * 1000;
  const sixMonthsMs = 183 * 24 * 60 * 60 * 1000;

  // Paid (non-trial) lessons
  const paidBookings = myBookings.filter((b) => !isTrialBookingRecord(b));
  let latestPaidLessonMs = 0;
  let latestLessonDateStr = storedUser?.lastLessonDate;

  for (const bk of paidBookings) {
    const ms = getLessonTimestampMs(bk.date, bk.startTime);
    if (!Number.isNaN(ms) && ms > latestPaidLessonMs) {
      latestPaidLessonMs = ms;
      latestLessonDateStr = bk.date;
    }
  }

  // Fallback for legacy users who had lastLessonDate set without a trial booking
  const trialBookings = myBookings.filter((b) => isTrialBookingRecord(b));
  if (paidBookings.length === 0 && trialBookings.length === 0 && storedUser?.lastLessonDate) {
    const legacyMs = new Date(storedUser.lastLessonDate).getTime();
    if (!Number.isNaN(legacyMs)) latestPaidLessonMs = legacyMs;
  }

  const hasRecentOrUpcomingPaidLesson =
    (latestPaidLessonMs > 0 && nowMs - latestPaidLessonMs <= sixMonthsMs) ||
    hasPrepaidCredits ||
    hasToolboxSub ||
    hasHelcimFree;

  if (hasRecurringActive || hasRecentOrUpcomingPaidLesson) {
    return {
      locked: false,
      hasRecurringActive,
      lastLessonDate: latestLessonDateStr,
    };
  }

  // Check 24-hour trial portal window after booking a trial / consultation
  if (trialBookings.length > 0 || storedUser?.trialPortalActivatedAt) {
    const trialStartMs = storedUser?.trialPortalActivatedAt
      ? new Date(storedUser.trialPortalActivatedAt).getTime()
      : Math.max(...trialBookings.map((b) => new Date(b.createdAt).getTime()));
    const expiresMs = trialStartMs + twentyFourHoursMs;
    if (!Number.isNaN(trialStartMs) && nowMs <= expiresMs) {
      return {
        locked: false,
        hasRecurringActive: false,
        isTrialAccess: true,
        trialExpiresAt: new Date(expiresMs).toISOString(),
        betaSubscriptionNote: 'Beta Mode · $12.99/month (Full Launch March 2027)',
        lastLessonDate: latestLessonDateStr,
      };
    }
    const quoteIdx = Math.abs(user.id.charCodeAt(user.id.length - 1) || 0) % FAMOUS_SINGER_QUOTES.length;
    return {
      locked: true,
      hasRecurringActive: false,
      trialExpired: true,
      trialExpiresAt: Number.isNaN(expiresMs) ? undefined : new Date(expiresMs).toISOString(),
      betaSubscriptionNote: 'Beta Mode · $12.99/month (Full Launch March 2027)',
      lastLessonDate: latestLessonDateStr,
      reason:
        'Your 24-hour trial access to the Student Portal has ended! Book a paid lesson for full uninterrupted access, or join our Beta Mode subscription at $12.99/month (full launch opening March 2027).',
      quote: FAMOUS_SINGER_QUOTES[quoteIdx],
    };
  }

  const quoteIdx = Math.abs(user.id.charCodeAt(user.id.length - 1) || 0) % FAMOUS_SINGER_QUOTES.length;
  return {
    locked: true,
    hasRecurringActive: false,
    betaSubscriptionNote: 'Beta Mode · $12.99/month (Full Launch March 2027)',
    lastLessonDate: latestLessonDateStr,
    reason:
      'Your student portal is paused until you have a lesson booked. Book a paid lesson or weekly recurring slot for full access, or explore our Beta Mode subscription at $12.99/month (full launch opening March 2027)!',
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
  const teacher = u.teacherId ? db.teachers.find((t) => t.id === u.teacherId) : undefined;
  return {
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastInitial: u.lastName ? u.lastName.charAt(0).toUpperCase() : '',
    lastName: u.lastName,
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
          recurringConsentAcceptedAt: u.savedPaymentMethod.recurringConsentAcceptedAt,
          savedAt: u.savedPaymentMethod.savedAt,
        }
      : undefined,
    prepaidCredits: u.prepaidCredits?.filter((c) => c.remainingCount > 0),
    hasCompletedTour: Boolean(u.hasCompletedTour),
    toolboxSubscribed: Boolean((u as { toolboxSubscribed?: boolean }).toolboxSubscribed),
    wizardCompleted: teacher ? Boolean(teacher.wizardCompleted) : undefined,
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
    timeZone: normalizeTimeZone(t.timeZone),
    loginEmail: teacherUser?.email || t.calendarEmail,
    googleConnectedEmail: t.googleCalendar?.connected ? t.googleCalendar.email || t.googleConnectedEmail || 'Connected' : '',
    googleSyncStatus: t.googleCalendar?.syncStatus || 'not_connected',
    passwordClaimed: Boolean(teacherUser?.passwordHash),
    wizardCompleted: Boolean(t.wizardCompleted),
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
  windowLabel: 'Initial booking' | '24 hours' | '1 hour' | '10 minutes' | 'Manual test'
) {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === booking.teacherId);
  if (!teacher) return;

  const targetEmail = getTeacherAccountEmail(db, teacher);
  if (!targetEmail) return;
  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const studioLink = `${appUrl}/#studio/${booking.roomId}`;
  const portalLink = `${appUrl}/#teacher`;

  const subject =
    windowLabel === 'Initial booking'
      ? `New Vocal Mastery Lesson Booked: ${booking.studentDisplay} (${booking.date} at ${booking.startTime})`
      : `Vocal Mastery Lesson Reminder (${windowLabel}): ${booking.studentDisplay} at ${booking.startTime}`;
  const heading =
    windowLabel === 'Initial booking'
      ? 'New Vocal Mastery Lesson Scheduled'
      : `Upcoming Vocal Mastery Lesson (${windowLabel})`;
  const html = `
    <div style="font-family: Georgia, serif; color: #18181B; max-width: 580px; margin: 0 auto; padding: 24px; border: 1px solid #E6E1D8;">
      <h2 style="margin: 0 0 12px; color: #09090B;">${escapeHtmlText(heading)}</h2>
      <p style="font-family: sans-serif; line-height: 1.6;">
        Hello ${escapeHtmlText(teacher.name)},<br/><br/>
        You have a confirmed <strong>${escapeHtmlText(booking.serviceName)}</strong> with <strong>${escapeHtmlText(booking.studentDisplay)}</strong> on
        <strong>${escapeHtmlText(booking.date)}</strong> from <strong>${escapeHtmlText(booking.startTime)}</strong> to <strong>${escapeHtmlText(booking.endTime)}</strong> (${escapeHtmlText(booking.format)}).
      </p>
      <p style="font-family: sans-serif; margin: 20px 0;">
        <a href="${studioLink}" style="background: #E8B954; color: #06080D; font-weight: bold; padding: 12px 20px; text-decoration: none; display: inline-block; margin-right: 8px;">
          Enter Video Lesson Room
        </a>
        <a href="${portalLink}" style="background: #06080D; color: #F5E7C8; font-weight: bold; padding: 12px 20px; text-decoration: none; display: inline-block;">
          Open Teacher Portal
        </a>
      </p>
      <p style="font-family: sans-serif; font-size: 13px; color: #57534E;">
        Direct Video Room Link: ${studioLink}<br/>
        Teacher Portal Link: ${portalLink}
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

  const targetEmail = getTeacherAccountEmail(db, teacher);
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

async function dispatchStudentRetentionEmail(archive: LessonArchive, kind: 'ended' | 'day5') {
  const db = loadDb();
  const studentEmail =
    archive.studentEmail ||
    db.bookings.find((b) => b.roomId === archive.roomId)?.studentEmail ||
    db.users.find((u) => u.id === archive.studentId)?.email ||
    '';
  if (!studentEmail) return;

  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;
  const portalLink = `${appUrl}/#portal`;
  const subject =
    kind === 'ended'
      ? `Your Lesson Recording & AI Notes Are Ready (${archive.date}) — Download Within 7 Days`
      : `Reminder (2 Days Left): Download Your ${archive.date} Lesson Recording & AI Notes`;
  const leadText =
    kind === 'ended'
      ? `Your <strong>${escapeHtmlText(archive.serviceName)}</strong> with <strong>${escapeHtmlText(archive.teacherName)}</strong> on <strong>${escapeHtmlText(archive.date)}</strong> has concluded.`
      : `This is a friendly Day 5 reminder regarding your <strong>${escapeHtmlText(archive.serviceName)}</strong> with <strong>${escapeHtmlText(archive.teacherName)}</strong> on <strong>${escapeHtmlText(archive.date)}</strong>.`;

  const html = `
    <div style="font-family: Georgia, serif; color: #18181B; max-width: 580px; margin: 0 auto; padding: 24px; border: 1px solid #E6E1D8;">
      <h2 style="margin: 0 0 12px; color: #09090B;">${kind === 'ended' ? 'Download Your Lesson Files Within 7 Days' : '2 Days Left to Download Your Lesson Files'}</h2>
      <p style="font-family: sans-serif; line-height: 1.6;">
        Hello ${escapeHtmlText(archive.studentDisplay || 'Vocalist')},<br/><br/>
        ${leadText} Please log in to your Student Portal to download your lesson video recording and full AI-transcribed notes (labeled with Teacher &amp; Student) <strong>before 7 days after your lesson</strong>.
      </p>
      <p style="font-family: sans-serif; background: #FEF2F2; border-left: 3px solid #DC2626; padding: 12px; color: #991B1B; font-size: 13px;">
        <strong>Retention Policy:</strong> Recordings and full transcripts are automatically and permanently deleted 7 days after your lesson ends. A brief 3-sentence highlight summary remains in your Student Portal for 90 days.
      </p>
      <p style="font-family: sans-serif; margin: 20px 0;">
        <a href="${portalLink}" style="background: #E8B954; color: #06080D; font-weight: bold; padding: 12px 20px; text-decoration: none; display: inline-block;">
          Open Student Portal &amp; Download Files
        </a>
      </p>
    </div>
  `;

  let channel: ReminderLog['channel'] = 'in_app_queue';
  try {
    const sentSmtp = await sendSmtpReminderEmail({ to: studentEmail, subject, html });
    if (sentSmtp) channel = 'smtp';
  } catch (err) {
    console.error('SMTP student retention email warning:', err);
  }

  const booking = db.bookings.find((b) => b.roomId === archive.roomId);
  const logEntry: ReminderLog = {
    id: `rem_${crypto.randomUUID().slice(0, 8)}`,
    bookingId: booking?.id || archive.roomId,
    teacherId: booking?.teacherId || 'alize',
    teacherEmail: studentEmail,
    studentDisplay: archive.studentDisplay,
    lessonDateTime: archive.date,
    windowLabel: kind === 'ended' ? 'Lesson ended (Student 7-day notice)' : 'Day 5 (Student 7-day notice)',
    channel,
    recipientType: 'student',
    recipientContact: studentEmail,
    messagePreview: 'Download recording and AI transcript within 7 days before permanent deletion.',
    studioLink: portalLink,
    sentAt: new Date().toISOString(),
  };

  db.reminderLogs.unshift(logEntry);
  if (db.reminderLogs.length > 150) db.reminderLogs.length = 150;
  saveDb(db);

  broadcastGlobal({
    type: 'reminder:dispatched',
    reminder: logEntry,
    emailPayload: { to: studentEmail, subject, html },
  });
}

async function runLessonRetentionCleanup() {
  const db = loadDb();
  const nowMs = Date.now();
  const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;
  let modified = false;

  for (const arch of db.lessonArchives) {
    if (!arch.lessonEndedAt) continue;
    const endedMs = new Date(arch.lessonEndedAt).getTime();
    if (Number.isNaN(endedMs)) continue;
    const ageMs = nowMs - endedMs;

    // Day 5 student email warning
    if (ageMs >= FIVE_DAYS_MS && ageMs < SEVEN_DAYS_MS && !arch.day5ReminderSentAt && !arch.dataDeletedAt) {
      arch.day5ReminderSentAt = new Date().toISOString();
      modified = true;
      await dispatchStudentRetentionEmail(arch, 'day5');
    }

    // Day 7 auto-deletion of full transcript + full structured notes (external video links are preserved; no video files are deleted from disk)
    if (ageMs >= SEVEN_DAYS_MS && !arch.dataDeletedAt) {
      if (arch.recordingUrl && arch.recordingUrl.startsWith('/api/')) {
        arch.recordingUrl = undefined;
        arch.recordingFilename = undefined;
        arch.recordingMimeType = undefined;
      }
      arch.aiTranscript = '';
      arch.aiStructuredNotes = '';
      arch.dataDeletedAt = new Date().toISOString();
      arch.updatedAt = new Date().toISOString();
      modified = true;
    }

    // Day 90 auto-deletion of the 3-sentence highlight summary
    if (ageMs >= NINETY_DAYS_MS && arch.summaryHighlight3Sentences) {
      arch.summaryHighlight3Sentences = undefined;
      arch.updatedAt = new Date().toISOString();
      modified = true;
    }
  }

  if (modified) saveDb(db);
}

let lastEngagementSweepMs = 0;

async function checkTrialAndMonthlyQuotes() {
  const nowMs = Date.now();
  // Run once every 15 minutes inside the background loop
  if (nowMs - lastEngagementSweepMs < 15 * 60 * 1000) return;
  lastEngagementSweepMs = nowMs;

  const db = loadDb();
  const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const studioUrl = process.env.APP_URL || 'https://vocalmasteryvoicestudio.help';
  let modified = false;

  for (const stu of db.users) {
    if (stu.role !== 'student' || !stu.email) continue;

    const myBookings = db.bookings.filter(
      (b) =>
        b.status !== 'cancelled' &&
        (b.studentId === stu.id || b.studentEmail.toLowerCase() === stu.email.toLowerCase())
    );
    if (myBookings.length === 0) continue;

    // Never bother students with active recurring weekly lessons
    const hasRecurringWeekly = myBookings.some((b) => b.bookingType === 'recurring_weekly');
    const hasPaidActive = myBookings.some(
      (b) =>
        !isTrialBookingRecord(b) &&
        getLessonTimestampMs(b.date, b.startTime) >= nowMs - THIRTY_DAYS_MS
    );
    const hasHelcimFree =
      Boolean(stu.helcimFreeActivatedAt) ||
      myBookings.some((b) => b.promoCode?.toUpperCase() === 'HELCIMFREE');

    const trialBookings = myBookings.filter((b) => isTrialBookingRecord(b));

    // 1) 24-hour trial expiration email encouraging a paid lesson or Beta Mode $12.99/mo subscription (March 2027 full launch)
    if (
      !stu.trialExpiredEmailSentAt &&
      !hasRecurringWeekly &&
      !hasPaidActive &&
      !stu.toolboxSubscribed &&
      !hasHelcimFree &&
      (trialBookings.length > 0 || stu.trialPortalActivatedAt)
    ) {
      const trialStartMs = stu.trialPortalActivatedAt
        ? new Date(stu.trialPortalActivatedAt).getTime()
        : Math.max(...trialBookings.map((b) => new Date(b.createdAt).getTime()));
      if (!Number.isNaN(trialStartMs) && nowMs - trialStartMs >= TWENTY_FOUR_HOURS_MS) {
        const subject = 'Your 24-Hour Trial Access Ended — Continue Your Vocal Journey!';
        const html = `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#111;line-height:1.6;">
            <h2 style="color:#b8860b;">Hi ${stu.firstName}, keep your momentum going!</h2>
            <p>Your <strong>24-hour trial access</strong> to the Vocal Mastery Voice Studio Student Portal has ended.</p>
            <p>To keep full access to Ear Training, Sight-Singing, &ldquo;Simon Sings&rdquo;&trade;, lesson archives, and the studio forum, you can:</p>
            <ul>
              <li><strong>Book a paid voice lesson</strong> (single lesson, 5-pack, or weekly recurring slot for uninterrupted access), OR</li>
              <li><strong>Join our Beta Mode subscription at $12.99/month</strong> (full launch opening <strong>March 2027</strong>).</li>
            </ul>
            <p style="margin:24px 0;">
              <a href="${studioUrl}" style="background:#E8B954;color:#06080D;padding:12px 22px;text-decoration:none;font-weight:bold;">Book a Lesson or Join Beta Mode</a>
            </p>
            <p style="font-size:12px;color:#555;">Warmly,<br/>Alize Francheska Rozsnyai &amp; Vocal Mastery Voice Studio</p>
          </div>
        `;
        let sentViaSmtp = false;
        try {
          sentViaSmtp = await sendSmtpReminderEmail({ to: stu.email, subject, html });
        } catch (err) {
          console.error('Trial expiration email failed:', err);
        }
        db.reminderLogs.unshift({
          id: `rem_${crypto.randomUUID().slice(0, 8)}`,
          bookingId: trialBookings[0]?.id || 'trial',
          teacherId: trialBookings[0]?.teacherId || 'alize',
          teacherEmail: '',
          studentDisplay: formatShortName(stu.firstName, stu.lastName),
          lessonDateTime: new Date().toISOString().slice(0, 16).replace('T', ' '),
          windowLabel: '24h trial expired (Student Email)',
          channel: sentViaSmtp ? 'smtp' : 'in_app_queue',
          recipientType: 'student',
          recipientContact: stu.email,
          messagePreview: '24h trial expired — invited to book a paid lesson or Beta Mode ($12.99/mo, full launch March 2027).',
          studioLink: studioUrl,
          sentAt: new Date().toISOString(),
        });
        stu.trialExpiredEmailSentAt = new Date().toISOString();
        modified = true;
      }
    }

    // 2) Monthly inspirational singer quote email (for users who booked a consult or lesson, no recurring weekly lessons, and 30+ days without a lesson)
    if (!hasRecurringWeekly) {
      const latestAnyLessonMs = Math.max(
        ...myBookings.map((b) => {
          const ts = getLessonTimestampMs(b.date, b.startTime);
          return Number.isNaN(ts) ? new Date(b.createdAt).getTime() : ts;
        })
      );
      const lastSentMs = stu.lastMonthlyQuoteEmailSentAt
        ? new Date(stu.lastMonthlyQuoteEmailSentAt).getTime()
        : 0;
      const idleSinceMs = Math.max(latestAnyLessonMs, 0);

      if (
        idleSinceMs > 0 &&
        nowMs - idleSinceMs >= THIRTY_DAYS_MS &&
        nowMs - Math.max(lastSentMs, idleSinceMs) >= THIRTY_DAYS_MS
      ) {
        const quoteIdx = (stu.monthlyQuoteCount || 0) % FAMOUS_SINGER_QUOTES.length;
        const quote = FAMOUS_SINGER_QUOTES[quoteIdx];
        const subject = `Don't Give Up on Your Voice — A Note from Vocal Mastery Voice Studio`;
        const html = `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#111;line-height:1.6;">
            <h2 style="color:#b8860b;">Hi ${stu.firstName}, don't give up on your dreams!</h2>
            <p>It has been a month since your last session with Vocal Mastery Voice Studio. We believe in your voice, your goals, and what you are capable of achieving.</p>
            <blockquote style="border-left:4px solid #E8B954;padding:12px 18px;background:#faf7f0;margin:20px 0;font-style:italic;">
              &ldquo;${quote.text}&rdquo;
              <br/><strong style="font-style:normal;color:#8a6508;">— ${quote.author}</strong>
            </blockquote>
            <p>Whenever you are ready to step back into the studio, we would love to help you reach your next breakthrough. Book a voice lesson anytime—or explore our <strong>Beta Mode subscription ($12.99/month, full launch opening March 2027)</strong>.</p>
            <p style="margin:24px 0;">
              <a href="${studioUrl}" style="background:#E8B954;color:#06080D;padding:12px 22px;text-decoration:none;font-weight:bold;">Book Your Next Lesson</a>
            </p>
            <p style="font-size:12px;color:#555;">Cheering you on,<br/>Vocal Mastery Voice Studio</p>
          </div>
        `;
        let sentViaSmtp = false;
        try {
          sentViaSmtp = await sendSmtpReminderEmail({ to: stu.email, subject, html });
        } catch (err) {
          console.error('Monthly quote email failed:', err);
        }
        db.reminderLogs.unshift({
          id: `rem_${crypto.randomUUID().slice(0, 8)}`,
          bookingId: myBookings[0].id,
          teacherId: myBookings[0].teacherId,
          teacherEmail: '',
          studentDisplay: formatShortName(stu.firstName, stu.lastName),
          lessonDateTime: new Date().toISOString().slice(0, 16).replace('T', ' '),
          windowLabel: 'Monthly inspirational quote (Student Email)',
          channel: sentViaSmtp ? 'smtp' : 'in_app_queue',
          recipientType: 'student',
          recipientContact: stu.email,
          messagePreview: `"${quote.text}" — ${quote.author}`,
          studioLink: studioUrl,
          sentAt: new Date().toISOString(),
        });
        stu.lastMonthlyQuoteEmailSentAt = new Date().toISOString();
        stu.monthlyQuoteCount = (stu.monthlyQuoteCount || 0) + 1;
        modified = true;
      }
    }
  }

  if (modified) saveDb(db);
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
  app.set('trust proxy', 1);

  // Origin-allowlisted CORS for separated static frontend (e.g. GitHub Pages)
  const defaultAllowedOrigins = [
    'https://vocalmasteryvoicestudio.help',
    'https://www.vocalmasteryvoicestudio.help',
  ];
  const envCorsOrigins = String(process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const envAppOrigin = (() => {
    try {
      return process.env.APP_URL ? new URL(process.env.APP_URL).origin : '';
    } catch {
      return '';
    }
  })();
  const allowedOrigins = new Set<string>([
    ...defaultAllowedOrigins,
    ...envCorsOrigins,
    ...(envAppOrigin ? [envAppOrigin] : []),
    ...(process.env.NODE_ENV !== 'production'
      ? ['http://localhost:3000', 'http://localhost:5173', 'http://127.0.0.1:3000', 'http://127.0.0.1:5173']
      : []),
  ]);

  app.use((req, res, next) => {
    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (requestOrigin && allowedOrigins.has(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    }
    if (req.method === 'OPTIONS') {
      if (requestOrigin && !allowedOrigins.has(requestOrigin)) {
        res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
        return;
      }
      res.status(204).end();
      return;
    }
    next();
  });

  // Tightened global JSON limit (2mb) after removing direct video uploads.
  // AI audio transcription (/api/ai/transcribe-lesson) uses its own scoped parser below.
  app.use((req, res, next) => {
    if (req.path === '/api/ai/transcribe-lesson') {
      next();
      return;
    }
    express.json({
      limit: '2mb',
      verify: (reqObj, _resObj, buf) => {
        (reqObj as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })(req, res, next);
  });
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));

  // Health check for Render / uptime monitoring (verifies DB availability & backup health without exposing secrets or student data)
  app.get('/api/health', (_req, res) => {
    const envInfo = getPaymentEnvironmentInfo();
    let dbOk = false;
    try {
      const db = loadDb();
      dbOk = validateDatabaseObject(db).valid;
    } catch {
      dbOk = false;
    }
    const dbHealth = getDbHealthState();
    const backup = getSanitizedBackupStatus();
    const isHealthy = dbOk && dbHealth.status !== 'error';

    res.status(isHealthy ? 200 : 503).json({
      ok: isHealthy,
      service: 'vocal-mastery-api',
      timestamp: new Date().toISOString(),
      dbStatus: dbOk ? dbHealth.status : 'error',
      dbLastSavedAt: dbHealth.lastSavedAt || null,
      backupStatus: backup.status,
      lastSuccessfulBackupAt: backup.lastSuccessfulBackupAt || null,
      backupR2Configured: backup.r2Configured,
      backupEncryptionConfigured: backup.encryptionConfigured,
      helcimConfigured: Boolean(process.env.HELCIM_API_TOKEN && process.env.HELCIM_API_TOKEN.trim()),
      webhookVerificationConfigured: Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN?.trim()),
      paymentEnvironment: envInfo.paymentEnvironment,
      isLiveCharge: envInfo.isLiveCharge,
      directVideoUploads: 'disabled',
    });
  });

  // --- Public Studio Data ---
  app.get('/api/studio/public', (_req, res) => {
    const db = loadDb();
    res.json({
      teachers: db.teachers.filter((t) => t.isActive).map(sanitizeTeacherPublic),
      services: db.services.filter((s) => s.isActive !== false),
      bookingPolicies: db.bookingPolicies,
      helcimConfigured: Boolean(process.env.HELCIM_API_TOKEN),
      helcimEnvironment: db.integrationConfig?.helcimEnvironment || 'sandbox',
      masterAdminConfigured: Boolean(
        db.integrationConfig?.masterAdminConfigured ||
          db.users.some((u) => (u.role === 'owner' || u.role === 'admin') && Boolean(u.passwordHash))
      ),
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
    const excludeBookingId = typeof req.query.excludeBookingId === 'string' ? req.query.excludeBookingId : undefined;
    const duration = Math.max(15, Math.min(180, Number(req.query.duration || 60)));
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found' });
      return;
    }
    const slots = computeAvailableSlots(teacher, date, duration, excludeBookingId);
    res.json({
      teacherId,
      date,
      duration,
      timeZone: normalizeTimeZone(teacher.timeZone),
      slots,
    });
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

  // --- Master Administrator Bootstrap & Auth Endpoints ---
  app.get('/api/admin/bootstrap-status', (_req, res) => {
    const db = loadDb();
    const adminUser = db.users.find((u) => u.role === 'owner' || u.role === 'admin');
    const configured = Boolean(db.integrationConfig?.masterAdminConfigured || adminUser?.passwordHash);
    res.json({
      masterAdminConfigured: configured,
      adminEmailHint: adminUser?.email || db.integrationConfig?.masterAdminEmail || 'alizesoprano@gmail.com',
    });
  });

  app.post('/api/admin/bootstrap', (req, res) => {
    const caller = getUserFromRequest(req);
    const db = loadDb();
    const adminUser = db.users.find((u) => u.role === 'owner' || u.role === 'admin');
    const alreadyConfigured = Boolean(db.integrationConfig?.masterAdminConfigured || adminUser?.passwordHash);

    if (alreadyConfigured && !isAdminUser(caller)) {
      res.status(403).json({
        error: 'Master Administrator is already configured. Sign in as the Master Administrator to update admin settings.',
      });
      return;
    }

    const { email, password, firstName, lastName } = req.body || {};
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      res.status(400).json({ error: 'Enter a valid Master Administrator email address.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Master Administrator password must be at least 8 characters.' });
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    const targetAdmin = caller && isAdminUser(caller)
      ? db.users.find((u) => u.id === caller.id) || adminUser
      : adminUser;

    if (targetAdmin) {
      targetAdmin.email = cleanEmail;
      if (typeof firstName === 'string' && firstName.trim()) targetAdmin.firstName = firstName.trim();
      if (typeof lastName === 'string' && lastName.trim()) targetAdmin.lastName = lastName.trim();
      targetAdmin.passwordHash = hashPassword(password);
      targetAdmin.role = targetAdmin.role === 'admin' ? 'admin' : 'owner';
      db.integrationConfig.masterAdminConfigured = true;
      db.integrationConfig.masterAdminEmail = cleanEmail;
      db.integrationConfig.updatedAt = new Date().toISOString();
      saveDb(db);
      const token = signSessionToken(targetAdmin.id);
      res.json({ token, user: toAuthUser(targetAdmin.id), masterAdminConfigured: true });
      return;
    }

    const id = `usr_admin_${crypto.randomUUID().slice(0, 8)}`;
    db.users.unshift({
      id,
      email: cleanEmail,
      firstName: typeof firstName === 'string' && firstName.trim() ? firstName.trim() : 'Alize',
      lastName: typeof lastName === 'string' && lastName.trim() ? lastName.trim() : 'Rozsnyai',
      role: 'owner',
      teacherId: 'alize',
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    });
    db.integrationConfig.masterAdminConfigured = true;
    db.integrationConfig.masterAdminEmail = cleanEmail;
    db.integrationConfig.updatedAt = new Date().toISOString();
    saveDb(db);
    const token = signSessionToken(id);
    res.json({ token, user: toAuthUser(id), masterAdminConfigured: true });
  });

  // --- Client & Teacher Authentication + Forgot Password ---
  app.post('/api/auth/register', (req, res) => {
    const { email, password, firstName, lastName, phone, address } = req.body || {};
    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      typeof firstName !== 'string' ||
      typeof lastName !== 'string'
    ) {
      res.status(400).json({ error: 'First name, last name, email, and password are required.' });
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
    const cleanAddress: StudentAddress | undefined =
      address && typeof address === 'object' && address.street
        ? {
            street: String(address.street || '').trim().slice(0, 200),
            unit: typeof address.unit === 'string' && address.unit.trim() ? address.unit.trim().slice(0, 60) : undefined,
            city: String(address.city || '').trim().slice(0, 100),
            state: String(address.state || '').trim().slice(0, 60),
            postalCode: String(address.postalCode || '').trim().slice(0, 30),
            country: String(address.country || 'United States').trim().slice(0, 60),
          }
        : undefined;
    const newUser = {
      id,
      email: cleanEmail,
      firstName: firstName.trim().slice(0, 60),
      lastName: lastName.trim().slice(0, 60),
      role: 'student' as const, // Strict privilege check: public registration always creates client/student
      phone: typeof phone === 'string' && phone.trim() ? phone.trim().slice(0, 40) : undefined,
      address: cleanAddress,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    db.users.push(newUser);

    for (const b of db.bookings) {
      if (b.studentEmail.toLowerCase() === cleanEmail && !b.studentId) {
        b.studentId = id;
      }
    }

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

  // Self-service Teacher Account Registration (triggers 8-step onboarding wizard)
  app.post('/api/auth/register-teacher', (req, res) => {
    const {
      fullName,
      email,
      phone,
      password,
      title,
      credentials,
      bio,
      specialties,
      imageUrl,
      serviceIdsOffered,
      teachesInPerson,
      timeZone,
    } = req.body || {};

    if (typeof fullName !== 'string' || !fullName.trim() || typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Full name, email, and password are required to register a teacher account.' });
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters.' });
      return;
    }

    const db = loadDb();
    if (db.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
      return;
    }

    const parts = fullName.trim().split(/\s+/);
    const firstName = parts[0] || 'Faculty';
    const lastName = parts.slice(1).join(' ');
    const teacherId = `teacher_${crypto.randomUUID().slice(0, 6)}`;
    const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
    const resolvedTz = normalizeTimeZone(typeof timeZone === 'string' ? timeZone : 'America/New_York');

    const safeImg =
      typeof imageUrl === 'string' &&
      (imageUrl.startsWith('/') || imageUrl.startsWith('https://') || imageUrl.startsWith('data:image/'))
        ? imageUrl.slice(0, 200000)
        : '/studio/logo.png';

    const newTeacher: TeacherProfile = {
      id: teacherId,
      name: fullName.trim().slice(0, 120),
      shortName: formatShortName(firstName, lastName),
      title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 140) : 'Voice Faculty',
      credentials:
        typeof credentials === 'string' && credentials.trim()
          ? credentials.trim().slice(0, 240)
          : 'Vocal Mastery Voice Studio Faculty',
      specialties: Array.isArray(specialties)
        ? specialties.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
        : ['Voice Lessons', 'Body Mapping'],
      bio:
        typeof bio === 'string' && bio.trim()
          ? bio.trim().slice(0, 1200)
          : `${fullName.trim()} teaches private vocal instruction at Vocal Mastery Voice Studio.`,
      imageUrl: safeImg,
      calendarEmail: cleanEmail,
      timeZone: resolvedTz,
      googleConnectedEmail: '',
      googleCalendar: {
        connected: false,
        email: '',
        calendarId: 'primary',
        calendarName: '',
        availableCalendars: [],
        syncStatus: 'not_connected',
      },
      weeklyHours: db.teachers[0]?.weeklyHours.map((d) => ({
        ...d,
        periods: d.periods?.map((p) => ({ ...p })) || [{ id: `p_${d.dayIndex}`, startTime: d.startTime, endTime: d.endTime }],
      })) || [],
      breaks: [],
      timeOff: [],
      blockedSlots: [],
      teachesInPerson: teachesInPerson !== false,
      phone: typeof phone === 'string' && phone.trim() ? phone.trim().slice(0, 40) : undefined,
      wizardCompleted: false,
      isActive: true,
    };

    db.teachers.push(newTeacher);
    db.users.push({
      id: userId,
      email: cleanEmail,
      firstName,
      lastName,
      role: 'teacher', // Strictly teacher, never admin/owner
      teacherId,
      phone: newTeacher.phone,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    });

    const selectedServiceIds = Array.isArray(serviceIdsOffered)
      ? serviceIdsOffered.map(String)
      : db.services.filter((s) => s.id !== 'piano-30').map((s) => s.id);
    for (const s of db.services) {
      if (selectedServiceIds.includes(s.id) && !s.teacherIds.includes(teacherId)) {
        s.teacherIds.push(teacherId);
      }
    }

    pushNotification(db, {
      recipientType: 'admin',
      category: 'booking_created',
      title: 'New Teacher Registered',
      message: `${newTeacher.name} (${cleanEmail}) registered as a teacher and entered onboarding wizard.`,
    });

    saveDb(db);
    const token = signSessionToken(userId);
    res.json({
      token,
      user: toAuthUser(userId),
      teacher: newTeacher,
    });
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Enter a valid account email address.' });
      return;
    }
    const db = loadDb();
    const user = db.users.find((u) => u.email.toLowerCase() === email);
    if (!user) {
      res.json({
        ok: true,
        deliveryMethod: 'none',
        message: 'If an account matches that email, a password reset link has been sent.',
      });
      return;
    }
    const code = String(crypto.randomInt(100000, 999999));
    const rawToken = crypto.randomBytes(32).toString('hex');
    const linkTokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const resetId = crypto.randomUUID().slice(0, 12);
    db.passwordResetTokens[email] = {
      userId: user.id,
      email,
      code,
      linkTokenHash,
      expiresAt: Date.now() + 20 * 60 * 1000,
    };
    saveDb(db);

    const appBase = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const resetUrl = `${appBase}/#reset-password?token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(email)}`;

    let sentEmail = false;
    try {
      sentEmail = await sendSmtpReminderEmail({
        to: email,
        subject: 'Vocal Mastery Voice Studio — Reset Your Password',
        html: [
          `<div style="font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#09090b;color:#f4f4f5;border-radius:12px;">`,
          `<h2 style="margin:0 0 12px;color:#97ecfa;">Reset Your Vocal Mastery Password</h2>`,
          `<p style="font-size:14px;line-height:1.5;color:#d4d4d8;">We received a request to reset the password for <strong>${escapeHtmlText(email)}</strong>. Click the secure button below to choose a new password (expires in 20 minutes):</p>`,
          `<p style="margin:22px 0;"><a href="${escapeHtmlText(resetUrl)}" style="display:inline-block;padding:12px 22px;background:#97ecfa;color:#09090b;font-weight:700;text-decoration:none;border-radius:999px;">Reset My Password</a></p>`,
          `<p style="font-size:12px;color:#a1a1aa;">Or enter this backup verification code in the sign-in window: <strong style="color:#fff;">${code}</strong></p>`,
          `<p style="font-size:12px;color:#71717a;">If you did not request this change, you can safely ignore this email.</p>`,
          `</div>`,
        ].join(''),
      });
    } catch {
      sentEmail = false;
    }

    res.json({
      ok: true,
      resetId,
      deliveryMethod: sentEmail ? 'smtp' : 'smtp_not_configured',
      previewResetUrl: !sentEmail && process.env.NODE_ENV !== 'production' ? resetUrl : undefined,
      previewCode: !sentEmail && process.env.NODE_ENV !== 'production' ? code : undefined,
      message: sentEmail
        ? `A password reset link was emailed to ${email}. Click the link in your inbox (or use the backup 6-digit code) within 20 minutes.`
        : 'SMTP email is not configured on this server yet, so an email could not be dispatched. Configure SMTP_HOST, SMTP_USER, and SMTP_PASS in Secrets to send live reset emails.',
    });
  });

  app.post('/api/auth/reset-password', (req, res) => {
    const { email, code, token, newPassword } = req.body || {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const hasToken = typeof token === 'string' && token.trim().length > 0;
    const hasCode = typeof code === 'string' && code.trim().length > 0;
    if (!cleanEmail || (!hasToken && !hasCode) || typeof newPassword !== 'string' || newPassword.length < 6) {
      res.status(400).json({ error: 'Valid email, reset link token (or 6-digit code), and new password (6+ chars) are required.' });
      return;
    }
    const db = loadDb();
    const tokenRec = db.passwordResetTokens[cleanEmail];
    if (!tokenRec || tokenRec.expiresAt < Date.now()) {
      res.status(400).json({ error: 'This password reset link or code has expired. Please request a new reset email.' });
      return;
    }

    let valid = false;
    if (hasToken && tokenRec.linkTokenHash) {
      const providedHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
      const a = Buffer.from(providedHash, 'hex');
      const b = Buffer.from(tokenRec.linkTokenHash, 'hex');
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (hasCode) {
      valid = tokenRec.code === code.trim();
    }

    if (!valid) {
      res.status(400).json({ error: 'Invalid or already-used reset link or verification code.' });
      return;
    }
    const user = db.users.find((u) => u.id === tokenRec.userId);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    delete db.passwordResetTokens[cleanEmail];
    saveDb(db);
    const sessionToken = signSessionToken(user.id);
    res.json({ ok: true, token: sessionToken, user: toAuthUser(user.id) });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password, teacherId } = req.body || {};
    if (typeof password !== 'string' || (!email && !teacherId)) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const db = loadDb();
    let user = cleanEmail ? db.users.find((u) => u.email.toLowerCase() === cleanEmail) : undefined;
    if (!user && typeof teacherId === 'string' && teacherId) {
      user = db.users.find((u) => u.teacherId === teacherId);
    }
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' });
      return;
    }
    if (!user.passwordHash) {
      res.status(409).json({
        error: 'This faculty account has not set a studio password yet. Use "Set First-Time Password" below or sign in with Google.',
        needsClaim: true,
        teacherId: user.teacherId,
      });
      return;
    }
    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({
        error: 'Invalid password. Forgot your password?',
        code: 'INVALID_PASSWORD',
      });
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
    if (user.role === 'owner' || user.role === 'admin') {
      db.integrationConfig.masterAdminConfigured = true;
      db.integrationConfig.masterAdminEmail = user.email;
      db.integrationConfig.updatedAt = new Date().toISOString();
    }
    saveDb(db);
    const token = signSessionToken(user.id);
    res.json({ token, user: toAuthUser(user.id) });
  });

  // Verify Google OAuth access token or Firebase Google ID token and issue app session
  app.post('/api/auth/google', async (req, res) => {
    const {
      firebaseIdToken,
      googleAccessToken,
      targetTeacherId,
      registerAsNewTeacher,
      teacherProfile,
    } = req.body || {};

    let verifiedEmail = '';
    let verifiedFlag = false;
    let givenName = '';
    let familyName = '';
    let fullDisplayName = '';

    try {
      if (typeof firebaseIdToken === 'string' && firebaseIdToken) {
        if (!FIREBASE_WEB_API_KEY) {
          res.status(500).json({ error: 'Firebase Web API key is not configured on the server.' });
          return;
        }
        const lookupRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken: firebaseIdToken }),
          }
        );
        if (!lookupRes.ok) {
          res.status(401).json({ error: 'Unable to verify Firebase Google ID token.' });
          return;
        }
        const lookupJson = (await lookupRes.json()) as {
          users?: Array<{ email?: string; emailVerified?: boolean; displayName?: string }>;
        };
        const fbRecord = lookupJson.users?.[0];
        if (!fbRecord?.email) {
          res.status(401).json({ error: 'Firebase Google token missing email.' });
          return;
        }
        verifiedEmail = fbRecord.email;
        verifiedFlag = fbRecord.emailVerified !== false;
        fullDisplayName = fbRecord.displayName || '';
        const parts = fullDisplayName.trim().split(/\s+/).filter(Boolean);
        givenName = parts[0] || '';
        familyName = parts.slice(1).join(' ');
      } else if (typeof googleAccessToken === 'string' && googleAccessToken) {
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
        verifiedEmail = profile.email || '';
        verifiedFlag = Boolean(profile.email_verified);
        givenName = profile.given_name || '';
        familyName = profile.family_name || '';
        fullDisplayName = profile.name || '';
      } else {
        res.status(400).json({ error: 'Missing Google or Firebase authentication token.' });
        return;
      }

      if (!verifiedEmail || !verifiedFlag) {
        res.status(401).json({ error: 'Google account email must be verified.' });
        return;
      }

      const cleanEmail = verifiedEmail.toLowerCase();
      const db = loadDb();

      let user = db.users.find((u) => u.email.toLowerCase() === cleanEmail);
      if (!user && targetTeacherId) {
        const teacher = db.teachers.find((t) => t.id === targetTeacherId);
        // Only link if target teacher hasn't been claimed by another email yet OR email matches calendarEmail
        if (teacher && (!teacher.googleConnectedEmail || teacher.calendarEmail.toLowerCase() === cleanEmail)) {
          teacher.googleConnectedEmail = verifiedEmail;
          teacher.calendarEmail = verifiedEmail;
          user = db.users.find((u) => u.teacherId === teacher.id);
          saveDb(db);
        }
      }
      if (!user) {
        const isStudioOwner =
          cleanEmail === 'alizesoprano@gmail.com' || cleanEmail === 'vocalmasteryvoicestudio@gmail.com';
        if (isStudioOwner) {
          user = db.users.find((u) => u.teacherId === 'alize' || u.role === 'owner');
          if (user) {
            const teacher = db.teachers.find((t) => t.id === (user!.teacherId || 'alize'));
            if (teacher) {
              teacher.googleConnectedEmail = verifiedEmail;
              saveDb(db);
            }
          }
        }
      }

      let createdOrLinkedTeacher: TeacherProfile | undefined;
      if (!user && registerAsNewTeacher) {
        const teacherDisplayName =
          (teacherProfile && typeof teacherProfile.name === 'string' && teacherProfile.name.trim()) ||
          fullDisplayName.trim() ||
          cleanEmail.split('@')[0] ||
          'Voice Faculty';
        const parts = teacherDisplayName.split(/\s+/).filter(Boolean);
        const firstName = parts[0] || givenName || 'Voice';
        const lastName = parts.slice(1).join(' ') || familyName || '';
        const slugBase = teacherDisplayName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 28) || 'faculty';
        const teacherId = `${slugBase}-${crypto.randomUUID().slice(0, 4)}`;
        const userId = `usr_${crypto.randomUUID().slice(0, 10)}`;

        const newTeacher: TeacherProfile = {
          id: teacherId,
          name: teacherDisplayName,
          shortName: formatShortName(firstName, lastName),
          title:
            (teacherProfile && typeof teacherProfile.title === 'string' && teacherProfile.title.trim()) ||
            'Associate Voice Teacher',
          credentials:
            (teacherProfile && typeof teacherProfile.credentials === 'string' && teacherProfile.credentials.trim()) ||
            'Vocal Mastery Voice Studio Faculty',
          specialties:
            Array.isArray(teacherProfile?.specialties) && teacherProfile.specialties.length > 0
              ? teacherProfile.specialties.map(String)
              : ['Vocal Technique', 'Body Mapping', 'Repertoire'],
          bio:
            (teacherProfile && typeof teacherProfile.bio === 'string' && teacherProfile.bio.trim()) ||
            `${teacherDisplayName} is a voice instructor at Vocal Mastery Voice Studio.`,
          imageUrl:
            (teacherProfile && typeof teacherProfile.imageUrl === 'string' && teacherProfile.imageUrl.trim()) ||
            '/studio/logo.png',
          calendarEmail: cleanEmail,
          googleConnectedEmail: verifiedEmail,
          phone:
            teacherProfile && typeof teacherProfile.phone === 'string' ? teacherProfile.phone : undefined,
          timeZone:
            (teacherProfile && typeof teacherProfile.timeZone === 'string' && isValidTimeZone(teacherProfile.timeZone)
              ? teacherProfile.timeZone
              : 'America/New_York'),
          weeklyHours: [
            { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '10:00', endTime: '16:00' },
            { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '09:00', endTime: '18:00' },
            { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '09:00', endTime: '18:00' },
            { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '09:00', endTime: '18:00' },
            { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '09:00', endTime: '18:00' },
            { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '09:00', endTime: '16:00' },
            { dayIndex: 6, dayName: 'Saturday', enabled: false, startTime: '10:00', endTime: '15:00' },
          ],
          breaks: [],
          timeOff: [],
          blockedSlots: [],
          teachesInPerson: Boolean(teacherProfile?.teachesInPerson),
          wizardCompleted: false,
          isActive: true,
          passwordClaimed: true,
        };
        db.teachers.push(newTeacher);
        for (const svc of db.services) {
          if (!svc.teacherIds.includes(teacherId)) svc.teacherIds.push(teacherId);
        }
        user = {
          id: userId,
          email: cleanEmail,
          firstName,
          lastName,
          phone: newTeacher.phone,
          role: 'teacher',
          teacherId,
          createdAt: new Date().toISOString(),
        };
        db.users.push(user);
        saveDb(db);
        createdOrLinkedTeacher = newTeacher;
      }

      if (!user) {
        const id = `usr_${crypto.randomUUID().slice(0, 10)}`;
        const firstName = givenName || fullDisplayName.split(' ')[0] || 'Student';
        const lastName = familyName || fullDisplayName.split(' ').slice(1).join(' ') || '';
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
      res.json({
        token,
        user: toAuthUser(user.id),
        teacher: createdOrLinkedTeacher,
        googleEmail: verifiedEmail,
      });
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

  // --- Booking + Helcim Payment Integration (Mandatory Client Account, Full Billing Details, Exact 24h Pre-Lesson Billing) ---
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
      recurringConsentAccepted,
      promoCode,
      asyncVideoUrl,
      asyncFocusArea,
    } = req.body || {};

    let resolvedBookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly' =
      bookingType === 'recurring_weekly' || isRecurring
        ? 'recurring_weekly'
        : bookingType === 'pack_5'
        ? 'pack_5'
        : 'a_la_carte';

    const db = loadDb();
    const service = db.services.find((s) => s.id === serviceId && s.isActive !== false);
    if (!service) {
      res.status(404).json({ error: 'Selected service was not found.' });
      return;
    }
    const isAsyncCourse = Boolean(service.isAsyncVideoCourse);

    const effectiveTeacherId = isAsyncCourse ? (service.teacherIds[0] || 'alize') : teacherId;
    const effectiveDate = isAsyncCourse ? (typeof date === 'string' && date ? date : new Date().toISOString().slice(0, 10)) : date;
    const effectiveStartTime = isAsyncCourse ? (typeof startTime === 'string' && startTime ? startTime : '00:00') : startTime;

    if (!serviceId || !effectiveTeacherId || !studentName || !studentEmail || !studentPhone || (!isAsyncCourse && (!effectiveDate || !effectiveStartTime))) {
      res.status(400).json({ error: 'Please complete your name, email, phone number, and selected lesson details.' });
      return;
    }

    let cleanAsyncVideoUrl: string | undefined;
    let cleanAsyncVideoProvider: 'youtube' | 'google_drive' | 'vimeo' | undefined;
    if (isAsyncCourse) {
      const checkUrl = parseAndValidateAsyncVideoUrl(asyncVideoUrl);
      if (!checkUrl.ok) {
        res.status(400).json({ error: checkUrl.error });
        return;
      }
      cleanAsyncVideoUrl = checkUrl.url;
      cleanAsyncVideoProvider = checkUrl.provider;
      resolvedBookingType = 'a_la_carte';
    }

    const cleanEmail = String(studentEmail).trim().toLowerCase();
    const cleanPhone = String(studentPhone).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (cleanPhone.replace(/\D/g, '').length < 7) {
      res.status(400).json({ error: 'Please enter a valid phone number.' });
      return;
    }

    const addr = address as Partial<StudentAddress> | undefined;
    if (
      !addr?.street?.trim() ||
      !addr?.city?.trim() ||
      !addr?.state?.trim() ||
      !addr?.postalCode?.trim() ||
      !addr?.country?.trim()
    ) {
      res.status(400).json({
        error: 'Complete billing address (street, city, state/region, postal code, and country) is required.',
      });
      return;
    }

    const cleanAddress: StudentAddress = {
      street: addr.street.trim().slice(0, 200),
      unit: addr.unit?.trim() ? addr.unit.trim().slice(0, 60) : undefined,
      city: addr.city.trim().slice(0, 100),
      state: addr.state.trim().slice(0, 60),
      postalCode: addr.postalCode.trim().slice(0, 30),
      country: addr.country.trim().slice(0, 60),
    };

    const loggedUser = getUserFromRequest(req);
    const existingByEmail = db.users.find((u) => u.email.toLowerCase() === cleanEmail);

    // Require client account authentication or inline new account creation before confirming any booking
    if (!loggedUser) {
      if (existingByEmail) {
        res.status(401).json({
          error: 'An account already exists for this email. Please sign in to complete your booking.',
          requiresLogin: true,
        });
        return;
      }
      if (typeof password !== 'string' || password.length < 6) {
        res.status(400).json({
          error: 'Please choose a password (at least 6 characters) to create your Client Account.',
          requiresAccount: true,
        });
        return;
      }
    }

    const teacher = db.teachers.find((t) => t.id === effectiveTeacherId && t.isActive);
    if (!teacher) {
      res.status(404).json({ error: 'Selected teacher was not found.' });
      return;
    }

    if (service.priceUsd === 0) {
      resolvedBookingType = 'a_la_carte';
    }
    if (resolvedBookingType === 'pack_5' && service.eligibleForPack5 === false) {
      res.status(400).json({ error: '5-lesson upfront pack pricing does not apply to this service.' });
      return;
    }
    if (resolvedBookingType === 'recurring_weekly' && service.eligibleForRecurring === false) {
      res.status(400).json({ error: 'Weekly recurring booking does not apply to this service.' });
      return;
    }
    if (resolvedBookingType === 'recurring_weekly' && !recurringConsentAccepted) {
      res.status(400).json({
        error: 'Please review and authorize the 24-hour automatic recurring billing & cancellation policy.',
      });
      return;
    }

    if (!service.teacherIds.includes(teacher.id)) {
      res.status(400).json({
        error: `${teacher.name} does not offer ${service.name}. Please select another teacher.`,
      });
      return;
    }

    const requestedFormat: 'in-person' | 'online' =
      service.format === 'online' ? 'online' : format === 'in-person' ? 'in-person' : 'online';
    if (requestedFormat === 'in-person' && teacher.teachesInPerson === false) {
      res.status(400).json({
        error: `${teacher.name} teaches online studio sessions exclusively. Please choose Online Musician Studio.`,
      });
      return;
    }

    if (!isAsyncCourse) {
      const available = computeAvailableSlots(teacher, String(effectiveDate), service.durationMinutes);
      if (!available.includes(String(effectiveStartTime))) {
        res.status(409).json({ error: 'That time slot is no longer available. Please select another slot.' });
        return;
      }
    }

    const envInfo = getPaymentEnvironmentInfo();

    // Case 1: Redeeming a prepaid 5-pack credit at $0.00 due
    if (!isAsyncCourse && typeof useCreditId === 'string' && useCreditId) {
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
          teacherId: effectiveTeacherId,
          studentId: loggedUser.id,
          studentName: String(studentName).trim(),
          studentEmail: cleanEmail,
          studentPhone: cleanPhone,
          address: cleanAddress,
          format: requestedFormat,
          date: String(effectiveDate),
          startTime: String(effectiveStartTime),
          useCreditId,
          notes: String(notes || '').slice(0, 500),
          bookingType: 'pack_5',
          unitRateUsd,
        },
        originalAmountUsd: 0,
        discountAmountUsd: 0,
        amountUsd: 0,
        paymentEnvironment: envInfo.paymentEnvironment,
        isLiveCharge: false,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'credit_redemption',
        checkoutToken,
        originalAmountUsd: 0,
        discountAmountUsd: 0,
        amountUsd: 0,
        unitRateUsd,
        bookingType: 'pack_5',
        paymentEnvironment: envInfo.paymentEnvironment,
        isLiveCharge: false,
      });
      return;
    }

    const cleanExtraSlots: { date: string; startTime: string }[] = [];
    if (!isAsyncCourse && resolvedBookingType === 'pack_5' && Array.isArray(extraSlots)) {
      const seenKeys = new Set<string>([`${effectiveDate}::${effectiveStartTime}`]);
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
    const originalAmountUsd = resolvedBookingType === 'pack_5' ? unitRateUsd * 5 : unitRateUsd;

    let appliedPromoCode: string | undefined;
    let discountAmountUsd = 0;
    let amountUsd = originalAmountUsd;
    if (typeof promoCode === 'string' && promoCode.trim()) {
      const promoCheck = validateAndComputePromo(
        db,
        promoCode,
        originalAmountUsd,
        cleanEmail,
        isAdminUser(loggedUser)
      );
      if (!promoCheck.valid) {
        res.status(400).json({ error: promoCheck.message });
        return;
      }
      appliedPromoCode = promoCheck.code;
      discountAmountUsd = promoCheck.discountAmountUsd;
      amountUsd = promoCheck.finalAmountUsd;
    }

    const isHelcimFreeBypass = appliedPromoCode === 'HELCIMFREE' && amountUsd === 0;
    const requiresCardVerify =
      !isAsyncCourse &&
      !isHelcimFreeBypass &&
      (resolvedBookingType === 'recurring_weekly' || Boolean(service.requiresCardOnFile));

    const bookingDraft: PendingCheckout['bookingDraft'] = {
      serviceId,
      teacherId: effectiveTeacherId,
      studentId: loggedUser?.id,
      studentName: String(studentName).trim(),
      studentEmail: cleanEmail,
      studentPhone: cleanPhone,
      password: typeof password === 'string' && password.length >= 6 ? password : undefined,
      address: cleanAddress,
      format: requestedFormat,
      date: String(effectiveDate),
      startTime: String(effectiveStartTime),
      extraSlots: cleanExtraSlots,
      notes: String(notes || '').slice(0, 500),
      bookingType: resolvedBookingType,
      unitRateUsd,
      recurringConsentAccepted: Boolean(recurringConsentAccepted),
      isAsyncVideoCourse: isAsyncCourse,
      asyncVideoUrl: cleanAsyncVideoUrl,
      asyncVideoProvider: cleanAsyncVideoProvider,
      asyncFocusArea: typeof asyncFocusArea === 'string' ? asyncFocusArea.trim().slice(0, 200) : undefined,
    };

    if (amountUsd === 0 && !requiresCardVerify) {
      const checkoutToken = `free_${crypto.randomUUID()}`;
      pendingCheckouts.set(checkoutToken, {
        checkoutToken,
        bookingDraft,
        originalAmountUsd,
        promoCode: appliedPromoCode,
        discountAmountUsd,
        amountUsd: 0,
        paymentEnvironment: envInfo.paymentEnvironment,
        isLiveCharge: false,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'complimentary',
        checkoutToken,
        originalAmountUsd,
        promoCode: appliedPromoCode,
        discountAmountUsd,
        amountUsd: 0,
        unitRateUsd: 0,
        bookingType: 'a_la_carte',
        paymentEnvironment: envInfo.paymentEnvironment,
        isLiveCharge: false,
      });
      return;
    }

    const helcimToken = process.env.HELCIM_API_TOKEN;
    if (!helcimToken) {
      const checkoutToken = `preview_${crypto.randomUUID()}`;
      pendingCheckouts.set(checkoutToken, {
        checkoutToken,
        bookingDraft,
        originalAmountUsd,
        promoCode: appliedPromoCode,
        discountAmountUsd,
        amountUsd,
        paymentEnvironment: 'sandbox',
        isLiveCharge: false,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'helcim_preview',
        checkoutToken,
        originalAmountUsd,
        promoCode: appliedPromoCode,
        discountAmountUsd,
        amountUsd,
        unitRateUsd,
        extraSlotsCount: cleanExtraSlots.length,
        bookingType: resolvedBookingType,
        requiresCardOnFile: requiresCardVerify,
        paymentEnvironment: 'sandbox',
        isLiveCharge: false,
        noShowFeeUsd: service.requiresCardOnFile ? (service.noShowFeeUsd ?? db.bookingPolicies?.consultNoShowFeeUsd ?? 0) : 0,
        message: 'HELCIM_API_TOKEN is not configured in Secrets yet — running in Sandbox Preview Mode (no real credit card charge).',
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
          paymentType: requiresCardVerify ? 'verify' : 'purchase',
          amount: requiresCardVerify ? 0 : amountUsd,
          currency: 'USD',
          paymentMethod: 'cc',
          confirmationScreen: false,
          hasConvenienceFee: 0,
        }),
      });
      const helcimData = (await helcimRes.json()) as { checkoutToken?: string; secretToken?: string };
      if (!helcimRes.ok || !helcimData.checkoutToken) {
        res.status(502).json({ error: 'Helcim checkout initialization failed. Verify HELCIM_API_TOKEN in Secrets.' });
        return;
      }

      pendingCheckouts.set(helcimData.checkoutToken, {
        checkoutToken: helcimData.checkoutToken,
        secretToken: helcimData.secretToken,
        bookingDraft,
        originalAmountUsd,
        promoCode: appliedPromoCode,
        discountAmountUsd,
        amountUsd,
        paymentEnvironment: envInfo.paymentEnvironment,
        isLiveCharge: envInfo.isLiveCharge,
        createdAt: Date.now(),
      });
      res.json({
        mode: 'helcim_live',
        checkoutToken: helcimData.checkoutToken,
        originalAmountUsd,
        promoCode: appliedPromoCode,
        discountAmountUsd,
        amountUsd,
        unitRateUsd,
        extraSlotsCount: cleanExtraSlots.length,
        bookingType: resolvedBookingType,
        requiresCardOnFile: requiresCardVerify,
        paymentEnvironment: envInfo.paymentEnvironment,
        isLiveCharge: envInfo.isLiveCharge,
        noShowFeeUsd: service.requiresCardOnFile ? (service.noShowFeeUsd ?? db.bookingPolicies?.consultNoShowFeeUsd ?? 0) : 0,
      });
    } catch (err) {
      console.error('Helcim initialize error:', err);
      res.status(500).json({ error: 'Unable to reach Helcim payment gateway.' });
    }
  });

  app.post('/api/payments/helcim/confirm', async (req, res) => {
    const { checkoutToken, helcimResponse, savedCardInput, googleCalendarToken } = req.body || {};
    if (typeof checkoutToken !== 'string' || !pendingCheckouts.has(checkoutToken)) {
      res.status(400).json({ error: 'Checkout session expired or invalid.' });
      return;
    }
    const pending = pendingCheckouts.get(checkoutToken)!;

    // Atomic slot-reservation lock per teacher prevents double booking under concurrent load
    const lockResult = await withTeacherSlotLock(pending.bookingDraft.teacherId, async () => {
      const db = loadDb();
      const service = db.services.find((s) => s.id === pending.bookingDraft.serviceId);
      const teacher = db.teachers.find((t) => t.id === pending.bookingDraft.teacherId && t.isActive);
      if (!service || !teacher) {
        return { errorStatus: 404, error: 'Service or teacher missing.' };
      }

      const isAsyncCourse = Boolean(pending.bookingDraft.isAsyncVideoCourse || service.isAsyncVideoCourse);

      if (!isAsyncCourse) {
        const available = computeAvailableSlots(teacher, pending.bookingDraft.date, service.durationMinutes);
        if (!available.includes(pending.bookingDraft.startTime)) {
          return { errorStatus: 409, error: 'Selected slot was just booked by someone else. Please pick another time.' };
        }
      }

      // Re-validate promo code right before charging / committing to prevent race-condition abuse
      if (pending.promoCode) {
        const loggedReqUser = getUserFromRequest(req);
        const recheck = validateAndComputePromo(
          db,
          pending.promoCode,
          pending.originalAmountUsd,
          pending.bookingDraft.studentEmail,
          isAdminUser(loggedReqUser)
        );
        if (!recheck.valid || recheck.finalAmountUsd !== pending.amountUsd) {
          return { errorStatus: 400, error: recheck.message || 'Promo code is no longer valid.' };
        }
      }

      const isCreditRedemption = Boolean(pending.bookingDraft.useCreditId);
      const isRecurring = !isAsyncCourse && pending.bookingDraft.bookingType === 'recurring_weekly';
      const isPack5 = !isAsyncCourse && pending.bookingDraft.bookingType === 'pack_5' && !isCreditRedemption;
      const isHelcimFreeBypass = pending.promoCode?.toUpperCase() === 'HELCIMFREE' && pending.amountUsd === 0;
      const requiresCardVerify =
        !isAsyncCourse && !isHelcimFreeBypass && (isRecurring || Boolean(service.requiresCardOnFile));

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
              billingAddress: pending.bookingDraft.address,
              recurringConsentAcceptedAt: pending.bookingDraft.recurringConsentAccepted
                ? new Date().toISOString()
                : undefined,
              savedAt: new Date().toISOString(),
            };
          } else {
            paymentStatus = 'paid';
            transactionId = `HX-PREVIEW-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
          }
        } else {
          const data = helcimResponse?.data || helcimResponse;
          if (!data || (data.status !== 'APPROVED' && helcimResponse?.status !== 'APPROVED')) {
            return { errorStatus: 402, error: 'Helcim payment or card verification was not approved.' };
          }
          const helcimToken = process.env.HELCIM_API_TOKEN;
          const rawTxId = data.transactionId || data.cardTransactionId;

          // Duplicate transaction protection: never apply the same Helcim transaction ID to multiple bookings
          if (rawTxId) {
            const txIdStr = String(rawTxId);
            const alreadyRecorded = db.paymentTransactions.some(
              (t) => t.helcimTransactionId === txIdStr && t.status === 'succeeded'
            );
            if (alreadyRecorded) {
              return {
                errorStatus: 409,
                error: 'This Helcim payment transaction has already been recorded for another booking.',
              };
            }
          }

          // Authoritative server-side verification so a forged client payload cannot mark a booking paid
          if (pending.secretToken && typeof helcimResponse?.hash === 'string' && helcimResponse.hash.trim()) {
            const expectedHash = crypto
              .createHash('sha256')
              .update(JSON.stringify(data) + pending.secretToken)
              .digest('hex');
            const a = Buffer.from(expectedHash.toLowerCase());
            const b = Buffer.from(helcimResponse.hash.trim().toLowerCase());
            if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
              return { errorStatus: 402, error: 'Helcim payment response signature verification failed.' };
            }
          }

          if (!requiresCardVerify && pending.amountUsd > 0 && helcimToken) {
            if (!rawTxId) {
              return { errorStatus: 402, error: 'Missing Helcim transaction ID for server verification.' };
            }
            const verifyRes = await fetch(
              `https://api.helcim.com/v2/card-transactions/${encodeURIComponent(String(rawTxId))}`,
              {
                method: 'GET',
                headers: {
                  accept: 'application/json',
                  'api-token': helcimToken,
                },
              }
            );
            const verifiedTx = (await verifyRes.json().catch(() => null)) as {
              status?: string;
              amount?: number | string;
              currency?: string;
              transactionId?: number | string;
              cardType?: string;
              cardNumber?: string;
            } | null;
            if (!verifyRes.ok || !verifiedTx || String(verifiedTx.status || '').toUpperCase() !== 'APPROVED') {
              return { errorStatus: 402, error: 'Helcim transaction could not be verified as approved on the server.' };
            }
            if (verifiedTx.currency && String(verifiedTx.currency).toUpperCase() !== 'USD') {
              return { errorStatus: 402, error: 'Helcim transaction currency mismatch.' };
            }
            if (
              verifiedTx.amount !== undefined &&
              Math.abs(Number(verifiedTx.amount) - Number(pending.amountUsd)) > 0.01
            ) {
              return { errorStatus: 402, error: 'Helcim transaction amount did not match the booking total.' };
            }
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
              billingAddress: pending.bookingDraft.address,
              recurringConsentAcceptedAt: pending.bookingDraft.recurringConsentAccepted
                ? new Date().toISOString()
                : undefined,
              savedAt: new Date().toISOString(),
            };
          } else {
            paymentStatus = 'paid';
            transactionId = String(rawTxId || `HX-${Date.now()}`);
          }
        }
      }

      // Increment promo code redemption count ONLY after payment succeeded/verified
      if (pending.promoCode) {
        const promo = (db.promoCodes || []).find((p) => p.code.toUpperCase() === pending.promoCode!.toUpperCase());
        if (promo) {
          promo.redemptionCount = (promo.redemptionCount || 0) + 1;
          if (!Array.isArray(promo.redeemedByEmails)) promo.redeemedByEmails = [];
          if (!promo.redeemedByEmails.includes(pending.bookingDraft.studentEmail)) {
            promo.redeemedByEmails.push(pending.bookingDraft.studentEmail);
          }
          promo.updatedAt = new Date().toISOString();
        }
      }

      const nameParts = pending.bookingDraft.studentName.split(/\s+/);
      const first = nameParts[0] || 'Student';
      const last = nameParts.slice(1).join(' ');
      let linkedStudent =
        (pending.bookingDraft.studentId && db.users.find((u) => u.id === pending.bookingDraft.studentId)) ||
        db.users.find((u) => u.email.toLowerCase() === pending.bookingDraft.studentEmail);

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

      if (isHelcimFreeBypass) {
        linkedStudent.helcimFreeActivatedAt = new Date().toISOString();
      } else if (service.priceUsd === 0 || service.id === 'consult') {
        if (!linkedStudent.trialPortalActivatedAt) {
          linkedStudent.trialPortalActivatedAt = new Date().toISOString();
        }
      }

      if (isCreditRedemption) {
        const credit = linkedStudent.prepaidCredits?.find((c) => c.id === pending.bookingDraft.useCreditId);
        if (!credit || credit.remainingCount <= 0) {
          return { errorStatus: 400, error: 'Selected prepaid lesson credit is no longer available.' };
        }
        credit.remainingCount -= 1;
        linkedStudent.prepaidCredits = linkedStudent.prepaidCredits?.filter((c) => c.remainingCount > 0);
      }

      const issuedToken = signSessionToken(linkedStudent.id);
      const recurringSeriesId = isRecurring ? `rec_${crypto.randomUUID().slice(0, 8)}` : undefined;
      const packId = isPack5 ? `pack_${crypto.randomUUID().slice(0, 8)}` : undefined;
      const createdBookings: BookingRecord[] = [];
      const createdSchedules = [];
      const tz = normalizeTimeZone(teacher.timeZone);
      const weeksCount = Math.max(1, Math.min(12, db.bookingPolicies?.recurringWeeksPerSeries || 4));
      let createdAsyncSubmission: ToolboxVideoSubmission | undefined;

      const slotsToCreate: { date: string; startTime: string }[] = [
        { date: pending.bookingDraft.date, startTime: pending.bookingDraft.startTime },
      ];

      if (isRecurring) {
        for (let weekOffset = 1; weekOffset < weeksCount; weekOffset++) {
          const occDateStr = addDaysToDateStr(pending.bookingDraft.date, weekOffset * 7);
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

      for (let i = 0; i < slotsToCreate.length; i++) {
        const slot = slotsToCreate[i];
        const endMinutes = timeToMinutes(slot.startTime) + (isAsyncCourse ? 10 : service.durationMinutes);
        const bookingId = `bk_${crypto.randomUUID().slice(0, 10)}`;
        const asyncDueBy = isAsyncCourse
          ? new Date(Date.now() + (service.turnaroundHours || 48) * 60 * 60 * 1000).toISOString()
          : undefined;
        const slotAmountUsd = isAsyncCourse
          ? pending.amountUsd
          : i === 0 && pending.promoCode && slotsToCreate.length === 1
          ? pending.amountUsd
          : pending.bookingDraft.unitRateUsd;

        const booking: BookingRecord = {
          id: bookingId,
          confirmationNumber: `VMVS-${crypto.randomUUID().slice(0, 6).toUpperCase()}`,
          roomId: `vmvs-${crypto.randomUUID().slice(0, 8)}`,
          serviceId: service.id,
          serviceName: service.name,
          teacherId: teacher.id,
          teacherName: teacher.name,
          studentId: linkedStudent.id,
          studentName: pending.bookingDraft.studentName,
          studentDisplay: formatShortName(first, last),
          studentEmail: pending.bookingDraft.studentEmail,
          studentPhone: pending.bookingDraft.studentPhone,
          studentAddress: pending.bookingDraft.address,
          format: pending.bookingDraft.format,
          bookingType: pending.bookingDraft.bookingType,
          recurringSeriesId,
          packId,
          status: 'confirmed',
          date: slot.date,
          startTime: slot.startTime,
          endTime: minutesToTime(endMinutes),
          durationMinutes: isAsyncCourse ? 10 : service.durationMinutes,
          timeZone: tz,
          originalAmountUsd: i === 0 ? pending.originalAmountUsd : pending.bookingDraft.unitRateUsd,
          promoCode: i === 0 ? pending.promoCode : undefined,
          discountAmountUsd: i === 0 ? pending.discountAmountUsd : 0,
          amountUsd: slotAmountUsd,
          paymentEnvironment: pending.paymentEnvironment,
          paymentStatus,
          paymentProcessor: processor,
          helcimTransactionId: transactionId,
          isAsyncVideoCourse: isAsyncCourse,
          asyncVideoUrl: isAsyncCourse ? pending.bookingDraft.asyncVideoUrl : undefined,
          asyncVideoProvider: isAsyncCourse ? pending.bookingDraft.asyncVideoProvider : undefined,
          asyncFocusArea: isAsyncCourse ? pending.bookingDraft.asyncFocusArea : undefined,
          asyncDueBy,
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
          studentNotes: isAsyncCourse ? `Video Link: ${booking.asyncVideoUrl}\nFocus: ${booking.asyncFocusArea || ''}` : '',
          teacherRemarks: [],
          aiTranscript: '',
          aiStructuredNotes: '',
          whiteboards: [],
          updatedAt: new Date().toISOString(),
        });

        if (isAsyncCourse && booking.asyncVideoUrl) {
          const submission: ToolboxVideoSubmission = {
            id: `tbv_${crypto.randomUUID().slice(0, 10)}`,
            studentId: linkedStudent.id,
            studentName: booking.studentName,
            studentEmail: booking.studentEmail,
            exerciseTitle: booking.asyncFocusArea || 'Asynchronous Vocal Studies Course (up to 10 min)',
            repertoireOrFocus: booking.asyncFocusArea || 'Song Excerpt / Vocalizes',
            studentNotes: booking.notes || '',
            videoUrl: booking.asyncVideoUrl,
            videoProvider: booking.asyncVideoProvider,
            isAsyncCourse: true,
            asyncBookingId: booking.id,
            turnaroundHours: service.turnaroundHours || 48,
            amountUsd: pending.amountUsd,
            paymentStatus: 'paid',
            paymentProcessor: processor === 'helcim' ? 'helcim' : 'helcim_preview',
            helcimTransactionId: transactionId,
            status: 'pending_review',
            createdAt: new Date().toISOString(),
            dueBy: asyncDueBy || new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
          };
          booking.asyncSubmissionId = submission.id;
          db.toolboxSubmissions.unshift(submission);
          createdAsyncSubmission = submission;
        }

        // Create individual 24h pre-appointment PaymentScheduleRecord for recurring weekly lessons
        if (isRecurring && booking.amountUsd > 0) {
          const sched = createPaymentScheduleForBooking(db, booking, tz);
          createdSchedules.push(sched);
        }

        createdBookings.push(booking);
      }

      // Record immediate upfront / verify transaction in Payment Ledger with full promo & customer reporting
      if (pending.amountUsd > 0 && !isRecurring && !isCreditRedemption) {
        recordTransaction(db, {
          bookingId: createdBookings[0]?.id,
          studentId: linkedStudent.id,
          studentName: pending.bookingDraft.studentName,
          studentEmail: pending.bookingDraft.studentEmail,
          studentPhone: pending.bookingDraft.studentPhone,
          teacherId: teacher.id,
          teacherName: teacher.name,
          serviceName: service.name,
          appointmentDate: isAsyncCourse ? 'Async (48h turnaround)' : pending.bookingDraft.date,
          appointmentTime: isAsyncCourse ? 'No fixed time' : pending.bookingDraft.startTime,
          type: isAsyncCourse ? 'async_50' : isPack5 ? 'pack_5' : 'purchase',
          originalAmountUsd: pending.originalAmountUsd,
          promoCode: pending.promoCode,
          discountAmountUsd: pending.discountAmountUsd,
          amountUsd: pending.amountUsd,
          paymentEnvironment: pending.paymentEnvironment,
          isLiveCharge: pending.isLiveCharge,
          status: 'succeeded',
          processor: processor === 'helcim' ? 'helcim' : 'helcim_preview',
          helcimTransactionId: transactionId || `HX-${Date.now()}`,
        });
      } else if (requiresCardVerify && savedPaymentMethod) {
        recordTransaction(db, {
          bookingId: createdBookings[0]?.id,
          studentId: linkedStudent.id,
          studentName: pending.bookingDraft.studentName,
          studentEmail: pending.bookingDraft.studentEmail,
          studentPhone: pending.bookingDraft.studentPhone,
          teacherId: teacher.id,
          teacherName: teacher.name,
          serviceName: service.name,
          appointmentDate: pending.bookingDraft.date,
          appointmentTime: pending.bookingDraft.startTime,
          type: 'verify',
          originalAmountUsd: pending.originalAmountUsd,
          promoCode: pending.promoCode,
          discountAmountUsd: pending.discountAmountUsd,
          amountUsd: 0,
          paymentEnvironment: pending.paymentEnvironment,
          isLiveCharge: false,
          status: 'verified',
          processor: processor === 'helcim' ? 'helcim' : 'helcim_preview',
          helcimTransactionId: savedPaymentMethod.id,
        });
      }

      let creditsGranted = 0;
      if (isPack5) {
        creditsGranted = Math.max(0, 5 - createdBookings.length);
        if (creditsGranted > 0) {
          if (!Array.isArray(linkedStudent.prepaidCredits)) linkedStudent.prepaidCredits = [];
          const creditEntry: PrepaidLessonCredit = {
            id: `cred_${crypto.randomUUID().slice(0, 8)}`,
            serviceId: service.id,
            serviceName: service.name,
            format: pending.bookingDraft.format,
            remainingCount: creditsGranted,
            totalPurchased: 5,
            packId,
            purchasedAt: new Date().toISOString(),
          };
          linkedStudent.prepaidCredits.push(creditEntry);
        }
      }

      pushNotification(db, {
        recipientType: 'teacher',
        recipientId: teacher.id,
        category: 'booking_created',
        title: isAsyncCourse
          ? `New Async Vocal Studies Submission: ${createdBookings[0]?.studentDisplay}`
          : `New Booking: ${createdBookings[0]?.studentDisplay}`,
        message: isAsyncCourse
          ? `${service.name} submitted by ${createdBookings[0]?.studentDisplay} (${pending.bookingDraft.asyncVideoUrl}). Feedback due within 48 hours.`
          : `${service.name} (${pending.bookingDraft.format}) booked for ${createdBookings.length} session(s) starting ${pending.bookingDraft.date} at ${pending.bookingDraft.startTime}.`,
        bookingId: createdBookings[0]?.id,
      });

      saveDb(db);
      pendingCheckouts.delete(checkoutToken);

      return {
        ok: true,
        teacherId: teacher.id,
        studentId: linkedStudent.id,
        issuedToken,
        createdBookings,
        createdSchedules,
        creditsGranted,
        createdAsyncSubmission,
        isAsyncCourse,
      };
    });

    if ('error' in lockResult) {
      res.status(lockResult.errorStatus ?? 400).json({ error: lockResult.error });
      return;
    }

    // Immediate Google Calendar push if connected (skip async video courses) + teacher initial booking email + 24h billing check
    const tokenOverride = typeof googleCalendarToken === 'string' ? googleCalendarToken : undefined;
    if (!lockResult.isAsyncCourse) {
      for (const bk of lockResult.createdBookings) {
        await syncBookingMutationToGoogle(lockResult.teacherId, bk, 'upsert', tokenOverride);
        if (!bk.remindersSent.initialTeacherEmail) {
          bk.remindersSent.initialTeacherEmail = true;
          const freshDb = loadDb();
          const storedBk = freshDb.bookings.find((item) => item.id === bk.id);
          if (storedBk) {
            storedBk.remindersSent.initialTeacherEmail = true;
            saveDb(freshDb);
          }
          await dispatchTeacherReminder(bk, 'Initial booking');
        }
      }
    }

    await evaluateDueScheduledPayments(() => broadcastGlobal({ type: 'billing:auto-charged' }));

    const refreshedBookings = lockResult.createdBookings.map(
      (b) => loadDb().bookings.find((item) => item.id === b.id) || b
    );
    const issuedUser = toAuthUser(lockResult.studentId) || undefined;

    broadcastGlobal({
      type: 'booking:created',
      teacherId: lockResult.teacherId,
      date: pending.bookingDraft.date,
    });
    if (lockResult.createdAsyncSubmission) {
      broadcastGlobal({
        type: 'toolbox:submission-created',
        submissionId: lockResult.createdAsyncSubmission.id,
      });
    }

    res.json({
      booking: refreshedBookings[0],
      recurringBookings: refreshedBookings,
      paymentSchedules: lockResult.createdSchedules,
      creditsGranted: lockResult.creditsGranted,
      asyncSubmission: lockResult.createdAsyncSubmission,
      token: lockResult.issuedToken,
      user: issuedUser,
    });
  });

  // Public Promo Code Validation Endpoint (re-verified server-side on initialize & confirm)
  app.post('/api/promo-codes/validate', (req, res) => {
    const { code, serviceId, format, bookingType, email } = req.body || {};
    const db = loadDb();
    const user = getUserFromRequest(req);
    const service = db.services.find((s) => s.id === serviceId && s.isActive !== false);
    if (!service) {
      res.status(404).json({ error: 'Selected service not found.' });
      return;
    }
    const fmt: 'in-person' | 'online' =
      service.format === 'online' ? 'online' : format === 'in-person' ? 'in-person' : 'online';
    const bType: 'a_la_carte' | 'pack_5' | 'recurring_weekly' =
      service.isAsyncVideoCourse || service.priceUsd === 0
        ? 'a_la_carte'
        : bookingType === 'recurring_weekly'
        ? 'recurring_weekly'
        : bookingType === 'pack_5'
        ? 'pack_5'
        : 'a_la_carte';
    const unit = computeUnitRateUsd(service, fmt, bType);
    const originalAmountUsd = bType === 'pack_5' ? unit * 5 : unit;
    const customerEmail = typeof email === 'string' && email.trim() ? email.trim() : (user?.email || '');
    const result = validateAndComputePromo(db, code, originalAmountUsd, customerEmail, isAdminUser(user));
    const envInfo = getPaymentEnvironmentInfo();
    const safePromo = result.promo
      ? {
          code: result.promo.code,
          enabled: result.promo.enabled,
          description: result.promo.description,
          fixedFinalPriceUsd: result.promo.fixedFinalPriceUsd,
          discountPercent: result.promo.discountPercent,
          discountAmountUsd: result.promo.discountAmountUsd,
          expiresAt: result.promo.expiresAt,
        }
      : undefined;
    res.status(result.valid ? 200 : 400).json({
      valid: result.valid,
      code: result.code,
      promo: safePromo,
      originalAmountUsd: result.originalAmountUsd,
      discountAmountUsd: result.discountAmountUsd,
      finalAmountUsd: result.finalAmountUsd,
      message: result.message,
      paymentEnvironment: envInfo.paymentEnvironment,
      isLiveCharge: envInfo.isLiveCharge,
      environmentLabel: envInfo.label,
    });
  });

  // Helcim Payment Webhook with MANDATORY HMAC-SHA256 verification in production and deduplication
  app.post('/api/payments/helcim/webhook', (req, res) => {
    const verifier = process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN?.trim();
    const webhookId = String(req.headers['webhook-id'] || '');
    const webhookTs = String(req.headers['webhook-timestamp'] || '');
    const webhookSig = String(req.headers['webhook-signature'] || '');
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;

    if (!verifier) {
      if (process.env.NODE_ENV === 'production') {
        console.error('[Helcim Webhook] Rejected webhook: HELCIM_WEBHOOK_VERIFIER_TOKEN is not configured in production.');
        res.status(503).json({
          error: 'Webhook verification is not configured on this server. Request rejected.',
        });
        return;
      }
      console.warn('[Helcim Webhook] WARNING: Processing unverified webhook in non-production mode.');
    } else {
      if (!webhookId || !webhookTs || !webhookSig || !rawBody) {
        res.status(400).json({ error: 'Missing required Helcim webhook headers or payload.' });
        return;
      }
      const tsNum = Number(webhookTs);
      if (Number.isNaN(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) {
        res.status(401).json({ error: 'Expired webhook timestamp.' });
        return;
      }
      const signedContent = `${webhookId}.${webhookTs}.${rawBody.toString('utf8')}`;
      const secretBytes = Buffer.from(verifier, 'base64');
      const expected = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');
      const candidateSignatures = webhookSig
        .split(/\s+/)
        .map((s) => s.replace(/^v\d+,/, ''))
        .filter(Boolean);
      const validSig = candidateSignatures.some((sig) => {
        const a = Buffer.from(sig);
        const b = Buffer.from(expected);
        return a.length === b.length && crypto.timingSafeEqual(a, b);
      });
      if (!validSig) {
        res.status(401).json({ error: 'Invalid Helcim webhook signature.' });
        return;
      }
    }

    const db = loadDb();
    if (webhookId && db.processedWebhookIds.includes(webhookId)) {
      res.json({ ok: true, duplicate: true });
      return;
    }

    const payload = req.body || {};
    const eventType = String(payload.type || payload.event || '').toLowerCase();
    const txId = String(payload.id || payload.transactionId || payload.data?.transactionId || '');

    if (txId) {
      const matchingTx = db.paymentTransactions.find((t) => t.helcimTransactionId === txId);
      if (matchingTx) {
        matchingTx.webhookVerified = true;
        if (eventType.includes('refund')) {
          matchingTx.status = 'refunded';
          const bk = matchingTx.bookingId ? db.bookings.find((b) => b.id === matchingTx.bookingId) : undefined;
          if (bk) {
            bk.paymentStatus = 'refunded';
            bk.refundedAt = new Date().toISOString();
          }
        }
      }
    }

    if (webhookId) {
      db.processedWebhookIds.unshift(webhookId);
      if (db.processedWebhookIds.length > 2000) db.processedWebhookIds.length = 2000;
    }
    db.integrationConfig.helcimWebhookConfigured = Boolean(verifier);
    db.integrationConfig.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json({ ok: true });
  });

  // --- Teacher Portal Routes ---
  app.get('/api/teacher/dashboard', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const db = loadDb();
    const targetTeacherId =
      typeof req.query.teacherId === 'string' && isAdminUser(user)
        ? req.query.teacherId
        : user!.teacherId || 'alize';
    const teacher = db.teachers.find((t) => t.id === targetTeacherId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher profile not found.' });
      return;
    }

    const bookings = db.bookings.filter((b) => b.teacherId === teacher.id);
    const bookingRoomIds = new Set(bookings.map((b) => b.roomId));
    const bookingStudentIds = new Set(bookings.map((b) => b.studentId).filter(Boolean));
    const bookingStudentEmails = new Set(bookings.map((b) => b.studentEmail.toLowerCase()));

    const lessonArchives = db.lessonArchives.filter(
      (a) => bookingRoomIds.has(a.roomId) || a.teacherName === teacher.name || a.roomId === 'vmvs-studio-demo-01'
    );
    const reminderLogs = db.reminderLogs.filter((r) => r.teacherId === teacher.id);
    const studentScores = db.gameProgress.slice().sort((a, b) => b.stars - a.stars);
    const allTeachers = isAdminUser(user) ? db.teachers.map(sanitizeTeacherPublic) : [sanitizeTeacherPublic(teacher)];
    const teacherPracticeLogs = isAdminUser(user)
      ? db.practiceLogs
      : db.practiceLogs.filter(
          (p) =>
            (p.studentId && bookingStudentIds.has(p.studentId)) ||
            bookingStudentEmails.has(p.studentEmail.toLowerCase())
        );
    const teacherSchedules = db.paymentSchedules.filter((s) => s.teacherId === teacher.id);
    const notifications = db.notifications.filter(
      (n) =>
        (n.recipientType === 'teacher' && n.recipientId === teacher.id) ||
        (isAdminUser(user) && n.recipientType === 'admin')
    );

    const sharedGameResults: GameResultEntry[] = db.gameProgress
      .flatMap((gp) => (Array.isArray(gp.recentResults) ? gp.recentResults : []))
      .filter((r) => isAdminUser(user) || r.sharedWithTeacherId === teacher.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 40);

    res.json({
      teacher,
      allTeachers,
      bookings,
      lessonArchives,
      reminderLogs,
      studentScores,
      sharedGameResults,
      applications: isAdminUser(user) ? db.applications : [],
      toolboxSubmissions:
        user!.teacherId === 'alize' || isAdminUser(user) ? db.toolboxSubmissions : [],
      practiceLogs: teacherPracticeLogs,
      paymentSchedules: teacherSchedules,
      notifications: notifications.slice(0, 60),
      bookingPolicies: db.bookingPolicies,
      googleOAuthConfigured: hasServerGoogleOAuthConfig(),
    });
  });

  app.put('/api/teacher/schedule', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const {
      teacherId,
      weeklyHours,
      breaks,
      timeOff,
      blockedSlots,
      timeZone,
      bio,
      credentials,
      specialties,
      imageUrl,
      teachesInPerson,
      wizardCompleted,
      calendarEmail,
      icalFeedUrl,
      phone,
    } = req.body || {};

    const targetId = isAdminUser(user) && typeof teacherId === 'string' && teacherId ? teacherId : user!.teacherId;
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    if (typeof timeZone === 'string' && isValidTimeZone(timeZone.trim())) {
      teacher.timeZone = timeZone.trim();
    }
    if (Array.isArray(weeklyHours) && weeklyHours.length === 7) {
      teacher.weeklyHours = weeklyHours.map((day, idx) => {
        const periods = Array.isArray(day.periods) && day.periods.length > 0
          ? day.periods
              .slice(0, 5)
              .map((p: { id?: string; startTime?: string; endTime?: string }, pIdx: number) => ({
                id: String(p.id || `p_${idx}_${pIdx}`),
                startTime: String(p.startTime || day.startTime || '10:00'),
                endTime: String(p.endTime || day.endTime || '18:00'),
              }))
          : [
              {
                id: `p_${idx}_0`,
                startTime: String(day.startTime || '10:00'),
                endTime: String(day.endTime || '18:00'),
              },
            ];
        return {
          dayIndex: Number.isInteger(day.dayIndex) ? day.dayIndex : idx,
          dayName: String(day.dayName || ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][idx]),
          enabled: Boolean(day.enabled),
          startTime: periods[0].startTime,
          endTime: periods[periods.length - 1].endTime,
          periods,
        };
      });
    }
    if (Array.isArray(breaks)) {
      teacher.breaks = breaks.slice(0, 100);
    }
    if (Array.isArray(timeOff)) {
      teacher.timeOff = timeOff.slice(0, 100);
    }
    if (Array.isArray(blockedSlots)) {
      teacher.blockedSlots = blockedSlots.slice(0, 250);
    }
    if (typeof bio === 'string' && bio.trim()) {
      teacher.bio = bio.trim().slice(0, 2000);
    }
    if (typeof credentials === 'string' && credentials.trim()) {
      teacher.credentials = credentials.trim().slice(0, 240);
    }
    if (Array.isArray(specialties)) {
      teacher.specialties = specialties.map((s) => String(s).trim()).filter(Boolean).slice(0, 15);
    }
    if (typeof imageUrl === 'string' && imageUrl.trim()) {
      const cleanImg = imageUrl.trim();
      if (cleanImg.startsWith('/') || cleanImg.startsWith('https://') || cleanImg.startsWith('data:image/')) {
        teacher.imageUrl = cleanImg.slice(0, 600_000);
      }
    }
    if (typeof teachesInPerson === 'boolean') {
      teacher.teachesInPerson = teachesInPerson;
    }
    if (typeof wizardCompleted === 'boolean') {
      teacher.wizardCompleted = wizardCompleted;
    }
    if (typeof calendarEmail === 'string' && calendarEmail.includes('@')) {
      teacher.calendarEmail = calendarEmail.trim();
    }
    if (typeof icalFeedUrl === 'string') {
      teacher.icalFeedUrl = icalFeedUrl.trim();
    }
    if (typeof phone === 'string') {
      teacher.phone = phone.trim().slice(0, 40);
      const tUser = db.users.find((u) => u.teacherId === teacher.id);
      if (tUser) tUser.phone = teacher.phone;
    }
    saveDb(db);
    broadcastGlobal({ type: 'teacher:updated', teacherId: teacher.id });
    res.json({ teacher });
  });

  // Google Calendar Server OAuth & Two-Way Sync Routes
  app.get('/api/teacher/google/oauth-config', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const targetId =
      isAdminUser(user) && typeof req.query.teacherId === 'string' && req.query.teacherId
        ? req.query.teacherId
        : user!.teacherId || 'alize';
    const backendBase = (process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
    const redirectUri = `${backendBase}/api/auth/google/callback`;
    const stateNonce = crypto.randomBytes(16).toString('hex');
    googleOAuthPendingStates.set(`${targetId}:${stateNonce}`, {
      teacherId: targetId,
      redirectUri,
      createdAt: Date.now(),
    });
    const authUrl = buildServerGoogleOAuthUrl(targetId, redirectUri, stateNonce);
    res.json({
      serverOAuthConfigured: hasServerGoogleOAuthConfig(),
      authUrl,
      serverRedirectUri: redirectUri,
      firebaseProjectId: 'gen-lang-client-0919892193',
      firebaseAuthDomain: 'gen-lang-client-0919892193.firebaseapp.com',
      redirectUri: 'https://gen-lang-client-0919892193.firebaseapp.com/__/auth/handler',
      scopes: GOOGLE_CALENDAR_REQUIRED_SCOPES,
    });
  });

  app.get('/api/auth/google/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';

    if (errParam) {
      res
        .status(400)
        .type('html')
        .send(
          `<!doctype html><html><body style="font-family:sans-serif;background:#09090b;color:#fafafa;padding:24px;"><h2>Google Calendar Authorization Cancelled</h2><p>${escapeHtmlText(errParam)}</p><p>You may return to Vocal Mastery Voice Studio.</p></body></html>`
        );
      return;
    }

    const pending = googleOAuthPendingStates.get(state);
    if (!code || !pending || Date.now() - pending.createdAt > 15 * 60 * 1000) {
      res.status(400).type('html').send('Invalid or expired Google OAuth state.');
      return;
    }
    googleOAuthPendingStates.delete(state);

    try {
      const result = await exchangeGoogleAuthCodeForTeacher({
        teacherId: pending.teacherId,
        code,
        redirectUri: pending.redirectUri,
      });
      await performTwoWayGoogleSync(pending.teacherId, result.accessToken, result.email);
      const targetOrigin = (() => {
        try {
          return process.env.APP_URL ? new URL(process.env.APP_URL).origin : 'https://vocalmasteryvoicestudio.help';
        } catch {
          return 'https://vocalmasteryvoicestudio.help';
        }
      })();
      const appReturnUrl = `${targetOrigin}/#teacher`;
      res.type('html').send(`<!doctype html><html><body style="font-family:sans-serif;background:#06080D;color:#FBF6EC;padding:32px;text-align:center;">
        <h2>Google Calendar Connected</h2>
        <p>${escapeHtmlText(result.email || 'Calendar')} is now authorized for two-way synchronization.</p>
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'vmvs-google-cal-connected', teacherId: ${JSON.stringify(pending.teacherId)} }, ${JSON.stringify(targetOrigin)});
            window.close();
          } else {
            window.location.href = ${JSON.stringify(appReturnUrl)};
          }
        </script>
      </body></html>`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'OAuth exchange failed.';
      res.status(502).type('html').send(`<h2>Google Calendar Authorization Failed</h2><p>${escapeHtmlText(msg)}</p>`);
    }
  });

  app.post('/api/teacher/google/calendars', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, googleAccessToken } = req.body || {};
    const targetId = isAdminUser(user) && typeof teacherId === 'string' && teacherId ? teacherId : user!.teacherId;
    if (!targetId) {
      res.status(400).json({ error: 'Teacher profile required.' });
      return;
    }

    if (typeof googleAccessToken === 'string' && googleAccessToken.trim()) {
      cacheTeacherClientAccessToken(targetId, googleAccessToken.trim());
    }

    const accessToken = await getValidTeacherGoogleAccessToken(
      targetId,
      typeof googleAccessToken === 'string' ? googleAccessToken : undefined
    );
    if (!accessToken) {
      res.status(401).json({ error: 'Google Calendar authorization expired or missing. Please authorize Google Calendar.' });
      return;
    }

    try {
      const calendars = await fetchTeacherGoogleCalendars(accessToken);
      const db = loadDb();
      const teacher = db.teachers.find((t) => t.id === targetId);
      if (teacher) {
        if (!teacher.googleCalendar) {
          const primaryCal = calendars.find((c) => c.primary) || calendars[0];
          teacher.googleCalendar = {
            connected: true,
            email: teacher.googleConnectedEmail || teacher.calendarEmail,
            calendarId: primaryCal?.id || 'primary',
            calendarName: primaryCal?.summary || 'Primary Calendar',
            availableCalendars: calendars,
            syncStatus: 'active',
          };
        } else {
          teacher.googleCalendar.availableCalendars = calendars;
        }
        saveDb(db);
      }
      res.json({ calendars, teacher });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to list Google Calendars.' });
    }
  });

  app.post('/api/teacher/google/select-calendar', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, calendarId, calendarName, googleAccessToken } = req.body || {};
    const targetId = isAdminUser(user) && typeof teacherId === 'string' && teacherId ? teacherId : user!.teacherId;
    if (!targetId || typeof calendarId !== 'string' || !calendarId.trim()) {
      res.status(400).json({ error: 'Valid calendarId is required.' });
      return;
    }
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    if (!teacher.googleCalendar) {
      teacher.googleCalendar = {
        connected: true,
        email: teacher.googleConnectedEmail || teacher.calendarEmail,
        calendarId: calendarId.trim(),
        calendarName: String(calendarName || calendarId).trim(),
        availableCalendars: [],
        syncStatus: 'active',
      };
    } else {
      teacher.googleCalendar.calendarId = calendarId.trim();
      if (typeof calendarName === 'string' && calendarName.trim()) {
        teacher.googleCalendar.calendarName = calendarName.trim();
      }
      teacher.googleCalendar.syncToken = undefined;
    }
    saveDb(db);

    if (typeof googleAccessToken === 'string' && googleAccessToken.trim()) {
      cacheTeacherClientAccessToken(targetId, googleAccessToken.trim());
    }

    const syncResult = await performTwoWayGoogleSync(
      targetId,
      typeof googleAccessToken === 'string' ? googleAccessToken : undefined
    );
    res.json(syncResult);
  });

  app.post('/api/teacher/google/sync', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, googleAccessToken, googleEmail } = req.body || {};
    const targetId = isAdminUser(user) && typeof teacherId === 'string' && teacherId ? teacherId : user!.teacherId;
    if (!targetId) {
      res.status(400).json({ error: 'Teacher ID required.' });
      return;
    }

    const result = await performTwoWayGoogleSync(
      targetId,
      typeof googleAccessToken === 'string' ? googleAccessToken : undefined,
      typeof googleEmail === 'string' ? googleEmail : undefined
    );

    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (teacher?.icalFeedUrl && isSafeExternalHttpsUrl(teacher.icalFeedUrl)) {
      try {
        const icsRes = await fetch(teacher.icalFeedUrl);
        if (icsRes.ok) {
          const icsText = await icsRes.text();
          const icalSlots = parseIcalEvents(icsText);
          const nonIcal = teacher.blockedSlots.filter((s) => s.source !== 'ical');
          teacher.blockedSlots = [...nonIcal, ...icalSlots.slice(0, 150)];
          saveDb(db);
        }
      } catch {
        // Ignore transient iCal feed error
      }
    }

    if (result.movedBookingsCount > 0) {
      broadcastGlobal({ type: 'booking:created', teacherId: targetId });
    }

    const latestDb = loadDb();
    res.json({
      ...result,
      teacher: latestDb.teachers.find((t) => t.id === targetId) || result.teacher,
      bookings: latestDb.bookings.filter((b) => b.teacherId === targetId),
    });
  });

  app.post('/api/teacher/google/disconnect', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId } = req.body || {};
    const targetId = isAdminUser(user) && typeof teacherId === 'string' && teacherId ? teacherId : user!.teacherId;
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    await revokeTeacherGoogleToken(teacher.id);
    const freshDb = loadDb();
    const freshTeacher = freshDb.teachers.find((t) => t.id === targetId) || teacher;
    delete freshDb.googleOAuthTokens[freshTeacher.id];
    freshTeacher.googleConnectedEmail = undefined;
    freshTeacher.googleCalendar = {
      connected: false,
      email: '',
      calendarId: 'primary',
      calendarName: '',
      availableCalendars: [],
      syncStatus: 'not_connected',
      syncedEvents: [],
    };
    freshTeacher.blockedSlots = freshTeacher.blockedSlots.filter((b) => b.source !== 'google_calendar');
    saveDb(freshDb);
    res.json({ ok: true, teacher: freshTeacher });
  });

  // Legacy client-pushed Google Calendar busy-block sync endpoint (kept compatible)
  app.post('/api/teacher/google-calendar-sync', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, googleEmail, busyBlocks, bookingGoogleEventUpdates } = req.body || {};
    const targetId = isAdminUser(user) && teacherId ? teacherId : user!.teacherId;
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }

    if (typeof googleEmail === 'string' && googleEmail.includes('@')) {
      teacher.googleConnectedEmail = googleEmail.trim();
      teacher.calendarEmail = googleEmail.trim();
      teacher.googleCalendar = {
        ...(teacher.googleCalendar || {
          connected: true,
          email: googleEmail.trim(),
          calendarId: 'primary',
          calendarName: 'Primary Calendar',
          availableCalendars: [],
          syncStatus: 'active',
        }),
        connected: true,
        email: googleEmail.trim(),
        syncStatus: 'active',
        lastSyncAt: new Date().toISOString(),
        lastError: undefined,
      };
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

  app.post('/api/teacher/ical-sync', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { teacherId, icalFeedUrl } = req.body || {};
    const targetId = isAdminUser(user) && teacherId ? teacherId : user!.teacherId;
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === targetId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    const feedUrl = typeof icalFeedUrl === 'string' && icalFeedUrl.trim() ? icalFeedUrl.trim() : teacher.icalFeedUrl;
    if (!feedUrl || !isSafeExternalHttpsUrl(feedUrl)) {
      res.status(400).json({
        error: 'Please enter a valid HTTPS Google Calendar, iCloud, or Outlook Secret iCal (.ics) URL.',
      });
      return;
    }
    teacher.icalFeedUrl = feedUrl;
    try {
      const icsRes = await fetch(feedUrl);
      if (!icsRes.ok) {
        res.status(502).json({ error: `Calendar feed returned HTTP ${icsRes.status}. Verify your Secret iCal URL.` });
        return;
      }
      const icsText = await icsRes.text();
      const icalSlots = parseIcalEvents(icsText);
      const nonIcal = teacher.blockedSlots.filter((s) => s.source !== 'ical');
      teacher.blockedSlots = [...nonIcal, ...icalSlots.slice(0, 150)];
      teacher.lastCalendarSync = new Date().toISOString();
      saveDb(db);
      res.json({ teacher, importedCount: icalSlots.length });
    } catch {
      res.status(502).json({ error: 'Unable to fetch the external iCal URL right now.' });
    }
  });

  app.post('/api/teacher/bookings/:bookingId/manage', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const { action, newDate, newStartTime } = req.body || {};
    const dbPre = loadDb();
    const existing = dbPre.bookings.find((b) => b.id === req.params.bookingId);
    if (!existing) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    if (!isAdminUser(user) && existing.teacherId !== user!.teacherId) {
      res.status(403).json({ error: 'Teachers may only manage their own calendar appointments.' });
      return;
    }

    const result = await withTeacherSlotLock(existing.teacherId, () => {
      const db = loadDb();
      const booking = db.bookings.find((b) => b.id === existing.id);
      const teacher = db.teachers.find((t) => t.id === existing.teacherId);
      if (!booking || !teacher) return { errorStatus: 404, error: 'Booking or teacher not found.' };

      if (action === 'cancel') {
        booking.status = 'cancelled';
        if (booking.paymentStatus === 'card_on_file_scheduled') booking.paymentStatus = 'cancelled_free';
        booking.cancelledAt = new Date().toISOString();
        const sched = db.paymentSchedules.find((s) => s.bookingId === booking.id && s.status === 'scheduled');
        if (sched) {
          sched.status = 'cancelled';
          sched.cancelledAt = booking.cancelledAt;
          sched.updatedAt = booking.cancelledAt;
        }
        pushNotification(db, {
          recipientType: 'client',
          recipientId: booking.studentId,
          recipientEmail: booking.studentEmail,
          category: 'booking_cancelled',
          title: 'Lesson Cancelled by Instructor',
          message: `${booking.serviceName} on ${booking.date} at ${booking.startTime} was cancelled by ${booking.teacherName}.`,
          bookingId: booking.id,
        });
        saveDb(db);
        return { ok: true, booking, syncAction: 'delete' as const };
      }

      if (action === 'reschedule') {
        if (typeof newDate !== 'string' || typeof newStartTime !== 'string' || !newDate || !newStartTime) {
          return { errorStatus: 400, error: 'New date and startTime are required.' };
        }
        const service = db.services.find((s) => s.id === booking.serviceId);
        const dur = booking.durationMinutes || service?.durationMinutes || 60;
        const available = computeAvailableSlots(teacher, newDate, dur, booking.id);
        if (!available.includes(newStartTime)) {
          return { errorStatus: 409, error: 'Target time slot is not available.' };
        }
        const tz = normalizeTimeZone(teacher.timeZone);
        booking.rescheduledFrom = `${booking.date} ${booking.startTime}`;
        booking.date = newDate;
        booking.startTime = newStartTime;
        booking.endTime = minutesToTime(timeToMinutes(newStartTime) + dur);
        booking.timeZone = tz;

        const sched = db.paymentSchedules.find((s) => s.bookingId === booking.id && s.status === 'scheduled');
        if (sched) {
          sched.lessonDate = newDate;
          sched.lessonStartTime = newStartTime;
          sched.timeZone = tz;
          sched.scheduledChargeAt = computeExact24hBeforeIso(newDate, newStartTime, tz);
          sched.updatedAt = new Date().toISOString();
        }
        const archive = db.lessonArchives.find((a) => a.roomId === booking.roomId);
        if (archive) archive.date = newDate;
        pushNotification(db, {
          recipientType: 'client',
          recipientId: booking.studentId,
          recipientEmail: booking.studentEmail,
          category: 'booking_rescheduled',
          title: 'Lesson Rescheduled by Instructor',
          message: `${booking.serviceName} moved to ${newDate} at ${newStartTime} (${tz}).`,
          bookingId: booking.id,
        });
        saveDb(db);
        return { ok: true, booking, syncAction: 'upsert' as const };
      }

      return { errorStatus: 400, error: 'Unsupported action.' };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await syncBookingMutationToGoogle(result.booking.teacherId, result.booking, result.syncAction);
    broadcastGlobal({ type: 'booking:created', teacherId: result.booking.teacherId, date: result.booking.date });
    res.json({ booking: result.booking });
  });

  app.post('/api/teacher/test-reminder', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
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

  // Owner / Master Admin can invite/add a future Associate Voice Teacher
  app.post('/api/teacher/add-associate', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const { name, email, phone, teachesInPerson, credentials, specialties, bio, timeZone, serviceIds } = req.body || {};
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
    const tz = typeof timeZone === 'string' && isValidTimeZone(timeZone) ? timeZone : 'America/New_York';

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
      timeZone: tz,
      googleCalendar: {
        connected: false,
        email: cleanEmail,
        calendarId: 'primary',
        calendarName: '',
        availableCalendars: [],
        syncStatus: 'not_connected',
      },
      phone: typeof phone === 'string' && phone.trim() ? phone.trim().slice(0, 40) : undefined,
      teachesInPerson: teachesInPerson !== false,
      weeklyHours: db.teachers[0].weeklyHours.map((d) => ({
        ...d,
        periods: (d.periods || [{ id: `p_${d.dayIndex}`, startTime: d.startTime, endTime: d.endTime }]).map((p) => ({ ...p })),
      })),
      breaks: [],
      timeOff: [],
      blockedSlots: [],
      wizardCompleted: false,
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
    const allowedServiceIds = Array.isArray(serviceIds) ? serviceIds : null;
    for (const s of db.services) {
      if (allowedServiceIds ? allowedServiceIds.includes(s.id) : s.id !== 'piano-30') {
        if (!s.teacherIds.includes(teacherId)) s.teacherIds.push(teacherId);
      }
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
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher authorization required.' });
      return;
    }
    const result = await evaluateDueScheduledPayments(() => broadcastGlobal({ type: 'billing:auto-charged' }));
    res.json({ ok: true, ...result });
  });

  // --- Master Administrator Console Endpoints ---
  app.get('/api/admin/overview', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const clients = db.users
      .filter((u) => u.role === 'student')
      .map((u) => ({
        id: u.id,
        email: u.email,
        firstName: u.firstName,
        lastName: u.lastName,
        displayName: formatShortName(u.firstName, u.lastName),
        phone: u.phone || '',
        address: u.address || null,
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
          : null,
        prepaidCredits: u.prepaidCredits?.filter((c) => c.remainingCount > 0) || [],
        lastLessonDate: u.lastLessonDate,
        createdAt: u.createdAt,
      }));

    res.json({
      checklist: buildAdminChecklist(db),
      integrationConfig: {
        ...db.integrationConfig,
        helcimApiTokenPresent: Boolean(process.env.HELCIM_API_TOKEN),
        helcimEnvironment: getPaymentEnvironmentInfo().paymentEnvironment,
        helcimIsLiveCharge: getPaymentEnvironmentInfo().isLiveCharge,
        helcimEnvironmentLabel: getPaymentEnvironmentInfo().label,
        helcimWebhookVerifierPresent: Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN),
        googleOAuthConfigured: hasServerGoogleOAuthConfig(),
        smtpConfigured: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
        twilioConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
      },
      bookingPolicies: db.bookingPolicies,
      teachers: db.teachers,
      services: db.services,
      promoCodes: db.promoCodes || [],
      clients,
      bookings: db.bookings,
      paymentSchedules: db.paymentSchedules,
      paymentTransactions: db.paymentTransactions,
      notifications: db.notifications.slice(0, 100),
      applications: db.applications,
      reminderLogs: db.reminderLogs.slice(0, 80),
    });
  });

  // --- Administrator Database Backup & Recovery Endpoints ---
  app.get('/api/admin/backup/status', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    res.json({
      dbHealth: getDbHealthState(),
      backup: getSanitizedBackupStatus(),
    });
  });

  app.get('/api/admin/backup/download', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    try {
      const db = loadDb();
      const { json } = createValidatedSnapshotJson(db, { skipShrinkCheck: true });
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 16);
      res.setHeader('Cache-Control', 'no-store');
      if (req.query.format === 'encrypted') {
        if (!isBackupEncryptionConfigured()) {
          res.status(400).json({ error: 'BACKUP_ENCRYPTION_KEY is not configured on the server.' });
          return;
        }
        const encrypted = encryptBackupPayload(json);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="vmvs-studio-db-${stamp}Z.vmvsbak"`);
        res.send(encrypted);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="vmvs-studio-db-${stamp}Z.json"`);
      res.send(json);
    } catch (err) {
      console.error('[Backup] Manual admin backup download failed:', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to create database backup.' });
    }
  });

  app.post('/api/admin/backup/run', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const result = await runEncryptedDatabaseBackup({ reason: 'manual' });
    res.status(result.ok ? 200 : 400).json({
      ...result,
      backup: getSanitizedBackupStatus(),
    });
  });

  // --- Admin Promo Codes CRUD ---
  app.get('/api/admin/promo-codes', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    res.json({ promoCodes: db.promoCodes || [] });
  });

  app.post('/api/admin/promo-codes', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const {
      code,
      description,
      enabled,
      fixedFinalPriceUsd,
      percentOff,
      amountOffUsd,
      expiresAt,
      maxRedemptions,
      allowedEmails,
      requireAuthorizedAccount,
      singleUsePerCustomer,
    } = req.body || {};
    const cleanCode = typeof code === 'string' ? code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') : '';
    if (!cleanCode || cleanCode.length < 3) {
      res.status(400).json({ error: 'Promo code must be at least 3 alphanumeric characters.' });
      return;
    }
    const db = loadDb();
    if (!Array.isArray(db.promoCodes)) db.promoCodes = [];
    if (db.promoCodes.some((p) => p.code.toUpperCase() === cleanCode)) {
      res.status(409).json({ error: `Promo code "${cleanCode}" already exists.` });
      return;
    }
    const parsedEmails = Array.isArray(allowedEmails)
      ? allowedEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)
      : typeof allowedEmails === 'string'
      ? allowedEmails.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean)
      : [];
    const nowIso = new Date().toISOString();
    const record: PromoCodeRecord = {
      code: cleanCode,
      description: String(description || 'Studio promotional code').slice(0, 200),
      enabled: enabled !== false,
      fixedFinalPriceUsd: typeof fixedFinalPriceUsd === 'number' && fixedFinalPriceUsd >= 0 ? Number(fixedFinalPriceUsd.toFixed(2)) : undefined,
      discountPercent: typeof percentOff === 'number' && percentOff > 0 ? Math.min(100, percentOff) : undefined,
      discountAmountUsd: typeof amountOffUsd === 'number' && amountOffUsd > 0 ? Number(amountOffUsd.toFixed(2)) : undefined,
      expiresAt: typeof expiresAt === 'string' && expiresAt.trim() ? expiresAt.trim() : undefined,
      maxRedemptions: typeof maxRedemptions === 'number' && maxRedemptions >= 0 ? Math.floor(maxRedemptions) : 0,
      redemptionCount: 0,
      allowedEmails: parsedEmails,
      requireAuthorizedAccount: Boolean(requireAuthorizedAccount),
      singleUsePerCustomer: Boolean(singleUsePerCustomer),
      redeemedByEmails: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.promoCodes.unshift(record);
    saveDb(db);
    res.json({ promoCode: record, promoCodes: db.promoCodes });
  });

  app.put('/api/admin/promo-codes/:code', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const targetCode = req.params.code.trim().toUpperCase();
    const db = loadDb();
    const promo = (db.promoCodes || []).find((p) => p.code.toUpperCase() === targetCode);
    if (!promo) {
      res.status(404).json({ error: 'Promo code not found.' });
      return;
    }
    const {
      description,
      enabled,
      fixedFinalPriceUsd,
      percentOff,
      amountOffUsd,
      expiresAt,
      maxRedemptions,
      allowedEmails,
      requireAuthorizedAccount,
      singleUsePerCustomer,
    } = req.body || {};
    if (typeof description === 'string') promo.description = description.slice(0, 200);
    if (typeof enabled === 'boolean') promo.enabled = enabled;
    if (fixedFinalPriceUsd === null || fixedFinalPriceUsd === '') promo.fixedFinalPriceUsd = undefined;
    else if (typeof fixedFinalPriceUsd === 'number' && fixedFinalPriceUsd >= 0) promo.fixedFinalPriceUsd = Number(fixedFinalPriceUsd.toFixed(2));
    if (percentOff === null || percentOff === '') promo.discountPercent = undefined;
    else if (typeof percentOff === 'number' && percentOff >= 0) promo.discountPercent = Math.min(100, percentOff);
    if (amountOffUsd === null || amountOffUsd === '') promo.discountAmountUsd = undefined;
    else if (typeof amountOffUsd === 'number' && amountOffUsd >= 0) promo.discountAmountUsd = Number(amountOffUsd.toFixed(2));
    if (expiresAt === null || expiresAt === '') promo.expiresAt = undefined;
    else if (typeof expiresAt === 'string') promo.expiresAt = expiresAt.trim();
    if (maxRedemptions === null || maxRedemptions === '') promo.maxRedemptions = 0;
    else if (typeof maxRedemptions === 'number' && maxRedemptions >= 0) promo.maxRedemptions = Math.floor(maxRedemptions);
    if (allowedEmails !== undefined) {
      promo.allowedEmails = Array.isArray(allowedEmails)
        ? allowedEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)
        : String(allowedEmails).split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
    }
    if (typeof requireAuthorizedAccount === 'boolean') promo.requireAuthorizedAccount = requireAuthorizedAccount;
    if (typeof singleUsePerCustomer === 'boolean') promo.singleUsePerCustomer = singleUsePerCustomer;
    promo.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json({ promoCode: promo, promoCodes: db.promoCodes });
  });

  app.delete('/api/admin/promo-codes/:code', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const targetCode = req.params.code.trim().toUpperCase();
    const db = loadDb();
    db.promoCodes = (db.promoCodes || []).filter((p) => p.code.toUpperCase() !== targetCode);
    saveDb(db);
    res.json({ ok: true, promoCodes: db.promoCodes });
  });

  app.put('/api/admin/teachers/:teacherId', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const teacher = db.teachers.find((t) => t.id === req.params.teacherId);
    if (!teacher) {
      res.status(404).json({ error: 'Teacher not found.' });
      return;
    }
    const {
      name,
      title,
      credentials,
      specialties,
      bio,
      teachesInPerson,
      isActive,
      timeZone,
      calendarEmail,
      phone,
      serviceIdsOffered,
    } = req.body || {};

    if (typeof name === 'string' && name.trim()) {
      teacher.name = name.trim();
      const pts = teacher.name.split(' ');
      teacher.shortName = formatShortName(pts[0], pts.slice(1).join(' '));
    }
    if (typeof title === 'string' && title.trim()) teacher.title = title.trim();
    if (typeof credentials === 'string' && credentials.trim()) teacher.credentials = credentials.trim();
    if (Array.isArray(specialties)) teacher.specialties = specialties.map((s) => String(s).trim()).filter(Boolean);
    if (typeof bio === 'string' && bio.trim()) teacher.bio = bio.trim();
    if (typeof teachesInPerson === 'boolean') teacher.teachesInPerson = teachesInPerson;
    if (typeof isActive === 'boolean') teacher.isActive = isActive;
    if (typeof timeZone === 'string' && isValidTimeZone(timeZone.trim())) teacher.timeZone = timeZone.trim();
    if (typeof calendarEmail === 'string' && calendarEmail.includes('@')) teacher.calendarEmail = calendarEmail.trim();
    if (typeof phone === 'string') teacher.phone = phone.trim();

    if (Array.isArray(serviceIdsOffered)) {
      for (const s of db.services) {
        const shouldHave = serviceIdsOffered.includes(s.id);
        if (shouldHave && !s.teacherIds.includes(teacher.id)) {
          s.teacherIds.push(teacher.id);
        } else if (!shouldHave) {
          s.teacherIds = s.teacherIds.filter((id) => id !== teacher.id);
        }
      }
    }
    saveDb(db);
    broadcastGlobal({ type: 'teacher:updated', teacherId: teacher.id });
    res.json({ teacher });
  });

  app.post('/api/admin/services', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const {
      name,
      durationMinutes,
      priceUsd,
      recurringPriceUsd,
      inPersonPriceUsd,
      inPersonRecurringPriceUsd,
      pack5OnlinePriceUsd,
      pack5InPersonPriceUsd,
      description,
      format,
      teacherIds,
      eligibleForPack5,
      eligibleForRecurring,
    } = req.body || {};

    if (typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Service name is required.' });
      return;
    }
    const db = loadDb();
    const id = `svc_${crypto.randomUUID().slice(0, 6)}`;
    const newService: ServiceItem = {
      id,
      name: name.trim().slice(0, 120),
      durationMinutes: Math.max(15, Math.min(180, Number(durationMinutes || 60))),
      priceUsd: Math.max(0, Number(priceUsd || 0)),
      recurringPriceUsd: recurringPriceUsd !== undefined ? Number(recurringPriceUsd) : undefined,
      inPersonPriceUsd: inPersonPriceUsd !== undefined ? Number(inPersonPriceUsd) : undefined,
      inPersonRecurringPriceUsd: inPersonRecurringPriceUsd !== undefined ? Number(inPersonRecurringPriceUsd) : undefined,
      pack5OnlinePriceUsd: pack5OnlinePriceUsd !== undefined ? Number(pack5OnlinePriceUsd) : undefined,
      pack5InPersonPriceUsd: pack5InPersonPriceUsd !== undefined ? Number(pack5InPersonPriceUsd) : undefined,
      description: String(description || '').trim().slice(0, 500),
      format: ['in-person', 'online', 'both'].includes(format) ? format : 'both',
      teacherIds: Array.isArray(teacherIds) && teacherIds.length > 0 ? teacherIds : db.teachers.map((t) => t.id),
      eligibleForPack5: Boolean(eligibleForPack5),
      eligibleForRecurring: eligibleForRecurring !== false,
      isActive: true,
    };
    db.services.push(newService);
    saveDb(db);
    res.json({ service: newService });
  });

  app.put('/api/admin/services/:serviceId', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const service = db.services.find((s) => s.id === req.params.serviceId);
    if (!service) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    const b = req.body || {};
    if (typeof b.name === 'string' && b.name.trim()) service.name = b.name.trim().slice(0, 120);
    if (b.durationMinutes !== undefined) service.durationMinutes = Math.max(15, Math.min(180, Number(b.durationMinutes)));
    if (b.priceUsd !== undefined) service.priceUsd = Math.max(0, Number(b.priceUsd));
    if (b.recurringPriceUsd !== undefined) service.recurringPriceUsd = Number(b.recurringPriceUsd);
    if (b.inPersonPriceUsd !== undefined) service.inPersonPriceUsd = Number(b.inPersonPriceUsd);
    if (b.inPersonRecurringPriceUsd !== undefined) service.inPersonRecurringPriceUsd = Number(b.inPersonRecurringPriceUsd);
    if (b.pack5OnlinePriceUsd !== undefined) service.pack5OnlinePriceUsd = Number(b.pack5OnlinePriceUsd);
    if (b.pack5InPersonPriceUsd !== undefined) service.pack5InPersonPriceUsd = Number(b.pack5InPersonPriceUsd);
    if (typeof b.description === 'string') service.description = b.description.trim().slice(0, 500);
    if (['in-person', 'online', 'both'].includes(b.format)) service.format = b.format;
    if (Array.isArray(b.teacherIds)) service.teacherIds = b.teacherIds;
    if (typeof b.eligibleForPack5 === 'boolean') service.eligibleForPack5 = b.eligibleForPack5;
    if (typeof b.eligibleForRecurring === 'boolean') service.eligibleForRecurring = b.eligibleForRecurring;
    if (typeof b.isActive === 'boolean') service.isActive = b.isActive;
    saveDb(db);
    res.json({ service });
  });

  app.put('/api/admin/policies', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const b = req.body || {};
    db.bookingPolicies = {
      minAdvanceNoticeHours: Math.max(0, Math.min(168, Number(b.minAdvanceNoticeHours ?? db.bookingPolicies.minAdvanceNoticeHours))),
      maxAdvanceBookingDays: Math.max(7, Math.min(365, Number(b.maxAdvanceBookingDays ?? db.bookingPolicies.maxAdvanceBookingDays))),
      bufferMinutesBetweenLessons: Math.max(0, Math.min(60, Number(b.bufferMinutesBetweenLessons ?? db.bookingPolicies.bufferMinutesBetweenLessons))),
      slotIntervalMinutes: [15, 30, 45, 60].includes(Number(b.slotIntervalMinutes)) ? Number(b.slotIntervalMinutes) : db.bookingPolicies.slotIntervalMinutes,
      cancellationCutoffHours: Math.max(0, Math.min(168, Number(b.cancellationCutoffHours ?? db.bookingPolicies.cancellationCutoffHours))),
      rescheduleCutoffHours: Math.max(0, Math.min(168, Number(b.rescheduleCutoffHours ?? db.bookingPolicies.rescheduleCutoffHours))),
      recurringWeeksPerSeries: Math.max(1, Math.min(12, Number(b.recurringWeeksPerSeries ?? db.bookingPolicies.recurringWeeksPerSeries))),
      consultNoShowFeeUsd: Math.max(0, Math.min(50, Number(b.consultNoShowFeeUsd ?? db.bookingPolicies.consultNoShowFeeUsd))),
      reminderTimings: {
        studentEmailHours: Number(b.reminderTimings?.studentEmailHours ?? db.bookingPolicies.reminderTimings.studentEmailHours),
        teacherReportHours: Number(b.reminderTimings?.teacherReportHours ?? db.bookingPolicies.reminderTimings.teacherReportHours),
        studentSmsHours: Number(b.reminderTimings?.studentSmsHours ?? db.bookingPolicies.reminderTimings.studentSmsHours),
        teacherAlertHours: Number(b.reminderTimings?.teacherAlertHours ?? db.bookingPolicies.reminderTimings.teacherAlertHours),
      },
    };
    saveDb(db);
    res.json({ bookingPolicies: db.bookingPolicies });
  });

  app.post('/api/admin/bookings/:bookingId/manage', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const { action, newDate, newStartTime, cancelSeries } = req.body || {};
    const preDb = loadDb();
    const targetBooking = preDb.bookings.find((b) => b.id === req.params.bookingId);
    if (!targetBooking) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    const result = await withTeacherSlotLock(targetBooking.teacherId, async () => {
      const db = loadDb();
      const booking = db.bookings.find((b) => b.id === targetBooking.id);
      const teacher = db.teachers.find((t) => t.id === targetBooking.teacherId);
      if (!booking || !teacher) return { errorStatus: 404, error: 'Booking or teacher missing.' };

      const affectedForGoogle: { bk: BookingRecord; syncAction: 'upsert' | 'delete' }[] = [];

      if (action === 'cancel') {
        const targets =
          cancelSeries && booking.recurringSeriesId
            ? db.bookings.filter((b) => b.recurringSeriesId === booking.recurringSeriesId && b.status === 'confirmed')
            : [booking];
        const nowIso = new Date().toISOString();
        for (const bk of targets) {
          bk.status = 'cancelled';
          if (bk.paymentStatus === 'card_on_file_scheduled') bk.paymentStatus = 'cancelled_free';
          bk.cancelledAt = nowIso;
          const sched = db.paymentSchedules.find((s) => s.bookingId === bk.id && s.status === 'scheduled');
          if (sched) {
            sched.status = 'cancelled';
            sched.cancelledAt = nowIso;
            sched.updatedAt = nowIso;
          }
          affectedForGoogle.push({ bk, syncAction: 'delete' });
        }
        saveDb(db);
        return { ok: true, booking, affectedForGoogle };
      }

      if (action === 'reschedule') {
        if (typeof newDate !== 'string' || typeof newStartTime !== 'string') {
          return { errorStatus: 400, error: 'New date and startTime are required.' };
        }
        const service = db.services.find((s) => s.id === booking.serviceId);
        const dur = booking.durationMinutes || service?.durationMinutes || 60;
        const available = computeAvailableSlots(teacher, newDate, dur, booking.id);
        if (!available.includes(newStartTime)) {
          return { errorStatus: 409, error: 'Target time slot conflicts with working hours, breaks, or an existing event.' };
        }
        const tz = normalizeTimeZone(teacher.timeZone);
        booking.rescheduledFrom = `${booking.date} ${booking.startTime}`;
        booking.date = newDate;
        booking.startTime = newStartTime;
        booking.endTime = minutesToTime(timeToMinutes(newStartTime) + dur);
        booking.timeZone = tz;
        const sched = db.paymentSchedules.find((s) => s.bookingId === booking.id && s.status === 'scheduled');
        if (sched) {
          sched.lessonDate = newDate;
          sched.lessonStartTime = newStartTime;
          sched.timeZone = tz;
          sched.scheduledChargeAt = computeExact24hBeforeIso(newDate, newStartTime, tz);
          sched.updatedAt = new Date().toISOString();
        }
        affectedForGoogle.push({ bk: booking, syncAction: 'upsert' });
        saveDb(db);
        return { ok: true, booking, affectedForGoogle };
      }

      if (action === 'charge_now') {
        if (booking.amountUsd <= 0) {
          return { errorStatus: 400, error: 'Lesson amount is $0.00.' };
        }
        const studentUser = db.users.find(
          (u) => u.id === booking.studentId || u.email.toLowerCase() === booking.studentEmail.toLowerCase()
        );
        const resCharge = await chargeSavedCardWithHelcim(
          studentUser,
          booking.amountUsd,
          'HX-ADMIN',
          `vmvs-admin-${booking.id}-${Date.now()}`
        );
        if (!resCharge.chargeSucceeded) {
          return { errorStatus: 502, error: resCharge.errorMessage || 'Helcim charge failed.' };
        }
        const nowIso = new Date().toISOString();
        booking.paymentStatus = 'paid';
        booking.paymentProcessor = resCharge.processor;
        booking.helcimTransactionId = resCharge.transactionId;
        booking.chargedAt = nowIso;
        const sched = db.paymentSchedules.find((s) => s.bookingId === booking.id);
        if (sched) {
          sched.status = 'paid';
          sched.transactionId = resCharge.transactionId;
          sched.processor = resCharge.processor;
          sched.processedAt = nowIso;
          sched.updatedAt = nowIso;
        }
        recordTransaction(db, {
          bookingId: booking.id,
          paymentScheduleId: sched?.id,
          studentId: booking.studentId,
          studentName: booking.studentName,
          studentEmail: booking.studentEmail,
          teacherId: booking.teacherId,
          teacherName: booking.teacherName,
          serviceName: booking.serviceName,
          type: 'purchase',
          amountUsd: booking.amountUsd,
          status: 'succeeded',
          processor: resCharge.processor,
          helcimTransactionId: resCharge.transactionId,
        });
        saveDb(db);
        return { ok: true, booking, affectedForGoogle };
      }

      return { errorStatus: 400, error: 'Unsupported admin booking action.' };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    for (const item of result.affectedForGoogle) {
      await syncBookingMutationToGoogle(item.bk.teacherId, item.bk, item.syncAction);
    }
    broadcastGlobal({ type: 'booking:created', teacherId: result.booking.teacherId, date: result.booking.date });
    res.json({ booking: result.booking });
  });

  app.post('/api/admin/helcim/config', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const { helcimEnvironment } = req.body || {};
    const db = loadDb();
    if (helcimEnvironment === 'sandbox' || helcimEnvironment === 'production') {
      db.integrationConfig.helcimEnvironment = helcimEnvironment;
    }
    db.integrationConfig.helcimConnected = Boolean(process.env.HELCIM_API_TOKEN);
    db.integrationConfig.helcimWebhookConfigured = Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN);
    db.integrationConfig.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json({ integrationConfig: db.integrationConfig });
  });

  app.post('/api/admin/helcim/test', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const helcimToken = process.env.HELCIM_API_TOKEN;
    const nowIso = new Date().toISOString();

    if (!helcimToken) {
      db.integrationConfig.helcimConnected = false;
      db.integrationConfig.helcimLastTestedAt = nowIso;
      db.integrationConfig.helcimLastTestStatus = 'failed';
      db.integrationConfig.helcimLastTestMessage =
        'HELCIM_API_TOKEN is missing from AI Studio Secrets. Cannot reach live Helcim merchant API yet.';
      db.integrationConfig.updatedAt = nowIso;
      saveDb(db);
      res.status(400).json({
        ok: false,
        integrationConfig: db.integrationConfig,
        error: db.integrationConfig.helcimLastTestMessage,
      });
      return;
    }

    try {
      const testRes = await fetch('https://api.helcim.com/v2/connection-test', {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'api-token': helcimToken,
        },
      });
      const testBody = (await testRes.json().catch(() => ({}))) as { message?: string; errors?: unknown };
      if (!testRes.ok) {
        db.integrationConfig.helcimConnected = false;
        db.integrationConfig.helcimLastTestedAt = nowIso;
        db.integrationConfig.helcimLastTestStatus = 'failed';
        db.integrationConfig.helcimLastTestMessage =
          testBody?.message || `Helcim returned HTTP ${testRes.status}. Verify HELCIM_API_TOKEN permissions.`;
        db.integrationConfig.updatedAt = nowIso;
        saveDb(db);
        res.status(502).json({
          ok: false,
          integrationConfig: db.integrationConfig,
          error: db.integrationConfig.helcimLastTestMessage,
        });
        return;
      }

      db.integrationConfig.helcimConnected = true;
      db.integrationConfig.helcimLastTestedAt = nowIso;
      db.integrationConfig.helcimLastTestStatus = 'passed';
      db.integrationConfig.helcimLastTestMessage = `Helcim merchant connection verified (${db.integrationConfig.helcimEnvironment}).`;
      db.integrationConfig.updatedAt = nowIso;
      saveDb(db);
      res.json({ ok: true, integrationConfig: db.integrationConfig });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network error reaching Helcim.';
      db.integrationConfig.helcimLastTestedAt = nowIso;
      db.integrationConfig.helcimLastTestStatus = 'failed';
      db.integrationConfig.helcimLastTestMessage = msg;
      db.integrationConfig.updatedAt = nowIso;
      saveDb(db);
      res.status(502).json({ ok: false, integrationConfig: db.integrationConfig, error: msg });
    }
  });

  app.post('/api/admin/payments/:transactionId/refund', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user)) {
      res.status(403).json({ error: 'Master Administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const tx = db.paymentTransactions.find((t) => t.id === req.params.transactionId);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    if (tx.status === 'refunded' || tx.type === 'refund') {
      res.status(400).json({ error: 'Transaction has already been refunded.' });
      return;
    }

    const helcimToken = process.env.HELCIM_API_TOKEN;
    let refundTxId = `HX-REF-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    if (tx.processor === 'helcim' && helcimToken && tx.helcimTransactionId) {
      try {
        const refRes = await fetch('https://api.helcim.com/v2/payment/refund', {
          method: 'POST',
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'api-token': helcimToken,
          },
          body: JSON.stringify({
            originalTransactionId: Number(tx.helcimTransactionId) || tx.helcimTransactionId,
            amount: Number(tx.amountUsd.toFixed(2)),
            ipAddress: '127.0.0.1',
          }),
        });
        const refData = (await refRes.json().catch(() => ({}))) as { transactionId?: string | number; errors?: unknown };
        if (!refRes.ok) {
          res.status(502).json({
            error: refData?.errors ? JSON.stringify(refData.errors) : `Helcim refund failed (HTTP ${refRes.status}).`,
          });
          return;
        }
        refundTxId = String(refData.transactionId || refundTxId);
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to reach Helcim for refund.' });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    tx.status = 'refunded';
    if (tx.bookingId) {
      const bk = db.bookings.find((b) => b.id === tx.bookingId);
      if (bk) {
        bk.paymentStatus = 'refunded';
        bk.refundedAt = nowIso;
      }
    }
    if (tx.paymentScheduleId) {
      const sched = db.paymentSchedules.find((s) => s.id === tx.paymentScheduleId);
      if (sched) {
        sched.status = 'refunded';
        sched.updatedAt = nowIso;
      }
    }

    const refundTx = recordTransaction(db, {
      bookingId: tx.bookingId,
      paymentScheduleId: tx.paymentScheduleId,
      studentId: tx.studentId,
      studentName: tx.studentName,
      studentEmail: tx.studentEmail,
      teacherId: tx.teacherId,
      teacherName: tx.teacherName,
      serviceName: `Refund: ${tx.serviceName}`,
      type: 'refund',
      amountUsd: tx.amountUsd,
      status: 'refunded',
      processor: tx.processor,
      helcimTransactionId: refundTxId,
    });
    pushNotification(db, {
      recipientType: 'client',
      recipientId: tx.studentId,
      recipientEmail: tx.studentEmail,
      category: 'payment_refunded',
      title: 'Payment Refunded',
      message: `$${tx.amountUsd.toFixed(2)} for ${tx.serviceName} has been refunded (${refundTxId}).`,
      bookingId: tx.bookingId,
    });
    saveDb(db);
    res.json({ ok: true, refundTx, originalTx: tx });
  });

  app.post('/api/admin/notifications/read', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isFacultyUser(user)) {
      res.status(403).json({ error: 'Faculty authorization required.' });
      return;
    }
    const db = loadDb();
    for (const n of db.notifications) {
      if (
        (n.recipientType === 'teacher' && n.recipientId === user!.teacherId) ||
        (isAdminUser(user) && n.recipientType === 'admin')
      ) {
        n.read = true;
      }
    }
    saveDb(db);
    res.json({ ok: true });
  });

  // --- Student Portal: Lessons, Cancel/Reschedule (>24h), Billing & Cards, Series, Private Notes, Forum, Games ---
  app.get('/api/student/portal', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    await evaluateDueScheduledPayments(() => broadcastGlobal({ type: 'billing:auto-charged' }));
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
    const paymentSchedules = db.paymentSchedules.filter(
      (s) => s.studentId === user.id || s.studentEmail.toLowerCase() === user.email.toLowerCase()
    );
    const paymentTransactions = db.paymentTransactions.filter(
      (t) => t.studentId === user.id || t.studentEmail.toLowerCase() === user.email.toLowerCase()
    );
    const notifications = db.notifications.filter(
      (n) =>
        n.recipientType === 'client' &&
        (n.recipientId === user.id || n.recipientEmail?.toLowerCase() === user.email.toLowerCase())
    );

    res.json({
      portalAccess,
      hasCompletedTour: Boolean(storedUser?.hasCompletedTour),
      studioSmsNumber: STUDIO_SMS_DISPLAY_NUMBER,
      phone: storedUser?.phone || user.phone || '',
      address: storedUser?.address || user.address || null,
      savedPaymentMethod: user.savedPaymentMethod || null,
      prepaidCredits: storedUser?.prepaidCredits?.filter((c) => c.remainingCount > 0) || [],
      bookings: myBookings,
      paymentSchedules,
      paymentTransactions,
      notifications: notifications.slice(0, 40),
      bookingPolicies: db.bookingPolicies,
      toolboxSubmissions: db.toolboxSubmissions.filter(
        (s) => s.studentId === user.id || s.studentEmail.toLowerCase() === user.email.toLowerCase()
      ),
      practiceLogs: portalAccess.locked ? [] : myPracticeLogs,
      studentReminderLogs,
      notes: portalAccess.locked ? [] : myNotes,
      lessonArchives,
      forumPosts: portalAccess.locked
        ? []
        : db.forumPosts
            .slice()
            .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
            .slice(0, 60)
            .map((p) => ({
              ...p,
              topic: p.topic === 'Progress Win' ? 'Progress/Win' : p.topic,
            })),
      progress: {
        ...progress,
        earPartAHighScore: progress.earPartAHighScore ?? 0,
        earPartBHighScore: progress.earPartBHighScore ?? 0,
        earPartCHighScore: progress.earPartCHighScore ?? 0,
        vocalHighScore: progress.vocalHighScore ?? 0,
        simonSingsHighScore: progress.simonSingsHighScore ?? 0,
        simonSingsBestLength: progress.simonSingsBestLength ?? 0,
        recentResults: Array.isArray(progress.recentResults) ? progress.recentResults : [],
      },
      leaderboard: portalAccess.locked ? [] : leaderboard,
    });
  });

  app.put('/api/student/profile', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const { firstName, lastName, phone, address } = req.body || {};
    const db = loadDb();
    const storedUser = db.users.find((u) => u.id === user.id);
    if (!storedUser) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    if (typeof firstName === 'string' && firstName.trim()) storedUser.firstName = firstName.trim().slice(0, 60);
    if (typeof lastName === 'string') storedUser.lastName = lastName.trim().slice(0, 60);
    if (typeof phone === 'string' && phone.trim()) storedUser.phone = phone.trim().slice(0, 40);
    if (address && typeof address === 'object') {
      const a = address as StudentAddress;
      if (!a.street?.trim() || !a.city?.trim() || !a.state?.trim() || !a.postalCode?.trim() || !a.country?.trim()) {
        res.status(400).json({ error: 'Street address, city, state, postal code, and country are required.' });
        return;
      }
      storedUser.address = {
        street: a.street.trim(),
        unit: a.unit?.trim() || undefined,
        city: a.city.trim(),
        state: a.state.trim(),
        postalCode: a.postalCode.trim(),
        country: a.country.trim(),
      };
    }
    saveDb(db);
    res.json({ user: toAuthUser(storedUser.id) });
  });

  app.post('/api/student/payment-method/initialize', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const helcimToken = process.env.HELCIM_API_TOKEN;
    if (!helcimToken) {
      const checkoutToken = `cardupd_${crypto.randomUUID()}`;
      pendingCardUpdates.set(checkoutToken, { userId: user.id, createdAt: Date.now() });
      res.json({ mode: 'helcim_preview', checkoutToken });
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
          paymentType: 'verify',
          amount: 0,
          currency: 'USD',
          paymentMethod: 'cc',
          confirmationScreen: false,
          hasConvenienceFee: 0,
        }),
      });
      const helcimData = (await helcimRes.json()) as { checkoutToken?: string };
      if (!helcimRes.ok || !helcimData.checkoutToken) {
        res.status(502).json({ error: 'Unable to initialize Helcim card update.' });
        return;
      }
      pendingCardUpdates.set(helcimData.checkoutToken, { userId: user.id, createdAt: Date.now() });
      res.json({ mode: 'helcim_live', checkoutToken: helcimData.checkoutToken });
    } catch {
      res.status(502).json({ error: 'Unable to reach Helcim.' });
    }
  });

  app.post('/api/student/payment-method/confirm', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const { checkoutToken, helcimResponse, previewCardDetails } = req.body || {};
    if (typeof checkoutToken !== 'string' || !pendingCardUpdates.has(checkoutToken)) {
      res.status(400).json({ error: 'Card update session expired or invalid.' });
      return;
    }
    const pending = pendingCardUpdates.get(checkoutToken)!;
    if (pending.userId !== user.id) {
      res.status(403).json({ error: 'Session mismatch.' });
      return;
    }

    const db = loadDb();
    const storedUser = db.users.find((u) => u.id === user.id);
    if (!storedUser) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    let savedMethod: SavedPaymentMethod;
    let processor: 'helcim' | 'helcim_preview' = 'helcim_preview';
    if (checkoutToken.startsWith('cardupd_') && !process.env.HELCIM_API_TOKEN) {
      const pCard = previewCardDetails || {};
      const digits = String(pCard.cardNumber || '').replace(/\D/g, '');
      if (digits.length < 13) {
        res.status(400).json({ error: 'Enter a valid credit or debit card number.' });
        return;
      }
      savedMethod = {
        id: `hc_${crypto.randomUUID().slice(0, 8)}`,
        brand: digits.startsWith('4') ? 'Visa' : digits.startsWith('5') ? 'Mastercard' : digits.startsWith('3') ? 'Amex' : 'Card',
        last4: digits.slice(-4),
        expMonth: String(pCard.expMonth || '09').padStart(2, '0'),
        expYear: String(pCard.expYear || '2029'),
        cardholderName: String(pCard.cardholderName || `${storedUser.firstName} ${storedUser.lastName}`).trim(),
        billingAddress: storedUser.address || {
          street: 'Philadelphia Studio Client',
          city: 'Philadelphia',
          state: 'PA',
          postalCode: '19104',
          country: 'US',
        },
        recurringConsentAcceptedAt: new Date().toISOString(),
        savedAt: new Date().toISOString(),
      };
    } else {
      const data = helcimResponse?.data || helcimResponse;
      if (!data || (data.status !== 'APPROVED' && helcimResponse?.status !== 'APPROVED')) {
        res.status(402).json({ error: 'Helcim card verification was not approved.' });
        return;
      }
      processor = 'helcim';
      savedMethod = {
        id: `hc_${crypto.randomUUID().slice(0, 8)}`,
        brand: String(data.cardType || 'Card'),
        last4: String(data.cardNumber || '0000').slice(-4),
        expMonth: '01',
        expYear: '2030',
        cardholderName: `${storedUser.firstName} ${storedUser.lastName}`.trim(),
        helcimCustomerCode: data.customerCode ? String(data.customerCode) : undefined,
        helcimCardToken: data.cardToken ? String(data.cardToken) : undefined,
        billingAddress: storedUser.address || {
          street: 'Philadelphia Studio Client',
          city: 'Philadelphia',
          state: 'PA',
          postalCode: '19104',
          country: 'US',
        },
        recurringConsentAcceptedAt: new Date().toISOString(),
        savedAt: new Date().toISOString(),
      };
    }

    storedUser.savedPaymentMethod = savedMethod;
    recordTransaction(db, {
      studentId: storedUser.id,
      studentName: `${storedUser.firstName} ${storedUser.lastName}`.trim(),
      studentEmail: storedUser.email,
      serviceName: 'Saved Payment Method Update',
      type: 'verify',
      amountUsd: 0,
      status: 'verified',
      processor,
      helcimTransactionId: savedMethod.id,
    });
    saveDb(db);
    pendingCardUpdates.delete(checkoutToken);
    res.json({ user: toAuthUser(storedUser.id), savedPaymentMethod: savedMethod });
  });

  app.post('/api/student/payment-schedules/:scheduleId/retry', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const db = loadDb();
    const sched = db.paymentSchedules.find((s) => s.id === req.params.scheduleId);
    if (!sched) {
      res.status(404).json({ error: 'Payment schedule not found.' });
      return;
    }
    if (!isAdminUser(user) && sched.studentId !== user.id && sched.studentEmail.toLowerCase() !== user.email.toLowerCase()) {
      res.status(403).json({ error: 'Not authorized for this payment schedule.' });
      return;
    }
    if (sched.status === 'paid') {
      res.json({ ok: true, schedule: sched });
      return;
    }

    const studentUser = db.users.find(
      (u) => u.id === sched.studentId || u.email.toLowerCase() === sched.studentEmail.toLowerCase()
    );
    if (!studentUser?.savedPaymentMethod) {
      res.status(400).json({ error: 'No saved card on file. Save a credit card first.' });
      return;
    }

    sched.attempts += 1;
    const chargeRes = await chargeSavedCardWithHelcim(
      studentUser,
      sched.amountUsd,
      'HX-RETRY',
      `${sched.idempotencyKey}-retry-${sched.attempts}`
    );
    const nowIso = new Date().toISOString();
    const booking = db.bookings.find((b) => b.id === sched.bookingId);

    if (!chargeRes.chargeSucceeded) {
      sched.status = 'failed';
      sched.lastError = chargeRes.errorMessage || 'Retry charge declined.';
      sched.updatedAt = nowIso;
      saveDb(db);
      res.status(402).json({ error: sched.lastError });
      return;
    }

    sched.status = 'paid';
    sched.processor = chargeRes.processor;
    sched.transactionId = chargeRes.transactionId;
    sched.lastError = undefined;
    sched.processedAt = nowIso;
    sched.updatedAt = nowIso;
    if (booking) {
      booking.paymentStatus = 'charged_24h';
      booking.paymentProcessor = chargeRes.processor;
      booking.helcimTransactionId = chargeRes.transactionId;
      booking.chargedAt = nowIso;
    }
    recordTransaction(db, {
      bookingId: booking?.id,
      paymentScheduleId: sched.id,
      studentId: sched.studentId,
      studentName: sched.studentName,
      studentEmail: sched.studentEmail,
      teacherId: sched.teacherId,
      teacherName: sched.teacherName,
      serviceName: sched.serviceName,
      type: 'scheduled_24h',
      amountUsd: sched.amountUsd,
      status: 'succeeded',
      processor: chargeRes.processor,
      helcimTransactionId: chargeRes.transactionId,
    });
    pushNotification(db, {
      recipientType: 'client',
      recipientId: sched.studentId,
      recipientEmail: sched.studentEmail,
      category: 'payment_succeeded',
      title: 'Lesson Payment Retry Succeeded',
      message: `$${sched.amountUsd.toFixed(2)} processed via Helcim for ${sched.serviceName} (${sched.lessonDate}).`,
      bookingId: booking?.id,
    });
    saveDb(db);
    res.json({ ok: true, schedule: sched, booking });
  });

  app.post('/api/student/notifications/read', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const db = loadDb();
    for (const n of db.notifications) {
      if (
        n.recipientType === 'client' &&
        (n.recipientId === user.id || n.recipientEmail?.toLowerCase() === user.email.toLowerCase())
      ) {
        n.read = true;
      }
    }
    saveDb(db);
    res.json({ ok: true });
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

  app.post('/api/sms/inbound', (req, res) => {
    const fromPhone = String(req.body?.From || req.body?.from || '').trim();
    const bodyText = String(req.body?.Body || req.body?.body || '').trim();
    const fromDigits = normalizePhoneDigits(fromPhone);

    if (!fromDigits || !bodyText) {
      res.status(400).send('Missing sender phone or message body.');
      return;
    }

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
    if (!isFacultyUser(user)) {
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
    const feeUsd = db.bookingPolicies?.consultNoShowFeeUsd ?? 5;
    const { chargeSucceeded, processor, transactionId } = await chargeSavedCardWithHelcim(
      studentUser,
      feeUsd,
      'HX-NOSHOW5',
      `vmvs-noshow-${booking.id}`
    );
    if (!chargeSucceeded) {
      booking.paymentStatus = 'charge_failed';
      saveDb(db);
      res.status(502).json({ error: `Unable to charge saved card for the $${feeUsd.toFixed(2)} no-show fee.` });
      return;
    }
    booking.status = 'no_show';
    booking.paymentStatus = 'fee_charged_5';
    booking.amountUsd = feeUsd;
    booking.paymentProcessor = processor;
    booking.helcimTransactionId = transactionId;
    booking.chargedAt = new Date().toISOString();
    recordTransaction(db, {
      bookingId: booking.id,
      studentId: booking.studentId,
      studentName: booking.studentName,
      studentEmail: booking.studentEmail,
      teacherId: booking.teacherId,
      teacherName: booking.teacherName,
      serviceName: `${booking.serviceName} (No-Show Fee)`,
      type: 'no_show_fee',
      amountUsd: feeUsd,
      status: 'succeeded',
      processor: processor === 'helcim' ? 'helcim' : 'helcim_preview',
      helcimTransactionId: transactionId,
    });
    saveDb(db);
    res.json({ booking });
  });

  app.post('/api/student/bookings/:bookingId/cancel', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const preDb = loadDb();
    const found = preDb.bookings.find(
      (b) =>
        b.id === req.params.bookingId &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    if (!found) {
      res.status(404).json({ error: 'Lesson booking not found.' });
      return;
    }

    const result = await withTeacherSlotLock(found.teacherId, async () => {
      const db = loadDb();
      const booking = db.bookings.find((b) => b.id === found.id);
      if (!booking) return { errorStatus: 404, error: 'Lesson booking not found.' };
      if (booking.status === 'cancelled' || booking.status === 'no_show') {
        return { errorStatus: 400, error: 'This lesson has already been cancelled.' };
      }

      const teacher = db.teachers.find((t) => t.id === booking.teacherId);
      const tz = normalizeTimeZone(booking.timeZone || teacher?.timeZone);
      const startMs = zonedWallClockToUtcMs(booking.date, booking.startTime, tz);
      const hoursUntil = (startMs - Date.now()) / (1000 * 60 * 60);
      const cutoffHours = db.bookingPolicies?.cancellationCutoffHours ?? 24;
      const feeUsd = db.bookingPolicies?.consultNoShowFeeUsd ?? 5;

      if (booking.serviceId === 'consult-15') {
        if (hoursUntil <= cutoffHours) {
          if (booking.paymentStatus !== 'card_on_file_scheduled') {
            return {
              errorStatus: 403,
              error: `Cancellations or reschedules of the consultation require ${cutoffHours}-hour advance notice. Please email Alize@VocalMasteryVoiceStudio.com for urgent changes.`,
            };
          }
          const studentUser = db.users.find(
            (u) => u.id === booking.studentId || u.email.toLowerCase() === booking.studentEmail.toLowerCase()
          );
          const { chargeSucceeded, processor, transactionId } = await chargeSavedCardWithHelcim(
            studentUser,
            feeUsd,
            'HX-FEE5',
            `vmvs-consult-fee-${booking.id}`
          );
          if (!chargeSucceeded) {
            booking.paymentStatus = 'charge_failed';
            saveDb(db);
            return { errorStatus: 502, error: `Could not charge $${feeUsd.toFixed(2)} late cancellation fee to your saved card.` };
          }
          const nowIso = new Date().toISOString();
          booking.status = 'cancelled';
          booking.paymentStatus = 'fee_charged_5';
          booking.amountUsd = feeUsd;
          booking.paymentProcessor = processor;
          booking.helcimTransactionId = transactionId;
          booking.chargedAt = nowIso;
          booking.cancelledAt = nowIso;
          recordTransaction(db, {
            bookingId: booking.id,
            studentId: booking.studentId,
            studentName: booking.studentName,
            studentEmail: booking.studentEmail,
            teacherId: booking.teacherId,
            teacherName: booking.teacherName,
            serviceName: `${booking.serviceName} (<${cutoffHours}h Fee)`,
            type: 'no_show_fee',
            amountUsd: feeUsd,
            status: 'succeeded',
            processor: processor === 'helcim' ? 'helcim' : 'helcim_preview',
            helcimTransactionId: transactionId,
          });
          pushNotification(db, {
            recipientType: 'teacher',
            recipientId: booking.teacherId,
            category: 'booking_cancelled',
            title: `Consultation Cancelled (${booking.studentDisplay})`,
            message: `Cancelled within ${cutoffHours}h window; $${feeUsd.toFixed(2)} fee charged.`,
            bookingId: booking.id,
          });
          saveDb(db);
          return {
            ok: true,
            booking,
            feeChargedUsd: feeUsd,
            message: `Cancelled with less than ${cutoffHours} hours notice: $${feeUsd.toFixed(2)} cancellation fee charged to your saved Helcim card.`,
          };
        }

        booking.status = 'cancelled';
        booking.paymentStatus = 'cancelled_free';
        booking.cancelledAt = new Date().toISOString();
        pushNotification(db, {
          recipientType: 'teacher',
          recipientId: booking.teacherId,
          category: 'booking_cancelled',
          title: `Consultation Cancelled (${booking.studentDisplay})`,
          message: `${booking.serviceName} on ${booking.date} at ${booking.startTime} was cancelled ahead of cutoff.`,
          bookingId: booking.id,
        });
        saveDb(db);
        return { ok: true, booking, feeChargedUsd: 0 };
      }

      if (hoursUntil <= cutoffHours || booking.paymentStatus === 'charged_24h') {
        return {
          errorStatus: 403,
          error: `Less than ${cutoffHours} hours remain before this lesson. Per studio policy, the ${cutoffHours}-hour window has passed and the scheduled charge applies.`,
        };
      }

      const nowIso = new Date().toISOString();
      booking.status = 'cancelled';
      booking.paymentStatus = 'cancelled_free';
      booking.cancelledAt = nowIso;
      const sched = db.paymentSchedules.find((s) => s.bookingId === booking.id && s.status === 'scheduled');
      if (sched) {
        sched.status = 'cancelled';
        sched.cancelledAt = nowIso;
        sched.updatedAt = nowIso;
      }
      pushNotification(db, {
        recipientType: 'teacher',
        recipientId: booking.teacherId,
        category: 'booking_cancelled',
        title: `Lesson Cancelled (${booking.studentDisplay})`,
        message: `${booking.serviceName} on ${booking.date} at ${booking.startTime} was cancelled (scheduled charge cancelled).`,
        bookingId: booking.id,
      });
      pushNotification(db, {
        recipientType: 'client',
        recipientId: booking.studentId,
        recipientEmail: booking.studentEmail,
        category: 'booking_cancelled',
        title: 'Lesson Cancelled — No Charge',
        message: `${booking.serviceName} on ${booking.date} at ${booking.startTime} was cancelled and its scheduled payment cancelled.`,
        bookingId: booking.id,
      });
      saveDb(db);
      return { ok: true, booking, feeChargedUsd: 0 };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await syncBookingMutationToGoogle(result.booking.teacherId, result.booking, 'delete');
    broadcastGlobal({ type: 'booking:created', teacherId: result.booking.teacherId, date: result.booking.date });
    res.json({ booking: result.booking, feeChargedUsd: result.feeChargedUsd, message: result.message });
  });

  app.post('/api/student/bookings/:bookingId/reschedule', async (req, res) => {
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

    const preDb = loadDb();
    const found = preDb.bookings.find(
      (b) =>
        b.id === req.params.bookingId &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    if (!found || found.status === 'cancelled') {
      res.status(404).json({ error: 'Active lesson booking not found.' });
      return;
    }

    const result = await withTeacherSlotLock(found.teacherId, () => {
      const db = loadDb();
      const booking = db.bookings.find((b) => b.id === found.id);
      if (!booking || booking.status === 'cancelled') {
        return { errorStatus: 404, error: 'Active lesson booking not found.' };
      }

      const teacher = db.teachers.find((t) => t.id === booking.teacherId);
      const service = db.services.find((s) => s.id === booking.serviceId);
      if (!teacher || !service) {
        return { errorStatus: 404, error: 'Teacher or service not found.' };
      }

      const tz = normalizeTimeZone(booking.timeZone || teacher.timeZone);
      const hoursUntil = (zonedWallClockToUtcMs(booking.date, booking.startTime, tz) - Date.now()) / (1000 * 60 * 60);
      const cutoffHours = db.bookingPolicies?.rescheduleCutoffHours ?? 24;
      if (hoursUntil <= cutoffHours || booking.paymentStatus === 'charged_24h') {
        return {
          errorStatus: 403,
          error: `Less than ${cutoffHours} hours remain before this lesson. Rescheduling is only available more than ${cutoffHours} hours ahead.`,
        };
      }

      const available = computeAvailableSlots(teacher, newDate, service.durationMinutes, booking.id);
      if (!available.includes(newStartTime)) {
        return { errorStatus: 409, error: 'That time slot is no longer available.' };
      }

      booking.rescheduledFrom = `${booking.date} ${booking.startTime}`;
      booking.date = newDate;
      booking.startTime = newStartTime;
      booking.endTime = minutesToTime(timeToMinutes(newStartTime) + service.durationMinutes);
      booking.timeZone = tz;
      booking.remindersSent = {
        h24: false,
        h1: false,
        m10: false,
        h12PracticeReport: false,
        studentEmail48h: false,
        studentSms1h: false,
      };

      const sched = db.paymentSchedules.find((s) => s.bookingId === booking.id && s.status === 'scheduled');
      if (sched) {
        sched.lessonDate = newDate;
        sched.lessonStartTime = newStartTime;
        sched.timeZone = tz;
        sched.scheduledChargeAt = computeExact24hBeforeIso(newDate, newStartTime, tz);
        sched.updatedAt = new Date().toISOString();
      }

      const archive = db.lessonArchives.find((a) => a.roomId === booking.roomId);
      if (archive) archive.date = newDate;

      pushNotification(db, {
        recipientType: 'teacher',
        recipientId: teacher.id,
        category: 'booking_rescheduled',
        title: `Lesson Rescheduled (${booking.studentDisplay})`,
        message: `Moved from ${booking.rescheduledFrom} to ${newDate} ${newStartTime}.`,
        bookingId: booking.id,
      });

      saveDb(db);
      return { ok: true, booking, teacherId: teacher.id };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    await syncBookingMutationToGoogle(result.teacherId, result.booking, 'upsert');
    broadcastGlobal({ type: 'booking:created', teacherId: result.teacherId, date: newDate });
    res.json({ booking: result.booking });
  });

  app.post('/api/student/series/:seriesId/cancel', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const preDb = loadDb();
    const seriesMatches = preDb.bookings.filter(
      (b) =>
        b.recurringSeriesId === req.params.seriesId &&
        b.status === 'confirmed' &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    if (seriesMatches.length === 0) {
      res.status(404).json({ error: 'No active upcoming occurrences found for this recurring series.' });
      return;
    }

    const teacherId = seriesMatches[0].teacherId;
    const result = await withTeacherSlotLock(teacherId, () => {
      const db = loadDb();
      const teacher = db.teachers.find((t) => t.id === teacherId);
      const tz = normalizeTimeZone(teacher?.timeZone);
      const cutoffHours = db.bookingPolicies?.cancellationCutoffHours ?? 24;
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const cancelledBookings: BookingRecord[] = [];
      let skippedWithinCutoffCount = 0;

      for (const bk of db.bookings) {
        if (
          bk.recurringSeriesId !== req.params.seriesId ||
          bk.status !== 'confirmed' ||
          (bk.studentId !== user.id && bk.studentEmail.toLowerCase() !== user.email.toLowerCase())
        ) {
          continue;
        }
        const hoursUntil = (zonedWallClockToUtcMs(bk.date, bk.startTime, normalizeTimeZone(bk.timeZone || tz)) - nowMs) / (1000 * 60 * 60);
        if (hoursUntil <= cutoffHours || bk.paymentStatus === 'charged_24h') {
          skippedWithinCutoffCount += 1;
          continue;
        }
        bk.status = 'cancelled';
        bk.paymentStatus = 'cancelled_free';
        bk.cancelledAt = nowIso;
        const sched = db.paymentSchedules.find((s) => s.bookingId === bk.id && s.status === 'scheduled');
        if (sched) {
          sched.status = 'cancelled';
          sched.cancelledAt = nowIso;
          sched.updatedAt = nowIso;
        }
        cancelledBookings.push(bk);
      }

      if (cancelledBookings.length > 0) {
        pushNotification(db, {
          recipientType: 'teacher',
          recipientId: teacherId,
          category: 'booking_cancelled',
          title: `Recurring Series Cancelled (${cancelledBookings[0].studentDisplay})`,
          message: `${cancelledBookings.length} future weekly session(s) cancelled along with their scheduled 24h charges.`,
        });
      }
      saveDb(db);
      return { cancelledBookings, skippedWithinCutoffCount };
    });

    for (const bk of result.cancelledBookings) {
      await syncBookingMutationToGoogle(bk.teacherId, bk, 'delete');
    }
    broadcastGlobal({ type: 'booking:created', teacherId });
    res.json({
      ok: true,
      cancelledCount: result.cancelledBookings.length,
      skippedWithinCutoffCount: result.skippedWithinCutoffCount,
    });
  });

  app.post('/api/student/series/:seriesId/reschedule', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const { newStartTime, dayShiftDays } = req.body || {};
    if (typeof newStartTime !== 'string' || !newStartTime) {
      res.status(400).json({ error: 'Select a new recurring start time.' });
      return;
    }
    const shiftDays = Number.isFinite(Number(dayShiftDays)) ? Math.max(-6, Math.min(6, Number(dayShiftDays))) : 0;

    const preDb = loadDb();
    const seriesMatches = preDb.bookings.filter(
      (b) =>
        b.recurringSeriesId === req.params.seriesId &&
        b.status === 'confirmed' &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    if (seriesMatches.length === 0) {
      res.status(404).json({ error: 'Recurring series not found.' });
      return;
    }

    const teacherId = seriesMatches[0].teacherId;
    const result = await withTeacherSlotLock(teacherId, () => {
      const db = loadDb();
      const teacher = db.teachers.find((t) => t.id === teacherId);
      const service = db.services.find((s) => s.id === seriesMatches[0].serviceId);
      if (!teacher || !service) return { errorStatus: 404, error: 'Teacher or service not found.' };

      const tz = normalizeTimeZone(teacher.timeZone);
      const cutoffHours = db.bookingPolicies?.rescheduleCutoffHours ?? 24;
      const nowMs = Date.now();
      const updatable = db.bookings.filter((b) => {
        if (b.recurringSeriesId !== req.params.seriesId || b.status !== 'confirmed') return false;
        const hrs = (zonedWallClockToUtcMs(b.date, b.startTime, normalizeTimeZone(b.timeZone || tz)) - nowMs) / (1000 * 60 * 60);
        return hrs > cutoffHours && b.paymentStatus !== 'charged_24h';
      });

      if (updatable.length === 0) {
        return { errorStatus: 403, error: `No future sessions beyond the ${cutoffHours}h cutoff could be moved.` };
      }

      for (const bk of updatable) {
        const nextDate = shiftDays === 0 ? bk.date : addDaysToDateStr(bk.date, shiftDays);
        const available = computeAvailableSlots(teacher, nextDate, service.durationMinutes, bk.id);
        if (!available.includes(newStartTime)) {
          return {
            errorStatus: 409,
            error: `Slot ${nextDate} at ${newStartTime} is unavailable in ${teacher.name}'s schedule.`,
          };
        }
      }

      for (const bk of updatable) {
        const nextDate = shiftDays === 0 ? bk.date : addDaysToDateStr(bk.date, shiftDays);
        bk.rescheduledFrom = `${bk.date} ${bk.startTime}`;
        bk.date = nextDate;
        bk.startTime = newStartTime;
        bk.endTime = minutesToTime(timeToMinutes(newStartTime) + service.durationMinutes);
        bk.timeZone = tz;
        const sched = db.paymentSchedules.find((s) => s.bookingId === bk.id && s.status === 'scheduled');
        if (sched) {
          sched.lessonDate = nextDate;
          sched.lessonStartTime = newStartTime;
          sched.timeZone = tz;
          sched.scheduledChargeAt = computeExact24hBeforeIso(nextDate, newStartTime, tz);
          sched.updatedAt = new Date().toISOString();
        }
      }

      pushNotification(db, {
        recipientType: 'teacher',
        recipientId: teacher.id,
        category: 'booking_rescheduled',
        title: `Recurring Schedule Moved (${updatable[0].studentDisplay})`,
        message: `${updatable.length} upcoming weekly lesson(s) updated to ${newStartTime}.`,
      });
      saveDb(db);
      return { ok: true, updatedBookings: updatable };
    });

    if ('error' in result) {
      res.status(result.errorStatus ?? 400).json({ error: result.error });
      return;
    }

    for (const bk of result.updatedBookings) {
      await syncBookingMutationToGoogle(bk.teacherId, bk, 'upsert');
    }
    broadcastGlobal({ type: 'booking:created', teacherId });
    res.json({ ok: true, updatedCount: result.updatedBookings.length, bookings: result.updatedBookings });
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
    const { topic, content, authorDisplay } = req.body || {};
    if (typeof content !== 'string' || !content.trim()) {
      res.status(400).json({ error: 'Post content cannot be empty.' });
      return;
    }
    const rawAuthor = typeof authorDisplay === 'string' ? authorDisplay.replace(/[\r\n\t<>]/g, '').trim() : '';
    const resolvedAuthor = rawAuthor ? rawAuthor.slice(0, 40) : user.displayName;
    const normalizedTopic = topic === 'Progress Win' ? 'Progress/Win' : topic;
    const allowedTopics: ForumPost['topic'][] = [
      'Progress/Win',
      'Audition Prep',
      'Body Mapping',
      'Ear Training',
      'General',
    ];
    const db = loadDb();
    const post: ForumPost = {
      id: `fp_${crypto.randomUUID().slice(0, 8)}`,
      authorId: user.id,
      authorDisplay: resolvedAuthor,
      authorRole: user.role,
      topic: allowedTopics.includes(normalizedTopic) ? normalizedTopic : 'General',
      content: content.trim().slice(0, 800),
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
    const { gameType, correct, starsEarned, completedPattern, resultEntry } = req.body || {};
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
        earPartAHighScore: 0,
        earPartBHighScore: 0,
        earPartCHighScore: 0,
        vocalHighScore: 0,
        simonSingsHighScore: 0,
        simonSingsBestLength: 0,
        recentResults: [],
        updatedAt: new Date().toISOString(),
      };
      db.gameProgress.push(progress);
    }

    const addedStars = Math.max(0, Math.min(20, Number(starsEarned || 0)));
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
      if (completedPattern === 'scale' || completedPattern === 'chromatic') progress.scalesCompleted += 1;
      if (completedPattern === 'arpeggio') progress.arpeggiosCompleted += 1;
    }

    // Find the last teacher this student had 3 or more non-cancelled lessons with
    const studentBookings = db.bookings.filter(
      (b) =>
        b.status !== 'cancelled' &&
        (b.studentId === user.id || b.studentEmail.toLowerCase() === user.email.toLowerCase())
    );
    const teacherCounts = new Map<string, { teacherId: string; teacherName: string; count: number; latestKey: string }>();
    for (const b of studentBookings) {
      const sortKey = `${b.date}T${b.startTime || '00:00'}`;
      const existing = teacherCounts.get(b.teacherId);
      if (!existing) {
        teacherCounts.set(b.teacherId, {
          teacherId: b.teacherId,
          teacherName: b.teacherName,
          count: 1,
          latestKey: sortKey,
        });
      } else {
        existing.count += 1;
        if (sortKey > existing.latestKey) {
          existing.latestKey = sortKey;
          existing.teacherName = b.teacherName;
        }
      }
    }
    const eligibleTeacher = Array.from(teacherCounts.values())
      .filter((t) => t.count >= 3)
      .sort((a, b) => b.latestKey.localeCompare(a.latestKey))[0];

    let savedEntry: GameResultEntry | undefined;
    if (resultEntry && typeof resultEntry === 'object') {
      const allowedSections: GameSectionId[] = [
        'ear_a',
        'ear_b',
        'ear_c',
        'vocal_scale',
        'vocal_arpeggio',
        'vocal_chromatic',
        'simon_sings',
      ];
      const sec = allowedSections.includes(resultEntry.gameSection)
        ? (resultEntry.gameSection as GameSectionId)
        : 'ear_a';
      const pct = Math.max(0, Math.min(100, Math.round(Number(resultEntry.scorePercent || 0))));
      const seqLen =
        typeof resultEntry.sequenceLength === 'number'
          ? Math.max(0, Math.min(10, Math.round(resultEntry.sequenceLength)))
          : undefined;
      const vRange: VoiceRangeMode = resultEntry.voiceRange === 'changed' ? 'changed' : 'treble';
      const dir: 'ascending' | 'descending' = resultEntry.direction === 'descending' ? 'descending' : 'ascending';

      if (sec === 'ear_a') {
        progress.earPartAHighScore = Math.max(progress.earPartAHighScore ?? 0, pct);
      } else if (sec === 'ear_b') {
        progress.earPartBHighScore = Math.max(progress.earPartBHighScore ?? 0, pct);
      } else if (sec === 'ear_c') {
        progress.earPartCHighScore = Math.max(progress.earPartCHighScore ?? 0, pct);
      } else if (sec === 'vocal_scale' || sec === 'vocal_arpeggio' || sec === 'vocal_chromatic') {
        progress.vocalHighScore = Math.max(progress.vocalHighScore ?? 0, pct);
      } else if (sec === 'simon_sings') {
        progress.simonSingsHighScore = Math.max(progress.simonSingsHighScore ?? 0, pct);
        if (seqLen !== undefined) {
          progress.simonSingsBestLength = Math.max(progress.simonSingsBestLength ?? 0, seqLen);
        }
      }

      savedEntry = {
        id: `gr_${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        studentDisplay: user.displayName,
        gameSection: sec,
        promptLabel: String(resultEntry.promptLabel || 'Studio Exercise').slice(0, 120),
        scorePercent: pct,
        grade: String(resultEntry.grade || (pct >= 90 ? 'A' : pct >= 80 ? 'B' : pct >= 70 ? 'C' : 'D')).slice(0, 4),
        starsEarned: addedStars,
        voiceRange: vRange,
        direction: dir,
        difficulty: typeof resultEntry.difficulty === 'string' ? resultEntry.difficulty.slice(0, 32) : undefined,
        sequenceLength: seqLen,
        sharedWithTeacherId: eligibleTeacher?.teacherId,
        sharedWithTeacherName: eligibleTeacher?.teacherName,
        createdAt: new Date().toISOString(),
      };
      const existingResults = Array.isArray(progress.recentResults) ? progress.recentResults : [];
      progress.recentResults = [savedEntry, ...existingResults].slice(0, 30);

      if (eligibleTeacher) {
        const teacherProfile = db.teachers.find((t) => t.id === eligibleTeacher.teacherId);
        pushNotification(db, {
          recipientType: 'teacher',
          recipientId: eligibleTeacher.teacherId,
          recipientEmail: teacherProfile?.calendarEmail,
          category: 'game_result_shared',
          title: `Musicianship Score: ${user.displayName}`,
          message: `${savedEntry.promptLabel} — ${savedEntry.scorePercent}% (${savedEntry.grade}) · ${
            savedEntry.voiceRange === 'changed' ? 'Adult Male / Changed' : 'Female / Youth Treble'
          } · ${savedEntry.direction}.`,
        });
      }
    }

    const lvl = getLevelForStars(progress.stars);
    progress.level = lvl.level;
    progress.levelTitle = lvl.title;
    progress.updatedAt = new Date().toISOString();
    saveDb(db);

    if (savedEntry) {
      broadcastGlobal({
        type: 'game:result-recorded',
        userId: user.id,
        resultEntry: savedEntry,
        sharedWithTeacherId: eligibleTeacher?.teacherId,
      });
    }

    const leaderboard = db.gameProgress
      .slice()
      .sort((a, b) => b.stars - a.stars)
      .slice(0, 15);
    res.json({
      progress,
      leaderboard,
      sharedWithTeacher: eligibleTeacher
        ? { id: eligibleTeacher.teacherId, name: eligibleTeacher.teacherName, lessonCount: eligibleTeacher.count }
        : null,
      resultEntry: savedEntry || null,
    });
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
    if (!isFacultyUser(user)) {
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
      author: user!.displayName,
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
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Please log in to save whiteboards.' });
      return;
    }
    const roomId = String(req.params.roomId || '').trim();
    if (roomId.toLowerCase().includes('demo') || roomId.toLowerCase().includes('preview')) {
      res.status(400).json({ error: 'Preview room whiteboards cannot be saved.' });
      return;
    }
    const snapshot = req.body?.snapshot as WhiteboardSnapshot | undefined;
    if (!snapshot || !Array.isArray(snapshot.items)) {
      res.status(400).json({ error: 'Valid whiteboard snapshot is required.' });
      return;
    }
    const db = loadDb();
    let archive = db.lessonArchives.find((a) => a.roomId === roomId);
    if (!archive) {
      archive = getOrCreateLessonArchive(roomId);
      const fresh = loadDb().lessonArchives.find((a) => a.roomId === roomId);
      if (fresh) {
        db.lessonArchives.unshift(fresh);
        archive = fresh;
      }
    }
    const isOwnerOrStudent =
      !archive.studentId ||
      archive.studentId === user.id ||
      (archive.studentEmail && archive.studentEmail.toLowerCase() === user.email.toLowerCase());
    if (!isOwnerOrStudent && !isFacultyUser(user) && !isAdminUser(user)) {
      res.status(403).json({ error: 'You do not have permission to edit this lesson whiteboard.' });
      return;
    }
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
      if (!isFacultyUser(user) && !isAdminUser(user) && archive.whiteboards.length >= 3) {
        res.status(400).json({
          error:
            'Maximum of 3 saved whiteboards reached for this student lesson. You can still create new unsaved boards anytime.',
        });
        return;
      }
      archive.whiteboards.push(sanitized);
    }
    archive.updatedAt = new Date().toISOString();
    saveDb(db);
    broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
    res.json({ archive });
  });

  // --- External Lesson Video Links (Direct Video Uploads Permanently Disabled) ---
  app.post('/api/studio/room/:roomId/recording', (_req, res) => {
    res.status(410).json({
      error:
        'Direct video uploads have been disabled. Please upload your video to YouTube (including Unlisted), Vimeo, or Google Drive and submit the shareable link via POST /api/studio/room/:roomId/video-link.',
    });
  });

  app.get('/api/studio/room/:roomId/recording', (_req, res) => {
    res.status(410).json({
      error:
        'Direct server-hosted lesson video downloads have been disabled. External video links (YouTube, Vimeo, or Google Drive) are shown in the lesson archive.',
    });
  });

  app.post('/api/studio/room/:roomId/video-link', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required to attach a lesson video link.' });
      return;
    }
    const roomId = String(req.params.roomId || '').trim();
    if (!roomId || roomId.toLowerCase().includes('demo') || roomId.toLowerCase().includes('preview')) {
      res.status(400).json({ error: 'Video links can only be saved on actual lesson sessions.' });
      return;
    }
    const check = parseAndValidateVideoUrl(req.body?.videoUrl);
    if (!check.ok) {
      res.status(400).json({ error: check.error });
      return;
    }

    const db = loadDb();
    const archive = getOrCreateLessonArchive(roomId);
    if (!archive) {
      res.status(404).json({ error: 'Lesson archive not found.' });
      return;
    }

    const isOwnerOrStudent =
      (Boolean(archive.studentId) && archive.studentId === user.id) ||
      (Boolean(archive.studentEmail) && archive.studentEmail!.toLowerCase() === user.email.toLowerCase());
    if (!isOwnerOrStudent && !isFacultyUser(user) && !isAdminUser(user)) {
      res.status(403).json({ error: 'You do not have permission to update this lesson video link.' });
      return;
    }

    const nowIso = new Date().toISOString();
    archive.recordingUrl = check.url;
    archive.recordingProvider = check.provider;
    archive.recordingFilename = undefined;
    archive.recordingMimeType = undefined;
    archive.recordingStoredAt = nowIso;
    archive.updatedAt = nowIso;
    saveDb(db);

    broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
    res.json({ archive, recordingUrl: archive.recordingUrl, recordingProvider: archive.recordingProvider });
  });

  app.get('/api/admin/recordings', (req, res) => {
    const user = getUserFromRequest(req);
    if (!isAdminUser(user) && !isFacultyUser(user)) {
      res.status(403).json({ error: 'Teacher or administrator authorization required.' });
      return;
    }
    const db = loadDb();
    const items = db.lessonArchives
      .filter((a) => Boolean(a.recordingUrl || a.recordingFilename || a.summaryHighlight3Sentences || a.lessonEndedAt))
      .map((a) => ({
        roomId: a.roomId,
        date: a.date,
        serviceName: a.serviceName,
        teacherName: a.teacherName,
        studentDisplay: a.studentDisplay,
        hasRecording: Boolean(a.recordingUrl || a.recordingFilename),
        recordingUrl: a.recordingUrl,
        recordingProvider: a.recordingProvider,
        recordingExpiresAt: a.recordingExpiresAt,
        summaryHighlight3Sentences: a.summaryHighlight3Sentences,
        summaryExpiresAt: a.summaryExpiresAt,
        dataDeletedAt: a.dataDeletedAt,
      }));
    res.json({ recordings: items });
  });

  app.post('/api/studio/room/:roomId/end-lesson', async (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return;
    }
    const roomId = String(req.params.roomId || '').trim();
    const db = loadDb();
    let archive = db.lessonArchives.find((a) => a.roomId === roomId);
    if (!archive) {
      getOrCreateLessonArchive(roomId);
      const fresh = loadDb().lessonArchives.find((a) => a.roomId === roomId);
      if (fresh) {
        db.lessonArchives.unshift(fresh);
        archive = fresh;
      }
    }
    if (!archive) {
      res.status(404).json({ error: 'Lesson archive not found.' });
      return;
    }
    const isOwnerOrStudent =
      !archive.studentId ||
      archive.studentId === user.id ||
      (archive.studentEmail && archive.studentEmail.toLowerCase() === user.email.toLowerCase());
    if (!isOwnerOrStudent && !isFacultyUser(user) && !isAdminUser(user)) {
      res.status(403).json({ error: 'You do not have permission to end this lesson.' });
      return;
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    if (!archive.lessonEndedAt) {
      archive.lessonEndedAt = nowIso;
    }
    archive.recordingExpiresAt = archive.recordingExpiresAt || new Date(nowMs + 7 * 24 * 60 * 60 * 1000).toISOString();
    archive.summaryExpiresAt = archive.summaryExpiresAt || new Date(nowMs + 90 * 24 * 60 * 60 * 1000).toISOString();
    archive.updatedAt = nowIso;
    let shouldSendEndEmail = false;
    if (!archive.endEmailSentAt) {
      archive.endEmailSentAt = nowIso;
      shouldSendEndEmail = true;
    }
    saveDb(db);

    if (shouldSendEndEmail) {
      await dispatchStudentRetentionEmail(archive, 'ended');
    }

    broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
    res.json({ archive });
  });

  app.post('/api/ai/transcribe-lesson', express.json({ limit: '14mb' }), async (req, res) => {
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
      const db = loadDb();
      const archive = getOrCreateLessonArchive(roomId.trim());
      let transcriptText = Array.isArray(liveTranscriptLines)
        ? liveTranscriptLines.map((l) => String(l)).join('\n')
        : '';

      // 1. Transcribe recorded meeting audio using Gemini 3.5 Transcribe via Interactions API (v1beta)
      if (typeof audioBase64 === 'string' && audioBase64.length > 100) {
        const cleanMime = typeof mimeType === 'string' && mimeType.startsWith('audio/')
          ? mimeType.split(';')[0]
          : 'audio/webm';
        const transcribeInteraction = await audioAi.interactions.create({
          model: 'gemini-3.5-transcribe',
          input: [
            {
              type: 'audio',
              mime_type: cleanMime,
              data: audioBase64,
            },
            {
              type: 'text',
              text: 'Provide a faithful verbatim transcript of this private voice/music lesson audio. Clearly label every speaking turn as "Teacher:" or "Student:", and note musical exercises sung or discussed.',
            },
          ],
          store: false,
        });
        const generatedTranscript = (transcribeInteraction.output_text || '').trim();
        if (generatedTranscript) {
          transcriptText = generatedTranscript;
        }
      }

      const remarksContext = archive.teacherRemarks
        .map((r) => `Teacher (${r.author}): ${r.text}`)
        .join('\n');
      const chatContext = Array.isArray(chatCues) ? chatCues.map((c) => String(c)).join('\n') : '';
      const whiteboardContext = archive.whiteboards
        .map((w) => `${w.title} (Key of ${w.keySignature}, ${w.items.length} notation symbols)`)
        .join('; ');

      const notesPrompt = [
        'You are the master studio scribe for Vocal Mastery Voice Studio in Philadelphia.',
        'Based strictly on the lesson evidence below, return JSON with two string fields:',
        '- "structuredNotes": comprehensive, well-structured paraphrase and notes of what was said, clearly labeling Teacher vs Student insights across sections: 1) Technique & Body Mapping Takeaways, 2) Repertoire & Musicianship Work, 3) Teacher Action Items for Home Practice.',
        '- "summaryHighlight3Sentences": EXACTLY 3 concise sentences paraphrasing the 3 most important points from the lesson (the 3 concepts repeated the most OR introduced as new concepts, strictly prioritizing NEW concepts mentioned 2 or more times).',
        `Lesson Date: ${archive.date}`,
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

      const summaryInteraction = await geminiAi.interactions.create({
        model: 'gemini-4-hydrogen',
        input: notesPrompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              structuredNotes: { type: 'string' },
              summaryHighlight3Sentences: { type: 'string' },
            },
            required: ['structuredNotes', 'summaryHighlight3Sentences'],
          },
        },
      });

      const rawJson = (summaryInteraction.output_text || '').trim();
      let structuredNotes = '';
      let highlight3 = '';
      try {
        const parsed = JSON.parse(rawJson) as {
          structuredNotes?: string;
          summaryHighlight3Sentences?: string;
        };
        structuredNotes = String(parsed.structuredNotes || '').trim();
        highlight3 = String(parsed.summaryHighlight3Sentences || '').trim();
      } catch {
        structuredNotes = rawJson;
      }

      archive.aiTranscript = transcriptText || archive.aiTranscript;
      archive.aiStructuredNotes = structuredNotes || archive.aiStructuredNotes;
      if (highlight3) {
        archive.summaryHighlight3Sentences = highlight3;
      }
      if (!archive.summaryExpiresAt) {
        archive.summaryExpiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
      }
      archive.updatedAt = new Date().toISOString();
      saveDb(db);

      broadcastGlobal({ type: 'lesson:archive-updated', roomId: archive.roomId, archive });
      res.json({ archive });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gemini lesson transcription failed.';
      res.status(502).json({ error: message });
    }
  });

  // --- The Vocal Toolbox: External Video Link Critique ($15 Helcim, 24h Turnaround from Alize) ---
  app.post('/api/toolbox/helcim/initialize', async (req, res) => {
    const loggedUser = getUserFromRequest(req);
    const {
      studentName,
      studentEmail,
      exerciseTitle,
      repertoireOrFocus,
      studentNotes,
      externalVideoUrl,
    } = req.body || {};

    const cleanName = typeof studentName === 'string' ? studentName.trim().slice(0, 100) : '';
    const cleanEmail = typeof studentEmail === 'string' ? studentEmail.trim().toLowerCase() : '';
    const cleanExercise = typeof exerciseTitle === 'string' ? exerciseTitle.trim().slice(0, 140) : '';
    const cleanFocus = typeof repertoireOrFocus === 'string' ? repertoireOrFocus.trim().slice(0, 180) : '';

    if (!cleanName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || !cleanExercise || !cleanFocus) {
      res.status(400).json({ error: 'Please complete your name, valid email, exercise, and focus area.' });
      return;
    }

    const urlCheck = parseAndValidateVideoUrl(externalVideoUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ error: urlCheck.error });
      return;
    }

    const draft: PendingToolboxCheckout['draft'] = {
      studentId: loggedUser?.id,
      studentName: cleanName,
      studentEmail: cleanEmail,
      exerciseTitle: cleanExercise,
      repertoireOrFocus: cleanFocus,
      studentNotes: typeof studentNotes === 'string' ? studentNotes.trim().slice(0, 1000) : '',
      externalVideoUrl: urlCheck.url,
      videoProvider: urlCheck.provider,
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
      const helcimData = (await helcimRes.json()) as { checkoutToken?: string; secretToken?: string };
      if (!helcimRes.ok || !helcimData.checkoutToken) {
        res.status(502).json({ error: 'Helcim checkout initialization failed. Verify HELCIM_API_TOKEN in Secrets.' });
        return;
      }

      pendingToolboxCheckouts.set(helcimData.checkoutToken, {
        checkoutToken: helcimData.checkoutToken,
        secretToken: helcimData.secretToken,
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

  app.post('/api/toolbox/helcim/confirm', async (req, res) => {
    const { checkoutToken, helcimResponse } = req.body || {};
    if (typeof checkoutToken !== 'string' || !pendingToolboxCheckouts.has(checkoutToken)) {
      res.status(400).json({ error: 'Checkout session expired or invalid.' });
      return;
    }
    if (toolboxConfirmInFlight.has(checkoutToken)) {
      res.status(409).json({ error: 'This checkout is already being finalized. Please wait a moment.' });
      return;
    }
    toolboxConfirmInFlight.add(checkoutToken);
    try {
      const pending = pendingToolboxCheckouts.get(checkoutToken)!;
      const db = loadDb();

      let processor: ToolboxVideoSubmission['paymentProcessor'] = 'helcim_preview';
      let transactionId = `HX-TB-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    if (!checkoutToken.startsWith('tbpreview_') || process.env.HELCIM_API_TOKEN) {
      const data = helcimResponse?.data || helcimResponse;
      if (!data || (data.status !== 'APPROVED' && helcimResponse?.status !== 'APPROVED')) {
        res.status(402).json({ error: 'Helcim credit card payment was not approved.' });
        return;
      }
      const rawTxId = data.transactionId || data.cardTransactionId;
      if (rawTxId) {
        const txIdStr = String(rawTxId);
        const alreadyUsed = db.paymentTransactions.some(
          (t) => t.helcimTransactionId === txIdStr && t.status === 'succeeded'
        );
        if (alreadyUsed) {
          res.status(409).json({ error: 'This Helcim transaction has already been applied.' });
          return;
        }
      }
      if (pending.secretToken && typeof helcimResponse?.hash === 'string' && helcimResponse.hash.trim()) {
        const expectedHash = crypto
          .createHash('sha256')
          .update(JSON.stringify(data) + pending.secretToken)
          .digest('hex');
        const a = Buffer.from(expectedHash.toLowerCase());
        const b = Buffer.from(helcimResponse.hash.trim().toLowerCase());
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(402).json({ error: 'Helcim payment response signature verification failed.' });
          return;
        }
      }
      const helcimToken = process.env.HELCIM_API_TOKEN;
      if (helcimToken && rawTxId) {
        const verifyRes = await fetch(
          `https://api.helcim.com/v2/card-transactions/${encodeURIComponent(String(rawTxId))}`,
          {
            method: 'GET',
            headers: {
              accept: 'application/json',
              'api-token': helcimToken,
            },
          }
        );
        const verifiedTx = (await verifyRes.json().catch(() => null)) as {
          status?: string;
          amount?: number | string;
          currency?: string;
        } | null;
        if (!verifyRes.ok || !verifiedTx || String(verifiedTx.status || '').toUpperCase() !== 'APPROVED') {
          res.status(402).json({ error: 'Helcim transaction could not be verified as approved on the server.' });
          return;
        }
        if (verifiedTx.currency && String(verifiedTx.currency).toUpperCase() !== 'USD') {
          res.status(402).json({ error: 'Helcim transaction currency mismatch.' });
          return;
        }
        if (verifiedTx.amount !== undefined && Math.abs(Number(verifiedTx.amount) - TOOLBOX_CLIP_PRICE_USD) > 0.01) {
          res.status(402).json({ error: 'Helcim transaction amount did not match $15.00 USD.' });
          return;
        }
      }
      processor = 'helcim';
      transactionId = String(rawTxId || transactionId);
    }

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
      videoUrl: pending.draft.externalVideoUrl,
      videoProvider: pending.draft.videoProvider,
      amountUsd: TOOLBOX_CLIP_PRICE_USD,
      paymentStatus: 'paid',
      paymentProcessor: processor,
      helcimTransactionId: transactionId,
      status: 'pending_review',
      dueBy: new Date(now + 24 * 60 * 60 * 1000).toISOString(),
      createdAt: new Date(now).toISOString(),
    };

    db.toolboxSubmissions.unshift(submission);
    recordTransaction(db, {
      toolboxSubmissionId: submission.id,
      studentId: submission.studentId,
      studentName: submission.studentName,
      studentEmail: submission.studentEmail,
      teacherId: 'alize',
      teacherName: 'Alize Francheska Rozsnyai',
      serviceName: `Vocal Toolbox Critique: ${submission.exerciseTitle}`,
      type: 'toolbox_15',
      amountUsd: TOOLBOX_CLIP_PRICE_USD,
      status: 'succeeded',
      processor,
      helcimTransactionId: transactionId,
    });
    saveDb(db);
    pendingToolboxCheckouts.delete(checkoutToken);

    broadcastGlobal({ type: 'toolbox:submission-created', submission });
    res.json({ submission });
    } finally {
      toolboxConfirmInFlight.delete(checkoutToken);
    }
  });

  app.get('/api/toolbox/submissions', (req, res) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in required to view submitted video critiques.' });
      return;
    }
    const db = loadDb();
    if (isFacultyUser(user)) {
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
    if (!isFacultyUser(user)) {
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

  app.get('/api/toolbox/video/:filename', (_req, res) => {
    res.status(410).json({
      error:
        'Direct server-hosted video streaming has been permanently disabled. Students now submit shareable YouTube, Vimeo, or Google Drive links.',
    });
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

  // Never let unknown or failing /api/* routes fall through to SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled /api error:', err);
    const message = err instanceof Error ? err.message : 'Internal server error.';
    res.status(500).json({ error: message });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtml);
      });
    } else {
      // API-only deployment (e.g. Render paired with GitHub Pages frontend)
      app.get('/', (_req, res) => {
        res.json({
          service: 'Vocal Mastery Voice Studio API',
          status: 'ok',
          health: '/api/health',
        });
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Log clear startup security reminders in production (never logs secret values)
  if (process.env.NODE_ENV === 'production') {
    const missingWarnings: string[] = [];
    if (!process.env.SESSION_SECRET?.trim()) missingWarnings.push('SESSION_SECRET');
    if (!process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim()) missingWarnings.push('GOOGLE_TOKEN_ENCRYPTION_KEY');
    if (!process.env.BACKUP_ENCRYPTION_KEY?.trim()) missingWarnings.push('BACKUP_ENCRYPTION_KEY');
    if (!process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN?.trim()) missingWarnings.push('HELCIM_WEBHOOK_VERIFIER_TOKEN');
    if (!process.env.R2_BUCKET_NAME?.trim()) missingWarnings.push('R2_* (daily offsite backups)');
    if (missingWarnings.length > 0) {
      console.warn(
        `[Startup Warning] Missing production environment settings: ${missingWarnings.join(', ')}. Configure them in Render Dashboard.`
      );
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Vocal Mastery Voice Studio server running on http://0.0.0.0:${PORT}`);
  });

  // Start automated reminders, 24h trial / monthly quote emails, 7d/90d text cleanup, daily encrypted offsite backup,
  // stale checkout cleanup, & exact 24h pre-appointment Helcim auto-charge cycle
  const backgroundTimer = setInterval(() => {
    const staleCutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [k, v] of pendingCheckouts) {
      if (v.createdAt < staleCutoff) pendingCheckouts.delete(k);
    }
    for (const [k, v] of pendingToolboxCheckouts) {
      if (v.createdAt < staleCutoff) pendingToolboxCheckouts.delete(k);
    }
    for (const [k, v] of pendingCardUpdates) {
      if (v.createdAt < staleCutoff) pendingCardUpdates.delete(k);
    }
    void checkUpcomingReminders();
    void checkTrialAndMonthlyQuotes();
    void runLessonRetentionCleanup();
    void maybeRunScheduledDailyBackup();
    void evaluateDueScheduledPayments(() => broadcastGlobal({ type: 'billing:auto-charged' }));
  }, 30 * 1000);

  // Trigger initial local/offsite backup check shortly after boot (non-blocking)
  const initialBackupTimer = setTimeout(() => {
    void maybeRunScheduledDailyBackup();
  }, 15 * 1000);

  // Graceful shutdown so Render restarts cleanly without interrupting writes
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Shutdown] Received ${signal}. Closing server gracefully...`);
    clearInterval(backgroundTimer);
    clearTimeout(initialBackupTimer);
    try {
      wss.close();
    } catch {
      // ignore
    }
    server.close(() => {
      console.log('[Shutdown] HTTP server closed cleanly.');
      process.exit(0);
    });
    setTimeout(() => {
      console.error('[Shutdown] Forced exit after timeout.');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('[CRITICAL] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[CRITICAL] Uncaught exception — exiting so host restarts cleanly:', err);
  process.exit(1);
});

void startServer();
