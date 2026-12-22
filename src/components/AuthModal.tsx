import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck, UserPlus, X } from 'lucide-react';
import { DEFAULT_PUBLIC_TEACHERS } from '../data/defaultStudioData.ts';
import type { AuthUser, TeacherProfile } from '../types.ts';
import { ApiUnavailableError, safeFetchJson } from '../utils/apiClient.ts';
import {
  firebaseRegisterStudent,
  firebaseRegisterTeacher,
  firebaseSendPasswordReset,
  firebaseSignInOrRegisterWithGoogle,
  firebaseSignInWithEmail,
} from '../utils/firebaseAuthService.ts';
import type { PublicTeacher } from './PublicWebsite.tsx';

interface AuthModalProps {
  initialMode: 'student' | 'teacher';
  teachers: (PublicTeacher & { passwordClaimed?: boolean })[];
  initialResetToken?: string;
  initialResetEmail?: string;
  onClose: () => void;
  onAuthenticated: (token: string, user: AuthUser, createdTeacher?: TeacherProfile) => void;
}

export function AuthModal({
  initialMode,
  teachers,
  initialResetToken,
  initialResetEmail,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const teacherOptions = teachers.length > 0 ? teachers : DEFAULT_PUBLIC_TEACHERS;

  const [portalType, setPortalType] = useState<'student' | 'teacher'>(initialMode);
  const [studentAction, setStudentAction] = useState<'login' | 'register' | 'forgot'>('login');
  const [teacherAction, setTeacherAction] = useState<'login' | 'register_teacher' | 'bootstrap_admin' | 'forgot'>('login');
  const [selectedTeacherId, setSelectedTeacherId] = useState(teacherOptions[0]?.id || 'alize');

  const [bootstrapStatus, setBootstrapStatus] = useState<{
    masterAdminConfigured: boolean;
    adminEmailHint: string;
  }>({ masterAdminConfigured: true, adminEmailHint: 'alizesoprano@gmail.com' });

  const initialTeacher = teacherOptions.find((t) => t.id === (teacherOptions[0]?.id || 'alize'));
  const [email, setEmail] = useState(
    initialMode === 'teacher' ? initialTeacher?.loginEmail || 'alizesoprano@gmail.com' : ''
  );
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [street, setStreet] = useState('');
  const [unit, setUnit] = useState('');
  const [city, setCity] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [country, setCountry] = useState('United States');

  // New Teacher Sign-Up fields
  const [teacherTitle, setTeacherTitle] = useState('Associate Voice Teacher');
  const [teacherCredentials, setTeacherCredentials] = useState('');
  const [teacherSpecialties, setTeacherSpecialties] = useState('Vocal Technique, Body Mapping, Repertoire');
  const [teacherBio, setTeacherBio] = useState('');
  const [teacherTimeZone, setTeacherTimeZone] = useState('America/New_York');
  const [teacherInPerson, setTeacherInPerson] = useState(false);
  const [teacherImageUrl, setTeacherImageUrl] = useState('/studio/logo.png');

  // Forgot Password / Reset state
  const [resetEmail, setResetEmail] = useState(initialResetEmail || '');
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [resetCodeSent, setResetCodeSent] = useState(Boolean(initialResetToken && initialResetEmail));
  const [resetCode, setResetCode] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetNotice, setResetNotice] = useState('');
  const [previewResetUrl, setPreviewResetUrl] = useState('');
  const [showForgotPrompt, setShowForgotPrompt] = useState(false);

  const [claimMode, setClaimMode] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialResetToken && initialResetEmail) {
      setResetToken(initialResetToken);
      setResetEmail(initialResetEmail);
      setResetCodeSent(true);
      setStudentAction('forgot');
      setPortalType('student');
    }
  }, [initialResetToken, initialResetEmail]);

  useEffect(() => {
    safeFetchJson<{ masterAdminConfigured?: boolean; adminEmailHint?: string }>('/api/admin/bootstrap-status')
      .then((d) => {
        if (d) {
          setBootstrapStatus({
            masterAdminConfigured: Boolean(d.masterAdminConfigured),
            adminEmailHint: d.adminEmailHint || 'alizesoprano@gmail.com',
          });
        }
      })
      .catch(() => {
        // Static hosting (GitHub Pages) has no /api server — keep default configured state
      });
  }, []);

  const selectedTeacher = teacherOptions.find((t) => t.id === selectedTeacherId) || teacherOptions[0];
  const showClaimPrompt =
    portalType === 'teacher' &&
    teacherAction === 'login' &&
    (claimMode || (selectedTeacher && selectedTeacher.passwordClaimed === false));

  useEffect(() => {
    if (portalType === 'teacher' && teacherAction === 'login' && selectedTeacher) {
      const targetEmail =
        selectedTeacher.loginEmail ||
        (selectedTeacher.id === 'alize'
          ? 'alizesoprano@gmail.com'
          : selectedTeacher.id === 'alan'
          ? 'alan@vocalmasteryvoicestudio.com'
          : '');
      if (targetEmail) setEmail(targetEmail);
    } else if (portalType === 'teacher' && teacherAction === 'bootstrap_admin') {
      setEmail(bootstrapStatus.adminEmailHint || 'alizesoprano@gmail.com');
    } else if (portalType === 'student') {
      const isFacultyEmail = teacherOptions.some(
        (t) => (t.loginEmail || '').toLowerCase() === email.toLowerCase()
      );
      if (isFacultyEmail) setEmail('');
    }
  }, [portalType, teacherAction, selectedTeacherId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      // Master Admin First-Run Bootstrap (requires live Express backend)
      if (portalType === 'teacher' && teacherAction === 'bootstrap_admin') {
        try {
          const data = await safeFetchJson<{ token: string; user: AuthUser }>('/api/admin/bootstrap', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email,
              password,
              firstName: firstName || 'Alize',
              lastName: lastName || 'Rozsnyai',
            }),
          });
          onAuthenticated(data.token, data.user);
        } catch (err) {
          if (err instanceof ApiUnavailableError) {
            throw new Error(
              'Studio admin bootstrap requires the full-stack Node backend, or click "Continue with Google" with your verified studio email.'
            );
          }
          throw err;
        }
        return;
      }

      // Self-Service New Teacher Account Registration
      if (portalType === 'teacher' && teacherAction === 'register_teacher') {
        const fullName = `${firstName} ${lastName}`.trim();
        const specialtiesList = teacherSpecialties
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

        try {
          const data = await safeFetchJson<{ token: string; user: AuthUser; teacher?: TeacherProfile }>(
            '/api/auth/register-teacher',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fullName,
                email,
                phone,
                password,
                title: teacherTitle,
                credentials: teacherCredentials,
                bio: teacherBio,
                specialties: specialtiesList,
                imageUrl: teacherImageUrl,
                teachesInPerson: teacherInPerson,
                timeZone: teacherTimeZone,
              }),
            }
          );
          // Best-effort sync into Firebase Auth + Firestore if Email/Password is enabled
          void firebaseRegisterTeacher({
            fullName,
            email,
            phone,
            password,
            title: teacherTitle,
            credentials: teacherCredentials,
            bio: teacherBio,
            specialties: specialtiesList,
            imageUrl: teacherImageUrl,
            teachesInPerson: teacherInPerson,
            timeZone: teacherTimeZone,
          }).catch(() => {});
          onAuthenticated(data.token, data.user, data.teacher);
          return;
        } catch (err) {
          if (!(err instanceof ApiUnavailableError)) {
            throw err;
          }
          // Static host fallback -> register directly in Firebase Auth & Firestore
          const fbSession = await firebaseRegisterTeacher({
            fullName,
            email,
            phone,
            password,
            title: teacherTitle,
            credentials: teacherCredentials,
            bio: teacherBio,
            specialties: specialtiesList,
            imageUrl: teacherImageUrl,
            teachesInPerson: teacherInPerson,
            timeZone: teacherTimeZone,
          });
          onAuthenticated(fbSession.token, fbSession.user, fbSession.teacher);
          return;
        }
      }

      // Student Account Registration
      if (portalType === 'student' && studentAction === 'register') {
        const cleanAddress = street.trim()
          ? { street, unit, city, state: stateCode, postalCode, country }
          : undefined;
        try {
          const data = await safeFetchJson<{ token: string; user: AuthUser }>('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email,
              password,
              firstName,
              lastName,
              phone,
              address: cleanAddress,
            }),
          });
          onAuthenticated(data.token, data.user);
          return;
        } catch (err) {
          if (!(err instanceof ApiUnavailableError)) {
            throw err;
          }
          const fbSession = await firebaseRegisterStudent({
            email,
            password,
            firstName,
            lastName,
            phone,
            address: cleanAddress,
          });
          onAuthenticated(fbSession.token, fbSession.user);
          return;
        }
      }

      // First-run faculty password claim
      if (showClaimPrompt) {
        try {
          const data = await safeFetchJson<{ token: string; user: AuthUser }>('/api/auth/claim-teacher', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ teacherId: selectedTeacherId, password }),
          });
          onAuthenticated(data.token, data.user);
          return;
        } catch (err) {
          if (!(err instanceof ApiUnavailableError)) {
            throw err;
          }
          // Static hosting: fallback to Firebase sign-in or teacher registration flow
          const fbSession = await firebaseSignInWithEmail(email, password).catch(() => {
            throw new Error(
              'Sign in with "Continue with Google" or click "Create Teacher Account" to register your faculty Firebase account.'
            );
          });
          onAuthenticated(fbSession.token, fbSession.user, fbSession.teacher);
          return;
        }
      }

      // Standard Email/Password Sign In
      try {
        const data = await safeFetchJson<{
          token: string;
          user: AuthUser;
          needsClaim?: boolean;
          teacherId?: string;
        }>('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email,
            password,
            teacherId: portalType === 'teacher' ? selectedTeacherId : undefined,
          }),
        });
        onAuthenticated(data.token, data.user);
      } catch (err) {
        const errWithData = err as Error & { data?: { needsClaim?: boolean; teacherId?: string; code?: string } };
        if (errWithData.data?.needsClaim) {
          setClaimMode(true);
          if (errWithData.data.teacherId) setSelectedTeacherId(errWithData.data.teacherId);
        }
        if (
          errWithData.data?.code === 'INVALID_PASSWORD' ||
          errWithData.data?.code === 'INVALID_CREDENTIALS' ||
          (err instanceof Error && /password|credential/i.test(err.message))
        ) {
          setShowForgotPrompt(true);
        }
        if (!(err instanceof ApiUnavailableError)) {
          throw err;
        }
        try {
          const fbSession = await firebaseSignInWithEmail(email, password);
          onAuthenticated(fbSession.token, fbSession.user, fbSession.teacher);
        } catch (fbErr) {
          setShowForgotPrompt(true);
          throw fbErr;
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestResetCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setResetNotice('');
    setPreviewResetUrl('');
    setLoading(true);
    try {
      const data = await safeFetchJson<{
        message?: string;
        previewCode?: string;
        previewResetUrl?: string;
        deliveryMethod?: string;
      }>('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail }),
      });
      setResetCodeSent(true);
      if (data.previewResetUrl) setPreviewResetUrl(data.previewResetUrl);
      if (data.previewCode) setResetCode(data.previewCode);
      setResetNotice(
        data.previewResetUrl
          ? `${data.message} Local development preview link & code are shown below so you can test right now.`
          : data.message || 'Check your email for your password reset link.'
      );
    } catch (err) {
      if (err instanceof ApiUnavailableError) {
        try {
          await firebaseSendPasswordReset(resetEmail);
          setResetNotice(
            `Password reset link email sent to ${resetEmail}. Click the link in your inbox to choose a new password, then return here to sign in.`
          );
          return;
        } catch (fbErr) {
          setError(fbErr instanceof Error ? fbErr.message : 'Password reset failed.');
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Reset request failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const data = await safeFetchJson<{ token: string; user: AuthUser }>('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: resetEmail,
          token: resetToken || undefined,
          code: resetToken ? undefined : resetCode,
          newPassword: resetNewPassword,
        }),
      });
      setResetToken('');
      setPreviewResetUrl('');
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(
        err instanceof ApiUnavailableError
          ? 'Please click the password reset link sent to your email inbox to update your password.'
          : err instanceof Error
          ? err.message
          : 'Password reset failed.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      const hint =
        portalType === 'teacher' && selectedTeacherId === 'alize' ? 'AlizeSoprano@gmail.com' : undefined;
      const fullNameDraft = `${firstName} ${lastName}`.trim();

      const fbSession = await firebaseSignInOrRegisterWithGoogle({
        portalType,
        registerAsNewTeacher: portalType === 'teacher' && teacherAction === 'register_teacher',
        loginHint: hint,
        teacherDraft:
          portalType === 'teacher'
            ? {
                fullName: fullNameDraft || undefined,
                phone: phone || undefined,
                title: teacherTitle,
                credentials: teacherCredentials,
                bio: teacherBio,
                specialties: teacherSpecialties
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
                imageUrl: teacherImageUrl,
                teachesInPerson: teacherInPerson,
                timeZone: teacherTimeZone,
              }
            : undefined,
      });

      const idToken = fbSession.token.replace(/^firebase:/, '');
      const isNewTeacherReg = portalType === 'teacher' && teacherAction === 'register_teacher';
      try {
        const data = await safeFetchJson<{ token: string; user: AuthUser; teacher?: TeacherProfile }>('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            firebaseIdToken: idToken,
            targetTeacherId: portalType === 'teacher' && !isNewTeacherReg ? selectedTeacherId : undefined,
            registerAsNewTeacher: isNewTeacherReg,
            teacherProfile: fbSession.teacher,
          }),
        });
        onAuthenticated(data.token, data.user, data.teacher || fbSession.teacher);
      } catch (err) {
        if (err instanceof ApiUnavailableError) {
          onAuthenticated(fbSession.token, fbSession.user, fbSession.teacher);
          return;
        }
        throw err;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  const isForgotView =
    (portalType === 'student' && studentAction === 'forgot') ||
    (portalType === 'teacher' && teacherAction === 'forgot');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-lg bg-[#121216] border border-white/15 p-6 sm:p-8 max-h-[92vh] overflow-y-auto text-white">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-bold text-[#97ECFA]">Vocal Mastery Account</p>
            <h2 className="font-display text-2xl font-extrabold text-white">
              {portalType === 'teacher' ? 'Faculty & Master Admin Login' : 'Student Portal Login'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
            aria-label="Close login modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Portal Switcher */}
        <div className="grid grid-cols-2 bg-[#09090B] border border-white/10 p-1 mb-5">
          <button
            type="button"
            onClick={() => {
              setPortalType('student');
              setError('');
            }}
            className={`py-2 text-xs font-bold transition-colors cursor-pointer ${
              portalType === 'student' ? 'bg-[#97ECFA] text-[#09090B]' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            Student / Client Portal
          </button>
          <button
            type="button"
            onClick={() => {
              setPortalType('teacher');
              setError('');
            }}
            className={`py-2 text-xs font-bold transition-colors cursor-pointer ${
              portalType === 'teacher' ? 'bg-[#97ECFA] text-[#09090B]' : 'text-[#A1A1AA] hover:text-white'
            }`}
          >
            Faculty &amp; Studio Admin
          </button>
        </div>

        {!bootstrapStatus.masterAdminConfigured && portalType === 'teacher' && (
          <div className="mb-4 border border-[#97ECFA] bg-[#97ECFA]/12 p-3 text-xs flex items-center justify-between gap-3">
            <div>
              <p className="font-bold text-[#97ECFA] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4" />
                First-Run Master Administrator Setup Required
              </p>
              <p className="text-[#D4D4D8] mt-0.5">
                Create the Master Owner password before opening Admin Console controls.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTeacherAction('bootstrap_admin')}
              className="bg-[#97ECFA] text-[#09090B] px-3 py-1.5 font-extrabold shrink-0 cursor-pointer"
            >
              Setup Admin
            </button>
          </div>
        )}

        {!isForgotView && teacherAction !== 'bootstrap_admin' && (
          <>
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full border border-white/25 bg-white hover:bg-[#F4F4F5] px-4 py-2.5 flex items-center justify-center gap-3 text-sm font-bold text-[#18181B] transition-colors cursor-pointer mb-2"
            >
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>
                {portalType === 'teacher' && teacherAction === 'register_teacher'
                  ? 'Register Teacher Account with Google'
                  : 'Continue with Google'}
              </span>
            </button>

            <div className="relative my-4 flex items-center">
              <div className="flex-grow border-t border-white/12" />
              <span className="mx-3 text-xs text-[#A1A1AA]">or use studio credentials</span>
              <div className="flex-grow border-t border-white/12" />
            </div>
          </>
        )}

        {/* Sub-navigation Tabs */}
        {portalType === 'student' ? (
          <div className="flex flex-wrap items-center gap-4 text-xs mb-4">
            <button
              type="button"
              onClick={() => {
                setStudentAction('login');
                setError('');
              }}
              className={`pb-1 border-b-2 cursor-pointer ${
                studentAction === 'login'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Existing Client
            </button>
            <button
              type="button"
              onClick={() => {
                setStudentAction('register');
                setError('');
              }}
              className={`pb-1 border-b-2 cursor-pointer ${
                studentAction === 'register'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Create Client Account
            </button>
            <button
              type="button"
              onClick={() => {
                setStudentAction('forgot');
                setResetEmail(email);
                setError('');
              }}
              className={`pb-1 border-b-2 cursor-pointer ${
                studentAction === 'forgot'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Forgot Password
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-4 text-xs mb-4">
            <button
              type="button"
              onClick={() => {
                setTeacherAction('login');
                setError('');
              }}
              className={`pb-1 border-b-2 cursor-pointer ${
                teacherAction === 'login'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Faculty Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setTeacherAction('register_teacher');
                setEmail('');
                setPassword('');
                setError('');
              }}
              className={`pb-1 border-b-2 cursor-pointer inline-flex items-center gap-1 ${
                teacherAction === 'register_teacher'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              Create Teacher Account
            </button>
            {!bootstrapStatus.masterAdminConfigured && (
              <button
                type="button"
                onClick={() => {
                  setTeacherAction('bootstrap_admin');
                  setError('');
                }}
                className={`pb-1 border-b-2 cursor-pointer ${
                  teacherAction === 'bootstrap_admin'
                    ? 'border-[#97ECFA] text-white font-bold'
                    : 'border-transparent text-[#A1A1AA]'
                }`}
              >
                Master Admin Setup
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setTeacherAction('forgot');
                setResetEmail(email);
                setError('');
              }}
              className={`pb-1 border-b-2 cursor-pointer ${
                teacherAction === 'forgot'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Forgot Password
            </button>
          </div>
        )}

        {isForgotView ? (
          <div className="space-y-4 text-sm">
            {resetNotice && !resetCodeSent && (
              <p className="text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-2.5">
                {resetNotice}
              </p>
            )}
            {!resetCodeSent ? (
              <form onSubmit={handleRequestResetCode} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Account Email Address</label>
                  <input
                    required
                    type="email"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white"
                    placeholder="you@example.com"
                  />
                </div>
                {error && <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#97ECFA]/40 p-2.5">{error}</p>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#97ECFA] py-2.5 font-extrabold text-[#09090B] cursor-pointer"
                >
                  {loading ? 'Sending Reset Email...' : 'Send Password Reset'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleConfirmResetPassword} className="space-y-4">
                {resetToken ? (
                  <div className="border border-[#97ECFA]/40 bg-[#97ECFA]/10 p-3 text-xs text-[#E4E4E7]">
                    <p className="font-bold text-[#97ECFA]">Secure Email Link Verified</p>
                    <p className="mt-1">Choose a new password for <strong>{resetEmail}</strong>.</p>
                  </div>
                ) : (
                  <>
                    {resetNotice && (
                      <div className="text-xs text-[#86EFAC] bg-[#166534]/25 border border-[#22C55E]/40 p-2.5 space-y-2">
                        <p>{resetNotice}</p>
                        {previewResetUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                const hash = new URL(previewResetUrl).hash;
                                const qIdx = hash.indexOf('?');
                                if (qIdx >= 0) {
                                  const sp = new URLSearchParams(hash.slice(qIdx + 1));
                                  const tok = sp.get('token');
                                  const em = sp.get('email');
                                  if (tok) setResetToken(tok);
                                  if (em) setResetEmail(em);
                                }
                              } catch {
                                // Ignore malformed preview URL
                              }
                            }}
                            className="inline-block bg-[#97ECFA] px-3 py-1 text-[11px] font-extrabold text-[#09090B] cursor-pointer"
                          >
                            Open Dev Preview Reset Link
                          </button>
                        )}
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                        6-Digit Verification Code (or click the link in your email)
                      </label>
                      <input
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-white"
                        placeholder="123456"
                      />
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">New Password (6+ chars)</label>
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white"
                    placeholder="Choose a new password"
                  />
                </div>
                {error && <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#97ECFA]/40 p-2.5">{error}</p>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-[#97ECFA] py-2.5 font-extrabold text-[#09090B] cursor-pointer"
                >
                  {loading ? 'Updating Password...' : 'Save New Password & Sign In'}
                </button>
              </form>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 text-sm">
            {portalType === 'teacher' && teacherAction === 'login' && (
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Faculty Profile</label>
                <select
                  value={selectedTeacherId}
                  onChange={(e) => {
                    setSelectedTeacherId(e.target.value);
                    setClaimMode(false);
                    setError('');
                  }}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                >
                  {teacherOptions.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.id === 'alize' ? 'Owner & Master Admin' : 'Voice Faculty'})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {((portalType === 'student' && studentAction === 'register') ||
              (portalType === 'teacher' && (teacherAction === 'register_teacher' || teacherAction === 'bootstrap_admin'))) && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">First Name *</label>
                  <input
                    required
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white"
                    placeholder="Maya"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Last Name *</label>
                  <input
                    required
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white"
                    placeholder="Reynolds"
                  />
                </div>
              </div>
            )}

            {!showClaimPrompt && (
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Email Address *</label>
                <input
                  required
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white"
                  placeholder={portalType === 'teacher' ? 'alizesoprano@gmail.com' : 'you@example.com'}
                />
              </div>
            )}

            {portalType === 'student' && studentAction === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Cell Phone *</label>
                  <input
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 font-mono text-white"
                    placeholder="(215) 555-0144"
                  />
                </div>
                <div className="border border-white/15 bg-[#09090B] p-3 space-y-2 text-xs">
                  <p className="font-bold text-[#97ECFA]">Billing Address</p>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      required
                      value={street}
                      onChange={(e) => setStreet(e.target.value)}
                      className="col-span-2 border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                      placeholder="Street Address *"
                    />
                    <input
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                      className="border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                      placeholder="Apt / Unit"
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <input
                      required
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className="border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                      placeholder="City *"
                    />
                    <input
                      required
                      value={stateCode}
                      onChange={(e) => setStateCode(e.target.value)}
                      className="border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                      placeholder="State *"
                    />
                    <input
                      required
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                      className="border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                      placeholder="ZIP *"
                    />
                    <input
                      required
                      value={country}
                      onChange={(e) => setCountry(e.target.value)}
                      className="border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                      placeholder="Country *"
                    />
                  </div>
                </div>
              </>
            )}

            {portalType === 'teacher' && teacherAction === 'register_teacher' && (
              <div className="space-y-3 border border-white/15 bg-[#09090B] p-3.5 text-xs">
                <p className="font-bold text-[#97ECFA]">New Teacher Profile (Launches 8-Step Calendar Wizard)</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Phone Number *"
                    className="border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                  />
                  <select
                    value={teacherTimeZone}
                    onChange={(e) => setTeacherTimeZone(e.target.value)}
                    className="border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                  >
                    <option value="America/New_York">America/New_York</option>
                    <option value="America/Chicago">America/Chicago</option>
                    <option value="America/Denver">America/Denver</option>
                    <option value="America/Los_Angeles">America/Los_Angeles</option>
                  </select>
                </div>
                <input
                  value={teacherTitle}
                  onChange={(e) => setTeacherTitle(e.target.value)}
                  placeholder="Title (e.g. Associate Voice Teacher)"
                  className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                />
                <input
                  value={teacherCredentials}
                  onChange={(e) => setTeacherCredentials(e.target.value)}
                  placeholder="Degrees / Credentials"
                  className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                />
                <input
                  value={teacherSpecialties}
                  onChange={(e) => setTeacherSpecialties(e.target.value)}
                  placeholder="Specialties (comma-separated)"
                  className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                />
                <input
                  value={teacherImageUrl}
                  onChange={(e) => setTeacherImageUrl(e.target.value)}
                  placeholder="Profile Photo URL"
                  className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 font-mono text-white"
                />
                <textarea
                  rows={2}
                  value={teacherBio}
                  onChange={(e) => setTeacherBio(e.target.value)}
                  placeholder="Short teaching bio"
                  className="w-full border border-white/20 bg-[#121216] px-2.5 py-1.5 text-white"
                />
                <label className="flex items-center gap-2 text-[#D4D4D8] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teacherInPerson}
                    onChange={(e) => setTeacherInPerson(e.target.checked)}
                  />
                  <span>Teach in-person in West Philadelphia (as well as Online)</span>
                </label>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                {showClaimPrompt
                  ? `Set First-Run Studio Password for ${selectedTeacher?.name}`
                  : teacherAction === 'bootstrap_admin'
                  ? 'Master Administrator Password (min 8 chars)'
                  : 'Password *'}
              </label>
              <input
                required
                type="password"
                minLength={teacherAction === 'bootstrap_admin' ? 8 : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                placeholder={showClaimPrompt ? 'Choose a 6+ character password' : '••••••••'}
              />
              {showClaimPrompt && (
                <p className="text-[11px] text-[#A1A1AA] mt-1 flex items-center gap-1">
                  <KeyRound className="w-3 h-3 text-[#97ECFA]" />
                  First-time setup: choose a password (6+ chars) to claim this faculty dashboard.
                </p>
              )}
            </div>

            {error && (
              <div className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#97ECFA]/40 p-3 space-y-2">
                <p>{error}</p>
                {showForgotPrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(email);
                      setResetToken('');
                      setResetCodeSent(false);
                      setResetNotice('');
                      setPreviewResetUrl('');
                      setError('');
                      setShowForgotPrompt(false);
                      if (portalType === 'teacher') setTeacherAction('forgot');
                      else setStudentAction('forgot');
                    }}
                    className="inline-flex items-center gap-1.5 font-bold text-[#97ECFA] underline hover:text-white cursor-pointer"
                  >
                    Forgot your password? Email me a reset link →
                  </button>
                )}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#97ECFA] py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] disabled:opacity-60 transition-colors cursor-pointer"
            >
              {loading
                ? 'Authenticating...'
                : showClaimPrompt
                ? 'Claim Faculty Account & Enter Dashboard'
                : portalType === 'teacher' && teacherAction === 'bootstrap_admin'
                ? 'Initialize Master Administrator Account'
                : portalType === 'teacher' && teacherAction === 'register_teacher'
                ? 'Create Teacher Account & Launch Setup Wizard'
                : portalType === 'student' && studentAction === 'register'
                ? 'Create Client Account'
                : 'Sign In'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
