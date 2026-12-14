import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type { BlockedTimeSlot, BookingRecord } from '../types.ts';

const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/userinfo.email',
];

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Keep Workspace OAuth access token strictly in JS memory (never localStorage/sessionStorage)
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

/**
 * Prompts Google account picker so Alize (e.g. AlizeSoprano@gmail.com) or Alan
 * can choose or switch which Gmail account to sync with.
 */
export async function connectGoogleWorkspaceAccount(loginHint?: string): Promise<{
  accessToken: string;
  email: string;
}> {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'select_account consent',
    ...(loginHint ? { login_hint: loginHint } : {}),
  });

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Google sign-in did not return a Workspace access token.');
  }

  memoryGoogleAccessToken = credential.accessToken;
  memoryGoogleEmail = result.user.email || loginHint || '';
  return {
    accessToken: credential.accessToken,
    email: memoryGoogleEmail,
  };
}

/**
 * Reads busy blocks from the teacher's primary Google Calendar for the next 21 days.
 */
export async function fetchGoogleCalendarBusyBlocks(accessToken: string): Promise<BlockedTimeSlot[]> {
  const now = new Date();
  const future = new Date(now.getTime() + 21 * 24 * 60 * 60 * 1000);

  const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      timeMin: now.toISOString(),
      timeMax: future.toISOString(),
      items: [{ id: 'primary' }],
    }),
  });

  if (!res.ok) {
    throw new Error('Unable to read Google Calendar availability.');
  }

  const data = (await res.json()) as {
    calendars?: { primary?: { busy?: { start: string; end: string }[] } };
  };

  const busy = data.calendars?.primary?.busy || [];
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
 * Pushes a confirmed studio booking onto the teacher's primary Google Calendar.
 */
export async function pushBookingToGoogleCalendar(
  accessToken: string,
  booking: BookingRecord
): Promise<string> {
  const tzOffset = -new Date().getTimezoneOffset();
  const sign = tzOffset >= 0 ? '+' : '-';
  const absH = String(Math.floor(Math.abs(tzOffset) / 60)).padStart(2, '0');
  const absM = String(Math.abs(tzOffset) % 60).padStart(2, '0');
  const offsetStr = `${sign}${absH}:${absM}`;

  const studioUrl = `${window.location.origin}/#studio/${booking.roomId}`;
  const eventBody = {
    summary: `${booking.serviceName} — ${booking.studentDisplay}`,
    location:
      booking.format === 'in-person'
        ? 'Vocal Mastery Voice Studio (600 Block S. Conestoga St., Philadelphia, PA)'
        : studioUrl,
    description: [
      `Student: ${booking.studentDisplay}`,
      `Format: ${booking.format}`,
      `Musician Video Studio Link: ${studioUrl}`,
      booking.notes ? `Student Notes: ${booking.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    start: { dateTime: `${booking.date}T${booking.startTime}:00${offsetStr}` },
    end: { dateTime: `${booking.date}T${booking.endTime}:00${offsetStr}` },
    reminders: {
      useDefault: false,
      overrides: [
        { method: 'email', minutes: 24 * 60 },
        { method: 'email', minutes: 60 },
        { method: 'popup', minutes: 10 },
      ],
    },
  };

  const res = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(eventBody),
  });

  if (!res.ok) {
    throw new Error('Failed to create event in Google Calendar.');
  }

  const created = (await res.json()) as { id: string };
  return created.id;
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
