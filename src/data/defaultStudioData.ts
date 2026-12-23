import type { ServiceItem, StudioReview, WeeklyHoursDay } from '../types.ts';

export interface PublicTeacherFallback {
  id: string;
  name: string;
  shortName: string;
  title: string;
  credentials: string;
  specialties: string[];
  bio: string;
  imageUrl: string;
  weeklyHours: WeeklyHoursDay[];
  loginEmail?: string;
  calendarEmail?: string;
  phone?: string;
  teachesInPerson?: boolean;
  passwordClaimed?: boolean;
}

export const DEFAULT_ALIZE_HOURS: WeeklyHoursDay[] = [
  { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '11:00', endTime: '16:00' },
  { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '10:00', endTime: '19:00' },
  { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '10:00', endTime: '17:00' },
  { dayIndex: 6, dayName: 'Saturday', enabled: true, startTime: '10:00', endTime: '15:00' },
];

export const DEFAULT_ALAN_HOURS: WeeklyHoursDay[] = [
  { dayIndex: 0, dayName: 'Sunday', enabled: false, startTime: '11:00', endTime: '16:00' },
  { dayIndex: 1, dayName: 'Monday', enabled: true, startTime: '12:00', endTime: '20:00' },
  { dayIndex: 2, dayName: 'Tuesday', enabled: true, startTime: '12:00', endTime: '20:00' },
  { dayIndex: 3, dayName: 'Wednesday', enabled: true, startTime: '12:00', endTime: '20:00' },
  { dayIndex: 4, dayName: 'Thursday', enabled: true, startTime: '12:00', endTime: '20:00' },
  { dayIndex: 5, dayName: 'Friday', enabled: true, startTime: '11:00', endTime: '18:00' },
  { dayIndex: 6, dayName: 'Saturday', enabled: false, startTime: '10:00', endTime: '15:00' },
];

export const DEFAULT_PUBLIC_TEACHERS: PublicTeacherFallback[] = [
  {
    id: 'alize',
    name: 'Alize Francheska Rozsnyai',
    shortName: 'Alize R.',
    title: 'Founder and Lead Voice Teacher',
    credentials:
      'B.M. & M.M. Vocal Performance & Opera, The Curtis Institute of Music · Voice Faculty, Rutgers University, Camden · 14 Years Teaching Experience',
    specialties: [
      'Ages 15+ · By Audition Only',
      'Voice Faculty at Rutgers University, Camden',
      'Classical, Opera, Pop, Rock & Musical Theatre',
      'Acting Coaching & Audition Preparation',
      'Body Mapping, The Vocal Toolbox & 6-Language Diction',
    ],
    bio: 'Founder and Owner of Vocal Mastery Voice Studio (est. 2012) and Voice Faculty at Rutgers University, Camden, Alize Francheska Rozsnyai brings 14 years of dedicated teaching experience grounded in her B.M. in Voice and M.M. in Opera from The Curtis Institute of Music (whose motto is “Learn by doing!”). An internationally acclaimed American-Hungarian operatic coloratura soprano, librettist, and educator praised by the Philadelphia Inquirer for her “profound imagination and control” and by ARTBLOG for her “sparkling” voice and fearless stage presence, she has performed across 20 countries at major venues including Carnegie Hall (debuting in Berio’s Sinfonia with the Curtis Symphony Orchestra) and The Kennedy Center (starring in Schoenberg’s Pierrot Lunaire in her own English adaptation with the Curtis 20/21 Ensemble), as well as the Rossini Opera Festival (Pesaro, Italy), Den Nye Oper (Bergen, Norway), Opera Philadelphia, Chautauqua Opera, Seattle Symphony, Center for Contemporary Opera, Princeton Symphony, and Cape Cod Symphony. Co-founder and librettist with Philadelphia’s Alter Ego Chamber Opera, Alize accepts students ages 15 and up by audition only—teaching classical, opera, pop, rock, and musical theatre alongside acting coaching, audition preparation, Body Mapping methodology, and six-language diction.',
    imageUrl: '/assets/aistudio/Alize_Francheska_Rozsnyai_-_EA_Headshot__48d8d7f0.jpg',
    loginEmail: 'alizesoprano@gmail.com',
    calendarEmail: 'AlizeSoprano@gmail.com',
    phone: '(484) 474-0883',
    weeklyHours: DEFAULT_ALIZE_HOURS,
    teachesInPerson: true,
    passwordClaimed: false,
  },
  {
    id: 'alan',
    name: 'Alan Stentiford',
    shortName: 'Alan S.',
    title: 'Associate Voice Teacher (Online Only · All Ages & All Levels)',
    credentials: 'B.F.A. Drama & M.S. Elementary Education, Hofstra University · All Ages & All Levels Welcome',
    specialties: [
      'All Ages & All Levels Welcome',
      'Musical Theatre & Broadway',
      'Acting Through Song & Pop/Contemporary',
      'Online Audition Coaching',
    ],
    bio: 'Associate Voice Teacher welcoming students of all ages and all levels. An Off-Broadway and regional performer (Jekyll & Hyde, Miss Saigon, Frankenstein) who trained with Broadway’s Robert Cuccioli and holds an M.S. in Elementary Education, Alan teaches exclusively online via our Musician Video Studio—guiding children, teens, and adults across musical theatre and contemporary styles with expressive storytelling and confident audition performance.',
    imageUrl: '/studio/alan.png',
    loginEmail: 'alan@vocalmasteryvoicestudio.com',
    calendarEmail: 'Info@VocalMasteryVoiceStudio.com',
    weeklyHours: DEFAULT_ALAN_HOURS,
    teachesInPerson: false,
    passwordClaimed: false,
  },
];

