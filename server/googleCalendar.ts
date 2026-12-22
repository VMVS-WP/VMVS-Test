import crypto from 'node:crypto';
import type {
  BlockedTimeSlot,
  BookingRecord,
  GoogleCalendarSummary,
  StudioNotification,
  SyncedCalendarEventMeta,
  TeacherProfile,
} from '../src/types.ts';
import { loadDb, saveDb } from './store.ts';
import {
  computeExact24hBeforeIso,
  formatZonedRfc3339,
  getZonedParts,
  normalizeTimeZone,
} from './timezone.ts';

interface GoogleCalendarApiEvent {
  id: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  transparency?: 'opaque' | 'transparent';
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

function getAppBaseUrl(): string {
  return process.env.APP_URL || `http://localhost:${Number(process.env.PORT) || 3000}`;
}

export function hasServerGoogleOAuthConfig(): boolean {
  return Boolean(process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET);
}

// Minimum necessary scopes for Setmore-style two-way sync across independent teachers:
// - calendar.freebusy: read busy/free windows without exposing private event titles/descriptions
// - calendar.events: create, update, and remove studio-booked lessons on the teacher's chosen calendar
// - calendar.calendarlist.readonly: list calendars in the teacher's account for dropdown selection
export const GOOGLE_CALENDAR_REQUIRED_SCOPES = [
  'openid',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];

const TOKEN_ENC_PREFIX = 'enc:v1:';
let cachedDevEncryptionKey: Buffer | null = null;

function getTokenEncryptionKey(): Buffer {
  const raw =
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    '';
  if (raw) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  if (!cachedDevEncryptionKey) {
    cachedDevEncryptionKey = crypto.randomBytes(32);
  }
  return cachedDevEncryptionKey;
}

function encryptTokenValue(plaintext?: string): string | undefined {
  if (!plaintext) return undefined;
  if (plaintext.startsWith(TOKEN_ENC_PREFIX)) return plaintext;
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${TOKEN_ENC_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptTokenValue(stored?: string): string | undefined {
  if (!stored) return undefined;
  if (!stored.startsWith(TOKEN_ENC_PREFIX)) return stored;
  try {
    const parts = stored.slice(TOKEN_ENC_PREFIX.length).split(':');
    if (parts.length !== 3) return undefined;
    const iv = Buffer.from(parts[0], 'base64');
    const authTag = Buffer.from(parts[1], 'base64');
    const ciphertext = Buffer.from(parts[2], 'base64');
    const key = getTokenEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

export async function revokeTeacherGoogleToken(teacherId: string): Promise<void> {
  const db = loadDb();
  const rec = db.googleOAuthTokens[teacherId];
  if (!rec) return;
  const tokenToRevoke = decryptTokenValue(rec.refreshToken) || decryptTokenValue(rec.accessToken);
  if (!tokenToRevoke) return;
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: tokenToRevoke }),
    });
  } catch {
    // Best-effort revocation; local token record is still deleted immediately after
  }
}

async function readGoogleErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `${fallback} (HTTP ${res.status})`;
    const parsed = JSON.parse(text) as {
      error?: { message?: string; status?: string; errors?: { reason?: string; message?: string }[] } | string;
      error_description?: string;
    };
    if (typeof parsed.error === 'string') {
      return `${parsed.error_description || parsed.error} (HTTP ${res.status})`;
    }
    const reason = parsed.error?.errors?.[0]?.reason;
    const message = parsed.error?.message || parsed.error_description || fallback;
    return `${message}${reason ? ` [${reason}]` : ''} (HTTP ${res.status})`;
  } catch {
    return `${fallback} (HTTP ${res.status})`;
  }
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 1): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetch(url, init);
    if (
      attempt < retries &&
      (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504)
    ) {
      attempt += 1;
      await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
      continue;
    }
    return res;
  }
}

