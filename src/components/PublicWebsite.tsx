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
  const [showFullPoliciesModal, setShowFullPoliciesModal] = useState(false);

  return (
    <main className="bg-black-brick text-[#FBF6EC]">
      {/* Hero Section harmonizing with the Official Concert Banner Header above */}
      <section className="mx-auto max-w-[1200px] px-6 pt-10 pb-14 lg:pt-12 lg:pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
          <div className="lg:col-span-7 flex flex-col justify-between py-1">
            <div>
              <div className="flex items-center gap-4 mb-5">
                <StudioLogo size="md" />
                <div>
                  <p className="font-display text-lg sm:text-xl font-bold tracking-[0.07em] uppercase leading-tight">
                    <span className="text-ivory-gold-gradient">Vocal Mastery</span>{' '}
                    <span className="text-gold-gradient">Voice Studio</span>
                  </p>
                  <p className="text-xs font-semibold text-[#E8B954] mt-0.5">
                    Sing from your heart · Vibrate the room · Command your audience · Master your instrument
                  </p>
                </div>
              </div>

              <h1 className="font-display text-balance text-[clamp(2.25rem,4vw,3.6rem)] font-bold leading-[1.08] tracking-[0.03em] text-ivory-gold-gradient mb-5">
                Sing With Confidence and Ease.
              </h1>

              <p className="text-base sm:text-lg font-medium text-[#EDE5D5] leading-relaxed max-w-2xl mb-4">
                Alize Francheska Rozsnyai, Founder and Owner, teaches Voice at Rutgers University, Camden, and brings
                14 years of teaching experience with a B.M./M.M. in Vocal Performance and Opera from The Curtis Institute
                of Music—accepting students ages 15 and up by audition only across classical, opera, pop, rock, musical
                theatre, acting coaching, and audition preparation. Associate Teacher Alan Stentiford welcomes singers of
                all ages and all levels online.
              </p>

              <p className="text-sm text-[#F5E7C8] leading-relaxed max-w-2xl mb-8">
                “Learn by doing!”—the motto of Alize&rsquo;s alma mater, The Curtis Institute of Music. Our mission is to
                help anyone who wants to sing do so with confidence and ease—sharing human connection and community
                through music.
              </p>

              <div className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => onStartBooking()}
                  className="btn-stage-gold px-6 py-3.5 text-sm font-display font-bold tracking-wide transition-all inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  Book a Lesson or Free 15-Min Consult
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('student')}
                  className="border border-[#E8B954]/55 bg-[#0E121A] px-6 py-3.5 text-sm font-bold text-[#F5E7C8] hover:border-[#F7D986] hover:text-[#F7D986] transition-colors whitespace-nowrap cursor-pointer"
                >
                  Student Login &amp; Ear Training
                </button>
              </div>
            </div>

            <div className="mt-8">
              <div className="stage-gold-rule mb-6" aria-hidden="true" />
              <div className="grid grid-cols-3 gap-6">
                <div>
                  <p className="font-mono text-2xl font-bold text-gold-gradient tabular-nums">5.0 ★</p>
                  <p className="text-xs text-[#F5E7C8] mt-1">Google Reviews Rating</p>
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold text-[#FFF6E3] tabular-nums">15 min</p>
                  <p className="text-xs text-[#F5E7C8] mt-1">Free Intro Consult</p>
                </div>
                <div>
                  <p className="font-mono text-2xl font-bold text-[#FFF6E3] tabular-nums">48 kHz</p>
                  <p className="text-xs text-[#F5E7C8] mt-1">Musician Video Studio</p>
                </div>
              </div>
            </div>
          </div>

          <div
            className="lg:col-span-5 relative min-h-[360px] lg:min-h-[460px] overflow-hidden border border-[#E8B954]/40 bg-[#0E121A]"
            style={{ boxShadow: '0 0 40px rgba(224, 40, 168, 0.12), 0 0 1px rgba(232, 185, 84, 0.45)' }}
          >
            <img
              src="/assets/aistudio/Alize_Francheska_Rozsnyai_-_EA_Headshot__48d8d7f0.jpg"
              alt="Alize Francheska Rozsnyai — Founder and Lead Voice Teacher"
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
                className="w-full text-left border border-white/15 hover:border-[#E8B954] bg-[#0E121A] p-5 flex items-center justify-between gap-4 transition-colors cursor-pointer group"
              >
                <div className="flex items-center gap-4">
                  <StudioLogo size="sm" />
                  <div>
                    <p className="font-display text-lg font-bold text-[#F5E7C8] group-hover:text-[#E8B954] transition-colors">
                      The Toolbox Method &amp; Philosophy
                    </p>
                    <p className="text-xs text-[#DCD3C2]">
                      Login-only self-paced singing exercises ($12.99/month · not available until March 2027) — click to preview or book a lesson instead.
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-[#E8B954] shrink-0" />
              </button>
            </div>

            <div className="lg:col-span-7">
              <p className="text-xs font-bold tracking-wider text-[#E8B954] mb-2">Studio Method &amp; Mission</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-ivory-gold-gradient text-balance mb-5">
                Tailored to Auditory, Visual, and Kinesthetic Singers.
              </h2>
              <p className="text-base leading-relaxed text-[#EDE5D5] mb-6">
                Lessons are tailored to each individual student depending on what type of learner you are: Auditory,
                Visual, Kinesthetic, or a combination of all three. Vocal ability is not simply innate—matching pitch
                and vocal freedom are learned, studied, and mastered.
              </p>

              <div className="divide-y divide-white/12 border-y border-white/12">
                <div className="py-4">
                  <h3 className="font-display text-xl font-bold text-[#F5E7C8]">
                    01. Body Mapping &amp; Physical Gestures
                  </h3>
                  <p className="text-sm text-[#DCD3C2] mt-1">
                    Incorporating the methodology of Body Mapping alongside physical gestures, visual diagrams, and
                    conservatory training with The Curtis Institute of Music faculty and master coaches.
                  </p>
                </div>
                <div className="py-4">
                  <h3 className="font-display text-xl font-bold text-[#F5E7C8]">
                    02. Foreign Language Diction &amp; Cross-Genre Versatility
                  </h3>
                  <p className="text-sm text-[#DCD3C2] mt-1">
                    Pronunciation and diction coaching rooted in work with leading operatic coaches (English, Italian,
                    French, German, Russian, and Spanish), supporting Pop, Rock, Jazz, Musical Theatre, and Opera.
                  </p>
                </div>
                <div className="py-4">
                  <h3 className="font-display text-xl font-bold text-[#F5E7C8]">
                    03. Overcoming Performance Anxiety &amp; Full Musicianship
                  </h3>
                  <p className="text-sm text-[#DCD3C2] mt-1">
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
      <section id="team" className="border-b border-white/12 bg-[#06080D] py-20">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#E8B954] mb-2">Studio Faculty</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-ivory-gold-gradient text-balance">
                Meet Your Voice Teachers.
              </h2>
            </div>
            <p className="text-sm text-[#F5E7C8] max-w-md">
              Study with Founder Alize Francheska Rozsnyai, Associate Teacher Alan Stentiford,{' '}
              <button
                type="button"
                onClick={() => onNavigate('toolbox')}
                className="text-[#E8B954] underline underline-offset-4 hover:text-white transition-colors cursor-pointer inline text-left"
              >
                or explore our online resources and online vocal platform to learn at your own pace, coming in 2027.
              </button>
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {teachers.map((teacher) => (
              <article
                key={teacher.id}
                className="bg-[#0E121A] border border-[#E8B954]/28 flex flex-col justify-between"
                style={{
                  boxShadow:
                    teacher.id === 'alize'
                      ? '0 0 32px rgba(0, 200, 255, 0.08)'
                      : '0 0 32px rgba(224, 40, 168, 0.08)',
                }}
              >
                <div>
                  <div className="aspect-[3/4] overflow-hidden bg-[#161B26] border-b border-white/12">
                    <img
                      src={teacher.imageUrl}
                      alt={`${teacher.name} — ${teacher.title}`}
                      className="h-full w-full object-cover object-top"
                    />
                  </div>

                  <div className="p-6">
                    <p className="text-xs text-[#E8B954] font-bold mb-1">{teacher.title}</p>
                    <h3 className="font-display text-2xl font-extrabold text-white">{teacher.name}</h3>
                    <p className="text-xs text-[#F5E7C8] mt-1 mb-4">{teacher.credentials}</p>
                    <p className="text-sm leading-relaxed text-[#DCD3C2] mb-4">{teacher.bio}</p>
                    <p className="text-xs text-[#B3A996] border-t border-white/10 pt-3">
                      {teacher.specialties.join(' · ')}
                    </p>
                    <p className="text-[11px] font-bold text-[#E8B954] mt-2">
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
                    className="w-full border border-[#F5E7C8] px-4 py-2.5 text-sm font-bold text-[#F5E7C8] hover:bg-[#E8B954] hover:border-[#E8B954] hover:text-[#06080D] transition-colors cursor-pointer"
                  >
                    {teacher.teachesInPerson === false
                      ? `Book Online with ${teacher.name.split(' ')[0]}`
                      : `Book with ${teacher.name.split(' ')[0]}`}
                  </button>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Services & Rates Section */}
      <section id="lessons" className="border-b border-white/12 bg-brick-subtle py-20">
        <div className="mx-auto max-w-[1200px] px-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#E8B954] mb-2">Lessons &amp; Tuition</p>
              <h2 className="font-display text-3xl lg:text-4xl font-bold text-ivory-gold-gradient">
                Book Online &amp; Pre-Pay Seamlessly.
              </h2>
            </div>
            <p className="text-sm text-[#F5E7C8] max-w-md">
              Book single À La Carte lessons ($85 online / $95 in-person for 60 min), lock a Weekly Recurring slot
              ($80 online / $90 in-person), or pre-pay upfront for a flexible 5-Lesson Pack to unlock the exact same
              recurring discount without a fixed weekly time. Brand-new students can start with a free 15-minute
              consultation with Founder Alize Rozsnyai or an Associate Voice Teacher.
            </p>
          </div>

          <div className="divide-y divide-white/12 border-y border-white/12">
            {services.map((service) => (
              <div
                key={service.id}
                className="py-6 flex flex-col md:flex-row md:items-center justify-between gap-6"
              >
                <div className="max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#B3A996] mb-1">
                    <span className="font-mono font-bold text-[#E8B954] tabular-nums">
                      {service.isAsyncVideoCourse ? 'Up to 10 min video' : `${service.durationMinutes} min`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {service.isAsyncVideoCourse
                        ? 'Asynchronous · YouTube / Google Drive / Vimeo · 48h Feedback from Alize'
                        : service.id === 'consult-15'
                        ? 'Online Video Studio · Alize or Associate Voice Teacher'
                        : service.id === 'piano-30'
                        ? 'In-Person West Philly or Online Video Studio (Alize)'
                        : service.format === 'both'
                        ? 'In-Person West Philly (Alize) or Online Video Studio (Alize & Alan)'
                        : 'Online Video Studio'}
                    </span>
                  </div>
                  <h3 className="font-display text-2xl font-extrabold text-white">{service.name}</h3>
                  <p className="text-sm text-[#DCD3C2] mt-1">{service.description}</p>
                </div>

                <div className="flex items-center justify-between md:justify-end gap-6 shrink-0">
                  <div className="text-left md:text-right">
                    {service.priceUsd === 0 ? (
                      <p className="font-mono text-2xl font-bold text-white tabular-nums">Free</p>
                    ) : service.isAsyncVideoCourse ? (
                      <>
                        <p className="font-mono text-xl font-bold text-[#E8B954] tabular-nums">
                          ${service.priceUsd}.00 Upfront
                        </p>
                        <p className="text-xs text-[#F5E7C8] font-mono mt-0.5">
                          48-hour feedback · any time zone
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="font-mono text-xl font-bold text-white tabular-nums">
                          ${service.priceUsd} Online{' '}
                          {service.inPersonPriceUsd ? `/ $${service.inPersonPriceUsd} In-Person` : ''}
                        </p>
                        {service.recurringPriceUsd && (
                          <p className="text-xs text-[#E8B954] font-mono tabular-nums mt-0.5">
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
                    className="btn-stage-gold px-5 py-2.5 text-sm font-display font-bold tracking-wide transition-all whitespace-nowrap shrink-0 cursor-pointer"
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
      <section className="border-b border-white/12 bg-[#06080D] py-20">
        <div className="mx-auto max-w-[1200px] px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7">
            <p className="text-xs font-bold tracking-wider text-[#E8B954] mb-2">Student Portal &amp; Studio Room</p>
            <h2 className="font-display text-3xl lg:text-4xl font-bold text-ivory-gold-gradient text-balance mb-4">
              Interactive Ear Training, 88-Key Piano, Staff Whiteboard &amp; 48kHz Studio Video.
            </h2>
            <p className="text-sm leading-relaxed text-[#DCD3C2] max-w-2xl mb-8">
              Track your live lesson notes and teacher remarks, play interactive acoustic-piano ear training and mic
              pitch games, collaborate on live Treble &amp; Grand Staff whiteboards, and download complete AI-transcribed
              lesson notes with whiteboards after class.
            </p>
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                onClick={() => onOpenAuth('student')}
                className="btn-stage-gold px-6 py-3 text-sm font-display font-bold tracking-wide transition-all cursor-pointer"
              >
                Enter Student Portal
              </button>
              <button
                type="button"
                onClick={() => onNavigate('studio')}
                className="border border-[#F5E7C8] px-6 py-3 text-sm font-bold text-[#F5E7C8] hover:border-[#E8B954] hover:text-[#E8B954] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <Video className="w-4 h-4" />
                Preview Musician Video Room
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 border border-white/15 bg-[#0E121A] p-6 space-y-4">
            <p className="text-xs font-bold text-[#E8B954]">Included With Recurring Weekly Lessons</p>
            <ul className="space-y-3 text-sm text-[#EDE5D5]">
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#E8B954] shrink-0 mt-0.5" />
                <span>Automatic full portal access for active weekly recurring students (6-month lesson rule applies)</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#E8B954] shrink-0 mt-0.5" />
                <span>Full 88-key swipeable piano &amp; drag-and-drop music notation whiteboard with playback</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#E8B954] shrink-0 mt-0.5" />
                <span>Acoustic piano ear training, interval quiz &amp; live mic singing pitch games</span>
              </li>
              <li className="flex items-start gap-2.5">
                <Check className="w-4 h-4 text-[#E8B954] shrink-0 mt-0.5" />
                <span>AI lesson transcription, teacher remarks sync &amp; downloadable notes + whiteboards</span>
              </li>
            </ul>
            <div className="border-t border-white/12 pt-3">
              <p className="text-xs font-bold text-[#F5E7C8]">Open Portal Subscription — Coming Soon</p>
              <p className="text-xs text-[#B3A996] mt-0.5">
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
            <p className="text-xs font-bold tracking-wider text-[#E8B954] mb-2">FAQ &amp; Studio Policies</p>
            <h2 className="font-display text-3xl font-bold text-ivory-gold-gradient mb-2">
              Clear Guidelines for In-Person &amp; Online Sessions.
            </h2>
            <p className="mb-6">
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(true)}
                className="inline-flex items-center gap-2 text-xs font-bold text-[#E8B954] underline underline-offset-4 hover:text-white transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                Read Complete Studio Policies Document
              </button>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-sm text-[#DCD3C2]">
              <div>
                <h3 className="font-display text-lg font-bold text-[#F5E7C8] mb-1">24-Hour &amp; Consultation Policy</h3>
                <p className="leading-relaxed text-[#B3A996]">
                  Log in anytime over 24 hours ahead to cancel or reschedule for free. Cancellations or reschedules of
                  the complimentary 15-minute consultation require 24-hour advance notice (no card on file required).
                </p>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#F5E7C8] mb-1">Illness &amp; Online Option</h3>
                <p className="leading-relaxed text-[#B3A996]">
                  Symptomatic students switch smoothly into our online Musician Video Studio to keep vocal health
                  protected across the studio.
                </p>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#F5E7C8] mb-1">Set-Up &amp; 5-Min Buffer</h3>
                <p className="leading-relaxed text-[#B3A996]">
                  Lessons may begin up to 5 minutes late to wrap with the prior singer. Bring a 3-ring binder OR a
                  tablet ready with your sheet music loaded, and forScore software, ready to take notes—along with a
                  pencil, water, and headphones for virtual sessions.
                </p>
              </div>
              <div>
                <h3 className="font-display text-lg font-bold text-[#F5E7C8] mb-1">All Ages &amp; All Levels Welcome</h3>
                <p className="leading-relaxed text-[#B3A996]">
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
                className="border border-[#E8B954]/60 bg-[#06080D] px-4 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954] hover:text-[#06080D] transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5" />
                View Full Studio Policies Document
              </button>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-7">
            <p className="text-xs font-bold tracking-wider text-[#E8B954] mb-2">Location &amp; Contact</p>
            <h3 className="font-display text-2xl font-extrabold text-white mb-5">
              Vocal Mastery Voice Studio
            </h3>
            <div className="space-y-4 text-sm text-[#DCD3C2]">
              <div className="flex items-start gap-3">
                <MapPin className="w-4 h-4 text-[#E8B954] shrink-0 mt-1" />
                <div>
                  <p className="font-bold text-white">West Philadelphia Studio</p>
                  <p className="text-[#B3A996]">600 Block S. Conestoga St., Philadelphia, PA 19143</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Phone className="w-4 h-4 text-[#E8B954] shrink-0 mt-1" />
                <div>
                  <p className="font-bold text-white">Call or Text</p>
                  <p className="font-mono tabular-nums text-[#B3A996]">(484) 474-0883</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Mail className="w-4 h-4 text-[#E8B954] shrink-0 mt-1" />
                <div>
                  <p className="font-bold text-white">Studio Email</p>
                  <p className="text-[#B3A996]">Info@VocalMasteryVoiceStudio.com</p>
                  <p className="text-xs text-[#8B806C]">VocalMasteryVoiceStudio@gmail.com</p>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onStartBooking('consult-15')}
              className="btn-stage-gold mt-6 w-full px-4 py-2.5 text-sm font-display font-bold tracking-wide transition-all cursor-pointer"
            >
              Schedule Free 15-Min Consultation
            </button>
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <div className="concert-wave-border w-full" aria-hidden="true" />
      <footer className="bg-[#06080D] py-10">
        <div className="mx-auto max-w-[1200px] px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6 text-sm text-[#B3A996]">
          <div className="flex items-center gap-3">
            <StudioLogo size="sm" />
            <div>
              <p className="font-display text-base font-bold tracking-[0.06em] uppercase">
                <span className="text-ivory-gold-gradient">Vocal Mastery</span>{' '}
                <span className="text-gold-gradient">Voice Studio</span>
              </p>
              <p className="text-xs">
                600 Block S. Conestoga St., Philadelphia, PA 19143 · Payments powered by Helcim
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs">
            <button
              type="button"
              onClick={() => onStartBooking()}
              className="hover:text-[#E8B954] transition-colors cursor-pointer"
            >
              Book a Lesson
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('student')}
              className="hover:text-[#E8B954] transition-colors cursor-pointer"
            >
              Student Login
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('teacher')}
              className="hover:text-[#E8B954] font-bold text-[#F5E7C8] transition-colors cursor-pointer"
            >
              Admin / Teacher Login (Alize &amp; Alan)
            </button>
          </div>
        </div>
      </footer>

      {/* Full Word-for-Word Studio Policies Modal */}
      {showFullPoliciesModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="full-policies-title"
        >
          <div className="w-full max-w-3xl bg-[#0E121A] border border-[#E8B954]/60 p-6 sm:p-8 max-h-[90vh] overflow-y-auto text-white">
            <div className="flex items-start justify-between gap-4 border-b border-white/15 pb-4 mb-5">
              <div>
                <p className="text-xs font-bold text-[#E8B954]">Vocal Mastery Voice Studio · Official Document</p>
                <h3 id="full-policies-title" className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                  Studio Policies
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(false)}
                className="p-1.5 text-[#B3A996] hover:text-white cursor-pointer"
                aria-label="Close studio policies"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-sm leading-relaxed text-[#EDE5D5]">
              {VERBATIM_STUDIO_POLICIES_PARAGRAPHS.map((paragraph, index) => (
                <p key={index}>{paragraph}</p>
              ))}
            </div>

            <div className="mt-6 pt-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-3">
              <a
                href="https://www.vocalmasteryvoicestudio.com/faq-and-studio-policies"
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-[#E8B954] underline underline-offset-4 hover:text-white"
              >
                View Original Page at VocalMasteryVoiceStudio.com
              </a>
              <button
                type="button"
                onClick={() => setShowFullPoliciesModal(false)}
                className="btn-stage-gold px-5 py-2 text-xs font-display font-bold tracking-wide cursor-pointer"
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
