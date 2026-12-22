import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { DEFAULT_ALIZE_HOURS, DEFAULT_PUBLIC_TEACHERS } from '../data/defaultStudioData.ts';
import type {
  AuthUser,
  StudentAddress,
  TeacherProfile,
  UserRole,
} from '../types.ts';
import { auth, db, handleFirestoreError, OperationType } from './firebase.ts';
import { signInWithGoogleAuthOnly } from './googleWorkspace.ts';

export const FIREBASE_SESSION_PREFIX = 'firebase:';

export function isFirebaseSessionToken(token: string | null | undefined): boolean {
  return typeof token === 'string' && token.startsWith(FIREBASE_SESSION_PREFIX);
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

function formatShortName(first: string, last: string): string {
  const cleanFirst = first.trim() || 'Studio';
  const cleanLast = last.trim();
  return cleanLast ? `${cleanFirst} ${cleanLast.charAt(0).toUpperCase()}.` : cleanFirst;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: (parts[0] || 'Studio').slice(0, 60),
    lastName: parts.slice(1).join(' ').slice(0, 60),
  };
}

function safeFirestoreImageUrl(url?: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed || trimmed.length > 500 || trimmed.startsWith('data:')) {
    return '/studio/logo.png';
  }
  return trimmed;
}

function buildDefaultWeeklyHours() {
  return DEFAULT_ALIZE_HOURS.map((d) => ({
    dayIndex: d.dayIndex,
    dayName: d.dayName,
    enabled: d.enabled,
    startTime: d.startTime,
    endTime: d.endTime,
    periods: [{ id: `p_${d.dayIndex}_0`, startTime: d.startTime, endTime: d.endTime }],
  }));
}

export function mapFirebaseAuthError(err: unknown): Error {
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';

  if (
    code === 'auth/operation-not-allowed' ||
    msg.includes('OPERATION_NOT_ALLOWED') ||
    msg.includes('PASSWORD_LOGIN_DISABLED')
  ) {
    return new Error(
      'Email/Password sign-in is currently disabled in Firebase Console for this project. Enable Email/Password under Firebase Console -> Authentication -> Sign-in method, or use "Continue with Google".'
    );
  }
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      `Domain "${host}" must be added under Firebase Console -> Authentication -> Settings -> Authorized domains.`
    );
  }
  if (code === 'auth/email-already-in-use') {
    return new Error('An account with this email already exists. Please sign in or reset your password.');
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return new Error('Invalid email or password.');
  }
  if (code === 'auth/weak-password') {
    return new Error('Password must be at least 6 characters.');
  }
  if (code === 'auth/invalid-email') {
    return new Error('Please enter a valid email address.');
  }
  if (code === 'auth/too-many-requests') {
    return new Error('Too many attempts. Please wait a moment and try again.');
  }
  return err instanceof Error ? err : new Error('Firebase authentication failed.');
}

function isMasterAdminEmail(email?: string | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return clean === 'alizesoprano@gmail.com' || clean === 'vocalmasteryvoicestudio@gmail.com';
}

export interface RegisterTeacherFirebaseInput {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  title?: string;
  credentials?: string;
  bio?: string;
  specialties?: string[];
  imageUrl?: string;
  teachesInPerson?: boolean;
  timeZone?: string;
}

export interface FirebaseAuthSessionResult {
  token: string;
  user: AuthUser;
  teacher?: TeacherProfile;
  firebaseBacked: true;
}

function docToTeacherProfile(data: Record<string, unknown>, privateEmail = '', privatePhone = ''): TeacherProfile {
  const id = String(data.teacherId || data.id || 'teacher');
  const name = String(data.name || 'Voice Faculty');
  const { firstName, lastName } = splitName(name);
  const rawHours = Array.isArray(data.weeklyHours) && data.weeklyHours.length > 0 ? data.weeklyHours : buildDefaultWeeklyHours();

  return {
    id,
    name,
    shortName: typeof data.shortName === 'string' && data.shortName ? data.shortName : formatShortName(firstName, lastName),
    title: typeof data.title === 'string' && data.title ? data.title : 'Voice Faculty',
    credentials: typeof data.credentials === 'string' ? data.credentials : 'Vocal Mastery Voice Studio Faculty',
    specialties: Array.isArray(data.specialties) ? data.specialties.map(String) : ['Voice Lessons', 'Body Mapping'],
    bio: typeof data.bio === 'string' ? data.bio : '',
    imageUrl: typeof data.imageUrl === 'string' && data.imageUrl ? data.imageUrl : '/studio/logo.png',
    calendarEmail: privateEmail,
    phone: privatePhone || undefined,
    timeZone: typeof data.timeZone === 'string' && data.timeZone ? data.timeZone : 'America/New_York',
    weeklyHours: rawHours as TeacherProfile['weeklyHours'],
    breaks: Array.isArray(data.breaks) ? (data.breaks as TeacherProfile['breaks']) : [],
    timeOff: Array.isArray(data.timeOff) ? (data.timeOff as TeacherProfile['timeOff']) : [],
    blockedSlots: Array.isArray(data.blockedSlots) ? (data.blockedSlots as TeacherProfile['blockedSlots']) : [],
    teachesInPerson: data.teachesInPerson !== false,
    wizardCompleted: typeof data.wizardCompleted === 'boolean' ? data.wizardCompleted : false,
    isActive: data.isActive !== false,
    passwordClaimed: true,
  };
}

