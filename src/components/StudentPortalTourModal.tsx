import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Clock,
  MessageSquare,
  Sparkles,
  Trophy,
  Video,
  X,
} from 'lucide-react';

interface StudentPortalTourModalProps {
  isOpen: boolean;
  studentFirstName: string;
  studioSmsNumber: string;
  onFinish: () => void;
}

export function StudentPortalTourModal({
  isOpen,
  studentFirstName,
  studioSmsNumber,
  onFinish,
}: StudentPortalTourModalProps) {
  const [stepIdx, setStepIdx] = useState(0);

  if (!isOpen) return null;

  const steps = [
    {
      number: '01',
      title: 'Ear Training, Full-Range Piano & Pitch Games',
      icon: Trophy,
      highlights: [
        'Train intervals, vocal pitch matching with your microphone, major/harmonic minor scales, and arpeggios.',
        'Earn stars, build practice streaks, and track your level progress alongside fellow studio singers.',
      ],
    },
    {
      number: '02',
      title: 'Practice Time & Lesson Questions (Portal or SMS)',
      icon: Clock,
      highlights: [
        'Log daily practice minutes and any repertoire or technique questions inside the Practice & Questions tab.',
        `Or simply text your practice minutes and questions to ${studioSmsNumber} from your registered cell phone.`,
        'Every student receives a compiled Practice & Questions Report sent automatically to your teacher’s email 12 hours before class.',
      ],
    },
    {
      number: '03',
      title: 'My Lessons, Automated Reminders & Video Studio',
      icon: Video,
      highlights: [
        'Join your Musician Video Studio room right from My Lessons (or click the link in your 48-hour email and 1-hour SMS text reminders).',
        'For in-person lessons, reminders prompt you to text Alize (or your assigned voice teacher if studying with a new associate teacher) for the studio address.',
        'Cancel or reschedule online more than 24 hours ahead, or redeem prepaid 5-lesson pack credits anytime.',
      ],
    },
    {
      number: '04',
      title: 'Lesson Notes, Whiteboards & Vocal Toolbox Critiques',
      icon: BookOpen,
      highlights: [
        'Review AI transcripts, teacher remarks, personal lesson notes, and musical staff whiteboards saved from your sessions.',
        'Download complete lesson packages anytime or check Alize’s 24-hour feedback on your $15 Vocal Toolbox clips.',
      ],
    },
    {
      number: '05',
      title: 'Student Forum & Always-a-Student Mentorship',
      icon: MessageSquare,
      highlights: [
        'Celebrate breakthroughs and audition wins on the privacy-protected Studio Forum (only your First Name & Last Initial appear).',
        'Remember: once a student, always a student. Email Alize@vocalmasteryvoicestudio.com anytime for career advice, audition prep, or conservatory help.',
      ],
    },
  ];

  const current = steps[stepIdx];
  const IconComp = current.icon;
  const isLast = stepIdx === steps.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-tour-title"
    >
      <div className="w-full max-w-xl border border-[#E8B954] bg-[#0E121A] p-6 sm:p-8 shadow-2xl space-y-5 relative text-white">
        <button
          type="button"
          onClick={onFinish}
          aria-label="Skip portal tour"
          className="absolute top-4 right-4 p-1.5 text-[#B3A996] hover:text-white cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3.5 pr-6">
          <div className="w-10 h-10 border border-[#E8B954]/50 bg-[#E8B954]/15 flex items-center justify-center shrink-0">
            <IconComp className="w-5 h-5 text-[#E8B954]" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954] inline-flex items-center gap-1.5 font-mono tabular-nums">
              <Sparkles className="w-3.5 h-3.5" />
              Welcome, {studentFirstName} · Portal Tour ({current.number} / 0{steps.length})
            </p>
            <h2 id="student-tour-title" className="font-display text-2xl font-extrabold text-white mt-1">
              {current.title}
            </h2>
          </div>
        </div>

        {/* Step progress bar */}
        <div className="grid grid-cols-5 gap-1.5">
          {steps.map((st, idx) => (
            <button
              key={st.number}
              type="button"
              onClick={() => setStepIdx(idx)}
              className={`h-1.5 transition-colors cursor-pointer ${
                idx <= stepIdx ? 'bg-[#E8B954]' : 'bg-white/15'
              }`}
              aria-label={`Jump to step ${idx + 1}: ${st.title}`}
            />
          ))}
        </div>

        <ul className="border border-white/15 bg-[#06080D] p-5 space-y-3 text-sm text-[#EDE5D5] leading-relaxed">
          {current.highlights.map((line, i) => (
            <li key={i} className="flex items-start gap-2.5">
              <Check className="w-4 h-4 text-[#E8B954] shrink-0 mt-0.5" />
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={onFinish}
            className="text-xs font-bold text-[#B3A996] hover:text-white cursor-pointer"
          >
            Skip Tour
          </button>

          <div className="flex items-center gap-2">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                className="border border-white/25 px-4 py-2 text-xs font-bold text-[#F5E7C8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}
            {!isLast ? (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
                className="bg-[#E8B954] hover:bg-[#F7D986] px-5 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
              >
                Next Step
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onFinish}
                className="bg-[#E8B954] hover:bg-[#F7D986] px-5 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Enter My Portal
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
