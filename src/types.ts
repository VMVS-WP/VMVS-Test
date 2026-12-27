export type UserRole = 'student' | 'teacher' | 'owner' | 'admin';

export interface WorkingPeriod {
  id: string;
  startTime: string; // "09:00"
  endTime: string;   // "12:00"
}

export interface WeeklyHoursDay {
  dayIndex: number; // 0 = Sunday ... 6 = Saturday
  dayName: string;
  enabled: boolean;
  startTime: string; // Primary start (kept for compatibility)
  endTime: string;   // Primary end (kept for compatibility)
  periods?: WorkingPeriod[]; // Setmore-style multiple shifts per day
}

export interface TeacherBreak {
  id: string;
  title: string;
  isRecurring: boolean;
  dayIndex?: number; // 0-6 if recurring
  date?: string;     // YYYY-MM-DD if one-off
  startTime: string; // "12:30"
  endTime: string;   // "13:30"
}

export interface TeacherTimeOff {
  id: string;
  title: string;
  category: 'vacation' | 'holiday' | 'personal' | 'other';
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD
  allDay: boolean;
  startTime?: string;
  endTime?: string;
}

export interface BlockedTimeSlot {
  id: string;
  date: string;      // "YYYY-MM-DD"
  startTime: string; // "13:00"
  endTime: string;   // "14:00"
  reason: string;
  source: 'manual' | 'google_calendar' | 'ical' | 'break' | 'time_off';
  googleEventId?: string;
}

export interface GoogleCalendarSummary {
  id: string;
  summary: string;
  timeZone?: string;
  primary?: boolean;
  accessRole?: string;
}

export interface SyncedCalendarEventMeta {
  googleEventId: string;
  summary: string;
  date: string;
  startTime: string;
  endTime: string;
  status: 'confirmed' | 'cancelled';
  isVmvsBooking: boolean;
  vmvsBookingId?: string;
  updatedAt: string;
}

export interface TeacherGoogleCalendarState {
  connected: boolean;
  email: string;
  calendarId: string;
  calendarName: string;
  availableCalendars: GoogleCalendarSummary[];
  syncStatus: 'not_connected' | 'active' | 'error' | 'expired';
  lastSyncAt?: string;
  lastError?: string;
  syncToken?: string;
  hasServerRefreshToken?: boolean;
  syncedEvents?: SyncedCalendarEventMeta[];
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
  timeZone: string; // e.g. "America/New_York"
  googleConnectedEmail?: string;
  googleCalendar?: TeacherGoogleCalendarState;
  icalFeedUrl?: string;
  lastCalendarSync?: string;
  weeklyHours: WeeklyHoursDay[];
  breaks?: TeacherBreak[];
  timeOff?: TeacherTimeOff[];
  blockedSlots: BlockedTimeSlot[];
  passwordClaimed?: boolean;
  wizardCompleted?: boolean;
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
  pack5OnlinePriceUsd?: number;
  pack5InPersonPriceUsd?: number;
  description: string;
  format: 'in-person' | 'online' | 'both';
  teacherIds: string[];
  requiresCardOnFile?: boolean;
  noShowFeeUsd?: number;
  eligibleForPack5?: boolean;
  eligibleForRecurring?: boolean;
  isAsyncVideoCourse?: boolean;
  turnaroundHours?: number;
  maxVideoMinutes?: number;
  isActive?: boolean;
}

export interface StudentAddress {
  street: string;
  unit?: string;
  city: string;
  state: string;
  postalCode: string;
  country?: string;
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
  recurringConsentAcceptedAt?: string;
  savedAt: string;
}

