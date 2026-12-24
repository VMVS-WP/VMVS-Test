import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Compass,
  CreditCard,
  Download,
  Heart,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Plus,
  Quote,
  RefreshCw,
  Send,
  Smartphone,
  Trash2,
  Trophy,
  Video,
  XCircle,
} from 'lucide-react';
import type {
  AuthUser,
  BookingPoliciesConfig,
  BookingRecord,
  ForumPost,
  GameProgress,
  LessonArchive,
  PaymentScheduleRecord,
  PaymentTransactionRecord,
  PortalAccessStatus,
  PracticeLogEntry,
  PrepaidLessonCredit,
  ReminderLog,
  SavedPaymentMethod,
  StudentAddress,
  StudentNote,
  StudioNotification,
  ToolboxVideoSubmission,
} from '../types.ts';
import { buildWhiteboardSvgMarkup, downloadLessonNotesPackage } from '../utils/lessonPackage.ts';
import { ApiUnavailableError, resolveApiUrl, resolveWsUrl, safeFetchJson } from '../utils/apiClient.ts';
import { isFirebaseSessionToken } from '../utils/firebaseAuthService.ts';
import {
  EXTERNAL_VIDEO_PERMISSION_HINT,
  getVideoProviderLabel,
  isSafeExternalHttpsUrl,
  parseAndValidateVideoUrl,
} from '../utils/videoLinks.ts';
import { MusicianshipGames } from './MusicianshipGames.tsx';
import { StudentPortalTourModal } from './StudentPortalTourModal.tsx';

interface StudentPortalProps {
  token: string;
  user: AuthUser;
  helcimConfigured?: boolean;
  onLogout: () => void;
  onBookLesson: (serviceId?: string) => void;
  onEnterStudioRoom: (roomId: string) => void;
  onOpenToolbox?: () => void;
  onUserUpdated?: (user: AuthUser) => void;
}

function durationFromBooking(bk: BookingRecord): number {
  const [sh, sm] = bk.startTime.split(':').map(Number);
  const [eh, em] = bk.endTime.split(':').map(Number);
  const diff = (eh * 60 + em) - (sh * 60 + sm);
  return diff > 0 ? diff : 60;
}

function hoursUntilBooking(bk: BookingRecord): number {
  const targetMs = new Date(`${bk.date}T${bk.startTime}:00`).getTime();
  if (Number.isNaN(targetMs)) return 0;
  return (targetMs - Date.now()) / (1000 * 60 * 60);
}

