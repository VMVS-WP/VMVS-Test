import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import type { BlockedTimeSlot, BookingRecord, GoogleCalendarSummary } from '../types.ts';
import { auth, syncSignedInUserToFirestore } from './firebase.ts';

const LOGIN_AND_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];

const CALENDAR_SYNC_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/userinfo.email',
];

// Keep Google OAuth access token strictly in JS memory (never localStorage/sessionStorage)
let memoryGoogleAccessToken: string | null = null;
let memoryGoogleEmail: string | null = null;

export function getGoogleWorkspaceToken(): string | null {
  return memoryGoogleAccessToken;
}

export function getConnectedGoogleEmail(): string | null {
  return memoryGoogleEmail;
}

export function clearGoogleWorkspaceSession(): void {
  memoryGoogleAccessToken = null;
  memoryGoogleEmail = null;
  void auth.signOut();
}

function mapFirebaseGoogleError(err: unknown): Error {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : '';
  if (code === 'auth/popup-blocked') {
    return new Error(
      'Pop-up blocked by your browser. Allow pop-ups for this site or sign in with your Studio Email & Password.'
    );
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      `This domain (${window.location.hostname}) is not in Firebase Authorized Domains yet. Sign in with Studio Email & Password, or add this domain in Firebase Console -> Authentication -> Settings.`
    );
  }
  if (
    msg.toLowerCase().includes('access blocked') ||
    msg.toLowerCase().includes('verification') ||
    code === 'auth/cancelled-popup-request' ||
    code === 'auth/popup-closed-by-user'
  ) {
    return new Error(
      'Google OAuth is in Testing mode (unverified Workspace scopes). Use Studio Email & Password right away, or add your Gmail address under Test Users in Google Cloud Console -> OAuth Consent Screen.'
    );
  }
  return err instanceof Error ? err : new Error('Google sign-in failed.');
}

/**
 * Prompts Google account picker to sign in and/or connect Google Workspace.
 */
export async function connectGoogleWorkspaceAccount(loginHint?: string): Promise<{
  accessToken: string;
  email: string;
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of LOGIN_AND_WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'select_account consent',
    ...(loginHint ? { login_hint: loginHint } : {}),
  });

  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in did not return an OAuth access token.');
    }

    memoryGoogleAccessToken = credential.accessToken;
    memoryGoogleEmail = result.user.email || loginHint || '';
    void syncSignedInUserToFirestore(result.user);
    return {
      accessToken: credential.accessToken,
      email: memoryGoogleEmail,
    };
  } catch (err: unknown) {
    throw mapFirebaseGoogleError(err);
  }
}

/**
 * Explicit Google Calendar authorization step for teachers & onboarding wizard.
 */
export async function connectGoogleCalendarAccount(loginHint?: string): Promise<{
  accessToken: string;
  email: string;
  calendars: GoogleCalendarSummary[];
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of CALENDAR_SYNC_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent select_account',
    ...(loginHint ? { login_hint: loginHint } : {}),
  });

  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google Calendar authorization did not return an access token.');
    }
    memoryGoogleAccessToken = credential.accessToken;
    memoryGoogleEmail = result.user.email || loginHint || '';
    const calendars = await fetchUserGoogleCalendars(credential.accessToken).catch(() => []);
    return {
      accessToken: credential.accessToken,
      email: memoryGoogleEmail,
      calendars,
    };
  } catch (err: unknown) {
    throw mapFirebaseGoogleError(err);
  }
}

/**
 * Lists all writable/readable calendars in the teacher's Google account.
 */
export async function fetchUserGoogleCalendars(accessToken: string): Promise<GoogleCalendarSummary[]> {
  const res = await fetch('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Unable to load Google Calendar list (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    items?: {
      id: string;
      summary?: string;
      timeZone?: string;
      primary?: boolean;
      accessRole?: string;
    }[];
  };
  return (data.items || []).map((item) => ({
    id: item.id,
    summary: item.summary || item.id,
    timeZone: item.timeZone,
    primary: Boolean(item.primary),
    accessRole: item.accessRole,
  }));
}

/**
 * Reads busy blocks from a chosen Google Calendar for the next 45 days.
 */
