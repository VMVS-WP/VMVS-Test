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
  BookingRecord,
  ForumPost,
  GameProgress,
  LessonArchive,
  PortalAccessStatus,
  PracticeLogEntry,
  PrepaidLessonCredit,
  ReminderLog,
  SavedPaymentMethod,
  StudentNote,
  ToolboxVideoSubmission,
} from '../types.ts';
import { buildWhiteboardSvgMarkup, downloadLessonNotesPackage } from '../utils/lessonPackage.ts';
import { MusicianshipGames } from './MusicianshipGames.tsx';
import { StudentPortalTourModal } from './StudentPortalTourModal.tsx';

interface StudentPortalProps {
  token: string;
  user: AuthUser;
  onLogout: () => void;
  onBookLesson: (serviceId?: string) => void;
  onEnterStudioRoom: (roomId: string) => void;
  onOpenToolbox?: () => void;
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
  onLogout,
  onBookLesson,
  onEnterStudioRoom,
  onOpenToolbox,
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

  const [forumTopic, setForumTopic] = useState<ForumPost['topic']>('Progress Win');
  const [forumContent, setForumContent] = useState('');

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
    try {
      const r = await fetch('/api/student/portal', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await r.json();
      setPortalAccess(data.portalAccess || null);
      const completed = Boolean(data.hasCompletedTour);
      setHasCompletedTour(completed);
      if (!data.portalAccess?.locked && !completed) {
        setShowTourModal(true);
      }
      if (data.studioSmsNumber) setStudioSmsNumber(data.studioSmsNumber);
      setSavedPaymentMethod(data.savedPaymentMethod || null);
      setPrepaidCredits(data.prepaidCredits || []);
      setBookings(data.bookings || []);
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
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  useEffect(() => {
    if (!rescheduleTarget || !rescheduleDate) return;
    setRescheduleSlotsLoading(true);
    setRescheduleTime('');
    const dur = durationFromBooking(rescheduleTarget);
    fetch(
      `/api/availability?teacherId=${encodeURIComponent(
        rescheduleTarget.teacherId
      )}&date=${encodeURIComponent(rescheduleDate)}&duration=${dur}`
    )
      .then((r) => r.json())
      .then((d) => setRescheduleSlots(Array.isArray(d.slots) ? d.slots : []))
      .catch(() => setRescheduleSlots([]))
      .finally(() => setRescheduleSlotsLoading(false));
  }, [rescheduleTarget?.id, rescheduleDate]);

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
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
  }, [user.id, user.email, user.phone, studentPhone]);