async function buildSessionFromFirebaseUser(
  fbUser: FirebaseUser,
  roleOverride?: UserRole,
  teacherIdOverride?: string
): Promise<FirebaseAuthSessionResult> {
  const safeUid = sanitizeId(fbUser.uid);
  const idToken = await fbUser.getIdToken();
  const userRef = doc(db, 'users', safeUid);
  const privateRef = doc(db, 'users', safeUid, 'private', 'info');

  let userData: Record<string, unknown> | undefined;
  let privateData: Record<string, unknown> | undefined;

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) userData = snap.data();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${safeUid}`);
  }

  try {
    const privSnap = await getDoc(privateRef);
    if (privSnap.exists()) privateData = privSnap.data();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${safeUid}/private/info`);
  }

  const email = (typeof privateData?.email === 'string' ? privateData.email : fbUser.email || '').trim().toLowerCase();
  const displayName =
    (typeof userData?.displayName === 'string' && userData.displayName) ||
    (typeof privateData?.fullName === 'string' && privateData.fullName) ||
    fbUser.displayName ||
    email.split('@')[0] ||
    'Studio Member';

  const resolvedRole: UserRole =
    isMasterAdminEmail(email)
      ? 'owner'
      : ((userData?.role as UserRole) || roleOverride || 'student');

  const teacherId =
    (typeof userData?.teacherId === 'string' && userData.teacherId) ||
    teacherIdOverride ||
    (isMasterAdminEmail(email) ? 'alize' : undefined);

  const { firstName, lastName } = splitName(displayName);
  let loadedTeacher: TeacherProfile | undefined;

  if ((resolvedRole === 'teacher' || resolvedRole === 'owner' || resolvedRole === 'admin') && teacherId) {
    try {
      const tSnap = await getDoc(doc(db, 'teachers', teacherId));
      if (tSnap.exists()) {
        loadedTeacher = docToTeacherProfile(
          tSnap.data(),
          email,
          typeof privateData?.phone === 'string' ? privateData.phone : ''
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `teachers/${teacherId}`);
    }
  }

  const authUser: AuthUser = {
    id: safeUid,
    email,
    firstName,
    lastInitial: lastName ? lastName.charAt(0).toUpperCase() : '',
    lastName: lastName || undefined,
    displayName: formatShortName(firstName, lastName),
    role: resolvedRole,
    teacherId,
    phone: typeof privateData?.phone === 'string' ? privateData.phone : undefined,
    wizardCompleted: loadedTeacher?.wizardCompleted ?? (resolvedRole === 'owner' ? true : false),
  };

  return {
    token: `${FIREBASE_SESSION_PREFIX}${idToken}`,
    user: authUser,
    teacher: loadedTeacher,
    firebaseBacked: true,
  };
}

