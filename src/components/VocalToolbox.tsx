import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Mic,
  MicOff,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  Video,
  VideoOff,
} from 'lucide-react';
import type { AuthUser, ToolboxVideoSubmission } from '../types.ts';
import { ApiUnavailableError, safeFetchJson } from '../utils/apiClient.ts';
import { isFirebaseSessionToken } from '../utils/firebaseAuthService.ts';
import { AlwaysAStudentModal } from './AlwaysAStudentModal.tsx';
import {
  detectVocalPitch,
  getAudioContext,
  midiToNoteName,
  playPianoNote,
  playPianoSequence,
} from '../utils/pianoAudio.ts';

declare global {
  interface Window {
    appendHelcimPayModal?: (checkoutToken: string) => void;
    removeHelcimPayModal?: () => void;
  }
}

interface VocalToolboxProps {
  helcimConfigured: boolean;
  authToken: string | null;
  user: AuthUser | null;
  onBackHome: () => void;
  onOpenBooking: (serviceId?: string) => void;
  onOpenAuth: (mode: 'student' | 'teacher') => void;
}

interface ToolboxExercise {
  id: string;
  number: string;
  title: string;
  category: string;
  targetPrompt: string;
  bodyMappingCue: string;
  vowelCue: string;
  intervals: number[]; // semitone offsets from selected root MIDI
}

interface PitchGradeResult {
  letterGrade: string;
  accuracyPct: number;
  avgCentsOff: number;
  matchedNotes: number;
  totalNotes: number;
  patternCompleted: boolean;
  summary: string;
  exerciseTitle: string;
  rootNoteName: string;
}

const TOOLBOX_EXERCISES: ToolboxExercise[] = [
  {
    id: 'ex-body-mapping-release',
    number: '01',
    title: 'Body Mapping Breath Release & Balanced Onset',
    category: 'Alignment & Support',
    targetPrompt: '1–2–3–2–1 Sustained Triad Release',
    bodyMappingCue:
      'Allow your atlanto-occipital joint to float freely while the ribs expand horizontally through the side and back.',
    vowelCue: 'Sing on a warm [u] → [ɑ] transition without jaw tension.',
    intervals: [0, 2, 4, 2, 0],
  },
  {
    id: 'ex-sovt-lip-trill',
    number: '02',
    title: 'Buoyant Lip Trill / Straw 5-Tone Glide',
    category: 'Vocal Ease & Registration',
    targetPrompt: '1–3–5–3–1 Arpeggiated Buoyancy',
    bodyMappingCue:
      'Keep chest resonance calm and balanced as pitch ascends; let airflow remain continuous and unforced.',
    vowelCue: 'Gentle lip buzz or straw phonation; keep tongue tip resting softly behind lower teeth.',
    intervals: [0, 4, 7, 4, 0],
  },
  {
    id: 'ex-chiaroscuro-agility',
    number: '03',
    title: 'Chiaroscuro 9-Tone Legato & Passaggio Blend',
    category: 'Classical & Opera Technique',
    targetPrompt: '1–2–3–4–5–4–3–2–1 Bright-Warm Resonance',
    bodyMappingCue:
      'Maintain width across the zygomatic arch and keep the larynx neutral across middle-to-upper transitions.',
    vowelCue: 'Blend [i] clarity into [o] warmth on the top turn: “Mee-eh-oh”.',
    intervals: [0, 2, 4, 5, 7, 5, 4, 2, 0],
  },
  {
    id: 'ex-mix-belt-projection',
    number: '04',
    title: 'Contemporary Mix & Pop/Rock Belt Projection',
    category: 'Pop, Rock & Musical Theatre',
    targetPrompt: '1–3–5–8–5–3–1 Octave Anchor',
    bodyMappingCue:
      'Stay grounded through the sit-bones and pelvic floor; release throat squeeze and let twang carry brightness.',
    vowelCue: 'Crisp spoken-to-sung onset on “Ney” or “Mah” with forward oral resonance.',
    intervals: [0, 4, 7, 12, 7, 4, 0],
  },
  {
    id: 'ex-acting-audition-cut',
    number: '05',
    title: 'Acting Through Song & 32-Bar Audition Cut',
    category: 'Acting Coaching & Audition Prep',
    targetPrompt: '1–5–4–3–2–1 Dramatic Text Arc',
    bodyMappingCue:
      'Anchor your focal point before the breath; inhale the character’s emotional impulse directly into each phrase.',
    vowelCue: 'Speak the lyric in rhythm first, then ride the exact melodic line with clear consonants.',
    intervals: [0, 7, 5, 4, 2, 0],
  },
];

const ROOT_OPTIONS = [
  { label: 'F3', midi: 53 },
  { label: 'G3', midi: 55 },
  { label: 'A3', midi: 57 },
  { label: 'C4 (Middle C)', midi: 60 },
  { label: 'D4', midi: 62 },
  { label: 'E4', midi: 64 },
  { label: 'F4', midi: 65 },
  { label: 'G4', midi: 67 },
  { label: 'A4', midi: 69 },
  { label: 'C5', midi: 72 },
];

