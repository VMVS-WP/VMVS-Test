import { useEffect, useState } from 'react';
import type { AuthUser, ServiceItem, StudioReview } from './types.ts';
import { AuthModal } from './components/AuthModal.tsx';
import { BookingFlow } from './components/BookingFlow.tsx';
import { Header, type AppView } from './components/Header.tsx';
import { MusicianVideoRoom } from './components/MusicianVideoRoom.tsx';
import { PublicWebsite, type PublicTeacher } from './components/PublicWebsite.tsx';
import { StudentPortal } from './components/StudentPortal.tsx';
import { TeacherDashboard } from './components/TeacherDashboard.tsx';
import { VocalToolbox } from './components/VocalToolbox.tsx';

export default function App() {
  const [view, setView] = useState<AppView>('home');
  const [studioRoomId, setStudioRoomId] = useState<string>('vmvs-studio-demo-01');

  const [teachers, setTeachers] = useState<(PublicTeacher & { passwordClaimed?: boolean })[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [reviews, setReviews] = useState<StudioReview[]>([]);
  const [helcimConfigured, setHelcimConfigured] = useState(false);

  const [bookingPreset, setBookingPreset] = useState<{ serviceId?: string; teacherId?: string }>({});
  const [authModalMode, setAuthModalMode] = useState<'student' | 'teacher' | null>(null);

  // Session token held strictly in React memory (never localStorage)
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    fetch('/api/studio/public')
      .then((r) => r.json())
      .then((data) => {
        setTeachers(data.teachers || []);
        setServices(data.services || []);
        setReviews(data.reviews || []);
        setHelcimConfigured(Boolean(data.helcimConfigured));
      })
      .catch(() => {});

    // Check URL hash for direct Video Studio room links (#studio/vmvs-...) or portal login links (#portal)
    const hash = window.location.hash;
    if (hash.startsWith('#studio/')) {
      const id = hash.slice('#studio/'.length).trim();
      if (id) {
        setStudioRoomId(id);
        setView('studio');
      }
    } else if (hash === '#portal') {
      setAuthModalMode('student');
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
    setView(loggedUser.role === 'teacher' || loggedUser.role === 'owner' ? 'teacher' : 'student');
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
          onLogout={handleLogout}
          onBookLesson={(serviceId) => handleStartBooking(serviceId)}
          onEnterStudioRoom={handleEnterStudioRoom}
          onOpenToolbox={() => handleNavigate('toolbox')}
        />
      )}

      {view === 'teacher' && authToken && user && (user.role === 'teacher' || user.role === 'owner') && (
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
              setView(user.role === 'teacher' || user.role === 'owner' ? 'teacher' : 'student');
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
  );
}