export function buildServerGoogleOAuthUrl(teacherId: string, redirectUri: string, state: string): string | null {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  if (!clientId) return null;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent select_account',
    scope: GOOGLE_CALENDAR_REQUIRED_SCOPES.join(' '),
    state: `${teacherId}:${state}`,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Caches a short-lived client-side Google OAuth access token strictly server-side
 * so subsequent bookings made within ~50 minutes can auto-push to Google Calendar.
 * Never returned to any client response.
 */
export function cacheTeacherClientAccessToken(teacherId: string, accessToken: string, email?: string): void {
  const trimmed = accessToken.trim();
  if (!trimmed) return;
  const db = loadDb();
  const prev = db.googleOAuthTokens[teacherId] || {};
  db.googleOAuthTokens[teacherId] = {
    ...prev,
    accessToken: encryptTokenValue(trimmed),
    expiresAt: Date.now() + 50 * 60 * 1000,
    email: email || prev.email,
  };
  const teacher = db.teachers.find((t) => t.id === teacherId);
  if (teacher) {
    if (email) {
      teacher.googleConnectedEmail = email;
      teacher.calendarEmail = email;
    }
    if (teacher.googleCalendar) {
      teacher.googleCalendar.connected = true;
      if (email) teacher.googleCalendar.email = email;
      teacher.googleCalendar.lastError = undefined;
      teacher.googleCalendar.hasServerRefreshToken = Boolean(db.googleOAuthTokens[teacherId].refreshToken);
    }
  }
  saveDb(db);
}

export async function exchangeGoogleAuthCodeForTeacher(params: {
  teacherId: string;
  code: string;
  redirectUri: string;
}): Promise<{ accessToken: string; email: string; calendars: GoogleCalendarSummary[] }> {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are not configured on the server.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData.error_description || tokenData.error || 'Google OAuth code exchange failed.');
  }

  const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const profile = infoRes.ok ? ((await infoRes.json()) as { email?: string }) : {};
  const calendars = await fetchTeacherGoogleCalendars(tokenData.access_token).catch(() => []);

  const db = loadDb();
  const prev = db.googleOAuthTokens[params.teacherId] || {};
  db.googleOAuthTokens[params.teacherId] = {
    accessToken: encryptTokenValue(tokenData.access_token),
    refreshToken: tokenData.refresh_token ? encryptTokenValue(tokenData.refresh_token) : prev.refreshToken,
    expiresAt: Date.now() + (tokenData.expires_in || 3500) * 1000,
    email: profile.email || prev.email,
  };

  const teacher = db.teachers.find((t) => t.id === params.teacherId);
  if (teacher) {
    const primaryCal = calendars.find((c) => c.primary) || calendars[0];
    teacher.googleConnectedEmail = profile.email || teacher.googleConnectedEmail;
    if (profile.email) teacher.calendarEmail = profile.email;
    teacher.googleCalendar = {
      ...(teacher.googleCalendar || {
        connected: true,
        email: '',
        calendarId: 'primary',
        calendarName: '',
        availableCalendars: [],
        syncStatus: 'active',
      }),
      connected: true,
      email: profile.email || teacher.googleConnectedEmail || '',
      calendarId: teacher.googleCalendar?.calendarId || primaryCal?.id || 'primary',
      calendarName: teacher.googleCalendar?.calendarName || primaryCal?.summary || 'Primary Calendar',
      availableCalendars: calendars,
      syncStatus: 'active',
      hasServerRefreshToken: Boolean(db.googleOAuthTokens[params.teacherId].refreshToken),
      lastError: undefined,
    };
  }
  saveDb(db);
  return {
    accessToken: tokenData.access_token,
    email: profile.email || '',
    calendars,
  };
}

