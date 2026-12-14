import { Heart, Mail, Sparkles, X } from 'lucide-react';

interface AlwaysAStudentModalProps {
  isOpen: boolean;
  contextLabel?: string;
  onClose: () => void;
}

export function AlwaysAStudentModal({ isOpen, contextLabel, onClose }: AlwaysAStudentModalProps) {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="always-student-title"
    >
      <div className="w-full max-w-lg border border-[#97ECFA] bg-[#121216] p-6 sm:p-8 shadow-2xl space-y-5 relative text-white">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close message"
          className="absolute top-4 right-4 p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3.5 pr-6">
          <div className="w-10 h-10 border border-[#97ECFA]/50 bg-[#97ECFA]/15 flex items-center justify-center shrink-0">
            <Heart className="w-5 h-5 text-[#97ECFA]" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#97ECFA] inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Vocal Mastery Voice Studio · Studio Promise
            </p>
            <h2
              id="always-student-title"
              className="font-display text-2xl sm:text-3xl font-extrabold text-white mt-1 leading-tight"
            >
              Once a Student, Always a Student
            </h2>
          </div>
        </div>

        {contextLabel && (
          <p className="text-xs font-mono text-[#DED3BE] border border-white/12 bg-[#09090B] px-3 py-2">
            {contextLabel}
          </p>
        )}

        <div className="border border-white/15 bg-[#09090B] p-5 space-y-3 text-sm text-[#E4E4E7] leading-relaxed">
          <p>
            At Vocal Mastery Voice Studio, <strong className="text-white">once a student, always a student</strong>.
            Founder <strong className="text-white">Alize Francheska Rozsnyai</strong> is always here for you to ensure
            your continued vocal progress and make sure every question is answered.
          </p>
          <p>
            Please feel free to email Alize anytime at{' '}
            <a
              href="mailto:Alize@vocalmasteryvoicestudio.com"
              className="font-mono font-bold text-[#97ECFA] hover:underline break-all"
            >
              Alize@vocalmasteryvoicestudio.com
            </a>{' '}
            for <strong className="text-white">career advice</strong>,{' '}
            <strong className="text-white">audition help</strong>,{' '}
            <strong className="text-white">college or conservatory help</strong>, or anything else that comes to mind.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
          <a
            href="mailto:Alize@vocalmasteryvoicestudio.com?subject=Student%20Question%20%E2%80%94%20Vocal%20Mastery%20Voice%20Studio"
            className="border border-[#97ECFA] px-4 py-2.5 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA]/15 inline-flex items-center gap-2"
          >
            <Mail className="w-4 h-4" />
            Email Alize Anytime
          </a>
          <button
            type="button"
            onClick={onClose}
            className="bg-[#97ECFA] hover:bg-[#7DE2F4] px-6 py-2.5 text-xs font-extrabold text-[#09090B] cursor-pointer"
          >
            Got It, Thank You!
          </button>
        </div>
      </div>
    </div>
  );
}
