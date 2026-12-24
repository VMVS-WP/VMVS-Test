import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AssociateApplication,
  BookingPoliciesConfig,
  BookingRecord,
  ForumPost,
  GameProgress,
  LessonArchive,
  PaymentScheduleRecord,
  PaymentTransactionRecord,
  PracticeLogEntry,
  PrepaidLessonCredit,
  PromoCodeRecord,
  ReminderLog,
  SavedPaymentMethod,
  ServiceItem,
  StudentAddress,
  StudentNote,
  StudioIntegrationConfig,
  StudioNotification,
  TeacherProfile,
  ToolboxVideoSubmission,
  UserRole,
  WeeklyHoursDay,
} from '../src/types.ts';

export interface StoredUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  teacherId?: string;
  phone?: string;
  address?: StudentAddress;
  savedPaymentMethod?: SavedPaymentMethod;
  prepaidCredits?: PrepaidLessonCredit[];
  lastLessonDate?: string;
  hasCompletedTour?: boolean;
  toolboxSubscribed?: boolean;
  helcimFreeActivatedAt?: string;
  trialPortalActivatedAt?: string;
  trialExpiredEmailSentAt?: string;
  lastMonthlyQuoteEmailSentAt?: string;
  monthlyQuoteCount?: number;
  passwordHash?: string;
  createdAt: string;
}

export interface StoredGoogleOAuthToken {
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  email?: string;
}

export interface StoredPasswordResetToken {
  userId: string;
  email: string;
  code: string;
  linkTokenHash?: string;
  expiresAt: number;
}

export interface StudioDatabase {
  users: StoredUser[];
  teachers: TeacherProfile[];
  services: ServiceItem[];
  bookings: BookingRecord[];
  paymentSchedules: PaymentScheduleRecord[];
  paymentTransactions: PaymentTransactionRecord[];
  promoCodes: PromoCodeRecord[];
  notifications: StudioNotification[];
  bookingPolicies: BookingPoliciesConfig;
  integrationConfig: StudioIntegrationConfig;
  processedWebhookIds: string[];
  googleOAuthTokens: Record<string, StoredGoogleOAuthToken>;
  passwordResetTokens: Record<string, StoredPasswordResetToken>;
  notes: StudentNote[];
  lessonArchives: LessonArchive[];
  forumPosts: ForumPost[];
  gameProgress: GameProgress[];
  reminderLogs: ReminderLog[];
  applications: AssociateApplication[];
  toolboxSubmissions: ToolboxVideoSubmission[];
  practiceLogs: PracticeLogEntry[];
}

const PRIMARY_DATA_DIR = path.resolve(process.cwd(), 'data');
const PRIMARY_DB_FILE = path.join(PRIMARY_DATA_DIR, 'studio-db.json');
const FALLBACK_DATA_DIR = path.join(os.tmpdir(), 'vmvs-data');

function resolveDbPaths(): { dataDir: string; dbFile: string } {
  const overrideFile = process.env.STUDIO_DATA_FILE?.trim();
  if (overrideFile) {
    const resolvedFile = path.resolve(overrideFile);
    const resolvedDir = path.dirname(resolvedFile);
    if (!fs.existsSync(resolvedDir)) {
      fs.mkdirSync(resolvedDir, { recursive: true });
    }
    return { dataDir: resolvedDir, dbFile: resolvedFile };
  }
  try {
    if (!fs.existsSync(PRIMARY_DATA_DIR)) {
      fs.mkdirSync(PRIMARY_DATA_DIR, { recursive: true });
    }
    const probe = path.join(PRIMARY_DATA_DIR, `.write-probe-${process.pid}`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return { dataDir: PRIMARY_DATA_DIR, dbFile: PRIMARY_DB_FILE };
  } catch {
    try {
      if (!fs.existsSync(FALLBACK_DATA_DIR)) {
        fs.mkdirSync(FALLBACK_DATA_DIR, { recursive: true });
      }
      const fallbackDbFile = path.join(FALLBACK_DATA_DIR, 'studio-db.json');
      if (!fs.existsSync(fallbackDbFile) && fs.existsSync(PRIMARY_DB_FILE)) {
        fs.copyFileSync(PRIMARY_DB_FILE, fallbackDbFile);
      }
      return { dataDir: FALLBACK_DATA_DIR, dbFile: fallbackDbFile };
    } catch {
      return { dataDir: FALLBACK_DATA_DIR, dbFile: path.join(FALLBACK_DATA_DIR, 'studio-db.json') };
    }
  }
}

const { dataDir: DATA_DIR, dbFile: DB_FILE } = resolveDbPaths();
const LAST_GOOD_DB_FILE = `${DB_FILE}.last-good.json`;

export interface DbHealthState {
  status: 'ok' | 'recovered_from_local_backup' | 'error';
  lastSavedAt?: string;
  lastError?: string;
  corruptedBackupFile?: string;
}

const dbHealthState: DbHealthState = { status: 'ok' };

export function getDbFilePaths(): { dataDir: string; dbFile: string } {
  return { dataDir: DATA_DIR, dbFile: DB_FILE };
}

export function getLastGoodBackupPath(): string {
  return LAST_GOOD_DB_FILE;
}

export function getDbHealthState(): DbHealthState {
  return { ...dbHealthState };
}

export function validateDatabaseObject(candidate: unknown): { valid: boolean; reason?: string } {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { valid: false, reason: 'Database root is not a valid JSON object.' };
  }
  const obj = candidate as Partial<StudioDatabase>;
  const requiredArrays: (keyof StudioDatabase)[] = [
    'users',
    'teachers',
    'services',
    'bookings',
    'paymentSchedules',
    'paymentTransactions',
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(obj[key])) {
      return { valid: false, reason: `Required collection "${key}" is missing or not an array.` };
    }
  }
  if ((obj.teachers?.length || 0) === 0) {
    return { valid: false, reason: 'Teachers collection is unexpectedly empty.' };
  }
  if ((obj.services?.length || 0) === 0) {
    return { valid: false, reason: 'Services collection is unexpectedly empty.' };
  }
  return { valid: true };
}