export async function getValidTeacherGoogleAccessToken(
  teacherId: string,
  providedAccessToken?: string
): Promise<string | null> {
  if (providedAccessToken && providedAccessToken.trim()) {
    return providedAccessToken.trim();
  }
  const db = loadDb();
  const tokenRec = db.googleOAuthTokens[teacherId];
  if (!tokenRec) return null;

  const decryptedAccess = decryptTokenValue(tokenRec.accessToken);
  if (decryptedAccess && tokenRec.expiresAt && tokenRec.expiresAt > Date.now() + 60_000) {
    return decryptedAccess;
  }

  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const decryptedRefresh = decryptTokenValue(tokenRec.refreshToken);
  if (!decryptedRefresh || !clientId || !clientSecret) {
    return null;
  }

  try {
    const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: decryptedRefresh,
        grant_type: 'refresh_token',
      }),
    });
    const refreshData = (await refreshRes.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    if (!refreshRes.ok || !refreshData.access_token) {
      const teacher = db.teachers.find((t) => t.id === teacherId);
      if (teacher?.googleCalendar) {
        teacher.googleCalendar.syncStatus = 'expired';
        teacher.googleCalendar.lastError = 'Google refresh token expired or revoked. Reconnect My Google Calendar.';
        saveDb(db);
      }
      return null;
    }
    tokenRec.accessToken = encryptTokenValue(refreshData.access_token);
    tokenRec.expiresAt = Date.now() + (refreshData.expires_in || 3500) * 1000;
    saveDb(db);
    return refreshData.access_token;
  } catch {
    return null;
  }
}

export async function fetchTeacherGoogleCalendars(accessToken: string): Promise<GoogleCalendarSummary[]> {
  const res = await fetchWithRetry('https://www.googleapis.com/calendar/v3/users/me/calendarList', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const detail = await readGoogleErrorMessage(res, 'Google Calendar list failed');
    throw new Error(detail);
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
  return (data.items || []).map((c) => ({
    id: c.id,
    summary: c.summary || c.id,
    timeZone: c.timeZone,
    primary: Boolean(c.primary),
    accessRole: c.accessRole,
  }));
}

function buildGoogleEventPayload(booking: BookingRecord, teacher: TeacherProfile) {
  const tz = normalizeTimeZone(booking.timeZone || teacher.timeZone);
  const studioUrl = `${getAppBaseUrl()}/#studio/${booking.roomId}`;
  return {
    summary: `${booking.serviceName} — ${booking.studentDisplay}`,
    location:
      booking.format === 'in-person'
        ? 'Vocal Mastery Voice Studio (West Philadelphia — contact studio for street address)'
        : studioUrl,
    description: [
      `Client: ${booking.studentDisplay}`,
      `Service: ${booking.serviceName}`,
      `Format: ${booking.format}`,
      booking.confirmationNumber ? `Confirmation #: ${booking.confirmationNumber}` : '',
      `Musician Video Studio Link: ${studioUrl}`,
      booking.notes ? `Lesson Notes: ${booking.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    start: {
      dateTime: formatZonedRfc3339(booking.date, booking.startTime, tz),
      timeZone: tz,
    },
    end: {
      dateTime: formatZonedRfc3339(booking.date, booking.endTime, tz),
      timeZone: tz,
    },
    extendedProperties: {
      private: {
        vmvsBookingId: booking.id,
        vmvsTeacherId: teacher.id,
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
}

function pushNotification(
  list: StudioNotification[],
  item: Omit<StudioNotification, 'id' | 'read' | 'createdAt'>
) {
  list.unshift({
    ...item,
    id: `notif_${crypto.randomUUID().slice(0, 8)}`,
    read: false,
    createdAt: new Date().toISOString(),
  });
  if (list.length > 200) list.length = 200;
}

export async function syncBookingMutationToGoogle(
  teacherId: string,
  booking: BookingRecord,
  action: 'upsert' | 'delete',
  accessTokenOverride?: string
): Promise<{ ok: boolean; eventId?: string; error?: string }> {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === teacherId);
  if (!teacher) return { ok: false, error: 'Teacher not found.' };

  if (!teacher.googleCalendar?.connected) {
    return { ok: false, error: 'Google Calendar is not connected for this teacher.' };
  }

  const accessToken = await getValidTeacherGoogleAccessToken(teacherId, accessTokenOverride);
  if (!accessToken) {
    const errMsg = 'Google Calendar authorization expired or requires interactive sync in Teacher Dashboard.';
    booking.googleSyncError = errMsg;
    if (teacher.googleCalendar) {
      teacher.googleCalendar.syncStatus = 'expired';
      teacher.googleCalendar.lastError = errMsg;
    }
    saveDb(db);
    return { ok: false, error: errMsg };
  }

  if (booking.isAsyncVideoCourse) {
    return { ok: true };
  }

  const calId = encodeURIComponent(teacher.googleCalendar.calendarId || 'primary');

  try {
    if (action === 'delete') {
      if (!booking.googleEventId) {
        return { ok: true };
      }
      const delRes = await fetchWithRetry(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(booking.googleEventId)}`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (!delRes.ok && delRes.status !== 404 && delRes.status !== 410) {
        const detail = await readGoogleErrorMessage(delRes, 'Google Calendar delete failed');
        throw new Error(detail);
      }
      booking.googleEventId = undefined;
      booking.googleSyncError = undefined;
      saveDb(db);
      return { ok: true };
    }

    const payload = buildGoogleEventPayload(booking, teacher);
    let res: Response;

    if (booking.googleEventId) {
      res = await fetchWithRetry(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events/${encodeURIComponent(booking.googleEventId)}`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );
      // Event deleted manually inside Google Calendar — recreate it cleanly
      if (res.status === 404 || res.status === 410) {
        booking.googleEventId = undefined;
        res = await fetchWithRetry(
          `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          }
        );
      }
    } else {
      res = await fetchWithRetry(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );
    }

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        teacher.googleCalendar.syncStatus = 'expired';
      }
      const detail = await readGoogleErrorMessage(res, 'Google Calendar API failed');
      throw new Error(detail);
    }

    const saved = (await res.json()) as { id: string };
    booking.googleEventId = saved.id;
    booking.googleCalendarId = teacher.googleCalendar.calendarId || 'primary';
    booking.googleSyncError = undefined;
    teacher.googleCalendar.syncStatus = 'active';
    teacher.googleCalendar.lastSyncAt = new Date().toISOString();
    teacher.googleCalendar.lastError = undefined;
    teacher.lastCalendarSync = teacher.googleCalendar.lastSyncAt;
    saveDb(db);
    return { ok: true, eventId: saved.id };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Calendar push failed.';
    booking.googleSyncError = msg;
    if (teacher.googleCalendar) {
      if (teacher.googleCalendar.syncStatus !== 'expired') {
        teacher.googleCalendar.syncStatus = 'error';
      }
      teacher.googleCalendar.lastError = msg;
    }
    pushNotification(db.notifications, {
      recipientType: 'teacher',
      recipientId: teacher.id,
      recipientEmail: teacher.calendarEmail,
      category: 'calendar_sync_error',
      title: 'Google Calendar Sync Warning',
      message: `${booking.serviceName} (${booking.date} ${booking.startTime}) could not sync cleanly: ${msg}`,
      bookingId: booking.id,
    });
    saveDb(db);
    return { ok: false, error: msg };
  }
}