export function StudentPortal({
  token,
  user,
  helcimConfigured,
  onLogout,
  onBookLesson,
  onEnterStudioRoom,
  onOpenToolbox,
  onUserUpdated,
}: StudentPortalProps) {
  const [tab, setTab] = useState<'lessons' | 'games' | 'practice' | 'notes' | 'forum'>('games');
  const [portalAccess, setPortalAccess] = useState<PortalAccessStatus | null>(null);
  const [hasCompletedTour, setHasCompletedTour] = useState<boolean>(user.hasCompletedTour ?? true);
  const [showTourModal, setShowTourModal] = useState(false);
  const [studioSmsNumber, setStudioSmsNumber] = useState('(484) 474-0883');
  const [savedPaymentMethod, setSavedPaymentMethod] = useState<SavedPaymentMethod | null>(
    user.savedPaymentMethod || null
  );
  const [prepaidCredits, setPrepaidCredits] = useState<PrepaidLessonCredit[]>(user.prepaidCredits || []);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [paymentSchedules, setPaymentSchedules] = useState<PaymentScheduleRecord[]>([]);
  const [paymentTransactions, setPaymentTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [notifications, setNotifications] = useState<StudioNotification[]>([]);
  const [bookingPolicies, setBookingPolicies] = useState<BookingPoliciesConfig | null>(null);
  const [toolboxSubmissions, setToolboxSubmissions] = useState<ToolboxVideoSubmission[]>([]);
  const [practiceLogs, setPracticeLogs] = useState<PracticeLogEntry[]>([]);
  const [studentReminderLogs, setStudentReminderLogs] = useState<ReminderLog[]>([]);
  const [notes, setNotes] = useState<StudentNote[]>([]);
  const [lessonArchives, setLessonArchives] = useState<LessonArchive[]>([]);
  const [archiveDrafts, setArchiveDrafts] = useState<Record<string, string>>({});
  const [archiveSaveStatus, setArchiveSaveStatus] = useState<Record<string, string>>({});

  const [forumPosts, setForumPosts] = useState<ForumPost[]>([]);
  const [progress, setProgress] = useState<GameProgress | null>(null);
  const [leaderboard, setLeaderboard] = useState<GameProgress[]>([]);
  const [loading, setLoading] = useState(true);

  const [practiceMinutes, setPracticeMinutes] = useState<number>(30);
  const [practiceFocus, setPracticeFocus] = useState('');
  const [practiceQuestion, setPracticeQuestion] = useState('');
  const [studentPhone, setStudentPhone] = useState(user.phone || '');
  const [smsDraftBody, setSmsDraftBody] = useState('');
  const [practiceBusy, setPracticeBusy] = useState(false);
  const [practiceMsg, setPracticeMsg] = useState('');
  const [practiceErr, setPracticeErr] = useState('');

  const [noteTitle, setNoteTitle] = useState('');
  const [noteCategory, setNoteCategory] = useState<StudentNote['category']>('technique');
  const [noteContent, setNoteContent] = useState('');

  const [forumTopic, setForumTopic] = useState<ForumPost['topic']>('Progress/Win');
  const [forumAuthorName, setForumAuthorName] = useState<string>(user.displayName);
  const [forumContent, setForumContent] = useState('');
  const [forumCategoryFilter, setForumCategoryFilter] = useState<'All' | ForumPost['topic']>('All');
  const [forumError, setForumError] = useState('');
  const [forumSuccess, setForumSuccess] = useState('');
  const [forumBusy, setForumBusy] = useState(false);

  // Inline Cancel & Reschedule state (never uses window.confirm/window.alert)
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<BookingRecord | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleSlots, setRescheduleSlots] = useState<string[]>([]);
  const [rescheduleSlotsLoading, setRescheduleSlotsLoading] = useState(false);
  const [rescheduleTime, setRescheduleTime] = useState('');
  const [bookingActionBusy, setBookingActionBusy] = useState(false);
  const [bookingActionMsg, setBookingActionMsg] = useState('');
  const [bookingActionErr, setBookingActionErr] = useState('');
  const [archiveLinkDrafts, setArchiveLinkDrafts] = useState<Record<string, string>>({});
  const [archiveLinkBusyRoom, setArchiveLinkBusyRoom] = useState<string | null>(null);

  // Client Profile, Billing Address, Saved Helcim Card, Series & Payment Retry state
  const [showProfileEditor, setShowProfileEditor] = useState(false);
  const [editPhone, setEditPhone] = useState(user.phone || '');
  const [editStreet, setEditStreet] = useState(user.address?.street || '');
  const [editUnit, setEditUnit] = useState(user.address?.unit || '');
  const [editCity, setEditCity] = useState(user.address?.city || '');
  const [editState, setEditState] = useState(user.address?.state || '');
  const [editPostalCode, setEditPostalCode] = useState(user.address?.postalCode || '');
  const [editCountry, setEditCountry] = useState(user.address?.country || 'United States');
  const [profileBusy, setProfileBusy] = useState(false);

  const [cardUpdateOpen, setCardUpdateOpen] = useState(false);
  const [cardCheckoutToken, setCardCheckoutToken] = useState('');
  const [cardUpdateMode, setCardUpdateMode] = useState<'helcim_live' | 'helcim_preview' | null>(null);
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpMonth, setCardExpMonth] = useState('09');
  const [cardExpYear, setCardExpYear] = useState('2029');
  const [cardName, setCardName] = useState(user.displayName);
  const [cardBusy, setCardBusy] = useState(false);

  const [retryingScheduleId, setRetryingScheduleId] = useState<string | null>(null);
  const [seriesRescheduleId, setSeriesRescheduleId] = useState<string | null>(null);
  const [seriesOpenSlots, setSeriesOpenSlots] = useState<string[]>([]);
  const [seriesSlotsLoading, setSeriesSlotsLoading] = useState(false);
  const [seriesNewTime, setSeriesNewTime] = useState('');
  const [seriesConfirmCancelId, setSeriesConfirmCancelId] = useState<string | null>(null);
  const [seriesBusy, setSeriesBusy] = useState(false);

  const upcomingDates = useMemo(() => {
    const list: { iso: string; label: string }[] = [];
    const base = new Date();
    for (let i = 1; i <= 21; i++) {
      const d = new Date(base.getTime() + i * 24 * 60 * 60 * 1000);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate()
      ).padStart(2, '0')}`;
      list.push({
        iso,
        label: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
      });
    }
    return list;
  }, []);

  const loadPortal = useCallback(async () => {
    if (isFirebaseSessionToken(token)) {
      setPortalAccess({ locked: false, hasRecurringActive: false });
      setHasCompletedTour(true);
      setLoading(false);
      return;
    }
    try {
      const data = await safeFetchJson<{
        portalAccess?: PortalAccessStatus;
        hasCompletedTour?: boolean;
        studioSmsNumber?: string;
        phone?: string;
        address?: StudentAddress;
        savedPaymentMethod?: SavedPaymentMethod | null;
        prepaidCredits?: PrepaidLessonCredit[];
        bookings?: BookingRecord[];
        paymentSchedules?: PaymentScheduleRecord[];
        paymentTransactions?: PaymentTransactionRecord[];
        notifications?: StudioNotification[];
        bookingPolicies?: BookingPoliciesConfig | null;
        toolboxSubmissions?: ToolboxVideoSubmission[];
        practiceLogs?: PracticeLogEntry[];
        studentReminderLogs?: ReminderLog[];
        notes?: StudentNote[];
        lessonArchives?: LessonArchive[];
        forumPosts?: ForumPost[];
        progress?: GameProgress | null;
        leaderboard?: GameProgress[];
      }>('/api/student/portal', {
        headers: { Authorization: `Bearer ${token}` },
      });
      setPortalAccess(data.portalAccess || null);
      const completed = Boolean(data.hasCompletedTour);
      setHasCompletedTour(completed);
      if (!data.portalAccess?.locked && !completed) {
        setShowTourModal(true);
      }
      if (data.studioSmsNumber) setStudioSmsNumber(data.studioSmsNumber);
      if (data.phone) {
        setStudentPhone(data.phone);
        setEditPhone(data.phone);
      }
      if (data.address) {
        const a = data.address as StudentAddress;
        setEditStreet(a.street || '');
        setEditUnit(a.unit || '');
        setEditCity(a.city || '');
        setEditState(a.state || '');
        setEditPostalCode(a.postalCode || '');
        setEditCountry(a.country || 'United States');
      }
      setSavedPaymentMethod(data.savedPaymentMethod || null);
      setPrepaidCredits(data.prepaidCredits || []);
      setBookings(data.bookings || []);
      setPaymentSchedules(data.paymentSchedules || []);
      setPaymentTransactions(data.paymentTransactions || []);
      setNotifications(data.notifications || []);
      setBookingPolicies(data.bookingPolicies || null);
      setToolboxSubmissions(data.toolboxSubmissions || []);
      setPracticeLogs(data.practiceLogs || []);
      setStudentReminderLogs(data.studentReminderLogs || []);
      setNotes(data.notes || []);
      const archives: LessonArchive[] = data.lessonArchives || [];
      setLessonArchives(archives);
      const drafts: Record<string, string> = {};
      for (const a of archives) drafts[a.roomId] = a.studentNotes || '';
      setArchiveDrafts(drafts);
      setForumPosts(data.forumPosts || []);
      setProgress(data.progress || null);
      setLeaderboard(data.leaderboard || []);
    } catch (err) {
      if (err instanceof ApiUnavailableError) {
        setPortalAccess({ locked: false, hasRecurringActive: false });
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  useEffect(() => {
    if (!helcimConfigured) return;
    if (document.getElementById('helcim-checkout-script')) return;
    const script = document.createElement('script');
    script.id = 'helcim-checkout-script';
    script.src = 'https://secure.helcim.com/js/checkout.js';
    script.async = true;
    document.body.appendChild(script);
  }, [helcimConfigured]);

  useEffect(() => {
    if (!rescheduleTarget || !rescheduleDate) return;
    setRescheduleSlotsLoading(true);
    setRescheduleTime('');
    const dur = durationFromBooking(rescheduleTarget);
    safeFetchJson<{ slots?: string[] }>(
      `/api/availability?teacherId=${encodeURIComponent(
        rescheduleTarget.teacherId
      )}&date=${encodeURIComponent(rescheduleDate)}&duration=${dur}`
    )
      .then((d) => setRescheduleSlots(Array.isArray(d.slots) ? d.slots : []))
      .catch(() => setRescheduleSlots([]))
      .finally(() => setRescheduleSlotsLoading(false));
  }, [rescheduleTarget?.id, rescheduleDate]);

  useEffect(() => {
    if (isFirebaseSessionToken(token)) return;
    let ws: WebSocket;
    try {
      ws = new WebSocket(resolveWsUrl('/ws'));
    } catch {
      return;
    }
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'forum:new-post' && msg.post) {
          setForumPosts((prev) =>
            prev.some((p) => p.id === msg.post.id) ? prev : [msg.post, ...prev]
          );
        } else if (msg.type === 'lesson:archive-updated' && msg.archive) {
          const updated: LessonArchive = msg.archive;
          setLessonArchives((prev) => {
            const exists = prev.some((a) => a.roomId === updated.roomId);
            return exists
              ? prev.map((a) => (a.roomId === updated.roomId ? updated : a))
              : [updated, ...prev];
          });
        } else if (msg.type === 'toolbox:submission-updated' && msg.submission) {
          const updated: ToolboxVideoSubmission = msg.submission;
          setToolboxSubmissions((prev) =>
            prev.map((s) => (s.id === updated.id ? updated : s))
          );
        } else if (msg.type === 'practice:log-created' && msg.entry) {
          const entry: PracticeLogEntry = msg.entry;
          if (entry.studentId === user.id || entry.studentEmail.toLowerCase() === user.email.toLowerCase()) {
            setPracticeLogs((prev) => (prev.some((p) => p.id === entry.id) ? prev : [entry, ...prev]));
          }
        } else if (msg.type === 'reminder:dispatched' && msg.reminder) {
          const rem: ReminderLog = msg.reminder;
          const contact = (rem.recipientContact || '').toLowerCase();
          const digits = (s: string) => s.replace(/\D/g, '').slice(-10);
          const phoneMatch =
            Boolean(digits(studentPhone || user.phone || '')) &&
            digits(rem.recipientContact || '') === digits(studentPhone || user.phone || '');
          const isMine = contact === user.email.toLowerCase() || phoneMatch;
          if (rem.recipientType === 'student' && isMine) {
            setStudentReminderLogs((prev) => (prev.some((r) => r.id === rem.id) ? prev : [rem, ...prev]));
          }
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [token, user.id, user.email, user.phone, studentPhone]);

  const handleCancelBooking = async (bookingId: string) => {
    setBookingActionBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      const data = await safeFetchJson<{ message?: string; feeChargedUsd?: number }>(
        `/api/student/bookings/${encodeURIComponent(bookingId)}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      setConfirmCancelId(null);
      setBookingActionMsg(
        data.message ||
          (data.feeChargedUsd === 5
            ? 'Consultation cancelled with less than 24 hours notice ($5.00 fee charged).'
            : 'Lesson cancelled more than 24 hours ahead — no fee charged.')
      );
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Unable to cancel lesson.');
    } finally {
      setBookingActionBusy(false);
    }
  };

  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget || !rescheduleDate || !rescheduleTime) return;
    setBookingActionBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      await safeFetchJson(
        `/api/student/bookings/${encodeURIComponent(rescheduleTarget.id)}/reschedule`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ newDate: rescheduleDate, newStartTime: rescheduleTime }),
        }
      );
      setRescheduleTarget(null);
      setBookingActionMsg(`Rescheduled to ${rescheduleDate} at ${rescheduleTime}.`);
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Unable to reschedule lesson.');
    } finally {
      setBookingActionBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      const data = await safeFetchJson<{ user?: AuthUser }>('/api/student/profile', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          phone: editPhone,
          address: {
            street: editStreet,
            unit: editUnit || undefined,
            city: editCity,
            state: editState,
            postalCode: editPostalCode,
            country: editCountry || 'United States',
          },
        }),
      });
      if (data.user && onUserUpdated) onUserUpdated(data.user);
      setStudentPhone(editPhone);
      setShowProfileEditor(false);
      setBookingActionMsg('Contact phone & billing address updated.');
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Profile update failed.');
    } finally {
      setProfileBusy(false);
    }
  };

  const confirmCardUpdateOnServer = useCallback(
    async (
      checkoutTokenVal: string,
      helcimResponse?: unknown,
      previewCardDetails?: {
        cardNumber: string;
        expMonth: string;
        expYear: string;
        cardholderName: string;
      }
    ) => {
      const data = await safeFetchJson<{ user?: AuthUser }>('/api/student/payment-method/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ checkoutToken: checkoutTokenVal, helcimResponse, previewCardDetails }),
      });
      if (data.user && onUserUpdated) onUserUpdated(data.user);
      setCardUpdateOpen(false);
      setCardCheckoutToken('');
      setCardUpdateMode(null);
      setCardNumber('');
      setBookingActionMsg('Saved Helcim card updated cleanly.');
      await loadPortal();
    },
    [token, onUserUpdated, loadPortal]
  );

  useEffect(() => {
    if (!cardCheckoutToken || cardUpdateMode !== 'helcim_live') return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.status === 'APPROVED' || detail?.data?.status === 'APPROVED') {
        setCardBusy(true);
        void confirmCardUpdateOnServer(cardCheckoutToken, detail)
          .catch((err) => setBookingActionErr(err instanceof Error ? err.message : 'Card verification failed.'))
          .finally(() => {
            setCardBusy(false);
            window.removeHelcimPayModal?.();
          });
      } else if (detail?.status === 'HIDE' || detail?.status === 'DECLINED') {
        setCardBusy(false);
        setBookingActionErr('Helcim card verification was closed or declined.');
      }
    };
    window.addEventListener('helcimPayResult', handler);
    return () => window.removeEventListener('helcimPayResult', handler);
  }, [cardCheckoutToken, cardUpdateMode, confirmCardUpdateOnServer]);

  const handleStartCardUpdate = async () => {
    setCardBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      const data = await safeFetchJson<{
        checkoutToken: string;
        mode: 'helcim_live' | 'helcim_preview';
      }>('/api/student/payment-method/initialize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setCardCheckoutToken(data.checkoutToken);
      setCardUpdateMode(data.mode);
      setCardUpdateOpen(true);
      if (data.mode === 'helcim_live' && window.appendHelcimPayModal) {
        window.appendHelcimPayModal(data.checkoutToken);
      }
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Unable to initialize Helcim.');
    } finally {
      setCardBusy(false);
    }
  };

  const handleConfirmPreviewCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardCheckoutToken) return;
    setCardBusy(true);
    setBookingActionErr('');
    try {
      await confirmCardUpdateOnServer(cardCheckoutToken, undefined, {
        cardNumber,
        expMonth: cardExpMonth,
        expYear: cardExpYear,
        cardholderName: cardName,
      });
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Could not save card.');
    } finally {
      setCardBusy(false);
    }
  };

  const handleRetrySchedule = async (scheduleId: string) => {
    setRetryingScheduleId(scheduleId);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      await safeFetchJson(`/api/student/payment-schedules/${encodeURIComponent(scheduleId)}/retry`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setBookingActionMsg('Scheduled lesson payment succeeded via Helcim.');
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setRetryingScheduleId(null);
    }
  };

  const handleMarkNotificationsRead = async () => {
    try {
      await safeFetchJson('/api/student/notifications/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch {
      // ignore
    }
  };

  const handleOpenSeriesReschedule = async (seriesId: string, nextBooking: BookingRecord) => {
    setSeriesRescheduleId(seriesId);
    setSeriesConfirmCancelId(null);
    setSeriesNewTime('');
    setSeriesSlotsLoading(true);
    try {
      const dur = durationFromBooking(nextBooking);
      const d = await safeFetchJson<{ slots?: string[] }>(
        `/api/availability?teacherId=${encodeURIComponent(nextBooking.teacherId)}&date=${encodeURIComponent(
          nextBooking.date
        )}&duration=${dur}`
      );
      setSeriesOpenSlots(Array.isArray(d.slots) ? d.slots : []);
    } catch {
      setSeriesOpenSlots([]);
    } finally {
      setSeriesSlotsLoading(false);
    }
  };

  const handleRescheduleSeries = async (seriesId: string) => {
    if (!seriesNewTime) return;
    setSeriesBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      const data = await safeFetchJson<{ updatedCount?: number }>(
        `/api/student/series/${encodeURIComponent(seriesId)}/reschedule`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ newStartTime: seriesNewTime }),
        }
      );
      setSeriesRescheduleId(null);
      setBookingActionMsg(
        `Updated ${data.updatedCount || 0} future recurring lesson(s) to ${seriesNewTime} and shifted 24h billing schedules.`
      );
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Failed to reschedule recurring series.');
    } finally {
      setSeriesBusy(false);
    }
  };

  const handleCancelSeries = async (seriesId: string) => {
    setSeriesBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      const data = await safeFetchJson<{ cancelledCount?: number; skippedWithinCutoffCount?: number }>(
        `/api/student/series/${encodeURIComponent(seriesId)}/cancel`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      setSeriesConfirmCancelId(null);
      setBookingActionMsg(
        `Cancelled ${data.cancelledCount || 0} future recurring session(s) and their upcoming 24h charges.${
          data.skippedWithinCutoffCount
            ? ` ${data.skippedWithinCutoffCount} session(s) inside the 24h cutoff remained scheduled.`
            : ''
        }`
      );
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Unable to cancel series.');
    } finally {
      setSeriesBusy(false);
    }
  };

  const handleSaveArchiveNotes = async (roomId: string) => {
    try {
      const data = await safeFetchJson<{ archive: LessonArchive }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/archive/student-notes`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ studentNotes: archiveDrafts[roomId] || '' }),
        }
      );
      setLessonArchives((prev) => prev.map((a) => (a.roomId === roomId ? data.archive : a)));
      setArchiveSaveStatus((prev) => ({ ...prev, [roomId]: 'Saved' }));
      setTimeout(() => setArchiveSaveStatus((prev) => ({ ...prev, [roomId]: '' })), 2500);
    } catch {
      // ignore on static host
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const data = await safeFetchJson<{ note: StudentNote }>('/api/student/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ title: noteTitle, content: noteContent, category: noteCategory }),
      });
      setNotes((prev) => [data.note, ...prev]);
      setNoteTitle('');
      setNoteContent('');
    } catch {
      // ignore
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await safeFetchJson(`/api/student/notes/${encodeURIComponent(noteId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } catch {
      // ignore
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedContent = forumContent.trim();
    if (!trimmedContent) {
      setForumError('Please enter a message before posting.');
      return;
    }
    const chosenAuthor = forumAuthorName.trim().slice(0, 40) || user.displayName;
    setForumBusy(true);
    setForumError('');
    setForumSuccess('');
    try {
      const data = await safeFetchJson<{ post: ForumPost }>('/api/forum/posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          topic: forumTopic,
          content: trimmedContent,
          authorDisplay: chosenAuthor,
        }),
      });
      const normalizedPost: ForumPost = {
        ...data.post,
        topic: data.post.topic === 'Progress Win' ? 'Progress/Win' : data.post.topic,
      };
      setForumPosts((prev) =>
        [normalizedPost, ...prev.filter((p) => p.id !== normalizedPost.id)].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )
      );
      setForumContent('');
      setForumSuccess(`Posted as "${normalizedPost.authorDisplay}" under ${normalizedPost.topic}.`);
    } catch (err) {
      if (err instanceof ApiUnavailableError || isFirebaseSessionToken(token)) {
        const localPost: ForumPost = {
          id: `local_fp_${Date.now()}`,
          authorId: user.id,
          authorDisplay: chosenAuthor,
          authorRole: user.role,
          topic: forumTopic,
          content: trimmedContent,
          likes: 0,
          createdAt: new Date().toISOString(),
        };
        setForumPosts((prev) => [localPost, ...prev]);
        setForumContent('');
        setForumSuccess(`Posted immediately as "${chosenAuthor}" (saved for this session).`);
      } else {
        setForumError(err instanceof Error ? err.message : 'Unable to post comment right now. Please try again.');
      }
    } finally {
      setForumBusy(false);
    }
  };

  const handleLikePost = async (postId: string) => {
    try {
      const data = await safeFetchJson<{ post: ForumPost }>(
        `/api/forum/posts/${encodeURIComponent(postId)}/like`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      setForumPosts((prev) => prev.map((p) => (p.id === postId ? data.post : p)));
    } catch {
      // ignore
    }
  };

  const handleCompleteTour = async () => {
    setShowTourModal(false);
    setHasCompletedTour(true);
    if (isFirebaseSessionToken(token)) return;
    try {
      await safeFetchJson('/api/student/tour-complete', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // ignore
    }
  };

  const handleLogPracticePortal = async (e: React.FormEvent) => {
    e.preventDefault();
    setPracticeBusy(true);
    setPracticeMsg('');
    setPracticeErr('');
    try {
      const data = await safeFetchJson<{ entry: PracticeLogEntry; phone?: string }>(
        '/api/student/practice-logs',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            minutesPracticed: practiceMinutes,
            focusSummary: practiceFocus,
            questionsForTeacher: practiceQuestion,
            phone: studentPhone,
          }),
        }
      );
      setPracticeLogs((prev) => (prev.some((p) => p.id === data.entry.id) ? prev : [data.entry, ...prev]));
      if (data.phone) setStudentPhone(data.phone);
      setPracticeFocus('');
      setPracticeQuestion('');
      setPracticeMsg('Practice time & lesson question saved! Your teacher will receive this in your 12-hour pre-lesson report.');
    } catch (err) {
      setPracticeErr(err instanceof Error ? err.message : 'Unable to save practice entry.');
    } finally {
      setPracticeBusy(false);
    }
  };

  const handleSendPracticeSms = async (e: React.FormEvent) => {
    e.preventDefault();
    setPracticeBusy(true);
    setPracticeMsg('');
    setPracticeErr('');
    try {
      const data = await safeFetchJson<{ entry: PracticeLogEntry; phone?: string }>(
        '/api/student/practice-sms-text',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messageBody: smsDraftBody,
            cellPhone: studentPhone,
          }),
        }
      );
      setPracticeLogs((prev) => (prev.some((p) => p.id === data.entry.id) ? prev : [data.entry, ...prev]));
      if (data.phone) setStudentPhone(data.phone);
      setSmsDraftBody('');
      setPracticeMsg('Text message logged to your practice & teacher question queue!');
    } catch (err) {
      setPracticeErr(err instanceof Error ? err.message : 'Unable to send practice text.');
    } finally {
      setPracticeBusy(false);
    }
  };

  const handleDeletePracticeLog = async (logId: string) => {
    try {
      await safeFetchJson(`/api/student/practice-logs/${encodeURIComponent(logId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      setPracticeLogs((prev) => prev.filter((p) => p.id !== logId));
    } catch {
      // ignore
    }
  };

  const totalPracticedMinutes = useMemo(
    () => practiceLogs.reduce((sum, item) => sum + item.minutesPracticed, 0),
    [practiceLogs]
  );
  const openQuestionsCount = useMemo(
    () => practiceLogs.filter((item) => Boolean(item.questionsForTeacher)).length,
    [practiceLogs]
  );

  const isLocked = Boolean(portalAccess?.locked);
  const latestArchive = lessonArchives[0];
  const hasEndLessonMaterials =
    !isLocked &&
    latestArchive &&
    (latestArchive.teacherRemarks.length > 0 ||
      Boolean(latestArchive.aiStructuredNotes) ||
      latestArchive.whiteboards.length > 0);

  return (
    <div className="min-h-[calc(100vh-73px)] bg-black-brick py-10 text-white relative">
      {/* 6-Month Inactivity Lockout Pop-Up with Famous Singer's Motivational Quote */}
      {!loading && isLocked && portalAccess && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="portal-lockout-title"
        >
          <div className="w-full max-w-lg bg-[#0E121A] border-2 border-[#E8B954] p-6 sm:p-8 shadow-2xl space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-[#E8B954]/15 border border-[#E8B954]/50 flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5 text-[#E8B954]" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                  {portalAccess.trialExpired ? '24-Hour Trial Ended · Beta Mode' : 'Studio Activity Reminder'}
                </p>
                <h2 id="portal-lockout-title" className="font-display text-2xl sm:text-3xl font-extrabold text-white mt-0.5">
                  Keep Your Vocal Dreams Alive
                </h2>
              </div>
            </div>

            {portalAccess.quote && (
              <div className="border-l-2 border-[#F5E7C8] bg-[#06080D] p-5 space-y-2">
                <Quote className="w-5 h-5 text-[#F5E7C8]" />
                <p className="text-base sm:text-lg font-bold text-white leading-relaxed italic">
                  &ldquo;{portalAccess.quote.text}&rdquo;
                </p>
                <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                  — {portalAccess.quote.author}
                </p>
              </div>
            )}

            <p className="text-sm text-[#DCD3C2] leading-relaxed">
              {portalAccess.reason ||
                'Your 24-hour trial portal access has wrapped up. Book a paid lesson for full access, or subscribe to our Beta Mode portal ($12.99/month — full launch opening March 2027)!'}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onBookLesson()}
                className="bg-[#E8B954] hover:bg-[#F7D986] px-6 py-3 text-sm font-extrabold text-[#06080D] cursor-pointer"
              >
                Book a Paid Lesson
              </button>
              <button
                type="button"
                onClick={() => (onOpenToolbox ? onOpenToolbox() : onBookLesson())}
                className="bg-[#161C28] border border-[#E8B954]/60 hover:border-[#E8B954] px-5 py-3 text-sm font-bold text-[#F5E7C8] cursor-pointer"
              >
                Beta Subscription ($12.99/mo · March 2027)
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="border border-white/25 px-4 py-3 text-sm font-bold text-[#DCD3C2] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="mx-auto max-w-[1200px] px-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/15 mb-6">
          <div>
            <p className="text-xs font-bold text-[#E8B954]">
              Student Portal · Signed in as {user.displayName}
              {portalAccess?.hasRecurringActive ? ' · Recurring Weekly Access Active' : ''}
              {portalAccess?.isTrialAccess ? ' · 24-Hour Trial Access' : ''}
            </p>
            {portalAccess?.isTrialAccess && !isLocked && (
              <div className="mt-2 bg-[#161C28] border border-[#E8B954]/50 px-4 py-2.5 text-xs text-[#F5E7C8] flex flex-wrap items-center justify-between gap-3">
                <span>
                  <strong className="text-[#E8B954]">24-Hour Trial Portal Access</strong>
                  {portalAccess.trialExpiresAt
                    ? ` (expires ${new Date(portalAccess.trialExpiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })})`
                    : ''}
                  . Ready to continue? Book a paid lesson or join our <strong>Beta Mode subscription ($12.99/month · full launch opening March 2027)</strong>.
                </span>
                <button
                  type="button"
                  onClick={() => onBookLesson()}
                  className="bg-[#E8B954] text-[#06080D] px-3 py-1 font-extrabold cursor-pointer shrink-0"
                >
                  Book a Paid Lesson
                </button>
              </div>
            )}
            <h1 className="font-display text-3xl font-extrabold text-white">
              Welcome back, {user.firstName}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!isLocked && (
              <button
                type="button"
                onClick={() => setShowTourModal(true)}
                className="border border-white/25 bg-[#0E121A] px-3.5 py-2 text-xs font-bold text-[#E8B954] hover:border-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5" />
                {hasCompletedTour ? 'Replay Portal Tour' : 'Start Portal Tour'}
              </button>
            )}
            {onOpenToolbox && (
              <button
                type="button"
                onClick={onOpenToolbox}
                className="border border-[#F5E7C8]/50 bg-[#0E121A] px-4 py-2 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] hover:text-[#E8B954] cursor-pointer"
              >
                Self-Paced Vocal Toolbox ($15 Critique)
              </button>
            )}
            <button
              type="button"
              onClick={() => onBookLesson()}
              className="bg-[#E8B954] px-4 py-2 text-xs font-bold text-[#06080D] hover:bg-[#F7D986] cursor-pointer"
            >
              Book Next Lesson
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="border border-white/20 bg-[#0E121A] px-4 py-2 text-xs font-bold text-[#DCD3C2] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        {/* End-of-lesson Download Invitation Banner */}
        {hasEndLessonMaterials && latestArchive && (
          <div className="mb-6 border border-[#E8B954]/50 bg-[#0E121A] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                Latest Lesson Notes &amp; Whiteboards Ready
              </p>
              <p className="text-sm text-[#F5E7C8] mt-0.5">
                {latestArchive.serviceName} ({latestArchive.date}) includes{' '}
                <strong>{latestArchive.teacherRemarks.length}</strong> teacher remark(s) and{' '}
                <strong>{latestArchive.whiteboards.length}</strong> whiteboard(s).
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTab('notes')}
                className="border border-white/25 px-3 py-2 text-xs font-bold text-white hover:border-[#E8B954] cursor-pointer"
              >
                Review Lesson Notes
              </button>
              <button
                type="button"
                onClick={() => downloadLessonNotesPackage(latestArchive)}
                className="bg-[#E8B954] hover:bg-[#F7D986] px-4 py-2 text-xs font-bold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                Download Notes &amp; Whiteboards
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2 mb-8">
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setTab('games')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 ${
              tab === 'games' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Trophy className="w-4 h-4" />
            Ear Training &amp; Vocal Studio Games
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setTab('practice')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 ${
              tab === 'practice' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Clock className="w-4 h-4" />
            Practice &amp; Questions ({practiceLogs.length})
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setTab('lessons')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 ${
              tab === 'lessons' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Video className="w-4 h-4" />
            My Lessons, Billing &amp; Video Links ({bookings.length})
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setTab('notes')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 ${
              tab === 'notes' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            Lesson &amp; Progress Notes ({lessonArchives.length + notes.length})
          </button>
          <button
            type="button"
            disabled={isLocked}
            onClick={() => setTab('forum')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-40 ${
              tab === 'forum' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            Student Forum
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-[#B3A996]">Loading your studio workspace...</p>
        ) : isLocked ? (
          <div className="bg-[#0E121A] border border-white/15 p-10 text-center space-y-3">
            <Lock className="w-8 h-8 text-[#E8B954] mx-auto" />
            <h2 className="font-display text-2xl font-extrabold text-white">Portal Features Paused</h2>
            <p className="text-sm text-[#B3A996] max-w-md mx-auto">
              Book a lesson to reactivate ear training, pitch recognition, lesson notes, and community forum access.
            </p>
            <button
              type="button"
              onClick={() => onBookLesson()}
              className="bg-[#E8B954] px-6 py-2.5 text-sm font-extrabold text-[#06080D] cursor-pointer"
            >
              Book a Lesson
            </button>
          </div>
        ) : (
          <>
            {tab === 'games' && (
              <MusicianshipGames
                token={token}
                studentName={user.displayName}
                progress={
                  progress || {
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
                  }
                }
                leaderboard={leaderboard}
                onProgressUpdated={(p, lb) => {
                  setProgress(p);
                  setLeaderboard(lb);
                }}
              />
            )}

            {tab === 'practice' && (
              <div className="space-y-8">
                {/* Top Summary Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-[#0E121A] border border-white/15 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                      Total Practice Logged
                    </p>
                    <p className="font-mono text-3xl font-extrabold text-white mt-1 tabular-nums">
                      {totalPracticedMinutes} min
                    </p>
                    <p className="text-xs text-[#B3A996] mt-1">
                      Compiled automatically into your 12-hour pre-lesson teacher report.
                    </p>
                  </div>
                  <div className="bg-[#0E121A] border border-white/15 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#F5E7C8]">
                      Questions for Next Lesson
                    </p>
                    <p className="font-mono text-3xl font-extrabold text-white mt-1 tabular-nums">
                      {openQuestionsCount}
                    </p>
                    <p className="text-xs text-[#B3A996] mt-1">
                      Emailed directly to your teacher 12 hours prior to class so they prepare answers.
                    </p>
                  </div>
                  <div className="bg-[#0E121A] border border-[#E8B954]/50 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954] inline-flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5" />
                      Studio SMS Practice &amp; Question Line
                    </p>
                    <p className="font-mono text-2xl font-extrabold text-white mt-1 tabular-nums">
                      {studioSmsNumber}
                    </p>
                    <p className="text-xs text-[#DCD3C2] mt-1">
                      Text minutes &amp; questions from{' '}
                      <span className="font-mono text-[#E8B954]">{studentPhone || 'your saved cell phone'}</span>.
                    </p>
                  </div>
                </div>

                {practiceMsg && (
                  <p className="text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-3">
                    {practiceMsg}
                  </p>
                )}
                {practiceErr && (
                  <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#DC2626]/40 p-3">
                    {practiceErr}
                  </p>
                )}

                {/* Forms: Portal Practice Logger + Text/SMS Practice Logger */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <form
                    onSubmit={handleLogPracticePortal}
                    className="lg:col-span-6 bg-[#0E121A] border border-white/15 p-6 space-y-4"
                  >
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                        Option 1 · Log Inside Portal
                      </p>
                      <h2 className="font-display text-2xl font-extrabold text-white mt-0.5">
                        Log Practice Time &amp; Next-Lesson Questions
                      </h2>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-2">
                        Minutes Practiced
                      </label>
                      <div className="flex flex-wrap gap-2 mb-2">
                        {[15, 30, 45, 60, 0].map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setPracticeMinutes(m)}
                            className={`px-3 py-1.5 text-xs font-mono font-bold border cursor-pointer tabular-nums ${
                              practiceMinutes === m
                                ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                                : 'border-white/20 bg-[#06080D] text-white'
                            }`}
                          >
                            {m === 0 ? 'Question Only' : `${m} min`}
                          </button>
                        ))}
                      </div>
                      <input
                        type="number"
                        min={0}
                        max={360}
                        value={practiceMinutes}
                        onChange={(e) => setPracticeMinutes(Math.max(0, Number(e.target.value)))}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-sm text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                        What You Worked On (Repertoire / Exercises)
                      </label>
                      <input
                        value={practiceFocus}
                        onChange={(e) => setPracticeFocus(e.target.value)}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                        placeholder="e.g. Lip trills, Body Mapping ribs, first verse of audition cut"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                        Questions for Your Teacher Before Next Lesson
                      </label>
                      <textarea
                        rows={3}
                        value={practiceQuestion}
                        onChange={(e) => setPracticeQuestion(e.target.value)}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                        placeholder="Ask anything about high-note passaggio, breath pacing, acting choices, or song cuts..."
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                        Your Cell Phone (for 1h SMS Lesson Reminders &amp; Text Logging)
                      </label>
                      <input
                        value={studentPhone}
                        onChange={(e) => setStudentPhone(e.target.value)}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-sm text-white"
                        placeholder="(215) 555-0144"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={practiceBusy}
                      className="w-full bg-[#E8B954] hover:bg-[#F7D986] py-2.5 text-sm font-extrabold text-[#06080D] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      {practiceBusy ? 'Saving...' : 'Log Practice & Question to Teacher Report'}
                    </button>
                  </form>

                  <form
                    onSubmit={handleSendPracticeSms}
                    className="lg:col-span-6 bg-[#0E121A] border border-white/15 p-6 space-y-4 flex flex-col justify-between"
                  >
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#F5E7C8]">
                          Option 2 · Text Message Practice &amp; Questions
                        </p>
                        <h2 className="font-display text-2xl font-extrabold text-white mt-0.5">
                          Text Studio SMS Number {studioSmsNumber}
                        </h2>
                        <p className="text-xs text-[#DCD3C2] mt-1 leading-relaxed">
                          Anytime after practicing, text your minutes and/or lesson questions directly from your phone to{' '}
                          <span className="font-mono font-bold text-[#E8B954]">{studioSmsNumber}</span> (e.g.{' '}
                          <span className="font-mono text-[#F5E7C8]">
                            &ldquo;30 min aria practice. Question: How do I keep vibrato steady on sustained Ab4?&rdquo;
                          </span>
                          ). Save your cell number below so incoming texts link automatically to your student report, or
                          send a text directly right here:
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                          Registered Cell Phone Number
                        </label>
                        <input
                          value={studentPhone}
                          onChange={(e) => setStudentPhone(e.target.value)}
                          className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-sm text-white"
                          placeholder="(215) 555-0144"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                          Practice / Question Text Message
                        </label>
                        <textarea
                          required
                          rows={4}
                          value={smsDraftBody}
                          onChange={(e) => setSmsDraftBody(e.target.value)}
                          className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                          placeholder="Example: 25 min breathing & vocalises. Question: Can we check the bridge belt in my pop song?"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={practiceBusy}
                      className="w-full border border-[#E8B954] bg-[#E8B954]/15 hover:bg-[#E8B954]/25 py-2.5 text-sm font-extrabold text-[#E8B954] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      {practiceBusy ? 'Sending Text...' : `Send Text Log to ${studioSmsNumber}`}
                    </button>
                  </form>
                </div>

                {/* Automated Reminder Rules + Dispatched Log */}
                <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/12 pb-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954] inline-flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5" />
                        Automated Student Reminder &amp; Teacher Report Schedule
                      </p>
                      <h3 className="font-display text-xl font-extrabold text-white mt-0.5">
                        48h Email · 12h Practice Report · 1h Cell Phone SMS
                      </h3>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-[#DCD3C2]">
                    <div className="border border-white/12 bg-[#06080D] p-4 space-y-1">
                      <p className="font-bold text-[#E8B954]">48 Hours Before Class (Email)</p>
                      <p className="leading-relaxed">
                        Emailed to <span className="font-mono text-white">{user.email}</span> with your Musician Video
                        Room portal link (or, for in-person lessons, a reminder to text Alize — or your assigned voice
                        teacher — for the address).
                      </p>
                    </div>
                    <div className="border border-white/12 bg-[#06080D] p-4 space-y-1">
                      <p className="font-bold text-[#F5E7C8]">12 Hours Before Class (Teacher Report)</p>
                      <p className="leading-relaxed">
                        All minutes &amp; questions logged here or via SMS are compiled and emailed to your teacher so
                        they review your questions before class begins.
                      </p>
                    </div>
                    <div className="border border-white/12 bg-[#06080D] p-4 space-y-1">
                      <p className="font-bold text-[#E8B954]">1 Hour Before Class (Cell Text SMS)</p>
                      <p className="leading-relaxed">
                        Texted to <span className="font-mono text-white">{studentPhone || 'your saved cell phone'}</span>{' '}
                        with your direct Video Chat Room portal link (or prompt to text Alize / your voice teacher for
                        in-person address).
                      </p>
                    </div>
                  </div>

                  {studentReminderLogs.length > 0 && (
                    <div className="divide-y divide-white/10 border-t border-white/10 pt-2">
                      {studentReminderLogs.slice(0, 6).map((rem) => (
                        <div key={rem.id} className="py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <p className="font-bold text-white">
                              {rem.windowLabel} · {rem.lessonDateTime}
                            </p>
                            {rem.messagePreview && (
                              <p className="text-[#B3A996] mt-0.5">{rem.messagePreview}</p>
                            )}
                          </div>
                          <span className="font-mono text-[#E8B954] shrink-0">
                            {new Date(rem.sentAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Practice History Feed */}
                <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
                  <h3 className="font-display text-2xl font-extrabold text-white">
                    Logged Practice Sessions &amp; Teacher Questions
                  </h3>
                  {practiceLogs.length === 0 ? (
                    <p className="text-sm text-[#B3A996]">
                      No practice entries logged yet. Log your warm-up minutes or ask a question above so it appears on
                      your next 12-hour pre-lesson teacher report.
                    </p>
                  ) : (
                    <div className="divide-y divide-white/12 border-y border-white/12">
                      {practiceLogs.map((entry) => (
                        <article key={entry.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                              <span className="text-[#E8B954] font-bold tabular-nums">
                                {entry.minutesPracticed} min
                              </span>
                              <span className="text-[#B3A996]">·</span>
                              <span className="border border-white/20 px-2 py-0.5 text-[11px] text-[#F5E7C8]">
                                {entry.source === 'sms' ? 'Logged via Text / SMS' : 'Logged in Portal'}
                              </span>
                              <span className="text-[#B3A996] tabular-nums">
                                {new Date(entry.practicedAt).toLocaleString()}
                              </span>
                              {entry.includedInReportBookingId && (
                                <span className="text-[#4ADE80]">· Included in 12h Teacher Report ✓</span>
                              )}
                            </div>
                            <p className="text-sm font-bold text-white">{entry.focusSummary}</p>
                            {entry.questionsForTeacher && (
                              <div className="border border-[#E8B954]/35 bg-[#06080D] p-3 text-xs text-[#EDE5D5]">
                                <strong className="text-[#E8B954]">Question for Teacher:</strong>{' '}
                                {entry.questionsForTeacher}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeletePracticeLog(entry.id)}
                            className="p-1.5 text-[#B3A996] hover:text-[#FCA5A5] shrink-0 cursor-pointer"
                            aria-label="Delete practice log"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'lessons' && (
              <div className="space-y-6">
                {notifications.some((n) => !n.read) && (
                  <div className="bg-[#0E121A] border border-[#E8B954] p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                        Studio Account &amp; Billing Alerts ({notifications.filter((n) => !n.read).length} Unread)
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleMarkNotificationsRead()}
                        className="border border-white/25 px-3 py-1 text-[11px] font-bold text-[#F5E7C8] hover:text-white cursor-pointer"
                      >
                        Mark All Read
                      </button>
                    </div>
                    <div className="divide-y divide-white/10">
                      {notifications
                        .filter((n) => !n.read)
                        .slice(0, 5)
                        .map((n) => (
                          <div key={n.id} className="py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div>
                              <span className="font-bold text-white">{n.title}: </span>
                              <span className="text-[#DCD3C2]">{n.message}</span>
                            </div>
                            <span className="font-mono text-[11px] text-[#B3A996] shrink-0">
                              {new Date(n.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {prepaidCredits.length > 0 && (
                  <div className="bg-[#0E121A] border border-[#E8B954] p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                          Prepaid 5-Lesson Pack Credits Available
                        </p>
                        <p className="text-xs text-[#DCD3C2] mt-0.5">
                          Schedule your remaining upfront flexible pack lessons anytime at $0.00 due.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {prepaidCredits.map((cred) => (
                        <div
                          key={cred.id}
                          className="border border-white/15 bg-[#06080D] p-3.5 flex items-center justify-between gap-3"
                        >
                          <div>
                            <p className="font-bold text-sm text-white">{cred.serviceName}</p>
                            <p className="text-xs font-mono text-[#F5E7C8]">
                              {cred.remainingCount} credit(s) left · {cred.format}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onBookLesson(cred.serviceId)}
                            className="bg-[#E8B954] hover:bg-[#F7D986] px-3.5 py-2 text-xs font-extrabold text-[#06080D] shrink-0 cursor-pointer"
                          >
                            Schedule Credit ($0 Due)
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Saved Helcim Card, Contact Info & Exact 24h Billing Policy Panel */}
                <div className="bg-[#0E121A] border border-white/15 p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5">
                      <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954] flex items-center gap-1.5">
                        <CreditCard className="w-3.5 h-3.5" />
                        {savedPaymentMethod
                          ? `Saved Card in Helcim: ${savedPaymentMethod.brand} •••• ${savedPaymentMethod.last4} (Exp ${savedPaymentMethod.expMonth}/${savedPaymentMethod.expYear})`
                          : 'Helcim Saved Card & Exact 24-Hour Billing'}
                      </p>
                      <p className="text-xs text-[#DCD3C2] max-w-3xl">
                        Recurring appointments bill automatically via Helcim exactly{' '}
                        <strong>{bookingPolicies?.cancellationCutoffHours ?? 24} hours</strong> before each individual
                        lesson start time. Cancel or reschedule free more than{' '}
                        <strong>{bookingPolicies?.rescheduleCutoffHours ?? 24} hours</strong> ahead; cancellations or
                        reschedules of the complimentary 15-minute consultation require{' '}
                        <strong>{bookingPolicies?.cancellationCutoffHours ?? 24}-hour advance notice</strong> (no card
                        on file required).
                      </p>
                      {(editStreet || editPhone) && (
                        <p className="text-[11px] font-mono text-[#F5E7C8]">
                          {editPhone ? `Phone: ${editPhone} · ` : ''}
                          {editStreet
                            ? `Billing: ${editStreet}${editUnit ? `, ${editUnit}` : ''}, ${editCity}, ${editState} ${editPostalCode}, ${editCountry}`
                            : ''}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowProfileEditor((v) => !v)}
                        className="border border-white/25 bg-[#06080D] px-3.5 py-2 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] hover:text-white cursor-pointer"
                      >
                        {showProfileEditor ? 'Close Billing Address' : 'Edit Contact & Billing Address'}
                      </button>
                      <button
                        type="button"
                        disabled={cardBusy}
                        onClick={() => void handleStartCardUpdate()}
                        className="border border-[#E8B954]/60 bg-[#06080D] px-3.5 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/15 disabled:opacity-50 cursor-pointer"
                      >
                        {cardBusy ? 'Connecting...' : savedPaymentMethod ? 'Update Helcim Card' : 'Add Helcim Card'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onBookLesson()}
                        className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] hover:bg-[#F7D986] cursor-pointer"
                      >
                        Schedule Additional Lesson
                      </button>
                    </div>
                  </div>

                  {showProfileEditor && (
                    <form onSubmit={handleSaveProfile} className="border-t border-white/12 pt-4 space-y-3 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[#DCD3C2] mb-1">Cell Phone (SMS Reminders)</label>
                          <input
                            required
                            value={editPhone}
                            onChange={(e) => setEditPhone(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                            placeholder="(215) 555-0144"
                          />
                        </div>
                        <div className="sm:col-span-2 lg:col-span-1">
                          <label className="block text-[#DCD3C2] mb-1">Street Address</label>
                          <input
                            required
                            value={editStreet}
                            onChange={(e) => setEditStreet(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                            placeholder="612 S Conestoga St"
                          />
                        </div>
                        <div>
                          <label className="block text-[#DCD3C2] mb-1">Apt / Unit (Optional)</label>
                          <input
                            value={editUnit}
                            onChange={(e) => setEditUnit(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                            placeholder="Apt 2B"
                          />
                        </div>
                        <div>
                          <label className="block text-[#DCD3C2] mb-1">City</label>
                          <input
                            required
                            value={editCity}
                            onChange={(e) => setEditCity(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[#DCD3C2] mb-1">State</label>
                            <input
                              required
                              value={editState}
                              onChange={(e) => setEditState(e.target.value)}
                              className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[#DCD3C2] mb-1">Postal Code</label>
                            <input
                              required
                              value={editPostalCode}
                              onChange={(e) => setEditPostalCode(e.target.value)}
                              className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[#DCD3C2] mb-1">Country</label>
                          <input
                            required
                            value={editCountry}
                            onChange={(e) => setEditCountry(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={profileBusy}
                          className="bg-[#E8B954] px-4 py-2 font-extrabold text-[#06080D] disabled:opacity-50 cursor-pointer"
                        >
                          {profileBusy ? 'Saving...' : 'Save Contact & Address'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowProfileEditor(false)}
                          className="border border-white/20 px-3 py-2 text-[#DCD3C2] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {cardUpdateOpen && cardUpdateMode === 'helcim_preview' && (
                    <form onSubmit={handleConfirmPreviewCard} className="border-t border-white/12 pt-4 space-y-3 text-xs">
                      <p className="font-bold text-[#F5E7C8]">
                        Helcim Card Vault (Preview Checkout Mode — live HelcimPay modal opens when Helcim API token is configured)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <div className="sm:col-span-2">
                          <label className="block text-[#DCD3C2] mb-1">Card Number</label>
                          <input
                            required
                            value={cardNumber}
                            onChange={(e) => setCardNumber(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                            placeholder="4111 1111 1111 1111"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[#DCD3C2] mb-1">Exp Month</label>
                            <input
                              required
                              value={cardExpMonth}
                              onChange={(e) => setCardExpMonth(e.target.value)}
                              className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                              placeholder="09"
                            />
                          </div>
                          <div>
                            <label className="block text-[#DCD3C2] mb-1">Exp Year</label>
                            <input
                              required
                              value={cardExpYear}
                              onChange={(e) => setCardExpYear(e.target.value)}
                              className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                              placeholder="2029"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[#DCD3C2] mb-1">Cardholder Name</label>
                          <input
                            required
                            value={cardName}
                            onChange={(e) => setCardName(e.target.value)}
                            className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={cardBusy}
                          className="bg-[#E8B954] px-4 py-2 font-extrabold text-[#06080D] disabled:opacity-50 cursor-pointer"
                        >
                          {cardBusy ? 'Saving Card...' : 'Save Card to Helcim Profile'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCardUpdateOpen(false);
                            setCardCheckoutToken('');
                          }}
                          className="border border-white/20 px-3 py-2 text-[#DCD3C2] cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {bookingActionMsg && (
                  <p className="text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-3">
                    {bookingActionMsg}
                  </p>
                )}
                {bookingActionErr && (
                  <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#DC2626]/40 p-3 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    {bookingActionErr}
                  </p>
                )}

                {/* Active Recurring Weekly Series Manager */}
                {(() => {
                  const seriesGroups = new Map<string, BookingRecord[]>();
                  for (const b of bookings) {
                    if (b.recurringSeriesId && b.status === 'confirmed') {
                      const arr = seriesGroups.get(b.recurringSeriesId) || [];
                      arr.push(b);
                      seriesGroups.set(b.recurringSeriesId, arr);
                    }
                  }
                  const activeSeries = Array.from(seriesGroups.entries());
                  if (activeSeries.length === 0) return null;
                  return (
                    <div className="bg-[#0E121A] border border-white/15 p-5 space-y-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#F5E7C8]">
                          Recurring Weekly Lesson Series
                        </p>
                        <h3 className="font-display text-xl font-extrabold text-white">
                          Manage Your Standing Weekly Time
                        </h3>
                      </div>
                      <div className="space-y-3">
                        {activeSeries.map(([sid, list]) => {
                          const sorted = list.slice().sort((a, b) => a.date.localeCompare(b.date));
                          const nextBk = sorted[0];
                          return (
                            <div key={sid} className="border border-white/12 bg-[#06080D] p-4 space-y-3">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div>
                                  <p className="text-xs font-mono text-[#E8B954] tabular-nums">
                                    {sorted.length} upcoming session(s) · {nextBk.startTime} ({nextBk.timeZone || 'America/New_York'}) · {nextBk.format}
                                  </p>
                                  <p className="text-sm font-bold text-white">
                                    {nextBk.serviceName} with {nextBk.teacherName} (Next: {nextBk.date})
                                  </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => void handleOpenSeriesReschedule(sid, nextBk)}
                                    className="border border-white/25 px-3 py-1.5 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] hover:text-white cursor-pointer"
                                  >
                                    Change Weekly Time
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSeriesConfirmCancelId(seriesConfirmCancelId === sid ? null : sid)
                                    }
                                    className="border border-[#FCA5A5]/40 px-3 py-1.5 text-xs font-bold text-[#FCA5A5] hover:border-[#FCA5A5] cursor-pointer"
                                  >
                                    Cancel Future Series
                                  </button>
                                </div>
                              </div>

                              {seriesConfirmCancelId === sid && (
                                <div className="border border-[#FCA5A5]/40 bg-[#0E121A] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                                  <p className="text-[#DCD3C2]">
                                    Cancel all future lessons in this recurring series beyond the 24-hour cutoff along
                                    with their scheduled 24h charges?
                                  </p>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <button
                                      type="button"
                                      disabled={seriesBusy}
                                      onClick={() => void handleCancelSeries(sid)}
                                      className="bg-[#FCA5A5] text-[#06080D] px-3 py-1.5 font-extrabold cursor-pointer"
                                    >
                                      {seriesBusy ? 'Cancelling...' : 'Confirm Cancel Series'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setSeriesConfirmCancelId(null)}
                                      className="border border-white/20 px-3 py-1.5 text-[#DCD3C2] cursor-pointer"
                                    >
                                      Keep Series
                                    </button>
                                  </div>
                                </div>
                              )}

                              {seriesRescheduleId === sid && (
                                <div className="border border-[#E8B954]/40 bg-[#0E121A] p-3 space-y-2.5 text-xs">
                                  <div className="flex items-center justify-between">
                                    <p className="font-bold text-[#E8B954]">
                                      Select New Weekly Time for Remaining Series Sessions
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => setSeriesRescheduleId(null)}
                                      className="text-[#B3A996] hover:text-white cursor-pointer"
                                    >
                                      Close
                                    </button>
                                  </div>
                                  {seriesSlotsLoading ? (
                                    <p className="text-[#B3A996]">Checking open slots across weekly dates...</p>
                                  ) : seriesOpenSlots.length === 0 ? (
                                    <p className="text-[#B3A996]">No alternative open slots found for that weekday.</p>
                                  ) : (
                                    <div className="flex flex-wrap gap-1.5">
                                      {seriesOpenSlots.map((slot) => (
                                        <button
                                          key={slot}
                                          type="button"
                                          onClick={() => setSeriesNewTime(slot)}
                                          className={`border px-2.5 py-1 font-mono cursor-pointer ${
                                            seriesNewTime === slot
                                              ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D] font-bold'
                                              : 'border-white/20 text-white'
                                          }`}
                                        >
                                          {slot}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    disabled={!seriesNewTime || seriesBusy}
                                    onClick={() => void handleRescheduleSeries(sid)}
                                    className="bg-[#E8B954] px-4 py-1.5 font-extrabold text-[#06080D] disabled:opacity-40 cursor-pointer"
                                  >
                                    {seriesBusy ? 'Updating Series...' : 'Apply New Weekly Time'}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <div className="bg-[#0E121A] border border-white/15 p-6 sm:p-8">
                  <div className="mb-6">
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Upcoming &amp; Past Lessons
                    </h2>
                    <p className="text-sm text-[#B3A996]">
                      Launch your high-fidelity Musician Video Studio or manage reschedules &gt;24 hours ahead.
                    </p>
                  </div>

                  {bookings.length === 0 ? (
                    <div className="border border-dashed border-white/20 p-8 text-center">
                      <Calendar className="w-8 h-8 text-[#E8B954] mx-auto mb-3" />
                      <p className="text-sm font-bold text-white mb-1">No lessons booked yet</p>
                      <p className="text-xs text-[#B3A996] mb-4">
                        Reserve a voice lesson or complimentary 15-minute consultation to get your video studio link.
                      </p>
                      <button
                        type="button"
                        onClick={() => onBookLesson()}
                        className="bg-[#E8B954] px-5 py-2 text-xs font-bold text-[#06080D] cursor-pointer"
                      >
                        Book a Lesson
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/12 border-y border-white/12">
                      {bookings.map((bk) => {
                        const isCancelled = bk.status === 'cancelled' || bk.status === 'no_show';
                        const isConsult = bk.serviceId === 'consult-15';
                        const cutoffHrs = bookingPolicies?.rescheduleCutoffHours ?? 24;
                        const hrsLeft = hoursUntilBooking(bk);
                        const canReschedule =
                          !isCancelled && hrsLeft > cutoffHrs && bk.paymentStatus !== 'charged_24h';
                        const canCancel =
                          !isCancelled &&
                          bk.paymentStatus !== 'charged_24h' &&
                          (hrsLeft > (bookingPolicies?.cancellationCutoffHours ?? 24) ||
                            (isConsult && bk.paymentStatus === 'card_on_file_scheduled' && hrsLeft > 0));

                        const matchingSched = paymentSchedules.find(
                          (s) => s.bookingId === bk.id || (bk.paymentScheduleId && s.id === bk.paymentScheduleId)
                        );

                        let billingLabel = `$${bk.amountUsd} Paid`;
                        if (bk.paymentStatus === 'complimentary') billingLabel = 'Complimentary ($0)';
                        else if (bk.paymentStatus === 'cancelled_free') billingLabel = 'Cancelled Free (>24h)';
                        else if (bk.paymentStatus === 'refunded') billingLabel = 'Refunded via Helcim';
                        else if (bk.paymentStatus === 'fee_charged_5')
                          billingLabel = '$5.00 No-Show / <24h Cancellation Fee Charged';
                        else if (bk.paymentStatus === 'card_on_file_scheduled')
                          billingLabel = isConsult
                            ? 'Card Verified on File ($0 to attend · $5 <24h/no-show)'
                            : `$${bk.amountUsd} Card on File · Exact 24h Auto-Bill (${
                                matchingSched
                                  ? new Date(matchingSched.scheduledChargeAt).toLocaleString()
                                  : '24h prior to start'
                              })`;
                        else if (bk.paymentStatus === 'charged_24h')
                          billingLabel = `$${bk.amountUsd} Auto-Charged via Helcim 24h Prior`;
                        else if (bk.paymentStatus === 'charge_failed')
                          billingLabel = `Auto-Charge Failed${matchingSched?.lastError ? `: ${matchingSched.lastError}` : ''}`;

                        const bookingTypeLabel =
                          bk.bookingType === 'recurring_weekly'
                            ? 'Weekly Recurring'
                            : bk.bookingType === 'pack_5'
                            ? '5-Lesson Pack'
                            : 'À La Carte';

                        return (
                          <div key={bk.id} className="py-5 space-y-4">
                            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                              <div>
                                <p className="text-xs font-mono text-[#F5E7C8] tabular-nums">
                                  {bk.date} · {bk.startTime} – {bk.endTime}
                                  {bk.timeZone ? ` (${bk.timeZone})` : ''} · {bk.format} · {bookingTypeLabel}
                                  {bk.confirmationNumber ? ` · #${bk.confirmationNumber}` : ''}
                                </p>
                                <h3
                                  className={`font-display text-xl font-bold ${
                                    isCancelled ? 'text-[#8B806C] line-through' : 'text-white'
                                  }`}
                                >
                                  {bk.serviceName}
                                </h3>
                                <p className="text-xs text-[#B3A996]">
                                  with {bk.teacherName} ·{' '}
                                  <span className={bk.paymentStatus === 'charge_failed' ? 'text-[#FCA5A5]' : 'text-[#E8B954]'}>
                                    {billingLabel}
                                  </span>
                                </p>
                                {bk.rescheduledFrom && (
                                  <p className="text-[11px] text-[#B3A996] mt-0.5">
                                    Rescheduled from {bk.rescheduledFrom}
                                  </p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {matchingSched && matchingSched.status === 'failed' && (
                                  <button
                                    type="button"
                                    disabled={retryingScheduleId === matchingSched.id}
                                    onClick={() => void handleRetrySchedule(matchingSched.id)}
                                    className="bg-[#FCA5A5] text-[#06080D] px-3 py-2 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                                  >
                                    {retryingScheduleId === matchingSched.id ? 'Retrying...' : 'Retry Payment Now'}
                                  </button>
                                )}

                                {canReschedule && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRescheduleTarget(bk);
                                      setRescheduleDate(upcomingDates[0]?.iso || bk.date);
                                      setConfirmCancelId(null);
                                      setBookingActionErr('');
                                    }}
                                    className="border border-white/25 px-3 py-2 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] hover:text-[#E8B954] inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    Reschedule (&gt;24h)
                                  </button>
                                )}

                                {canCancel && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setConfirmCancelId(confirmCancelId === bk.id ? null : bk.id);
                                      setRescheduleTarget(null);
                                      setBookingActionErr('');
                                    }}
                                    className="border border-white/20 px-3 py-2 text-xs font-bold text-[#FCA5A5] hover:border-[#FCA5A5] inline-flex items-center gap-1.5 cursor-pointer"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    {hrsLeft <= 24 && isConsult ? 'Cancel (<24h · $5 Fee)' : 'Cancel (>24h)'}
                                  </button>
                                )}

                                {!isCancelled && hrsLeft <= 24 && hrsLeft > -2 && !isConsult && (
                                  <span className="text-[11px] font-mono text-[#F5E7C8] border border-white/15 px-2.5 py-1.5 inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3 text-[#E8B954]" />
                                    Within 24h billing window
                                  </span>
                                )}

                                {!isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => onEnterStudioRoom(bk.roomId)}
                                    className="bg-[#E8B954] px-5 py-2.5 text-xs font-bold text-[#06080D] hover:bg-[#F7D986] inline-flex items-center gap-2 cursor-pointer"
                                  >
                                    <Video className="w-4 h-4" />
                                    Join Musician Video Studio
                                  </button>
                                )}
                              </div>
                            </div>

                            {confirmCancelId === bk.id && (
                              <div className="border border-[#FCA5A5]/40 bg-[#06080D] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                                <p className="text-[#DCD3C2]">
                                  {hrsLeft <= 24 && isConsult && bk.paymentStatus === 'card_on_file_scheduled' ? (
                                    <>
                                      Less than 24 hours remain before your <strong>15-Minute Consultation</strong>.
                                      Cancelling now charges the <strong className="text-[#FCA5A5]">$5.00 fee</strong>{' '}
                                      to your card on file.
                                    </>
                                  ) : (
                                    <>
                                      Cancel your <strong>{bk.serviceName}</strong> on{' '}
                                      <span className="font-mono text-white">{bk.date}</span> at{' '}
                                      <span className="font-mono text-white">{bk.startTime}</span>? More than 24 hours
                                      remain, so no charge will occur.
                                    </>
                                  )}
                                </p>
                                <div className="flex items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    disabled={bookingActionBusy}
                                    onClick={() => void handleCancelBooking(bk.id)}
                                    className="bg-[#FCA5A5] text-[#06080D] px-3.5 py-1.5 font-extrabold cursor-pointer"
                                  >
                                    {bookingActionBusy
                                      ? 'Cancelling...'
                                      : hrsLeft <= 24 && isConsult
                                      ? 'Confirm Cancel ($5.00 Fee)'
                                      : 'Confirm Free Cancel'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelId(null)}
                                    className="border border-white/20 px-3 py-1.5 text-[#DCD3C2] cursor-pointer"
                                  >
                                    Keep Lesson
                                  </button>
                                </div>
                              </div>
                            )}

                            {rescheduleTarget?.id === bk.id && (
                              <div className="border border-[#E8B954]/40 bg-[#06080D] p-4 space-y-3 text-xs">
                                <div className="flex items-center justify-between">
                                  <p className="font-bold text-[#E8B954]">
                                    Reschedule Lesson with {bk.teacherName} (&gt;24h Notice)
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setRescheduleTarget(null)}
                                    className="text-[#B3A996] hover:text-white cursor-pointer"
                                  >
                                    Close
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-[#DCD3C2] mb-1">Choose New Date</label>
                                    <select
                                      value={rescheduleDate}
                                      onChange={(e) => setRescheduleDate(e.target.value)}
                                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-2 text-white"
                                    >
                                      {upcomingDates.map((d) => (
                                        <option key={d.iso} value={d.iso}>
                                          {d.label} ({d.iso})
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="block text-[#DCD3C2] mb-1">Open Calendar Times</label>
                                    {rescheduleSlotsLoading ? (
                                      <p className="text-[#B3A996] py-2">Loading slots...</p>
                                    ) : rescheduleSlots.length === 0 ? (
                                      <p className="text-[#B3A996] py-2">No openings on this date.</p>
                                    ) : (
                                      <div className="flex flex-wrap gap-1.5">
                                        {rescheduleSlots.map((slot) => (
                                          <button
                                            key={slot}
                                            type="button"
                                            onClick={() => setRescheduleTime(slot)}
                                            className={`border px-2.5 py-1.5 font-mono cursor-pointer ${
                                              rescheduleTime === slot
                                                ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D] font-bold'
                                                : 'border-white/20 text-white'
                                            }`}
                                          >
                                            {slot}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={!rescheduleTime || bookingActionBusy}
                                  onClick={() => void handleConfirmReschedule()}
                                  className="bg-[#E8B954] px-4 py-2 font-extrabold text-[#06080D] disabled:opacity-40 cursor-pointer"
                                >
                                  {bookingActionBusy ? 'Updating Calendar...' : 'Confirm New Date & Time'}
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Exact 24-Hour Scheduled Charges & Helcim Payment Ledger */}
                {(paymentSchedules.length > 0 || paymentTransactions.length > 0) && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-[#0E121A] border border-white/15 p-5 space-y-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                          24-Hour Automated Billing Queue
                        </p>
                        <h3 className="font-display text-lg font-extrabold text-white">
                          Scheduled Per-Appointment Charges
                        </h3>
                      </div>
                      {paymentSchedules.length === 0 ? (
                        <p className="text-xs text-[#B3A996]">No recurring 24-hour auto-charges scheduled.</p>
                      ) : (
                        <div className="divide-y divide-white/10 border-t border-white/10">
                          {paymentSchedules.map((sched) => (
                            <div key={sched.id} className="py-3 text-xs flex items-center justify-between gap-3">
                              <div>
                                <p className="font-bold text-white">
                                  {sched.serviceName} ·{' '}
                                  <span className="font-mono text-[#F5E7C8]">
                                    {sched.lessonDate} {sched.lessonStartTime}
                                  </span>
                                </p>
                                <p className="text-[#B3A996] font-mono text-[11px]">
                                  Bills 24h Prior: {new Date(sched.scheduledChargeAt).toLocaleString()} ({sched.timeZone})
                                </p>
                                {sched.lastError && <p className="text-[#FCA5A5] mt-0.5">{sched.lastError}</p>}
                              </div>
                              <div className="text-right shrink-0 space-y-1">
                                <p className="font-mono font-bold text-white tabular-nums">
                                  ${sched.amountUsd.toFixed(2)}
                                </p>
                                <p
                                  className={`font-mono text-[11px] uppercase ${
                                    sched.status === 'paid'
                                      ? 'text-[#86EFAC]'
                                      : sched.status === 'failed'
                                      ? 'text-[#FCA5A5]'
                                      : sched.status === 'cancelled' || sched.status === 'refunded'
                                      ? 'text-[#B3A996]'
                                      : 'text-[#E8B954]'
                                  }`}
                                >
                                  {sched.status}
                                </p>
                                {sched.status === 'failed' && (
                                  <button
                                    type="button"
                                    disabled={retryingScheduleId === sched.id}
                                    onClick={() => void handleRetrySchedule(sched.id)}
                                    className="bg-[#FCA5A5] text-[#06080D] px-2.5 py-1 font-extrabold cursor-pointer"
                                  >
                                    Retry
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="bg-[#0E121A] border border-white/15 p-5 space-y-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#F5E7C8]">
                          Helcim Payment History
                        </p>
                        <h3 className="font-display text-lg font-extrabold text-white">
                          Transactions, Credits &amp; Refunds
                        </h3>
                      </div>
                      {paymentTransactions.length === 0 ? (
                        <p className="text-xs text-[#B3A996]">No Helcim payment transactions recorded yet.</p>
                      ) : (
                        <div className="divide-y divide-white/10 border-t border-white/10">
                          {paymentTransactions.slice(0, 20).map((tx) => (
                            <div key={tx.id} className="py-3 text-xs flex items-center justify-between gap-3">
                              <div>
                                <p className="font-bold text-white">{tx.serviceName}</p>
                                <p className="text-[11px] font-mono text-[#B3A996]">
                                  {new Date(tx.createdAt).toLocaleString()} · {tx.type} · Ref {tx.helcimTransactionId}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="font-mono font-bold text-white tabular-nums">
                                  {tx.type === 'refund' ? '-' : ''}${tx.amountUsd.toFixed(2)}
                                </p>
                                <p
                                  className={`font-mono text-[11px] uppercase ${
                                    tx.status === 'succeeded' || tx.status === 'verified'
                                      ? 'text-[#86EFAC]'
                                      : tx.status === 'failed'
                                      ? 'text-[#FCA5A5]'
                                      : 'text-[#F5E7C8]'
                                  }`}
                                >
                                  {tx.status}
                                </p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {tab === 'notes' && (
              <div className="space-y-10">
                {toolboxSubmissions.length > 0 && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                          The Vocal Toolbox · $15 Performance Critiques
                        </p>
                        <h2 className="font-display text-2xl font-extrabold text-white">
                          Video Clip Submissions &amp; Alize&rsquo;s 24h Feedback
                        </h2>
                      </div>
                      {onOpenToolbox && (
                        <button
                          type="button"
                          onClick={onOpenToolbox}
                          className="border border-[#E8B954] px-3.5 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/10 cursor-pointer"
                        >
                          Submit New Clip ($15)
                        </button>
                      )}
                    </div>
                    <div className="space-y-4">
                      {toolboxSubmissions.map((sub) => {
                        const hasExternal = isSafeExternalHttpsUrl(sub.videoUrl);
                        return (
                          <article key={sub.id} className="bg-[#0E121A] border border-white/15 p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                            <div className="lg:col-span-4">
                              {hasExternal ? (
                                <a
                                  href={sub.videoUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-2 border border-[#E8B954] px-3.5 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/10"
                                >
                                  <Video className="w-4 h-4" />
                                  Open {getVideoProviderLabel(sub.videoProvider)} Video
                                </a>
                              ) : (
                                <p className="text-xs text-[#B3A996] border border-white/12 bg-[#06080D] p-3">
                                  Legacy direct video hosting has been retired. New submissions use YouTube, Vimeo, or Google Drive links.
                                </p>
                              )}
                            </div>
                            <div className="lg:col-span-8 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-mono text-[#F5E7C8]">
                                  {new Date(sub.createdAt).toLocaleDateString()} · $15.00 Paid
                                </span>
                                <span className={`font-bold ${sub.status === 'reviewed' ? 'text-[#4ADE80]' : 'text-[#E8B954]'}`}>
                                  {sub.status === 'reviewed'
                                    ? 'Critique Ready'
                                    : `24h Turnaround · Due ${new Date(sub.dueBy).toLocaleString()}`}
                                </span>
                              </div>
                              <h3 className="font-display text-lg font-bold text-white">
                                {sub.repertoireOrFocus} — {sub.exerciseTitle}
                              </h3>
                              {sub.alizeFeedback ? (
                                <div className="border border-[#E8B954]/40 bg-[#06080D] p-3.5 text-xs text-white whitespace-pre-wrap leading-relaxed">
                                  <p className="font-bold text-[#E8B954] mb-1">Feedback from Alize Francheska Rozsnyai</p>
                                  {sub.alizeFeedback}
                                </div>
                              ) : (
                                <p className="text-xs text-[#B3A996]">
                                  Alize is reviewing your clip and will post feedback within 24 hours.
                                </p>
                              )}
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                      Session Archives · Teacher Remarks &amp; Whiteboards Included
                    </p>
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Your Current &amp; Past Lesson Notes
                    </h2>
                  </div>

                  {lessonArchives.length === 0 ? (
                    <div className="bg-[#0E121A] border border-white/15 p-6 text-sm text-[#B3A996]">
                      Enter a Musician Video Studio lesson to take notes, receive automatic teacher remarks, and save whiteboards.
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {lessonArchives.map((arch) => (
                        <article key={arch.roomId} className="bg-[#0E121A] border border-white/15 p-6 space-y-5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/12 pb-4">
                            <div>
                              <p className="text-xs font-mono text-[#F5E7C8]">
                                {arch.date} · with {arch.teacherName}
                              </p>
                              <h3 className="font-display text-2xl font-extrabold text-white">
                                {arch.serviceName}
                              </h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => downloadLessonNotesPackage(arch)}
                              className="bg-[#E8B954] hover:bg-[#F7D986] px-4 py-2 text-xs font-bold text-[#06080D] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                              Download Lesson Notes &amp; Whiteboards
                            </button>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            <div className="lg:col-span-6 space-y-2">
                              <label className="block text-xs font-bold uppercase tracking-wider text-[#F5E7C8]">
                                My Notes for This Lesson
                              </label>
                              <textarea
                                rows={4}
                                value={archiveDrafts[arch.roomId] ?? arch.studentNotes ?? ''}
                                onChange={(e) =>
                                  setArchiveDrafts((prev) => ({ ...prev, [arch.roomId]: e.target.value }))
                                }
                                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#E8B954]"
                                placeholder="Record vocal sensations, repertoire cues, and practice takeaways..."
                              />
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveArchiveNotes(arch.roomId)}
                                  className="border border-[#E8B954] bg-[#E8B954]/15 px-3 py-1.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/25 cursor-pointer"
                                >
                                  Save My Lesson Notes
                                </button>
                                {archiveSaveStatus[arch.roomId] && (
                                  <span className="text-xs text-[#E8B954] inline-flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5" />
                                    {archiveSaveStatus[arch.roomId]}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="lg:col-span-6 space-y-2">
                              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                                Teacher Remarks (Auto-Synced)
                              </p>
                              {arch.teacherRemarks.length === 0 ? (
                                <p className="text-xs text-[#B3A996] border border-white/10 bg-[#06080D] p-4">
                                  Teacher remarks posted during or after your lesson automatically appear here.
                                </p>
                              ) : (
                                <div className="space-y-2 max-h-48 overflow-y-auto">
                                  {arch.teacherRemarks.map((rem) => (
                                    <div key={rem.id} className="border-l-2 border-[#E8B954] bg-[#06080D] p-3 text-xs">
                                      <p className="font-bold text-[#F5E7C8] mb-0.5">
                                        {rem.author} · {new Date(rem.createdAt).toLocaleDateString()}
                                      </p>
                                      <p className="text-white/95 whitespace-pre-wrap">{rem.text}</p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          {arch.summaryHighlight3Sentences && (
                            <div className="border-l-4 border-[#E8B954] bg-[#06080D] p-4 space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                                  3-Sentence Lesson Highlight Summary (90-Day Retention)
                                </p>
                                {arch.summaryExpiresAt && (
                                  <span className="text-[11px] font-mono text-[#B3A996]">
                                    Available until {new Date(arch.summaryExpiresAt).toLocaleDateString()}
                                  </span>
                                )}
                              </div>
                              <p className="text-sm text-[#FBF6EC] leading-relaxed">
                                {arch.summaryHighlight3Sentences}
                              </p>
                            </div>
                          )}

                          <div className="border border-white/15 bg-[#06080D] p-4 space-y-3">
                            {arch.recordingUrl && isSafeExternalHttpsUrl(arch.recordingUrl) ? (
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div>
                                  <p className="text-xs font-bold text-[#F5E7C8]">
                                    Lesson Video Link — {getVideoProviderLabel(arch.recordingProvider)}
                                  </p>
                                  <p className="text-[11px] text-[#B3A996]">
                                    Hosted externally (no video files are stored on our website).
                                  </p>
                                </div>
                                <a
                                  href={arch.recordingUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="bg-[#E8B954] hover:bg-[#F7D986] px-4 py-2 text-xs font-bold text-[#06080D] inline-flex items-center gap-1.5 shrink-0"
                                >
                                  <Video className="w-3.5 h-3.5" />
                                  Open {getVideoProviderLabel(arch.recordingProvider)} Video
                                </a>
                              </div>
                            ) : arch.recordingUrl && arch.recordingUrl.startsWith('/api/') ? (
                              <p className="text-xs text-[#B3A996]">
                                Direct server-hosted video downloads have been retired. You can attach a YouTube (Unlisted), Vimeo, or Google Drive link below instead.
                              </p>
                            ) : arch.dataDeletedAt ? (
                              <p className="text-xs text-[#B3A996]">
                                Per our 7-day retention policy, the full AI written notes and transcript for this lesson were automatically cleared on{' '}
                                {new Date(arch.dataDeletedAt).toLocaleDateString()}. Your 3-sentence highlight summary remains available above for 90 days.
                              </p>
                            ) : null}

                            {!isFirebaseSessionToken(token) && (
                              <div className="border-t border-white/10 pt-3 space-y-2">
                                <label className="block text-[11px] font-bold text-[#F5E7C8]">
                                  {arch.recordingUrl && isSafeExternalHttpsUrl(arch.recordingUrl)
                                    ? 'Update External Lesson Video Link (YouTube, Vimeo, or Google Drive)'
                                    : 'Attach External Lesson Video Link (YouTube, Vimeo, or Google Drive)'}
                                </label>
                                <div className="flex flex-col sm:flex-row gap-2">
                                  <input
                                    type="url"
                                    value={archiveLinkDrafts[arch.roomId] || ''}
                                    onChange={(e) =>
                                      setArchiveLinkDrafts((prev) => ({ ...prev, [arch.roomId]: e.target.value }))
                                    }
                                    placeholder="https://youtu.be/... or https://vimeo.com/... or https://drive.google.com/file/d/..."
                                    className="flex-1 border border-white/20 bg-[#0E121A] px-3 py-2 text-xs font-mono text-white focus:border-[#E8B954] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    disabled={archiveLinkBusyRoom === arch.roomId}
                                    onClick={async () => {
                                      setBookingActionErr('');
                                      setBookingActionMsg('');
                                      const draft = archiveLinkDrafts[arch.roomId] || '';
                                      const check = parseAndValidateVideoUrl(draft);
                                      if (!check.ok) {
                                        setBookingActionErr(check.error);
                                        return;
                                      }
                                      setArchiveLinkBusyRoom(arch.roomId);
                                      try {
                                        const resp = await safeFetchJson<{ archive?: LessonArchive }>(
                                          `/api/studio/room/${encodeURIComponent(arch.roomId)}/video-link`,
                                          {
                                            method: 'POST',
                                            headers: {
                                              'Content-Type': 'application/json',
                                              Authorization: `Bearer ${token}`,
                                            },
                                            body: JSON.stringify({ videoUrl: check.url }),
                                          }
                                        );
                                        if (resp.archive) {
                                          setLessonArchives((prev) =>
                                            prev.map((item) => (item.roomId === arch.roomId ? resp.archive! : item))
                                          );
                                        }
                                        setArchiveLinkDrafts((prev) => ({ ...prev, [arch.roomId]: '' }));
                                        setBookingActionMsg(`${check.providerLabel} lesson video link saved.`);
                                      } catch (err) {
                                        setBookingActionErr(
                                          err instanceof Error ? err.message : 'Unable to save video link.'
                                        );
                                      } finally {
                                        setArchiveLinkBusyRoom(null);
                                      }
                                    }}
                                    className="border border-[#E8B954] bg-[#E8B954]/15 hover:bg-[#E8B954]/25 px-4 py-2 text-xs font-bold text-[#E8B954] shrink-0 cursor-pointer disabled:opacity-50"
                                  >
                                    {archiveLinkBusyRoom === arch.roomId ? 'Saving...' : 'Save Video Link'}
                                  </button>
                                </div>
                                <p className="text-[10px] text-[#B3A996] leading-relaxed">{EXTERNAL_VIDEO_PERMISSION_HINT}</p>
                              </div>
                            )}
                          </div>

                          {(arch.aiStructuredNotes || arch.aiTranscript) && (
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-white/10 pt-4">
                              {arch.aiStructuredNotes && (
                                <div className="bg-[#06080D] border border-white/12 p-4 space-y-1.5">
                                  <p className="text-xs font-bold text-[#E8B954]">
                                    AI Full Written Lesson Notes (7-Day Copy)
                                  </p>
                                  <p className="text-xs text-white/90 whitespace-pre-wrap leading-relaxed">
                                    {arch.aiStructuredNotes}
                                  </p>
                                </div>
                              )}
                              {arch.aiTranscript && (
                                <div className="bg-[#06080D] border border-white/12 p-4 space-y-2">
                                  <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-bold text-[#F5E7C8]">
                                      Session Transcript (Teacher / Student Labeled)
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const textContent = [
                                          `Vocal Mastery Voice Studio — Lesson Transcript (${arch.date})`,
                                          `Teacher: ${arch.teacherName}`,
                                          `Student: ${arch.studentDisplay}`,
                                          '',
                                          arch.summaryHighlight3Sentences
                                            ? `3-Sentence Summary:\n${arch.summaryHighlight3Sentences}\n`
                                            : '',
                                          '--- Full Paraphrase & Notes ---',
                                          arch.aiStructuredNotes || '',
                                          '',
                                          '--- Transcript ---',
                                          arch.aiTranscript || '',
                                        ].join('\n');
                                        const blob = new Blob([textContent], { type: 'text/plain;charset=utf-8' });
                                        const url = URL.createObjectURL(blob);
                                        const a = document.createElement('a');
                                        a.href = url;
                                        a.download = `Vocal-Mastery-Transcript-${arch.date || 'lesson'}.txt`;
                                        document.body.appendChild(a);
                                        a.click();
                                        document.body.removeChild(a);
                                        setTimeout(() => URL.revokeObjectURL(url), 1000);
                                      }}
                                      className="border border-[#F5E7C8]/50 hover:border-[#F5E7C8] px-2.5 py-1 text-[11px] font-bold text-[#F5E7C8] inline-flex items-center gap-1 cursor-pointer shrink-0"
                                    >
                                      <Download className="w-3 h-3" />
                                      Download Transcript
                                    </button>
                                  </div>
                                  <p className="text-xs text-[#DCD3C2] whitespace-pre-wrap max-h-52 overflow-y-auto">
                                    {arch.aiTranscript}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}

                          {arch.whiteboards.length > 0 && (
                            <div className="border-t border-white/10 pt-4 space-y-3">
                              <p className="text-xs font-bold text-[#E8B954]">
                                Whiteboards Saved During This Lesson ({arch.whiteboards.length})
                              </p>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {arch.whiteboards.map((wb) => (
                                  <div key={wb.id} className="border border-white/15 bg-[#06080D] p-3 space-y-2">
                                    <p className="text-xs font-bold text-[#F5E7C8]">
                                      {wb.title} · Key of {wb.keySignature}
                                    </p>
                                    <img
                                      src={`data:image/svg+xml;utf8,${encodeURIComponent(buildWhiteboardSvgMarkup(wb))}`}
                                      alt={wb.title}
                                      className="w-full h-auto"
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 border-t border-white/15 pt-8">
                  <form
                    onSubmit={handleAddNote}
                    className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-6 space-y-4 h-fit"
                  >
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Log General Practice Journal
                    </h2>
                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Note Title</label>
                      <input
                        required
                        value={noteTitle}
                        onChange={(e) => setNoteTitle(e.target.value)}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                        placeholder="e.g. Breath support on F5 onset"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Focus Area</label>
                      <select
                        value={noteCategory}
                        onChange={(e) => setNoteCategory(e.target.value as StudentNote['category'])}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                      >
                        <option value="technique">Vocal Technique</option>
                        <option value="body_mapping">Body Mapping</option>
                        <option value="repertoire">Repertoire &amp; Acting</option>
                        <option value="practice_goal">Weekly Practice Goal</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Observations &amp; Cues</label>
                      <textarea
                        required
                        rows={4}
                        value={noteContent}
                        onChange={(e) => setNoteContent(e.target.value)}
                        className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                        placeholder="Write down physical sensations, vowel modifications, or takeaways..."
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full bg-[#E8B954] py-2.5 text-sm font-bold text-[#06080D] hover:bg-[#F7D986] inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Save Private Note
                    </button>
                  </form>

                  <div className="lg:col-span-7 space-y-4">
                    {notes.length === 0 ? (
                      <div className="bg-[#0E121A] border border-white/15 p-8 text-center text-sm text-[#B3A996]">
                        No standalone practice notes yet. Use the form on the left for general warm-up logs.
                      </div>
                    ) : (
                      notes.map((n) => (
                        <article key={n.id} className="bg-[#0E121A] border border-white/15 p-5">
                          <div className="flex items-start justify-between gap-4">
                            <div>
                              <p className="text-xs text-[#E8B954] font-bold mb-1">
                                {n.category.replace('_', ' ')} ·{' '}
                                <span className="font-mono text-[#B3A996]">
                                  {new Date(n.createdAt).toLocaleDateString()}
                                </span>
                              </p>
                              <h3 className="font-display text-xl font-bold text-white">{n.title}</h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteNote(n.id)}
                              className="p-1 text-[#B3A996] hover:text-[#E8B954] cursor-pointer"
                              aria-label="Delete note"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                          <p className="text-sm text-[#DCD3C2] mt-2 whitespace-pre-wrap leading-relaxed">
                            {n.content}
                          </p>
                        </article>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'forum' && (() => {
              const categories: ('All' | ForumPost['topic'])[] = [
                'All',
                'Progress/Win',
                'Body Mapping',
                'Audition Prep',
                'Ear Training',
                'General',
              ];
              const visiblePosts = forumPosts
                .map((p) => ({
                  ...p,
                  topic: (p.topic === 'Progress Win' ? 'Progress/Win' : p.topic) as ForumPost['topic'],
                }))
                .filter((p) => forumCategoryFilter === 'All' || p.topic === forumCategoryFilter)
                .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

              return (
                <div className="space-y-6">
                  {/* Category Filter Bar at the Top */}
                  <div className="bg-[#0E121A] border border-white/15 p-4 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold uppercase tracking-wider text-[#B3A996] mr-2">
                      Filter Category:
                    </span>
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setForumCategoryFilter(cat)}
                        className={`px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                          forumCategoryFilter === cat
                            ? 'bg-[#E8B954] text-[#06080D]'
                            : 'bg-[#06080D] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                    <form
                      onSubmit={handleCreatePost}
                      className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-6 space-y-4 h-fit"
                    >
                      <div>
                        <h2 className="font-display text-2xl font-extrabold text-white">
                          Studio Community Forum
                        </h2>
                        <p className="text-xs text-[#B3A996] mt-1">
                          Enter any display name or username you&rsquo;d like, or use your default studio name. Comments appear immediately at the top with date and time.
                        </p>
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label htmlFor="forum-author-name" className="text-xs font-medium text-[#DCD3C2]">
                            Display Name / Username
                          </label>
                          <button
                            type="button"
                            onClick={() => setForumAuthorName(user.displayName)}
                            className="text-[11px] font-bold text-[#E8B954] hover:underline cursor-pointer"
                          >
                            Use default ({user.displayName})
                          </button>
                        </div>
                        <input
                          id="forum-author-name"
                          type="text"
                          maxLength={40}
                          value={forumAuthorName}
                          onChange={(e) => setForumAuthorName(e.target.value)}
                          placeholder={user.displayName}
                          className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="forum-topic-select" className="block text-xs font-medium text-[#DCD3C2] mb-1">
                          Category / Post Type
                        </label>
                        <select
                          id="forum-topic-select"
                          value={forumTopic}
                          onChange={(e) => setForumTopic(e.target.value as ForumPost['topic'])}
                          className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                        >
                          <option value="Progress/Win">Progress/Win</option>
                          <option value="Body Mapping">Body Mapping</option>
                          <option value="Audition Prep">Audition Prep</option>
                          <option value="Ear Training">Ear Training</option>
                          <option value="General">General</option>
                        </select>
                      </div>
                      <div>
                        <label htmlFor="forum-content-area" className="block text-xs font-medium text-[#DCD3C2] mb-1">
                          Share with Studio Peers
                        </label>
                        <textarea
                          id="forum-content-area"
                          required
                          rows={4}
                          value={forumContent}
                          onChange={(e) => setForumContent(e.target.value)}
                          className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                          placeholder="Celebrate a breakthrough, share an audition reflection, or encourage fellow singers..."
                        />
                      </div>
                      {forumError && (
                        <p className="text-xs text-rose-300 bg-rose-950/40 border border-rose-500/40 px-3 py-2">
                          {forumError}
                        </p>
                      )}
                      {forumSuccess && (
                        <p className="text-xs text-emerald-300 bg-emerald-950/40 border border-emerald-500/40 px-3 py-2">
                          {forumSuccess}
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={forumBusy}
                        className="w-full bg-[#E8B954] py-2.5 text-sm font-bold text-[#06080D] hover:bg-[#F7D986] disabled:opacity-50 cursor-pointer"
                      >
                        {forumBusy
                          ? 'Posting...'
                          : `Post as ${forumAuthorName.trim() || user.displayName}`}
                      </button>
                    </form>

                    <div className="lg:col-span-7 space-y-4">
                      {visiblePosts.length === 0 ? (
                        <div className="bg-[#0E121A] border border-white/15 p-6 text-sm text-[#B3A996]">
                          No comments yet in <strong className="text-white">{forumCategoryFilter}</strong>. Be the first to post!
                        </div>
                      ) : (
                        visiblePosts.map((post) => (
                          <article key={post.id} className="bg-[#0E121A] border border-white/15 p-5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B3A996] mb-2">
                              <span>
                                <strong className="text-white">{post.authorDisplay}</strong>
                                {post.authorRole !== 'student' ? ' · Studio Faculty' : ''} ·{' '}
                                <span className="text-[#E8B954] font-semibold">{post.topic}</span>
                              </span>
                              <span className="font-mono text-[11px]">
                                {new Date(post.createdAt).toLocaleString(undefined, {
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                })}
                              </span>
                            </div>
                            <p className="text-sm text-[#EDE5D5] leading-relaxed mb-3 whitespace-pre-wrap">
                              {post.content}
                            </p>
                            <button
                              type="button"
                              onClick={() => void handleLikePost(post.id)}
                              className="inline-flex items-center gap-1.5 text-xs text-[#B3A996] hover:text-[#E8B954] cursor-pointer"
                            >
                              <Heart className="w-3.5 h-3.5" />
                              <span className="font-mono tabular-nums">{post.likes}</span>
                            </button>
                          </article>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </>
        )}
      </div>

      <StudentPortalTourModal
        isOpen={showTourModal && !isLocked && !loading}
        studentFirstName={user.firstName}
        studioSmsNumber={studioSmsNumber}
        onFinish={() => void handleCompleteTour()}
      />
    </div>
  );
}
