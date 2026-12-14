export type UserRole = 'student' | 'teacher' | 'owner';

export interface WeeklyHoursDay {
  dayIndex: number; // 0 = Sunday ... 6 = Saturday
  dayName: string;
  enabled: boolean;
  startTime: string; // "09:00"
  endTime: string;   // "18:00"
}

export interface BlockedTimeSlot {
  id: string;
  date: string;      // "YYYY-MM-DD"
  startTime: string; // "13:00"
  endTime: string;   // "14:00"
  reason: string;
  source: 'manual' | 'google_calendar' | 'ical';
}

export interface TeacherProfile {
  id: string;
  name: string;
  shortName: string;
  title: string;
  credentials: string;
  specialties: string[];
  bio: string;
  imageUrl: string;
  calendarEmail: string;
  googleConnectedEmail?: string;
  icalFeedUrl?: string;
  lastCalendarSync?: string;
  weeklyHours: WeeklyHoursDay[];
  blockedSlots: BlockedTimeSlot[];
  passwordClaimed?: boolean;
  teachesInPerson?: boolean;
  phone?: string;
  isActive: boolean;
}

export interface ServiceItem {
  id: string;
  name: string;
  durationMinutes: number;
  priceUsd: number;
  recurringPriceUsd?: number;
  inPersonPriceUsd?: number;
  inPersonRecurringPriceUsd?: number;
  description: string;
  format: 'in-person' | 'online' | 'both';
  teacherIds: string[];
  requiresCardOnFile?: boolean;
  noShowFeeUsd?: number;
}

export interface StudentAddress {
  street: string;
  city: string;
  state: string;
  postalCode: string;
}

export interface SavedPaymentMethod {
  id: string;
  brand: string;
  last4: string;
  expMonth: string;
  expYear: string;
  cardholderName: string;
  helcimCustomerCode?: string;
  helcimCardToken?: string;
  billingAddress: StudentAddress;
  savedAt: string;
}

export interface BookingRecord {
  id: string;
  roomId: string;
  serviceId: string;
  serviceName: string;
  teacherId: string;
  teacherName: string;
  studentId?: string;
  studentName: string;
  studentDisplay: string;
  studentEmail: string;
  studentPhone?: string;
  format: 'in-person' | 'online';
  bookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly';
  recurringSeriesId?: string;
  packId?: string;
  status: 'confirmed' | 'cancelled' | 'no_show';
  date: string;      // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  amountUsd: number;
  paymentStatus:
    | 'paid'
    | 'card_on_file_scheduled'
    | 'charged_24h'
    | 'fee_charged_5'
    | 'complimentary'
    | 'pending'
    | 'cancelled_free'
    | 'charge_failed';
  paymentProcessor: 'helcim' | 'helcim_preview' | 'none';
  helcimTransactionId?: string;
  batchedWeekKey?: string;
  chargedBatchBookingIds?: string[];
  chargedAt?: string;
  cancelledAt?: string;
  rescheduledFrom?: string;
  googleEventId?: string;
  remindersSent: {
    h24: boolean;
    h1: boolean;
    m10: boolean;
    h12PracticeReport?: boolean;
    studentEmail48h?: boolean;
    studentSms1h?: boolean;
  };
  notes?: string;
  createdAt: string;
}

export interface StudentNote {
  id: string;
  studentId: string;
  title: string;
  content: string;
  category: 'technique' | 'repertoire' | 'body_mapping' | 'practice_goal';
  createdAt: string;
  updatedAt: string;
}

export interface ForumPost {
  id: string;
  authorId: string;
  authorDisplay: string; // Strictly "FirstName L."
  authorRole: UserRole;
  topic: 'Progress Win' | 'Audition Prep' | 'Body Mapping' | 'Ear Training' | 'General';
  content: string;
  likes: number;
  createdAt: string;
}

export interface GameProgress {
  userId: string;
  displayName: string; // "FirstName L."
  stars: number;
  level: number;
  levelTitle: string;
  earTrainingCorrect: number;
  earTrainingAttempts: number;
  pianoIntervalCorrect: number;
  pianoIntervalAttempts: number;
  vocalPitchMatches: number;
  scalesCompleted: number;
  arpeggiosCompleted: number;
  streak: number;
  bestStreak: number;
  updatedAt: string;
}

