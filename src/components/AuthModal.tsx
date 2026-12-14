import { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import type { AuthUser } from '../types.ts';
import { connectGoogleWorkspaceAccount } from '../utils/googleWorkspace.ts';
import type { PublicTeacher } from './PublicWebsite.tsx';

interface AuthModalProps {
  initialMode: 'student' | 'teacher';
  teachers: (PublicTeacher & { passwordClaimed?: boolean })[];
  onClose: () => void;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

export function AuthModal({ initialMode, teachers, onClose, onAuthenticated }: AuthModalProps) {
  const [portalType, setPortalType] = useState<'student' | 'teacher'>(initialMode);
  const [studentAction, setStudentAction] = useState<'login' | 'register'>('login');
  const [selectedTeacherId, setSelectedTeacherId] = useState(teachers[0]?.id || 'alize');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');

  const [claimMode, setClaimMode] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const selectedTeacher = teachers.find((t) => t.id === selectedTeacherId);
  const showClaimPrompt = portalType === 'teacher' && (claimMode || (selectedTeacher && !selectedTeacher.passwordClaimed));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (portalType === 'student' && studentAction === 'register') {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, firstName, lastName }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Registration failed.');
        onAuthenticated(data.token, data.user);
        return;
      }

      if (showClaimPrompt) {
        const res = await fetch('/api/auth/claim-teacher', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ teacherId: selectedTeacherId, password }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Unable to set faculty password.');
        onAuthenticated(data.token, data.user);
        return;
      }

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.needsClaim) {
          setClaimMode(true);
          if (data.teacherId) setSelectedTeacherId(data.teacherId);
        }
        throw new Error(data.error || 'Sign in failed.');
      }
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error.');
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
      const { accessToken } = await connectGoogleWorkspaceAccount(hint);
      const res = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          googleAccessToken: accessToken,
          targetTeacherId: portalType === 'teacher' ? selectedTeacherId : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Google sign-in failed.');
      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-md bg-[#121216] border border-white/15 p-6 sm:p-8 max-h-[92vh] overflow-y-auto text-white">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-bold text-[#97ECFA]">Vocal Mastery Account</p>
            <h2 className="font-display text-2xl font-extrabold text-white">
              {portalType === 'teacher' ? 'Faculty & Scheduler Login' : 'Student Portal Login'}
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
        <div className="grid grid-cols-2 bg-[#09090B] border border-white/10 p-1 mb-6">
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
            Student Portal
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
            Faculty (Alize &amp; Alan)
          </button>
        </div>

        {/* Official Google Sign-In Button with account picker */}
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
            {portalType === 'teacher'
              ? 'Sign in with Google (Choose Gmail Account)'
              : 'Sign in with Google'}
          </span>
        </button>
        {portalType === 'teacher' && (
          <p className="text-[11px] text-[#A1A1AA] text-center mb-4">
            Prompts Google account selection so you can pick AlizeSoprano@gmail.com or another faculty Gmail.
          </p>
        )}

        <div className="relative my-4 flex items-center">
          <div className="flex-grow border-t border-white/12" />
          <span className="mx-3 text-xs text-[#A1A1AA]">or use studio credentials</span>
          <div className="flex-grow border-t border-white/12" />
        </div>

        {portalType === 'student' && (
          <div className="mb-4 border border-[#97ECFA]/35 bg-[#09090B] p-3 text-xs">
            <p className="font-bold text-[#97ECFA]">Open Portal Subscription · Coming Soon</p>
            <p className="text-[#D4D4D8] mt-0.5 leading-relaxed">
              Standalone public portal memberships are launching soon. Students with a recurring weekly lesson
              (or a lesson within the last 6 months) automatically receive full access to ear training, games, notes,
              and the studio forum.
            </p>
          </div>
        )}

        {portalType === 'student' && (
          <div className="flex items-center gap-4 text-xs mb-4">
            <button
              type="button"
              onClick={() => setStudentAction('login')}
              className={`pb-1 border-b-2 cursor-pointer ${
                studentAction === 'login'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Existing Student
            </button>
            <button
              type="button"
              onClick={() => setStudentAction('register')}
              className={`pb-1 border-b-2 cursor-pointer ${
                studentAction === 'register'
                  ? 'border-[#97ECFA] text-white font-bold'
                  : 'border-transparent text-[#A1A1AA]'
              }`}
            >
              Create Student Account
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-sm">
          {portalType === 'teacher' && (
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
                {teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.title})
                  </option>
                ))}
              </select>
            </div>
          )}

          {portalType === 'student' && studentAction === 'register' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">First Name</label>
                <input
                  required
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                  placeholder="Maya"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Last Name</label>
                <input
                  required
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                  placeholder="Reynolds"
                />
              </div>
              <p className="col-span-2 text-[11px] text-[#A1A1AA]">
                In the Student Forum, only your first name and last initial are ever shown (e.g., Maya R.).
              </p>
            </div>
          )}

          {!showClaimPrompt && (
            <div>
              <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Email Address</label>
              <input
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                placeholder={
                  portalType === 'teacher' ? 'alizesoprano@gmail.com' : 'you@example.com'
                }
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
              {showClaimPrompt ? `Set First-Run Studio Password for ${selectedTeacher?.name}` : 'Password'}
            </label>
            <input
              required
              type="password"
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
              placeholder={showClaimPrompt ? 'Choose a 6+ character password' : '••••••••'}
            />
            {showClaimPrompt && (
              <p className="text-[11px] text-[#A1A1AA] mt-1 flex items-center gap-1">
                <KeyRound className="w-3 h-3 text-[#97ECFA]" />
                First-time setup: claim this faculty account with your chosen password.
              </p>
            )}
          </div>

          {error && <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#97ECFA]/40 p-2.5">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#97ECFA] py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] disabled:opacity-60 transition-colors cursor-pointer"
          >
            {loading
              ? 'Authenticating...'
              : showClaimPrompt
              ? 'Claim Faculty Account & Enter Dashboard'
              : portalType === 'student' && studentAction === 'register'
              ? 'Create Student Account'
              : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
