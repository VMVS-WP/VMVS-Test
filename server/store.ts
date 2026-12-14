import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AssociateApplication,
  BookingRecord,
  ForumPost,
  GameProgress,
  LessonArchive,
  PracticeLogEntry,
  PrepaidLessonCredit,
  ReminderLog,
  SavedPaymentMethod,
  ServiceItem,
  StudentAddress,
  StudentNote,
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
  passwordHash?: string;
  createdAt: string;
}

export interface StudioDatabase {
  users: StoredUser[];
  teachers: TeacherProfile[];
  services: ServiceItem[];
  bookings: BookingRecord[];
  notes: StudentNote[];
  lessonArchives: LessonArchive[];
  forumPosts: ForumPost[];
  gameProgress: GameProgress[];
  reminderLogs: ReminderLog[];
  applications: AssociateApplication[];
  toolboxSubmissions: ToolboxVideoSubmission[];
  practiceLogs: PracticeLogEntry[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'studio-db.json');

const DEFAULT_WEEKLY_HOURS: WeeklyHoursDay[] = [
  { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '11:00', endTime: '16:00' },
  { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '10:00', endTime: '17:00' },
  { dayIndex: 6, dayName: 'Saturday', enabled: true, startTime: '10:00', endTime: '15:00' },
];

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