export function VocalToolbox({
  helcimConfigured,
  authToken,
  user,
  onBackHome,
  onOpenBooking,
  onOpenAuth,
}: VocalToolboxProps) {
  const [selectedExerciseId, setSelectedExerciseId] = useState(TOOLBOX_EXERCISES[0].id);
  const [rootMidi, setRootMidi] = useState(60);
  const [bpm, setBpm] = useState(76);
  const [activeStepIdx, setActiveStepIdx] = useState<number | null>(null);
  const [completedIds, setCompletedIds] = useState<string[]>([]);

  // Live optional vocal pitch monitor + 5s silence pattern completion grading
  const [micActive, setMicActive] = useState(false);
  const [micNote, setMicNote] = useState<string>('—');
  const [micHz, setMicHz] = useState<number | null>(null);
  const [micCents, setMicCents] = useState<number>(0);
  const [micError, setMicError] = useState('');
  const [matchedStepIdx, setMatchedStepIdx] = useState<number>(0);
  const [hasSungInTake, setHasSungInTake] = useState(false);
  const [silenceSeconds, setSilenceSeconds] = useState<number>(0);
  const [pitchGrade, setPitchGrade] = useState<PitchGradeResult | null>(null);
  const micCleanupRef = useRef<(() => void) | null>(null);
  const trackerRef = useRef<{
    targetNotes: number[];
    currentStep: number;
    holdMsOnStep: number;
    stepBestCents: (number | null)[];
    centsSamples: number[];
    hasSung: boolean;
    lastVoicedMs: number;
    lastFrameMs: number;
    finalized: boolean;
  } | null>(null);

  // Performance Video Clip & $15 Helcim Submission state
  const [captureMode, setCaptureMode] = useState<'record' | 'upload' | 'link'>('record');
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [videoDataBase64, setVideoDataBase64] = useState<string>('');
  const [videoMimeType, setVideoMimeType] = useState<string>('video/webm');
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string>('');
  const [fileNameLabel, setFileNameLabel] = useState<string>('');
  const [externalVideoUrl, setExternalVideoUrl] = useState<string>('');
  const [captureError, setCaptureError] = useState<string>('');

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recTimerRef = useRef<number | null>(null);

  const [studentName, setStudentName] = useState(user?.displayName || '');
  const [studentEmail, setStudentEmail] = useState(user?.email || '');
  const [submissionExercise, setSubmissionExercise] = useState(TOOLBOX_EXERCISES[0].title);
  const [repertoireOrFocus, setRepertoireOrFocus] = useState('');
  const [studentNotes, setStudentNotes] = useState('');

  const [checkoutToken, setCheckoutToken] = useState<string | null>(null);
  const [checkoutMode, setCheckoutMode] = useState<'helcim_live' | 'helcim_preview' | null>(null);
  const [processing, setProcessing] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submissions, setSubmissions] = useState<ToolboxVideoSubmission[]>([]);
  const [latestSubmitted, setLatestSubmitted] = useState<ToolboxVideoSubmission | null>(null);
  const [showAlwaysModal, setShowAlwaysModal] = useState(false);

  const activeExercise = useMemo(
    () => TOOLBOX_EXERCISES.find((ex) => ex.id === selectedExerciseId) || TOOLBOX_EXERCISES[0],
    [selectedExerciseId]
  );

  const exerciseNotes = useMemo(
    () => activeExercise.intervals.map((offset) => rootMidi + offset),
    [activeExercise, rootMidi]
  );

  useEffect(() => {
    if (user) {
      if (!studentName) setStudentName(user.displayName);
      if (!studentEmail) setStudentEmail(user.email || '');
    }
  }, [user]);

  useEffect(() => {
    if (!helcimConfigured) return;
    if (document.getElementById('helcim-checkout-script')) return;
    const script = document.createElement('script');
    script.id = 'helcim-checkout-script';
    script.src = 'https://secure.helcim.com/js/checkout.js';
    script.async = true;
    document.body.appendChild(script);
  }, [helcimConfigured]);

  useEffect(() => {
    if (!authToken || isFirebaseSessionToken(authToken)) return;
    safeFetchJson<{ submissions?: ToolboxVideoSubmission[] }>('/api/toolbox/submissions', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then((d) => {
        if (d?.submissions) setSubmissions(d.submissions);
      })
      .catch(() => {});
  }, [authToken]);

  useEffect(() => {
    if (!authToken || isFirebaseSessionToken(authToken)) return;
    let ws: WebSocket | null = null;
    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
      ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'toolbox:submission-updated' && msg.submission) {
          const updated: ToolboxVideoSubmission = msg.submission;
          setSubmissions((prev) =>
            prev.map((item) => (item.id === updated.id ? updated : item))
          );
          if (latestSubmitted?.id === updated.id) {
            setLatestSubmitted(updated);
          }
        }
      } catch {
          // ignore
        }
      };
    } catch {
      // ignore
    }
    return () => ws?.close();
  }, [latestSubmitted?.id, authToken]);

  useEffect(() => {
    return () => {
      micCleanupRef.current?.();
      stopCameraStream();
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    };
  }, []);

  const stopCameraStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (previewVideoRef.current) {
      previewVideoRef.current.srcObject = null;
    }
  };

  const handlePlayExercise = () => {
    const stepSec = 60 / bpm;
    playPianoSequence(exerciseNotes, stepSec, Math.max(0.55, stepSec * 0.95));
    exerciseNotes.forEach((_, idx) => {
      window.setTimeout(() => {
        setActiveStepIdx(idx);
      }, idx * stepSec * 1000);
    });
    window.setTimeout(() => {
      setActiveStepIdx(null);
    }, exerciseNotes.length * stepSec * 1000 + 200);
  };

  const resetPitchTracker = (notes: number[] = exerciseNotes) => {
    const now = performance.now();
    trackerRef.current = {
      targetNotes: notes,
      currentStep: 0,
      holdMsOnStep: 0,
      stepBestCents: notes.map(() => null),
      centsSamples: [],
      hasSung: false,
      lastVoicedMs: now,
      lastFrameMs: now,
      finalized: false,
    };
    setMatchedStepIdx(0);
    setHasSungInTake(false);
    setSilenceSeconds(0);
    setPitchGrade(null);
  };

  useEffect(() => {
    resetPitchTracker(exerciseNotes);
  }, [exerciseNotes]);

  const computeGradeFromTracker = (): PitchGradeResult => {
    const tr = trackerRef.current;
    const totalNotes = tr ? tr.targetNotes.length : exerciseNotes.length;
    const matchedNotes = tr ? tr.currentStep : 0;
    const patternCompleted = totalNotes > 0 && matchedNotes >= totalNotes;

    const validStepCents = (tr?.stepBestCents || []).filter((c): c is number => c !== null);
    const samplePool = validStepCents.length > 0 ? validStepCents : tr?.centsSamples || [];
    const avgCentsOff =
      samplePool.length > 0
        ? Math.round(samplePool.reduce((sum, val) => sum + val, 0) / samplePool.length)
        : 50;

    const intonationScore = Math.max(0, Math.min(100, 100 - avgCentsOff * 1.1));
    const completionRatio = totalNotes > 0 ? matchedNotes / totalNotes : 0;
    const accuracyPct = patternCompleted
      ? Math.round(intonationScore)
      : Math.max(0, Math.round(completionRatio * intonationScore));

    let letterGrade = 'C';
    if (patternCompleted) {
      if (accuracyPct >= 97) letterGrade = 'A+';
      else if (accuracyPct >= 93) letterGrade = 'A';
      else if (accuracyPct >= 90) letterGrade = 'A-';
      else if (accuracyPct >= 87) letterGrade = 'B+';
      else if (accuracyPct >= 83) letterGrade = 'B';
      else if (accuracyPct >= 80) letterGrade = 'B-';
      else if (accuracyPct >= 75) letterGrade = 'C+';
      else letterGrade = 'C';
    } else if (accuracyPct >= 75) {
      letterGrade = 'C+';
    } else if (accuracyPct >= 60) {
      letterGrade = 'C';
    } else if (accuracyPct >= 45) {
      letterGrade = 'D';
    } else {
      letterGrade = 'Try Again';
    }

    const summary = patternCompleted
      ? avgCentsOff <= 12
        ? `Pattern sung in full (${matchedNotes}/${totalNotes} notes) with centered studio intonation (avg ±${avgCentsOff}¢). Marked as practiced!`
        : `Pattern completed (${matchedNotes}/${totalNotes} notes, avg ±${avgCentsOff}¢). Sing again slowly to lock the pitch center even closer.`
      : `Finished after ${matchedNotes} of ${totalNotes} target notes were matched (avg ±${avgCentsOff}¢). Sing each step in sequence through the final note before pausing 5 seconds.`;

    return {
      letterGrade,
      accuracyPct,
      avgCentsOff,
      matchedNotes,
      totalNotes,
      patternCompleted,
      summary,
      exerciseTitle: activeExercise.title,
      rootNoteName: midiToNoteName(rootMidi),
    };
  };

  const handleToggleMic = async (forceStart = false) => {
    setMicError('');
    if (micActive && !forceStart) {
      micCleanupRef.current?.();
      micCleanupRef.current = null;
      setMicActive(false);
      setMicNote('—');
      setMicHz(null);
      setSilenceSeconds(0);
      return;
    }

    micCleanupRef.current?.();
    micCleanupRef.current = null;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = getAudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      const buffer = new Float32Array(analyser.fftSize);
      let rafId = 0;
      let stopped = false;

      resetPitchTracker(exerciseNotes);

      const finishAndGrade = () => {
        if (!trackerRef.current || trackerRef.current.finalized) return;
        trackerRef.current.finalized = true;
        const result = computeGradeFromTracker();
        setPitchGrade(result);
        if (result.patternCompleted) {
          setCompletedIds((prev) =>
            prev.includes(activeExercise.id) ? prev : [...prev, activeExercise.id]
          );
          setSubmissionExercise(activeExercise.title);
        }
        stopped = true;
        cancelAnimationFrame(rafId);
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
        micCleanupRef.current = null;
        setMicActive(false);
        setSilenceSeconds(0);
      };

      const loop = () => {
        if (stopped) return;
        const now = performance.now();
        const tr = trackerRef.current;
        const dt = tr ? Math.min(120, Math.max(8, now - tr.lastFrameMs)) : 16;
        if (tr) tr.lastFrameMs = now;

        analyser.getFloatTimeDomainData(buffer);
        const reading = detectVocalPitch(buffer, ctx.sampleRate);

        if (reading && tr) {
          tr.hasSung = true;
          tr.lastVoicedMs = now;
          setHasSungInTake(true);
          setSilenceSeconds(0);

          setMicNote(reading.noteName);
          setMicHz(Math.round(reading.frequencyHz));
          setMicCents(reading.centsOff);

          // Compare against expected pattern note (or nearest note already within ±120¢ if transitioning)
          if (tr.currentStep < tr.targetNotes.length) {
            const targetMidi = tr.targetNotes[tr.currentStep];
            const centsFromTarget = Math.round((reading.midiFloat - targetMidi) * 100);
            const absCentsFromTarget = Math.abs(centsFromTarget);

            if (absCentsFromTarget <= 115) {
              tr.centsSamples.push(absCentsFromTarget);
            } else {
              // Also record minimum distance to any note in the pattern for overall intonation score
              const minAny = tr.targetNotes.reduce(
                (best, m) => Math.min(best, Math.abs(Math.round((reading.midiFloat - m) * 100))),
                999
              );
              tr.centsSamples.push(Math.min(100, minAny));
            }

            // Within ±55 cents counts as matching the current step in the vocal pattern
            if (absCentsFromTarget <= 55) {
              const existingBest = tr.stepBestCents[tr.currentStep];
              tr.stepBestCents[tr.currentStep] =
                existingBest === null ? absCentsFromTarget : Math.min(existingBest, absCentsFromTarget);
              tr.holdMsOnStep += dt;

              if (tr.holdMsOnStep >= 130) {
                tr.currentStep += 1;
                tr.holdMsOnStep = 0;
                setMatchedStepIdx(tr.currentStep);
              }
            } else {
              tr.holdMsOnStep = Math.max(0, tr.holdMsOnStep - dt * 0.35);
            }
          } else {
            // Singer completed all notes in the pattern and is sustaining final tone
            const lastTarget = tr.targetNotes[tr.targetNotes.length - 1];
            const absLast = Math.abs(Math.round((reading.midiFloat - lastTarget) * 100));
            if (absLast <= 90) tr.centsSamples.push(absLast);
          }
        } else if (tr && tr.hasSung && !tr.finalized) {
          const silentForSec = (now - tr.lastVoicedMs) / 1000;
          setSilenceSeconds(Math.min(5, silentForSec));
          if (silentForSec >= 5.0) {
            finishAndGrade();
            return;
          }
        }

        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);

      micCleanupRef.current = () => {
        stopped = true;
        cancelAnimationFrame(rafId);
        source.disconnect();
        stream.getTracks().forEach((t) => t.stop());
      };
      setMicActive(true);
    } catch {
      setMicError('Microphone permission is required for live pitch guidance.');
    }
  };

  const toggleCompleted = (ex: ToolboxExercise) => {
    setCompletedIds((prev) =>
      prev.includes(ex.id) ? prev.filter((id) => id !== ex.id) : [...prev, ex.id]
    );
    setSubmissionExercise(ex.title);
  };

  const handleStartCameraRecord = async () => {
    setCaptureError('');
    if (recording) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      mediaStreamRef.current = stream;
      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = stream;
        void previewVideoRef.current.play();
      }

      const preferredMime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : MediaRecorder.isTypeSupported('video/mp4')
        ? 'video/mp4'
        : 'video/webm';

      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        stopCameraStream();
        const blob = new Blob(chunks, { type: preferredMime.split(';')[0] });
        if (blob.size > 24 * 1024 * 1024) {
          setCaptureError('Recorded clip is over 24MB. Please record a shorter phrase (up to 90 seconds).');
          return;
        }
        if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
        const objUrl = URL.createObjectURL(blob);
        setPreviewObjectUrl(objUrl);
        setVideoMimeType(blob.type || 'video/webm');
        setFileNameLabel(`studio-clip.${blob.type.includes('mp4') ? 'mp4' : 'webm'} (${(blob.size / (1024 * 1024)).toFixed(1)} MB)`);

        const reader = new FileReader();
        reader.onloadend = () => {
          if (typeof reader.result === 'string') {
            setVideoDataBase64(reader.result);
          }
        };
        reader.readAsDataURL(blob);
      };

      recorderRef.current = recorder;
      recorder.start(500);
      setRecording(true);
      setRecSeconds(0);
      if (recTimerRef.current) window.clearInterval(recTimerRef.current);
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setCaptureError('Camera and microphone access was blocked. You can also upload a video file or paste an HTTPS link.');
    }
  };

  const handleStopCameraRecord = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  };

  const handleFileSelected = (file: File | undefined) => {
    setCaptureError('');
    if (!file) return;
    if (file.size > 24 * 1024 * 1024) {
      setCaptureError('Please choose a video clip 24MB or smaller (or paste an unlisted HTTPS video link).');
      return;
    }
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    setPreviewObjectUrl(URL.createObjectURL(file));
    setVideoMimeType(file.type || 'video/mp4');
    setFileNameLabel(`${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`);

    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        setVideoDataBase64(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const confirmToolboxPayment = async (tokenToConfirm: string, helcimResponse?: unknown) => {
    const data = await safeFetchJson<{ submission: ToolboxVideoSubmission }>('/api/toolbox/helcim/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkoutToken: tokenToConfirm, helcimResponse }),
    });

    const created: ToolboxVideoSubmission = data.submission;
    setLatestSubmitted(created);
    setSubmissions((prev) => [created, ...prev]);
    setCheckoutToken(null);
    setCheckoutMode(null);
    setRepertoireOrFocus('');
    setStudentNotes('');
    setVideoDataBase64('');
    setExternalVideoUrl('');
    setFileNameLabel('');
    setShowAlwaysModal(true);
  };

  useEffect(() => {
    const onHelcimPay = (ev: Event) => {
      const customEv = ev as CustomEvent;
      const detail = customEv.detail;
      if (!checkoutToken) return;
      if (detail?.status === 'APPROVED' || detail?.data?.status === 'APPROVED') {
        setProcessing(true);
        void confirmToolboxPayment(checkoutToken, detail)
          .catch((err) => setSubmitError(err instanceof Error ? err.message : 'Payment confirmation failed.'))
          .finally(() => {
            setProcessing(false);
            window.removeHelcimPayModal?.();
          });
      } else if (detail?.status === 'HIDE' || detail?.status === 'DECLINED') {
        setProcessing(false);
        setSubmitError('Helcim checkout was closed or declined. Please try again.');
      }
    };
    window.addEventListener('helcimPayResult', onHelcimPay);
    return () => window.removeEventListener('helcimPayResult', onHelcimPay);
  }, [checkoutToken]);

  const handleInitializeCritiquePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setLatestSubmitted(null);

    if (captureMode !== 'link' && !videoDataBase64) {
      setSubmitError('Please record or upload a performance video clip first, or switch to HTTPS video link.');
      return;
    }
    if (captureMode === 'link' && !externalVideoUrl.trim().startsWith('https://')) {
      setSubmitError('Please enter a valid HTTPS video URL (such as an unlisted YouTube, Vimeo, or Google Drive link).');
      return;
    }

    setProcessing(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) headers.Authorization = `Bearer ${authToken}`;

      const data = await safeFetchJson<{
        checkoutToken: string;
        mode: 'helcim_live' | 'helcim_preview';
      }>('/api/toolbox/helcim/initialize', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          studentName,
          studentEmail,
          exerciseTitle: submissionExercise,
          repertoireOrFocus,
          studentNotes,
          videoDataBase64: captureMode !== 'link' ? videoDataBase64 : undefined,
          videoMimeType: captureMode !== 'link' ? videoMimeType : undefined,
          externalVideoUrl: captureMode === 'link' ? externalVideoUrl.trim() : undefined,
          durationSeconds: captureMode === 'record' && recSeconds > 0 ? recSeconds : undefined,
        }),
      });

      setCheckoutToken(data.checkoutToken);
      setCheckoutMode(data.mode);

      if (data.mode === 'helcim_live' && window.appendHelcimPayModal) {
        window.appendHelcimPayModal(data.checkoutToken);
      }
    } catch (err) {
      setSubmitError(
        err instanceof ApiUnavailableError
          ? 'Toolbox video critique checkout requires the Node API server (configure VITE_API_BASE_URL for static builds).'
          : err instanceof Error
          ? err.message
          : 'Unable to start payment.'
      );
    } finally {
      setProcessing(false);
    }
  };

  return (
    <main className="min-h-[calc(100vh-73px)] bg-black-brick text-[#FBF6EC] py-10">
      <div className="mx-auto max-w-[1200px] px-6 space-y-12">
        {/* Top Bar & 2027 Platform Announcement */}
        <div>
          <button
            type="button"
            onClick={onBackHome}
            className="text-xs font-bold text-[#F5E7C8] hover:text-[#E8B954] inline-flex items-center gap-1.5 mb-5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Vocal Mastery Studio Home
          </button>

          <div className="border border-white/15 bg-[#0E121A] p-7 lg:p-9 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-8 space-y-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                The Toolbox Method · Self-Paced Singing Exercises &amp; Online Resources
              </p>
              <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold text-white leading-tight">
                The Vocal Toolbox
              </h1>
              <p className="text-sm sm:text-base text-[#EDE5D5] leading-relaxed max-w-2xl">
                Practice foundational Body Mapping exercises, passaggio agility, contemporary mix projection, and acting
                through song at your own pace with our studio grand piano synthesizer. When you finish your practice
                run, submit a performance video clip for thorough written critique from{' '}
                <strong className="text-white">Founder Alize Francheska Rozsnyai</strong> within{' '}
                <strong className="text-[#E8B954]">24 hours</strong> ($15.00 per clip via Helcim).
              </p>
            </div>

            <div className="lg:col-span-4 border border-[#F5E7C8]/30 bg-[#06080D] p-5 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                Login Only · $12.99/mo · Not Available Until March 2027
              </p>
              <p className="text-xs text-[#DCD3C2] leading-relaxed">
                Self-Paced Singing Exercises are accessible by login with a <strong>$12.99/month subscription</strong>{' '}
                and will not be available until <strong>March 2027</strong>. In the meantime, please book a live lesson
                with Alize or Alan—or submit a video in our new $50 Asynchronous Vocal Studies Course!
              </p>
              <div className="pt-1 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onOpenBooking()}
                  className="bg-[#E8B954] hover:bg-[#F7D986] px-3.5 py-2 text-xs font-extrabold text-[#06080D] cursor-pointer"
                >
                  Book a Lesson Instead
                </button>
                <button
                  type="button"
                  onClick={() => onOpenBooking('async-vocal-studies')}
                  className="border border-[#E8B954]/60 px-3.5 py-2 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/15 cursor-pointer"
                >
                  $50 Async Vocal Course
                </button>
                {!user && (
                  <button
                    type="button"
                    onClick={() => onOpenAuth('student')}
                    className="border border-white/25 px-3.5 py-2 text-xs font-bold text-[#F5E7C8] hover:border-[#E8B954] cursor-pointer"
                  >
                    Student Sign In
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Section 1: Self-Paced Singing Exercises (Login + $12.99/mo · March 2027 Gate) */}
        <section aria-labelledby="toolbox-exercises-heading" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                Step 1 · Members-Only Self-Paced Library ($12.99/month · Launching March 2027)
              </p>
              <h2 id="toolbox-exercises-heading" className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                Self-Paced Singing Exercises
              </h2>
            </div>
            {(user?.toolboxSubscribed || user?.role === 'teacher' || user?.role === 'owner' || user?.role === 'admin') && (
              <p className="font-mono text-xs text-[#F5E7C8] tabular-nums">
                Completed: {completedIds.length} / {TOOLBOX_EXERCISES.length} Exercises
              </p>
            )}
          </div>

          {!user || (!user.toolboxSubscribed && user.role === 'student') ? (
            <div className="border border-[#E8B954]/40 bg-[#0E121A] p-8 sm:p-10 text-center space-y-5">
              <p className="font-mono text-xs font-bold uppercase tracking-widest text-[#E8B954]">
                Members Only · $12.99/Month Subscription
              </p>
              <h3 className="font-display text-2xl sm:text-3xl font-extrabold text-white max-w-xl mx-auto">
                Not Available Until March 2027 — Book a Lesson Instead!
              </h3>
              <p className="text-sm text-[#DCD3C2] max-w-2xl mx-auto leading-relaxed">
                Our Self-Paced Singing Exercises are accessible by <strong>login only</strong> with a{' '}
                <strong>$12.99/month subscription</strong> and launch in <strong>March 2027</strong>. Ready to work on
                your voice right now? Book a live 1-on-1 voice lesson with Alize or Alan, or enroll in our{' '}
                <strong>$50 Asynchronous Vocal Studies Course</strong> (record up to 10 minutes and receive thorough
                part-by-part feedback from Alize within 48 hours).
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => onOpenBooking()}
                  className="bg-[#E8B954] hover:bg-[#F7D986] px-6 py-3 text-sm font-extrabold text-[#06080D] cursor-pointer"
                >
                  Book a Lesson Instead
                </button>
                <button
                  type="button"
                  onClick={() => onOpenBooking('async-vocal-studies')}
                  className="border border-[#E8B954] bg-[#E8B954]/15 hover:bg-[#E8B954]/25 px-6 py-3 text-sm font-bold text-[#E8B954] cursor-pointer"
                >
                  Book $50 Async Vocal Studies Course
                </button>
                {!user && (
                  <button
                    type="button"
                    onClick={() => onOpenAuth('student')}
                    className="border border-white/25 hover:border-white px-6 py-3 text-sm font-bold text-white cursor-pointer"
                  >
                    Sign In / Create Account
                  </button>
                )}
              </div>
            </div>
          ) : (

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Exercise Selector List */}
            <div className="lg:col-span-5 space-y-2.5">
              {TOOLBOX_EXERCISES.map((ex) => {
                const isSelected = ex.id === activeExercise.id;
                const isDone = completedIds.includes(ex.id);
                return (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => {
                      setSelectedExerciseId(ex.id);
                      setSubmissionExercise(ex.title);
                      setActiveStepIdx(null);
                    }}
                    className={`w-full text-left border p-4 transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#E8B954] bg-[#0E121A]'
                        : 'border-white/15 bg-[#06080D] hover:border-white/35'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs mb-1">
                      <span className="font-mono font-bold text-[#E8B954]">
                        {ex.number} · {ex.category}
                      </span>
                      {isDone && (
                        <span className="text-[#4ADE80] font-bold inline-flex items-center gap-1">
                          <Check className="w-3.5 h-3.5" />
                          Practiced
                        </span>
                      )}
                    </div>
                    <p className="font-display text-lg font-bold text-white">{ex.title}</p>
                  </button>
                );
              })}
            </div>

            {/* Right: Interactive Acoustic Piano Guide & Mic Pitch Monitor */}
            <div className="lg:col-span-7 border border-white/15 bg-[#0E121A] p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-white/12 pb-4">
                <div>
                  <p className="text-xs font-mono font-bold text-[#E8B954]">{activeExercise.category}</p>
                  <h3 className="font-display text-2xl font-extrabold text-white mt-0.5">{activeExercise.title}</h3>
                  <p className="text-xs text-[#F5E7C8] mt-1">{activeExercise.targetPrompt}</p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleCompleted(activeExercise)}
                  className={`border px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer ${
                    completedIds.includes(activeExercise.id)
                      ? 'border-[#4ADE80] bg-[#166534]/30 text-[#86EFAC]'
                      : 'border-white/25 text-white hover:border-[#E8B954]'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {completedIds.includes(activeExercise.id) ? 'Completed' : 'Mark Exercise Complete'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="border border-white/12 bg-[#06080D] p-4 space-y-1">
                  <p className="font-bold uppercase tracking-wider text-[#E8B954]">Body Mapping Cue</p>
                  <p className="text-[#EDE5D5] leading-relaxed">{activeExercise.bodyMappingCue}</p>
                </div>
                <div className="border border-white/12 bg-[#06080D] p-4 space-y-1">
                  <p className="font-bold uppercase tracking-wider text-[#F5E7C8]">Resonance &amp; Vowel Focus</p>
                  <p className="text-[#EDE5D5] leading-relaxed">{activeExercise.vowelCue}</p>
                </div>
              </div>

              {/* Controls: Starting Key, Tempo, Play Sequence, Live Mic Pitch */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border border-white/12 bg-[#06080D] p-4">
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1.5">
                    Starting Key (Transpose for Your Range)
                  </label>
                  <select
                    value={rootMidi}
                    onChange={(e) => setRootMidi(Number(e.target.value))}
                    className="w-full border border-white/20 bg-[#0E121A] px-3 py-2 text-sm font-mono text-white"
                  >
                    {ROOT_OPTIONS.map((opt) => (
                      <option key={opt.midi} value={opt.midi}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1.5 font-mono tabular-nums">
                    Practice Tempo: {bpm} BPM
                  </label>
                  <input
                    type="range"
                    min={52}
                    max={120}
                    step={2}
                    value={bpm}
                    onChange={(e) => setBpm(Number(e.target.value))}
                    className="w-full accent-[#E8B954] cursor-pointer mt-2"
                  />
                </div>
              </div>

              {/* Clickable Pattern Notes */}
              <div className="space-y-2">
                <p className="text-xs text-[#B3A996]">
                  Click any individual note to hear the reference pitch, or turn on Live Mic Pitch Check, sing the
                  pattern, and pause for 5 seconds when finished to receive your accuracy grade:
                </p>
                <div className="flex flex-wrap gap-2">
                  {exerciseNotes.map((midi, idx) => {
                    const isPianoPlaying = activeStepIdx === idx;
                    const isVoiceMatched = (micActive || Boolean(pitchGrade)) && idx < matchedStepIdx;
                    const isVoiceTarget = micActive && idx === matchedStepIdx;
                    return (
                      <button
                        key={`${midi}-${idx}`}
                        type="button"
                        onClick={() => playPianoNote(midi, 0.9)}
                        className={`px-3.5 py-2 border font-mono text-xs font-bold tabular-nums transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                          isPianoPlaying
                            ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                            : isVoiceMatched
                            ? 'border-[#4ADE80] bg-[#166534]/35 text-[#86EFAC]'
                            : isVoiceTarget
                            ? 'border-[#E8B954] bg-[#E8B954]/15 text-[#E8B954]'
                            : 'border-white/20 bg-[#06080D] text-white hover:border-[#E8B954]'
                        }`}
                      >
                        {isVoiceMatched && <Check className="w-3 h-3" />}
                        {midiToNoteName(midi)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-white/12">
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={handlePlayExercise}
                    className="bg-[#E8B954] hover:bg-[#F7D986] px-5 py-2.5 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    Play Pattern on Studio Piano
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleMic()}
                    className={`border px-4 py-2.5 text-xs font-bold inline-flex items-center gap-2 cursor-pointer ${
                      micActive
                        ? 'border-[#4ADE80] bg-[#166534]/30 text-[#86EFAC]'
                        : 'border-white/25 text-[#F5E7C8] hover:border-[#E8B954]'
                    }`}
                  >
                    {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                    {micActive ? 'Stop Live Pitch Check' : 'Live Mic Pitch Check'}
                  </button>
                </div>

                {micActive && (
                  <div className="font-mono text-xs text-right tabular-nums">
                    <span className="text-[#E8B954] font-bold text-base mr-2">{micNote}</span>
                    <span className="text-[#B3A996]">
                      {micHz ? `${micHz} Hz · ${micCents >= 0 ? `+${micCents}` : micCents}¢` : 'Sing a tone...'}
                    </span>
                  </div>
                )}
              </div>

              {micActive && (
                <div className="border border-white/15 bg-[#06080D] p-4 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#E8B954] font-mono tabular-nums">
                      Pattern Progress: {matchedStepIdx} / {exerciseNotes.length} notes matched
                      {matchedStepIdx < exerciseNotes.length
                        ? ` · Target next: ${midiToNoteName(exerciseNotes[matchedStepIdx])}`
                        : ' · Pattern complete! Stay silent 5s to grade'}
                    </span>
                    <button
                      type="button"
                      onClick={() => resetPitchTracker(exerciseNotes)}
                      className="text-[#F5E7C8] hover:text-white inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset Take
                    </button>
                  </div>

                  {hasSungInTake ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#DCD3C2]">
                        <span>
                          {silenceSeconds >= 0.35
                            ? 'Silence detected after singing — assigning grade in:'
                            : 'Singing detected — pause 5.0s when finished'}
                        </span>
                        <span className="text-[#E8B954] font-bold">
                          {silenceSeconds >= 0.35 ? `${Math.max(0, 5 - silenceSeconds).toFixed(1)}s` : 'Listening'}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-[#161B26] overflow-hidden">
                        <div
                          className="h-full bg-[#E8B954] transition-all duration-100"
                          style={{ width: `${Math.min(100, (silenceSeconds / 5) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#B3A996]">
                      Sing the highlighted notes starting on{' '}
                      <strong className="text-white">{midiToNoteName(exerciseNotes[0])}</strong> (use headphones if
                      playing the piano guide while your mic is live).
                    </p>
                  )}
                </div>
              )}

              {pitchGrade && !micActive && (
                <div className="border border-[#E8B954] bg-[#06080D] p-5 space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/12 pb-3">
                    <div className="flex items-center gap-3">
                      <div className="border border-[#E8B954]/60 bg-[#E8B954]/15 px-3.5 py-2 text-center min-w-[64px]">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-[#F5E7C8]">Grade</p>
                        <p className="font-mono text-2xl font-extrabold text-[#E8B954] tabular-nums">
                          {pitchGrade.letterGrade}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954] inline-flex items-center gap-1.5">
                          <Award className="w-3.5 h-3.5" />
                          Pitch Accuracy Report · Key of {pitchGrade.rootNoteName}
                        </p>
                        <h4 className="font-display text-lg font-extrabold text-white mt-0.5">
                          {pitchGrade.patternCompleted ? 'Exercise Pattern Completed' : 'Pattern Take Finished'}
                        </h4>
                      </div>
                    </div>

                    <div className="flex items-center gap-5 font-mono text-xs tabular-nums">
                      <div>
                        <p className="text-[#B3A996]">Accuracy</p>
                        <p className="text-lg font-bold text-white">{pitchGrade.accuracyPct}%</p>
                      </div>
                      <div>
                        <p className="text-[#B3A996]">Avg Deviation</p>
                        <p className="text-lg font-bold text-[#F5E7C8]">±{pitchGrade.avgCentsOff}¢</p>
                      </div>
                      <div>
                        <p className="text-[#B3A996]">Pattern</p>
                        <p className="text-lg font-bold text-[#86EFAC]">
                          {pitchGrade.matchedNotes}/{pitchGrade.totalNotes}
                        </p>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-[#EDE5D5] leading-relaxed">{pitchGrade.summary}</p>

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleToggleMic(true)}
                      className="bg-[#E8B954] hover:bg-[#F7D986] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      Sing Take Again
                    </button>
                  </div>
                </div>
              )}

              {micError && <p className="text-xs text-[#FCA5A5]">{micError}</p>}
            </div>
          </div>
          )}
        </section>

        {/* Section 2: Submit Performance Video Clip ($15 Helcim, 24h Feedback from Alize) */}
        <section
          aria-labelledby="toolbox-critique-heading"
          className="border border-white/15 bg-[#0E121A] p-6 sm:p-8 space-y-6"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-white/12 pb-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                Step 2 · Optional Individual Critique From Founder Alize
              </p>
              <h2 id="toolbox-critique-heading" className="font-display text-2xl sm:text-3xl font-extrabold text-white">
                Submit a Performance Video for 24-Hour Critique
              </h2>
              <p className="text-sm text-[#DCD3C2] mt-1 max-w-2xl">
                Record or upload a clip of your self-paced exercise, audition cut, or song. Alize personally reviews
                every clip and delivers thorough written technique and acting feedback within 24 hours.
              </p>
            </div>
            <div className="border border-[#E8B954]/50 bg-[#06080D] px-4 py-3 shrink-0">
              <p className="font-mono text-2xl font-extrabold text-[#E8B954] tabular-nums">$15.00 USD</p>
              <p className="text-[11px] text-[#F5E7C8]">Per Video Clip · Paid via Helcim · 24h Turnaround</p>
            </div>
          </div>

          <form onSubmit={handleInitializeCritiquePayment} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Left: Video Recorder / File Upload / HTTPS Link */}
            <div className="lg:col-span-6 space-y-4">
              <div className="grid grid-cols-3 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setCaptureMode('record')}
                  className={`py-2.5 px-2 font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    captureMode === 'record'
                      ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                      : 'border-white/20 bg-[#06080D] text-white'
                  }`}
                >
                  <Video className="w-3.5 h-3.5" />
                  Record Clip
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureMode('upload')}
                  className={`py-2.5 px-2 font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    captureMode === 'upload'
                      ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                      : 'border-white/20 bg-[#06080D] text-white'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureMode('link')}
                  className={`py-2.5 px-2 font-bold border inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                    captureMode === 'link'
                      ? 'border-[#E8B954] bg-[#E8B954] text-[#06080D]'
                      : 'border-white/20 bg-[#06080D] text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Video Link
                </button>
              </div>

              {captureMode === 'record' && (
                <div className="border border-white/15 bg-[#06080D] p-4 space-y-3">
                  <div className="aspect-video bg-black border border-white/10 overflow-hidden relative flex items-center justify-center">
                    {recording ? (
                      <video ref={previewVideoRef} muted playsInline className="w-full h-full object-cover" />
                    ) : previewObjectUrl ? (
                      <video src={previewObjectUrl} controls playsInline className="w-full h-full object-contain" />
                    ) : (
                      <div className="text-center p-6 space-y-2">
                        <Video className="w-8 h-8 text-[#E8B954] mx-auto" />
                        <p className="text-xs text-[#B3A996]">
                          Click Start Camera Recording below to sing your exercise or song excerpt (up to 24MB).
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {!recording ? (
                      <button
                        type="button"
                        onClick={() => void handleStartCameraRecord()}
                        className="bg-[#E8B954] hover:bg-[#F7D986] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Video className="w-4 h-4" />
                        {previewObjectUrl ? 'Re-Record Performance Clip' : 'Start Camera Recording'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopCameraRecord}
                        className="bg-[#FCA5A5] hover:bg-[#F87171] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <VideoOff className="w-4 h-4" />
                        Stop Recording ({recSeconds}s)
                      </button>
                    )}

                    {fileNameLabel && <span className="text-[11px] font-mono text-[#F5E7C8]">{fileNameLabel}</span>}
                  </div>
                </div>
              )}

              {captureMode === 'upload' && (
                <div className="border border-white/15 bg-[#06080D] p-5 space-y-3">
                  <label className="block text-xs font-bold text-[#F5E7C8]">
                    Choose a Performance Video (.mp4, .mov, or .webm · max 24MB)
                  </label>
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime"
                    onChange={(e) => handleFileSelected(e.target.files?.[0])}
                    className="block w-full text-xs text-[#DCD3C2] file:mr-3 file:border-0 file:bg-[#E8B954] file:px-3.5 file:py-2 file:text-xs file:font-extrabold file:text-[#06080D] cursor-pointer"
                  />
                  {previewObjectUrl && (
                    <video src={previewObjectUrl} controls playsInline className="w-full max-h-56 bg-black border border-white/10" />
                  )}
                  {fileNameLabel && <p className="text-[11px] font-mono text-[#86EFAC]">Ready: {fileNameLabel}</p>}
                </div>
              )}

              {captureMode === 'link' && (
                <div className="border border-white/15 bg-[#06080D] p-5 space-y-2">
                  <label className="block text-xs font-bold text-[#F5E7C8]">
                    Unlisted HTTPS Video Link (YouTube, Vimeo, or Google Drive)
                  </label>
                  <input
                    type="url"
                    value={externalVideoUrl}
                    onChange={(e) => setExternalVideoUrl(e.target.value)}
                    placeholder="https://youtu.be/..."
                    className="w-full border border-white/20 bg-[#0E121A] px-3 py-2.5 text-sm text-white focus:border-[#E8B954] focus:outline-none"
                  />
                  <p className="text-[11px] text-[#B3A996]">
                    Ensure unlisted link permissions allow Alize to view your performance clip immediately.
                  </p>
                </div>
              )}

              {captureError && <p className="text-xs text-[#FCA5A5]">{captureError}</p>}
            </div>

            {/* Right: Singer Info + Critique Context + Helcim $15 Payment */}
            <div className="lg:col-span-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Singer Full Name *</label>
                  <input
                    required
                    value={studentName}
                    onChange={(e) => setStudentName(e.target.value)}
                    placeholder="Jordan Taylor"
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white focus:border-[#E8B954] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Email for Feedback Notice *</label>
                  <input
                    required
                    type="email"
                    value={studentEmail}
                    onChange={(e) => setStudentEmail(e.target.value)}
                    placeholder="singer@example.com"
                    className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white focus:border-[#E8B954] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                  Completed Toolbox Exercise / Warm-Up *
                </label>
                <select
                  value={submissionExercise}
                  onChange={(e) => setSubmissionExercise(e.target.value)}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white focus:border-[#E8B954] focus:outline-none"
                >
                  {TOOLBOX_EXERCISES.map((ex) => (
                    <option key={ex.id} value={ex.title}>
                      {ex.number}. {ex.title}
                    </option>
                  ))}
                  <option value="Full Song / Audition Cut Performance">Full Song / Audition Cut Performance</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                  Song Title, Audition Cut, or Technical Goal *
                </label>
                <input
                  required
                  value={repertoireOrFocus}
                  onChange={(e) => setRepertoireOrFocus(e.target.value)}
                  placeholder="e.g. 'Defying Gravity' bridge mix, or Opera aria breathing & passaggio"
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white focus:border-[#E8B954] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#DCD3C2] mb-1">
                  Questions or Physical Sensations for Alize (Optional)
                </label>
                <textarea
                  rows={3}
                  value={studentNotes}
                  onChange={(e) => setStudentNotes(e.target.value)}
                  placeholder="Tell Alize what felt effortless vs. tight, or what audition you are preparing for..."
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-white focus:border-[#E8B954] focus:outline-none"
                />
              </div>

              {submitError && <p className="text-xs text-[#FCA5A5]">{submitError}</p>}

              {!checkoutToken ? (
                <button
                  type="submit"
                  disabled={processing}
                  className="w-full bg-[#E8B954] hover:bg-[#F7D986] py-3 text-sm font-extrabold text-[#06080D] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  <CreditCard className="w-4 h-4" />
                  {processing ? 'Preparing Helcim Checkout...' : 'Pay $15.00 via Helcim & Submit Clip'}
                </button>
              ) : (
                <div className="border border-[#E8B954] bg-[#06080D] p-5 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#E8B954] inline-flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4" />
                      Helcim Secure Checkout · Video Critique
                    </span>
                    <span className="font-mono font-bold text-white tabular-nums">$15.00 USD</span>
                  </div>

                  {checkoutMode === 'helcim_live' ? (
                    <button
                      type="button"
                      disabled={processing}
                      onClick={() => window.appendHelcimPayModal?.(checkoutToken)}
                      className="w-full bg-[#E8B954] py-2.5 text-xs font-extrabold text-[#06080D] cursor-pointer"
                    >
                      {processing ? 'Finalizing Submission...' : 'Open Helcim Credit Card Modal ($15.00)'}
                    </button>
                  ) : (
                    <>
                      <p className="text-xs text-[#B3A996]">
                        Helcim Sandbox Mode active (HELCIM_API_TOKEN optional for preview). Confirm below to record
                        your $15.00 payment and send your video clip to Alize.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={processing}
                          onClick={() => void confirmToolboxPayment(checkoutToken)}
                          className="flex-1 bg-[#E8B954] hover:bg-[#F7D986] py-2.5 px-4 text-xs font-extrabold text-[#06080D] cursor-pointer"
                        >
                          {processing ? 'Uploading Clip...' : 'Confirm $15.00 Helcim Payment & Submit'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCheckoutToken(null);
                            setCheckoutMode(null);
                          }}
                          className="border border-white/25 px-3 py-2 text-xs text-[#DCD3C2] cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {latestSubmitted && (
                <div className="border border-[#4ADE80]/60 bg-[#166534]/20 p-4 space-y-1.5 text-xs">
                  <p className="font-bold text-[#86EFAC] inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Video Clip Submitted &amp; Paid ($15.00 · {latestSubmitted.helcimTransactionId})
                  </p>
                  <p className="text-[#EDE5D5]">
                    Alize has received <strong>{latestSubmitted.repertoireOrFocus}</strong>. Guaranteed written feedback
                    turnaround by{' '}
                    <span className="font-mono text-[#E8B954]">
                      {new Date(latestSubmitted.dueBy).toLocaleString()}
                    </span>
                    .
                  </p>
                </div>
              )}
            </div>
          </form>
        </section>

        {/* Section 3: Student's Submitted Critiques & Alize's 24h Feedback */}
        {(submissions.length > 0 || user) && (
          <section aria-labelledby="toolbox-history-heading" className="border border-white/15 bg-[#0E121A] p-6 sm:p-8 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                  Your Toolbox Critique Queue
                </p>
                <h2 id="toolbox-history-heading" className="font-display text-2xl font-extrabold text-white">
                  Submitted Video Clips &amp; Alize&rsquo;s Written Feedback
                </h2>
              </div>
              {!user && (
                <p className="text-xs text-[#B3A996]">
                  Sign in with your email anytime to re-watch clips and read Alize&rsquo;s critique.
                </p>
              )}
            </div>

            {submissions.length === 0 ? (
              <p className="text-sm text-[#B3A996]">
                You haven&rsquo;t submitted a Vocal Toolbox video clip yet. Complete an exercise above and submit a
                clip for $15.00 feedback within 24 hours.
              </p>
            ) : (
              <div className="divide-y divide-white/12 border-y border-white/12">
                {submissions.map((sub) => {
                  const videoSrc =
                    sub.videoUrl.startsWith('/api/toolbox/video/') && authToken
                      ? `${sub.videoUrl}?accessToken=${encodeURIComponent(authToken)}`
                      : sub.videoUrl;

                  return (
                    <article key={sub.id} className="py-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                      <div className="lg:col-span-5">
                        {sub.videoUrl.startsWith('/api/toolbox/video/') && authToken ? (
                          <video src={videoSrc} controls playsInline className="w-full max-h-56 bg-black border border-white/15" />
                        ) : sub.videoUrl.startsWith('https://') ? (
                          <a
                            href={sub.videoUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 border border-[#E8B954] px-4 py-2.5 text-xs font-bold text-[#E8B954] hover:bg-[#E8B954]/10"
                          >
                            <Video className="w-4 h-4" />
                            Open Submitted HTTPS Video Clip
                          </a>
                        ) : (
                          <p className="text-xs text-[#B3A996] border border-white/12 bg-[#06080D] p-4">
                            Video securely stored on studio server. Sign in to stream playback.
                          </p>
                        )}
                      </div>

                      <div className="lg:col-span-7 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-mono text-[#F5E7C8]">
                            {new Date(sub.createdAt).toLocaleString()} · $15.00 Paid ({sub.helcimTransactionId})
                          </span>
                          <span
                            className={`font-bold inline-flex items-center gap-1 ${
                              sub.status === 'reviewed' ? 'text-[#4ADE80]' : 'text-[#E8B954]'
                            }`}
                          >
                            <Clock className="w-3.5 h-3.5" />
                            {sub.status === 'reviewed'
                              ? 'Critique Delivered by Alize'
                              : `24h Turnaround · Due ${new Date(sub.dueBy).toLocaleString()}`}
                          </span>
                        </div>

                        <h3 className="font-display text-xl font-bold text-white">
                          {sub.repertoireOrFocus} — <span className="text-[#F5E7C8]">{sub.exerciseTitle}</span>
                        </h3>

                        {sub.studentNotes && (
                          <p className="text-xs text-[#B3A996]">Your Note: &ldquo;{sub.studentNotes}&rdquo;</p>
                        )}

                        {sub.alizeFeedback ? (
                          <div className="border border-[#E8B954]/50 bg-[#06080D] p-4 space-y-1">
                            <p className="text-xs font-bold text-[#E8B954]">
                              Written Feedback from Alize Francheska Rozsnyai
                            </p>
                            <p className="text-sm text-white whitespace-pre-wrap leading-relaxed">
                              {sub.alizeFeedback}
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-[#F5E7C8] border border-white/12 bg-[#06080D] p-3">
                            Pending Alize&rsquo;s 24-hour critique. Check back here or inside your Student Portal notes.
                          </p>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>

      <AlwaysAStudentModal
        isOpen={showAlwaysModal}
        contextLabel={
          latestSubmitted
            ? `24h Feedback Video Clip Submitted · ${latestSubmitted.repertoireOrFocus}`
            : undefined
        }
        onClose={() => setShowAlwaysModal(false)}
      />
    </main>
  );
}
