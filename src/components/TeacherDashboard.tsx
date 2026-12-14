import { useEffect, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  Clock,
  Download,
  LogOut,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import type {
  AssociateApplication,
  AuthUser,
  BlockedTimeSlot,
  BookingRecord,
  GameProgress,
  LessonArchive,
  PracticeLogEntry,
  ReminderLog,
  TeacherProfile,
  ToolboxVideoSubmission,
  WeeklyHoursDay,
} from '../types.ts';
import {
  connectGoogleWorkspaceAccount,
  fetchGoogleCalendarBusyBlocks,
  getConnectedGoogleEmail,
  getGoogleWorkspaceToken,
  pushBookingToGoogleCalendar,
  sendGmailMessage,
} from '../utils/googleWorkspace.ts';
import { downloadLessonNotesPackage } from '../utils/lessonPackage.ts';

interface TeacherDashboardProps {
  token: string;
  user: AuthUser;
  onLogout: () => void;
  onEnterStudioRoom: (roomId: string) => void;
}

export function TeacherDashboard({
  token,
  user,
  onLogout,
  onEnterStudioRoom,
}: TeacherDashboardProps) {
  const [tab, setTab] = useState<'schedule' | 'bookings' | 'toolbox' | 'scores' | 'sync' | 'hiring'>('schedule');
  const [selectedTeacherId, setSelectedTeacherId] = useState(user.teacherId || 'alize');
  const [teacher, setTeacher] = useState<TeacherProfile | null>(null);
  const [allTeachers, setAllTeachers] = useState<{ id: string; name: string }[]>([]);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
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
  const [applications, setApplications] = useState<AssociateApplication[]>([]);

  const [weeklyHours, setWeeklyHours] = useState<WeeklyHoursDay[]>([]);
  const [blockedSlots, setBlockedSlots] = useState<BlockedTimeSlot[]>([]);
  const [calendarEmail, setCalendarEmail] = useState('');
  const [teacherPhone, setTeacherPhone] = useState('');
  const [icalFeedUrl, setIcalFeedUrl] = useState('');

  const [newBlock, setNewBlock] = useState({
    date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    startTime: '13:00',
    endTime: '14:00',
    reason: 'Personal Block / Rehearsal',
  });

  const [googleEmail, setGoogleEmail] = useState<string | null>(getConnectedGoogleEmail());
  const [syncMessage, setSyncMessage] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingMessage, setBillingMessage] = useState('');

  const [newAssoc, setNewAssoc] = useState({
    name: '',
    email: '',
    phone: '',
    teachesInPerson: true,
    credentials: '',
    bio: '',
  });
  const [assocStatus, setAssocStatus] = useState('');

  const loadDashboard = async (tId = selectedTeacherId) => {
    const res = await fetch(`/api/teacher/dashboard?teacherId=${encodeURIComponent(tId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    setTeacher(data.teacher);
    setAllTeachers(data.allTeachers || []);
    setBookings(data.bookings || []);
    setLessonArchives(data.lessonArchives || []);
    setReminderLogs(data.reminderLogs || []);
    setPracticeLogs(data.practiceLogs || []);
    setStudentScores(data.studentScores || []);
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
    setWeeklyHours(data.teacher.weeklyHours || []);
    setBlockedSlots(data.teacher.blockedSlots || []);
    setCalendarEmail(data.teacher.calendarEmail || '');
    setTeacherPhone(data.teacher.phone || '');
    setIcalFeedUrl(data.teacher.icalFeedUrl || '');
  };

  useEffect(() => {
    void loadDashboard(selectedTeacherId);
  }, [selectedTeacherId, token]);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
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
        }
      } catch {
        // ignore
      }
    };
    return () => ws.close();
  }, [selectedTeacherId]);

  const handleSaveSchedule = async () => {
    setSaveMessage('');
    const res = await fetch('/api/teacher/schedule', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        teacherId: selectedTeacherId,
        weeklyHours,
        blockedSlots,
        calendarEmail,
        phone: teacherPhone,
        icalFeedUrl,
      }),
    });
    if (res.ok) {
      const data = await res.json();
      setTeacher(data.teacher);
      setSaveMessage('Weekly hours, blocked slots, and reminder email saved.');
      setTimeout(() => setSaveMessage(''), 4000);
    }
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

  const handleConnectOrSwitchGoogle = async (promptHint?: string) => {
    setSyncMessage('');
    setSyncing(true);
    try {
      const hint = promptHint ?? (selectedTeacherId === 'alize' ? 'AlizeSoprano@gmail.com' : calendarEmail);
      const { accessToken, email } = await connectGoogleWorkspaceAccount(hint);
      setGoogleEmail(email);
      setCalendarEmail(email);
      await runTwoWaySync(accessToken, email);
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : 'Google account selection was cancelled.');
    } finally {
      setSyncing(false);
    }
  };

  const runTwoWaySync = async (explicitToken?: string, explicitEmail?: string) => {
    const gToken = explicitToken || getGoogleWorkspaceToken();
    const gEmail = explicitEmail || googleEmail || calendarEmail;
    if (!gToken) {
      await handleConnectOrSwitchGoogle();
      return;
    }
    setSyncing(true);
    setSyncMessage('');
    try {
      const busyBlocks = await fetchGoogleCalendarBusyBlocks(gToken);
      const updates: { bookingId: string; googleEventId: string }[] = [];
      for (const bk of bookings) {
        if (!bk.googleEventId && bk.paymentStatus !== 'pending') {
          const eventId = await pushBookingToGoogleCalendar(gToken, bk);
          updates.push({ bookingId: bk.id, googleEventId: eventId });
        }
      }

      const res = await fetch('/api/teacher/google-calendar-sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: selectedTeacherId,
          googleEmail: gEmail,
          busyBlocks,
          bookingGoogleEventUpdates: updates,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        setTeacher(data.teacher);
        setBlockedSlots(data.teacher.blockedSlots || []);
        setBookings(data.bookings || []);
        setSyncMessage(
          `2-way sync complete with ${gEmail}: imported ${busyBlocks.length} Google Calendar blocks and synced ${updates.length} lessons.`
        );
      }
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : 'Calendar sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleSendTestReminder = async (
    booking: BookingRecord,
    kind?: 'student_48h_email' | 'teacher_12h_report' | 'student_1h_sms'
  ) => {
    const res = await fetch('/api/teacher/test-reminder', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ bookingId: booking.id, kind }),
    });
    if (res.ok) {
      const data = await res.json();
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
        setSyncMessage('Test reminder logged. Connect your Gmail account in Calendar Sync to send live Gmail alerts.');
      }
    }
  };

  const handlePushRemarkToStudent = async (roomId: string) => {
    const text = (remarkInputs[roomId] || '').trim();
    if (!text) return;
    const res = await fetch(`/api/studio/room/${encodeURIComponent(roomId)}/archive/remark`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text }),
    });
    if (res.ok) {
      const data = await res.json();
      setLessonArchives((prev) =>
        prev.some((a) => a.roomId === roomId)
          ? prev.map((a) => (a.roomId === roomId ? data.archive : a))
          : [data.archive, ...prev]
      );
      setRemarkInputs((prev) => ({ ...prev, [roomId]: '' }));
      setRemarkSentRoom(roomId);
      setTimeout(() => setRemarkSentRoom(''), 3000);
    }
  };

  const handleRunBillingCycle = async () => {
    setBillingBusy(true);
    setBillingMessage('');
    try {
      const res = await fetch('/api/teacher/run-billing-cycle', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (res.ok) {
        setBillingMessage(
          `Billing cycle checked: ${data.chargedCount || 0} lesson(s) charged across due 24-hour / Monday–Sunday end-of-week batches.`
        );
        await loadDashboard(selectedTeacherId);
      } else {
        setBillingMessage(data.error || 'Could not run billing check.');
      }
    } finally {
      setBillingBusy(false);
    }
  };

  const handleChargeConsultNoShow = async (bookingId: string) => {
    setBillingBusy(true);
    setBillingMessage('');
    try {
      const res = await fetch(
        `/api/teacher/bookings/${encodeURIComponent(bookingId)}/charge-consult-noshow`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const data = await res.json();
      if (res.ok) {
        setBillingMessage('$5.00 consultation no-show fee charged to the student’s saved Helcim card.');
        await loadDashboard(selectedTeacherId);
      } else {
        setBillingMessage(data.error || 'Could not charge $5.00 fee.');
      }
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
      const res = await fetch(`/api/toolbox/submissions/${encodeURIComponent(submissionId)}/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ alizeFeedback: text }),
      });
      const data = await res.json();
      if (res.ok && data.submission) {
        setToolboxSubmissions((prev) =>
          prev.map((s) => (s.id === submissionId ? data.submission : s))
        );
        setFeedbackNotice('24-hour critique feedback sent to student.');
        setTimeout(() => setFeedbackNotice(''), 4000);
      }
    } finally {
      setFeedbackSavingId(null);
    }
  };

  const handleAddAssociate = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssocStatus('');
    const res = await fetch('/api/teacher/add-associate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(newAssoc),
    });
    const data = await res.json();
    if (res.ok) {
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
    } else {
      setAssocStatus(data.error || 'Could not add teacher.');
    }
  };

  const icsFeedFullUrl = `${window.location.origin}/api/calendar/feed/${selectedTeacherId}.ics`;

  return (
    <div className="min-h-[calc(100vh-73px)] bg-black-brick py-10 text-white">
      <div className="mx-auto max-w-[1200px] px-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-white/15 mb-8">
          <div>
            <p className="text-xs font-bold text-[#97ECFA]">
              Faculty Scheduler &amp; Studio Admin · {user.displayName}
            </p>
            <h1 className="font-display text-3xl font-extrabold text-white">
              {teacher?.name || 'Teacher Workspace'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {user.role === 'owner' && allTeachers.length > 1 && (
              <select
                value={selectedTeacherId}
                onChange={(e) => setSelectedTeacherId(e.target.value)}
                className="border border-white/20 bg-[#121216] px-3 py-2 text-xs font-bold text-white"
                aria-label="Switch teacher calendar"
              >
                {allTeachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    Managing: {t.name}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onLogout}
              className="border border-white/20 bg-[#121216] px-4 py-2 text-xs font-bold text-[#D4D4D8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mb-8">
          <button
            type="button"
            onClick={() => setTab('schedule')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'schedule' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
            }`}
          >
            <Clock className="w-4 h-4" />
            Weekly Hours &amp; Blocked Time
          </button>
          <button
            type="button"
            onClick={() => setTab('sync')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'sync' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
            }`}
          >
            <Calendar className="w-4 h-4" />
            Google Calendar 2-Way Sync &amp; Reminders
          </button>
          <button
            type="button"
            onClick={() => setTab('bookings')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'bookings' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
            }`}
          >
            <Video className="w-4 h-4" />
            Booked Lessons &amp; Remarks ({bookings.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('toolbox')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'toolbox' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
            }`}
          >
            <Clock className="w-4 h-4" />
            Video Critiques ($15 · 24h) ({toolboxSubmissions.filter((s) => s.status === 'pending_review').length} pending)
          </button>
          <button
            type="button"
            onClick={() => setTab('scores')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              tab === 'scores' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
            }`}
          >
            <Trophy className="w-4 h-4" />
            Student Game &amp; Pitch Scores
          </button>
          {user.role === 'owner' && (
            <button
              type="button"
              onClick={() => setTab('hiring')}
              className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
                tab === 'hiring' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
              }`}
            >
              <Users className="w-4 h-4" />
              Faculty &amp; Applicants ({applications.length})
            </button>
          )}
        </div>

        {tab === 'schedule' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-7 bg-[#121216] border border-white/15 p-6">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white">
                    Weekly Teaching Hours
                  </h2>
                  <p className="text-xs text-[#A1A1AA]">
                    Set recurring studio hours students can book on the public calendar.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  className="bg-[#97ECFA] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#7DE2F4] cursor-pointer"
                >
                  Save Schedule
                </button>
              </div>

              {saveMessage && (
                <p className="mb-4 text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-2.5">
                  {saveMessage}
                </p>
              )}

              <div className="divide-y divide-white/12 border-y border-white/12">
                {weeklyHours.map((day, idx) => (
                  <div key={day.dayIndex} className="py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <label className="flex items-center gap-2.5 w-32 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={day.enabled}
                        onChange={(e) => {
                          const next = [...weeklyHours];
                          next[idx] = { ...day, enabled: e.target.checked };
                          setWeeklyHours(next);
                        }}
                      />
                      <span className={day.enabled ? 'font-bold text-white' : 'text-[#71717A]'}>
                        {day.dayName}
                      </span>
                    </label>

                    {day.enabled ? (
                      <div className="flex items-center gap-2 font-mono text-xs">
                        <input
                          type="time"
                          value={day.startTime}
                          onChange={(e) => {
                            const next = [...weeklyHours];
                            next[idx] = { ...day, startTime: e.target.value };
                            setWeeklyHours(next);
                          }}
                          className="border border-white/20 bg-[#09090B] px-2 py-1 text-white"
                        />
                        <span className="text-[#A1A1AA]">to</span>
                        <input
                          type="time"
                          value={day.endTime}
                          onChange={(e) => {
                            const next = [...weeklyHours];
                            next[idx] = { ...day, endTime: e.target.value };
                            setWeeklyHours(next);
                          }}
                          className="border border-white/20 bg-[#09090B] px-2 py-1 text-white"
                        />
                      </div>
                    ) : (
                      <span className="text-xs text-[#71717A]">Unavailable</span>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 bg-[#121216] border border-white/15 p-6 space-y-5">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-white">Block Off Hours</h2>
                <p className="text-xs text-[#A1A1AA]">
                  Manually block rehearsals, auditions, or breaks (plus imported Google Calendar events).
                </p>
              </div>

              <div className="space-y-3 border border-white/12 bg-[#09090B] p-4 text-xs">
                <div>
                  <label className="block font-medium text-[#D4D4D8] mb-1">Date</label>
                  <input
                    type="date"
                    value={newBlock.date}
                    onChange={(e) => setNewBlock((p) => ({ ...p, date: e.target.value }))}
                    className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-[#D4D4D8] mb-1">Start</label>
                    <input
                      type="time"
                      value={newBlock.startTime}
                      onChange={(e) => setNewBlock((p) => ({ ...p, startTime: e.target.value }))}
                      className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#D4D4D8] mb-1">End</label>
                    <input
                      type="time"
                      value={newBlock.endTime}
                      onChange={(e) => setNewBlock((p) => ({ ...p, endTime: e.target.value }))}
                      className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-[#D4D4D8] mb-1">Reason</label>
                  <input
                    value={newBlock.reason}
                    onChange={(e) => setNewBlock((p) => ({ ...p, reason: e.target.value }))}
                    className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                    placeholder="Rehearsal / Unavailable"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddBlock}
                  className="w-full bg-white py-2 text-xs font-bold text-[#09090B] hover:bg-[#DED3BE] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Block &amp; Click Save Schedule
                </button>
              </div>

              <div className="divide-y divide-white/12 max-h-64 overflow-y-auto">
                {blockedSlots.length === 0 ? (
                  <p className="text-xs text-[#A1A1AA]">No blocked time slots.</p>
                ) : (
                  blockedSlots.map((blk) => (
                    <div key={blk.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div>
                        <p className="font-mono text-[#DED3BE] tabular-nums">
                          {blk.date} · {blk.startTime}–{blk.endTime}
                        </p>
                        <p className="text-[#A1A1AA]">
                          {blk.reason} ({blk.source.replace('_', ' ')})
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBlockedSlots((prev) => prev.filter((x) => x.id !== blk.id))}
                        className="p-1 text-[#A1A1AA] hover:text-[#97ECFA] cursor-pointer"
                        aria-label="Remove blocked time"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {tab === 'sync' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-6 bg-[#121216] border border-white/15 p-6 space-y-5">
              <div>
                <p className="text-xs font-bold text-[#97ECFA]">2-Way Calendar Sync &amp; Account Switcher</p>
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Google Calendar &amp; Gmail Connection
                </h2>
                <p className="text-xs text-[#A1A1AA] mt-1">
                  Choose exactly which Gmail account (such as <strong className="text-white">AlizeSoprano@gmail.com</strong>) to sync
                  busy events with and dispatch automated 24h, 1h, and 10m lesson reminders.
                </p>
              </div>

              <div className="border border-white/15 bg-[#09090B] p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A1A1AA]">Active Connected Gmail</span>
                  <span className="font-mono font-bold text-[#DED3BE]">
                    {googleEmail || teacher?.googleConnectedEmail || 'Not connected in this session'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void handleConnectOrSwitchGoogle(calendarEmail)}
                    className="bg-[#97ECFA] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#7DE2F4] cursor-pointer"
                  >
                    {googleEmail ? 'Switch / Change Gmail Account' : 'Connect Google Calendar & Gmail'}
                  </button>
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={() => void runTwoWaySync()}
                    className="border border-white/25 bg-[#121216] px-4 py-2 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                    Run 2-Way Sync Now
                  </button>
                </div>
                {syncMessage && <p className="text-xs text-[#86EFAC]">{syncMessage}</p>}
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-[#D4D4D8] mb-1">
                    Reminder &amp; Calendar Email Address
                  </label>
                  <input
                    type="email"
                    value={calendarEmail}
                    onChange={(e) => setCalendarEmail(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                    placeholder="AlizeSoprano@gmail.com"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#D4D4D8] mb-1">
                    Teacher Cell Phone (shown to students for in-person address texts)
                  </label>
                  <input
                    value={teacherPhone}
                    onChange={(e) => setTeacherPhone(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-sm text-white"
                    placeholder="(484) 474-0883"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#D4D4D8] mb-1">
                    Outbound Studio Calendar Feed (Subscribe in Google Calendar)
                  </label>
                  <input
                    readOnly
                    value={icsFeedFullUrl}
                    className="w-full border border-white/12 bg-[#09090B] px-3 py-2 font-mono text-[11px] text-[#A1A1AA]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#D4D4D8] mb-1">
                    Optional Google Calendar Secret iCal URL (Background Fallback)
                  </label>
                  <input
                    value={icalFeedUrl}
                    onChange={(e) => setIcalFeedUrl(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-xs text-white"
                    placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveSchedule()}
                  className="bg-white px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#DED3BE] cursor-pointer"
                >
                  Save Calendar Settings
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 bg-[#121216] border border-white/15 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-2xl font-extrabold text-white">
                    Automated Lesson Reminders &amp; Reports
                  </h2>
                  <p className="text-xs text-[#A1A1AA]">
                    Student 48h Email · Teacher 12h Practice &amp; Questions Report · Teacher 24h/1h/10m Alerts · Student 1h SMS Text.
                  </p>
                </div>
                <Bell className="w-4 h-4 text-[#97ECFA]" />
              </div>

              {bookings[0] && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0], 'student_48h_email')}
                    className="border border-[#97ECFA] px-3 py-1.5 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/10 cursor-pointer"
                  >
                    Test 48h Student Email
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0], 'teacher_12h_report')}
                    className="border border-[#DED3BE] px-3 py-1.5 text-xs font-bold text-[#DED3BE] hover:bg-white/10 cursor-pointer"
                  >
                    Send 12h Practice Report Now
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0], 'student_1h_sms')}
                    className="border border-[#97ECFA]/60 px-3 py-1.5 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/10 cursor-pointer"
                  >
                    Test 1h Student SMS
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSendTestReminder(bookings[0])}
                    className="border border-white/25 px-3 py-1.5 text-xs font-bold text-[#D4D4D8] hover:border-white cursor-pointer"
                  >
                    Test Teacher Alert
                  </button>
                </div>
              )}

              <div className="divide-y divide-white/12 border-y border-white/12 max-h-80 overflow-y-auto">
                {reminderLogs.length === 0 ? (
                  <p className="py-6 text-xs text-[#A1A1AA]">
                    No reminders dispatched yet. Automated alerts trigger at 48h (student email), 24h (teacher), 12h
                    (student practice &amp; question report), 1h (student SMS &amp; teacher), and 10m before class.
                  </p>
                ) : (
                  reminderLogs.map((rem) => (
                    <div key={rem.id} className="py-3 text-xs space-y-1">
                      <div className="flex items-center justify-between font-bold text-white gap-2">
                        <span>
                          {rem.windowLabel} → {rem.recipientContact || rem.teacherEmail}
                        </span>
                        <span className="font-mono text-[#A1A1AA] shrink-0">
                          {new Date(rem.sentAt).toLocaleTimeString()}
                        </span>
                      </div>
                      <p className="text-[#A1A1AA]">
                        {rem.studentDisplay} · {rem.lessonDateTime} · via {rem.channel}
                      </p>
                      {rem.messagePreview && (
                        <p className="text-[11px] text-[#DED3BE] bg-[#09090B] border border-white/10 p-2">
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
          <div className="bg-[#121216] border border-white/15 p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Scheduled Studio Lessons, Helcim 24h Billing &amp; Remarks
                </h2>
                <p className="text-xs text-[#A1A1AA]">
                  Recurring lessons charge automatically at 24h prior — or batched all at once on the last lesson of a
                  Monday–Sunday week.
                </p>
              </div>
              <button
                type="button"
                disabled={billingBusy}
                onClick={() => void handleRunBillingCycle()}
                className="border border-[#97ECFA] bg-[#97ECFA]/15 px-4 py-2 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/25 shrink-0 cursor-pointer"
              >
                {billingBusy ? 'Checking Due Charges...' : 'Run 24h / Mon–Sun Billing Check'}
              </button>
            </div>
            {billingMessage && (
              <p className="mb-4 text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-2.5">
                {billingMessage}
              </p>
            )}
            {bookings.length === 0 ? (
              <p className="text-sm text-[#A1A1AA]">No lessons scheduled for this faculty calendar yet.</p>
            ) : (
              <div className="divide-y divide-white/12 border-y border-white/12">
                {bookings.map((bk) => {
                  const arch = lessonArchives.find((a) => a.roomId === bk.roomId);
                  const isConsult = bk.serviceId === 'consult-15';
                  const paymentLabel =
                    bk.paymentStatus === 'complimentary'
                      ? 'Complimentary'
                      : bk.paymentStatus === 'fee_charged_5'
                      ? '$5.00 No-Show / <24h Fee Charged'
                      : bk.paymentStatus === 'card_on_file_scheduled'
                      ? isConsult
                        ? 'Card Verified on File ($0 to attend · $5 no-show)'
                        : `$${bk.amountUsd} Card on file (24h auto · Week ${bk.batchedWeekKey || ''})`
                      : bk.paymentStatus === 'charged_24h'
                      ? `$${bk.amountUsd} Auto-Charged 24h${
                          bk.chargedBatchBookingIds && bk.chargedBatchBookingIds.length > 1
                            ? ` (${bk.chargedBatchBookingIds.length}x Mon–Sun batch)`
                            : ''
                        }`
                      : bk.paymentStatus === 'cancelled_free'
                      ? 'Cancelled (>24h free)'
                      : bk.paymentStatus === 'charge_failed'
                      ? `$${bk.amountUsd} Charge Failed`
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
                          <p className="text-xs font-mono text-[#DED3BE] tabular-nums">
                            {bk.date} · {bk.startTime}–{bk.endTime} · {bk.format} · {bookingTypeText} ·{' '}
                            {paymentLabel}
                          </p>
                          <h3
                            className={`font-display text-xl font-bold ${
                              bk.status === 'cancelled' || bk.status === 'no_show'
                                ? 'text-[#71717A] line-through'
                                : 'text-white'
                            }`}
                          >
                            {bk.serviceName} — {bk.studentName}
                          </h3>
                          <p className="text-xs text-[#A1A1AA]">
                            {bk.studentEmail}
                            {bk.studentPhone ? ` · ${bk.studentPhone}` : ''}
                            {bk.googleEventId ? ' · Synced to Google Calendar' : ''}
                            {arch ? ` · ${arch.teacherRemarks.length} remarks · ${arch.whiteboards.length} whiteboards` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {isConsult && bk.status === 'confirmed' && bk.paymentStatus !== 'fee_charged_5' && (
                            <button
                              type="button"
                              disabled={billingBusy}
                              onClick={() => void handleChargeConsultNoShow(bk.id)}
                              className="border border-[#FCA5A5]/60 px-3 py-2 text-xs font-bold text-[#FCA5A5] hover:border-[#FCA5A5] cursor-pointer"
                            >
                              Charge $5 No-Show / &lt;24h Fee
                            </button>
                          )}
                          {arch && (
                            <button
                              type="button"
                              onClick={() => downloadLessonNotesPackage(arch)}
                              className="border border-[#DED3BE]/50 px-3 py-2 text-xs font-bold text-[#DED3BE] hover:border-[#DED3BE] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Download className="w-3.5 h-3.5" />
                              Notes &amp; Boards
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleSendTestReminder(bk, 'teacher_12h_report')}
                            className="border border-[#DED3BE]/50 px-3 py-2 text-xs text-[#DED3BE] hover:border-[#97ECFA] cursor-pointer"
                          >
                            Email 12h Practice Report
                          </button>
                          <button
                            type="button"
                            onClick={() => onEnterStudioRoom(bk.roomId)}
                            className="bg-[#97ECFA] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#7DE2F4] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Video className="w-3.5 h-3.5" />
                            Enter Video Studio
                          </button>
                        </div>
                      </div>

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
                          <div className="border border-[#97ECFA]/35 bg-[#09090B] p-3 text-xs space-y-1.5">
                            <p className="font-bold text-[#97ECFA] font-mono tabular-nums">
                              Student Practice Log ({totalMins} total min across {studentLogs.length} session(s) — auto-emailed 12h pre-lesson):
                            </p>
                            {questions.map((q) => (
                              <p key={q.id} className="text-[#E4E4E7]">
                                <strong className="text-[#DED3BE]">Question ({q.source === 'sms' ? 'SMS' : 'Portal'}):</strong>{' '}
                                {q.questionsForTeacher}
                              </p>
                            ))}
                          </div>
                        );
                      })()}

                      {/* Quick Teacher Remark Publisher */}
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          value={remarkInputs[bk.roomId] || ''}
                          onChange={(e) =>
                            setRemarkInputs((prev) => ({ ...prev, [bk.roomId]: e.target.value }))
                          }
                          placeholder="Add a Teacher Remark (auto-populates into this student's Lesson Notes)..."
                          className="flex-1 bg-[#09090B] border border-white/15 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#97ECFA]"
                        />
                        <button
                          type="button"
                          onClick={() => void handlePushRemarkToStudent(bk.roomId)}
                          className="border border-[#97ECFA] bg-[#97ECFA]/15 px-3 py-1.5 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/25 shrink-0 cursor-pointer"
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
          <div className="bg-[#121216] border border-white/15 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/12 pb-4">
              <div>
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Vocal Toolbox Video Critiques ($15 Paid · 24-Hour Turnaround)
                </h2>
                <p className="text-xs text-[#A1A1AA]">
                  Review singer self-paced performance clips paid via Helcim and deliver written coaching within 24 hours.
                </p>
              </div>
              {feedbackNotice && <p className="text-xs font-bold text-[#86EFAC]">{feedbackNotice}</p>}
            </div>

            {toolboxSubmissions.length === 0 ? (
              <p className="text-sm text-[#A1A1AA]">
                No Vocal Toolbox video clips have been submitted yet.
              </p>
            ) : (
              <div className="divide-y divide-white/12 border-y border-white/12">
                {toolboxSubmissions.map((sub) => {
                  const streamUrl = sub.videoUrl.startsWith('/api/toolbox/video/')
                    ? `${sub.videoUrl}?accessToken=${encodeURIComponent(token)}`
                    : sub.videoUrl;

                  return (
                    <article key={sub.id} className="py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                      <div className="lg:col-span-5">
                        {sub.videoUrl.startsWith('/api/toolbox/video/') ? (
                          <video src={streamUrl} controls playsInline className="w-full max-h-60 bg-black border border-white/15" />
                        ) : (
                          <a
                            href={sub.videoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 border border-[#97ECFA] px-4 py-2.5 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/10"
                          >
                            <Video className="w-4 h-4" />
                            Watch External Video Link
                          </a>
                        )}
                      </div>

                      <div className="lg:col-span-7 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-[#DED3BE]">
                            {sub.studentName} ({sub.studentEmail}) · $15.00 Paid ({sub.helcimTransactionId})
                          </span>
                          <span
                            className={`font-bold ${
                              sub.status === 'reviewed' ? 'text-[#4ADE80]' : 'text-[#97ECFA]'
                            }`}
                          >
                            {sub.status === 'reviewed'
                              ? `Reviewed ${sub.reviewedAt ? new Date(sub.reviewedAt).toLocaleString() : ''}`
                              : `Due by ${new Date(sub.dueBy).toLocaleString()}`}
                          </span>
                        </div>

                        <h3 className="font-display text-xl font-bold text-white">
                          {sub.repertoireOrFocus} — <span className="text-[#DED3BE]">{sub.exerciseTitle}</span>
                        </h3>

                        {sub.studentNotes && (
                          <p className="text-xs text-[#D4D4D8] bg-[#09090B] border border-white/10 p-3">
                            Student Notes: &ldquo;{sub.studentNotes}&rdquo;
                          </p>
                        )}

                        <textarea
                          rows={4}
                          value={feedbackDrafts[sub.id] ?? sub.alizeFeedback ?? ''}
                          onChange={(e) =>
                            setFeedbackDrafts((prev) => ({ ...prev, [sub.id]: e.target.value }))
                          }
                          placeholder="Write thorough technique, Body Mapping, vowel, and acting feedback for this singer..."
                          className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white focus:border-[#97ECFA] focus:outline-none"
                        />

                        <button
                          type="button"
                          disabled={feedbackSavingId === sub.id}
                          onClick={() => void handleSubmitToolboxFeedback(sub.id)}
                          className="bg-[#97ECFA] hover:bg-[#7DE2F4] px-5 py-2 text-xs font-extrabold text-[#09090B] disabled:opacity-50 cursor-pointer"
                        >
                          {feedbackSavingId === sub.id
                            ? 'Sending Critique...'
                            : sub.status === 'reviewed'
                            ? 'Update Critique Feedback'
                            : 'Send 24h Feedback to Student'}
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
          <div className="bg-[#121216] border border-white/15 p-6">
            <div className="mb-4">
              <h2 className="font-display text-2xl font-extrabold text-white">
                Student Ear Training, Piano &amp; Vocal Pitch Progress
              </h2>
              <p className="text-xs text-[#A1A1AA]">
                Live student scores visible to Alize, Alan, and all studio faculty.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/12 text-[#A1A1AA]">
                    <th className="py-2.5 pr-4">Student</th>
                    <th className="py-2.5 pr-4">Achievement Level</th>
                    <th className="py-2.5 pr-4 text-right">Stars</th>
                    <th className="py-2.5 pr-4 text-right">Ear Quiz</th>
                    <th className="py-2.5 pr-4 text-right">Piano Intervals</th>
                    <th className="py-2.5 pr-4 text-right">Vocal Pitch</th>
                    <th className="py-2.5 text-right">Scales &amp; Arps</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {studentScores.map((s) => (
                    <tr key={s.userId}>
                      <td className="py-3 pr-4 font-bold text-white">{s.displayName}</td>
                      <td className="py-3 pr-4 text-[#A1A1AA]">
                        Lv.{s.level} · {s.levelTitle}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono font-bold text-[#97ECFA] tabular-nums">
                        {s.stars} ★
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">
                        {s.earTrainingCorrect}/{s.earTrainingAttempts}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">
                        {s.pianoIntervalCorrect}/{s.pianoIntervalAttempts}
                      </td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums">{s.vocalPitchMatches}</td>
                      <td className="py-3 text-right font-mono tabular-nums">
                        {s.scalesCompleted} scales / {s.arpeggiosCompleted} arps
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'hiring' && user.role === 'owner' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <form onSubmit={handleAddAssociate} className="lg:col-span-5 bg-[#121216] border border-white/15 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#97ECFA]" />
                <h2 className="font-display text-2xl font-extrabold text-white">
                  Add New Associate Voice Teacher
                </h2>
              </div>
              <p className="text-xs text-[#A1A1AA]">
                Once hired, add your new Associate Voice Teacher here to give them their own booking calendar,
                Google sync, and student score access.
              </p>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Teacher Full Name</label>
                <input
                  required
                  value={newAssoc.name}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, name: e.target.value }))}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                  placeholder="Elena Vance"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Calendar / Login Email</label>
                <input
                  required
                  type="email"
                  value={newAssoc.email}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, email: e.target.value }))}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                  placeholder="elena@vocalmasteryvoicestudio.com"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                  Teacher Cell Phone (students text this number for in-person address)
                </label>
                <input
                  value={newAssoc.phone}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-sm text-white"
                  placeholder="(215) 555-0192"
                />
              </div>
              <label className="flex items-start gap-2.5 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newAssoc.teachesInPerson}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, teachesInPerson: e.target.checked }))}
                  className="mt-0.5"
                />
                <span>
                  Teaches in-person lessons (48h email &amp; 1h SMS reminders prompt students to text this teacher for
                  the studio address rather than Alize)
                </span>
              </label>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Credentials</label>
                <input
                  value={newAssoc.credentials}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, credentials: e.target.value }))}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                  placeholder="M.M. Vocal Pedagogy, Temple University"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Short Bio</label>
                <textarea
                  rows={3}
                  value={newAssoc.bio}
                  onChange={(e) => setNewAssoc((p) => ({ ...p, bio: e.target.value }))}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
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
                className="w-full bg-[#97ECFA] py-2.5 text-sm font-bold text-[#09090B] hover:bg-[#7DE2F4] cursor-pointer"
              >
                Create Teacher Profile
              </button>
            </form>

            <div className="lg:col-span-7 bg-[#121216] border border-white/15 p-6">
              <h2 className="font-display text-2xl font-extrabold text-white mb-4">
                Philadelphia Associate Teacher Applications
              </h2>
              {applications.length === 0 ? (
                <p className="text-sm text-[#A1A1AA]">
                  No applications submitted yet. Prospective teachers can apply from the Faculty section on the home
                  page.
                </p>
              ) : (
                <div className="divide-y divide-white/12">
                  {applications.map((app) => (
                    <div key={app.id} className="py-4 text-sm">
                      <div className="flex items-center justify-between">
                        <p className="font-bold text-white">{app.fullName}</p>
                        <span className="text-xs font-mono text-[#A1A1AA]">
                          {new Date(app.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs text-[#97ECFA]">
                        {app.email} · {app.phone} · {app.inPersonPhilly ? 'Available In-Person Philly' : 'Remote'}
                      </p>
                      <p className="text-xs text-[#A1A1AA] mt-1">Genres: {app.genres}</p>
                      <p className="text-xs text-[#D4D4D8] mt-2">{app.background}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
