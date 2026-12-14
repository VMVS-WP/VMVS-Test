interface StudioLogoProps {
  className?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

export function StudioLogo({ className = '', size = 'md' }: StudioLogoProps) {
  const dims =
    size === 'xs'
      ? 'w-10 h-10'
      : size === 'sm'
      ? 'w-12 h-12'
      : size === 'lg'
      ? 'w-24 h-24'
      : 'w-16 h-16';

  return (
    <img
      src="/studio/logo.png"
      alt="Vocal Mastery Voice Studio Official Logo"
      className={`${dims} object-cover border border-[#DED3BE]/45 shrink-0 ${className}`}
    />
  );
}