export interface BookingRecord {
  id: string;
  confirmationNumber?: string;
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
  studentAddress?: StudentAddress;
  format: 'in-person' | 'online';
  bookingType: 'a_la_carte' | 'pack_5' | 'recurring_weekly';
  recurringSeriesId?: string;
  packId?: string;
  status: 'confirmed' | 'cancelled' | 'no_show';
  date: string;      // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string;   // HH:mm
  durationMinutes?: number;
  timeZone?: string;
  amountUsd: number;
  originalAmountUsd?: number;
  promoCode?: string;
  discountAmountUsd?: number;
  paymentEnvironment?: 'sandbox' | 'production';
  isAsyncVideoCourse?: boolean;
  asyncVideoUrl?: string;
  asyncVideoProvider?: 'youtube' | 'google_drive' | 'vimeo';
  asyncFocusArea?: string;
  asyncDueBy?: string;
  asyncSubmissionId?: string;
  paymentStatus:
    | 'paid'
    | 'card_on_file_scheduled'
    | 'charged_24h'
    | 'fee_charged_5'
    | 'complimentary'
    | 'pending'
    | 'cancelled_free'
    | 'charge_failed'
    | 'refunded';
  paymentProcessor: 'helcim' | 'helcim_preview' | 'none';
  helcimTransactionId?: string;
  paymentScheduleId?: string;
  batchedWeekKey?: string;
  chargedBatchBookingIds?: string[];
  chargedAt?: string;
  cancelledAt?: string;
  refundedAt?: string;
  rescheduledFrom?: string;
  googleEventId?: string;
  googleCalendarId?: string;
  googleSyncError?: string;
  remindersSent: {
    initialTeacherEmail?: boolean;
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

export interface PaymentScheduleRecord {
  id: string;
  bookingId: string;
  recurringSeriesId?: string;
  studentId?: string;
  studentName: string;
  studentEmail: string;
  teacherId: string;
  teacherName: string;
  serviceName: string;
  lessonDate: string;
  lessonStartTime: string;
  timeZone: string;
  amountUsd: number;
  scheduledChargeAt: string; // Exact UTC ISO = lessonStart(teacherTz) - 24h
  idempotencyKey: string;
  status: 'scheduled' | 'processing' | 'paid' | 'failed' | 'cancelled' | 'refunded';
  attempts: number;
  transactionId?: string;
  processor?: 'helcim' | 'helcim_preview';
  lastError?: string;
  processedAt?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentTransactionRecord {
  id: string;
  bookingId?: string;
  paymentScheduleId?: string;
  toolboxSubmissionId?: string;
  studentId?: string;
  studentName: string;
  studentEmail: string;
  teacherId?: string;
  teacherName?: string;
  serviceName: string;
  appointmentDate?: string;
  appointmentTime?: string;
  studentPhone?: string;
  type: 'purchase' | 'scheduled_24h' | 'pack_5' | 'no_show_fee' | 'toolbox_15' | 'async_50' | 'verify' | 'refund' | 'test';
  amountUsd: number;
  originalAmountUsd?: number;
  promoCode?: string;
  discountAmountUsd?: number;
  paymentEnvironment?: 'sandbox' | 'production';
  isLiveCharge?: boolean;
  status: 'succeeded' | 'failed' | 'refunded' | 'verified';
  processor: 'helcim' | 'helcim_preview';
  helcimTransactionId: string;
  idempotencyKey?: string;
  errorMessage?: string;
  webhookVerified?: boolean;
  createdAt: string;
}

export interface PromoCodeRecord {
  code: string;
  enabled: boolean;
  description: string;
  fixedFinalPriceUsd?: number;
  discountPercent?: number;
  discountAmountUsd?: number;
  expiresAt?: string;
  maxRedemptions: number; // 0 = unlimited
  redemptionCount: number;
  allowedEmails: string[];
  requireAuthorizedAccount: boolean;
  singleUsePerCustomer?: boolean;
  redeemedByEmails?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface BookingPoliciesConfig {
  minAdvanceNoticeHours: number;
  maxAdvanceBookingDays: number;
  bufferMinutesBetweenLessons: number;
  slotIntervalMinutes: number;
  cancellationCutoffHours: number;
  rescheduleCutoffHours: number;
  recurringWeeksPerSeries: number;
  consultNoShowFeeUsd: number;
  reminderTimings: {
    studentEmailHours: number;
    teacherReportHours: number;
    studentSmsHours: number;
    teacherAlertHours: number;
  };
}

export interface StudioIntegrationConfig {
  masterAdminConfigured: boolean;
  masterAdminEmail?: string;
  helcimEnvironment: 'sandbox' | 'production';
  helcimConnected: boolean;
  helcimLastTestedAt?: string;
  helcimLastTestStatus?: 'passed' | 'failed' | 'untested';
  helcimLastTestMessage?: string;
  helcimWebhookConfigured?: boolean;
  updatedAt: string;
}

export interface AdminChecklistItem {
  key: string;
  title: string;
  status: 'not_configured' | 'needs_attention' | 'successfully_configured';
  summary: string;
  manualStep?: string;
}

export interface StudioNotification {
  id: string;
  recipientType: 'admin' | 'teacher' | 'client';
  recipientId?: string;
  recipientEmail?: string;
  category:
    | 'booking_created'
    | 'booking_cancelled'
    | 'booking_rescheduled'
    | 'payment_succeeded'
    | 'payment_failed'
    | 'payment_refunded'
    | 'calendar_sync_error'
    | 'upcoming_lesson'
    | 'game_result_shared';
  title: string;
  message: string;
  bookingId?: string;
  read: boolean;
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
  authorDisplay: string;
  authorRole: UserRole;
  topic: 'Progress/Win' | 'Progress Win' | 'Audition Prep' | 'Body Mapping' | 'Ear Training' | 'General';
  content: string;
  likes: number;
  createdAt: string;
}

export type VoiceRangeMode = 'treble' | 'changed';

export type GameSectionId =
  | 'ear_a'
  | 'ear_b'
  | 'ear_c'
  | 'vocal_scale'
  | 'vocal_arpeggio'
  | 'vocal_chromatic'
  | 'simon_sings';

export interface GameResultEntry {
  id: string;
  userId: string;
  studentDisplay: string;
  gameSection: GameSectionId;
  promptLabel: string;
  scorePercent: number;
  grade: string;
  starsEarned: number;
  voiceRange: VoiceRangeMode;
  direction: 'ascending' | 'descending';
  difficulty?: string;
  sequenceLength?: number;
  sharedWithTeacherId?: string;
  sharedWithTeacherName?: string;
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
  earPartAHighScore?: number;
  earPartBHighScore?: number;
  earPartCHighScore?: number;
  vocalHighScore?: number;
  simonSingsHighScore?: number;
  simonSingsBestLength?: number;
  recentResults?: GameResultEntry[];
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
    | 'Initial booking'
    | '48 hours (Student Email)'
    | '1 hour (Student SMS)'
    | '12 hours (Practice Report)'
    | '24 hours'
    | '1 hour'
    | '10 minutes'
    | 'Lesson ended (Student 7-day notice)'
    | 'Day 5 (Student 7-day notice)'
    | '24h trial expired (Student Email)'
    | 'Monthly inspirational quote (Student Email)'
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
  totalPurchased?: number;
  packId?: string;
  purchasedAt: string;
}

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastInitial: string;
  lastName?: string;
  displayName: string;
  role: UserRole;
  teacherId?: string;
  phone?: string;
  address?: StudentAddress;
  savedPaymentMethod?: SavedPaymentMethod;
  prepaidCredits?: PrepaidLessonCredit[];
  hasCompletedTour?: boolean;
  wizardCompleted?: boolean;
  toolboxSubscribed?: boolean;
}

export interface PortalAccessStatus {
  locked: boolean;
  hasRecurringActive: boolean;
  isTrialAccess?: boolean;
  trialExpiresAt?: string;
  trialExpired?: boolean;
  betaSubscriptionNote?: string;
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
  summaryHighlight3Sentences?: string;
  summaryExpiresAt?: string;
  recordingUrl?: string;
  recordingProvider?: 'youtube' | 'google_drive' | 'vimeo';
  recordingFilename?: string;
  recordingMimeType?: string;
  recordingStoredAt?: string;
  recordingExpiresAt?: string;
  cloudStoragePath?: string;
  lessonEndedAt?: string;
  endEmailSentAt?: string;
  day5ReminderSentAt?: string;
  dataDeletedAt?: string;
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
  isAsyncCourse?: boolean;
  asyncBookingId?: string;
  videoProvider?: 'youtube' | 'google_drive' | 'vimeo' | 'upload';
  turnaroundHours?: number;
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