function writeFileAtomically(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpFile = `${filePath}.tmp`;
  const fd = fs.openSync(tmpFile, 'w', 0o600);
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpFile, filePath);
}

function makeWeeklyHours(days: Omit<WeeklyHoursDay, 'periods'>[]): WeeklyHoursDay[] {
  return days.map((d) => ({
    ...d,
    periods: [{ id: `per_${d.dayIndex}_1`, startTime: d.startTime, endTime: d.endTime }],
  }));
}

export const DEFAULT_WEEKLY_HOURS: WeeklyHoursDay[] = makeWeeklyHours([
  { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '11:00', endTime: '16:00' },
  { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '10:00', endTime: '17:00' },
  { dayIndex: 6, dayName: 'Saturday', enabled: true, startTime: '10:00', endTime: '15:00' },
]);

export const DEFAULT_BOOKING_POLICIES: BookingPoliciesConfig = {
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

export function formatShortName(firstName: string, lastName: string): string {
  const cleanFirst = firstName.trim() || 'Student';
  const cleanLast = lastName.trim();
  if (!cleanLast) return cleanFirst;
  return `${cleanFirst} ${cleanLast.charAt(0).toUpperCase()}.`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = crypto.scryptSync(password, salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

export function getLevelForStars(stars: number): { level: number; title: string } {
  if (stars >= 120) return { level: 5, title: 'Conservatory Virtuoso' };
  if (stars >= 70) return { level: 4, title: 'Bel Canto Artist' };
  if (stars >= 35) return { level: 3, title: 'Harmonic Soloist' };
  if (stars >= 15) return { level: 2, title: 'Lyric Chorister' };
  return { level: 1, title: 'Breath & Pitch Apprentice' };
}

function getInitialDatabase(): StudioDatabase {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const inTwoDays = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  return {
    users: [
      {
        id: 'user_alize',
        email: 'alizesoprano@gmail.com',
        firstName: 'Alize',
        lastName: 'Rozsnyai',
        role: 'owner',
        teacherId: 'alize',
        createdAt: nowIso,
      },
      {
        id: 'user_alan',
        email: 'alan@vocalmasteryvoicestudio.com',
        firstName: 'Alan',
        lastName: 'Stentiford',
        role: 'teacher',
        teacherId: 'alan',
        createdAt: nowIso,
      },
      {
        id: 'user_demo_maya',
        email: 'maya.demo@example.com',
        firstName: 'Maya',
        lastName: 'Reynolds',
        role: 'student',
        phone: '(215) 555-0142',
        address: {
          street: '4512 Baltimore Ave',
          unit: 'Apt 2B',
          city: 'Philadelphia',
          state: 'PA',
          postalCode: '19143',
          country: 'United States',
        },
        createdAt: nowIso,
      },
      {
        id: 'user_demo_julian',
        email: 'julian.demo@example.com',
        firstName: 'Julian',
        lastName: 'Keller',
        role: 'student',
        createdAt: nowIso,
      },
      {
        id: 'user_demo_clara',
        email: 'clara.demo@example.com',
        firstName: 'Clara',
        lastName: 'Vance',
        role: 'student',
        createdAt: nowIso,
      },
    ],
    teachers: [
      {
        id: 'alize',
        name: 'Alize Francheska Rozsnyai',
        shortName: 'Alize R.',
        title: 'Founder and Lead Voice Teacher',
        credentials:
          'B.M. & M.M. Vocal Performance & Opera, The Curtis Institute of Music · Voice Faculty, Rutgers University, Camden · 14 Years Teaching Experience',
        specialties: [
          'Ages 15+ · By Audition Only',
          'Voice Faculty at Rutgers University, Camden',
          'Classical, Opera, Pop, Rock & Musical Theatre',
          'Acting Coaching & Audition Preparation',
          'Body Mapping, The Vocal Toolbox & 6-Language Diction',
        ],
        bio: 'Founder and Owner of Vocal Mastery Voice Studio (est. 2012) and Voice Faculty at Rutgers University, Camden, Alize Francheska Rozsnyai brings 14 years of dedicated teaching experience grounded in her B.M. in Voice and M.M. in Opera from The Curtis Institute of Music (whose motto is “Learn by doing!”). An internationally acclaimed American-Hungarian operatic coloratura soprano, librettist, and educator praised by the Philadelphia Inquirer for her “profound imagination and control” and by ARTBLOG for her “sparkling” voice and fearless stage presence, she has performed across 20 countries at major venues including Carnegie Hall (debuting in Berio’s Sinfonia with the Curtis Symphony Orchestra) and The Kennedy Center (starring in Schoenberg’s Pierrot Lunaire in her own English adaptation with the Curtis 20/21 Ensemble), as well as the Rossini Opera Festival (Pesaro, Italy), Den Nye Oper (Bergen, Norway), Opera Philadelphia, Chautauqua Opera, Seattle Symphony, Center for Contemporary Opera, Princeton Symphony, and Cape Cod Symphony. Co-founder and librettist with Philadelphia’s Alter Ego Chamber Opera, Alize accepts students ages 15 and up by audition only—teaching classical, opera, pop, rock, and musical theatre alongside acting coaching, audition preparation, Body Mapping methodology, and six-language diction.',
        imageUrl: '/assets/aistudio/Alize_Francheska_Rozsnyai_-_EA_Headshot__48d8d7f0.jpg',
        calendarEmail: 'AlizeSoprano@gmail.com',
        timeZone: 'America/New_York',
        googleConnectedEmail: '',
        googleCalendar: {
          connected: false,
          email: '',
          calendarId: 'primary',
          calendarName: '',
          availableCalendars: [],
          syncStatus: 'not_connected',
        },
        icalFeedUrl: '',
        phone: '(484) 474-0883',
        weeklyHours: DEFAULT_WEEKLY_HOURS.map((d) => ({ ...d, periods: d.periods?.map((p) => ({ ...p })) })),
        breaks: [],
        timeOff: [],
        blockedSlots: [
          {
            id: 'blk_alize_1',
            date: inTwoDays,
            startTime: '12:00',
            endTime: '13:00',
            reason: 'Studio Repertoire Prep',
            source: 'manual',
          },
        ],
        teachesInPerson: true,
        wizardCompleted: true,
        isActive: true,
      },
      {
        id: 'alan',
        name: 'Alan Stentiford',
        shortName: 'Alan S.',
        title: 'Associate Voice Teacher (Online Only · All Ages & All Levels)',
        credentials: 'B.F.A. Drama & M.S. Elementary Education, Hofstra University · All Ages & All Levels Welcome',
        specialties: [
          'All Ages & All Levels Welcome',
          'Musical Theatre & Broadway',
          'Acting Through Song',
          'Pop & Contemporary · Online Audition Coaching',
        ],
        bio: 'Associate Voice Teacher welcoming students of all ages and all levels. An Off-Broadway/regional performer (Jekyll & Hyde, Miss Saigon, Frankenstein) who trained with Broadway’s Robert Cuccioli and holds an M.S. in Elementary Education, Alan teaches exclusively online via our Musician Video Studio—guiding children, teens, and adults across musical theatre and contemporary styles in expressive storytelling and confident audition performance.',
        imageUrl: '/studio/alan.png',
        calendarEmail: 'Info@VocalMasteryVoiceStudio.com',
        timeZone: 'America/New_York',
        googleConnectedEmail: '',
        googleCalendar: {
          connected: false,
          email: '',
          calendarId: 'primary',
          calendarName: '',
          availableCalendars: [],
          syncStatus: 'not_connected',
        },
        icalFeedUrl: '',
        weeklyHours: makeWeeklyHours([
          { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '11:00', endTime: '16:00' },
          { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '11:00', endTime: '18:00' },
          { dayIndex: 6, dayName: 'Saturday', enabled: false, startTime: '10:00', endTime: '15:00' },
        ]),
        breaks: [],
        timeOff: [],
        blockedSlots: [],
        teachesInPerson: false,
        wizardCompleted: true,
        isActive: true,
      },
    ],
    services: [
      {
        id: 'consult-15',
        name: 'Complimentary 15-Minute Consultation',
        durationMinutes: 15,
        priceUsd: 0,
        description:
          'For brand-new students: meet with Founder Alize Rozsnyai, or an Associate Voice Teacher of your choosing to discuss new lessons. For advice on which teacher may be the best fit, email Alize at Alize@VocalMasteryVoiceStudio.com, or schedule your consultation with her directly. Cancellations or reschedules of the consultation require 24-hour advance notice.',
        format: 'online',
        teacherIds: ['alize', 'alan'],
        requiresCardOnFile: false,
        noShowFeeUsd: 0,
        eligibleForPack5: false,
        eligibleForRecurring: false,
        isActive: true,
      },
      {
        id: 'voice-60',
        name: '60-Minute Private Voice Lesson',
        durationMinutes: 60,
        priceUsd: 85,
        recurringPriceUsd: 80,
        inPersonPriceUsd: 95,
        inPersonRecurringPriceUsd: 90,
        pack5OnlinePriceUsd: 400,
        pack5InPersonPriceUsd: 450,
        description:
          'Comprehensive one-on-one voice training incorporating Body Mapping, breath coordination, resonance, and repertoire across all genres ($85 online / $95 in-person à la carte; $80 online / $90 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
        eligibleForPack5: true,
        eligibleForRecurring: true,
        isActive: true,
      },
      {
        id: 'voice-45',
        name: '45-Minute Private Voice Lesson',
        durationMinutes: 45,
        priceUsd: 65,
        recurringPriceUsd: 60,
        inPersonPriceUsd: 75,
        inPersonRecurringPriceUsd: 70,
        pack5OnlinePriceUsd: 300,
        pack5InPersonPriceUsd: 350,
        description:
          'Focused 45-minute vocal coaching session tailored for musical theatre, contemporary repertoire, or ongoing technical maintenance ($65 online / $75 in-person à la carte; $60 online / $70 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
        eligibleForPack5: true,
        eligibleForRecurring: true,
        isActive: true,
      },
      {
        id: 'voice-30',
        name: '30-Minute Private Voice Lesson',
        durationMinutes: 30,
        priceUsd: 50,
        recurringPriceUsd: 45,
        inPersonPriceUsd: 60,
        inPersonRecurringPriceUsd: 55,
        pack5OnlinePriceUsd: 225,
        pack5InPersonPriceUsd: 275,
        description:
          'Focused 30-minute vocal technique session ideal for young voices or targeted tune-ups ($50 online / $60 in-person à la carte; $45 online / $55 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
        eligibleForPack5: true,
        eligibleForRecurring: true,
        isActive: true,
      },
      {
        id: 'piano-30',
        name: '30-Minute Beginner Piano & Musicianship',
        durationMinutes: 30,
        priceUsd: 50,
        recurringPriceUsd: 45,
        inPersonPriceUsd: 60,
        inPersonRecurringPriceUsd: 55,
        pack5OnlinePriceUsd: 225,
        pack5InPersonPriceUsd: 275,
        description:
          'Foundational keyboard geography, note reading, and self-accompaniment skills built to support vocalists and young musicians ($50 online / $60 in-person à la carte; $45 online / $55 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize'],
        eligibleForPack5: true,
        eligibleForRecurring: true,
        isActive: true,
      },
      {
        id: 'theory-45',
        name: '45-Minute Aural Skills & Music Theory',
        durationMinutes: 45,
        priceUsd: 65,
        recurringPriceUsd: 60,
        inPersonPriceUsd: 75,
        inPersonRecurringPriceUsd: 70,
        pack5OnlinePriceUsd: 300,
        pack5InPersonPriceUsd: 350,
        description:
          'Targeted sight-singing, interval recognition, and harmonic ear training for auditions, choir placements, and soloists ($65 online / $75 in-person à la carte; $60 online / $70 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
        eligibleForPack5: true,
        eligibleForRecurring: true,
        isActive: true,
      },
      {
        id: 'async-vocal-studies',
        name: 'Asynchronous Vocal Studies Course (Video & Feedback)',
        durationMinutes: 10,
        priceUsd: 50,
        description:
          'Ideal for singers in other time zones or with busy schedules—no fixed lesson time required. Record up to 10 minutes of a song excerpt or vocalizes, submit a YouTube, Google Drive (accessible without a password), or Vimeo link, pay $50 up front, and receive a thorough part-by-part breakdown and feedback from Alize within 48 hours.',
        format: 'online',
        teacherIds: ['alize'],
        eligibleForPack5: false,
        eligibleForRecurring: false,
        isAsyncVideoCourse: true,
        turnaroundHours: 48,
        maxVideoMinutes: 10,
        isActive: true,
      },
    ],
    bookings: [
      {
        id: 'bk_demo_1',
        confirmationNumber: 'VMVS-DEMO-01',
        roomId: 'vmvs-studio-demo-01',
        serviceId: 'voice-60',
        serviceName: '60-Minute Private Voice Lesson',
        teacherId: 'alize',
        teacherName: 'Alize Francheska Rozsnyai',
        studentId: 'user_demo_maya',
        studentName: 'Maya Reynolds',
        studentDisplay: 'Maya R.',
        studentEmail: 'maya.demo@example.com',
        studentPhone: '(215) 555-0142',
        format: 'online',
        bookingType: 'recurring_weekly',
        recurringSeriesId: 'rec_demo_maya',
        status: 'confirmed',
        date: tomorrow,
        startTime: '14:00',
        endTime: '15:00',
        durationMinutes: 60,
        timeZone: 'America/New_York',
        amountUsd: 80,
        paymentStatus: 'card_on_file_scheduled',
        paymentProcessor: 'helcim_preview',
        remindersSent: { h24: false, h1: false, m10: false },
        createdAt: nowIso,
      },
    ],
    paymentSchedules: [],
    paymentTransactions: [],
    promoCodes: [
      {
        code: 'HELCIMTEST',
        enabled: true,
        description: 'End-to-end payment test code — sets final checkout total to exactly $1.00 USD.',
        fixedFinalPriceUsd: 1,
        expiresAt: '2027-12-31T23:59:59.000Z',
        maxRedemptions: 10,
        redemptionCount: 0,
        allowedEmails: ['alizesoprano@gmail.com', 'vocalmasteryvoicestudio@gmail.com'],
        requireAuthorizedAccount: true,
        singleUsePerCustomer: false,
        redeemedByEmails: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        code: 'HELCIMFREE',
        enabled: true,
        description: 'Authorized studio test code — schedules any lesson for $0.00 (no card required) and activates the student portal immediately.',
        fixedFinalPriceUsd: 0,
        expiresAt: '2027-12-31T23:59:59.000Z',
        maxRedemptions: 0,
        redemptionCount: 0,
        allowedEmails: ['alizesoprano@gmail.com', 'vocalmasteryvoicestudio@gmail.com'],
        requireAuthorizedAccount: true,
        singleUsePerCustomer: false,
        redeemedByEmails: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    notifications: [],
    bookingPolicies: { ...DEFAULT_BOOKING_POLICIES, reminderTimings: { ...DEFAULT_BOOKING_POLICIES.reminderTimings } },
    integrationConfig: {
      masterAdminConfigured: false,
      masterAdminEmail: 'alizesoprano@gmail.com',
      helcimEnvironment: process.env.HELCIM_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
      helcimConnected: Boolean(process.env.HELCIM_API_TOKEN),
      helcimLastTestStatus: 'untested',
      helcimWebhookConfigured: Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN),
      updatedAt: nowIso,
    },
    processedWebhookIds: [],
    googleOAuthTokens: {},
    passwordResetTokens: {},
    notes: [],
    lessonArchives: [
      {
        roomId: 'vmvs-studio-demo-01',
        bookingId: 'bk_demo_1',
        date: tomorrow,
        serviceName: '60-Minute Private Voice Lesson',
        teacherName: 'Alize Francheska Rozsnyai',
        studentId: 'user_demo_maya',
        studentEmail: 'maya.demo@example.com',
        studentDisplay: 'Maya R.',
        studentNotes: 'Notice how freeing the jaw and mapping the head-neck balance keeps the F5 onset effortless.',
        teacherRemarks: [
          {
            id: 'rem_init_1',
            author: 'Alize R.',
            text: 'Great rib expansion today! Practice the 5-tone descending sigh on [u] before singing your chorus.',
            createdAt: new Date(Date.now() - 1000 * 60 * 60 * 12).toISOString(),
          },
        ],
        aiTranscript: '',
        aiStructuredNotes: '',
        whiteboards: [],
        updatedAt: nowIso,
      },
    ],
    forumPosts: [
      {
        id: 'fp_1',
        authorId: 'user_demo_maya',
        authorDisplay: 'Maya R.',
        authorRole: 'student',
        topic: 'Body Mapping',
        content: 'Mapping the atlanto-occipital joint before warm-ups completely released my jaw tension on high Bb4 phrases today.',
        likes: 7,
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 18).toISOString(),
      },
      {
        id: 'fp_2',
        authorId: 'user_demo_julian',
        authorDisplay: 'Julian K.',
        authorRole: 'student',
        topic: 'Ear Training',
        content: 'Hit a 12-interval streak on Major 6ths and Minor 7ths in the Ear Training Studio! Hearing them on the grand piano sound really clicks.',
        likes: 5,
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 7).toISOString(),
      },
      {
        id: 'fp_3',
        authorId: 'user_alize',
        authorDisplay: 'Alize R.',
        authorRole: 'owner',
        topic: 'Audition Prep',
        content: 'Reminder for everyone preparing spring auditions: practice singing your opening 8 bars on a gentle lip trill before adding text so your breath flow stays buoyant.',
        likes: 11,
        createdAt: new Date(Date.now() - 1000 * 60 * 60 * 3).toISOString(),
      },
    ],
    gameProgress: [
      {
        userId: 'user_demo_maya',
        displayName: 'Maya R.',
        stars: 84,
        level: 4,
        levelTitle: 'Bel Canto Artist',
        earTrainingCorrect: 38,
        earTrainingAttempts: 44,
        pianoIntervalCorrect: 26,
        pianoIntervalAttempts: 30,
        vocalPitchMatches: 20,
        scalesCompleted: 9,
        arpeggiosCompleted: 6,
        streak: 6,
        bestStreak: 11,
        updatedAt: nowIso,
      },
      {
        userId: 'user_demo_julian',
        displayName: 'Julian K.',
        stars: 62,
        level: 3,
        levelTitle: 'Harmonic Soloist',
        earTrainingCorrect: 29,
        earTrainingAttempts: 36,
        pianoIntervalCorrect: 18,
        pianoIntervalAttempts: 22,
        vocalPitchMatches: 15,
        scalesCompleted: 6,
        arpeggiosCompleted: 4,
        streak: 4,
        bestStreak: 12,
        updatedAt: nowIso,
      },
      {
        userId: 'user_demo_clara',
        displayName: 'Clara V.',
        stars: 41,
        level: 3,
        levelTitle: 'Harmonic Soloist',
        earTrainingCorrect: 19,
        earTrainingAttempts: 25,
        pianoIntervalCorrect: 12,
        pianoIntervalAttempts: 16,
        vocalPitchMatches: 10,
        scalesCompleted: 4,
        arpeggiosCompleted: 3,
        streak: 3,
        bestStreak: 7,
        updatedAt: nowIso,
      },
    ],
    reminderLogs: [],
    applications: [],
    toolboxSubmissions: [],
    practiceLogs: [],
  };
}

let dbCache: StudioDatabase | null = null;

export function loadDb(): StudioDatabase {
  if (dbCache) return dbCache;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    dbCache = getInitialDatabase();
    saveDb(dbCache);
    return dbCache;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StudioDatabase;
    let migrated = false;
    const defaults = getInitialDatabase();

    if (Array.isArray(parsed.teachers)) {
      parsed.teachers = parsed.teachers.map((t) => {
        let next = { ...t };
        if (!next.timeZone) {
          next.timeZone = 'America/New_York';
          migrated = true;
        }
        if (!Array.isArray(next.breaks)) {
          next.breaks = [];
          migrated = true;
        }
        if (!Array.isArray(next.timeOff)) {
          next.timeOff = [];
          migrated = true;
        }
        if (!next.googleCalendar) {
          next.googleCalendar = {
            connected: Boolean(next.googleConnectedEmail),
            email: next.googleConnectedEmail || '',
            calendarId: 'primary',
            calendarName: next.googleConnectedEmail ? 'Primary Google Calendar' : '',
            availableCalendars: [],
            syncStatus: next.googleConnectedEmail ? 'active' : 'not_connected',
            lastSyncAt: next.lastCalendarSync,
          };
          migrated = true;
        }
        if (typeof next.wizardCompleted !== 'boolean') {
          next.wizardCompleted = true;
          migrated = true;
        }
        if (Array.isArray(next.weeklyHours)) {
          next.weeklyHours = next.weeklyHours.map((d) => {
            if (!Array.isArray(d.periods) || d.periods.length === 0) {
              migrated = true;
              return {
                ...d,
                periods: [{ id: `per_${d.dayIndex}_1`, startTime: d.startTime, endTime: d.endTime }],
              };
            }
            return d;
          });
        }
        return next;
      });
    } else {
      parsed.teachers = defaults.teachers;
      migrated = true;
    }

    if (Array.isArray(parsed.bookings)) {
      parsed.bookings = parsed.bookings.map((b) => {
        if (!b.bookingType || !b.status || !b.confirmationNumber) {
          migrated = true;
          return {
            ...b,
            bookingType: b.bookingType || 'a_la_carte',
            status: b.status || 'confirmed',
            confirmationNumber: b.confirmationNumber || `VMVS-${b.id.slice(-6).toUpperCase()}`,
          };
        }
        return b;
      });
    } else {
      parsed.bookings = defaults.bookings;
      migrated = true;
    }

    // Only seed services if database lacks core service records (preserve Admin price edits!)
    if (!Array.isArray(parsed.services) || parsed.services.length === 0 || !parsed.services.some((s) => s.id === 'voice-30')) {
      parsed.services = defaults.services;
      migrated = true;
    } else {
      parsed.services = parsed.services.map((s) => {
        const def = defaults.services.find((d) => d.id === s.id);
        if (
          s.eligibleForPack5 === undefined ||
          s.eligibleForRecurring === undefined ||
          s.isActive === undefined
        ) {
          migrated = true;
          return {
            ...s,
            pack5OnlinePriceUsd:
              s.pack5OnlinePriceUsd ?? def?.pack5OnlinePriceUsd ?? (s.recurringPriceUsd ? s.recurringPriceUsd * 5 : undefined),
            pack5InPersonPriceUsd:
              s.pack5InPersonPriceUsd ??
              def?.pack5InPersonPriceUsd ??
              (s.inPersonRecurringPriceUsd ? s.inPersonRecurringPriceUsd * 5 : undefined),
            eligibleForPack5: s.eligibleForPack5 ?? (s.priceUsd > 0),
            eligibleForRecurring: s.eligibleForRecurring ?? (s.priceUsd > 0),
            isActive: s.isActive ?? true,
          };
        }
        return s;
      });
    }

    if (!parsed.services.some((s) => s.id === 'async-vocal-studies')) {
      const asyncDef = defaults.services.find((d) => d.id === 'async-vocal-studies');
      if (asyncDef) {
        parsed.services.push(asyncDef);
        migrated = true;
      }
    }

    if (!Array.isArray(parsed.paymentSchedules)) {
      parsed.paymentSchedules = [];
      migrated = true;
    }
    if (!Array.isArray(parsed.paymentTransactions)) {
      parsed.paymentTransactions = [];
      migrated = true;
    }
    if (!Array.isArray(parsed.promoCodes)) {
      parsed.promoCodes = defaults.promoCodes;
      migrated = true;
    } else if (!parsed.promoCodes.some((p) => p.code.toUpperCase() === 'HELCIMTEST')) {
      parsed.promoCodes.push(...defaults.promoCodes);
      migrated = true;
    } else if (!parsed.promoCodes.some((p) => p.code.toUpperCase() === 'HELCIMFREE')) {
      const freePromo = defaults.promoCodes.find((p) => p.code.toUpperCase() === 'HELCIMFREE');
      if (freePromo) {
        parsed.promoCodes.push(freePromo);
        migrated = true;
      }
    }
    if (!Array.isArray(parsed.notifications)) {
      parsed.notifications = [];
      migrated = true;
    }

    // Ensure Alize's profile uses her updated name, Founder and Lead Voice Teacher title, and new headshot
    const alizeTeacher = parsed.teachers.find((t) => t.id === 'alize');
    if (alizeTeacher) {
      const targetImg = '/assets/aistudio/Alize_Francheska_Rozsnyai_-_EA_Headshot__48d8d7f0.jpg';
      const targetTitle = 'Founder and Lead Voice Teacher';
      const targetBio =
        'Founder and Owner of Vocal Mastery Voice Studio (est. 2012) and Voice Faculty at Rutgers University, Camden, Alize Francheska Rozsnyai brings 14 years of dedicated teaching experience grounded in her B.M. in Voice and M.M. in Opera from The Curtis Institute of Music (whose motto is “Learn by doing!”). An internationally acclaimed American-Hungarian operatic coloratura soprano, librettist, and educator praised by the Philadelphia Inquirer for her “profound imagination and control” and by ARTBLOG for her “sparkling” voice and fearless stage presence, she has performed across 20 countries at major venues including Carnegie Hall (debuting in Berio’s Sinfonia with the Curtis Symphony Orchestra) and The Kennedy Center (starring in Schoenberg’s Pierrot Lunaire in her own English adaptation with the Curtis 20/21 Ensemble), as well as the Rossini Opera Festival (Pesaro, Italy), Den Nye Oper (Bergen, Norway), Opera Philadelphia, Chautauqua Opera, Seattle Symphony, Center for Contemporary Opera, Princeton Symphony, and Cape Cod Symphony. Co-founder and librettist with Philadelphia’s Alter Ego Chamber Opera, Alize accepts students ages 15 and up by audition only—teaching classical, opera, pop, rock, and musical theatre alongside acting coaching, audition preparation, Body Mapping methodology, and six-language diction.';
      if (
        alizeTeacher.name !== 'Alize Francheska Rozsnyai' ||
        alizeTeacher.title !== targetTitle ||
        !alizeTeacher.imageUrl ||
        alizeTeacher.imageUrl === '/studio/alize.jpg' ||
        alizeTeacher.imageUrl === '/studio/logo.png'
      ) {
        alizeTeacher.name = 'Alize Francheska Rozsnyai';
        alizeTeacher.title = targetTitle;
        alizeTeacher.imageUrl = targetImg;
        migrated = true;
      }
      if (!alizeTeacher.bio || !alizeTeacher.bio.includes('Carnegie Hall')) {
        alizeTeacher.bio = targetBio;
        migrated = true;
      }
    }
    if (!parsed.bookingPolicies) {
      parsed.bookingPolicies = defaults.bookingPolicies;
      migrated = true;
    }
    if (!parsed.integrationConfig) {
      const alizeUser = parsed.users?.find((u) => u.id === 'user_alize' || u.role === 'owner' || u.role === 'admin');
      parsed.integrationConfig = {
        ...defaults.integrationConfig,
        masterAdminConfigured: Boolean(alizeUser?.passwordHash),
      };
      migrated = true;
    } else {
      const envMatch =
        process.env.HELCIM_ENVIRONMENT === 'production'
          ? 'production'
          : process.env.HELCIM_ENVIRONMENT === 'sandbox'
            ? 'sandbox'
            : parsed.integrationConfig.helcimEnvironment;
      if (parsed.integrationConfig.helcimConnected !== Boolean(process.env.HELCIM_API_TOKEN)) {
        parsed.integrationConfig.helcimConnected = Boolean(process.env.HELCIM_API_TOKEN);
        migrated = true;
      }
      if (parsed.integrationConfig.helcimWebhookConfigured !== Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN)) {
        parsed.integrationConfig.helcimWebhookConfigured = Boolean(process.env.HELCIM_WEBHOOK_VERIFIER_TOKEN);
        migrated = true;
      }
      if (envMatch && parsed.integrationConfig.helcimEnvironment !== envMatch) {
        parsed.integrationConfig.helcimEnvironment = envMatch;
        migrated = true;
      }
    }
    if (!Array.isArray(parsed.processedWebhookIds)) {
      parsed.processedWebhookIds = [];
      migrated = true;
    }
    if (!parsed.googleOAuthTokens || typeof parsed.googleOAuthTokens !== 'object') {
      parsed.googleOAuthTokens = {};
      migrated = true;
    }
    if (!parsed.passwordResetTokens || typeof parsed.passwordResetTokens !== 'object') {
      parsed.passwordResetTokens = {};
      migrated = true;
    }
    if (!Array.isArray(parsed.lessonArchives)) {
      parsed.lessonArchives = defaults.lessonArchives;
      migrated = true;
    }
    if (!Array.isArray(parsed.toolboxSubmissions)) {
      parsed.toolboxSubmissions = [];
      migrated = true;
    }
    if (!Array.isArray(parsed.practiceLogs)) {
      parsed.practiceLogs = [];
      migrated = true;
    }

    const validation = validateDatabaseObject(parsed);
    if (!validation.valid) {
      throw new Error(`Database validation failed: ${validation.reason}`);
    }

    dbCache = parsed;
    if (migrated) {
      saveDb(dbCache);
    }
    // Keep a verified rolling local backup updated on boot when DB is healthy
    try {
      writeFileAtomically(LAST_GOOD_DB_FILE, JSON.stringify(dbCache, null, 2));
    } catch (bakErr) {
      console.warn('Could not refresh local last-good DB backup on startup:', bakErr instanceof Error ? bakErr.message : bakErr);
    }
    dbHealthState.status = 'ok';
    dbHealthState.lastError = undefined;
    return dbCache;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error(`[CRITICAL] Failed to load primary database ${DB_FILE}:`, errMsg);

    // 1. Preserve the corrupted/unreadable file — NEVER overwrite it with an empty DB
    const corruptCopy = `${DB_FILE}.corrupted-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    try {
      if (fs.existsSync(DB_FILE)) {
        fs.copyFileSync(DB_FILE, corruptCopy);
        dbHealthState.corruptedBackupFile = path.basename(corruptCopy);
        console.error(`[CRITICAL] Preserved unreadable database file at: ${corruptCopy}`);
      }
    } catch (copyErr) {
      console.error('[CRITICAL] Unable to copy corrupted database aside:', copyErr instanceof Error ? copyErr.message : copyErr);
    }

    // 2. Attempt recovery from verified local last-known-good backup
    if (fs.existsSync(LAST_GOOD_DB_FILE)) {
      try {
        const bakRaw = fs.readFileSync(LAST_GOOD_DB_FILE, 'utf8');
        const bakParsed = JSON.parse(bakRaw) as StudioDatabase;
        const bakValidation = validateDatabaseObject(bakParsed);
        if (bakValidation.valid) {
          dbCache = bakParsed;
          dbHealthState.status = 'recovered_from_local_backup';
          dbHealthState.lastError = `Primary DB unreadable (${errMsg}); recovered from verified local backup.`;
          console.error('[CRITICAL] Recovered studio database from verified local last-good backup. Inspect the preserved corrupted file immediately.');
          return dbCache;
        }
      } catch (bakErr) {
        console.error('[CRITICAL] Local last-good backup could not be parsed:', bakErr instanceof Error ? bakErr.message : bakErr);
      }
    }

    // 3. Refuse to silently overwrite real business data with an empty demo DB
    dbHealthState.status = 'error';
    dbHealthState.lastError = `Primary database is corrupted/unreadable and no valid local backup was found: ${errMsg}`;
    throw new Error(dbHealthState.lastError);
  }
}

export function saveDb(db: StudioDatabase): void {
  const serialized = JSON.stringify(db, null, 2);
  try {
    writeFileAtomically(DB_FILE, serialized);
    dbCache = db;
    dbHealthState.lastSavedAt = new Date().toISOString();
    if (dbHealthState.status === 'error') {
      dbHealthState.status = 'ok';
    }
    dbHealthState.lastError = undefined;
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    dbHealthState.status = 'error';
    dbHealthState.lastError = `Database disk write failed: ${errMsg}`;
    console.error('[CRITICAL] Database save failed — refusing to silently discard change:', errMsg);
    throw new Error('Unable to save studio data to persistent disk. Please contact studio support.');
  }
}
