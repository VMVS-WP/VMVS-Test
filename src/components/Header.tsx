import type { AuthUser } from '../types.ts';
import { StudioLogo } from './StudioLogo.tsx';

export type AppView = 'home' | 'toolbox' | 'booking' | 'student' | 'teacher' | 'studio';

interface HeaderProps {
  currentView: AppView;
  user: AuthUser | null;
  onNavigate: (view: AppView, sectionId?: string) => void;
  onOpenAuth: (mode: 'student' | 'teacher') => void;
}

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
        className="hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Methodology
      </button>
      <button
        type="button"
        onClick={() => onNavigate('toolbox')}
        className={`hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          currentView === 'toolbox' ? 'text-[#97ECFA] underline underline-offset-4' : ''
        }`}
      >
        The Toolbox
      </button>
      <button
        type="button"
        onClick={() => onNavigate('home', 'team')}
        className="hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        About the Teachers
      </button>
      <button
        type="button"
        onClick={() => onNavigate('booking')}
        className={`hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          currentView === 'booking' ? 'text-[#97ECFA] underline underline-offset-4' : ''
        }`}
      >
        Scheduling
      </button>
      <button
        type="button"
        onClick={() => onNavigate('home', 'lessons')}
        className="hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Lessons &amp; Rates
      </button>
      <button
        type="button"
        onClick={() => onNavigate('home', 'policies')}
        className="hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Policies &amp; Contact
      </button>
      <button
        type="button"
        onClick={handlePortalClick}
        className={`hover:text-[#97ECFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          currentView === 'student' || currentView === 'teacher' ? 'text-[#97ECFA] underline underline-offset-4' : ''
        }`}
      >
        {isFacultyOrAdmin ? (user?.role === 'owner' || user?.role === 'admin' ? 'Admin & Faculty' : 'Faculty Portal') : 'Student Portal'}
      </button>
    </>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-white/15 bg-[#09090B]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1260px] items-center justify-between gap-4 px-5 py-3">
        {/* Zone 1: Exact Studio Logo + Full Title */}
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex items-center gap-3 text-left whitespace-nowrap shrink-0 cursor-pointer group"
        >
          <StudioLogo size="xs" />
          <span className="font-display text-base sm:text-xl font-extrabold tracking-tight text-[#DED3BE] group-hover:text-white transition-colors">
            Vocal Mastery Voice Studio
          </span>
        </button>

        {/* Zone 2: Quick Jump Navigation Titles */}
        <nav
          aria-label="Studio sections"
          className="hidden lg:flex items-center gap-5 text-sm font-semibold text-[#E4E4E7]"
        >
          {navLinks}
        </nav>

        {/* Zone 3: Primary Light Blue CTA */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('booking')}
            className="bg-[#97ECFA] px-4 sm:px-5 py-2.5 text-xs sm:text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Book a Lesson
          </button>
        </div>
      </div>

      {/* Responsive Quick-Links Row on Tablet/Mobile */}
      <nav
        aria-label="Quick studio links"
        className="lg:hidden border-t border-white/10 px-5 py-2 flex items-center gap-5 overflow-x-auto text-xs font-semibold text-[#E4E4E7]"
      >
        {navLinks}
      </nav>
    </header>
  );
}