function eventToBlockedSlot(ev: GoogleCalendarApiEvent, tz: string): BlockedTimeSlot | null {
  if (!ev.start || !ev.end) return null;
  if (ev.transparency === 'transparent') return null;

  if (ev.start.date && ev.end.date) {
    return {
      id: `gcal_${ev.id.slice(0, 24)}`,
      date: ev.start.date,
      startTime: '00:00',
      endTime: '23:59',
      reason: 'Busy (Google Calendar)',
      source: 'google_calendar',
      googleEventId: ev.id,
    };
  }

  if (!ev.start.dateTime || !ev.end.dateTime) return null;
  const startDt = new Date(ev.start.dateTime);
  const endDt = new Date(ev.end.dateTime);
  if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) return null;

  const sParts = getZonedParts(startDt, tz);
  const eParts = getZonedParts(endDt, tz);
  return {
    id: `gcal_${ev.id.slice(0, 24)}`,
    date: sParts.dateStr,
    startTime: sParts.timeStr,
    endTime: eParts.dateStr === sParts.dateStr ? eParts.timeStr : '23:59',
    reason: 'Busy (Google Calendar)',
    source: 'google_calendar',
    googleEventId: ev.id,
  };
}

export async function performTwoWayGoogleSync(
  teacherId: string,
  accessTokenOverride?: string,
  preferredEmail?: string
): Promise<{
  ok: boolean;
  teacher: TeacherProfile;
  importedExternalCount: number;
  importedBusyCount: number;
  movedBookingsCount: number;
  pushedBookingsCount: number;
  error?: string;
}> {
  const db = loadDb();
  const teacher = db.teachers.find((t) => t.id === teacherId);
  if (!teacher) {
    throw new Error('Teacher not found.');
  }

  if (accessTokenOverride && accessTokenOverride.trim()) {
    cacheTeacherClientAccessToken(teacherId, accessTokenOverride.trim(), preferredEmail);
  }

  const tz = normalizeTimeZone(teacher.timeZone);
  const accessToken = await getValidTeacherGoogleAccessToken(teacherId, accessTokenOverride);
  if (!accessToken) {
    if (teacher.googleCalendar?.connected) {
      teacher.googleCalendar.syncStatus = 'expired';
      teacher.googleCalendar.lastError = 'Authorization expired or missing OAuth token.';
      saveDb(db);
    }
    return {
      ok: false,
      teacher,
      importedExternalCount: 0,
      importedBusyCount: 0,
      movedBookingsCount: 0,
      pushedBookingsCount: 0,
      error: 'No active Google OAuth token available. Click Connect / Authorize Google Calendar first.',
    };
  }

  if (preferredEmail) {
    teacher.googleConnectedEmail = preferredEmail;
    teacher.calendarEmail = preferredEmail;
  }
  if (!teacher.googleCalendar) {
    teacher.googleCalendar = {
      connected: true,
      email: teacher.googleConnectedEmail || teacher.calendarEmail,
      calendarId: 'primary',
      calendarName: 'Primary Google Calendar',
      availableCalendars: [],
      syncStatus: 'active',
    };
  }
  teacher.googleCalendar.connected = true;
  if (preferredEmail) teacher.googleCalendar.email = preferredEmail;

  // Refresh available calendars list
  try {
    const calendars = await fetchTeacherGoogleCalendars(accessToken);
    if (calendars.length > 0) {
      teacher.googleCalendar.availableCalendars = calendars;
      const chosen =
        calendars.find((c) => c.id === teacher.googleCalendar?.calendarId) ||
        calendars.find((c) => c.primary) ||
        calendars[0];
      teacher.googleCalendar.calendarId = chosen.id;
      teacher.googleCalendar.calendarName = chosen.summary;
    }
  } catch {
    // Continue even if calendarList read fails transiently
  }

  const calId = encodeURIComponent(teacher.googleCalendar.calendarId || 'primary');

  const fetchEventsPage = async (useSyncToken: boolean): Promise<{
    items: GoogleCalendarApiEvent[];
    nextSyncToken?: string;
    resetSyncToken?: boolean;
  }> => {
    const collected: GoogleCalendarApiEvent[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | undefined;

    do {
      const params = new URLSearchParams({
        singleEvents: 'true',
        maxResults: '250',
      });
      if (useSyncToken && teacher.googleCalendar?.syncToken) {
        params.set('syncToken', teacher.googleCalendar.syncToken);
      } else {
        const min = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
        const max = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
        params.set('timeMin', min);
        params.set('timeMax', max);
      }
      if (pageToken) params.set('pageToken', pageToken);

      const res = await fetchWithRetry(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events?${params.toString()}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (res.status === 410) {
        return { items: [], resetSyncToken: true };
      }
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          teacher.googleCalendar!.syncStatus = 'expired';
        }
        const detail = await readGoogleErrorMessage(res, 'Google Calendar events sync failed');
        throw new Error(detail);
      }
      const data = (await res.json()) as {
        items?: GoogleCalendarApiEvent[];
        nextPageToken?: string;
        nextSyncToken?: string;
      };
      if (Array.isArray(data.items)) collected.push(...data.items);
      pageToken = data.nextPageToken;
      if (data.nextSyncToken) nextSyncToken = data.nextSyncToken;
    } while (pageToken);

    return { items: collected, nextSyncToken };
  };

  try {
    let isIncremental = Boolean(teacher.googleCalendar.syncToken);
    let pageResult = await fetchEventsPage(isIncremental);
    if (pageResult.resetSyncToken) {
      teacher.googleCalendar.syncToken = undefined;
      isIncremental = false;
      pageResult = await fetchEventsPage(false);
    }

    let existingExternalBlocks = isIncremental
      ? teacher.blockedSlots.filter((s) => s.source === 'google_calendar')
      : [];
    const nonGoogleBlocks = teacher.blockedSlots.filter((s) => s.source !== 'google_calendar');

    let movedBookingsCount = 0;
    const syncedMetaMap = new Map<string, SyncedCalendarEventMeta>();
    for (const prev of teacher.googleCalendar.syncedEvents || []) {
      syncedMetaMap.set(prev.googleEventId, prev);
    }

    for (const ev of pageResult.items) {
      const vmvsBookingId = ev.extendedProperties?.private?.vmvsBookingId;
      const mappedBooking =
        (vmvsBookingId ? db.bookings.find((b) => b.id === vmvsBookingId && b.teacherId === teacher.id) : undefined) ||
        db.bookings.find((b) => b.googleEventId === ev.id && b.teacherId === teacher.id);

      if (mappedBooking) {
        // Always ensure booking stores its linked Google event ID to prevent duplicates on future syncs
        if (!mappedBooking.googleEventId && ev.id) {
          mappedBooking.googleEventId = ev.id;
          mappedBooking.googleCalendarId = teacher.googleCalendar.calendarId || 'primary';
        }

        // Direction 2: Studio booking edited/moved inside Google Calendar
        if (ev.status === 'cancelled') {
          if (mappedBooking.status === 'confirmed') {
            mappedBooking.status = 'cancelled';
            mappedBooking.paymentStatus = 'cancelled_free';
            mappedBooking.cancelledAt = new Date().toISOString();
            const sched = db.paymentSchedules.find((s) => s.bookingId === mappedBooking.id && s.status === 'scheduled');
            if (sched) {
              sched.status = 'cancelled';
              sched.cancelledAt = mappedBooking.cancelledAt;
              sched.updatedAt = mappedBooking.cancelledAt;
            }
          }
          syncedMetaMap.delete(ev.id);
          continue;
        }
        if (ev.start?.dateTime && ev.end?.dateTime && mappedBooking.status === 'confirmed') {
          const sDt = new Date(ev.start.dateTime);
          const eDt = new Date(ev.end.dateTime);
          if (!Number.isNaN(sDt.getTime()) && !Number.isNaN(eDt.getTime())) {
            const sParts = getZonedParts(sDt, tz);
            const eParts = getZonedParts(eDt, tz);
            syncedMetaMap.set(ev.id, {
              googleEventId: ev.id,
              summary: ev.summary || `${mappedBooking.serviceName} — ${mappedBooking.studentDisplay}`,
              date: sParts.dateStr,
              startTime: sParts.timeStr,
              endTime: eParts.timeStr,
              status: 'confirmed',
              isVmvsBooking: true,
              vmvsBookingId: mappedBooking.id,
              updatedAt: new Date().toISOString(),
            });
            if (
              sParts.dateStr !== mappedBooking.date ||
              sParts.timeStr !== mappedBooking.startTime ||
              eParts.timeStr !== mappedBooking.endTime
            ) {
              mappedBooking.rescheduledFrom = `${mappedBooking.date} ${mappedBooking.startTime}`;
              mappedBooking.date = sParts.dateStr;
              mappedBooking.startTime = sParts.timeStr;
              mappedBooking.endTime = eParts.timeStr;
              mappedBooking.durationMinutes = Math.max(15, Math.round((eDt.getTime() - sDt.getTime()) / 60000));
              mappedBooking.timeZone = tz;
              const archive = db.lessonArchives.find((a) => a.roomId === mappedBooking.roomId);
              if (archive) archive.date = sParts.dateStr;

              const sched = db.paymentSchedules.find((s) => s.bookingId === mappedBooking.id && s.status === 'scheduled');
              if (sched) {
                sched.lessonDate = sParts.dateStr;
                sched.lessonStartTime = sParts.timeStr;
                sched.timeZone = tz;
                sched.scheduledChargeAt = computeExact24hBeforeIso(sParts.dateStr, sParts.timeStr, tz);
                sched.updatedAt = new Date().toISOString();
              }

              pushNotification(db.notifications, {
                recipientType: 'teacher',
                recipientId: teacher.id,
                category: 'booking_rescheduled',
                title: 'Google Calendar Change Synced',
                message: `${mappedBooking.serviceName} with ${mappedBooking.studentDisplay} updated to ${sParts.dateStr} ${sParts.timeStr} from Google Calendar.`,
                bookingId: mappedBooking.id,
              });
              movedBookingsCount += 1;
            }
          }
        }
        continue;
      }

      // External Google Calendar event (non-VMVS)
      existingExternalBlocks = existingExternalBlocks.filter((b) => b.googleEventId !== ev.id);
      if (ev.status !== 'cancelled') {
        const blk = eventToBlockedSlot(ev, tz);
        if (blk) {
          existingExternalBlocks.push(blk);
          syncedMetaMap.set(ev.id, {
            googleEventId: ev.id,
            summary: blk.reason,
            date: blk.date,
            startTime: blk.startTime,
            endTime: blk.endTime,
            status: 'confirmed',
            isVmvsBooking: false,
            updatedAt: new Date().toISOString(),
          });
        }
      } else {
        syncedMetaMap.delete(ev.id);
      }
    }

    teacher.blockedSlots = [...nonGoogleBlocks, ...existingExternalBlocks.slice(0, 200)];
    teacher.googleCalendar.syncedEvents = Array.from(syncedMetaMap.values()).slice(0, 200);
    if (pageResult.nextSyncToken) {
      teacher.googleCalendar.syncToken = pageResult.nextSyncToken;
    }

    // Direction 1: Push upcoming confirmed studio bookings lacking googleEventId
    let pushedBookingsCount = 0;
    const todayStr = getZonedParts(new Date(), tz).dateStr;
    const toPush = db.bookings.filter(
      (b) =>
        b.teacherId === teacher.id &&
        b.status === 'confirmed' &&
        b.paymentStatus !== 'pending' &&
        !b.isAsyncVideoCourse &&
        b.date >= todayStr &&
        !b.googleEventId
    );
    for (const bk of toPush) {
      const payload = buildGoogleEventPayload(bk, teacher);
      const pushRes = await fetchWithRetry(
        `https://www.googleapis.com/calendar/v3/calendars/${calId}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        }
      );
      if (pushRes.ok) {
        const created = (await pushRes.json()) as { id: string };
        bk.googleEventId = created.id;
        bk.googleCalendarId = teacher.googleCalendar.calendarId;
        bk.googleSyncError = undefined;
        pushedBookingsCount += 1;
      } else {
        bk.googleSyncError = await readGoogleErrorMessage(pushRes, 'Calendar push failed');
      }
    }

    const syncedAt = new Date().toISOString();
    teacher.googleCalendar.syncStatus = 'active';
    teacher.googleCalendar.lastSyncAt = syncedAt;
    teacher.googleCalendar.lastError = undefined;
    teacher.lastCalendarSync = syncedAt;
    saveDb(db);

    return {
      ok: true,
      teacher,
      importedExternalCount: existingExternalBlocks.length,
      importedBusyCount: existingExternalBlocks.length,
      movedBookingsCount,
      pushedBookingsCount,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Calendar sync failed.';
    if (teacher.googleCalendar.syncStatus !== 'expired') {
      teacher.googleCalendar.syncStatus = 'error';
    }
    teacher.googleCalendar.lastError = msg;
    pushNotification(db.notifications, {
      recipientType: 'admin',
      category: 'calendar_sync_error',
      title: `Calendar Sync Error (${teacher.name})`,
      message: msg,
    });
    saveDb(db);
    return {
      ok: false,
      teacher,
      importedExternalCount: 0,
      importedBusyCount: 0,
      movedBookingsCount: 0,
      pushedBookingsCount: 0,
      error: msg,
    };
  }
}
