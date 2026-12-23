import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import {
  DEFAULT_PUBLIC_REVIEWS,
  DEFAULT_PUBLIC_SERVICES,
  DEFAULT_PUBLIC_TEACHERS,
} from './data/defaultStudioData.ts';
import type { AuthUser, ServiceItem, StudioReview, TeacherProfile } from './types.ts';
import { safeFetchJson } from './utils/apiClient.ts';
import { testConnection } from './utils/firebase.ts';
import { firebaseLoadPublicTeachers, isFirebaseSessionToken } from './utils/firebaseAuthService.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { BookingFlow } from './components/BookingFlow.tsx';
import { Header, type AppView } from './components/Header.tsx';
import { MusicianVideoRoom } from './components/MusicianVideoRoom.tsx';
import { PublicWebsite, type PublicTeacher } from './components/PublicWebsite.tsx';
import { StudentPortal } from './components/StudentPortal.tsx';
import { TeacherDashboard } from './components/TeacherDashboard.tsx';
import { VocalToolbox } from './components/VocalToolbox.tsx';

class StudioErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected studio view error.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Studio UI boundary caught error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#06080D] text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#0E121A] border border-white/20 p-6 space-y-4">
            <h1 className="font-display text-2xl font-extrabold text-[#E8B954]">
              Vocal Mastery Voice Studio
            </h1>
            <p className="text-sm text-[#DCD3C2]">
              Something went wrong displaying this screen: {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] cursor-pointer"
            >
              Reload View
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [view, setView] = useState<AppView>('home');
  const [studioRoomId, setStudioRoomId] = useState<string>('vmvs-studio-demo-01');

  const [teachers, setTeachers] = useState<(PublicTeacher & { passwordClaimed?: boolean })[]>(DEFAULT_PUBLIC_TEACHERS);
  const [services, setServices] = useState<ServiceItem[]>(DEFAULT_PUBLIC_SERVICES);
  const [reviews, setReviews] = useState<StudioReview[]>(DEFAULT_PUBLIC_REVIEWS);
  const [helcimConfigured, setHelcimConfigured] = useState(false);

  const [bookingPreset, setBookingPreset] = useState<{ serviceId?: string; teacherId?: string }>({});
  const [authModalMode, setAuthModalMode] = useState<'student' | 'teacher' | null>(null);
  const [resetLinkParams, setResetLinkParams] = useState<{ token: string; email: string } | null>(null);

  // Session token held strictly in React memory (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  const isFacultyRole = (role?: string) => role === 'teacher' || role === 'owner' || role === 'admin';

  const mergeTeacherLists = (
    baseList: (PublicTeacher & { passwordClaimed?: boolean })[],
    incoming: (PublicTeacher & { passwordClaimed?: boolean })[]
  ) => {
    const alizeHeadshot = '/assets/aistudio/Alize_Francheska_Rozsnyai_-_EA_Headshot__48d8d7f0.jpg';
    const map = new Map<string, PublicTeacher & { passwordClaimed?: boolean }>();
    for (const t of baseList) map.set(t.id, t);
    for (const t of incoming) {
      const merged = { ...(map.get(t.id) || {}), ...t };
      if (
        merged.id === 'alize' ||
        merged.loginEmail?.toLowerCase() === 'alizesoprano@gmail.com'
      ) {
        merged.name = 'Alize Francheska Rozsnyai';
        merged.title = 'Founder and Lead Voice Teacher';
        if (
          !merged.imageUrl ||
          merged.imageUrl === '/studio/logo.png' ||
          merged.imageUrl === '/studio/alize.jpg'
        ) {
          merged.imageUrl = alizeHeadshot;
        }
        const defaultAlize = map.get('alize');
        if (defaultAlize?.bio && (!merged.bio || !merged.bio.includes('Carnegie Hall'))) {
          merged.bio = defaultAlize.bio;
        }
      }
      map.set(merged.id, merged);
    }
    return Array.from(map.values());
  };

  useEffect(() => {
    void testConnection();

    // Load Express public studio data when API server is running
    safeFetchJson<{
      teachers?: (PublicTeacher & { passwordClaimed?: boolean })[];
      services?: ServiceItem[];
      reviews?: StudioReview[];
      helcimConfigured?: boolean;
    }>('/api/studio/public')
      .then((data) => {
        if (Array.isArray(data.teachers) && data.teachers.length > 0) {
          setTeachers((prev) => mergeTeacherLists(prev, data.teachers!));
        }
        if (Array.isArray(data.services) && data.services.length > 0) setServices(data.services);
        if (Array.isArray(data.reviews) && data.reviews.length > 0) setReviews(data.reviews);
        setHelcimConfigured(Boolean(data.helcimConfigured));
      })
      .catch(() => {});

    // Also hydrate self-registered Firestore teachers for static GitHub Pages deployments
    void firebaseLoadPublicTeachers().then((fbTeachers) => {
      if (fbTeachers.length > 0) {
        setTeachers((prev) => mergeTeacherLists(prev, fbTeachers));
      }
    });

    // Check URL hash for direct Video Studio room links (#studio/vmvs-...), portal login (#portal), or #teacher
    const hash = window.location.hash;
    if (hash.startsWith('#studio/')) {
      const id = hash.slice('#studio/'.length).trim();
      if (id) {
        setStudioRoomId(id);
        setView('studio');
      }
    } else if (hash.startsWith('#reset-password')) {
      const qIndex = hash.indexOf('?');
      if (qIndex >= 0) {
        const params = new URLSearchParams(hash.slice(qIndex + 1));
        const token = params.get('token') || '';
        const emailParam = params.get('email') || '';
        if (token && emailParam) {
          setResetLinkParams({ token, email: emailParam });
          setAuthModalMode('student');
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
        }
      }
    } else if (hash === '#portal') {
      setAuthModalMode('student');
    } else if (hash === '#teacher') {
      setAuthModalMode('teacher');
    }
  }, []);

  const handleNavigate = (nextView: AppView, sectionId?: string) => {
    setView(nextView);
    if (nextView === 'home' && sectionId) {
      setTimeout(() => {
        document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleStartBooking = (serviceId?: string, teacherId?: string) => {
    setBookingPreset({ serviceId, teacherId });
    if (authToken && !isFirebaseSessionToken(authToken)) {
      safeFetchJson<{ user?: AuthUser }>('/api/auth/me', {
        headers: { Authorization: `Bearer ${authToken}` },
      })
        .then((d) => {
          if (d?.user) setUser(d.user);
        })
        .catch(() => {});
    }
    setView('booking');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAuthenticated = (token: string, loggedUser: AuthUser, createdTeacher?: TeacherProfile) => {
    if (createdTeacher) {
      setTeachers((prev) => mergeTeacherLists(prev, [createdTeacher]));
    }
    setAuthToken(token);
    setUser(loggedUser);
    setAuthModalMode(null);
    setView(isFacultyRole(loggedUser.role) ? 'teacher' : 'student');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLogout = () => {
    setAuthToken(null);
    setUser(null);
    setView('home');
  };

  const handleEnterStudioRoom = (roomId: string) => {
    setStudioRoomId(roomId);
    window.location.hash = `studio/${roomId}`;
    setView('studio');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <StudioErrorBoundary>
      <div className="min-h-screen bg-[#06080D] text-[#FBF6EC]">
        <Header
          currentView={view}
          user={user}
          onNavigate={handleNavigate}
          onOpenAuth={(mode) => setAuthModalMode(mode)}
        />

        {view === 'home' && (
          <PublicWebsite
            teachers={teachers}
            services={services}
            reviews={reviews}
            onStartBooking={handleStartBooking}
            onNavigate={handleNavigate}
            onOpenAuth={(mode) => setAuthModalMode(mode)}
          />
        )}

        {view === 'toolbox' && (
          <VocalToolbox
            helcimConfigured={helcimConfigured}
            authToken={authToken}
            user={user}
            onBackHome={() => handleNavigate('home')}
            onOpenBooking={(serviceId) => handleStartBooking(serviceId)}
            onOpenAuth={(mode) => setAuthModalMode(mode)}
          />
        )}

        {view === 'booking' && (
          <BookingFlow
            teachers={teachers}
            services={services}
            helcimConfigured={helcimConfigured}
            initialServiceId={bookingPreset.serviceId}
            initialTeacherId={bookingPreset.teacherId}
            authToken={authToken}
            user={user}
            onBackHome={() => handleNavigate('home')}
            onEnterStudioRoom={handleEnterStudioRoom}
            onAuthenticatedFromBooking={(newToken, newUser) => {
              setAuthToken(newToken);
              setUser(newUser);
            }}
            onOpenStudentPortal={() => handleNavigate('student')}
          />
        )}

        {view === 'student' && authToken && user && (
          <StudentPortal
            token={authToken}
            user={user}
            helcimConfigured={helcimConfigured}
            onLogout={handleLogout}
            onBookLesson={(serviceId) => handleStartBooking(serviceId)}
            onEnterStudioRoom={handleEnterStudioRoom}
            onOpenToolbox={() => handleNavigate('toolbox')}
            onUserUpdated={(updated) => setUser(updated)}
          />
        )}

        {view === 'teacher' && authToken && user && isFacultyRole(user.role) && (
          <TeacherDashboard
            token={authToken}
            user={user}
            onLogout={handleLogout}
            onEnterStudioRoom={handleEnterStudioRoom}
          />
        )}

        {view === 'studio' && (
          <MusicianVideoRoom
            roomId={studioRoomId}
            token={authToken}
            user={user}
            onExit={() => {
              window.location.hash = '';
              if (user) {
                setView(isFacultyRole(user.role) ? 'teacher' : 'student');
              } else {
                setView('home');
              }
            }}
          />
        )}

        {authModalMode && (
          <AuthModal
            initialMode={authModalMode}
            teachers={teachers}
            initialResetToken={resetLinkParams?.token}
            initialResetEmail={resetLinkParams?.email}
            onClose={() => {
              setAuthModalMode(null);
              setResetLinkParams(null);
            }}
            onAuthenticated={(tok, u, createdTeacher) => {
              setResetLinkParams(null);
              handleAuthenticated(tok, u, createdTeacher);
            }}
          />
        )}
      </div>
    </StudioErrorBoundary>
  );
}
