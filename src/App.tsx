import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import {
  DEFAULT_PUBLIC_REVIEWS,
  DEFAULT_PUBLIC_SERVICES,
  DEFAULT_PUBLIC_TEACHERS,
} from './data/defaultStudioData.ts';
import type { AuthUser, ServiceItem, StudioReview } from './types.ts';
import { testConnection } from './utils/firebase.ts';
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
        <div className="min-h-screen bg-[#09090B] text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#121216] border border-white/20 p-6 space-y-4">
            <h1 className="font-display text-2xl font-extrabold text-[#97ECFA]">
              Vocal Mastery Voice Studio
            </h1>
            <p className="text-sm text-[#D4D4D8]">
              Something went wrong displaying this screen: {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="bg-[#97ECFA] px-4 py-2 text-xs font-extrabold text-[#09090B] cursor-pointer"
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

  // Session token held strictly in React memory (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  const isFacultyRole = (role?: string) => role === 'teacher' || role === 'owner' || role === 'admin';

  useEffect(() => {
    void testConnection();
    fetch('/api/studio/public')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data) => {
        if (Array.isArray(data.teachers) && data.teachers.length > 0) setTeachers(data.teachers);
        if (Array.isArray(data.services) && data.services.length > 0) setServices(data.services);
        if (Array.isArray(data.reviews) && data.reviews.length > 0) setReviews(data.reviews);
        setHelcimConfigured(Boolean(data.helcimConfigured));
      })
      .catch(() => {});

    // Check URL hash for direct Video Studio room links (#studio/vmvs-...), portal login (#portal), or #teacher
    const hash = window.location.hash;
    if (hash.startsWith('#studio/')) {
      const id = hash.slice('#studio/'.length).trim();
      if (id) {
        setStudioRoomId(id);
        setView('studio');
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
    if (authToken) {
      fetch('/api/auth/me', { headers: { Authorization: `Bearer ${authToken}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.user) setUser(d.user);
        })
        .catch(() => {});
    }
    setView('booking');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAuthenticated = (token: string, loggedUser: AuthUser) => {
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
      <div className="min-h-screen bg-[#09090B] text-[#FAFAFA]">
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
            onClose={() => setAuthModalMode(null)}
            onAuthenticated={handleAuthenticated}
          />
        )}
      </div>
    </StudioErrorBoundary>
  );
}