  const handleCancelBooking = async (bookingId: string) => {
    setBookingActionBusy(true);
    setBookingActionErr('');
    setBookingActionMsg('');
    try {
      const res = await fetch(`/api/student/bookings/${encodeURIComponent(bookingId)}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not cancel booking.');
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
      const res = await fetch(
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
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not reschedule lesson.');
      setRescheduleTarget(null);
      setBookingActionMsg(`Rescheduled to ${rescheduleDate} at ${rescheduleTime}.`);
      await loadPortal();
    } catch (err) {
      setBookingActionErr(err instanceof Error ? err.message : 'Unable to reschedule lesson.');
    } finally {
      setBookingActionBusy(false);
    }
  };

  const handleSaveArchiveNotes = async (roomId: string) => {
    const res = await fetch(`/api/studio/room/${encodeURIComponent(roomId)}/archive/student-notes`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ studentNotes: archiveDrafts[roomId] || '' }),
    });
    if (res.ok) {
      const data = await res.json();
      setLessonArchives((prev) =>
        prev.map((a) => (a.roomId === roomId ? data.archive : a))
      );
      setArchiveSaveStatus((prev) => ({ ...prev, [roomId]: 'Saved' }));
      setTimeout(() => setArchiveSaveStatus((prev) => ({ ...prev, [roomId]: '' })), 2500);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/student/notes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ title: noteTitle, content: noteContent, category: noteCategory }),
    });
    if (res.ok) {
      const data = await res.json();
      setNotes((prev) => [data.note, ...prev]);
      setNoteTitle('');
      setNoteContent('');
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    const res = await fetch(`/api/student/notes/${noteId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    }
  };

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/forum/posts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ topic: forumTopic, content: forumContent }),
    });
    if (res.ok) {
      const data = await res.json();
      setForumPosts((prev) => (prev.some((p) => p.id === data.post.id) ? prev : [data.post, ...prev]));
      setForumContent('');
    }
  };

  const handleLikePost = async (postId: string) => {
    const res = await fetch(`/api/forum/posts/${postId}/like`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      setForumPosts((prev) => prev.map((p) => (p.id === postId ? data.post : p)));
    }
  };

  const handleCompleteTour = async () => {
    setShowTourModal(false);
    setHasCompletedTour(true);
    try {
      await fetch('/api/student/tour-complete', {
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
      const res = await fetch('/api/student/practice-logs', {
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
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not log practice time.');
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
      const res = await fetch('/api/student/practice-sms-text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          messageBody: smsDraftBody,
          cellPhone: studentPhone,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not log practice text.');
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
    const res = await fetch(`/api/student/practice-logs/${encodeURIComponent(logId)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      setPracticeLogs((prev) => prev.filter((p) => p.id !== logId));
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
          <div className="w-full max-w-lg bg-[#121216] border-2 border-[#97ECFA] p-6 sm:p-8 shadow-2xl space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 bg-[#97ECFA]/15 border border-[#97ECFA]/50 flex items-center justify-center shrink-0">
                <Lock className="w-5 h-5 text-[#97ECFA]" />
              </div>
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                  6-Month Studio Activity Reminder
                </p>
                <h2 id="portal-lockout-title" className="font-display text-2xl sm:text-3xl font-extrabold text-white mt-0.5">
                  Keep Your Vocal Dreams Alive
                </h2>
              </div>
            </div>

            {portalAccess.quote && (
              <div className="border-l-2 border-[#DED3BE] bg-[#09090B] p-5 space-y-2">
                <Quote className="w-5 h-5 text-[#DED3BE]" />
                <p className="text-base sm:text-lg font-bold text-white leading-relaxed italic">
                  &ldquo;{portalAccess.quote.text}&rdquo;
                </p>
                <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                  — {portalAccess.quote.author}
                </p>
              </div>
            )}

            <p className="text-sm text-[#D4D4D8] leading-relaxed">
              {portalAccess.reason ||
                'You have not had a lesson in the last 6 months. Portal features are paused until your next session is scheduled.'}{' '}
              Book a Weekly Recurring slot for uninterrupted automatic access to ear training, vocal games, lesson
              notes, and our studio forum (standalone portal subscriptions are coming soon!).
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onBookLesson()}
                className="bg-[#97ECFA] hover:bg-[#7DE2F4] px-6 py-3 text-sm font-extrabold text-[#09090B] cursor-pointer"
              >
                Book Your Next Lesson Now
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="border border-white/25 px-4 py-3 text-sm font-bold text-[#D4D4D8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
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
            <p className="text-xs font-bold text-[#97ECFA]">
              Student Portal · Signed in as {user.displayName}
              {portalAccess?.hasRecurringActive ? ' · Recurring Weekly Access Active' : ''}
            </p>
            <h1 className="font-display text-3xl font-extrabold text-white">
              Welcome back, {user.firstName}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {!isLocked && (
              <button
                type="button"
                onClick={() => setShowTourModal(true)}
                className="border border-white/25 bg-[#121216] px-3.5 py-2 text-xs font-bold text-[#97ECFA] hover:border-[#97ECFA] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Compass className="w-3.5 h-3.5" />
                {hasCompletedTour ? 'Replay Portal Tour' : 'Start Portal Tour'}
              </button>
            )}
            {onOpenToolbox && (
              <button
                type="button"
                onClick={onOpenToolbox}
                className="border border-[#DED3BE]/50 bg-[#121216] px-4 py-2 text-xs font-bold text-[#DED3BE] hover:border-[#97ECFA] hover:text-[#97ECFA] cursor-pointer"
              >
                Self-Paced Vocal Toolbox ($15 Critique)
              </button>
            )}
            <button
              type="button"
              onClick={() => onBookLesson()}
              className="bg-[#97ECFA] px-4 py-2 text-xs font-bold text-[#09090B] hover:bg-[#7DE2F4] cursor-pointer"
            >
              Book Next Lesson
            </button>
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

        {/* End-of-lesson Download Invitation Banner */}
        {hasEndLessonMaterials && latestArchive && (
          <div className="mb-6 border border-[#97ECFA]/50 bg-[#121216] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                Latest Lesson Notes &amp; Whiteboards Ready
              </p>
              <p className="text-sm text-[#DED3BE] mt-0.5">
                {latestArchive.serviceName} ({latestArchive.date}) includes{' '}
                <strong>{latestArchive.teacherRemarks.length}</strong> teacher remark(s) and{' '}
                <strong>{latestArchive.whiteboards.length}</strong> whiteboard(s).
              </p>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTab('notes')}
                className="border border-white/25 px-3 py-2 text-xs font-bold text-white hover:border-[#97ECFA] cursor-pointer"
              >
                Review Lesson Notes
              </button>
              <button
                type="button"
                onClick={() => downloadLessonNotesPackage(latestArchive)}
                className="bg-[#97ECFA] hover:bg-[#7DE2F4] px-4 py-2 text-xs font-bold text-[#09090B] inline-flex items-center gap-1.5 cursor-pointer"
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
              tab === 'games' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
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
              tab === 'practice' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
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
              tab === 'lessons' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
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
              tab === 'notes' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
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
              tab === 'forum' ? 'bg-[#97ECFA] text-[#09090B]' : 'bg-[#121216] border border-white/15 text-[#D4D4D8]'
            }`}
          >
            <MessageSquare className="w-4 h-4" />
            Student Forum
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-[#A1A1AA]">Loading your studio workspace...</p>
        ) : isLocked ? (
          <div className="bg-[#121216] border border-white/15 p-10 text-center space-y-3">
            <Lock className="w-8 h-8 text-[#97ECFA] mx-auto" />
            <h2 className="font-display text-2xl font-extrabold text-white">Portal Features Paused</h2>
            <p className="text-sm text-[#A1A1AA] max-w-md mx-auto">
              Book a lesson to reactivate ear training, pitch recognition, lesson notes, and community forum access.
            </p>
            <button
              type="button"
              onClick={() => onBookLesson()}
              className="bg-[#97ECFA] px-6 py-2.5 text-sm font-extrabold text-[#09090B] cursor-pointer"
            >
              Book a Lesson
            </button>
          </div>
        ) : (
          <>
            {tab === 'games' && progress && (
              <MusicianshipGames
                token={token}
                progress={progress}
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
                  <div className="bg-[#121216] border border-white/15 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                      Total Practice Logged
                    </p>
                    <p className="font-mono text-3xl font-extrabold text-white mt-1 tabular-nums">
                      {totalPracticedMinutes} min
                    </p>
                    <p className="text-xs text-[#A1A1AA] mt-1">
                      Compiled automatically into your 12-hour pre-lesson teacher report.
                    </p>
                  </div>
                  <div className="bg-[#121216] border border-white/15 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#DED3BE]">
                      Questions for Next Lesson
                    </p>
                    <p className="font-mono text-3xl font-extrabold text-white mt-1 tabular-nums">
                      {openQuestionsCount}
                    </p>
                    <p className="text-xs text-[#A1A1AA] mt-1">
                      Emailed directly to your teacher 12 hours prior to class so they prepare answers.
                    </p>
                  </div>
                  <div className="bg-[#121216] border border-[#97ECFA]/50 p-5">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA] inline-flex items-center gap-1.5">
                      <Smartphone className="w-3.5 h-3.5" />
                      Studio SMS Practice &amp; Question Line
                    </p>
                    <p className="font-mono text-2xl font-extrabold text-white mt-1 tabular-nums">
                      {studioSmsNumber}
                    </p>
                    <p className="text-xs text-[#D4D4D8] mt-1">
                      Text minutes &amp; questions from{' '}
                      <span className="font-mono text-[#97ECFA]">{studentPhone || 'your saved cell phone'}</span>.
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
                    className="lg:col-span-6 bg-[#121216] border border-white/15 p-6 space-y-4"
                  >
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                        Option 1 · Log Inside Portal
                      </p>
                      <h2 className="font-display text-2xl font-extrabold text-white mt-0.5">
                        Log Practice Time &amp; Next-Lesson Questions
                      </h2>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-2">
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
                                ? 'border-[#97ECFA] bg-[#97ECFA] text-[#09090B]'
                                : 'border-white/20 bg-[#09090B] text-white'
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
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-sm text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                        What You Worked On (Repertoire / Exercises)
                      </label>
                      <input
                        value={practiceFocus}
                        onChange={(e) => setPracticeFocus(e.target.value)}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                        placeholder="e.g. Lip trills, Body Mapping ribs, first verse of audition cut"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                        Questions for Your Teacher Before Next Lesson
                      </label>
                      <textarea
                        rows={3}
                        value={practiceQuestion}
                        onChange={(e) => setPracticeQuestion(e.target.value)}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                        placeholder="Ask anything about high-note passaggio, breath pacing, acting choices, or song cuts..."
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                        Your Cell Phone (for 1h SMS Lesson Reminders &amp; Text Logging)
                      </label>
                      <input
                        value={studentPhone}
                        onChange={(e) => setStudentPhone(e.target.value)}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-sm text-white"
                        placeholder="(215) 555-0144"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={practiceBusy}
                      className="w-full bg-[#97ECFA] hover:bg-[#7DE2F4] py-2.5 text-sm font-extrabold text-[#09090B] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      {practiceBusy ? 'Saving...' : 'Log Practice & Question to Teacher Report'}
                    </button>
                  </form>

                  <form
                    onSubmit={handleSendPracticeSms}
                    className="lg:col-span-6 bg-[#121216] border border-white/15 p-6 space-y-4 flex flex-col justify-between"
                  >
                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#DED3BE]">
                          Option 2 · Text Message Practice &amp; Questions
                        </p>
                        <h2 className="font-display text-2xl font-extrabold text-white mt-0.5">
                          Text Studio SMS Number {studioSmsNumber}
                        </h2>
                        <p className="text-xs text-[#D4D4D8] mt-1 leading-relaxed">
                          Anytime after practicing, text your minutes and/or lesson questions directly from your phone to{' '}
                          <span className="font-mono font-bold text-[#97ECFA]">{studioSmsNumber}</span> (e.g.{' '}
                          <span className="font-mono text-[#DED3BE]">
                            &ldquo;30 min aria practice. Question: How do I keep vibrato steady on sustained Ab4?&rdquo;
                          </span>
                          ). Save your cell number below so incoming texts link automatically to your student report, or
                          send a text directly right here:
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                          Registered Cell Phone Number
                        </label>
                        <input
                          value={studentPhone}
                          onChange={(e) => setStudentPhone(e.target.value)}
                          className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-sm text-white"
                          placeholder="(215) 555-0144"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                          Practice / Question Text Message
                        </label>
                        <textarea
                          required
                          rows={4}
                          value={smsDraftBody}
                          onChange={(e) => setSmsDraftBody(e.target.value)}
                          className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                          placeholder="Example: 25 min breathing & vocalises. Question: Can we check the bridge belt in my pop song?"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={practiceBusy}
                      className="w-full border border-[#97ECFA] bg-[#97ECFA]/15 hover:bg-[#97ECFA]/25 py-2.5 text-sm font-extrabold text-[#97ECFA] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                      {practiceBusy ? 'Sending Text...' : `Send Text Log to ${studioSmsNumber}`}
                    </button>
                  </form>
                </div>

                {/* Automated Reminder Rules + Dispatched Log */}
                <div className="bg-[#121216] border border-white/15 p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/12 pb-3">
                    <div>
                      <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA] inline-flex items-center gap-1.5">
                        <Mail className="w-3.5 h-3.5" />
                        Automated Student Reminder &amp; Teacher Report Schedule
                      </p>
                      <h3 className="font-display text-xl font-extrabold text-white mt-0.5">
                        48h Email · 12h Practice Report · 1h Cell Phone SMS
                      </h3>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-[#D4D4D8]">
                    <div className="border border-white/12 bg-[#09090B] p-4 space-y-1">
                      <p className="font-bold text-[#97ECFA]">48 Hours Before Class (Email)</p>
                      <p className="leading-relaxed">
                        Emailed to <span className="font-mono text-white">{user.email}</span> with your Musician Video
                        Room portal link (or, for in-person lessons, a reminder to text Alize — or your assigned voice
                        teacher — for the address).
                      </p>
                    </div>
                    <div className="border border-white/12 bg-[#09090B] p-4 space-y-1">
                      <p className="font-bold text-[#DED3BE]">12 Hours Before Class (Teacher Report)</p>
                      <p className="leading-relaxed">
                        All minutes &amp; questions logged here or via SMS are compiled and emailed to your teacher so
                        they review your questions before class begins.
                      </p>
                    </div>
                    <div className="border border-white/12 bg-[#09090B] p-4 space-y-1">
                      <p className="font-bold text-[#97ECFA]">1 Hour Before Class (Cell Text SMS)</p>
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
                              <p className="text-[#A1A1AA] mt-0.5">{rem.messagePreview}</p>
                            )}
                          </div>
                          <span className="font-mono text-[#97ECFA] shrink-0">
                            {new Date(rem.sentAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Practice History Feed */}
                <div className="bg-[#121216] border border-white/15 p-6 space-y-4">
                  <h3 className="font-display text-2xl font-extrabold text-white">
                    Logged Practice Sessions &amp; Teacher Questions
                  </h3>
                  {practiceLogs.length === 0 ? (
                    <p className="text-sm text-[#A1A1AA]">
                      No practice entries logged yet. Log your warm-up minutes or ask a question above so it appears on
                      your next 12-hour pre-lesson teacher report.
                    </p>
                  ) : (
                    <div className="divide-y divide-white/12 border-y border-white/12">
                      {practiceLogs.map((entry) => (
                        <article key={entry.id} className="py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                              <span className="text-[#97ECFA] font-bold tabular-nums">
                                {entry.minutesPracticed} min
                              </span>
                              <span className="text-[#A1A1AA]">·</span>
                              <span className="border border-white/20 px-2 py-0.5 text-[11px] text-[#DED3BE]">
                                {entry.source === 'sms' ? 'Logged via Text / SMS' : 'Logged in Portal'}
                              </span>
                              <span className="text-[#A1A1AA] tabular-nums">
                                {new Date(entry.practicedAt).toLocaleString()}
                              </span>
                              {entry.includedInReportBookingId && (
                                <span className="text-[#4ADE80]">· Included in 12h Teacher Report ✓</span>
                              )}
                            </div>
                            <p className="text-sm font-bold text-white">{entry.focusSummary}</p>
                            {entry.questionsForTeacher && (
                              <div className="border border-[#97ECFA]/35 bg-[#09090B] p-3 text-xs text-[#E4E4E7]">
                                <strong className="text-[#97ECFA]">Question for Teacher:</strong>{' '}
                                {entry.questionsForTeacher}
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeletePracticeLog(entry.id)}
                            className="p-1.5 text-[#A1A1AA] hover:text-[#FCA5A5] shrink-0 cursor-pointer"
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
                {prepaidCredits.length > 0 && (
                  <div className="bg-[#121216] border border-[#97ECFA] p-5 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                          Prepaid 5-Lesson Pack Credits Available
                        </p>
                        <p className="text-xs text-[#D4D4D8] mt-0.5">
                          Schedule your remaining upfront flexible pack lessons anytime at $0.00 due.
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {prepaidCredits.map((cred) => (
                        <div
                          key={cred.id}
                          className="border border-white/15 bg-[#09090B] p-3.5 flex items-center justify-between gap-3"
                        >
                          <div>
                            <p className="font-bold text-sm text-white">{cred.serviceName}</p>
                            <p className="text-xs font-mono text-[#DED3BE]">
                              {cred.remainingCount} credit(s) left · {cred.format}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => onBookLesson(cred.serviceId)}
                            className="bg-[#97ECFA] hover:bg-[#7DE2F4] px-3.5 py-2 text-xs font-extrabold text-[#09090B] shrink-0 cursor-pointer"
                          >
                            Schedule Credit ($0 Due)
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Saved Helcim Card & 24h Billing Policy Banner */}
                <div className="bg-[#121216] border border-white/15 p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA] flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5" />
                      {savedPaymentMethod
                        ? `Saved Card in Helcim: ${savedPaymentMethod.brand} •••• ${savedPaymentMethod.last4} (Exp ${savedPaymentMethod.expMonth}/${savedPaymentMethod.expYear})`
                        : 'Helcim 24-Hour Policy & Weekly Billing'}
                    </p>
                    <p className="text-xs text-[#D4D4D8] max-w-3xl">
                      Cancel or reschedule free more than 24 hours before any lesson. Free 15-minute consultations carry
                      a $5.00 fee for no-shows or cancellations under 24 hours; recurring weekly slots require 24
                      hours&rsquo; notice for complimentary changes.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onBookLesson()}
                    className="bg-[#97ECFA] px-4 py-2 text-xs font-extrabold text-[#09090B] hover:bg-[#7DE2F4] shrink-0 cursor-pointer"
                  >
                    Schedule Additional Lesson
                  </button>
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

                <div className="bg-[#121216] border border-white/15 p-6 sm:p-8">
                  <div className="mb-6">
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Upcoming &amp; Past Lessons
                    </h2>
                    <p className="text-sm text-[#A1A1AA]">
                      Launch your high-fidelity Musician Video Studio or manage reschedules &gt;24 hours ahead.
                    </p>
                  </div>

                  {bookings.length === 0 ? (
                    <div className="border border-dashed border-white/20 p-8 text-center">
                      <Calendar className="w-8 h-8 text-[#97ECFA] mx-auto mb-3" />
                      <p className="text-sm font-bold text-white mb-1">No lessons booked yet</p>
                      <p className="text-xs text-[#A1A1AA] mb-4">
                        Reserve a voice lesson or complimentary 15-minute consultation to get your video studio link.
                      </p>
                      <button
                        type="button"
                        onClick={() => onBookLesson()}
                        className="bg-[#97ECFA] px-5 py-2 text-xs font-bold text-[#09090B] cursor-pointer"
                      >
                        Book a Lesson
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-white/12 border-y border-white/12">
                      {bookings.map((bk) => {
                        const isCancelled = bk.status === 'cancelled' || bk.status === 'no_show';
                        const isConsult = bk.serviceId === 'consult-15';
                        const hrsLeft = hoursUntilBooking(bk);
                        const canReschedule =
                          !isCancelled && hrsLeft > 24 && bk.paymentStatus !== 'charged_24h';
                        const canCancel =
                          !isCancelled &&
                          bk.paymentStatus !== 'charged_24h' &&
                          (hrsLeft > 24 || (isConsult && hrsLeft > 0));

                        let billingLabel = `$${bk.amountUsd} Paid`;
                        if (bk.paymentStatus === 'complimentary') billingLabel = 'Complimentary ($0)';
                        else if (bk.paymentStatus === 'cancelled_free') billingLabel = 'Cancelled Free (>24h)';
                        else if (bk.paymentStatus === 'fee_charged_5')
                          billingLabel = '$5.00 No-Show / <24h Cancellation Fee Charged';
                        else if (bk.paymentStatus === 'card_on_file_scheduled')
                          billingLabel = isConsult
                            ? 'Card Verified on File ($0 to attend · $5 <24h/no-show)'
                            : `$${bk.amountUsd} Card on File · Auto-Bill 24h Prior (Week ${bk.batchedWeekKey || ''})`;
                        else if (bk.paymentStatus === 'charged_24h')
                          billingLabel = `$${bk.amountUsd} Auto-Charged via Helcim${
                            bk.chargedBatchBookingIds && bk.chargedBatchBookingIds.length > 1
                              ? ` (${bk.chargedBatchBookingIds.length}-lesson Mon–Sun batch)`
                              : ''
                          }`;
                        else if (bk.paymentStatus === 'charge_failed') billingLabel = 'Auto-Charge Needs Attention';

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
                                <p className="text-xs font-mono text-[#DED3BE] tabular-nums">
                                  {bk.date} · {bk.startTime} – {bk.endTime} · {bk.format} · {bookingTypeLabel}
                                </p>
                                <h3
                                  className={`font-display text-xl font-bold ${
                                    isCancelled ? 'text-[#71717A] line-through' : 'text-white'
                                  }`}
                                >
                                  {bk.serviceName}
                                </h3>
                                <p className="text-xs text-[#A1A1AA]">
                                  with {bk.teacherName} ·{' '}
                                  <span className="text-[#97ECFA]">{billingLabel}</span>
                                </p>
                                {bk.rescheduledFrom && (
                                  <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                                    Rescheduled from {bk.rescheduledFrom}
                                  </p>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {canReschedule && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRescheduleTarget(bk);
                                      setRescheduleDate(upcomingDates[0]?.iso || bk.date);
                                      setConfirmCancelId(null);
                                      setBookingActionErr('');
                                    }}
                                    className="border border-white/25 px-3 py-2 text-xs font-bold text-[#DED3BE] hover:border-[#97ECFA] hover:text-[#97ECFA] inline-flex items-center gap-1.5 cursor-pointer"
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
                                  <span className="text-[11px] font-mono text-[#DED3BE] border border-white/15 px-2.5 py-1.5 inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3 text-[#97ECFA]" />
                                    Within 24h billing window
                                  </span>
                                )}

                                {!isCancelled && (
                                  <button
                                    type="button"
                                    onClick={() => onEnterStudioRoom(bk.roomId)}
                                    className="bg-[#97ECFA] px-5 py-2.5 text-xs font-bold text-[#09090B] hover:bg-[#7DE2F4] inline-flex items-center gap-2 cursor-pointer"
                                  >
                                    <Video className="w-4 h-4" />
                                    Join Musician Video Studio
                                  </button>
                                )}
                              </div>
                            </div>

                            {confirmCancelId === bk.id && (
                              <div className="border border-[#FCA5A5]/40 bg-[#09090B] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                                <p className="text-[#D4D4D8]">
                                  {hrsLeft <= 24 && isConsult ? (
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
                                    className="bg-[#FCA5A5] text-[#09090B] px-3.5 py-1.5 font-extrabold cursor-pointer"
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
                                    className="border border-white/20 px-3 py-1.5 text-[#D4D4D8] cursor-pointer"
                                  >
                                    Keep Lesson
                                  </button>
                                </div>
                              </div>
                            )}

                            {rescheduleTarget?.id === bk.id && (
                              <div className="border border-[#97ECFA]/40 bg-[#09090B] p-4 space-y-3 text-xs">
                                <div className="flex items-center justify-between">
                                  <p className="font-bold text-[#97ECFA]">
                                    Reschedule Lesson with {bk.teacherName} (&gt;24h Notice)
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => setRescheduleTarget(null)}
                                    className="text-[#A1A1AA] hover:text-white cursor-pointer"
                                  >
                                    Close
                                  </button>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                  <div>
                                    <label className="block text-[#D4D4D8] mb-1">Choose New Date</label>
                                    <select
                                      value={rescheduleDate}
                                      onChange={(e) => setRescheduleDate(e.target.value)}
                                      className="w-full border border-white/20 bg-[#121216] px-2.5 py-2 text-white"
                                    >
                                      {upcomingDates.map((d) => (
                                        <option key={d.iso} value={d.iso}>
                                          {d.label} ({d.iso})
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <div>
                                    <label className="block text-[#D4D4D8] mb-1">Open Calendar Times</label>
                                    {rescheduleSlotsLoading ? (
                                      <p className="text-[#A1A1AA] py-2">Loading slots...</p>
                                    ) : rescheduleSlots.length === 0 ? (
                                      <p className="text-[#A1A1AA] py-2">No openings on this date.</p>
                                    ) : (
                                      <div className="flex flex-wrap gap-1.5">
                                        {rescheduleSlots.map((slot) => (
                                          <button
                                            key={slot}
                                            type="button"
                                            onClick={() => setRescheduleTime(slot)}
                                            className={`border px-2.5 py-1.5 font-mono cursor-pointer ${
                                              rescheduleTime === slot
                                                ? 'border-[#97ECFA] bg-[#97ECFA] text-[#09090B] font-bold'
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
                                  className="bg-[#97ECFA] px-4 py-2 font-extrabold text-[#09090B] disabled:opacity-40 cursor-pointer"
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
              </div>
            )}

            {tab === 'notes' && (
              <div className="space-y-10">
                {toolboxSubmissions.length > 0 && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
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
                          className="border border-[#97ECFA] px-3.5 py-2 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/10 cursor-pointer"
                        >
                          Submit New Clip ($15)
                        </button>
                      )}
                    </div>
                    <div className="space-y-4">
                      {toolboxSubmissions.map((sub) => {
                        const videoSrc = sub.videoUrl.startsWith('/api/toolbox/video/')
                          ? `${sub.videoUrl}?accessToken=${encodeURIComponent(token)}`
                          : sub.videoUrl;
                        return (
                          <article key={sub.id} className="bg-[#121216] border border-white/15 p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                            <div className="lg:col-span-4">
                              {sub.videoUrl.startsWith('/api/toolbox/video/') ? (
                                <video src={videoSrc} controls playsInline className="w-full max-h-48 bg-black border border-white/12" />
                              ) : (
                                <a
                                  href={sub.videoUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-2 border border-[#97ECFA] px-3.5 py-2 text-xs font-bold text-[#97ECFA]"
                                >
                                  <Video className="w-4 h-4" />
                                  Open Video Link
                                </a>
                              )}
                            </div>
                            <div className="lg:col-span-8 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-mono text-[#DED3BE]">
                                  {new Date(sub.createdAt).toLocaleDateString()} · $15.00 Paid
                                </span>
                                <span className={`font-bold ${sub.status === 'reviewed' ? 'text-[#4ADE80]' : 'text-[#97ECFA]'}`}>
                                  {sub.status === 'reviewed'
                                    ? 'Critique Ready'
                                    : `24h Turnaround · Due ${new Date(sub.dueBy).toLocaleString()}`}
                                </span>
                              </div>
                              <h3 className="font-display text-lg font-bold text-white">
                                {sub.repertoireOrFocus} — {sub.exerciseTitle}
                              </h3>
                              {sub.alizeFeedback ? (
                                <div className="border border-[#97ECFA]/40 bg-[#09090B] p-3.5 text-xs text-white whitespace-pre-wrap leading-relaxed">
                                  <p className="font-bold text-[#97ECFA] mb-1">Feedback from Alize Francheska Rozsnyai</p>
                                  {sub.alizeFeedback}
                                </div>
                              ) : (
                                <p className="text-xs text-[#A1A1AA]">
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
                    <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                      Session Archives · Teacher Remarks &amp; Whiteboards Included
                    </p>
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Your Current &amp; Past Lesson Notes
                    </h2>
                  </div>

                  {lessonArchives.length === 0 ? (
                    <div className="bg-[#121216] border border-white/15 p-6 text-sm text-[#A1A1AA]">
                      Enter a Musician Video Studio lesson to take notes, receive automatic teacher remarks, and save whiteboards.
                    </div>
                  ) : (
                    <div className="space-y-6">
                      {lessonArchives.map((arch) => (
                        <article key={arch.roomId} className="bg-[#121216] border border-white/15 p-6 space-y-5">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/12 pb-4">
                            <div>
                              <p className="text-xs font-mono text-[#DED3BE]">
                                {arch.date} · with {arch.teacherName}
                              </p>
                              <h3 className="font-display text-2xl font-extrabold text-white">
                                {arch.serviceName}
                              </h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => downloadLessonNotesPackage(arch)}
                              className="bg-[#97ECFA] hover:bg-[#7DE2F4] px-4 py-2 text-xs font-bold text-[#09090B] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                            >
                              <Download className="w-4 h-4" />
                              Download Lesson Notes &amp; Whiteboards
                            </button>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                            <div className="lg:col-span-6 space-y-2">
                              <label className="block text-xs font-bold uppercase tracking-wider text-[#DED3BE]">
                                My Notes for This Lesson
                              </label>
                              <textarea
                                rows={4}
                                value={archiveDrafts[arch.roomId] ?? arch.studentNotes ?? ''}
                                onChange={(e) =>
                                  setArchiveDrafts((prev) => ({ ...prev, [arch.roomId]: e.target.value }))
                                }
                                className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#97ECFA]"
                                placeholder="Record vocal sensations, repertoire cues, and practice takeaways..."
                              />
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => void handleSaveArchiveNotes(arch.roomId)}
                                  className="border border-[#97ECFA] bg-[#97ECFA]/15 px-3 py-1.5 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/25 cursor-pointer"
                                >
                                  Save My Lesson Notes
                                </button>
                                {archiveSaveStatus[arch.roomId] && (
                                  <span className="text-xs text-[#97ECFA] inline-flex items-center gap-1">
                                    <Check className="w-3.5 h-3.5" />
                                    {archiveSaveStatus[arch.roomId]}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="lg:col-span-6 space-y-2">
                              <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA]">
                                Teacher Remarks (Auto-Synced)
                              </p>
                              {arch.teacherRemarks.length === 0 ? (
                                <p className="text-xs text-[#A1A1AA] border border-white/10 bg-[#09090B] p-4">
                                  Teacher remarks posted during or after your lesson automatically appear here.
                                </p>
                              ) : (
                                <div className="space-y-2 max-h-48 overflow-y-auto">
                                  {arch.teacherRemarks.map((rem) => (
                                    <div key={rem.id} className="border-l-2 border-[#97ECFA] bg-[#09090B] p-3 text-xs">
                                      <p className="font-bold text-[#DED3BE] mb-0.5">
                                        {rem.author} · {new Date(rem.createdAt).toLocaleDateString()}
                                      </p>
                                      <p className="text-white/95 whitespace-pre-wrap">{rem.text}</p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          {(arch.aiStructuredNotes || arch.aiTranscript) && (
                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 border-t border-white/10 pt-4">
                              {arch.aiStructuredNotes && (
                                <div className="bg-[#09090B] border border-white/12 p-4 space-y-1.5">
                                  <p className="text-xs font-bold text-[#97ECFA]">AI Full Written Lesson Notes</p>
                                  <p className="text-xs text-white/90 whitespace-pre-wrap leading-relaxed">
                                    {arch.aiStructuredNotes}
                                  </p>
                                </div>
                              )}
                              {arch.aiTranscript && (
                                <div className="bg-[#09090B] border border-white/12 p-4 space-y-1.5">
                                  <p className="text-xs font-bold text-[#DED3BE]">Session Audio Transcript</p>
                                  <p className="text-xs text-[#D4D4D8] whitespace-pre-wrap max-h-52 overflow-y-auto">
                                    {arch.aiTranscript}
                                  </p>
                                </div>
                              )}
                            </div>
                          )}

                          {arch.whiteboards.length > 0 && (
                            <div className="border-t border-white/10 pt-4 space-y-3">
                              <p className="text-xs font-bold text-[#97ECFA]">
                                Whiteboards Saved During This Lesson ({arch.whiteboards.length})
                              </p>
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {arch.whiteboards.map((wb) => (
                                  <div key={wb.id} className="border border-white/15 bg-[#09090B] p-3 space-y-2">
                                    <p className="text-xs font-bold text-[#DED3BE]">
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
                    className="lg:col-span-5 bg-[#121216] border border-white/15 p-6 space-y-4 h-fit"
                  >
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Log General Practice Journal
                    </h2>
                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Note Title</label>
                      <input
                        required
                        value={noteTitle}
                        onChange={(e) => setNoteTitle(e.target.value)}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                        placeholder="e.g. Breath support on F5 onset"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Focus Area</label>
                      <select
                        value={noteCategory}
                        onChange={(e) => setNoteCategory(e.target.value as StudentNote['category'])}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                      >
                        <option value="technique">Vocal Technique</option>
                        <option value="body_mapping">Body Mapping</option>
                        <option value="repertoire">Repertoire &amp; Acting</option>
                        <option value="practice_goal">Weekly Practice Goal</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Observations &amp; Cues</label>
                      <textarea
                        required
                        rows={4}
                        value={noteContent}
                        onChange={(e) => setNoteContent(e.target.value)}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                        placeholder="Write down physical sensations, vowel modifications, or takeaways..."
                      />
                    </div>
                    <button
                      type="submit"
                      className="w-full bg-[#97ECFA] py-2.5 text-sm font-bold text-[#09090B] hover:bg-[#7DE2F4] inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      Save Private Note
                    </button>
                  </form>

                  <div className="lg:col-span-7 space-y-4">
                    {notes.length === 0 ? (
                      <div className="bg-[#121216] border border-white/15 p-8 text-center text-sm text-[#A1A1AA]">
                        No standalone practice notes yet. Use the form on the left for general warm-up logs.
                      </div>
                    ) : (
                      notes.map((n) => (
                        <article key={n.id} className="bg-[#121216] border border-white/15 p-5">
                          <div className="flex items-start justify-between gap-4">
                            <div>
                              <p className="text-xs text-[#97ECFA] font-bold mb-1">
                                {n.category.replace('_', ' ')} ·{' '}
                                <span className="font-mono text-[#A1A1AA]">
                                  {new Date(n.createdAt).toLocaleDateString()}
                                </span>
                              </p>
                              <h3 className="font-display text-xl font-bold text-white">{n.title}</h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleDeleteNote(n.id)}
                              className="p-1 text-[#A1A1AA] hover:text-[#97ECFA] cursor-pointer"
                              aria-label="Delete note"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                          <p className="text-sm text-[#D4D4D8] mt-2 whitespace-pre-wrap leading-relaxed">
                            {n.content}
                          </p>
                        </article>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}

            {tab === 'forum' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
                <form
                  onSubmit={handleCreatePost}
                  className="lg:col-span-5 bg-[#121216] border border-white/15 p-6 space-y-4 h-fit"
                >
                  <div>
                    <h2 className="font-display text-2xl font-extrabold text-white">
                      Studio Community Forum
                    </h2>
                    <p className="text-xs text-[#A1A1AA] mt-1">
                      Privacy-protected: your posts display only as <strong className="text-white">{user.displayName}</strong>.
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Topic</label>
                    <select
                      value={forumTopic}
                      onChange={(e) => setForumTopic(e.target.value as ForumPost['topic'])}
                      className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                    >
                      <option value="Progress Win">Progress Win</option>
                      <option value="Body Mapping">Body Mapping</option>
                      <option value="Audition Prep">Audition Prep</option>
                      <option value="Ear Training">Ear Training</option>
                      <option value="General">General</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Share with Studio Peers</label>
                    <textarea
                      required
                      rows={4}
                      value={forumContent}
                      onChange={(e) => setForumContent(e.target.value)}
                      className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-sm text-white"
                      placeholder="Celebrate a breakthrough, share an audition reflection, or encourage fellow singers..."
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full bg-[#97ECFA] py-2.5 text-sm font-bold text-[#09090B] hover:bg-[#7DE2F4] cursor-pointer"
                  >
                    Post as {user.displayName}
                  </button>
                </form>

                <div className="lg:col-span-7 space-y-4">
                  {forumPosts.map((post) => (
                    <article key={post.id} className="bg-[#121216] border border-white/15 p-5">
                      <div className="flex items-center justify-between text-xs text-[#A1A1AA] mb-2">
                        <span>
                          <strong className="text-white">{post.authorDisplay}</strong>
                          {post.authorRole !== 'student' ? ' · Studio Faculty' : ''} · {post.topic}
                        </span>
                        <span className="font-mono">{new Date(post.createdAt).toLocaleDateString()}</span>
                      </div>
                      <p className="text-sm text-[#E4E4E7] leading-relaxed mb-3">{post.content}</p>
                      <button
                        type="button"
                        onClick={() => void handleLikePost(post.id)}
                        className="inline-flex items-center gap-1.5 text-xs text-[#A1A1AA] hover:text-[#97ECFA] cursor-pointer"
                      >
                        <Heart className="w-3.5 h-3.5" />
                        <span className="font-mono tabular-nums">{post.likes}</span>
                      </button>
                    </article>
                  ))}
                </div>
              </div>
            )}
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
