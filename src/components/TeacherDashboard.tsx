import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import type {
  AssociateApplication,
  AuthUser,
  BlockedTimeSlot,
  BookingRecord,
  GameProgress,
  GameResultEntry,
  LessonArchive,
  PaymentScheduleRecord,
  PracticeLogEntry,
  ReminderLog,
  StudioNotification,
  TeacherBreak,
  TeacherProfile,
  TeacherTimeOff,
  ToolboxVideoSubmission,
  WeeklyHoursDay,
  WorkingPeriod,
} from '../types.ts';
import { ApiUnavailableError, resolveApiUrl, resolveWsUrl, safeFetchJson } from '../utils/apiClient.ts';
import {
  firebaseLoadTeacherDashboardFallback,
  firebaseSaveTeacherSchedule,
  isFirebaseSessionToken,
} from '../utils/firebaseAuthService.ts';
import {
  connectGoogleWorkspaceAccount,
  getConnectedGoogleEmail,
  getGoogleWorkspaceToken,
  sendGmailMessage,
} from '../utils/googleWorkspace.ts';
import { downloadLessonNotesPackage } from '../utils/lessonPackage.ts';
import { AdminConsole } from './AdminConsole.tsx';
import { getVideoProviderLabel, isSafeExternalHttpsUrl } from '../utils/videoLinks.ts';
import { TeacherOnboardingWizard } from './TeacherOnboardingWizard.tsx';

interface TeacherDashboardProps {
  token: string;
  user: AuthUser;
  onLogout: () => void;
  onEnterStudioRoom: (roomId: string) => void;
}

const COMMON_TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Phoenix',
  'America/Toronto',
  'Europe/London',
  'Europe/Paris',
];

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function normalizePeriods(day: WeeklyHoursDay): WorkingPeriod[] {
  if (day.periods && day.periods.length > 0) return day.periods;
  return [
    {
      id: `p_${day.dayIndex}_0`,
      startTime: day.startTime || '10:00',
      endTime: day.endTime || '18:00',
    },
  ];
}