export const DEFAULT_PUBLIC_SERVICES: ServiceItem[] = [
  {
    id: 'consult-15',
    name: 'Complimentary 15-Minute Consultation',
    durationMinutes: 15,
    priceUsd: 0,
    description:
      'For brand-new students: meet with Founder Alize Rozsnyai, or an Associate Voice Teacher of your choosing to discuss new lessons. For advice on which teacher may be the best fit, email Alize at Alize@VocalMasteryVoiceStudio.com, or schedule your consultation with her directly. Cancellations or reschedules of the consultation require 24-hour advance notice.',
    format: 'online',
    teacherIds: ['alize', 'alan'],
    requiresCardOnFile: false,
    noShowFeeUsd: 0,
  },
  {
    id: 'voice-60',
    name: '60-Minute Private Voice Lesson',
    durationMinutes: 60,
    priceUsd: 85,
    recurringPriceUsd: 80,
    inPersonPriceUsd: 95,
    inPersonRecurringPriceUsd: 90,
    description:
      'Comprehensive one-on-one voice training incorporating Body Mapping, breath coordination, resonance, and repertoire across all genres ($85 online / $95 in-person à la carte; $80 online / $90 in-person for weekly recurring or 5-lesson upfront packs).',
    format: 'both',
    teacherIds: ['alize', 'alan'],
  },
  {
    id: 'voice-45',
    name: '45-Minute Private Voice Lesson',
    durationMinutes: 45,
    priceUsd: 65,
    recurringPriceUsd: 60,
    inPersonPriceUsd: 75,
    inPersonRecurringPriceUsd: 70,
    description:
      'Focused 45-minute vocal coaching session tailored for musical theatre, contemporary repertoire, or ongoing technical maintenance ($65 online / $75 in-person à la carte; $60 online / $70 in-person for weekly recurring or 5-lesson upfront packs).',
    format: 'both',
    teacherIds: ['alize', 'alan'],
  },
  {
    id: 'voice-30',
    name: '30-Minute Private Voice Lesson',
    durationMinutes: 30,
    priceUsd: 50,
    recurringPriceUsd: 45,
    inPersonPriceUsd: 60,
    inPersonRecurringPriceUsd: 55,
    description:
      'Focused 30-minute vocal technique session ideal for young voices or targeted tune-ups ($50 online / $60 in-person à la carte; $45 online / $55 in-person for weekly recurring or 5-lesson upfront packs).',
    format: 'both',
    teacherIds: ['alize', 'alan'],
  },
  {
    id: 'piano-30',
    name: '30-Minute Beginner Piano & Musicianship',
    durationMinutes: 30,
    priceUsd: 50,
    recurringPriceUsd: 45,
    inPersonPriceUsd: 60,
    inPersonRecurringPriceUsd: 55,
    description:
      'Foundational keyboard geography, note reading, and self-accompaniment skills built to support vocalists and young musicians ($50 online / $60 in-person à la carte; $45 online / $55 in-person for weekly recurring or 5-lesson upfront packs).',
    format: 'both',
    teacherIds: ['alize'],
  },
  {
    id: 'theory-45',
    name: '45-Minute Aural Skills & Music Theory',
    durationMinutes: 45,
    priceUsd: 65,
    recurringPriceUsd: 60,
    inPersonPriceUsd: 75,
    inPersonRecurringPriceUsd: 70,
    description:
      'Targeted sight-singing, interval recognition, and harmonic ear training for auditions, choir placements, and soloists ($65 online / $75 in-person à la carte; $60 online / $70 in-person for weekly recurring or 5-lesson upfront packs).',
    format: 'both',
    teacherIds: ['alize', 'alan'],
  },
  {
    id: 'async-vocal-studies',
    name: 'Asynchronous Vocal Studies Course (Video & Feedback)',
    durationMinutes: 10,
    priceUsd: 50,
    description:
      'Ideal for singers in other time zones or with busy schedules—no fixed lesson time required. Record up to 10 minutes of a song excerpt or vocalizes, submit a YouTube, Google Drive (accessible without a password), or Vimeo link, pay $50 up front, and receive a thorough part-by-part breakdown and feedback from Alize within 48 hours.',
    format: 'online',
    teacherIds: ['alize'],
    eligibleForPack5: false,
    eligibleForRecurring: false,
    isAsyncVideoCourse: true,
    turnaroundHours: 48,
    maxVideoMinutes: 10,
  },
];

