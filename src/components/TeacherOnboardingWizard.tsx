import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  GoogleCalendarSummary,
  TeacherBreak,
  TeacherProfile,
  TeacherTimeOff,
  WeeklyHoursDay,
  WorkingPeriod,
} from '../types.ts';
import { ApiUnavailableError, safeFetchJson } from '../utils/apiClient.ts';
import {
  firebaseSaveTeacherSchedule,
  isFirebaseSessionToken,
} from '../utils/firebaseAuthService.ts';
import {
  connectGoogleWorkspaceAccount,
  fetchUserGoogleCalendars,
  getConnectedGoogleEmail,
  getGoogleWorkspaceToken,
} from '../utils/googleWorkspace.ts';

interface TeacherOnboardingWizardProps {
  token: string;
  teacher: TeacherProfile;
  onUpdated: (updated: TeacherProfile) => void;
  onClose: () => void;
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

export function TeacherOnboardingWizard({
  token,
  teacher,
  onUpdated,
  onClose,
}: TeacherOnboardingWizardProps) {
  const [step, setStep] = useState<number>(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Step 1: Profile
  const [name, setName] = useState(teacher.name || '');
  const [title, setTitle] = useState(teacher.title || 'Voice Teacher');
  const [phone, setPhone] = useState(teacher.phone || '');
  const [calendarEmail, setCalendarEmail] = useState(teacher.calendarEmail || '');
  const [timeZone, setTimeZone] = useState(teacher.timeZone || 'America/New_York');
  const [teachesInPerson, setTeachesInPerson] = useState(teacher.teachesInPerson !== false);
  const [bio, setBio] = useState(teacher.bio || '');
  const [specialtiesText, setSpecialtiesText] = useState((teacher.specialties || []).join(', '));
  const [imageUrl, setImageUrl] = useState(
    teacher.imageUrl || '/assets/aistudio/Alize_Francheska_Rozsnyai_-_EA_Headshot__48d8d7f0.jpg'
  );

  // Step 2-4: Google Calendar
  const [oauthStatus, setOauthStatus] = useState<{
    serverOAuthConfigured: boolean;
    authUrl?: string;
  } | null>(null);
  const [calendars, setCalendars] = useState<GoogleCalendarSummary[]>(
    teacher.googleCalendar?.availableCalendars || []
  );
  const [selectedCalId, setSelectedCalId] = useState(
    teacher.googleCalendar?.calendarId || 'primary'
  );
  const [googleBusy, setGoogleBusy] = useState(false);

  // Step 5: Weekly hours (multi-period)
  const [weeklyHours, setWeeklyHours] = useState<WeeklyHoursDay[]>(
    (teacher.weeklyHours || []).map((d) => ({
      ...d,
      periods: normalizePeriods(d),
    }))
  );

  // Step 6: Breaks
  const [breaks, setBreaks] = useState<TeacherBreak[]>(teacher.breaks || []);
  const [newBreak, setNewBreak] = useState({
    title: 'Lunch / Vocal Rest',
    isRecurring: true,
    dayIndex: 1,
    date: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    startTime: '12:30',
    endTime: '13:30',
  });

  // Step 7: Time Off
  const [timeOff, setTimeOff] = useState<TeacherTimeOff[]>(teacher.timeOff || []);
  const [newTimeOff, setNewTimeOff] = useState({
    title: 'Performance / Travel / Holiday',
    category: 'vacation' as TeacherTimeOff['category'],
    startDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
    allDay: true,
    startTime: '09:00',
    endTime: '17:00',
  });

  useEffect(() => {
    if (isFirebaseSessionToken(token)) return;
    safeFetchJson<{ serverOAuthConfigured?: boolean; authUrl?: string }>(
      `/api/teacher/google/oauth-config?teacherId=${encodeURIComponent(teacher.id)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    )
      .then((d) => {
        if (d && 'serverOAuthConfigured' in d) {
          setOauthStatus({
            serverOAuthConfigured: Boolean(d.serverOAuthConfigured),
            authUrl: d.authUrl,
          });
        }
      })
      .catch(() => {});
  }, [teacher.id, token]);

  const handleLoadGoogleCalendars = async () => {
    setGoogleBusy(true);
    setError('');
    try {
      const gToken = getGoogleWorkspaceToken();
      if (isFirebaseSessionToken(token) && gToken) {
        const cals = await fetchUserGoogleCalendars(gToken);
        setCalendars(cals);
        setNotice(`Loaded ${cals.length} Google calendar(s).`);
        return;
      }
      const data = await safeFetchJson<{ calendars?: GoogleCalendarSummary[]; teacher?: TeacherProfile }>(
        '/api/teacher/google/calendars',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            teacherId: teacher.id,
            googleAccessToken: gToken || undefined,
          }),
        }
      );
      setCalendars(data.calendars || []);
      if (data.teacher?.googleCalendar?.calendarId) {
        setSelectedCalId(data.teacher.googleCalendar.calendarId);
      }
      if (data.teacher) onUpdated(data.teacher);
      setNotice(`Loaded ${(data.calendars || []).length} Google calendar(s).`);
    } catch (err) {
      const gToken = getGoogleWorkspaceToken();
      if (err instanceof ApiUnavailableError && gToken) {
        const cals = await fetchUserGoogleCalendars(gToken).catch(() => []);
        setCalendars(cals);
        setNotice(`Loaded ${cals.length} Google calendar(s).`);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to fetch calendars.');
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleConnectGoogleAccount = async () => {
    setGoogleBusy(true);
    setError('');
    setNotice('');
    try {
      if (oauthStatus?.serverOAuthConfigured && oauthStatus.authUrl) {
        window.location.href = oauthStatus.authUrl;
        return;
      }
      const { accessToken, email } = await connectGoogleWorkspaceAccount(calendarEmail || undefined);
      setCalendarEmail(email);

      if (isFirebaseSessionToken(token)) {
        const cals = await fetchUserGoogleCalendars(accessToken).catch(() => []);
        setCalendars(cals);
        setNotice(`Connected Google Calendar account (${email}). Choose your calendar below.`);
        setStep(4);
        return;
      }

      try {
        const calData = await safeFetchJson<{ calendars?: GoogleCalendarSummary[]; teacher?: TeacherProfile }>(
          '/api/teacher/google/calendars',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              teacherId: teacher.id,
              googleAccessToken: accessToken,
            }),
          }
        );
        if (Array.isArray(calData.calendars)) {
          setCalendars(calData.calendars);
          if (calData.teacher) onUpdated(calData.teacher);
        }
      } catch (err) {
        if (err instanceof ApiUnavailableError) {
          const cals = await fetchUserGoogleCalendars(accessToken).catch(() => []);
          setCalendars(cals);
        } else {
          throw err;
        }
      }
      setNotice(`Connected Google Workspace account (${email}). Choose your calendar below.`);
      setStep(4);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Google authorization was cancelled or requires OAuth Client credentials.'
      );
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSelectGoogleCalendar = async (calId: string) => {
    setSelectedCalId(calId);
    const cal = calendars.find((c) => c.id === calId);
    const gToken = getGoogleWorkspaceToken();
    setGoogleBusy(true);
    setError('');
    try {
      if (isFirebaseSessionToken(token)) {
        setNotice(`Selected "${cal?.summary || calId}" for sync.`);
        return;
      }
      const data = await safeFetchJson<{ teacher?: TeacherProfile }>('/api/teacher/google/select-calendar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          teacherId: teacher.id,
          calendarId: calId,
          calendarName: cal?.summary || calId,
          googleAccessToken: gToken || undefined,
        }),
      });
      if (data.teacher) onUpdated(data.teacher);
      setNotice(`Selected "${cal?.summary || calId}" for 2-way sync.`);
    } catch (err) {
      if (err instanceof ApiUnavailableError) {
        setNotice(`Selected "${cal?.summary || calId}" for sync.`);
      } else {
        setError(err instanceof Error ? err.message : 'Could not save calendar choice.');
      }
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSaveWizardProgress = async (markCompleted = false) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const cleanedHours: WeeklyHoursDay[] = weeklyHours.map((d) => {
        const periods = normalizePeriods(d);
        return {
          ...d,
          startTime: periods[0]?.startTime || d.startTime || '10:00',
          endTime: periods[periods.length - 1]?.endTime || d.endTime || '18:00',
          periods,
        };
      });
      const specialties = specialtiesText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const scheduleUpdates = {
        name,
        title,
        phone,
        calendarEmail,
        timeZone,
        teachesInPerson,
        bio,
        specialties,
        imageUrl,
        weeklyHours: cleanedHours,
        breaks,
        timeOff,
        wizardCompleted: markCompleted ? true : teacher.wizardCompleted,
      };

      if (isFirebaseSessionToken(token)) {
        const savedTeacher = await firebaseSaveTeacherSchedule(teacher.id, scheduleUpdates);
        onUpdated(savedTeacher);
      } else {
        try {
          const data = await safeFetchJson<{ teacher?: TeacherProfile }>('/api/teacher/schedule', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              teacherId: teacher.id,
              ...scheduleUpdates,
            }),
          });
          if (data.teacher) onUpdated(data.teacher);
        } catch (err) {
          if (err instanceof ApiUnavailableError) {
            const savedTeacher = await firebaseSaveTeacherSchedule(teacher.id, scheduleUpdates);
            onUpdated(savedTeacher);
          } else {
            throw err;
          }
        }
      }

      setNotice(
        markCompleted
          ? 'Setup Wizard complete! Your teaching calendar and availability are now live.'
          : 'Progress saved.'
      );
      if (markCompleted) {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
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
      startTime: !newTimeOff.allDay ? newTimeOff.startTime : undefined,
      endTime: !newTimeOff.allDay ? newTimeOff.endTime : undefined,
    };
    setTimeOff((prev) => [item, ...prev]);
  };

  const connectedEmailDisplay =
    teacher.googleConnectedEmail ||
    teacher.googleCalendar?.email ||
    getConnectedGoogleEmail() ||
    null;

  const STEP_TITLES = [
    'Profile & Timezone',
    'Connect Google',
    'Calendar Permissions',
    'Choose Calendar',
    'Working Hours',
    'Breaks',
    'Time Off & Holidays',
    'Review & Publish',
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wizard-title"
    >
      <div className="w-full max-w-4xl bg-[#0E121A] border border-white/20 max-h-[92vh] flex flex-col text-white">
        <div className="px-6 py-5 border-b border-white/15 bg-[#06080D] flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
              Teacher Onboarding &amp; Availability Setup · Step {step} of 8
            </p>
            <h2 id="wizard-title" className="font-display text-2xl font-extrabold text-white">
              {STEP_TITLES[step - 1]} — {teacher.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#B3A996] hover:text-white cursor-pointer"
            aria-label="Close setup wizard"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-6 py-3 border-b border-white/10 bg-[#06080D] grid grid-cols-4 sm:grid-cols-8 gap-1.5 text-[11px] font-mono">
          {STEP_TITLES.map((label, idx) => {
            const num = idx + 1;
            const active = step === num;
            const done = step > num;
            return (
              <button
                key={label}
                type="button"
                onClick={() => setStep(num)}
                className={`px-2 py-1.5 text-left border truncate cursor-pointer ${
                  active
                    ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D] font-bold'
                    : done
                    ? 'border-[#4ADE80]/50 bg-[#4ADE80]/10 text-[#86EFAC]'
                    : 'border-white/10 text-[#B3A996] hover:border-white/30'
                }`}
              >
                0{num}. {label.split(' ')[0]}
              </button>
            );
          })}
        </div>

        <div className="p-6 sm:p-8 overflow-y-auto flex-1 space-y-5 text-sm">
          {error && (
            <div className="border border-[#FCA5A5]/50 bg-[#7F1D1D]/30 p-3 text-xs text-[#FCA5A5] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="border border-[#4ADE80]/40 bg-[#166534]/25 p-3 text-xs text-[#86EFAC] flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <p className="text-xs text-[#B3A996]">
                Confirm your public teacher profile, reminder email, SMS cell phone, and local IANA timezone.
                All availability slots, lesson reminders, and exact 24-hour Helcim charges calculate in this timezone.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Display Name</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Studio Title</label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Calendar &amp; Reminder Email</label>
                  <input
                    type="email"
                    value={calendarEmail}
                    onChange={(e) => setCalendarEmail(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                    Teacher Cell Phone (In-Person Address Texts)
                  </label>
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                    placeholder="(484) 474-0883"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Primary Timezone (DST-Aware)</label>
                  <select
                    value={timeZone}
                    onChange={(e) => setTimeZone(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-white"
                  >
                    {COMMON_TIMEZONES.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Profile Photo URL</label>
                  <input
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 font-mono text-xs text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Specialties (comma-separated)</label>
                <input
                  value={specialtiesText}
                  onChange={(e) => setSpecialtiesText(e.target.value)}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                  placeholder="Body Mapping, Classical, Pop, Musical Theatre"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Teaching Bio</label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white"
                />
              </div>
              <label className="flex items-center gap-2.5 text-xs text-[#DCD3C2] cursor-pointer">
                <input
                  type="checkbox"
                  checked={teachesInPerson}
                  onChange={(e) => setTeachesInPerson(e.target.checked)}
                />
                <span>Available for In-Person West Philadelphia lessons (in addition to Online Studio)</span>
              </label>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="border border-white/15 bg-[#06080D] p-5 space-y-3">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="font-bold text-white flex items-center gap-2">
                      <Calendar className="w-4 h-4 text-[#E8B954]" />
                      Google Calendar Account Status
                    </p>
                    <p className="text-xs text-[#B3A996] mt-1">
                      Connected account:{' '}
                      <span className="font-mono text-[#F5E7C8]">
                        {connectedEmailDisplay || 'Not connected yet'}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={googleBusy}
                    onClick={() => void handleConnectGoogleAccount()}
                    className="bg-[#E8B954] hover:bg-[#F7D986] px-4 py-2 text-xs font-extrabold text-[#06080D] cursor-pointer shrink-0"
                  >
                    {connectedEmailDisplay ? 'Reconnect My Google Calendar' : 'Connect My Google Calendar'}
                  </button>
                </div>

                {!oauthStatus?.serverOAuthConfigured && (
                  <div className="border border-[#F5E7C8]/30 bg-[#0E121A] p-3 text-xs text-[#F5E7C8] space-y-1">
                    <p className="font-bold text-white">Server OAuth Keys Notice</p>
                    <p>
                      To enable persistent background refresh-token 2-way sync, set{' '}
                      <span className="font-mono">GOOGLE_OAUTH_CLIENT_ID</span> and{' '}
                      <span className="font-mono">GOOGLE_OAUTH_CLIENT_SECRET</span> in AI Studio Secrets with redirect
                      URI <span className="font-mono text-[#E8B954]">/api/auth/google/callback</span>. You can click
                      Connect Google Calendar to test browser OAuth or proceed to set your hours directly.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="border border-white/15 bg-[#06080D] p-5 space-y-3 text-xs leading-relaxed text-[#DCD3C2]">
                <p className="font-bold text-sm text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#E8B954]" />
                  2-Way Google Calendar Sync Permissions &amp; Privacy Guarantee
                </p>
                <ul className="space-y-2 list-disc pl-5">
                  <li>
                    <strong className="text-white">Inbound Busy Protection:</strong> External personal events on your
                    selected Google Calendar automatically block those times on the public booking calendar.
                  </li>
                  <li>
                    <strong className="text-white">Outbound Lesson Publishing:</strong> Confirmed Vocal Mastery lessons
                    create events on your Google Calendar without exposing payment or PII fields.
                  </li>
                  <li>
                    <strong className="text-white">2-Way Move &amp; Cancellation Sync:</strong> Moving or cancelling a
                    tagged Vocal Mastery lesson in Google Calendar updates your studio booking and recalculates the
                    exact 24-hour Helcim payment schedule timestamp.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-bold text-white">Choose Target Google Calendar</p>
                  <p className="text-xs text-[#B3A996]">
                    Pick the exact calendar where studio lessons are pushed and personal busy blocks are read from.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => void handleLoadGoogleCalendars()}
                  className="border border-[#E8B954] px-3 py-1.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/15 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${googleBusy ? 'animate-spin' : ''}`} />
                  Refresh Calendars
                </button>
              </div>

              {calendars.length === 0 ? (
                <div className="border border-dashed border-white/20 bg-[#06080D] p-5 text-xs text-[#B3A996]">
                  No Google calendar list loaded yet. If you connected Google in Step 2, click &ldquo;Refresh Calendars&rdquo;
                  above, or keep <span className="font-mono text-white">primary</span> and proceed to Step 5.
                </div>
              ) : (
                <div className="divide-y divide-white/12 border border-white/15 bg-[#06080D]">
                  {calendars.map((cal) => {
                    const active = cal.id === selectedCalId;
                    return (
                      <button
                        key={cal.id}
                        type="button"
                        onClick={() => void handleSelectGoogleCalendar(cal.id)}
                        className={`w-full px-4 py-3 flex items-center justify-between text-left cursor-pointer ${
                          active ? 'bg-[#E8B954]/15 text-white' : 'hover:bg-white/5 text-[#DCD3C2]'
                        }`}
                      >
                        <div>
                          <p className="font-bold text-sm">{cal.summary}</p>
                          <p className="text-[11px] font-mono text-[#B3A996]">
                            {cal.primary ? 'Primary · ' : ''}
                            {cal.timeZone || timeZone} · {cal.accessRole || 'writer'}
                          </p>
                        </div>
                        {active && <Check className="w-4 h-4 text-[#E8B954]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div>
                <p className="font-bold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#E8B954]" />
                  Weekly Working Hours &amp; Split Shifts ({timeZone})
                </p>
                <p className="text-xs text-[#B3A996]">
                  Support multiple open periods per day (e.g., 09:00–12:00 morning + 15:00–20:00 afternoon/evening).
                </p>
              </div>

              <div className="divide-y divide-white/12 border border-white/15 bg-[#06080D] px-4">
                {weeklyHours.map((day, dIdx) => {
                  const periods = normalizePeriods(day);
                  return (
                    <div key={day.dayIndex} className="py-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <label className="flex items-center gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={day.enabled}
                            onChange={(e) =>
                              setWeeklyHours((prev) =>
                                prev.map((x, i) => (i === dIdx ? { ...x, enabled: e.target.checked } : x))
                              )
                            }
                          />
                          <span className={day.enabled ? 'font-bold text-white' : 'text-[#8B806C]'}>
                            {day.dayName}
                          </span>
                        </label>
                        {day.enabled && (
                          <button
                            type="button"
                            onClick={() => addWorkingPeriod(dIdx)}
                            className="text-xs font-bold text-[#E8B954] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Split Shift
                          </button>
                        )}
                      </div>

                      {day.enabled && (
                        <div className="pl-6 space-y-2">
                          {periods.map((p, pIdx) => (
                            <div key={p.id || pIdx} className="flex flex-wrap items-center gap-2 font-mono text-xs">
                              <input
                                type="time"
                                value={p.startTime}
                                onChange={(e) => updatePeriod(dIdx, pIdx, 'startTime', e.target.value)}
                                className="border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                              />
                              <span className="text-[#B3A996]">to</span>
                              <input
                                type="time"
                                value={p.endTime}
                                onChange={(e) => updatePeriod(dIdx, pIdx, 'endTime', e.target.value)}
                                className="border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                              />
                              {periods.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removePeriod(dIdx, pIdx)}
                                  className="p-1 text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                                  aria-label="Remove shift"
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
          )}

          {step === 6 && (
            <div className="space-y-4">
              <p className="text-xs text-[#B3A996]">
                Add daily lunch breaks, vocal rest windows, or one-off rehearsals. Students cannot book overlapping breaks.
              </p>
              <div className="border border-white/15 bg-[#06080D] p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs items-end">
                <div className="sm:col-span-2">
                  <label className="block text-[#DCD3C2] mb-1">Break Title</label>
                  <input
                    value={newBreak.title}
                    onChange={(e) => setNewBreak((p) => ({ ...p, title: e.target.value }))}
                    className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="block text-[#DCD3C2] mb-1">Type</label>
                  <select
                    value={newBreak.isRecurring ? 'weekly' : 'date'}
                    onChange={(e) => setNewBreak((p) => ({ ...p, isRecurring: e.target.value === 'weekly' }))}
                    className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                  >
                    <option value="weekly">Weekly</option>
                    <option value="date">Specific Date</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[#DCD3C2] mb-1">{newBreak.isRecurring ? 'Weekday' : 'Date'}</label>
                  {newBreak.isRecurring ? (
                    <select
                      value={newBreak.dayIndex}
                      onChange={(e) => setNewBreak((p) => ({ ...p, dayIndex: Number(e.target.value) }))}
                      className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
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
                      className="w-full border border-white/20 bg-[#0E121A] px-2 py-1.5 font-mono text-white"
                    />
                  )}
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="time"
                    value={newBreak.startTime}
                    onChange={(e) => setNewBreak((p) => ({ ...p, startTime: e.target.value }))}
                    className="w-1/2 border border-white/20 bg-[#0E121A] px-1.5 py-1.5 font-mono text-white"
                  />
                  <input
                    type="time"
                    value={newBreak.endTime}
                    onChange={(e) => setNewBreak((p) => ({ ...p, endTime: e.target.value }))}
                    className="w-1/2 border border-white/20 bg-[#0E121A] px-1.5 py-1.5 font-mono text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddBreak}
                  className="bg-[#E8B954] text-[#06080D] py-2 font-bold cursor-pointer"
                >
                  + Add Break
                </button>
              </div>

              <div className="divide-y divide-white/12 border border-white/15 bg-[#06080D] px-4">
                {breaks.length === 0 ? (
                  <p className="py-4 text-xs text-[#B3A996]">No breaks added yet.</p>
                ) : (
                  breaks.map((b) => (
                    <div key={b.id} className="py-3 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold text-white">{b.title}</p>
                        <p className="font-mono text-[#F5E7C8]">
                          {b.isRecurring && typeof b.dayIndex === 'number'
                            ? `Every ${DAY_NAMES[b.dayIndex]}`
                            : b.date}{' '}
                          · {b.startTime}–{b.endTime}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setBreaks((prev) => prev.filter((x) => x.id !== b.id))}
                        className="p-1 text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {step === 7 && (
            <div className="space-y-4">
              <p className="text-xs text-[#B3A996]">
                Schedule vacations, opera contracts, concerts, or studio holidays to block entire date ranges.
              </p>
              <div className="border border-white/15 bg-[#06080D] p-4 grid grid-cols-1 sm:grid-cols-5 gap-3 text-xs items-end">
                <div>
                  <label className="block text-[#DCD3C2] mb-1">Start Date</label>
                  <input
                    type="date"
                    value={newTimeOff.startDate}
                    onChange={(e) => setNewTimeOff((p) => ({ ...p, startDate: e.target.value }))}
                    className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[#DCD3C2] mb-1">End Date</label>
                  <input
                    type="date"
                    value={newTimeOff.endDate}
                    onChange={(e) => setNewTimeOff((p) => ({ ...p, endDate: e.target.value }))}
                    className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="block text-[#DCD3C2] mb-1">Category</label>
                  <select
                    value={newTimeOff.category}
                    onChange={(e) =>
                      setNewTimeOff((p) => ({ ...p, category: e.target.value as TeacherTimeOff['category'] }))
                    }
                    className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                  >
                    <option value="vacation">Vacation</option>
                    <option value="holiday">Holiday</option>
                    <option value="personal">Personal</option>
                    <option value="other">Performance / Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[#DCD3C2] mb-1">Title / Reason</label>
                  <input
                    value={newTimeOff.title}
                    onChange={(e) => setNewTimeOff((p) => ({ ...p, title: e.target.value }))}
                    className="w-full border border-white/20 bg-[#0E121A] px-2.5 py-1.5 text-white"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddTimeOff}
                  className="bg-[#E8B954] text-[#06080D] py-2 font-bold cursor-pointer"
                >
                  + Add Time Off
                </button>
                <label className="sm:col-span-5 flex items-center gap-2 text-[#DCD3C2] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTimeOff.allDay}
                    onChange={(e) => setNewTimeOff((p) => ({ ...p, allDay: e.target.checked }))}
                  />
                  <span>All Day across date range</span>
                </label>
              </div>

              <div className="divide-y divide-white/12 border border-white/15 bg-[#06080D] px-4">
                {timeOff.length === 0 ? (
                  <p className="py-4 text-xs text-[#B3A996]">No time off periods scheduled.</p>
                ) : (
                  timeOff.map((tOff) => (
                    <div key={tOff.id} className="py-3 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold text-white">
                          {tOff.title} ({tOff.category})
                        </p>
                        <p className="font-mono text-[#F5E7C8]">
                          {tOff.startDate} to {tOff.endDate} (
                          {tOff.allDay ? 'All Day' : `${tOff.startTime}–${tOff.endTime}`})
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTimeOff((prev) => prev.filter((x) => x.id !== tOff.id))}
                        className="p-1 text-[#B3A996] hover:text-[#FCA5A5] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {step === 8 && (
            <div className="space-y-4">
              <div className="border border-[#E8B954]/50 bg-[#06080D] p-5 space-y-3 text-xs">
                <p className="font-bold text-sm text-[#E8B954] flex items-center gap-2">
                  <Sparkles className="w-4 h-4" />
                  Ready to Publish Your Studio Calendar
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[#DCD3C2]">
                  <div>
                    <p className="text-[#B3A996]">Teacher &amp; Timezone</p>
                    <p className="font-bold text-white">
                      {name} · <span className="font-mono">{timeZone}</span>
                    </p>
                  </div>
                  <div>
                    <p className="text-[#B3A996]">Google Calendar</p>
                    <p className="font-bold text-white">
                      {connectedEmailDisplay ? `${connectedEmailDisplay} (${selectedCalId})` : 'Studio Local Hours (Optional Sync Later)'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#B3A996]">Active Teaching Days</p>
                    <p className="font-bold text-white">
                      {weeklyHours.filter((d) => d.enabled).map((d) => d.dayName.slice(0, 3)).join(', ') || 'None'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#B3A996]">Breaks &amp; Time Off</p>
                    <p className="font-bold text-white">
                      {breaks.length} break(s) · {timeOff.length} time-off range(s)
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/15 bg-[#06080D] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => Math.max(1, s - 1))}
                className="border border-white/20 px-4 py-2 text-xs font-bold text-[#DCD3C2] hover:text-white inline-flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                Back
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveWizardProgress(false)}
              className="border border-white/25 px-4 py-2 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Draft'}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {step < 8 ? (
              <button
                type="button"
                onClick={() => setStep((s) => Math.min(8, s + 1))}
                className="bg-[#E8B954] hover:bg-[#F7D986] px-5 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1 cursor-pointer"
              >
                Next Step
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveWizardProgress(true)}
                className="bg-[#E8B954] hover:bg-[#F7D986] px-6 py-2.5 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                {saving ? 'Publishing...' : 'Finish & Launch My Calendar'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