export async function fetchGoogleCalendarBusyBlocks(
  accessToken: string,
  calendarId = 'primary'
): Promise<BlockedTimeSlot[]> {
  const now = new Date();
  const future = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000);

  const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      timeMin: now.toISOString(),
      timeMax: future.toISOString(),
      items: [{ id: calendarId || 'primary' }],
    }),
  });

  if (!res.ok) {
    throw new Error('Unable to read Google Calendar availability.');
  }

  const data = (await res.json()) as {
    calendars?: Record<string, { busy?: { start: string; end: string }[] }>;
  };

  const calEntry = data.calendars?.[calendarId] || data.calendars?.primary;
  const busy = calEntry?.busy || [];
  const slots: BlockedTimeSlot[] = [];

  for (let i = 0; i < busy.length; i++) {
    const start = new Date(busy[i].start);
    const end = new Date(busy[i].end);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) continue;

    const date = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    const startTime = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
    const endTime = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;

    slots.push({
      id: `gcal_${i}_${start.getTime()}`,
      date,
      startTime,
      endTime,
      reason: 'Google Calendar Event',
      source: 'google_calendar',
    });
  }

  return slots;
}

/**
 * Pushes or patches a studio booking onto the teacher's selected Google Calendar.
 * Strictly excludes payment/card/billing PII from Google event descriptions.
 */
export async function upsertCalendarEvent(
  accessToken: string,
  booking: BookingRecord,
  calendarId = 'primary',
  timeZone = 'America/New_York'
): Promise<string> {
  const studioUrl = `${window.location.origin}/#studio/${booking.roomId}`;
  const eventBody = {
    summary: `${booking.serviceName} — ${booking.studentDisplay}`,
    location:
      booking.format === 'in-person'
        ? 'Vocal Mastery Voice Studio (West Philadelphia — contact studio for street address)'
        : studioUrl,
    description: [
      `Client: ${booking.studentDisplay}`,
      `Service: ${booking.serviceName}`,
      `Format: ${booking.format}`,
      booking.confirmationNumber ? `Confirmation: ${booking.confirmationNumber}` : '',
      `Musician Video Studio: ${studioUrl}`,
      booking.notes ? `Notes: ${booking.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    start: {
      dateTime: `${booking.date}T${booking.startTime}:00`,
      timeZone,
    },
    end: {
      dateTime: `${booking.date}T${booking.endTime}:00`,
      timeZone,
    },
    extendedProperties: {
      private: {
        vmvsBookingId: booking.id,
        vmvsTeacherId: booking.teacherId,
      },
    },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 24 * 60 },
        { method: 'email', minutes: 60 },
        { method: 'popup', minutes: 10 },
      ],
    },
  };

  const targetCal = encodeURIComponent(calendarId || 'primary');
  const existingEventId = booking.googleEventId;
  const endpoint = existingEventId
    ? `https://www.googleapis.com/calendar/v3/calendars/${targetCal}/events/${encodeURIComponent(existingEventId)}`
    : `https://www.googleapis.com/calendar/v3/calendars/${targetCal}/events`;

  const res = await fetch(endpoint, {
    method: existingEventId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(eventBody),
  });

  if (!res.ok) {
    throw new Error(`Google Calendar event ${existingEventId ? 'update' : 'creation'} failed (HTTP ${res.status}).`);
  }

  const saved = (await res.json()) as { id: string };
  return saved.id;
}

export async function pushBookingToGoogleCalendar(
  accessToken: string,
  booking: BookingRecord,
  calendarId = 'primary',
  timeZone = 'America/New_York'
): Promise<string> {
  return upsertCalendarEvent(accessToken, booking, calendarId, timeZone);
}

export async function deleteCalendarEvent(
  accessToken: string,
  googleEventId: string,
  calendarId = 'primary'
): Promise<void> {
  const targetCal = encodeURIComponent(calendarId || 'primary');
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/${targetCal}/events/${encodeURIComponent(googleEventId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new Error(`Failed to remove Google Calendar event (HTTP ${res.status}).`);
  }
}

/**
 * Sends an email reminder via the teacher's connected Gmail account.
 */
export async function sendGmailMessage(
  accessToken: string,
  to: string,
  subject: string,
  htmlBody: string
): Promise<void> {
  const mime = [
    `To: ${to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    htmlBody,
  ].join('\r\n');

  const encoded = btoa(unescape(encodeURIComponent(mime)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw: encoded }),
  });

  if (!res.ok) {
    throw new Error('Gmail send failed.');
  }
}