export interface ReminderLog {
  id: string;
  bookingId: string;
  teacherId: string;
  teacherEmail: string;
  studentDisplay: string;
  lessonDateTime: string;
  windowLabel:
    | '48 hours (Student Email)'
    | '1 hour (Student SMS)'
    | '12 hours (Practice Report)'
    | '24 hours'
    | '1 hour'
    | '10 minutes'
    | 'Manual test';
  channel: 'smtp' | 'gmail_oauth' | 'twilio_sms' | 'in_app_queue';
  recipientType?: 'teacher' | 'student';
  recipientContact?: string;
  messagePreview?: string;
  studioLink: string;
  sentAt: string;
}

export interface AssociateApplication {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  background: string;
  genres: string;
  inPersonPhilly: boolean;
  createdAt: string;
}

export interface PrepaidLessonCredit {
  id: string;
  serviceId: string;
  serviceName: string;
  format: 'in-person' | 'online';
  remainingCount: number;
  purchasedAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastInitial: string;
  displayName: string;
  role: UserRole;
  teacherId?: string;
  phone?: string;
  address?: StudentAddress;
  savedPaymentMethod?: SavedPaymentMethod;
  prepaidCredits?: PrepaidLessonCredit[];
  hasCompletedTour?: boolean;
}

export interface PortalAccessStatus {
  locked: boolean;
  hasRecurringActive: boolean;
  lastLessonDate?: string;
  reason?: string;
  quote?: {
    text: string;
    author: string;
  };
}

export type NotationDuration = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth';
export type AccidentalType = 'sharp' | 'flat' | 'natural' | 'none';

export interface WhiteboardNotationItem {
  id: string;
  kind: 'note' | 'rest';
  duration: NotationDuration;
  accidental: AccidentalType;
  staffRow: number; // 0, 1, or 2
  clefTarget: 'treble' | 'bass';
  stepOffset: number; // diatonic steps from bottom line of target staff (-4..14)
  column: number; // horizontal beat slot 0..15
}

export interface WhiteboardSnapshot {
  id: string;
  title: string;
  staffMode: 'treble' | 'grand';
  keySignature: string; // e.g. 'C', 'G', 'D', 'F', 'Bb', etc.
  items: WhiteboardNotationItem[];
  savedAt: string;
  svgMarkup?: string;
}

export interface TeacherRemark {
  id: string;
  author: string;
  text: string;
  createdAt: string;
}

export interface LessonArchive {
  roomId: string;
  bookingId?: string;
  date: string;
  serviceName: string;
  teacherName: string;
  studentId?: string;
  studentEmail?: string;
  studentDisplay: string;
  studentNotes: string;
  teacherRemarks: TeacherRemark[];
  aiTranscript: string;
  aiStructuredNotes: string;
  whiteboards: WhiteboardSnapshot[];
  updatedAt: string;
}

export interface StudioReview {
  id: string;
  author: string;
  role: string;
  quote: string;
  rating: number;
  dateLabel?: string;
  googleUrl?: string;
}

export interface ToolboxVideoSubmission {
  id: string;
  studentId?: string;
  studentName: string;
  studentEmail: string;
  exerciseTitle: string;
  repertoireOrFocus: string;
  studentNotes?: string;
  videoUrl: string;
  mimeType?: string;
  durationSeconds?: number;
  amountUsd: number;
  paymentStatus: 'paid';
  paymentProcessor: 'helcim' | 'helcim_preview';
  helcimTransactionId?: string;
  status: 'pending_review' | 'reviewed';
  dueBy: string;
  alizeFeedback?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface PracticeLogEntry {
  id: string;
  studentId?: string;
  studentEmail: string;
  studentPhone?: string;
  studentDisplay: string;
  minutesPracticed: number;
  focusSummary: string;
  questionsForTeacher: string;
  source: 'portal' | 'sms';
  smsRawBody?: string;
  practicedAt: string;
  includedInReportBookingId?: string;
}


