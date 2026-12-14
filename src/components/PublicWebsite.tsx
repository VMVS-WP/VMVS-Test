import { useState } from 'react';
import { ArrowRight, Check, FileText, Mail, MapPin, Phone, Video, X } from 'lucide-react';
import { VERBATIM_STUDIO_POLICIES_PARAGRAPHS } from '../data/defaultStudioData.ts';
import type { ServiceItem, StudioReview, WeeklyHoursDay } from '../types.ts';
import { GoogleReviewsWidget } from './GoogleReviewsWidget.tsx';
import type { AppView } from './Header.tsx';
import { StudioLogo } from './StudioLogo.tsx';

export interface PublicTeacher {
  id: string;
  name: string;
  shortName: string;
  title: string;
  credentials: string;
  specialties: string[];
  bio: string;
  imageUrl: string;
  loginEmail?: string;
  phone?: string;
  weeklyHours?: WeeklyHoursDay[];
  teachesInPerson?: boolean;
}

interface PublicWebsiteProps {
  teachers: PublicTeacher[];
  services: ServiceItem[];
  reviews: StudioReview[];
  onStartBooking: (serviceId?: string, teacherId?: string) => void;
  onNavigate: (view: AppView) => void;
  onOpenAuth: (mode: 'student' | 'teacher') => void;
}