  return {
    users: [
      {
        id: 'user_alize',
        email: 'alizesoprano@gmail.com',
        firstName: 'Alize',
        lastName: 'Rozsnyai',
        role: 'owner',
        teacherId: 'alize',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'user_alan',
        email: 'alan@vocalmasteryvoicestudio.com',
        firstName: 'Alan',
        lastName: 'Stentiford',
        role: 'teacher',
        teacherId: 'alan',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'user_demo_maya',
        email: 'maya.demo@example.com',
        firstName: 'Maya',
        lastName: 'Reynolds',
        role: 'student',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'user_demo_julian',
        email: 'julian.demo@example.com',
        firstName: 'Julian',
        lastName: 'Keller',
        role: 'student',
        createdAt: new Date().toISOString(),
      },
      {
        id: 'user_demo_clara',
        email: 'clara.demo@example.com',
        firstName: 'Clara',
        lastName: 'Vance',
        role: 'student',
        createdAt: new Date().toISOString(),
      },
    ],
    teachers: [
      {
        id: 'alize',
        name: 'Alize Francheska Rozsnyai',
        shortName: 'Alize R.',
        title: 'Founder, Owner & Principal Voice Teacher',
        credentials: 'B.M. & M.M. Vocal Performance & Opera, The Curtis Institute of Music · 14 Years Teaching Experience',
        specialties: [
          'Classical, Opera, Pop, Rock & Musical Theatre',
          'Acting Coaching & Audition Preparation',
          '14 Years Master Vocal Pedagogy',
          'Body Mapping Methodology & The Vocal Toolbox',
          'Diction (6 Languages), Beginner Piano & Theory',
        ],
        bio: 'Founder and Owner of Vocal Mastery Voice Studio (est. 2012) with 14 years of dedicated teaching experience and a prestigious B.M. and M.M. in Vocal Performance and Opera from The Curtis Institute of Music. An award-winning American-Hungarian coloratura soprano, Alize teaches every singing style—from classical and opera to pop, rock, and musical theatre—plus acting coaching and audition preparation, uniting Body Mapping methodology, foreign language diction, and conservatory-level vocal artistry for singers of all ages and levels.',
        imageUrl: '/studio/alize.jpg',
        calendarEmail: 'AlizeSoprano@gmail.com',
        googleConnectedEmail: '',
        icalFeedUrl: '',
        phone: '(484) 474-0883',
        weeklyHours: DEFAULT_WEEKLY_HOURS.map((d) => ({ ...d })),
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
        isActive: true,
      },
      {
        id: 'alan',
        name: 'Alan Stentiford',
        shortName: 'Alan S.',
        title: 'Associate Voice Teacher (Online Only)',
        credentials: 'B.F.A. Drama & M.S. Elementary Education, Hofstra University',
        specialties: ['Musical Theatre & Broadway', 'Acting Through Song', 'Pop & Contemporary', 'Online Audition Coaching'],
        bio: 'Associate Voice Teacher and Off-Broadway/regional performer (Jekyll & Hyde, Miss Saigon, Frankenstein) who trained with Broadway’s Robert Cuccioli. Teaching exclusively online via our Musician Video Studio, Alan guides musical theatre and contemporary singers in expressive storytelling and confident audition performance.',
        imageUrl: '/studio/alan.png',
        calendarEmail: 'Info@VocalMasteryVoiceStudio.com',
        googleConnectedEmail: '',
        icalFeedUrl: '',
        weeklyHours: [
          { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '11:00', endTime: '16:00' },
          { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '12:00', endTime: '20:00' },
          { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '11:00', endTime: '18:00' },
          { dayIndex: 6, dayName: 'Saturday', enabled: false, startTime: '10:00', endTime: '15:00' },
        ],
        blockedSlots: [],
        teachesInPerson: false,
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
          'For brand-new students: meet Founder Alize Francheska Rozsnyai online to assess your goals and assign you to the best-fit voice teacher. Card on file is mandatory ($5 fee for no-shows or cancellations with less than 24h notice).',
        format: 'online',
        teacherIds: ['alize'],
        requiresCardOnFile: true,
        noShowFeeUsd: 5,
      },
      {
        id: 'voice-60',
        name: '60-Minute Private Voice Lesson',
        durationMinutes: 60,
        priceUsd: 85,
        recurringPriceUsd: 80,
        inPersonPriceUsd: 95,
        inPersonRecurringPriceUsd: 90,
        description:
          'Comprehensive one-on-one voice training incorporating Body Mapping, breath coordination, resonance, and repertoire across all genres ($85 online / $95 in-person à la carte; $80 online / $90 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
      },
      {
        id: 'voice-45',
        name: '45-Minute Private Voice Lesson',
        durationMinutes: 45,
        priceUsd: 65,
        recurringPriceUsd: 60,
        inPersonPriceUsd: 75,
        inPersonRecurringPriceUsd: 70,
        description:
          'Focused 45-minute vocal coaching session tailored for musical theatre, contemporary repertoire, or ongoing technical maintenance ($65 online / $75 in-person à la carte; $60 online / $70 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
      },
      {
        id: 'voice-30',
        name: '30-Minute Private Voice Lesson',
        durationMinutes: 30,
        priceUsd: 50,
        recurringPriceUsd: 45,
        inPersonPriceUsd: 60,
        inPersonRecurringPriceUsd: 55,
        description:
          'Focused 30-minute vocal technique session ideal for young voices or targeted tune-ups ($50 online / $60 in-person à la carte; $45 online / $55 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
      },
      {
        id: 'piano-30',
        name: '30-Minute Beginner Piano & Musicianship',
        durationMinutes: 30,
        priceUsd: 50,
        recurringPriceUsd: 45,
        inPersonPriceUsd: 60,
        inPersonRecurringPriceUsd: 55,
        description:
          'Foundational keyboard geography, note reading, and self-accompaniment skills built to support vocalists and young musicians ($50 online / $60 in-person à la carte; $45 online / $55 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize'],
      },
      {
        id: 'theory-45',
        name: '45-Minute Aural Skills & Music Theory',
        durationMinutes: 45,
        priceUsd: 65,
        recurringPriceUsd: 60,
        inPersonPriceUsd: 75,
        inPersonRecurringPriceUsd: 70,
        description:
          'Targeted sight-singing, interval recognition, and harmonic ear training for auditions, choir placements, and soloists ($65 online / $75 in-person à la carte; $60 online / $70 in-person for weekly recurring or 5-lesson upfront packs).',
        format: 'both',
        teacherIds: ['alize', 'alan'],
      },
    ],
    bookings: [
      {
        id: 'bk_demo_1',
        roomId: 'vmvs-studio-demo-01',
        serviceId: 'voice-60',
        serviceName: '60-Minute Private Voice Lesson',
        teacherId: 'alize',
        teacherName: 'Alize Francheska Rozsnyai',
        studentId: 'user_demo_maya',
        studentName: 'Maya Reynolds',
        studentDisplay: 'Maya R.',
        studentEmail: 'maya.demo@example.com',
        format: 'online',
        bookingType: 'recurring_weekly',
        recurringSeriesId: 'rec_demo_maya',
        status: 'confirmed',
        date: tomorrow,
        startTime: '14:00',
        endTime: '15:00',
        amountUsd: 80,
        paymentStatus: 'card_on_file_scheduled',
        paymentProcessor: 'helcim_preview',
        remindersSent: { h24: false, h1: false, m10: false },
        createdAt: new Date().toISOString(),
      },
    ],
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
        updatedAt: new Date().toISOString(),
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
        updatedAt: new Date().toISOString(),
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
        updatedAt: new Date().toISOString(),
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
        updatedAt: new Date().toISOString(),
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
    const defaultAlize = defaults.teachers.find((t) => t.id === 'alize');
    const defaultAlan = defaults.teachers.find((t) => t.id === 'alan');

