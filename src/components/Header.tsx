import type { AuthUser } from '../types.ts';
import { StudioLogo } from './StudioLogo.tsx';

export type AppView = 'home' | 'toolbox' | 'booking' | 'student' | 'teacher' | 'studio';

interface HeaderProps {
  currentView: AppView;
  user: AuthUser | null;
  onNavigate: (view: AppView, sectionId?: string) => void;
  onOpenAuth: (mode: 'student' | 'teacher') => void;
}

const CONCERT_BANNER_URL = '/assets/aistudio/Vocal_Mastery_Studio_Concert_Banner_2027_d90ab415.png';

export function Header({ currentView, user, onNavigate, onOpenAuth }: HeaderProps) {
  const isFacultyOrAdmin = user?.role === 'teacher' || user?.role === 'owner' || user?.role === 'admin';

  const handlePortalClick = () => {
    if (user) {
      onNavigate(isFacultyOrAdmin ? 'teacher' : 'student');
    } else {
      onOpenAuth('student');
    }
  };

  const navLinks = (
    <>
      <button
        type="button"
        onClick={() => onNavigate('home', 'methodology')}
        className="hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Methodology
      </button>
      <button
        type="button"
        onClick={() => onNavigate('toolbox')}
        className={`hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          currentView === 'toolbox' ? 'text-[#E8B954] underline decoration-[#E8B954] underline-offset-4' : ''
        }`}
      >
        The Toolbox
      </button>
      <button
        type="button"
        onClick={() => onNavigate('home', 'team')}
        className="hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        About the Teachers
      </button>
      <button
        type="button"
        onClick={() => onNavigate('booking')}
        className={`hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          currentView === 'booking' ? 'text-[#E8B954] underline decoration-[#E8B954] underline-offset-4' : ''
        }`}
      >
        Scheduling
      </button>
      <button
        type="button"
        onClick={() => onNavigate('home', 'lessons')}
        className="hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Lessons &amp; Rates
      </button>
      <button
        type="button"
        onClick={() => onNavigate('home', 'policies')}
        className="hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Policies &amp; Contact
      </button>
      <button
        type="button"
        onClick={handlePortalClick}
        className={`hover:text-[#E8B954] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          currentView === 'student' || currentView === 'teacher'
            ? 'text-[#E8B954] underline decoration-[#E8B954] underline-offset-4'
            : ''
        }`}
      >
        {isFacultyOrAdmin
          ? user?.role === 'owner' || user?.role === 'admin'
            ? 'Admin & Faculty'
            : 'Faculty Portal'
          : 'Student Portal'}
      </button>
    </>
  );

  return (
    <>
      {/* Official Concert Banner Website Header (scrolls naturally away; hidden inside active video room) */}
      {currentView !== 'studio' && (
        <div
          className="relative w-full overflow-hidden bg-[#04060A]"
          style={{
            backgroundImage:
              'radial-gradient(ellipse 38% 85% at 0% 25%, rgba(0, 200, 255, 0.22) 0%, transparent 70%), radial-gradient(ellipse 38% 85% at 100% 25%, rgba(224, 40, 168, 0.22) 0%, transparent 70%)',
          }}
        >
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="block w-full cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#E8B954]"
            aria-label="Vocal Mastery Voice Studio — Return to Homepage"
          >
            <img
              src={CONCERT_BANNER_URL}
              alt="Vocal Mastery Voice Studio — Singing, Acting, Musicianship & Piano — Philadelphia — www.VocalMasteryVoiceStudio.com"
              referrerPolicy="no-referrer"
              className={`mx-auto block w-full object-contain ${
                currentView === 'home' ? 'max-w-[1440px] max-h-[460px]' : 'max-w-[1200px] max-h-[210px]'
              }`}
            />
          </button>
          <div className="concert-wave-border w-full" aria-hidden="true" />
        </div>
      )}

      {/* Compact Sticky Navigation Bar styled to match the Concert Banner */}
      <header className="sticky top-0 z-40 border-b border-[#E8B954]/30 bg-[#06080D]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1260px] items-center justify-between gap-4 px-5 py-2.5">
          {/* Zone 1: Gold Emblem + Classical Serif Wordmark matching the Banner */}
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex items-center gap-3 text-left whitespace-nowrap shrink-0 cursor-pointer group"
          >
            <StudioLogo size="xs" />
            <span className="font-display text-sm sm:text-lg font-bold tracking-[0.06em] uppercase leading-none">
              <span className="text-ivory-gold-gradient group-hover:opacity-90 transition-opacity">
                Vocal Mastery
              </span>{' '}
              <span className="hidden sm:inline text-gold-gradient group-hover:opacity-90 transition-opacity">
                Voice Studio
              </span>
            </span>
          </button>

          {/* Zone 2: Quick Jump Navigation Titles */}
          <nav
            aria-label="Studio sections"
            className="hidden lg:flex items-center gap-5 text-xs font-semibold tracking-wide text-[#EDE5D5]"
          >
            {navLinks}
          </nav>

          {/* Zone 3: Primary Stage-Gold CTA */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('booking')}
              className="btn-stage-gold px-4 sm:px-5 py-2 text-xs sm:text-sm font-display font-bold tracking-wide transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Book a Lesson
            </button>
          </div>
        </div>

        {/* Responsive Quick-Links Row on Tablet/Mobile */}
        <nav
          aria-label="Quick studio links"
          className="lg:hidden border-t border-[#E8B954]/15 px-5 py-2 flex items-center gap-5 overflow-x-auto text-xs font-semibold text-[#EDE5D5]"
        >
          {navLinks}
        </nav>
      </header>
    </>
  );
}