export async function firebaseRegisterTeacher(
  input: RegisterTeacherFirebaseInput
): Promise<FirebaseAuthSessionResult> {
  const cleanEmail = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim();
  if (!fullName || !cleanEmail || input.password.length < 6) {
    throw new Error('Full name, valid email, and a 6+ character password are required.');
  }

  let fbUser: FirebaseUser;
  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
    fbUser = cred.user;
    await updateProfile(fbUser, { displayName: fullName.slice(0, 100) }).catch(() => {});
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }

  const safeUid = sanitizeId(fbUser.uid);
  const teacherId = `teacher_${safeUid.slice(0, 18)}`;
  const { firstName, lastName } = splitName(fullName);
  const shortName = formatShortName(firstName, lastName);
  const defaultHours = buildDefaultWeeklyHours();
  const specialties = (input.specialties && input.specialties.length > 0
    ? input.specialties
    : ['Voice Lessons', 'Body Mapping']
  )
    .map((s) => s.trim().slice(0, 120))
    .filter(Boolean)
    .slice(0, 15);

  const userPayload = {
    uid: safeUid,
    displayName: fullName.slice(0, 100),
    role: 'teacher',
    teacherId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const privatePayload: Record<string, unknown> = {
    uid: safeUid,
    fullName: fullName.slice(0, 120),
    email: cleanEmail.slice(0, 200),
    updatedAt: serverTimestamp(),
  };
  if (input.phone && input.phone.trim()) {
    privatePayload.phone = input.phone.trim().slice(0, 40);
  }

  const teacherDocPayload = {
    teacherId,
    ownerUid: safeUid,
    name: fullName.slice(0, 120),
    shortName: shortName.slice(0, 60),
    title: (input.title || 'Associate Voice Teacher').trim().slice(0, 200),
    credentials: (input.credentials || 'Vocal Mastery Voice Studio Faculty').trim().slice(0, 300),
    specialties,
    bio: (
      input.bio?.trim() ||
      `${fullName} teaches private vocal instruction at Vocal Mastery Voice Studio.`
    ).slice(0, 2000),
    imageUrl: safeFirestoreImageUrl(input.imageUrl),
    timeZone: (input.timeZone || 'America/New_York').trim().slice(0, 80),
    isActive: true,
    teachesInPerson: Boolean(input.teachesInPerson),
    wizardCompleted: false,
    weeklyHours: defaultHours,
    breaks: [],
    timeOff: [],
    blockedSlots: [],
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', safeUid), userPayload);
  } catch (err) {
    const info = handleFirestoreError(err, OperationType.CREATE, `users/${safeUid}`);
    throw new Error(`Unable to save teacher account profile in Firestore: ${info.error}`);
  }

  try {
    await setDoc(doc(db, 'users', safeUid, 'private', 'info'), privatePayload);
  } catch (err) {
    const info = handleFirestoreError(err, OperationType.CREATE, `users/${safeUid}/private/info`);
    throw new Error(`Unable to save private teacher contact info in Firestore: ${info.error}`);
  }

  try {
    await setDoc(doc(db, 'teachers', teacherId), teacherDocPayload);
  } catch (err) {
    const info = handleFirestoreError(err, OperationType.CREATE, `teachers/${teacherId}`);
    throw new Error(`Unable to save public teacher profile in Firestore: ${info.error}`);
  }

  return buildSessionFromFirebaseUser(fbUser, 'teacher', teacherId);
}