export function TeacherDashboard({
  token,
  user,
  onLogout,
  onEnterStudioRoom,
}: TeacherDashboardProps) {
  const isAdmin = user.role === 'owner' || user.role === 'admin';

  const [tab, setTab] = useState<'schedule' | 'bookings' | 'toolbox' | 'scores' | 'sync' | 'hiring' | 'admin'>(
    'schedule'
  );
  const [selectedTeacherId, setSelectedTeacherId] = useState(user.teacherId || 'alize');
  const [teacher, setTeacher] = useState<TeacherProfile | null>(null);
  const [allTeachers, setAllTeachers] = useState<{ id: string; name: string }[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [paymentSchedules, setPaymentSchedules] = useState<PaymentScheduleRecord[]>([]);
  const [notifications, setNotifications] = useState<StudioNotification[]>([]);
  const [lessonArchives, setLessonArchives] = useState<LessonArchive[]>([]);
  const [remarkInputs, setRemarkInputs] = useState<Record<string, string>>({});
  const [remarkSentRoom, setRemarkSentRoom] = useState<string>('');
  const [toolboxSubmissions, setToolboxSubmissions] = useState<ToolboxVideoSubmission[]>([]);
  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});
  const [feedbackSavingId, setFeedbackSavingId] = useState<string | null>(null);
  const [feedbackNotice, setFeedbackNotice] = useState<string>('');

  const [reminderLogs, setReminderLogs] = useState<ReminderLog[]>([]);
  const [practiceLogs, setPracticeLogs] = useState<PracticeLogEntry[]>([]);
  const [studentScores, setStudentScores] = useState<GameProgress[]>([]);
  const [sharedGameResults, setSharedGameResults] = useState<GameResultEntry[]>([]);
  const [applications, setApplications] = useState<AssociateApplication[]>([]);

  // Setmore-style Schedule state
  const [calendarView, setCalendarView] = useState<'week' | 'month'>('week');
  const [calendarCursor, setCalendarCursor] = useState<Date>(() => new Date());
  const [timeZone, setTimeZone] = useState('America/New_York');
  const [weeklyHours, setWeeklyHours] = useState<WeeklyHoursDay[]>([]);
  const [breaks, setBreaks] = useState<TeacherBreak[]>([]);
  const [timeOff, setTimeOff] = useState<TeacherTimeOff[]>([]);
  const [blockedSlots, setBlockedSlots] = useState<BlockedTimeSlot[]>([]);
  const [calendarEmail, setCalendarEmail] = useState('');
  const [teacherPhone, setTeacherPhone] = useState('');
  const [icalFeedUrl, setIcalFeedUrl] = useState('');

  const [newBreak, setNewBreak] = useState({
    title: 'Lunch / Vocal Rest',
    isRecurring: true,
    dayIndex: 1,
    date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    startTime: '12:30',
    endTime: '13:30',
  });

  const [newTimeOff, setNewTimeOff] = useState({
    title: 'Vacation / Performance',
    category: 'vacation' as TeacherTimeOff['category'],
    startDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    allDay: true,
  });

  const [newBlock, setNewBlock] = useState({
    date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    startTime: '13:00',
    endTime: '14:00',
    reason: 'Personal Block / Rehearsal',
  });

  // Onboarding wizard modal
  const [showWizard, setShowWizard] = useState(false);
  const [wizardAutoChecked, setWizardAutoChecked] = useState(false);

  // Google Calendar OAuth state
  const [oauthServerConfigured, setOauthServerConfigured] = useState(false);
  const [oauthAuthUrl, setOauthAuthUrl] = useState('');
  const [googleEmail, setGoogleEmail] = useState<string | null>(getConnectedGoogleEmail());
  const [syncMessage, setSyncMessage] = useState('');
  const [syncError, setSyncError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingMessage, setBillingMessage] = useState('');

  // Teacher appointment inline reschedule
  const [rescheduleTargetId, setRescheduleTargetId] = useState<string | null>(null);
  const [rescheduleNewDate, setRescheduleNewDate] = useState('');
  const [rescheduleNewTime, setRescheduleNewTime] = useState('');

  const [newAssoc, setNewAssoc] = useState({
    name: '',
    email: '',
    phone: '',
    teachesInPerson: true,
    credentials: '',
    bio: '',
  });
  const [assocStatus, setAssocStatus] = useState('');

  const applyTeacherToState = (loadedTeacher: TeacherProfile) => {
    setTeacher(loadedTeacher);
    setTimeZone(loadedTeacher.timeZone || 'America/New_York');
    setWeeklyHours(
      (loadedTeacher.weeklyHours || []).map((d) => ({ ...d, periods: normalizePeriods(d) }))
    );
    setBreaks(loadedTeacher.breaks || []);
    setTimeOff(loadedTeacher.timeOff || []);
    setBlockedSlots(loadedTeacher.blockedSlots || []);
    setCalendarEmail(loadedTeacher.calendarEmail || '');
    setTeacherPhone(loadedTeacher.phone || '');
    setIcalFeedUrl(loadedTeacher.icalFeedUrl || '');
    if (loadedTeacher.googleConnectedEmail || loadedTeacher.googleCalendar?.email) {
      setGoogleEmail(loadedTeacher.googleConnectedEmail || loadedTeacher.googleCalendar?.email || null);
    }
    if (!wizardAutoChecked) {
      setWizardAutoChecked(true);
      if (loadedTeacher.wizardCompleted === false) {
        setShowWizard(true);
      }
    }
  };

  const loadDashboard = async (tId = selectedTeacherId) => {
    if (isFirebaseSessionToken(token)) {
      const fbTeacher = await firebaseLoadTeacherDashboardFallback(tId);
      setAllTeachers([{ id: fbTeacher.id, name: fbTeacher.name }]);
      applyTeacherToState(fbTeacher);
      return;
    }

    try {
      const data = await safeFetchJson<{
        teacher: TeacherProfile;
        allTeachers?: { id: string; name: string }[];
        bookings?: BookingRecord[];
        paymentSchedules?: PaymentScheduleRecord[];
        notifications?: StudioNotification[];
        lessonArchives?: LessonArchive[];
        reminderLogs?: ReminderLog[];
        practiceLogs?: PracticeLogEntry[];
        studentScores?: GameProgress[];
        sharedGameResults?: GameResultEntry[];
        applications?: AssociateApplication[];
        toolboxSubmissions?: ToolboxVideoSubmission[];
      }>(`/api/teacher/dashboard?teacherId=${encodeURIComponent(tId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setAllTeachers(data.allTeachers || []);
      setBookings(data.bookings || []);
      setPaymentSchedules(data.paymentSchedules || []);
      setNotifications(data.notifications || []);
      setLessonArchives(data.lessonArchives || []);
      setReminderLogs(data.reminderLogs || []);
      setPracticeLogs(data.practiceLogs || []);
      setStudentScores(data.studentScores || []);
      setSharedGameResults(data.sharedGameResults || []);
      setApplications(data.applications || []);
      const incomingToolbox: ToolboxVideoSubmission[] = data.toolboxSubmissions || [];
      setToolboxSubmissions(incomingToolbox);
      setFeedbackDrafts((prev) => {
        const next = { ...prev };
        for (const s of incomingToolbox) {
          if (next[s.id] === undefined) next[s.id] = s.alizeFeedback || '';
        }
        return next;
      });
      applyTeacherToState(data.teacher);
    } catch (err) {
      if (err instanceof ApiUnavailableError) {
        const fbTeacher = await firebaseLoadTeacherDashboardFallback(tId);
        setAllTeachers([{ id: fbTeacher.id, name: fbTeacher.name }]);
        applyTeacherToState(fbTeacher);
      }
    }
  };

  useEffect(() => {
    void loadDashboard(selectedTeacherId);
    if (isFirebaseSessionToken(token)) return;
    safeFetchJson<{ serverOAuthConfigured?: boolean; authUrl?: string }>(
      `/api/teacher/google/oauth-config?teacherId=${encodeURIComponent(selectedTeacherId)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )
      .then((d) => {
        if (d && 'serverOAuthConfigured' in d) {
          setOauthServerConfigured(Boolean(d.serverOAuthConfigured));
          if (d.authUrl) setOauthAuthUrl(d.authUrl);
        }
      })
      .catch(() => {});
  }, [selectedTeacherId, token]);

  useEffect(() => {
    if (isFirebaseSessionToken(token)) return;
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(resolveWsUrl('/ws'));
      ws.onmessage = async (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'reminder:dispatched' && msg.reminder) {
            setReminderLogs((prev) => [msg.reminder, ...prev]);
            const gToken = getGoogleWorkspaceToken();
            if (gToken && msg.emailPayload && msg.reminder.teacherId === selectedTeacherId) {
              await sendGmailMessage(
                gToken,
                msg.emailPayload.to,
                msg.emailPayload.subject,
                msg.emailPayload.html
              );
            }
          } else if (msg.type === 'lesson:archive-updated' && msg.archive) {
            const updated: LessonArchive = msg.archive;
            setLessonArchives((prev) =>
              prev.some((a) => a.roomId === updated.roomId)
                ? prev.map((a) => (a.roomId === updated.roomId ? updated : a))
                : [updated, ...prev]
            );
          } else if (msg.type === 'toolbox:submission-created' && msg.submission) {
            const created: ToolboxVideoSubmission = msg.submission;
            setToolboxSubmissions((prev) =>
              prev.some((s) => s.id === created.id) ? prev : [created, ...prev]
            );
          } else if (msg.type === 'toolbox:submission-updated' && msg.submission) {
            const updated: ToolboxVideoSubmission = msg.submission;
            setToolboxSubmissions((prev) =>
              prev.map((s) => (s.id === updated.id ? updated : s))
            );
          } else if (msg.type === 'practice:log-created' && msg.entry) {
            const entry: PracticeLogEntry = msg.entry;
            setPracticeLogs((prev) => (prev.some((p) => p.id === entry.id) ? prev : [entry, ...prev]));
          } else if (msg.type === 'booking:created' && msg.teacherId === selectedTeacherId) {
            void loadDashboard(selectedTeacherId);
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore WS failure on static host
    }
    return () => ws?.close();
  }, [selectedTeacherId, token]);

  const handleSaveSchedule = async () => {
    setSaveMessage('');
    const cleanedHours = weeklyHours.map((d) => {
      const periods = normalizePeriods(d);
      return {
        ...d,
        startTime: periods[0]?.startTime || d.startTime || '10:00',
        endTime: periods[periods.length - 1]?.endTime || d.endTime || '18:00',
        periods,
      };
    });

    if (isFirebaseSessionToken(token)) {
      const saved = await firebaseSaveTeacherSchedule(selectedTeacherId, {
        timeZone,
        weeklyHours: cleanedHours,
        breaks,
        timeOff,
        blockedSlots,
        calendarEmail,
        phone: teacherPhone,
      });
      setTeacher(saved);
      setSaveMessage('Timezone, working hours, breaks, and time off saved to Firestore.');
      setTimeout(() => setSaveMessage(''), 4000);
      return;
    }

    try {
      const data = await safeFetchJson<{ teacher: TeacherProfile }>('/api/teacher/schedule', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: selectedTeacherId,
          timeZone,
          weeklyHours: cleanedHours,
          breaks,
          timeOff,
          blockedSlots,
          calendarEmail,
          phone: teacherPhone,
          icalFeedUrl,
        }),
      });
      setTeacher(data.teacher);
      setSaveMessage('Timezone, working hours, breaks, time off, and reminder email saved.');
      setTimeout(() => setSaveMessage(''), 4000);
    } catch (err) {
      if (err instanceof ApiUnavailableError) {
        const saved = await firebaseSaveTeacherSchedule(selectedTeacherId, {
          timeZone,
          weeklyHours: cleanedHours,
          breaks,
          timeOff,
          blockedSlots,
          calendarEmail,
          phone: teacherPhone,
        });
        setTeacher(saved);
        setSaveMessage('Timezone, working hours, breaks, and time off saved to Firestore.');
        setTimeout(() => setSaveMessage(''), 4000);
      } else {
        setSyncError(err instanceof Error ? err.message : 'Unable to save schedule.');
      }
    }
  };

  const addWorkingPeriod = (dayIdx: number) => {
    setWeeklyHours((prev) =>
      prev.map((d, idx) =>
        idx === dayIdx
          ? {
              ...d,
              enabled: true,
              periods: [
                ...normalizePeriods(d),
                { id: `p_${dayIdx}_${Date.now()}`, startTime: '14:00', endTime: '18:00' },
              ],
            }
          : d
      )
    );
  };

  const updatePeriod = (dayIdx: number, pIdx: number, field: 'startTime' | 'endTime', val: string) => {
    setWeeklyHours((prev) =>
      prev.map((d, idx) => {
        if (idx !== dayIdx) return d;
        const periods = normalizePeriods(d).map((p, i) => (i === pIdx ? { ...p, [field]: val } : p));
        return {
          ...d,
          periods,
          startTime: periods[0]?.startTime || d.startTime,
          endTime: periods[periods.length - 1]?.endTime || d.endTime,
        };
      })
    );
  };

  const removePeriod = (dayIdx: number, pIdx: number) => {
    setWeeklyHours((prev) =>
      prev.map((d, idx) => {
        if (idx !== dayIdx) return d;
        const periods = normalizePeriods(d).filter((_, i) => i !== pIdx);
        return {
          ...d,
          enabled: periods.length > 0 ? d.enabled : false,
          periods:
            periods.length > 0
              ? periods
              : [{ id: `p_${dayIdx}_0`, startTime: '10:00', endTime: '18:00' }],
        };
      })
    );
  };

  const handleAddBreak = () => {
    if (!newBreak.startTime || !newBreak.endTime) return;
    const item: TeacherBreak = {
      id: `brk_${Date.now()}`,
      title: newBreak.title.trim() || 'Break',
      isRecurring: newBreak.isRecurring,
      dayIndex: newBreak.isRecurring ? newBreak.dayIndex : undefined,
      date: !newBreak.isRecurring ? newBreak.date : undefined,
      startTime: newBreak.startTime,
      endTime: newBreak.endTime,
    };
    setBreaks((prev) => [item, ...prev]);
  };

  const handleAddTimeOff = () => {
    if (!newTimeOff.startDate || !newTimeOff.endDate) return;
    const item: TeacherTimeOff = {
      id: `off_${Date.now()}`,
      title: newTimeOff.title.trim() || 'Time Off',
      category: newTimeOff.category,
      startDate: newTimeOff.startDate,
      endDate: newTimeOff.endDate < newTimeOff.startDate ? newTimeOff.startDate : newTimeOff.endDate,
      allDay: newTimeOff.allDay,
    };
    setTimeOff((prev) => [item, ...prev]);
  };

  const handleAddBlock = () => {
    if (!newBlock.date || !newBlock.startTime || !newBlock.endTime) return;
    const item: BlockedTimeSlot = {
      id: `blk_${Date.now()}`,
      date: newBlock.date,
      startTime: newBlock.startTime,
      endTime: newBlock.endTime,
      reason: newBlock.reason || 'Blocked Off',
      source: 'manual',
    };
    setBlockedSlots((prev) => [item, ...prev]);
  };

  // Genuine 2-Way Google Calendar OAuth & Sync
  const handleConnectGoogleOAuth = async (promptHint?: string) => {
    setSyncError('');
    setSyncMessage('');
    setSyncing(true);
    try {
      if (oauthServerConfigured && oauthAuthUrl) {
        window.location.href = oauthAuthUrl;
        return;
      }
      const hint = promptHint ?? (selectedTeacherId === 'alize' ? 'AlizeSoprano@gmail.com' : calendarEmail);
      const { accessToken, email } = await connectGoogleWorkspaceAccount(hint);
      setGoogleEmail(email);
      setCalendarEmail(email);

      await safeFetchJson('/api/teacher/google/calendars', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ teacherId: selectedTeacherId, googleAccessToken: accessToken }),
      }).catch(() => {});

      const data = await safeFetchJson<{
        teacher: TeacherProfile;
        bookings?: BookingRecord[];
        importedExternalCount?: number;
        importedBusyCount?: number;
        pushedBookingsCount?: number;
      }>('/api/teacher/google/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: selectedTeacherId,
          googleAccessToken: accessToken,
          googleEmail: email,
        }),
      });
      setTeacher(data.teacher);
      setBlockedSlots(data.teacher?.blockedSlots || []);
      setBookings(data.bookings || bookings);
      const importedCount = data.importedExternalCount ?? data.importedBusyCount ?? 0;
      setSyncMessage(
        `2-way sync active with ${email}: imported ${importedCount} external blocks, pushed ${
          data.pushedBookingsCount || 0
        } bookings.`
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Google Calendar authorization failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSelectGoogleCalendar = async (calendarId: string) => {
    const cal = teacher?.googleCalendar?.availableCalendars?.find((c) => c.id === calendarId);
    const gToken = getGoogleWorkspaceToken();
    setSyncing(true);
    setSyncError('');
    try {
      const data = await safeFetchJson<{ teacher?: TeacherProfile }>('/api/teacher/google/select-calendar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: selectedTeacherId,
          calendarId,
          calendarName: cal?.summary || calendarId,
          googleAccessToken: gToken || undefined,
        }),
      });
      if (data.teacher) {
        setTeacher(data.teacher);
        setBlockedSlots(data.teacher.blockedSlots || []);
      }
      setSyncMessage(`Synced target calendar "${cal?.summary || calendarId}".`);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Calendar selection error.');
    } finally {
      setSyncing(false);
    }
  };

  const handleRunTwoWayGoogleSync = async () => {
    setSyncing(true);
    setSyncError('');
    setSyncMessage('');
    try {
      const gToken = getGoogleWorkspaceToken();
      const data = await safeFetchJson<{
        teacher?: TeacherProfile;
        bookings?: BookingRecord[];
        error?: string;
        importedExternalCount?: number;
        importedBusyCount?: number;
        pushedBookingsCount?: number;
        movedBookingsCount?: number;
      }>('/api/teacher/google/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: selectedTeacherId,
          googleAccessToken: gToken || undefined,
          googleEmail: googleEmail || calendarEmail,
        }),
      });
      if (data.teacher) {
        setTeacher(data.teacher);
        setBlockedSlots(data.teacher.blockedSlots || []);
      }
      if (data.bookings) setBookings(data.bookings);
      if (data.error) {
        setSyncError(data.error);
      } else {
        const importedCount = data.importedExternalCount ?? data.importedBusyCount ?? 0;
        setSyncMessage(
          `2-way sync finished: ${importedCount} busy blocks, ${
            data.pushedBookingsCount || 0
          } lessons pushed, ${data.movedBookingsCount || 0} updated from Google.`
        );
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Google Calendar sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setSyncing(true);
    setSyncError('');
    try {
      const data = await safeFetchJson<{ teacher?: TeacherProfile }>('/api/teacher/google/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ teacherId: selectedTeacherId }),
      });
      if (data.teacher) {
        setTeacher(data.teacher);
        setBlockedSlots(data.teacher.blockedSlots || []);
        setGoogleEmail(null);
        setSyncMessage('Google Calendar disconnected.');
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to disconnect Google Calendar.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSyncIcalFeed = async () => {
    if (!icalFeedUrl.trim()) {
      setSyncError('Paste your Google Calendar Secret address in iCal format (.ics) first.');
      return;
    }
    setSyncing(true);
    setSyncError('');
    setSyncMessage('');
    try {
      const data = await safeFetchJson<{ teacher: TeacherProfile; importedCount?: number }>('/api/teacher/ical-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: selectedTeacherId,
          icalFeedUrl: icalFeedUrl.trim(),
        }),
      });
      setTeacher(data.teacher);
      setBlockedSlots(data.teacher.blockedSlots || []);
      setSyncMessage(
        `iCal import complete: synced ${data.importedCount || 0} Google Calendar busy event(s) into blocked time.`
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not sync external iCal feed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleManageBooking = async (
    bookingId: string,
    action: 'cancel' | 'reschedule',
    newDate?: string,
    newStartTime?: string
  ) => {
    setBillingBusy(true);
    setBillingMessage('');
    try {
      await safeFetchJson(`/api/teacher/bookings/${encodeURIComponent(bookingId)}/manage`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action, newDate, newStartTime }),
      });
      setRescheduleTargetId(null);
      setBillingMessage(
        action === 'cancel'
          ? 'Lesson cancelled and 24-hour schedule updated.'
          : `Lesson rescheduled to ${newDate} at ${newStartTime} and synced.`
      );
      await loadDashboard(selectedTeacherId);
    } catch (err) {
      setBillingMessage(err instanceof Error ? err.message : 'Could not update appointment.');
    } finally {
      setBillingBusy(false);
    }
  };

  const handleSendTestReminder = async (
    booking: BookingRecord,
    kind?: 'student_48h_email' | 'teacher_12h_report' | 'student_1h_sms'
  ) => {
    try {
      const data = await safeFetchJson<{ reminderLogs?: ReminderLog[] }>('/api/teacher/test-reminder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ bookingId: booking.id, kind }),
      });
      setReminderLogs(data.reminderLogs || []);
      const gToken = getGoogleWorkspaceToken();
      if (!kind && gToken) {
        const studioUrl = `${window.location.origin}/#studio/${booking.roomId}`;
        await sendGmailMessage(
          gToken,
          calendarEmail || teacher?.calendarEmail || '',
          `Vocal Mastery Lesson Reminder: ${booking.studentDisplay} at ${booking.startTime}`,
          `<p>Reminder for your ${booking.serviceName} with ${booking.studentDisplay} on ${booking.date} at ${booking.startTime}.</p><p><a href="${studioUrl}">Enter Musician Video Studio</a></p>`
        );
        setSyncMessage(`Test reminder email sent via Gmail (${googleEmail}) to ${calendarEmail}.`);
      } else if (kind === 'teacher_12h_report') {
        setSyncMessage(`12-hour Student Practice & Questions Report sent for ${booking.studentDisplay}.`);
      } else if (kind === 'student_48h_email') {
        setSyncMessage(`48-hour Student Email reminder triggered for ${booking.studentDisplay}.`);
      } else if (kind === 'student_1h_sms') {
        setSyncMessage(`1-hour Student SMS reminder triggered for ${booking.studentDisplay}.`);
      } else {
        setSyncMessage('Test reminder logged.');
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to send test reminder.');
    }
  };

  const handlePushRemarkToStudent = async (roomId: string) => {
    const text = (remarkInputs[roomId] || '').trim();
    if (!text) return;
    try {
      const data = await safeFetchJson<{ archive: LessonArchive }>(
        `/api/studio/room/${encodeURIComponent(roomId)}/archive/remark`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text }),
        }
      );
      setLessonArchives((prev) =>
        prev.some((a) => a.roomId === roomId)
          ? prev.map((a) => (a.roomId === roomId ? data.archive : a))
          : [data.archive, ...prev]
      );
      setRemarkInputs((prev) => ({ ...prev, [roomId]: '' }));
      setRemarkSentRoom(roomId);
      setTimeout(() => setRemarkSentRoom(''), 3000);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to push remark.');
    }
  };

  const handleRunBillingCycle = async () => {
    setBillingBusy(true);
    setBillingMessage('');
    try {
      const data = await safeFetchJson<{ chargedCount?: number }>('/api/teacher/run-billing-cycle', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setBillingMessage(
        `24-hour billing sweep checked: ${data.chargedCount || 0} scheduled lesson(s) charged via Helcim.`
      );
      await loadDashboard(selectedTeacherId);
    } catch (err) {
      setBillingMessage(err instanceof Error ? err.message : 'Could not run billing check.');
    } finally {
      setBillingBusy(false);
    }
  };

  const handleChargeConsultNoShow = async (bookingId: string) => {
    setBillingBusy(true);
    setBillingMessage('');
    try {
      await safeFetchJson(`/api/teacher/bookings/${encodeURIComponent(bookingId)}/charge-consult-noshow`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      setBillingMessage('$5.00 consultation no-show fee charged to the student’s saved Helcim card.');
      await loadDashboard(selectedTeacherId);
    } catch (err) {
      setBillingMessage(err instanceof Error ? err.message : 'Could not charge $5.00 fee.');
    } finally {
      setBillingBusy(false);
    }
  };

  const handleSubmitToolboxFeedback = async (submissionId: string) => {
    const text = (feedbackDrafts[submissionId] || '').trim();
    if (!text) return;
    setFeedbackSavingId(submissionId);
    setFeedbackNotice('');
    try {
      const data = await safeFetchJson<{ submission?: ToolboxVideoSubmission }>(
        `/api/toolbox/submissions/${encodeURIComponent(submissionId)}/feedback`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ alizeFeedback: text }),
        }
      );
      if (data.submission) {
        setToolboxSubmissions((prev) =>
          prev.map((s) => (s.id === submissionId ? data.submission! : s))
        );
        setFeedbackNotice('24-hour critique feedback sent to student.');
        setTimeout(() => setFeedbackNotice(''), 4000);
      }
    } catch (err) {
      setFeedbackNotice(err instanceof Error ? err.message : 'Could not submit critique.');
    } finally {
      setFeedbackSavingId(null);
    }
  };

  const handleAddAssociate = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssocStatus('');
    try {
      const data = await safeFetchJson<{ teacher: TeacherProfile }>('/api/teacher/add-associate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(newAssoc),
      });
      setAssocStatus(`Added ${data.teacher.name} to Vocal Mastery faculty.`);
      setNewAssoc({
        name: '',
        email: '',
        phone: '',
        teachesInPerson: true,
        credentials: '',
        bio: '',
      });
      void loadDashboard(selectedTeacherId);
    } catch (err) {
      setAssocStatus(err instanceof Error ? err.message : 'Could not add teacher.');
    }
  };

  // Calendar Grid Computation (Week or Month)
  const calendarDays = useMemo(() => {
    const list: { iso: string; label: string; weekday: string; dayIndex: number; inMonth: boolean }[] = [];
    if (calendarView === 'week') {
      const start = new Date(calendarCursor);
      const day = start.getDay();
      start.setDate(start.getDate() - day);
      for (let i = 0; i < 7; i++) {
        const d = new Date(start.getTime() + i * 24 * 60 * 60 * 1000);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`;
        list.push({
          iso,
          label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
          weekday: DAY_NAMES[d.getDay()].slice(0, 3),
          dayIndex: d.getDay(),
          inMonth: true,
        });
      }
    } else {
      const year = calendarCursor.getFullYear();
      const month = calendarCursor.getMonth();
      const firstOfMonth = new Date(year, month, 1);
      const offset = firstOfMonth.getDay();
      const gridStart = new Date(year, month, 1 - offset);
      for (let i = 0; i < 35; i++) {
        const d = new Date(gridStart.getTime() + i * 24 * 60 * 60 * 1000);
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
          d.getDate()
        ).padStart(2, '0')}`;
        list.push({
          iso,
          label: String(d.getDate()),
          weekday: DAY_NAMES[d.getDay()].slice(0, 3),
          dayIndex: d.getDay(),
          inMonth: d.getMonth() === month,
        });
      }
    }
    return list;
  }, [calendarView, calendarCursor]);

  const icsFeedFullUrl = `${window.location.origin}/api/calendar/feed/${selectedTeacherId}.ics`;
  const gState = teacher?.googleCalendar;

  return (
    <div className="min-h-[calc(100vh-73px)] bg-black-brick py-10 text-white">
      <div className="mx-auto max-w-[1200px] px-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/15 mb-6">
          <div>
            <p className="text-xs font-bold text-[#E8B954]">
              Faculty Scheduler &amp; {isAdmin ? 'Master Studio Admin' : 'Teacher Workspace'} · {user.displayName}
            </p>
            <h1 className="font-display text-3xl font-extrabold text-white">
              {teacher?.name || 'Teacher Workspace'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {isAdmin && allTeachers.length > 1 && (
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="border border-white/20 bg-[#0E121A] px-3 py-2 text-xs font-bold text-white"
                aria-label="Switch teacher calendar"
              >
                {allTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    Managing: {t.name}
                  </option>
                ))}
              </select>
            )}
            {teacher && (
              <button
                type="button"
                onClick={() => setShowWizard(true)}
                className="border border-[#E8B954] bg-[#0E121A] px-3.5 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/15 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5" />
                {teacher.wizardCompleted === false ? 'Finish 8-Step Setup' : '8-Step Setup Wizard'}
              </button>
            )}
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

        {/* Unread Notifications Alert Strip */}
        {notifications.some((n) => !n.read) && (
          <div className="mb-6 border border-[#E8B954]/40 bg-[#0E121A] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#E8B954] shrink-0" />
              <span className="font-bold text-white">{notifications.find((n) => !n.read)?.title}:</span>
              <span className="text-[#DCD3C2]">{notifications.find((n) => !n.read)?.message}</span>
            </div>
            <span className="font-mono text-[#E8B954]">
              {notifications.filter((n) => !n.read).length} alert(s)
            </span>
          </div>
        )}

        <div className="flex flex-wrap gap-2 mb-8">
          <button
            type="button"
            onClick={() => setTab('schedule')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'schedule' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Clock className="w-4 h-4" />
            Calendar, Hours, Breaks &amp; Time Off
          </button>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'sync' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Calendar className="w-4 h-4" />
            Google Calendar 2-Way Sync &amp; Reminders
          </button>
          <button
            type="button"
            onClick={() => setTab('bookings')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'bookings' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Video className="w-4 h-4" />
            Booked Lessons &amp; Remarks ({bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('toolbox')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'toolbox' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Clock className="w-4 h-4" />
            Video Critiques ($15 · 24h) ({toolboxSubmissions.filter((s) => s.status === 'pending_review').length} pending)
          </button>
          <button
            type="button"
            onClick={() => setTab('scores')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'scores' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
            }`}
          >
            <Trophy className="w-4 h-4" />
            Student Game &amp; Pitch Scores
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setTab('hiring')}
                className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
                  tab === 'hiring' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
                }`}
              >
                <Users className="w-4 h-4" />
                Faculty &amp; Applicants ({applications.length})
              </button>
              <button
                type="button"
                onClick={() => setTab('admin')}
                className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
                  tab === 'admin' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-[#E8B954]/50 text-[#E8B954]'
                }`}
              >
                <ShieldCheck className="w-4 h-4" />
                Master Admin Console
              </button>
            </>
          )}
        </div>

        {tab === 'admin' && isAdmin && (
          <AdminConsole
            token={token}
            onSelectTeacherCalendar={(id) => {
              setSelectedTeacherId(id);
              setTab('schedule');
            }}
          />
        )}

        {tab === 'schedule' && (
          <div className="space-y-8">
            {/* Live Calendar Grid (Week / Month Toggle) */}
            <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white">
                    Live Teaching Calendar ({timeZone})
                  </h2>
                  <p className="text-xs text-[#B3A996]">
                    Confirmed lessons, recurring breaks, time off, and synced Google busy events.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarCursor(
                        (d) => new Date(d.getTime() - (calendarView === 'week' ? 7 : 30) * 24 * 60 * 60 * 1000)
                      )
                    }
                    className="border border-white/20 p-1.5 text-white hover:border-[#E8B954] cursor-pointer"
                    aria-label="Previous range"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarCursor(new Date())}
                    className="border border-white/20 px-3 py-1.5 font-bold text-[#F5E7C8] cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarCursor(
                        (d) => new Date(d.getTime() + (calendarView === 'week' ? 7 : 30) * 24 * 60 * 60 * 1000)
                      )
                    }
                    className="border border-white/20 p-1.5 text-white hover:border-[#E8B954] cursor-pointer"
                    aria-label="Next range"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarView('week')}
                    className={`px-3 py-1.5 font-bold border cursor-pointer ${
                      calendarView === 'week' ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]' : 'border-white/20 text-white'
                    }`}
                  >
                    Week View
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalendarView('month')}
                    className={`px-3 py-1.5 font-bold border cursor-pointer ${
                      calendarView === 'month' ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]' : 'border-white/20 text-white'
                    }`}
                  >
                    Month View
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
                {calendarDays.map((day) => {
                  const dayBookings = bookings.filter((b) => b.date === day.iso && b.status === 'confirmed');
                  const dayBlocks = blockedSlots.filter((b) => b.date === day.iso);
                  const dayOff = timeOff.filter((o) => day.iso >= o.startDate && day.iso <= o.endDate);
                  return (
                    <div
                      key={day.iso}
                      className={`border p-2.5 min-h-[110px] space-y-1.5 text-[11px] ${
                        day.inMonth ? 'border-white/15 bg-[#06080D]' : 'border-white/5 bg-[#06080D]/40 opacity-50'
                      }`}
                    >
                      <div className="flex items-center justify-between font-mono border-b border-white/10 pb-1">
                        <span className="text-[#B3A996]">{day.weekday}</span>
                        <span className="font-bold text-white">{day.label}</span>
                      </div>
                      {dayOff.map((o) => (
                        <div key={o.id} className="bg-[#7F1D1D]/40 border border-[#FCA5A5]/40 px-1.5 py-1 text-[#FCA5A5] truncate">
                          Time Off: {o.title}
                        </div>
                      ))}
                      {dayBookings.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setTab('bookings')}
                          className="w-full text-left bg-[#E8B954]/15 border border-[#E8B954]/50 px-1.5 py-1 text-white hover:bg-[#E8B954]/25 cursor-pointer"
                        >
                          <p className="font-mono font-bold text-[#E8B954]">{b.startTime}</p>
                          <p className="truncate">{b.studentDisplay}</p>
                        </button>
                      ))}
                      {dayBlocks.map((bl) => (
                        <div key={bl.id} className="bg-white/5 border border-white/15 px-1.5 py-0.5 text-[#B3A996] truncate">
                          {bl.startTime} · {bl.reason}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              {/* Multi-Period Working Hours & Timezone */}
              <div className="lg:col-span-7 bg-[#0E121A] border border-white/15 p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Weekly Working Hours &amp; Split Shifts
                    </h2>
                    <p className="text-xs text-[#B3A996]">
                      Configure multiple open windows per day and your DST-aware local timezone.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveSchedule()}
                    className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] hover:bg-[#F7D986] cursor-pointer shrink-0"
                  >
                    Save Schedule
                  </button>
                </div>

                {saveMessage && (
                  <p className="text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-2.5">
                    {saveMessage}
                  </p>
                )}

                <div className="border border-white/12 bg-[#06080D] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <label className="font-bold text-[#F5E7C8]">Calendar Timezone (DST-Aware)</label>
                  <select
                    value={timeZone}
                    onChange={(e) => setTimeZone(e.target.value)}
                    className="border border-white/20 bg-[#0E121A] px-3 py-1.5 font-mono text-white"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="divide-y divide-white/12 border-y border-white/12">
                  {weeklyHours.map((day, idx) => {
                    const periods = normalizePeriods(day);
                    return (
                      <div key={day.dayIndex} className="py-3 space-y-2 text-sm">
                        <div className="flex items-center justify-between gap-3">
                          <label className="flex items-center gap-2.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={day.enabled}
                              onChange={(e) => {
                                const next = [...weeklyHours];
                                next[idx] = { ...day, enabled: e.target.checked };
                                setWeeklyHours(next);
                              }}
                            />
                            <span className={day.enabled ? 'font-bold text-white' : 'text-[#8B806C]'}>
                              {day.dayName}
                            </span>
                          </label>
                          {day.enabled ? (
                            <button
                              type="button"
                              onClick={() => addWorkingPeriod(idx)}
                              className="text-xs font-bold text-[#E8B954] hover:underline inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Split Shift
                            </button>
                          ) : (
                            <span className="text-xs text-[#8B806C]">Unavailable</span>
                          )}
                        </div>

                        {day.enabled && (
                          <div className="pl-6 space-y-2">
                            {periods.map((p, pIdx) => (
                              <div key={p.id || pIdx} className="flex flex-wrap items-center gap-2 font-mono text-xs">
                                <input
                                  type="time"
                                  value={p.startTime}
                                  onChange={(e) => updatePeriod(idx, pIdx, 'startTime', e.target.value)}
                                  className="border border-white/20 bg-[#06080D] px-2 py-1 text-white"
                                />
                                <span className="text-[#B3A996]">to</span>
                                <input
                                  type="time"
                                  value={p.endTime}
                                  onChange={(e) => updatePeriod(idx, pIdx, 'endTime', e.target.value)}
                                  className="border border-white/20 bg-[#06080D] px-2 py-1 text-white"
                                />
                                {periods.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() => removePeriod(idx, pIdx)}
                                    className="p-1 text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: Breaks, Time Off & Manual Blocks */}
              <div className="lg:col-span-5 space-y-6">
                {/* Recurring & One-off Breaks */}
                <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
                  <h2 className="font-display text-xl font-extrabold text-white">Breaks (Recurring or One-Off)</h2>
                  <div className="space-y-2 border border-white/12 bg-[#06080D] p-3.5 text-xs">
                    <input
                      value={newBreak.title}
                      onChange={(e) => setNewBreak((p) => ({ ...p, title: e.target.value }))}
                      placeholder="Lunch / Vocal Rest"
                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={newBreak.isRecurring ? 'weekly' : 'date'}
                        onChange={(e) => setNewBreak((p) => ({ ...p, isRecurring: e.target.value === 'weekly' }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 text-white"
                      >
                        <option value="weekly">Weekly Recurring</option>
                        <option value="date">Specific Date</option>
                      </select>
                      {newBreak.isRecurring ? (
                        <select
                          value={newBreak.dayIndex}
                          onChange={(e) => setNewBreak((p) => ({ ...p, dayIndex: Number(e.target.value) }))}
                          className="border border-white/20 bg-[#0E121A] px-2 py-1.5 text-white"
                        >
                          {DAY_NAMES.map((dn, idx) => (
                            <option key={dn} value={idx}>
                              {dn}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="date"
                          value={newBreak.date}
                          onChange={(e) => setNewBreak((p) => ({ ...p, date: e.target.value }))}
                          className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                        />
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="time"
                        value={newBreak.startTime}
                        onChange={(e) => setNewBreak((p) => ({ ...p, startTime: e.target.value }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                      />
                      <input
                        type="time"
                        value={newBreak.endTime}
                        onChange={(e) => setNewBreak((p) => ({ ...p, endTime: e.target.value }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={handleAddBreak}
                      className="w-full bg-white text-[#06080D] py-1.5 font-bold hover:bg-[#F5E7C8] cursor-pointer"
                    >
                      + Add Break (Click Save Schedule)
                    </button>
                  </div>
                  <div className="divide-y divide-white/10 max-h-36 overflow-y-auto text-xs">
                    {breaks.map((b) => (
                      <div key={b.id} className="py-2 flex items-center justify-between">
                        <span>
                          <strong className="text-white">{b.title}</strong> ·{' '}
                          <span className="font-mono text-[#F5E7C8]">
                            {b.isRecurring && typeof b.dayIndex === 'number'
                              ? DAY_NAMES[b.dayIndex].slice(0, 3)
                              : b.date}{' '}
                            {b.startTime}–{b.endTime}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setBreaks((prev) => prev.filter((x) => x.id !== b.id))}
                          className="text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Vacations & Time Off */}
                <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
                  <h2 className="font-display text-xl font-extrabold text-white">Vacations &amp; Time Off</h2>
                  <div className="space-y-2 border border-white/12 bg-[#06080D] p-3.5 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={newTimeOff.startDate}
                        onChange={(e) => setNewTimeOff((p) => ({ ...p, startDate: e.target.value }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                      />
                      <input
                        type="date"
                        value={newTimeOff.endDate}
                        onChange={(e) => setNewTimeOff((p) => ({ ...p, endDate: e.target.value }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                      />
                    </div>
                    <input
                      value={newTimeOff.title}
                      onChange={(e) => setNewTimeOff((p) => ({ ...p, title: e.target.value }))}
                      placeholder="Performance / Holiday / Vacation"
                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                    />
                    <button
                      type="button"
                      onClick={handleAddTimeOff}
                      className="w-full bg-white text-[#06080D] py-1.5 font-bold hover:bg-[#F5E7C8] cursor-pointer"
                    >
                      + Add Time Off (Click Save Schedule)
                    </button>
                  </div>
                  <div className="divide-y divide-white/10 max-h-36 overflow-y-auto text-xs">
                    {timeOff.map((o) => (
                      <div key={o.id} className="py-2 flex items-center justify-between">
                        <span>
                          <strong className="text-white">{o.title}</strong> ·{' '}
                          <span className="font-mono text-[#F5E7C8]">
                            {o.startDate} → {o.endDate}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setTimeOff((prev) => prev.filter((x) => x.id !== o.id))}
                          className="text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Specific One-Off Blocked Time */}
                <div className="bg-[#0E121A] border border-white/15 p-6 space-y-4">
                  <h2 className="font-display text-xl font-extrabold text-white">One-Off &amp; Synced Calendar Blocks</h2>
                  <div className="space-y-2 border border-white/12 bg-[#06080D] p-3.5 text-xs">
                    <input
                      type="date"
                      value={newBlock.date}
                      onChange={(e) => setNewBlock((p) => ({ ...p, date: e.target.value }))}
                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="time"
                        value={newBlock.startTime}
                        onChange={(e) => setNewBlock((p) => ({ ...p, startTime: e.target.value }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                      />
                      <input
                        type="time"
                        value={newBlock.endTime}
                        onChange={(e) => setNewBlock((p) => ({ ...p, endTime: e.target.value }))}
                        className="border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                      />
                    </div>
                    <input
                      value={newBlock.reason}
                      onChange={(e) => setNewBlock((p) => ({ ...p, reason: e.target.value }))}
                      placeholder="Rehearsal / Unavailable"
                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                    />
                    <button
                      type="button"
                      onClick={handleAddBlock}
                      className="w-full border border-[#E8B954] text-[#E8B954] py-1.5 font-bold hover:bg-[#E8B954]/15 cursor-pointer"
                    >
                      + Block Slot (Click Save Schedule)
                    </button>
                  </div>
                  <div className="divide-y divide-white/12 max-h-40 overflow-y-auto text-xs">
                    {blockedSlots.map((blk) => (
                      <div key={blk.id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-mono text-[#F5E7C8]">
                            {blk.date} · {blk.startTime}–{blk.endTime}
                          </p>
                          <p className="text-[#B3A996]">
                            {blk.reason} ({blk.source.replace('_', ' ')})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setBlockedSlots((prev) => prev.filter((x) => x.id !== blk.id))}
                          className="text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === 'sync' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-6 bg-[#0E121A] border border-white/15 p-6 space-y-5">
              <div>
                <p className="text-xs font-bold text-[#E8B954]">Genuine 2-Way Google Calendar Sync</p>
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Google Calendar OAuth &amp; Calendar Selector
                </h2>
                <p className="text-xs text-[#B3A996] mt-1">
                  Uses incremental Google Calendar v3 sync tokens to import busy blocks, push new lessons, and reflect
                  moved/cancelled events back into your studio schedule.
                </p>
              </div>

              {(syncError || gState?.syncStatus === 'error' || gState?.syncStatus === 'expired') && (
                <div className="border border-[#FCA5A5]/50 bg-[#7F1D1D]/30 p-3.5 text-xs text-[#FCA5A5] space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Google Calendar Sync Needs Attention</p>
                      <p>{syncError || gState?.lastError || 'Authorization token missing or expired.'}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleConnectGoogleOAuth(calendarEmail)}
                    className="bg-[#FCA5A5] text-[#06080D] px-3 py-1 font-extrabold cursor-pointer"
                  >
                    Reauthorize Google Calendar
                  </button>
                </div>
              )}

              <div className="border border-white/15 bg-[#06080D] p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#B3A996]">Sync Status</span>
                  <span
                    className={`font-mono font-bold ${
                      gState?.syncStatus === 'active'
                        ? 'text-[#4ADE80]'
                        : gState?.syncStatus === 'error' || gState?.syncStatus === 'expired'
                        ? 'text-[#FCA5A5]'
                        : 'text-[#F5E7C8]'
                    }`}
                  >
                    {gState?.syncStatus || 'not_connected'}
                    {gState?.hasServerRefreshToken ? ' (Auto-Refresh Active)' : ''}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#B3A996]">Connected Google Account</span>
                  <span className="font-mono font-bold text-[#F5E7C8]">
                    {gState?.email || googleEmail || 'Not connected'}
                  </span>
                </div>
                {gState?.lastSyncAt && (
                  <div className="flex items-center justify-between">
                    <span className="text-[#B3A996]">Last Successful Sync</span>
                    <span className="font-mono text-[#DCD3C2]">{new Date(gState.lastSyncAt).toLocaleString()}</span>
                  </div>
                )}

                {gState?.availableCalendars && gState.availableCalendars.length > 0 && (
                  <div>
                    <label className="block text-[#DCD3C2] font-bold mb-1">Active Google Calendar</label>
                    <select
                      value={gState.calendarId || 'primary'}
                      onChange={(e) => void handleSelectGoogleCalendar(e.target.value)}
                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-2 text-white"
                    >
                      {gState.availableCalendars.map((cal) => (
                        <option key={cal.id} value={cal.id}>
                          {cal.summary} {cal.primary ? '(Primary)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleConnectGoogleOAuth(calendarEmail)}
                    className="bg-[#E8B954] px-4 py-2 font-extrabold text-[#06080D] hover:bg-[#F7D986] cursor-pointer"
                  >
                    {gState?.connected || googleEmail ? 'Reconnect My Google Calendar' : 'Connect My Google Calendar'}
                  </button>
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleRunTwoWayGoogleSync()}
                    className="border border-white/25 bg-[#0E121A] px-4 py-2 font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    Sync Now
                  </button>
                  {gState?.connected && (
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => void handleDisconnectGoogle()}
                      className="border border-[#FCA5A5]/50 px-3 py-2 font-bold text-[#FCA5A5] cursor-pointer"
                    >
                      Disconnect
                    </button>
                  )}
                </div>
                {syncMessage && <p className="text-xs text-[#86EFAC]">{syncMessage}</p>}
              </div>

              <div className="border border-white/12 bg-[#06080D]/90 p-3.5 text-[11px] space-y-1.5 text-[#DCD3C2]">
                <p className="font-bold text-[#E8B954]">Google OAuth Configuration Diagnostics</p>
                <p>
                  Mode:{' '}
                  <span className="font-mono text-white">
                    {oauthServerConfigured
                      ? 'Server Code-Exchange OAuth (Offline Refresh Enabled)'
                      : 'Client Firebase Popup OAuth (GOOGLE_OAUTH_CLIENT_ID/SECRET not set on server)'}
                  </span>
                </p>
                <p>
                  Project ID: <span className="font-mono text-white">gen-lang-client-0919892193</span>
                </p>
                <p className="break-all">
                  Firebase Redirect URI:{' '}
                  <span className="font-mono text-white">
                    https://gen-lang-client-0919892193.firebaseapp.com/__/auth/handler
                  </span>
                </p>
                <p className="text-[#B3A996]">
                  If Google shows &ldquo;Access blocked: has not completed verification&rdquo;, add{' '}
                  <span className="font-mono text-white">AlizeSoprano@gmail.com</span> under Google Cloud Console →
                  OAuth consent screen → Test users (or complete app verification) and ensure Google Calendar API is
                  enabled.
                </p>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-[#DCD3C2] mb-1">Reminder &amp; Calendar Email</label>
                  <input
                    type="email"
                    value={calendarEmail}
                    onChange={(e) => setCalendarEmail(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#DCD3C2] mb-1">Teacher Cell Phone</label>
                  <input
                    value={teacherPhone}
                    onChange={(e) => setTeacherPhone(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#DCD3C2] mb-1">Outbound Studio iCal Feed URL</label>
                  <input
                    readOnly
                    value={icsFeedFullUrl}
                    className="w-full border border-white/12 bg-[#06080D] px-3 py-2 font-mono text-[11px] text-[#B3A996]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#DCD3C2] mb-1">
                    Backup: Google Calendar Secret iCal URL (.ics)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      value={icalFeedUrl}
                      onChange={(e) => setIcalFeedUrl(e.target.value)}
                      className="flex-1 border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-xs text-white"
                      placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                    />
                    <button
                      type="button"
                      disabled={syncing}
                      onClick={() => void handleSyncIcalFeed()}
                      className="border border-[#E8B954] bg-[#E8B954]/15 px-3 py-2 text-xs font-bold text-[#E8B954] shrink-0 cursor-pointer"
                    >
                      Sync iCal
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  className="bg-white px-4 py-2 text-xs font-bold text-[#06080D] hover:bg-[#F5E7C8] cursor-pointer"
                >
                  Save Calendar Settings
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 bg-[#0E121A] border border-white/15 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white">
                    Automated Lesson Reminders &amp; Reports
                  </h2>
                  <p className="text-xs text-[#B3A996]">
                    Student 48h Email · Teacher 12h Practice Report · Teacher 24h/1h/10m Alerts · Student 1h SMS Text.
                  </p>
                </div>
                <Bell className="w-4 h-4 text-[#E8B954]" />
              </div>

              {bookings[0] && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0], 'student_48h_email')}
                    className="border border-[#E8B954] px-3 py-1.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/10 cursor-pointer"
                  >
                    Test 48h Student Email
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0], 'teacher_12h_report')}
                    className="border border-[#F5E7C8] px-3 py-1.5 text-xs font-bold text-[#F5E7C8] hover:bg-white/10 cursor-pointer"
                  >
                    Send 12h Practice Report Now
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0], 'student_1h_sms')}
                    className="border border-[#E8B954]/60 px-3 py-1.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/10 cursor-pointer"
                  >
                    Test 1h Student SMS
                  </button>
                </div>
              )}

              <div className="divide-y divide-white/12 border-y border-white/12 max-h-80 overflow-y-auto">
                {reminderLogs.length === 0 ? (
                  <p className="py-6 text-xs text-[#B3A996]">No reminders dispatched yet.</p>
                ) : (
                  reminderLogs.map((rem) => (
                    <div key={rem.id} className="py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between font-bold text-white gap-2">
                        <span>
                          {rem.windowLabel} → {rem.recipientContact || rem.teacherEmail}
                        </span>
                        <span className="font-mono text-[#B3A996] shrink-0">
                          {new Date(rem.sentAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-[#B3A996]">
                        {rem.studentDisplay} · {rem.lessonDateTime} · via {rem.channel}
                      </p>
                      {rem.messagePreview && (
                        <p className="text-[11px] text-[#F5E7C8] bg-[#06080D] border border-white/10 p-2">
                          {rem.messagePreview}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'bookings' && (
          <div className="bg-[#0E121A] border border-white/15 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Scheduled Studio Lessons, Exact 24h Billing &amp; Remarks
                </h2>
                <p className="text-xs text-[#B3A996]">
                  Each recurring lesson is billed individually in Helcim exactly 24 hours before that appointment starts.
                </p>
              </div>
              <button
                type="button"
                disabled={billingBusy}
                onClick={() => void handleRunBillingCycle()}
                className="border border-[#E8B954] bg-[#E8B954]/15 px-4 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/25 shrink-0 cursor-pointer"
              >
                {billingBusy ? 'Checking Due Charges...' : 'Run Exact 24h Billing Check'}
              </button>
            </div>
            {billingMessage && (
              <p className="mb-4 text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-2.5">
                {billingMessage}
              </p>
            )}
            {bookings.length === 0 ? (
              <p className="text-sm text-[#B3A996]">No lessons scheduled for this faculty calendar yet.</p>
            ) : (
              <div className="divide-y divide-white/12 border-y border-white/12">
                {bookings.map((bk) => {
                  const arch = lessonArchives.find((a) => a.roomId === bk.roomId);
                  const sched = paymentSchedules.find((s) => s.bookingId === bk.id);
                  const isConsult = bk.serviceId === 'consult-15';
                  const paymentLabel =
                    bk.paymentStatus === 'complimentary'
                      ? 'Complimentary'
                      : bk.paymentStatus === 'fee_charged_5'
                      ? '$5.00 No-Show / <24h Fee Charged'
                      : bk.paymentStatus === 'card_on_file_scheduled'
                      ? isConsult
                        ? 'Card Verified on File ($0 to attend · $5 no-show)'
                        : sched
                        ? `$${bk.amountUsd} Scheduled 24h Prior (${new Date(sched.scheduledChargeAt).toLocaleString()})`
                        : `$${bk.amountUsd} Scheduled 24h Prior`
                      : bk.paymentStatus === 'charged_24h'
                      ? `$${bk.amountUsd} Auto-Charged at 24h Mark`
                      : bk.paymentStatus === 'cancelled_free'
                      ? 'Cancelled (>24h free)'
                      : bk.paymentStatus === 'charge_failed'
                      ? `$${bk.amountUsd} Charge Failed (${sched?.lastError || 'Check Card'})`
                      : bk.paymentStatus === 'refunded'
                      ? `$${bk.amountUsd} Refunded`
                      : `$${bk.amountUsd} Paid Upfront`;

                  const bookingTypeText =
                    bk.bookingType === 'recurring_weekly'
                      ? 'Weekly Recurring'
                      : bk.bookingType === 'pack_5'
                      ? '5-Lesson Pack'
                      : 'À La Carte';

                  return (
                    <div key={bk.id} className="py-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <p className="text-xs font-mono text-[#F5E7C8] tabular-nums">
                            {bk.confirmationNumber ? `${bk.confirmationNumber} · ` : ''}
                            {bk.date} · {bk.startTime}–{bk.endTime} · {bk.format} · {bookingTypeText} · {paymentLabel}
                          </p>
                          <h3
                            className={`font-display text-xl font-bold ${
                              bk.status === 'cancelled' || bk.status === 'no_show'
                                ? 'text-[#8B806C] line-through'
                                : 'text-white'
                            }`}
                          >
                            {bk.serviceName} — {bk.studentName}
                          </h3>
                          <p className="text-xs text-[#B3A996]">
                            {bk.studentEmail}
                            {bk.studentPhone ? ` · ${bk.studentPhone}` : ''}
                            {bk.googleEventId ? ' · Synced to Google Calendar' : ''}
                            {arch ? ` · ${arch.teacherRemarks.length} remarks · ${arch.whiteboards.length} whiteboards` : ''}
                          </p>
                          {arch?.recordingUrl && isSafeExternalHttpsUrl(arch.recordingUrl) && (
                            <a
                              href={arch.recordingUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="mt-1 inline-flex items-center gap-1.5 text-xs font-bold text-[#E8B954] underline underline-offset-2"
                            >
                              <Video className="w-3.5 h-3.5" />
                              Open {getVideoProviderLabel(arch.recordingProvider)} Lesson Video Link
                            </a>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {bk.status === 'confirmed' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setRescheduleTargetId(bk.id);
                                  setRescheduleNewDate(bk.date);
                                  setRescheduleNewTime(bk.startTime);
                                }}
                                className="border border-white/25 px-3 py-2 text-xs font-bold text-[#E8B954] cursor-pointer"
                              >
                                Reschedule
                              </button>
                              <button
                                type="button"
                                disabled={billingBusy}
                                onClick={() => void handleManageBooking(bk.id, 'cancel')}
                                className="border border-[#FCA5A5]/50 px-3 py-2 text-xs font-bold text-[#FCA5A5] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                Cancel
                              </button>
                            </>
                          )}
                          {isConsult && bk.status === 'confirmed' && bk.paymentStatus !== 'fee_charged_5' && (
                            <button
                              type="button"
                              disabled={billingBusy}
                              onClick={() => void handleChargeConsultNoShow(bk.id)}
                              className="border border-[#FCA5A5]/60 px-3 py-2 text-xs font-bold text-[#FCA5A5] cursor-pointer"
                            >
                              Charge $5 No-Show Fee
                            </button>
                          )}
                          {arch && (
                            <button
                              type="button"
                              onClick={() => downloadLessonNotesPackage(arch)}
                              className="border border-[#F5E7C8]/50 px-3 py-2 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Notes &amp; Boards
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleSendTestReminder(bk, 'teacher_12h_report')}
                            className="border border-[#F5E7C8]/50 px-3 py-2 text-xs text-[#F5E7C8] hover:border-[#E8B954] cursor-pointer"
                          >
                            12h Report
                          </button>
                          <button
                            type="button"
                            onClick={() => onEnterStudioRoom(bk.roomId)}
                            className="bg-[#E8B954] px-4 py-2 text-xs font-bold text-[#06080D] hover:bg-[#F7D986] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Video className="w-3.5 h-3.5" />
                            Video Studio
                          </button>
                        </div>
                      </div>

                      {rescheduleTargetId === bk.id && (
                        <div className="flex flex-wrap items-center gap-2 border border-[#E8B954]/40 bg-[#06080D] p-3 text-xs">
                          <input
                            type="date"
                            value={rescheduleNewDate}
                            onChange={(e) => setRescheduleNewDate(e.target.value)}
                            className="border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                          />
                          <input
                            type="time"
                            value={rescheduleNewTime}
                            onChange={(e) => setRescheduleNewTime(e.target.value)}
                            className="border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                          />
                          <button
                            type="button"
                            disabled={billingBusy}
                            onClick={() => void handleManageBooking(bk.id, 'reschedule', rescheduleNewDate, rescheduleNewTime)}
                            className="bg-[#E8B954] text-[#06080D] px-3 py-1.5 font-bold cursor-pointer"
                          >
                            Confirm Move
                          </button>
                          <button
                            type="button"
                            onClick={() => setRescheduleTargetId(null)}
                            className="border border-white/20 px-3 py-1.5 text-[#DCD3C2] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {(() => {
                        const studentLogs = practiceLogs.filter(
                          (p) =>
                            (bk.studentId && p.studentId === bk.studentId) ||
                            p.studentEmail.toLowerCase() === bk.studentEmail.toLowerCase()
                        );
                        if (studentLogs.length === 0) return null;
                        const totalMins = studentLogs.reduce((s, x) => s + x.minutesPracticed, 0);
                        const questions = studentLogs.filter((x) => Boolean(x.questionsForTeacher));
                        return (
                          <div className="border border-[#E8B954]/35 bg-[#06080D] p-3 text-xs space-y-1.5">
                            <p className="font-bold text-[#E8B954] font-mono tabular-nums">
                              Student Practice Log ({totalMins} total min across {studentLogs.length} session(s) — auto-emailed 12h pre-lesson):
                            </p>
                            {questions.map((q) => (
                              <p key={q.id} className="text-[#EDE5D5]">
                                <strong className="text-[#F5E7C8]">Question ({q.source === 'sms' ? 'SMS' : 'Portal'}):</strong>{' '}
                                {q.questionsForTeacher}
                              </p>
                            ))}
                          </div>
                        );
                      })()}

                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          value={remarkInputs[bk.roomId] || ''}
                          onChange={(e) =>
                            setRemarkInputs((prev) => ({ ...prev, [bk.roomId]: e.target.value }))
                          }
                          placeholder="Add a Teacher Remark (auto-populates into this student's Lesson Notes)..."
                          className="flex-1 bg-[#06080D] border border-white/15 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#E8B954]"
                        />
                        <button
                          type="button"
                          onClick={() => void handlePushRemarkToStudent(bk.roomId)}
                          className="border border-[#E8B954] bg-[#E8B954]/15 px-3 py-1.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/25 shrink-0 cursor-pointer"
                        >
                          {remarkSentRoom === bk.roomId ? 'Sent to Student Notes ✓' : 'Send Remark to Notes'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'toolbox' && (
          <div className="bg-[#0E121A] border border-white/15 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/12 pb-4">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Video Critiques &amp; Asynchronous Vocal Studies
                </h2>
                <p className="text-xs text-[#B3A996]">
                  Review Asynchronous Vocal Studies Course submissions ($50 · 48h turnaround) and Vocal Toolbox performance clips ($15 · 24h turnaround).
                </p>
              </div>
              {feedbackNotice && <p className="text-xs font-bold text-[#86EFAC]">{feedbackNotice}</p>}
            </div>

            {toolboxSubmissions.length === 0 ? (
              <p className="text-sm text-[#B3A996]">No video feedback submissions yet.</p>
            ) : (
              <div className="divide-y divide-white/12 border-y border-white/12">
                {toolboxSubmissions.map((sub) => {
                  const rawUrl = sub.videoUrl || '';
                  const isExternal = isSafeExternalHttpsUrl(rawUrl);
                  const paidAmt = typeof sub.amountUsd === 'number' ? sub.amountUsd : 15;
                  const turnaround = sub.turnaroundHours || (sub.isAsyncCourse ? 48 : 24);

                  return (
                    <article key={sub.id} className="py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                      <div className="lg:col-span-5">
                        {isExternal ? (
                          <a
                            href={rawUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 border border-[#E8B954] px-4 py-2.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/10"
                          >
                            <Video className="w-4 h-4" />
                            Watch {getVideoProviderLabel(sub.videoProvider)} Video Link
                          </a>
                        ) : (
                          <p className="text-xs text-[#B3A996] border border-white/12 bg-[#06080D] p-3">
                            Legacy direct video hosting has been retired. New submissions use YouTube, Vimeo, or Google Drive links.
                          </p>
                        )}
                        {sub.isAsyncCourse && (
                          <p className="mt-2 text-[11px] font-bold text-[#E8B954]">
                            Asynchronous Vocal Studies Course · Up to 10 min · {turnaround}h Turnaround
                          </p>
                        )}
                      </div>

                      <div className="lg:col-span-7 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-[#F5E7C8]">
                            {sub.studentName} ({sub.studentEmail}) · ${paidAmt.toFixed(2)} Paid ({sub.helcimTransactionId || 'pending'})
                          </span>
                          <span className={`font-bold ${sub.status === 'reviewed' ? 'text-[#4ADE80]' : 'text-[#E8B954]'}`}>
                            {sub.status === 'reviewed'
                              ? `Reviewed ${sub.reviewedAt ? new Date(sub.reviewedAt).toLocaleString() : ''}`
                              : `Due by ${new Date(sub.dueBy).toLocaleString()}`}
                          </span>
                        </div>
                        <h3 className="font-display text-xl font-bold text-white">
                          {sub.repertoireOrFocus} — <span className="text-[#F5E7C8]">{sub.exerciseTitle}</span>
                        </h3>
                        {sub.studentNotes && (
                          <p className="text-xs text-[#DCD3C2] bg-[#06080D] border border-white/10 p-3">
                            Student Notes: &ldquo;{sub.studentNotes}&rdquo;
                          </p>
                        )}
                        <textarea
                          rows={4}
                          value={feedbackDrafts[sub.id] ?? sub.alizeFeedback ?? ''}
                          onChange={(e) => setFeedbackDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))}
                          placeholder="Write thorough part-by-part technique, Body Mapping, vowel, and acting feedback for this singer..."
                          className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white focus:border-[#E8B954] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={feedbackSavingId === sub.id}
                          onClick={() => void handleSubmitToolboxFeedback(sub.id)}
                          className="bg-[#E8B954] hover:bg-[#F7D986] px-5 py-2 text-xs font-extrabold text-[#06080D] disabled:opacity-50 cursor-pointer"
                        >
                          {feedbackSavingId === sub.id
                            ? 'Sending Critique...'
                            : sub.status === 'reviewed'
                            ? 'Update Critique Feedback'
                            : `Send ${turnaround}h Feedback to Student`}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'scores' && (
          <div className="space-y-6">
            <div className="bg-[#0E121A] border border-white/15 p-6">
              <div className="mb-4">
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Student Ear Training, Vocal Exercises &amp; &ldquo;Simon Sings&rdquo;™ Progress
                </h2>
                <p className="text-xs text-[#B3A996]">Live student high scores visible to Alize, Alan, and all studio faculty.</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/12 text-[#B3A996]">
                      <th className="py-2.5 pr-4">Student</th>
                      <th className="py-2.5 pr-4">Achievement Level</th>
                      <th className="py-2.5 pr-4 text-right">Stars</th>
                      <th className="py-2.5 pr-4 text-right">Ear A</th>
                      <th className="py-2.5 pr-4 text-right">Ear B</th>
                      <th className="py-2.5 pr-4 text-right">Ear C</th>
                      <th className="py-2.5 pr-4 text-right">Vocal Best</th>
                      <th className="py-2.5 pr-4 text-right">Simon Sings™</th>
                      <th className="py-2.5 text-right">Scales &amp; Arps</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {studentScores.map((s) => (
                      <tr key={s.userId}>
                        <td className="py-3 pr-4 font-bold text-white">{s.displayName}</td>
                        <td className="py-3 pr-4 text-[#B3A996]">
                          Lv.{s.level} · {s.levelTitle}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono font-bold text-[#E8B954] tabular-nums">{s.stars} ★</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{s.earPartAHighScore ?? 0}%</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{s.earPartBHighScore ?? 0}%</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{s.earPartCHighScore ?? 0}%</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums">{s.vocalHighScore ?? 0}%</td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums text-[#F5E7C8]">
                          {s.simonSingsHighScore ?? 0}% ({s.simonSingsBestLength ?? 0}/10)
                        </td>
                        <td className="py-3 text-right font-mono tabular-nums">
                          {s.scalesCompleted} scales / {s.arpeggiosCompleted} arps
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="bg-[#0E121A] border border-white/15 p-6">
              <div className="mb-4">
                <h3 className="font-display text-xl font-extrabold text-white">
                  Recent Student Results Shared With You
                </h3>
                <p className="text-xs text-[#B3A996]">
                  Students automatically share completed Ear Training, Vocal Exercise, and &ldquo;Simon Sings&rdquo;™ scores with the last teacher they completed 3 or more lessons with.
                </p>
              </div>
              {sharedGameResults.length === 0 ? (
                <p className="text-sm text-[#B3A996]">No shared student game results yet.</p>
              ) : (
                <div className="space-y-2">
                  {sharedGameResults.map((r) => (
                    <div
                      key={r.id}
                      className="bg-[#06080D] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <strong className="text-white mr-2">{r.studentDisplay}</strong>
                        <span className="text-[#E8B954]">{r.promptLabel}</span>
                        <span className="text-[#B3A996] ml-2">
                          · {r.voiceRange === 'changed' ? 'Adult Male / Changed' : 'Female / Youth Treble'} · {r.direction}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono">
                        <span className="font-bold text-white">
                          {r.scorePercent}% ({r.grade})
                        </span>
                        <span className="text-[#B3A996]">{new Date(r.createdAt).toLocaleString()}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'hiring' && isAdmin && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <form onSubmit={handleAddAssociate} className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#E8B954]" />
                <h2 className="font-display text-2xl font-extrabold text-white">Add New Associate Voice Teacher</h2>
              </div>
              <p className="text-xs text-[#B3A996]">
                Give new Associate Voice Teachers their own booking calendar, Google sync, and student score access.
              </p>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Teacher Full Name</label>
                <input
                  required
                  value={newAssoc.name}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, name: e.target.value }))}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                  placeholder="Elena Vance"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Calendar / Login Email</label>
                <input
                  required
                  type="email"
                  value={newAssoc.email}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, email: e.target.value }))}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                  placeholder="elena@vocalmasteryvoicestudio.com"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                  Teacher Cell Phone (students text this number for in-person address)
                </label>
                <input
                  value={newAssoc.phone}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-sm text-white"
                  placeholder="(215) 555-0192"
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-[#DCD3C2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newAssoc.teachesInPerson}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, teachesInPerson: e.target.checked }))}
                  className="mt-0.5"
                />
                <span>Teaches in-person lessons</span>
              </label>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Credentials</label>
                <input
                  value={newAssoc.credentials}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, credentials: e.target.value }))}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                  placeholder="M.M. Vocal Pedagogy, Temple University"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Short Bio</label>
                <textarea
                  rows={3}
                  value={newAssoc.bio}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, bio: e.target.value }))}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                />
              </div>
              {assocStatus && (
                <p className="text-xs text-[#86EFAC] flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  {assocStatus}
                </p>
              )}
              <button
                type="submit"
                className="w-full bg-[#E8B954] py-2.5 text-sm font-bold text-[#06080D] hover:bg-[#F7D986] cursor-pointer"
              >
                Create Teacher Profile
              </button>
            </form>

            <div className="lg:col-span-7 bg-[#0E121A] border border-white/15 p-6">
              <h2 className="font-display text-2xl font-extrabold text-white mb-4">
                Philadelphia Associate Teacher Applications
              </h2>
              {applications.length === 0 ? (
                <p className="text-sm text-[#B3A996]">No applications submitted yet.</p>
              ) : (
                <div className="divide-y divide-white/12">
                  {applications.map((app) => (
                    <div key={app.id} className="py-4 text-sm">
                      <div className="flex items-center justify-between">
                        <p className="font-bold text-white">{app.fullName}</p>
                        <span className="text-xs font-mono text-[#B3A996]">
                          {new Date(app.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs text-[#E8B954]">
                        {app.email} · {app.phone} · {app.inPersonPhilly ? 'Available In-Person Philly' : 'Remote'}
                      </p>
                      <p className="text-xs text-[#B3A996] mt-1">Genres: {app.genres}</p>
                      <p className="text-xs text-[#DCD3C2] mt-2">{app.background}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {showWizard && teacher && (
        <TeacherOnboardingWizard
          token={token}
          teacher={teacher}
          onUpdated={(updated) => {
            setTeacher(updated);
            setWeeklyHours((updated.weeklyHours || []).map((d) => ({ ...d, periods: normalizePeriods(d) })));
            setBreaks(updated.breaks || []);
            setTimeOff(updated.timeOff || []);
            setTimeZone(updated.timeZone || 'America/New_York');
            setCalendarEmail(updated.calendarEmail || '');
            setTeacherPhone(updated.phone || '');
          }}
          onClose={() => {
            setShowWizard(false);
            void loadDashboard(selectedTeacherId);
          }}
        />
      )}
    </div>
  );
}
