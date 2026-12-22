interface StudioLogoProps {
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function StudioLogo({ className = '', size = 'md' }: StudioLogoProps) {
  const dims =
    size === 'xs'
      ? 'w-10 h-10 text-base'
      : size === 'sm'
      ? 'w-12 h-12 text-lg'
      : size === 'lg'
      ? 'w-24 h-24 text-4xl'
      : 'w-16 h-16 text-2xl';

  const strokeWidth = size === 'xs' ? 1.5 : 1.3;

  return (
    <span
      role="img"
      aria-label="Vocal Mastery Voice Studio Official Logo"
      className={`relative inline-flex items-center justify-center overflow-hidden border border-[#E8B954]/65 bg-[#06080D] shrink-0 select-none ${dims} ${className}`}
      style={{
        backgroundImage:
          'radial-gradient(circle at 12% 10%, rgba(0,200,255,0.42) 0%, transparent 56%), radial-gradient(circle at 90% 10%, rgba(224,40,168,0.38) 0%, transparent 56%), linear-gradient(180deg, #0E121A 0%, #06080D 100%)',
        boxShadow: 'inset 0 0 12px rgba(232,185,84,0.16), 0 0 0 1px rgba(232,185,84,0.18)',
      }}
    >
      {/* Curved gold staff lines echoing the concert banner */}
      <svg
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="absolute inset-0 h-full w-full pointer-events-none"
      >
        <defs>
          <linearGradient id="vmvs-gold-stroke" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FCE9A6" />
            <stop offset="50%" stopColor="#E8B954" />
            <stop offset="100%" stopColor="#B98324" />
          </linearGradient>
        </defs>
        <path
          d="M-2 22 C 16 12, 48 30, 66 18"
          stroke="url(#vmvs-gold-stroke)"
          strokeOpacity="0.45"
          strokeWidth={strokeWidth}
        />
        <path
          d="M-2 27 C 16 17, 48 35, 66 23"
          stroke="url(#vmvs-gold-stroke)"
          strokeOpacity="0.3"
          strokeWidth={strokeWidth * 0.85}
        />
        <path
          d="M-2 48 C 18 42, 46 56, 66 46"
          stroke="url(#vmvs-gold-stroke)"
          strokeOpacity="0.4"
          strokeWidth={strokeWidth}
        />
      </svg>
      <span className="relative z-10 font-display font-bold tracking-tight leading-none text-gold-gradient drop-shadow-[0_1px_4px_rgba(232,185,84,0.35)]">
        VM
      </span>
    </span>
  );
}