export async function firebaseRegisterStudent(input: {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  phone?: string;
  address?: StudentAddress;
}): Promise<FirebaseAuthSessionResult> {
  const cleanEmail = input.email.trim().toLowerCase();
  const fullName = `${input.firstName} ${input.lastName}`.trim() || cleanEmail.split('@')[0] || 'Student';

  let fbUser: FirebaseUser;
  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
    fbUser = cred.user;
    await updateProfile(fbUser, { displayName: fullName.slice(0, 100) }).catch(() => {});
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }

  const safeUid = sanitizeId(fbUser.uid);
  try {
    await setDoc(doc(db, 'users', safeUid), {
      uid: safeUid,
      displayName: fullName.slice(0, 100),
      role: 'student',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const priv: Record<string, unknown> = {
      uid: safeUid,
      fullName: fullName.slice(0, 120),
      email: cleanEmail.slice(0, 200),
      updatedAt: serverTimestamp(),
    };
    if (input.phone?.trim()) priv.phone = input.phone.trim().slice(0, 40);
    if (input.address?.street?.trim()) {
      priv.street = input.address.street.trim().slice(0, 200);
      if (input.address.unit?.trim()) priv.unit = input.address.unit.trim().slice(0, 60);
      priv.city = input.address.city.trim().slice(0, 100);
      priv.state = input.address.state.trim().slice(0, 60);
      priv.postalCode = input.address.postalCode.trim().slice(0, 30);
      priv.country = (input.address.country || 'United States').trim().slice(0, 60);
    }
    await setDoc(doc(db, 'users', safeUid, 'private', 'info'), priv);
  } catch (err) {
    const info = handleFirestoreError(err, OperationType.CREATE, `users/${safeUid}`);
    throw new Error(`Account created, but saving Firestore profile failed: ${info.error}`);
  }

  return buildSessionFromFirebaseUser(fbUser, 'student');
}

export async function firebaseSignInWithEmail(
  email: string,
  password: string
): Promise<FirebaseAuthSessionResult> {
  const cleanEmail = email.trim().toLowerCase();
  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    return await buildSessionFromFirebaseUser(cred.user);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export async function firebaseSendPasswordReset(email: string): Promise<void> {
  try {
    await sendPasswordResetEmail(auth, email.trim().toLowerCase());
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

/**
 * Authenticates via Firebase GoogleAuthProvider (email/profile only, no Workspace Calendar scopes).
 * If signing in from the Teacher portal or Create Teacher Account flow and no profile exists yet,
 * creates a teacher user & teacher document in Firestore so onboarding launches immediately.
 */
export async function firebaseSignInOrRegisterWithGoogle(options: {
  portalType: 'student' | 'teacher';
  registerAsNewTeacher?: boolean;
  loginHint?: string;
  teacherDraft?: Partial<RegisterTeacherFirebaseInput>;
}): Promise<FirebaseAuthSessionResult> {
  const googleResult = await signInWithGoogleAuthOnly(options.loginHint);
  const fbUser = googleResult.firebaseUser;
  const safeUid = sanitizeId(fbUser.uid);
  const cleanEmail = (googleResult.email || '').trim().toLowerCase();
  const fullName = (
    options.teacherDraft?.fullName ||
    googleResult.displayName ||
    cleanEmail.split('@')[0] ||
    'Studio Member'
  ).trim();

  const userRef = doc(db, 'users', safeUid);
  let existingUserData: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) existingUserData = snap.data();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${safeUid}`);
  }

  if (!existingUserData) {
    const isAdminEmail = isMasterAdminEmail(cleanEmail);
    const wantsTeacher = options.portalType === 'teacher' || Boolean(options.registerAsNewTeacher);
    const teacherId = isAdminEmail
      ? 'alize'
      : wantsTeacher
      ? `teacher_${safeUid.slice(0, 18)}`
      : undefined;
    const role: UserRole = wantsTeacher ? 'teacher' : 'student';

    try {
      await setDoc(userRef, {
        uid: safeUid,
        displayName: fullName.slice(0, 100),
        role,
        ...(teacherId ? { teacherId } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(doc(db, 'users', safeUid, 'private', 'info'), {
        uid: safeUid,
        fullName: fullName.slice(0, 120),
        email: cleanEmail.slice(0, 200),
        ...(options.teacherDraft?.phone ? { phone: options.teacherDraft.phone.trim().slice(0, 40) } : {}),
        updatedAt: serverTimestamp(),
      });

      if (teacherId && (role === 'teacher' || isAdminEmail)) {
        const tRef = doc(db, 'teachers', teacherId);
        const tSnap = await getDoc(tRef);
        if (!tSnap.exists()) {
          const { firstName, lastName } = splitName(fullName);
          await setDoc(tRef, {
            teacherId,
            ownerUid: safeUid,
            name: fullName.slice(0, 120),
            shortName: formatShortName(firstName, lastName).slice(0, 60),
            title: (options.teacherDraft?.title || (isAdminEmail ? 'Founder, Owner & Principal Voice Teacher' : 'Associate Voice Teacher')).slice(0, 200),
            credentials: (options.teacherDraft?.credentials || 'Vocal Mastery Voice Studio Faculty').slice(0, 300),
            specialties: (options.teacherDraft?.specialties && options.teacherDraft.specialties.length > 0
              ? options.teacherDraft.specialties
              : ['Voice Lessons', 'Body Mapping']
            ).slice(0, 15),
            bio: (
              options.teacherDraft?.bio?.trim() ||
              `${fullName} teaches private vocal instruction at Vocal Mastery Voice Studio.`
            ).slice(0, 2000),
            imageUrl: safeFirestoreImageUrl(options.teacherDraft?.imageUrl || fbUser.photoURL || undefined),
            timeZone: (options.teacherDraft?.timeZone || 'America/New_York').slice(0, 80),
            isActive: true,
            teachesInPerson: Boolean(options.teacherDraft?.teachesInPerson),
            wizardCompleted: isAdminEmail,
            weeklyHours: buildDefaultWeeklyHours(),
            breaks: [],
            timeOff: [],
            blockedSlots: [],
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (err) {
      const info = handleFirestoreError(err, OperationType.WRITE, `users/${safeUid}`);
      throw new Error(`Signed in with Google, but Firestore profile save failed: ${info.error}`);
    }
  }

  return buildSessionFromFirebaseUser(fbUser);
}

export async function firebaseLoadPublicTeachers(): Promise<TeacherProfile[]> {
  try {
    const q = query(collection(db, 'teachers'), where('isActive', '==', true), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => docToTeacherProfile(d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'teachers');
    return [];
  }
}

export async function firebaseLoadTeacherDashboardFallback(teacherId: string): Promise<TeacherProfile> {
  const safeId = sanitizeId(teacherId);
  try {
    const snap = await getDoc(doc(db, 'teachers', safeId));
    if (snap.exists()) {
      return docToTeacherProfile(snap.data(), auth.currentUser?.email || '');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `teachers/${safeId}`);
  }
  const fallback = DEFAULT_PUBLIC_TEACHERS.find((t) => t.id === safeId) || DEFAULT_PUBLIC_TEACHERS[0];
  return {
    id: fallback.id,
    name: fallback.name,
    shortName: fallback.shortName,
    title: fallback.title,
    credentials: fallback.credentials,
    specialties: fallback.specialties,
    bio: fallback.bio,
    imageUrl: fallback.imageUrl,
    calendarEmail: auth.currentUser?.email || fallback.calendarEmail || '',
    phone: fallback.phone,
    timeZone: 'America/New_York',
    weeklyHours: buildDefaultWeeklyHours(),
    breaks: [],
    timeOff: [],
    blockedSlots: [],
    teachesInPerson: fallback.teachesInPerson !== false,
    wizardCompleted: false,
    isActive: true,
    passwordClaimed: true,
  };
}

export async function firebaseSaveTeacherSchedule(
  teacherId: string,
  updates: Partial<TeacherProfile>
): Promise<TeacherProfile> {
  const safeId = sanitizeId(teacherId);
  const ref = doc(db, 'teachers', safeId);
  const existingSnap = await getDoc(ref);
  const ownerUid = auth.currentUser?.uid ? sanitizeId(auth.currentUser.uid) : '';

  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof updates.name === 'string' && updates.name.trim()) {
    const cleanName = updates.name.trim().slice(0, 120);
    const { firstName, lastName } = splitName(cleanName);
    payload.name = cleanName;
    payload.shortName = formatShortName(firstName, lastName).slice(0, 60);
  }
  if (typeof updates.title === 'string') payload.title = updates.title.trim().slice(0, 200);
  if (typeof updates.credentials === 'string') payload.credentials = updates.credentials.trim().slice(0, 300);
  if (Array.isArray(updates.specialties)) {
    payload.specialties = updates.specialties.map((s) => String(s).trim().slice(0, 120)).filter(Boolean).slice(0, 15);
  }
  if (typeof updates.bio === 'string') payload.bio = updates.bio.trim().slice(0, 2000);
  if (typeof updates.imageUrl === 'string') payload.imageUrl = safeFirestoreImageUrl(updates.imageUrl);
  if (typeof updates.timeZone === 'string' && updates.timeZone.trim()) {
    payload.timeZone = updates.timeZone.trim().slice(0, 80);
  }
  if (typeof updates.teachesInPerson === 'boolean') payload.teachesInPerson = updates.teachesInPerson;
  if (typeof updates.wizardCompleted === 'boolean') payload.wizardCompleted = updates.wizardCompleted;
  if (Array.isArray(updates.weeklyHours)) payload.weeklyHours = updates.weeklyHours.slice(0, 7);
  if (Array.isArray(updates.breaks)) payload.breaks = updates.breaks.slice(0, 50);
  if (Array.isArray(updates.timeOff)) payload.timeOff = updates.timeOff.slice(0, 50);
  if (Array.isArray(updates.blockedSlots)) payload.blockedSlots = updates.blockedSlots.slice(0, 200);

  if (existingSnap.exists()) {
    await updateDoc(ref, payload);
  } else if (ownerUid) {
    await setDoc(ref, {
      teacherId: safeId,
      ownerUid,
      name: (updates.name || auth.currentUser?.displayName || 'Voice Teacher').slice(0, 120),
      timeZone: (updates.timeZone || 'America/New_York').slice(0, 80),
      isActive: true,
      ...payload,
    });
  }

  if (updates.phone && ownerUid) {
    await setDoc(
      doc(db, 'users', ownerUid, 'private', 'info'),
      {
        uid: ownerUid,
        fullName: (updates.name || auth.currentUser?.displayName || 'Voice Teacher').slice(0, 120),
        email: (updates.calendarEmail || auth.currentUser?.email || '').slice(0, 200),
        phone: updates.phone.trim().slice(0, 40),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    ).catch(() => {});
  }

  return firebaseLoadTeacherDashboardFallback(safeId);
}