export const DEFAULT_PUBLIC_REVIEWS: StudioReview[] = [
  {
    id: 'rev_google_1',
    author: 'O Mills',
    role: 'Verified Google Review · West Philadelphia',
    quote:
      'Alize is an awesome teacher! She is very patient and can accommodate any skill level in singing, I already feel more confident after just a few lessons!',
    rating: 5,
    dateLabel: 'May 5, 2026',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlvT2twSllqQlVTRlEyUm5WM1RXTTVlbkp1TFdOSGRFRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CAIQACodChtycF9oOkpJYjBUSFQ2RnV3TWM5enJuLWNHdEE%7C%7C',
  },
  {
    id: 'rev_google_2',
    author: 'Jean Q',
    role: 'Verified Google Review · Studio Parent',
    quote:
      "Great lesson! My daughter loves her teacher. Most patient and passionate voice teacher we've ever met!",
    rating: 5,
    dateLabel: 'Sep 19, 2025',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlvT25wc01FdFNNRXQ1V1RCQ00wZEtWbVpXWkMxRkxVRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CAIQACodChtycF9oOnpsMEtSMEt5WTBCM0dKVmZWZC1FLUE%7C%7C',
  },
  {
    id: 'rev_google_3',
    author: 'Rickie Miglin',
    role: 'Verified Google Review · Musical Theatre Vocalist',
    quote:
      'I have been taking voice lessons with Alize for the past 6 months, and she has been an incredible coach. I have heard significant improvement in my voice in a relatively short period of time. Alize tailors the goals of the lessons for each student, and my goals have to do with developing my musical theater vocal style. Alize draws from a significant body of education and expertise, and is able to explain the mechanics of the voice so effectively. She also emphasizes healthy, sustainable vocal techniques. As a teacher, she is very warm and compassionate, providing both positive feedback in addition to constructive feedback and areas for growth. Alize herself has a beautiful sound, she is immensely talented, versatile, and accomplished in her vocal career, which is evidenced by her resume. If you are looking for a vocal coach, look no further!',
    rating: 5,
    dateLabel: 'Jun 14, 2025',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChdDSUhNMG9nS0VJU2FwWlhzbUkzNndBRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEISapZXsmI36wAE%7C%7C',
  },
  {
    id: 'rev_google_4',
    author: 'Yanni “Yanni The Star”',
    role: 'Verified Google Review · Recording Artist',
    quote:
      'Alize is an excellent teacher! She’s very passionate and patient about her teaching! Thank you so much!',
    rating: 5,
    dateLabel: 'Jun 12, 2025',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sCi9DQUlRQUNvZENodHljRjlvT2xSUGJWWlZlRXN4WkRaVGVGUkZORlJ2Y3preFUwRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CAIQACodChtycF9oOlRPbVZVeEsxZDZTeFRFNFRvczkxU0E%7C%7C',
  },
  {
    id: 'rev_google_5',
    author: 'Petra Stanev',
    role: 'Verified Google Review · West Philadelphia',
    quote:
      'Alize is a phenomenal teacher: kind, dedicated and above all, knowledgeable. She skillfully guides the development of proper technique and puts a tremendous amount of consideration into repertoire choices and vocal development. She empathizes with her students and is available for additional coaching in a pinch. I trust her completely and can not possibly say enough good things about her as a teacher and a person.',
    rating: 5,
    dateLabel: 'Dec 30, 2024',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChdDSUhNMG9nS0VJQ0FnSUNmLWQ2SHd3RRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICf-d6HwwE%7C%7C',
  },
  {
    id: 'rev_google_6',
    author: 'Jeff Siegel',
    role: 'Verified Google Review · Vocalist & Songwriter',
    quote:
      "I've taken voice lessons with Alize for about five years, and she has helped me not only greatly improve my singing but also become a more courageous and comfortable performer and a more thoughtful songwriter. She is a wonderful teacher who always knows what to pull out of her bag of tricks for the issue that appears during the lesson. She has the right balance of encouragement and toughness, always pushing you to become better than you imagined you could be. And, I couldn’t imagine a better voice teacher and would encourage anyone of any age to study with her.",
    rating: 5,
    dateLabel: 'Dec 28, 2024',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChdDSUhNMG9nS0VJQ0FnSUNmNXNXSXRRRRAB!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICf5sWItQE%7C%7C',
  },
  {
    id: 'rev_google_7',
    author: 'M. S.',
    role: 'Verified Google Review · Studio Parent',
    quote:
      'Alize taught my daughter beginning at age 8 for the last 5 years. Alize was able to convey her knowlege in a way that a young student could understand. Alize also engaged with my daughter on a personal level to find out what her interests were so that she could select pieces to work on that were of interest to her. My daughter had no musical background when she began and now sings beautifully (in my non biased mother’s opinion :) ) My daughter joined her school’s choir at a new school this year - something I don’t think she would have considered without having studied with Alize. On another note, Alize herself is an amazing and accomplished performer. I have always thought my daughter is so fortunate that someone as talented as Alize takes the time to teach others.',
    rating: 5,
    dateLabel: 'Dec 28, 2024',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChZDSUhNMG9nS0VJQ0FnSUNmcHJLY0hREAE!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICfprKcHQ%7C%7C',
  },
  {
    id: 'rev_google_8',
    author: 'Kristin Witbeck Lee',
    role: 'Verified Google Review · Educator & Performer',
    quote:
      "Alize is a phenomenal vocal instructor! I've had several teachers over the years and some singing experience, mostly in order to teach drama in original productions. I also had an issue with voice weakness recently. Alize was able to instantly identify areas that needed help, and she opened up my voice to an amazing degree. Her obvious care, kindness and professionalism made working with her a delightful (if very challenging!) experience. When I was tapped at the last minute for a local production, she coached me intensively and I received excellent feedback for the performance. I'm so grateful to Alize and can't wait to work with her more!",
    rating: 5,
    dateLabel: 'Dec 27, 2024',
    googleUrl:
      'https://www.google.com/maps/reviews/data=!4m8!14m7!1m6!2m5!1sChZDSUhNMG9nS0VJQ0FnSUNmeXVxcmJnEAE!2m1!1s0x0:0xe91d1b69a65ca521!3m1!1s2@1:CIHM0ogKEICAgICfyuqrbg%7C%7C',
  },
];