export function PublicWebsite({
  teachers,
  services,
  reviews,
  onStartBooking,
  onNavigate,
  onOpenAuth,
}: PublicWebsiteProps) {
  const [showHireModal, setShowHireModal] = useState(false);
  const [showFullPoliciesModal, setShowFullPoliciesModal] = useState(false);
  const [appForm, setAppForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    genres: '',
    background: '',
    inPersonPhilly: true,
  });
  const [appStatus, setAppStatus] = useState<'idle' | 'submitting' | 'submitted' | 'error'>('idle');
  const [appError, setAppError] = useState('');

  const handleApplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAppStatus('submitting');
    setAppError('');
    try {
      const res = await fetch('/api/careers/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Submission failed.');
      setAppStatus('submitted');
    } catch (err) {
      setAppStatus('error');
      setAppError(err instanceof Error ? err.message : 'Unable to send application.');
    }
  };

  return (
    <main className="bg-black-brick text-[#FAFAFA]">
      {/* Hero Section featuring Official Black Brick Banner & Studio Identity */}
      <section className="mx-auto max-w-[1200px] px-6 pt-10 pb-14 lg:pt-14 lg:pb-16">
        <div className="mb-8 border border-white/15 bg-[#09090B] overflow-hidden">
          <img
            src="/studio/brick-bg.jpg"
            alt="Vocal Mastery Voice Studio — Singing, Acting, Musicianship & Piano"
            className="w-full max-h-[300px] object-cover object-center"
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between py-1">
            <div>
              <div className="flex items-center gap-4 mb-5">
                <StudioLogo size="md" />
                <div>
                  <p className="font-display text-lg font-extrabold tracking-wide text-[#DED3BE]">
                    Vocal Mastery Voice Studio
                  </p>
                  <p className="text-xs font-semibold text-[#97ECFA]">
                    Sing from your heart · Vibrate the room · Command your audience · Master your instrument
                  </p>
                </div>
              </div>

              <h1 className="font-display text-balance text-[clamp(2.4rem,4.3vw,3.9rem)] font-extrabold leading-[1.05] tracking-tight text-white mb-5">
                Sing With Confidence and Ease.
              </h1>

              <p className="text-base sm:text-lg font-medium text-[#E4E4E7] leading-relaxed max-w-2xl mb-4">
                Alize Francheska Rozsnyai, Founder and Owner, teaches Voice at Rutgers University, Camden, and brings
                14 years of teaching experience with a B.M./M.M. in Vocal Performance and Opera from The Curtis Institute
                of Music—accepting students ages 15 and up by audition only across classical, opera, pop, rock, musical
                theatre, acting coaching, and audition preparation. Associate Teacher Alan Stentiford welcomes singers of
                all ages and all levels online.
              </p>

              <p className="text-sm text-[#DED3BE] leading-relaxed max-w-2xl mb-8">
                “Learn by doing!”—the motto of Alize&rsquo;s alma mater, The Curtis Institute of Music. Our mission is to
                help anyone who wants to sing do so with confidence and ease—sharing human connection and community
                through music.
              </p>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onStartBooking()}
                  className="bg-[#97ECFA] px-6 py-3.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] transition-colors inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  Book a Lesson or Free 15-Min Consult
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('student')}
                  className="border border-[#DED3BE]/50 bg-[#121216] px-6 py-3.5 text-sm font-bold text-[#DED3BE] hover:border-[#97ECFA] hover:text-[#97ECFA] transition-colors whitespace-nowrap cursor-pointer"
                >
                  Student Login &amp; Ear Training
                </button>
              </div>
            </div>

            <div className="mt-8 pt-6 border-t border-white/15 grid grid-cols-3 gap-6">
              <div>
                <p className="font-mono text-2xl font-bold text-[#97ECFA] tabular-nums">5.0 ★</p>
                <p className="text-xs text-[#DED3BE] mt-1">Google Reviews Rating</p>
              </div>
              <div>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">15 min</p>
                <p className="text-xs text-[#DED3BE] mt-1">Free Intro Consult</p>
              </div>
              <div>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">48 kHz</p>
                <p className="text-xs text-[#DED3BE] mt-1">Musician Video Studio</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[360px] lg:min-h-[460px] overflow-hidden border border-white/15 bg-[#121215]">
            <img
              src="/studio/home_8.jpg"
              alt="Alize Francheska Rozsnyai performing live on the operatic stage"
              className="h-full w-full object-cover object-top"
            />
          </div>
        </div>
      </section>

      {/* Real Google Reviews Widget at the Front */}
      <GoogleReviewsWidget reviews={reviews} />

      {/* Methodology & Studio Affiliations Section */}
      <section id="methodology" className="border-b border-white/12 bg-brick-subtle py-20">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <div className="lg:col-span-5 space-y-6">
              <div className="border border-white/15 bg-white p-4">
                <img
                  src="/studio/home_3.png"
                  alt="Curtis Institute of Music Alumni, Association for Body Mapping Education, NATS, AGMA, Actors Equity, Voice Study Centre"
                  className="w-full h-auto object-contain"
                />
              </div>
              <button
                type="button"
                onClick={() => onNavigate('toolbox')}
                className="w-full text-left border border-white/15 hover:border-[#97ECFA] bg-[#121216] p-5 flex items-center justify-between gap-4 transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-4">
                  <StudioLogo size="sm" />
                  <div>
                    <p className="font-display text-lg font-bold text-[#DED3BE] group-hover:text-[#97ECFA] transition-colors">
                      The Toolbox Method &amp; Philosophy
                    </p>
                    <p className="text-xs text-[#D4D4D8]">
                      Click to enter The Vocal Toolbox for self-paced singing exercises and $15 video critique from Alize within 24 hours.
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#97ECFA] shrink-0" />
              </button>
            </div>

            <div className="lg:col-span-7">
              <p className="text-xs font-bold tracking-wider text-[#97ECFA] mb-2">Studio Method &amp; Mission</p>
              <h2 className="font-display text-3xl lg:text-4xl font-extrabold text-white text-balance mb-5">
                Tailored to Auditory, Visual, and Kinesthetic Singers.
              </h2>
              <p className="text-base leading-relaxed text-[#E4E4E7] mb-6">
                Lessons are tailored to each individual student depending on what type of learner you are: Auditory,
                Visual, Kinesthetic, or a combination of all three. Vocal ability is not simply innate—matching pitch
                and vocal freedom are learned, studied, and mastered.
              </p>

              <div className="divide-y divide-white/12 border-y border-white/12">
                <div className="py-4">
                  <h3 className="font-display text-xl font-bold text-[#DED3BE]">
                    01. Body Mapping &amp; Physical Gestures
                  </h3>
                  <p className="text-sm text-[#D4D4D8] mt-1">
                    Incorporating the methodology of Body Mapping alongside physical gestures, visual diagrams, and
                    conservatory training with The Curtis Institute of Music faculty and master coaches.
                  </p>
                </div>
                <div className="py-4">
                  <h3 className="font-display text-xl font-bold text-[#DED3BE]">
                    02. Foreign Language Diction &amp; Cross-Genre Versatility
                  </h3>
                  <p className="text-sm text-[#D4D4D8] mt-1">
                    Pronunciation and diction coaching rooted in work with leading operatic coaches (English, Italian,
                    French, German, Russian, and Spanish), supporting Pop, Rock, Jazz, Musical Theatre, and Opera.
                  </p>
                </div>
                <div className="py-4">
                  <h3 className="font-display text-xl font-bold text-[#DED3BE]">
                    03. Overcoming Performance Anxiety &amp; Full Musicianship
                  </h3>
                  <p className="text-sm text-[#D4D4D8] mt-1">
                    Transform stage fright into authentic expression, paired with beginner piano, aural skills, music
                    theory, and interactive ear-training inside the Student Portal.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Team Section with Actual Photos */}
      <section id="team" className="border-b border-white/12 bg-[#09090B] py-20">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#97ECFA] mb-2">Studio Faculty</p>
              <h2 className="font-display text-3xl lg:text-4xl font-extrabold text-white text-balance">
                Meet Your Voice Teachers.
              </h2>
            </div>
            <p className="text-sm text-[#DED3BE] max-w-md">
              Study with Founder Alize Francheska Rozsnyai, Associate Teacher Alan Stentiford,{' '}
              <button
                type="button"
                onClick={() => onNavigate('toolbox')}
                className="text-[#97ECFA] underline underline-offset-4 hover:text-white transition-colors cursor-pointer inline text-left"
              >
                or explore our online resources and online vocal platform to learn at your own pace, coming in 2027.
              </button>
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {teachers.map((teacher) => (
              <article
                key={teacher.id}
                className="bg-[#121216] border border-white/15 flex flex-col justify-between"
              >
                <div>
                  <div className="aspect-[3/4] overflow-hidden bg-[#18181B] border-b border-white/12">
                    <img
                      src={teacher.imageUrl}
                      alt={`${teacher.name} — ${teacher.title}`}
                      className="h-full w-full object-cover object-top"
                    />
                  </div>

                  <div className="p-6">
                    <p className="text-xs text-[#97ECFA] font-bold mb-1">{teacher.title}</p>
                    <h3 className="font-display text-2xl font-extrabold text-white">{teacher.name}</h3>
                    <p className="text-xs text-[#DED3BE] mt-1 mb-4">{teacher.credentials}</p>
                    <p className="text-sm leading-relaxed text-[#D4D4D8] mb-4">{teacher.bio}</p>
                    <p className="text-xs text-[#A1A1AA] border-t border-white/10 pt-3">
                      {teacher.specialties.join(' · ')}
                    </p>
                    <p className="text-[11px] font-bold text-[#97ECFA] mt-2">
                      {teacher.id === 'alize'
                        ? 'In-Person West Philly & Online · Ages 15+ (By Audition Only) · Rutgers–Camden Voice Faculty'
                        : teacher.id === 'alan'
                        ? 'Online Musician Video Studio Only · All Ages & All Levels Welcome'
                        : teacher.teachesInPerson === false
                        ? 'Online Musician Video Studio Only'
                        : 'In-Person West Philly & Online'}
                    </p>
                  </div>
                </div>
                <div className="px-6 pb-6">
                  <button
                    type="button"
                    onClick={() => onStartBooking(undefined, teacher.id)}
                    className="w-full border border-[#DED3BE] px-4 py-2.5 text-sm font-bold text-[#DED3BE] hover:bg-[#97ECFA] hover:border-[#97ECFA] hover:text-[#09090B] transition-colors cursor-pointer"
                  >
                    {teacher.teachesInPerson === false
                      ? `Book Online with ${teacher.name.split(' ')[0]}`
                      : `Book with ${teacher.name.split(' ')[0]}`}
                  </button>
                </div>
              </article>
            ))}

            {/* Hiring Card: Associate Voice Teacher in Philadelphia */}
            <article className="bg-[#121216] border border-white/15 flex flex-col justify-between">
              <div>
                <div className="relative aspect-[3/4] overflow-hidden bg-[#09090B] border-b border-white/12 flex flex-col items-center justify-center p-8 text-center">
                  <StudioLogo size="lg" className="mb-5" />
                  <p className="text-xs font-bold text-[#97ECFA] uppercase tracking-wider">Now Hiring · West Philly</p>
                  <p className="font-display text-2xl font-extrabold text-white mt-2">
                    Join Our Teaching Team
                  </p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#97ECFA] font-bold mb-1">Open Faculty Role · In-Person Philadelphia</p>
                  <h3 className="font-display text-2xl font-extrabold text-white">
                    Associate Voice Teacher
                  </h3>
                  <p className="text-xs text-[#DED3BE] mt-1 mb-4">
                    In-Person Teaching · 600 Block S. Conestoga St., Philadelphia
                  </p>
                  <p className="text-sm leading-relaxed text-[#D4D4D8] mb-4">
                    We are currently hiring one additional Associate Voice Teacher who can teach in person in West
                    Philadelphia. Educators across pop, musical theatre, contemporary, or classical styles are welcome
                    to apply.
                  </p>
                  <p className="text-xs text-[#A1A1AA] border-t border-white/10 pt-3">
                    In-Person Philly · Set Your Own Schedule · 2-Way Google Calendar Sync
                  </p>
                </div>
              </div>
              <div className="px-6 pb-6">
                <button
                  type="button"
                  onClick={() => {
                    setAppStatus('idle');
                    setShowHireModal(true);
                  }}
                  className="w-full bg-[#97ECFA] px-4 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] transition-colors cursor-pointer"
                >
                  Apply to Join Faculty
                </button>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Services & Rates Section */}
      <section id="lessons" className="border-b border-white/12 bg-brick-subtle py-20">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#97ECFA] mb-2">Lessons &amp; Tuition</p>
              <h2 className="font-display text-3xl lg:text-4xl font-extrabold text-white">
                Book Online &amp; Pre-Pay Seamlessly.
              </h2>
            </div>
            <p className="text-sm text-[#DED3BE] max-w-md">
              Book single À La Carte lessons ($85 online / $95 in-person for 60 min), lock a Weekly Recurring slot
              ($80 online / $90 in-person), or pre-pay upfront for a flexible 5-Lesson Pack to unlock the exact same
              recurring discount without a fixed weekly time. Brand-new students start with a free 15-minute
              consultation with Alize (card on file mandatory; $5 fee for no-shows or cancellations under 24 hours).
            </p>
          </div>

          <div className="divide-y divide-white/12 border-y border-white/12">
            {services.map((service) => (
              <div
                key={service.id}
                className="py-6 flex flex-col md:flex-row md:items-center justify-between gap-6"
              >
                <div className="max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#A1A1AA] mb-1">
                    <span className="font-mono font-bold text-[#97ECFA] tabular-nums">
                      {service.durationMinutes} min
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {service.id === 'consult-15'
                        ? 'Online Video Studio with Alize · Card on File Mandatory'
                        : service.id === 'piano-30'
                        ? 'In-Person West Philly or Online Video Studio (Alize)'
                        : service.format === 'both'
                        ? 'In-Person West Philly (Alize) or Online Video Studio (Alize & Alan)'
                        : 'Online Video Studio'}
                    </span>
                  </div>
                  <h3 className="font-display text-2xl font-extrabold text-white">{service.name}</h3>
                  <p className="text-sm text-[#D4D4D8] mt-1">{service.description}</p>
                </div>

                <div className="flex items-center justify-between md:justify-end gap-6 shrink-0">
                  <div className="text-left md:text-right">
                    {service.priceUsd === 0 ? (
                      <p className="font-mono text-2xl font-bold text-white tabular-nums">Free</p>
                    ) : (
                      <>
                        <p className="font-mono text-xl font-bold text-white tabular-nums">
                          ${service.priceUsd} Online{' '}
                          {service.inPersonPriceUsd ? `/ $${service.inPersonPriceUsd} In-Person` : ''}
                        </p>
                        {service.recurringPriceUsd && (
                          <p className="text-xs text-[#97ECFA] font-mono tabular-nums mt-0.5">
                            ${service.recurringPriceUsd} Online{' '}
                            {service.inPersonRecurringPriceUsd ? `/ $${service.inPersonRecurringPriceUsd} In-Person` : ''}{' '}
                            · weekly or 5-pack
                          </p>
                        )}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onStartBooking(service.id)}
                    className="bg-[#97ECFA] px-5 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Select &amp; Book
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Student Portal & Video Room Spotlight */}
      <section className="border-b border-white/12 bg-[#09090B] py-20">
        <div className="mx-auto max-w-[1200px] px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7">
            <p className="text-xs font-bold tracking-wider text-[#97ECFA] mb-2">Student Portal &amp; Studio Room</p>
            <h2 className="font-display text-3xl lg:text-4xl font-extrabold text-white text-balance mb-4">
              Interactive Ear Training, 88-Key Piano, Staff Whiteboard &amp; 48kHz Studio Video.
            </h2>
            <p className="text-sm leading-relaxed text-[#D4D4D8] max-w-2xl mb-8">
              Track your live lesson notes and teacher remarks, play interactive acoustic-piano ear training and mic
              pitch games, collaborate on live Treble &amp; Grand Staff whiteboards, and download complete AI-transcribed
              lesson notes with whiteboards after class.
            </p>
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                onClick={() => onOpenAuth('student')}
                className="bg-[#97ECFA] px-6 py-3 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] transition-colors cursor-pointer"
              >
                Enter Student Portal
              </button>
              <button
                type="button"
                onClick={() => onNavigate('studio')}
                className="border border-[#DED3BE] px-6 py-3 text-sm font-bold text-[#DED3BE] hover:border-[#97ECFA] hover:text-[#97ECFA] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <Video className="w-4 h-4" />
                Preview Musician Video Room
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 border border-white/15 bg-[#121216] p-6 space-y-4">
            <p className="text-xs font-bold text-[#97ECFA]">Included With Recurring Weekly Lessons</p>
            <ul className="space-y-3 text-sm text-[#E4E4E7]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#97ECFA] shrink-0 mt-0.5" />
                <span>Automatic full portal access for active weekly recurring students (6-month lesson rule applies)</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#97ECFA] shrink-0 mt-0.5" />
                <span>Full 88-key swipeable piano &amp; drag-and-drop music notation whiteboard with playback</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#97ECFA] shrink-0 mt-0.5" />
                <span>Acoustic piano ear training, interval quiz &amp; live mic singing pitch games</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#97ECFA] shrink-0 mt-0.5" />
                <span>AI lesson transcription, teacher remarks sync &amp; downloadable notes + whiteboards</span>
              </li>
            </ul>
            <div className="border-t border-white/12 pt-3">
              <p className="text-xs font-bold text-[#DED3BE]">Open Portal Subscription — Coming Soon</p>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Standalone memberships for non-enrolled singers are launching soon. Currently, full portal access is
                included automatically when you book a recurring weekly studio slot.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Studio Policies & West Philadelphia Contact */}
      <section id="policies" className="bg-brick-subtle py-20">
        <div className="mx-auto max-w-[1200px] px-6 grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-7">
            <p className="text-xs font-bold tracking-wider text-[#97ECFA] mb-2">FAQ &amp; Studio Policies</p>
            <h2 className="font-display text-3xl font-extrabold text-white mb-2">
              Clear Guidelines for In-Person &amp; Online Sessions.
            </h2>
            <p className="mb-6">
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(true)}
                className="inline-flex items-center gap-2 text-xs font-bold text-[#97ECFA] underline underline-offset-4 hover:text-white transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Read Complete Studio Policies Document
              </button>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm text-[#D4D4D8]">
              <div>
                <h3 className="font-display text-lg font-bold text-[#DED3BE] mb-1">24-Hour &amp; Consultation Policy</h3>
                <p className="leading-relaxed text-[#A1A1AA]">
                  Log in anytime over 24 hours ahead to cancel or reschedule for free. Complimentary 15-minute
                  new-student consultations with Alize require a mandatory card on file, with a $5 cancellation fee for
                  no-shows or cancellations with less than 24 hours&rsquo; notice.
                </p>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#DED3BE] mb-1">Illness &amp; Online Option</h3>
                <p className="leading-relaxed text-[#A1A1AA]">
                  Symptomatic students switch smoothly into our online Musician Video Studio to keep vocal health
                  protected across the studio.
                </p>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#DED3BE] mb-1">Set-Up &amp; 5-Min Buffer</h3>
                <p className="leading-relaxed text-[#A1A1AA]">
                  Lessons may begin up to 5 minutes late to wrap with the prior singer. Bring a 3-ring binder OR a
                  tablet ready with your sheet music loaded, and forScore software, ready to take notes—along with a
                  pencil, water, and headphones for virtual sessions.
                </p>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#DED3BE] mb-1">All Ages &amp; All Levels Welcome</h3>
                <p className="leading-relaxed text-[#A1A1AA]">
                  Associate Voice Teacher Alan Stentiford accepts students of all ages and all skill levels online across
                  every singing genre. Founder Alize Francheska Rozsnyai accepts students ages 15 and up by audition
                  only.
                </p>
              </div>
            </div>
            <div className="mt-6 pt-4 border-t border-white/12">
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(true)}
                className="border border-[#97ECFA]/60 bg-[#09090B] px-4 py-2 text-xs font-bold text-[#97ECFA] hover:bg-[#97ECFA] hover:text-[#09090B] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                View Full Studio Policies Document
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#121216] border border-white/15 p-7">
            <p className="text-xs font-bold tracking-wider text-[#97ECFA] mb-2">Location &amp; Contact</p>
            <h3 className="font-display text-2xl font-extrabold text-white mb-5">
              Vocal Mastery Voice Studio
            </h3>
            <div className="space-y-4 text-sm text-[#D4D4D8]">
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#97ECFA] shrink-0 mt-1" />
                <div>
                  <p className="font-bold text-white">West Philadelphia Studio</p>
                  <p className="text-[#A1A1AA]">600 Block S. Conestoga St., Philadelphia, PA 19143</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Phone className="w-4 h-4 text-[#97ECFA] shrink-0 mt-1" />
                <div>
                  <p className="font-bold text-white">Call or Text</p>
                  <p className="font-mono tabular-nums text-[#A1A1AA]">(484) 474-0883</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-[#97ECFA] shrink-0 mt-1" />
                <div>
                  <p className="font-bold text-white">Studio Email</p>
                  <p className="text-[#A1A1AA]">Info@VocalMasteryVoiceStudio.com</p>
                  <p className="text-xs text-[#71717A]">VocalMasteryVoiceStudio@gmail.com</p>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onStartBooking('consult-15')}
              className="mt-6 w-full bg-[#97ECFA] px-4 py-2.5 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] transition-colors cursor-pointer"
            >
              Schedule Free 15-Min Consultation
            </button>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-white/15 bg-[#09090B] py-10">
        <div className="mx-auto max-w-[1200px] px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-sm text-[#A1A1AA]">
          <div className="flex items-center gap-3">
            <StudioLogo size="sm" />
            <div>
              <p className="font-display text-lg font-bold text-[#DED3BE]">Vocal Mastery Voice Studio</p>
              <p className="text-xs">
                600 Block S. Conestoga St., Philadelphia, PA 19143 · Payments powered by Helcim
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs">
            <button
              type="button"
              onClick={() => onStartBooking()}
              className="hover:text-[#97ECFA] transition-colors cursor-pointer"
            >
              Book a Lesson
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('student')}
              className="hover:text-[#97ECFA] transition-colors cursor-pointer"
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('teacher')}
              className="hover:text-[#97ECFA] font-bold text-[#DED3BE] transition-colors cursor-pointer"
            >
              Admin / Teacher Login (Alize &amp; Alan)
            </button>
          </div>
        </div>
      </footer>

      {/* Associate Voice Teacher Application Modal */}
      {showHireModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg bg-[#121216] border border-white/15 p-6 sm:p-8 max-h-[90vh] overflow-y-auto text-white">
            <div className="flex items-start justify-between gap-4 mb-4">
              <div>
                <p className="text-xs font-bold text-[#97ECFA]">Philadelphia Faculty Opening</p>
                <h3 className="font-display text-2xl font-extrabold text-white">
                  Apply: Associate Voice Teacher
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowHireModal(false)}
                className="p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {appStatus === 'submitted' ? (
              <div className="py-6">
                <p className="text-sm text-[#4ADE80] font-semibold mb-2">Application received</p>
                <p className="text-sm text-[#D4D4D8] mb-6">
                  Thank you for applying to teach in person in Philadelphia with Vocal Mastery Voice Studio. Alize
                  reviews all faculty inquiries directly inside the Teacher Portal.
                </p>
                <button
                  type="button"
                  onClick={() => setShowHireModal(false)}
                  className="bg-[#97ECFA] px-5 py-2.5 text-sm font-extrabold text-[#09090B] cursor-pointer"
                >
                  Return to Studio
                </button>
              </div>
            ) : (
              <form onSubmit={handleApplySubmit} className="space-y-4 text-sm">
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Full Name</label>
                  <input
                    required
                    value={appForm.fullName}
                    onChange={(e) => setAppForm((p) => ({ ...p, fullName: e.target.value }))}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                    placeholder="Your full name"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Email</label>
                    <input
                      required
                      type="email"
                      value={appForm.email}
                      onChange={(e) => setAppForm((p) => ({ ...p, email: e.target.value }))}
                      className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                      placeholder="you@example.com"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Phone</label>
                    <input
                      value={appForm.phone}
                      onChange={(e) => setAppForm((p) => ({ ...p, phone: e.target.value }))}
                      className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                      placeholder="(215) 555-0199"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">Genres &amp; Specialties</label>
                  <input
                    required
                    value={appForm.genres}
                    onChange={(e) => setAppForm((p) => ({ ...p, genres: e.target.value }))}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                    placeholder="e.g. Pop, Musical Theatre, Classical, Beginner Piano"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#D4D4D8] mb-1">
                    Teaching &amp; Performance Background
                  </label>
                  <textarea
                    required
                    rows={4}
                    value={appForm.background}
                    onChange={(e) => setAppForm((p) => ({ ...p, background: e.target.value }))}
                    className="w-full border border-white/20 bg-[#09090B] px-3 py-2 text-white focus:border-[#97ECFA] focus:outline-none"
                    placeholder="Share your education, pedagogical philosophy, and teaching experience..."
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-[#D4D4D8]">
                  <input
                    type="checkbox"
                    checked={appForm.inPersonPhilly}
                    onChange={(e) => setAppForm((p) => ({ ...p, inPersonPhilly: e.target.checked }))}
                  />
                  I am available to teach in person in West Philadelphia
                </label>

                {appStatus === 'error' && <p className="text-xs text-[#FCA5A5]">{appError}</p>}

                <div className="pt-2 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowHireModal(false)}
                    className="border border-white/20 px-4 py-2 text-sm text-[#D4D4D8] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={appStatus === 'submitting'}
                    className="bg-[#97ECFA] px-5 py-2 text-sm font-extrabold text-[#09090B] hover:bg-[#75E2F5] disabled:opacity-60 cursor-pointer"
                  >
                    {appStatus === 'submitting' ? 'Sending...' : 'Submit Application'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Full Word-for-Word Studio Policies Modal */}
      {showFullPoliciesModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="full-policies-title"
        >
          <div className="w-full max-w-3xl bg-[#121216] border border-[#97ECFA]/60 p-6 sm:p-8 max-h-[90vh] overflow-y-auto text-white">
            <div className="flex items-start justify-between gap-4 border-b border-white/15 pb-4 mb-5">
              <div>
                <p className="text-xs font-bold text-[#97ECFA]">Vocal Mastery Voice Studio · Official Document</p>
                <h3 id="full-policies-title" className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                  Studio Policies
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(false)}
                className="p-1.5 text-[#A1A1AA] hover:text-white cursor-pointer"
                aria-label="Close studio policies"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-sm leading-relaxed text-[#E4E4E7]">
              {VERBATIM_STUDIO_POLICIES_PARAGRAPHS.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>

            <div className="mt-6 pt-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-3">
              <a
                href="https://www.vocalmasteryvoicestudio.com/faq-and-studio-policies"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-[#97ECFA] underline underline-offset-4 hover:text-white"
              >
                View Original Page at VocalMasteryVoiceStudio.com
              </a>
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(false)}
                className="bg-[#97ECFA] px-5 py-2 text-xs font-extrabold text-[#09090B] hover:bg-[#75E2F5] cursor-pointer"
              >
                Close Policies
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