    if (Array.isArray(parsed.teachers)) {
      parsed.teachers = parsed.teachers.map((t) => {
        if (t.id === 'alize' && defaultAlize && (t.bio !== defaultAlize.bio || t.title !== defaultAlize.title || t.teachesInPerson !== true || !t.phone)) {
          migrated = true;
          return {
            ...t,
            title: defaultAlize.title,
            credentials: defaultAlize.credentials,
            specialties: defaultAlize.specialties,
            bio: defaultAlize.bio,
            imageUrl: defaultAlize.imageUrl,
            phone: t.phone || defaultAlize.phone,
            teachesInPerson: true,
          };
        }
        if (t.id === 'alan' && defaultAlan && (t.bio !== defaultAlan.bio || t.title !== defaultAlan.title || t.teachesInPerson !== false)) {
          migrated = true;
          return {
            ...t,
            title: defaultAlan.title,
            credentials: defaultAlan.credentials,
            specialties: defaultAlan.specialties,
            bio: defaultAlan.bio,
            imageUrl: defaultAlan.imageUrl,
            teachesInPerson: false,
          };
        }
        return t;
      });
    }

    if (Array.isArray(parsed.bookings)) {
      parsed.bookings = parsed.bookings.map((b) => {
        if (!b.bookingType || !b.status) {
          migrated = true;
          return {
            ...b,
            bookingType: b.bookingType || 'a_la_carte',
            status: b.status || 'confirmed',
          };
        }
        return b;
      });
    }

    // Ensure studio pricing, 30-min voice lesson & consult-15 card-on-file/Alize-only rules stay synced
    const voice60 = parsed.services?.find((s) => s.id === 'voice-60');
    const consult15 = parsed.services?.find((s) => s.id === 'consult-15');
    if (
      !parsed.services?.some((s) => s.id === 'voice-30') ||
      (voice60 && (voice60.priceUsd !== 85 || voice60.inPersonPriceUsd !== 95)) ||
      !consult15?.requiresCardOnFile ||
      consult15.teacherIds.includes('alan')
    ) {
      parsed.services = defaults.services;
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

    dbCache = parsed;
    if (migrated) {
      saveDb(dbCache);
    }
    return dbCache;
  } catch {
    dbCache = getInitialDatabase();
    saveDb(dbCache);
    return dbCache;
  }
}

export function saveDb(db: StudioDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  dbCache = db;
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}