// Exact word-for-word Studio Policies document from https://www.vocalmasteryvoicestudio.com/faq-and-studio-policies
export const VERBATIM_STUDIO_POLICIES_PARAGRAPHS: string[] = [
  '24-Hour Cancellation Policy is in effect except for the case of emergency. No-shows and short notice cancellations will be charged the lesson rate. By request, reschedules within the same week can be accommodated as the schedule allows, but are not guaranteed. I try my best to always accommodate you if I can, and appreciate flexibility in the studio in both directions.',
  'Booking for an in-person lesson must be confirmed 24-hours in advance with a payment. Your lesson is not scheduled until the payment is received (or the card saved, in the case of agreed-upon recurring lessons at a regularly scheduled weekly time).',
  'Illness Policy: Students with visible or audible symptoms of any illness will not be allowed to take their lessons in-person, but will be moved to online format. If a student appears in-person who is symptomatic, they will be turned away. When the instructor is ill, students will be invited to take their lessons online and will be automatically defaulted to the online format so long as instructor is well enough to teach, and charged at the lower remote rate, accordingly. Students understand that if they still want to take their lessons in-person, in the case of teacher illness but the absence of any student illness, they may be able to do so, but this is at their own risk, and must confirm with instructor ahead of time that they still plan to attend in-person so the space is prepared for them.',
  'If a student does not present symptoms but knows they’ve had a recent exposure, it is sincerely appreciated that they be willing to move the lesson online to protect the health of the instructor, who is a professional singer and performs outside of teaching voice. Depending on what the illness is, it can be a severe detriment to the functionality of their income and career, and a major setback. Students who are ill are always welcome to cancel ahead of 24-hours like normal, should they not wish to move the lesson online.',
  'If a student appears for their lesson and has audible signs of laryngitis (hoarseness which impedes any meaningful vocal technique lesson to take place and could potentially be harmful), the instructor will offer a reschedule if student wishes. If student desires to remain in the lesson, the lesson focus will be acting, musicianship, diction, piano and/or other important facets.',
  'Online Lesson Prices vs. In-Person: Online lessons will now be charged at a slightly lower rate than in-person lessons, to reflect an industry standard also shared by many colleagues. Please see current rates according to the booking page.',
  'Online Lesson Effectiveness: In studies, online lessons are found to be just as effective long-term as in-person lessons, and even have greater benefits in terms of focus and timeliness. The instructor personally utilizes online voice lessons with their master teacher. To find further details about the outcomes of virtual lessons vs. in-person lessons, please consult the following articles: National Library of Medicine. Research Gate.',
  'Set-up and preparation: Please arrive at every lesson with the proper set-up and materials. For zoom lessons, the set-up guide is here. You must use Zoom from the App and not a browser, with “Original Sound” enabled. Please also check: “Stereo Audio”, “Echo cancellation”, and “High Fidelity Music Mode.”  Please bring all materials assigned to each and every class, and keep sheet music organized in a 3-ring binder, along with any notebook or staff paper for taking notes. Please bring water and a pencil.',
  'Attendance / Lateness: Lessons may begin up to 5 minutes late due to instructor allocating a respectful conclusion with prior student, and will exercise the same respect and care for you as needed. Student understands that singing is a vulnerable experience and care is needed to ensure the best quality lesson and outcome for each student. Instructor will wait 5-10 minutes for you to sign-on or arrive before texting or calling you. If you are late and have not informed of it, instructor will remain ready for the lesson up to half the lesson time before potentially moving on to another task. Instructor will make every effort to remain available to sign-on or provide your lesson during the entire lesson time that you have paid for, but you may need to call or text if you are arriving later than half the lesson, so instructor can sign back on. Instructor thoroughly appreciates clear and advanced communication about any possible tardiness later than 5 minutes.',
  'Arrival and departure for In-Person Lessons: Please do not ring doorbell earlier than 2 minutes prior to your lesson start. Please allow a respectful and unrushed transition if you see that there is a student in a current lesson ahead of you, and the same courtesy will be extended to you. If you have a student under 18 (or are one), please ensure you have a guardian available to pick you up promptly at the lesson end time. Instructor cannot serve as a guardian for any duration of time. Instructor maintains no responsibility for student safety if guardian has allowed student to go home alone. Instructor will make every reasonable effort to ensure the utmost safety and concern for a minor insofar as they are able. Please see further in-person lesson agreements for adults and minors here.',
  'Please review these policies carefully and save a copy for yourself.',
  'Questions? Please direct all questions to VocalMasteryVoiceStudio@gmail.com',
];
