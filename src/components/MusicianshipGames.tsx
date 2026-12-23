import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Award,
  CheckCircle2,
  Ear,
  Mic,
  MicOff,
  Music2,
  Play,
  RefreshCw,
  Share2,
  Sparkles,
  Trophy,
  Volume2,
  XCircle,
} from 'lucide-react';
import type { GameProgress, GameResultEntry, GameSectionId, VoiceRangeMode } from '../types';
import { safeFetchJson } from '../utils/apiClient';
import {
  ALL_TWELVE_KEYS,
  ARPEGGIO_PATTERNS,
  SCALE_DEFINITIONS,
  SIMON_MAX_NOTES,
  SIMON_MAX_REPLAYS,
  VOICE_RANGES,
  generateEarQuizQuestion,
  getChromaticScale,
  getIntervalDescription,
  getTonicMidiForRange,
  isSungPitchCorrect,
  pickNextSimonNote,
  scorePercentToGrade,
  type ArpeggioQuality,
  type EarCombinationType,
  type EarQuizQuestion,
  type ScaleQuality,
  type SimonDifficulty,
} from '../utils/musicTheoryGames';
import {
  detectVocalPitch,
  isBlackKey,
  midiToNoteName,
  playPianoChord,
  playPianoNote,
  playPianoSequenceWithHighlight,
} from '../utils/pianoAudio';
import { SightSingingPartC } from './SightSingingPartC';

interface MusicianshipGamesProps {
  token: string;
  studentName?: string;
  progress: GameProgress;
  leaderboard: GameProgress[];
  onProgressUpdated: (progress: GameProgress, leaderboard: GameProgress[]) => void;
}

type StudioGameTab = 'ear' | 'vocal' | 'simon' | 'scoreboard';
type VocalExerciseKind = 'scale' | 'arpeggio' | 'chromatic';
type DirectionMode = 'ascending' | 'descending';

interface SharedTeacherInfo {
  id: string;
  name: string;
  lessonCount: number;
}

interface MicStepStatus {
  targetMidi: number;
  status: 'pending' | 'active' | 'matched' | 'missed';
  sungNote?: string;
  centsOff?: number;
}

function getLevelInfo(stars: number): { level: number; title: string } {
  if (stars >= 250) return { level: 6, title: 'Concert Artist' };
  if (stars >= 160) return { level: 5, title: 'Conservatory Soloist' };
  if (stars >= 95) return { level: 4, title: 'Bel Canto Vocalist' };
  if (stars >= 50) return { level: 3, title: 'Harmonic Ear Specialist' };
  if (stars >= 20) return { level: 2, title: 'Rising Lyric Singer' };
  return { level: 1, title: 'Breath & Pitch Apprentice' };
}

function formatSectionLabel(section: GameSectionId): string {
  switch (section) {
    case 'ear_a':
      return 'Ear Training · Part A';
    case 'ear_b':
      return 'Ear Training · Part B';
    case 'ear_c':
      return 'Ear Training · Part C (Sight-Singing)';
    case 'vocal_scale':
      return '2-Octave Scale';
    case 'vocal_arpeggio':
      return 'Arpeggio';
    case 'vocal_chromatic':
      return 'Chromatic Scale';
    case 'simon_sings':
      return 'Simon Sings™';
  }
}

export function MusicianshipGames({
  token,
  studentName,
  progress,
  leaderboard,
  onProgressUpdated,
}: MusicianshipGamesProps) {
  // Shared Voice Range Selector (applies to every exercise & keyboard)
  const [voiceRange, setVoiceRange] = useState<VoiceRangeMode>('treble');
  const [activeTab, setActiveTab] = useState<StudioGameTab>('ear');

  // Shared status banner for teacher sharing & saves
  const [saveNotice, setSaveNotice] = useState<string>('');
  const [activeKeyboardMidi, setActiveKeyboardMidi] = useState<number | null>(null);
  const playbackCancelRef = useRef<(() => void) | null>(null);

  // --- Shared Live Microphone Engine ---
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState('');
  const [livePitchText, setLivePitchText] = useState('—');
  const [liveCents, setLiveCents] = useState(0);
  const [liveMidiFloat, setLiveMidiFloat] = useState<number | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const onPitchReadingRef = useRef<((midiFloat: number, noteName: string, centsOff: number) => void) | null>(null);

  // Stop any sequence playback cleanly
  const stopPlayback = useCallback(() => {
    if (playbackCancelRef.current) {
      playbackCancelRef.current();
      playbackCancelRef.current = null;
    }
    setActiveKeyboardMidi(null);
  }, []);

  const stopMic = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicActive(false);
    setLivePitchText('—');
    setLiveMidiFloat(null);
    setLiveCents(0);
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      stopMic();
    };
  }, [stopPlayback, stopMic]);

  const startMic = useCallback(async () => {
    setMicError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError('Microphone access is not available in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      const buffer = new Float32Array(analyser.fftSize);
      setMicActive(true);

      const tick = () => {
        analyser.getFloatTimeDomainData(buffer);
        const reading = detectVocalPitch(buffer, ctx.sampleRate);
        if (reading) {
          setLivePitchText(`${reading.noteName} (${Math.round(reading.frequencyHz)} Hz)`);
          setLiveCents(reading.centsOff);
          setLiveMidiFloat(reading.midiFloat);
          if (onPitchReadingRef.current) {
            onPitchReadingRef.current(reading.midiFloat, reading.noteName, reading.centsOff);
          }
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setMicError('Please allow microphone access so the studio can listen and grade your singing.');
      setMicActive(false);
    }
  }, []);

  // --- Record Score to Backend (with safe local fallback) ---
  const recordResult = useCallback(
    async (payload: {
      gameType: 'ear' | 'piano' | 'vocal';
      correct: boolean;
      starsEarned: number;
      completedPattern?: 'scale' | 'arpeggio' | 'chromatic';
      resultEntry: {
        gameSection: GameSectionId;
        promptLabel: string;
        scorePercent: number;
        grade: string;
        voiceRange: VoiceRangeMode;
        direction: DirectionMode;
        difficulty?: string;
        sequenceLength?: number;
      };
    }) => {
      try {
        const res = await safeFetchJson<{
          progress: GameProgress;
          leaderboard: GameProgress[];
          sharedWithTeacher?: SharedTeacherInfo | null;
        }>('/api/games/record', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        });
        onProgressUpdated(res.progress, res.leaderboard);
        if (res.sharedWithTeacher) {
          setSaveNotice(
            `Saved (${payload.resultEntry.scorePercent}% · ${payload.resultEntry.grade}) & shared with ${res.sharedWithTeacher.name} (${res.sharedWithTeacher.lessonCount} lessons).`
          );
        } else {
          setSaveNotice(
            `Saved (${payload.resultEntry.scorePercent}% · ${payload.resultEntry.grade}) to your Student Portal & Scoreboard. (Results auto-share with a teacher after 3+ lessons together.)`
          );
        }
      } catch {
        // Safe local update so Firebase/offline students still see their scores immediately
        const entry: GameResultEntry = {
          id: `local_${Date.now()}`,
          userId: progress.userId,
          studentDisplay: studentName || progress.displayName,
          gameSection: payload.resultEntry.gameSection,
          promptLabel: payload.resultEntry.promptLabel,
          scorePercent: payload.resultEntry.scorePercent,
          grade: payload.resultEntry.grade,
          starsEarned: payload.starsEarned,
          voiceRange: payload.resultEntry.voiceRange,
          direction: payload.resultEntry.direction,
          difficulty: payload.resultEntry.difficulty,
          sequenceLength: payload.resultEntry.sequenceLength,
          createdAt: new Date().toISOString(),
        };
        const stars = progress.stars + payload.starsEarned;
        const lvl = getLevelInfo(stars);
        const streak = payload.correct ? progress.streak + 1 : 0;
        const updated: GameProgress = {
          ...progress,
          stars,
          level: lvl.level,
          levelTitle: lvl.title,
          streak,
          bestStreak: Math.max(progress.bestStreak, streak),
          earTrainingAttempts:
            payload.gameType === 'ear' ? progress.earTrainingAttempts + 1 : progress.earTrainingAttempts,
          earTrainingCorrect:
            payload.gameType === 'ear' && payload.correct
              ? progress.earTrainingCorrect + 1
              : progress.earTrainingCorrect,
          pianoIntervalAttempts:
            payload.gameType === 'piano'
              ? progress.pianoIntervalAttempts + 1
              : progress.pianoIntervalAttempts,
          pianoIntervalCorrect:
            payload.gameType === 'piano' && payload.correct
              ? progress.pianoIntervalCorrect + 1
              : progress.pianoIntervalCorrect,
          vocalPitchMatches:
            payload.gameType === 'vocal' && payload.correct
              ? progress.vocalPitchMatches + 1
              : progress.vocalPitchMatches,
          scalesCompleted:
            payload.completedPattern === 'scale' || payload.completedPattern === 'chromatic'
              ? progress.scalesCompleted + 1
              : progress.scalesCompleted,
          arpeggiosCompleted:
            payload.completedPattern === 'arpeggio'
              ? progress.arpeggiosCompleted + 1
              : progress.arpeggiosCompleted,
          earPartAHighScore:
            payload.resultEntry.gameSection === 'ear_a'
              ? Math.max(progress.earPartAHighScore ?? 0, payload.resultEntry.scorePercent)
              : progress.earPartAHighScore ?? 0,
          earPartBHighScore:
            payload.resultEntry.gameSection === 'ear_b'
              ? Math.max(progress.earPartBHighScore ?? 0, payload.resultEntry.scorePercent)
              : progress.earPartBHighScore ?? 0,
          earPartCHighScore:
            payload.resultEntry.gameSection === 'ear_c'
              ? Math.max(progress.earPartCHighScore ?? 0, payload.resultEntry.scorePercent)
              : progress.earPartCHighScore ?? 0,
          vocalHighScore:
            payload.resultEntry.gameSection === 'vocal_scale' ||
            payload.resultEntry.gameSection === 'vocal_arpeggio' ||
            payload.resultEntry.gameSection === 'vocal_chromatic'
              ? Math.max(progress.vocalHighScore ?? 0, payload.resultEntry.scorePercent)
              : progress.vocalHighScore ?? 0,
          simonSingsHighScore:
            payload.resultEntry.gameSection === 'simon_sings'
              ? Math.max(progress.simonSingsHighScore ?? 0, payload.resultEntry.scorePercent)
              : progress.simonSingsHighScore ?? 0,
          simonSingsBestLength:
            payload.resultEntry.gameSection === 'simon_sings' && payload.resultEntry.sequenceLength !== undefined
              ? Math.max(progress.simonSingsBestLength ?? 0, payload.resultEntry.sequenceLength)
              : progress.simonSingsBestLength ?? 0,
          recentResults: [entry, ...(progress.recentResults || [])].slice(0, 30),
          updatedAt: new Date().toISOString(),
        };
        const updatedLb = leaderboard.some((r) => r.userId === updated.userId)
          ? leaderboard.map((r) => (r.userId === updated.userId ? updated : r)).sort((a, b) => b.stars - a.stars)
          : [updated, ...leaderboard].sort((a, b) => b.stars - a.stars).slice(0, 15);
        onProgressUpdated(updated, updatedLb);
        setSaveNotice(`Saved locally (${entry.scorePercent}% · ${entry.grade}) to your session scoreboard.`);
      }
    },
    [token, progress, leaderboard, studentName, onProgressUpdated]
  );

  // =========================================================================
  // EAR TRAINING — PART A (Listen & Identify: 6-Option Dropdown)
  // =========================================================================
  const [earPartTab, setEarPartTab] = useState<'part_a' | 'part_b' | 'part_c'>('part_a');
  const [earComboA, setEarComboA] = useState<EarCombinationType>('2_pitch');
  const [earQ, setEarQ] = useState<EarQuizQuestion>(() => generateEarQuizQuestion('2_pitch', 'treble'));
  const [selectedOptionId, setSelectedOptionId] = useState<string>('');
  const [earAResult, setEarAResult] = useState<{
    correct: boolean;
    message: string;
    scorePercent: number;
    grade: string;
  } | null>(null);
  const [earASessionCorrect, setEarASessionCorrect] = useState(0);
  const [earASessionTotal, setEarASessionTotal] = useState(0);

  const loadNewEarA = useCallback(
    (combo: EarCombinationType = earComboA, range: VoiceRangeMode = voiceRange) => {
      const q = generateEarQuizQuestion(combo, range);
      setEarQ(q);
      setSelectedOptionId('');
      setEarAResult(null);
    },
    [earComboA, voiceRange]
  );

  const playEarQAudio = useCallback(
    (mode: 'block' | 'broken', question: EarQuizQuestion = earQ) => {
      stopPlayback();
      if (mode === 'block') {
        playPianoChord(question.midis, 1.8, 0.035);
      } else {
        playbackCancelRef.current = playPianoSequenceWithHighlight(
          question.midis,
          0.52,
          0.9,
          (_idx, midi) => setActiveKeyboardMidi(midi),
          () => setActiveKeyboardMidi(null)
        );
      }
    },
    [earQ, stopPlayback]
  );

  const submitEarAAnswer = async () => {
    if (!selectedOptionId || earAResult) return;
    const isCorrect = selectedOptionId === earQ.answer.id;
    const nextCorrect = earASessionCorrect + (isCorrect ? 1 : 0);
    const nextTotal = earASessionTotal + 1;
    setEarASessionCorrect(nextCorrect);
    setEarASessionTotal(nextTotal);
    const sessionPct = Math.round((nextCorrect / nextTotal) * 100);
    const grade = scorePercentToGrade(isCorrect ? Math.max(sessionPct, 100) : sessionPct);
    const comboLabel =
      earQ.comboType === '2_pitch'
        ? '2-Pitch Interval'
        : earQ.comboType === '3_pitch'
        ? '3-Pitch Chord'
        : '4-Pitch 7th/9th Chord';

    setEarAResult({
      correct: isCorrect,
      scorePercent: isCorrect ? 100 : sessionPct,
      grade: isCorrect ? 'A+' : grade,
      message: isCorrect
        ? `Correct! ${earQ.answer.label} — ${earQ.answer.description}.`
        : `Not quite — that was ${earQ.answer.label} (${earQ.answer.description}).`,
    });

    await recordResult({
      gameType: earQ.comboType === '2_pitch' ? 'ear' : 'piano',
      correct: isCorrect,
      starsEarned: isCorrect ? (earQ.comboType === '4_pitch' ? 6 : earQ.comboType === '3_pitch' ? 4 : 3) : 0,
      resultEntry: {
        gameSection: 'ear_a',
        promptLabel: `Part A ${comboLabel}: ${earQ.answer.shortLabel}`,
        scorePercent: sessionPct,
        grade: scorePercentToGrade(sessionPct),
        voiceRange,
        direction: 'ascending',
        difficulty: earQ.comboType,
      },
    });
  };

  // =========================================================================
  // EAR TRAINING — PART B (Sing Back Prompt, Ascending Tonic / Descending Top)
  // =========================================================================
  const [earComboB, setEarComboB] = useState<EarCombinationType>('2_pitch');
  const [earBDirection, setEarBDirection] = useState<DirectionMode>('ascending');
  const [earBQ, setEarBQ] = useState<EarQuizQuestion>(() => generateEarQuizQuestion('2_pitch', 'treble'));
  const [earBActive, setEarBActive] = useState(false);
  const [earBStepIdx, setEarBStepIdx] = useState(0);
  const [earBSteps, setEarBSteps] = useState<MicStepStatus[]>([]);
  const [earBResult, setEarBResult] = useState<{ scorePercent: number; grade: string; matched: number; total: number } | null>(null);
  const earBHoldRef = useRef<{ midi: number | null; startedAt: number }>({ midi: null, startedAt: 0 });
  const earBStepIdxRef = useRef(0);

  const earBTargetMidis = useMemo(
    () => (earBDirection === 'ascending' ? earBQ.midis : earBQ.descendingMidis),
    [earBQ, earBDirection]
  );

  const loadNewEarB = useCallback(
    (
      combo: EarCombinationType = earComboB,
      range: VoiceRangeMode = voiceRange,
      dir: DirectionMode = earBDirection
    ) => {
      stopPlayback();
      const q = generateEarQuizQuestion(combo, range);
      setEarBQ(q);
      setEarBActive(false);
      setEarBStepIdx(0);
      earBStepIdxRef.current = 0;
      const targets = dir === 'ascending' ? q.midis : q.descendingMidis;
      setEarBSteps(targets.map((m) => ({ targetMidi: m, status: 'pending' })));
      setEarBResult(null);
      earBHoldRef.current = { midi: null, startedAt: 0 };
    },
    [earComboB, voiceRange, earBDirection, stopPlayback]
  );

  const finalizeEarB = useCallback(
    async (finalSteps: MicStepStatus[]) => {
      setEarBActive(false);
      const matched = finalSteps.filter((s) => s.status === 'matched').length;
      const total = finalSteps.length || 1;
      const pct = Math.round((matched / total) * 100);
      const grade = scorePercentToGrade(pct);
      setEarBResult({ scorePercent: pct, grade, matched, total });
      await recordResult({
        gameType: 'vocal',
        correct: pct >= 75,
        starsEarned: pct >= 95 ? 8 : pct >= 75 ? 5 : pct >= 50 ? 2 : 0,
        resultEntry: {
          gameSection: 'ear_b',
          promptLabel: `Part B Sing Back (${earBDirection === 'descending' ? 'Desc' : 'Asc'}): ${earBQ.answer.label}`,
          scorePercent: pct,
          grade,
          voiceRange,
          direction: earBDirection,
          difficulty: earBQ.comboType,
        },
      });
    },
    [earBDirection, earBQ.answer.label, earBQ.comboType, recordResult, voiceRange]
  );

  const startEarBSinging = async () => {
    setEarBResult(null);
    const targets = earBTargetMidis;
    // Play starting reference note (tonic for ascending, TOP note for descending)
    playPianoNote(targets[0], 1.4, 0, 0.36);
    setActiveKeyboardMidi(targets[0]);
    window.setTimeout(() => setActiveKeyboardMidi(null), 1100);

    setEarBSteps(targets.map((m, idx) => ({ targetMidi: m, status: idx === 0 ? 'active' : 'pending' })));
    setEarBStepIdx(0);
    earBStepIdxRef.current = 0;
    earBHoldRef.current = { midi: null, startedAt: 0 };
    setEarBActive(true);
    if (!micActive) await startMic();
  };

  // =========================================================================
  // VOCAL EXERCISES — 2-Octave Scales, Arpeggios, Full Chromatic Scale
  // =========================================================================
  const [vocalKind, setVocalKind] = useState<VocalExerciseKind>('scale');
  const [selectedKeyId, setSelectedKeyId] = useState<string>('C');
  const [scaleQuality, setScaleQuality] = useState<ScaleQuality>('major');
  const [arpeggioQuality, setArpeggioQuality] = useState<ArpeggioQuality>('major');
  const [vocalDirection, setVocalDirection] = useState<DirectionMode>('ascending');

  const [vocalActive, setVocalActive] = useState(false);
  const [vocalStepIdx, setVocalStepIdx] = useState(0);
  const [vocalSteps, setVocalSteps] = useState<MicStepStatus[]>([]);
  const [vocalResult, setVocalResult] = useState<{ scorePercent: number; grade: string; matched: number; total: number } | null>(null);
  const vocalHoldRef = useRef<{ midi: number | null; startedAt: number }>({ midi: null, startedAt: 0 });
  const vocalStepIdxRef = useRef(0);

  const selectedKeyDef = useMemo(
    () => ALL_TWELVE_KEYS.find((k) => k.id === selectedKeyId) || ALL_TWELVE_KEYS[0],
    [selectedKeyId]
  );

  const vocalTargetMidis = useMemo(() => {
    const rootMidi = getTonicMidiForRange(selectedKeyDef.pitchClass, voiceRange);
    if (vocalKind === 'scale') {
      const def = SCALE_DEFINITIONS[scaleQuality];
      const ints = vocalDirection === 'ascending' ? def.ascendingIntervals : def.descendingIntervals;
      return ints.map((i) => rootMidi + i);
    }
    if (vocalKind === 'arpeggio') {
      const arp = ARPEGGIO_PATTERNS[arpeggioQuality];
      const ints = vocalDirection === 'ascending' ? arp.ascending : arp.descending;
      return ints.map((i) => rootMidi + i);
    }
    // Chromatic scale (13 notes)
    const chromRoot = VOICE_RANGES[voiceRange].baseOctaveMidi + (selectedKeyDef.pitchClass > 7 ? selectedKeyDef.pitchClass - 12 : selectedKeyDef.pitchClass);
    return getChromaticScale(chromRoot, vocalDirection);
  }, [selectedKeyDef.pitchClass, voiceRange, vocalKind, scaleQuality, arpeggioQuality, vocalDirection]);

  const vocalExerciseLabel = useMemo(() => {
    if (vocalKind === 'scale') {
      return `${selectedKeyDef.label} ${SCALE_DEFINITIONS[scaleQuality].shortLabel} Scale (2 Octaves)`;
    }
    if (vocalKind === 'arpeggio') {
      return `${selectedKeyDef.label} ${arpeggioQuality === 'major' ? 'Major' : 'Minor'} Arpeggio (2 Octaves)`;
    }
    return `${selectedKeyDef.label} Full Chromatic Scale (13 Notes)`;
  }, [selectedKeyDef.label, vocalKind, scaleQuality, arpeggioQuality]);

  const finalizeVocal = useCallback(
    async (finalSteps: MicStepStatus[]) => {
      setVocalActive(false);
      const matched = finalSteps.filter((s) => s.status === 'matched').length;
      const total = finalSteps.length || 1;
      const pct = Math.round((matched / total) * 100);
      const grade = scorePercentToGrade(pct);
      setVocalResult({ scorePercent: pct, grade, matched, total });

      const sec: GameSectionId =
        vocalKind === 'scale'
          ? 'vocal_scale'
          : vocalKind === 'arpeggio'
          ? 'vocal_arpeggio'
          : 'vocal_chromatic';

      await recordResult({
        gameType: 'vocal',
        correct: pct >= 70,
        starsEarned: pct >= 95 ? 10 : pct >= 80 ? 7 : pct >= 60 ? 4 : 1,
        completedPattern: vocalKind,
        resultEntry: {
          gameSection: sec,
          promptLabel: `${vocalExerciseLabel} (${vocalDirection === 'descending' ? 'Desc' : 'Asc'})`,
          scorePercent: pct,
          grade,
          voiceRange,
          direction: vocalDirection,
          difficulty: vocalDirection === 'descending' ? 'harder_descending' : 'standard_ascending',
        },
      });
    },
    [vocalKind, vocalExerciseLabel, vocalDirection, voiceRange, recordResult]
  );

  const startVocalExercise = async () => {
    stopPlayback();
    setVocalResult(null);
    const startNote = vocalTargetMidis[0];
    playPianoNote(startNote, 1.4, 0, 0.36);
    setActiveKeyboardMidi(startNote);
    window.setTimeout(() => setActiveKeyboardMidi(null), 1000);

    setVocalSteps(vocalTargetMidis.map((m, idx) => ({ targetMidi: m, status: idx === 0 ? 'active' : 'pending' })));
    setVocalStepIdx(0);
    vocalStepIdxRef.current = 0;
    vocalHoldRef.current = { midi: null, startedAt: 0 };
    setVocalActive(true);
    if (!micActive) await startMic();
  };

  // =========================================================================
  // "SIMON SINGS"™ (Hardest Level: 1 -> 10 Notes, Max 5 Replays)
  // =========================================================================
  const [simonDifficulty, setSimonDifficulty] = useState<SimonDifficulty>('easy');
  const [simonSequence, setSimonSequence] = useState<number[]>([]);
  const [simonPhase, setSimonPhase] = useState<'idle' | 'playing' | 'listening' | 'round_clear' | 'game_over' | 'perfect'>('idle');
  const [simonReplaysLeft, setSimonReplaysLeft] = useState<number>(SIMON_MAX_REPLAYS);
  const [simonStepIdx, setSimonStepIdx] = useState(0);
  const [simonSteps, setSimonSteps] = useState<MicStepStatus[]>([]);
  const [simonNotesCompleted, setSimonNotesCompleted] = useState(0);
  const [simonTotalCorrect, setSimonTotalCorrect] = useState(0);
  const [simonTotalAttempted, setSimonTotalAttempted] = useState(0);
  const [simonStatusText, setSimonStatusText] = useState('');
  const simonHoldRef = useRef<{ midi: number | null; startedAt: number }>({ midi: null, startedAt: 0 });
  const simonStepIdxRef = useRef(0);

  const playSimonSequence = useCallback(
    (seq: number[], afterPhase: 'listening' | 'idle' = 'listening') => {
      stopPlayback();
      setSimonPhase('playing');
      setSimonStatusText(`Listening to ${seq.length}-note melody...`);
      playbackCancelRef.current = playPianoSequenceWithHighlight(
        seq,
        simonDifficulty === 'hard' ? 0.68 : 0.58,
        0.72,
        (_idx, midi) => setActiveKeyboardMidi(midi),
        () => {
          setActiveKeyboardMidi(null);
          if (afterPhase === 'listening') {
            setSimonPhase('listening');
            setSimonStatusText(`Your turn! Sing all ${seq.length} note${seq.length === 1 ? '' : 's'} back in order.`);
            setSimonSteps(seq.map((m, i) => ({ targetMidi: m, status: i === 0 ? 'active' : 'pending' })));
            setSimonStepIdx(0);
            simonStepIdxRef.current = 0;
            simonHoldRef.current = { midi: null, startedAt: 0 };
          } else {
            setSimonPhase('idle');
          }
        }
      );
    },
    [simonDifficulty, stopPlayback]
  );

  const startNewSimonGame = async () => {
    stopPlayback();
    const first = pickNextSimonNote([], simonDifficulty, voiceRange);
    const seq = [first];
    setSimonSequence(seq);
    setSimonReplaysLeft(SIMON_MAX_REPLAYS);
    setSimonNotesCompleted(0);
    setSimonTotalCorrect(0);
    setSimonTotalAttempted(0);
    if (!micActive) await startMic();
    playSimonSequence(seq, 'listening');
  };

  const replaySimonSequence = () => {
    if (simonReplaysLeft <= 0 || simonSequence.length === 0 || simonPhase === 'playing') return;
    setSimonReplaysLeft((r) => Math.max(0, r - 1));
    playSimonSequence(simonSequence, 'listening');
  };

  const advanceSimonRound = () => {
    const nextNote = pickNextSimonNote(simonSequence, simonDifficulty, voiceRange);
    const nextSeq = [...simonSequence, nextNote];
    setSimonSequence(nextSeq);
    setSimonReplaysLeft(SIMON_MAX_REPLAYS);
    playSimonSequence(nextSeq, 'listening');
  };

  const finishSimonRun = useCallback(
    async (
      completedLen: number,
      correctCount: number,
      attemptedCount: number,
      isPerfect: boolean
    ) => {
      const pct = isPerfect
        ? 100
        : attemptedCount > 0
        ? Math.round((correctCount / Math.max(attemptedCount, SIMON_MAX_NOTES)) * 100)
        : 0;
      const grade = scorePercentToGrade(pct);
      setSimonPhase(isPerfect ? 'perfect' : 'game_over');
      setSimonStatusText(
        isPerfect
          ? `PERFECT 10/10! You sang all 10 ${simonDifficulty === 'hard' ? 'atonal' : simonDifficulty} notes accurately!`
          : `Run finished at ${completedLen} / ${SIMON_MAX_NOTES} notes mastered (${pct}% · ${grade}).`
      );
      await recordResult({
        gameType: 'vocal',
        correct: isPerfect || completedLen >= 5,
        starsEarned: isPerfect ? 20 : Math.min(12, completedLen * 2),
        resultEntry: {
          gameSection: 'simon_sings',
          promptLabel: `Simon Sings™ (${simonDifficulty.toUpperCase()}): ${completedLen}/${SIMON_MAX_NOTES} notes`,
          scorePercent: pct,
          grade,
          voiceRange,
          direction: 'ascending',
          difficulty: simonDifficulty,
          sequenceLength: completedLen,
        },
      });
    },
    [simonDifficulty, voiceRange, recordResult]
  );

  // =========================================================================
  // Unified Microphone Pitch Grading Handler
  // =========================================================================
  useEffect(() => {
    onPitchReadingRef.current = (midiFloat: number, noteName: string, centsOff: number) => {
      const now = performance.now();

      // 1) Ear Training Part B grading
      if (earBActive && earBStepIdxRef.current < earBTargetMidis.length) {
        const idx = earBStepIdxRef.current;
        const target = earBTargetMidis[idx];
        if (isSungPitchCorrect(midiFloat, target, 0.7)) {
          if (earBHoldRef.current.midi !== target) {
            earBHoldRef.current = { midi: target, startedAt: now };
          } else if (now - earBHoldRef.current.startedAt >= 320) {
            earBHoldRef.current = { midi: null, startedAt: 0 };
            setEarBSteps((prev) => {
              const next = prev.map((st, i) => {
                if (i === idx) return { ...st, status: 'matched' as const, sungNote: noteName, centsOff };
                if (i === idx + 1) return { ...st, status: 'active' as const };
                return st;
              });
              if (idx + 1 >= earBTargetMidis.length) {
                window.setTimeout(() => void finalizeEarB(next), 120);
              }
              return next;
            });
            earBStepIdxRef.current = idx + 1;
            setEarBStepIdx(idx + 1);
          }
        }
        return;
      }

      // 2) Vocal Exercises (2-Octave Scales, Arpeggios, Chromatic)
      if (vocalActive && vocalStepIdxRef.current < vocalTargetMidis.length) {
        const idx = vocalStepIdxRef.current;
        const target = vocalTargetMidis[idx];
        if (isSungPitchCorrect(midiFloat, target, 0.68)) {
          if (vocalHoldRef.current.midi !== target) {
            vocalHoldRef.current = { midi: target, startedAt: now };
          } else if (now - vocalHoldRef.current.startedAt >= 260) {
            vocalHoldRef.current = { midi: null, startedAt: 0 };
            setVocalSteps((prev) => {
              const next = prev.map((st, i) => {
                if (i === idx) return { ...st, status: 'matched' as const, sungNote: noteName, centsOff };
                if (i === idx + 1) return { ...st, status: 'active' as const };
                return st;
              });
              if (idx + 1 >= vocalTargetMidis.length) {
                window.setTimeout(() => void finalizeVocal(next), 120);
              }
              return next;
            });
            vocalStepIdxRef.current = idx + 1;
            setVocalStepIdx(idx + 1);
          }
        }
        return;
      }

      // 3) Simon Sings™
      if (simonPhase === 'listening' && simonStepIdxRef.current < simonSequence.length) {
        const idx = simonStepIdxRef.current;
        const target = simonSequence[idx];
        if (isSungPitchCorrect(midiFloat, target, 0.72)) {
          if (simonHoldRef.current.midi !== target) {
            simonHoldRef.current = { midi: target, startedAt: now };
          } else if (now - simonHoldRef.current.startedAt >= 320) {
            simonHoldRef.current = { midi: null, startedAt: 0 };
            const nextCorrect = simonTotalCorrect + 1;
            const nextAttempted = simonTotalAttempted + 1;
            setSimonTotalCorrect(nextCorrect);
            setSimonTotalAttempted(nextAttempted);
            setSimonSteps((prev) =>
              prev.map((st, i) => {
                if (i === idx) return { ...st, status: 'matched' as const, sungNote: noteName, centsOff };
                if (i === idx + 1) return { ...st, status: 'active' as const };
                return st;
              })
            );
            const nextIdx = idx + 1;
            simonStepIdxRef.current = nextIdx;
            setSimonStepIdx(nextIdx);

            if (nextIdx >= simonSequence.length) {
              setSimonNotesCompleted(simonSequence.length);
              if (simonSequence.length >= SIMON_MAX_NOTES) {
                void finishSimonRun(SIMON_MAX_NOTES, nextCorrect, nextAttempted, true);
              } else {
                setSimonPhase('round_clear');
                setSimonStatusText(
                  `Great ear! You nailed all ${simonSequence.length} note${simonSequence.length === 1 ? '' : 's'}. Ready for note #${simonSequence.length + 1}?`
                );
              }
            }
          }
        }
      }
    };
  }, [
    earBActive,
    earBTargetMidis,
    finalizeEarB,
    vocalActive,
    vocalTargetMidis,
    finalizeVocal,
    simonPhase,
    simonSequence,
    simonTotalCorrect,
    simonTotalAttempted,
    finishSimonRun,
  ]);

  // Helper to manually mark current note as skipped/missed (useful if a singer hits a tough note)
  const skipEarBStep = () => {
    const idx = earBStepIdxRef.current;
    if (!earBActive || idx >= earBTargetMidis.length) return;
    setEarBSteps((prev) => {
      const next = prev.map((st, i) => {
        if (i === idx) return { ...st, status: 'missed' as const };
        if (i === idx + 1) return { ...st, status: 'active' as const };
        return st;
      });
      if (idx + 1 >= earBTargetMidis.length) {
        window.setTimeout(() => void finalizeEarB(next), 80);
      }
      return next;
    });
    earBStepIdxRef.current = idx + 1;
    setEarBStepIdx(idx + 1);
  };

  const skipVocalStep = () => {
    const idx = vocalStepIdxRef.current;
    if (!vocalActive || idx >= vocalTargetMidis.length) return;
    setVocalSteps((prev) => {
      const next = prev.map((st, i) => {
        if (i === idx) return { ...st, status: 'missed' as const };
        if (i === idx + 1) return { ...st, status: 'active' as const };
        return st;
      });
      if (idx + 1 >= vocalTargetMidis.length) {
        window.setTimeout(() => void finalizeVocal(next), 80);
      }
      return next;
    });
    vocalStepIdxRef.current = idx + 1;
    setVocalStepIdx(idx + 1);
  };

  const switchVoiceRange = (nextRange: VoiceRangeMode) => {
    stopPlayback();
    setVoiceRange(nextRange);
    loadNewEarA(earComboA, nextRange);
    loadNewEarB(earComboB, nextRange, earBDirection);
    setVocalActive(false);
    setVocalResult(null);
    setVocalSteps([]);
    setSimonPhase('idle');
    setSimonSequence([]);
    setSimonSteps([]);
  };

  // Interactive Keyboard Keys for Selected Voice Range
  const rangeConfig = VOICE_RANGES[voiceRange];
  const keyboardMidis = useMemo(() => {
    const arr: number[] = [];
    for (let m = rangeConfig.keyboardMinMidi; m <= rangeConfig.keyboardMaxMidi; m++) arr.push(m);
    return arr;
  }, [rangeConfig]);

  const whiteKeys = keyboardMidis.filter((m) => !isBlackKey(m));
  const earAccuracy =
    progress.earTrainingAttempts > 0
      ? Math.round((progress.earTrainingCorrect / progress.earTrainingAttempts) * 100)
      : 0;
  const recentResults = progress.recentResults || [];

  return (
    <div className="space-y-6">
      {/* Top Studio Progress & Shared Voice Range Selector */}
      <div className="bg-[#0E121A] border border-[#E8B954]/30 p-5 md:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#E8B954]">
              Ear Training &amp; Vocal Studio Games
            </p>
            <h2 className="font-display text-2xl md:text-3xl font-extrabold text-white mt-1">
              Lv.{progress.level} · {progress.levelTitle}
            </h2>
            <p className="text-xs text-[#B3A996] mt-1">
              {progress.stars} ★ earned · Best streak: {progress.bestStreak} · High scores post to the Studio Scoreboard &amp; share with your teacher after 3+ lessons together.
            </p>
          </div>

          {/* Voice Range Selector — adjusts ALL exercises & piano octaves */}
          <div className="bg-[#06080D] border border-white/15 p-3 shrink-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#F5E7C8] mb-2">
              Voice Range (Sets All Octaves)
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => switchVoiceRange('treble')}
                className={`px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                  voiceRange === 'treble'
                    ? 'bg-[#E8B954] text-[#06080D]'
                    : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
                }`}
              >
                Female / Youth Treble (C4–G5)
              </button>
              <button
                type="button"
                onClick={() => switchVoiceRange('changed')}
                className={`px-3 py-1.5 text-xs font-bold cursor-pointer transition-colors ${
                  voiceRange === 'changed'
                    ? 'bg-[#E8B954] text-[#06080D]'
                    : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
                }`}
              >
                Adult Male / Changed (C3–G4)
              </button>
            </div>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-2 border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={() => {
              setActiveTab('ear');
              setVocalActive(false);
            }}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              activeTab === 'ear'
                ? 'bg-[#E8B954] text-[#06080D]'
                : 'bg-[#06080D] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
            }`}
          >
            <Ear className="w-4 h-4" />
            Ear Training (Parts A, B &amp; C)
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('vocal');
              setEarBActive(false);
            }}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              activeTab === 'vocal'
                ? 'bg-[#E8B954] text-[#06080D]'
                : 'bg-[#06080D] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
            }`}
          >
            <Music2 className="w-4 h-4" />
            Vocal Exercises (Scales, Arps &amp; Chromatic)
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('simon');
              setEarBActive(false);
              setVocalActive(false);
            }}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              activeTab === 'simon'
                ? 'bg-[#E8B954] text-[#06080D]'
                : 'bg-[#06080D] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            &ldquo;Simon Sings&rdquo;™
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('scoreboard')}
            className={`px-4 py-2 text-sm font-bold inline-flex items-center gap-2 cursor-pointer ${
              activeTab === 'scoreboard'
                ? 'bg-[#E8B954] text-[#06080D]'
                : 'bg-[#06080D] border border-white/15 text-[#DCD3C2] hover:border-[#E8B954]/50'
            }`}
          >
            <Trophy className="w-4 h-4" />
            High Scores &amp; History
          </button>
        </div>

        {/* High Scores Overview Strip — Always Visible */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-1">
          <div className="bg-[#06080D] border border-white/10 p-3">
            <p className="text-[11px] uppercase tracking-wider text-[#B3A996]">Ear Part A High</p>
            <p className="font-mono text-2xl font-extrabold text-[#E8B954] tabular-nums">
              {progress.earPartAHighScore ?? 0}%
            </p>
          </div>
          <div className="bg-[#06080D] border border-white/10 p-3">
            <p className="text-[11px] uppercase tracking-wider text-[#B3A996]">Ear Part B High</p>
            <p className="font-mono text-2xl font-extrabold text-[#E8B954] tabular-nums">
              {progress.earPartBHighScore ?? 0}%
            </p>
          </div>
          <div className="bg-[#06080D] border border-white/10 p-3">
            <p className="text-[11px] uppercase tracking-wider text-[#B3A996]">Part C Sight-Sing</p>
            <p className="font-mono text-2xl font-extrabold text-[#E8B954] tabular-nums">
              {progress.earPartCHighScore ?? 0}%
            </p>
          </div>
          <div className="bg-[#06080D] border border-white/10 p-3">
            <p className="text-[11px] uppercase tracking-wider text-[#B3A996]">Vocal Exercises High</p>
            <p className="font-mono text-2xl font-extrabold text-[#F5E7C8] tabular-nums">
              {progress.vocalHighScore ?? 0}%
            </p>
          </div>
          <div className="bg-[#06080D] border border-white/10 p-3">
            <p className="text-[11px] uppercase tracking-wider text-[#B3A996]">Simon Sings™ Best</p>
            <p className="font-mono text-2xl font-extrabold text-[#F5E7C8] tabular-nums">
              {progress.simonSingsHighScore ?? 0}%{' '}
              <span className="text-xs font-normal text-[#B3A996]">
                ({progress.simonSingsBestLength ?? 0}/10)
              </span>
            </p>
          </div>
        </div>

        {saveNotice && (
          <div className="bg-[#121926] border border-[#E8B954]/30 px-4 py-2 text-xs text-[#F5E7C8] flex items-center gap-2">
            <Share2 className="w-3.5 h-3.5 text-[#E8B954] shrink-0" />
            <span>{saveNotice}</span>
          </div>
        )}
      </div>

      {/* Live Microphone Status Bar (shown when mic-graded tabs are open) */}
      {(activeTab === 'vocal' || activeTab === 'simon' || (activeTab === 'ear' && earPartTab === 'part_b')) && (
        <div className="bg-[#0E121A] border border-white/15 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => (micActive ? stopMic() : void startMic())}
              className={`px-3.5 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                micActive
                  ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300'
                  : 'bg-[#E8B954] text-[#06080D]'
              }`}
            >
              {micActive ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
              {micActive ? 'Microphone Listening (Stop)' : 'Enable Microphone'}
            </button>
            <div className="text-xs">
              <span className="text-[#B3A996]">Detected Pitch: </span>
              <span className="font-mono font-bold text-white">{livePitchText}</span>
              {liveMidiFloat !== null && (
                <span className="ml-2 font-mono text-[#E8B954]">
                  {liveCents >= 0 ? `+${liveCents}` : liveCents} cents
                </span>
              )}
            </div>
          </div>
          {micError && <p className="text-xs text-rose-400">{micError}</p>}
        </div>
      )}

      {/* ================================================================= */}
      {/* EAR TRAINING TAB (High Scores + Part A + Part B)                   */}
      {/* ================================================================= */}
      {activeTab === 'ear' && (
        <div className="bg-[#0E121A] border border-white/15 p-6 space-y-6">
          {/* Dedicated Ear Training High Scores Banner */}
          <div className="bg-[#06080D] border border-[#E8B954]/25 p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-xl font-extrabold text-white">Ear Training High Scores</h3>
              <p className="text-xs text-[#B3A996]">
                Overall Quiz Accuracy: <strong className="text-white">{earAccuracy}%</strong> ({progress.earTrainingCorrect}/{progress.earTrainingAttempts} intervals) ·
                Chords: <strong className="text-white">{progress.pianoIntervalCorrect}/{progress.pianoIntervalAttempts}</strong>
              </p>
            </div>
            <div className="flex gap-5 text-right font-mono">
              <div>
                <p className="text-[10px] uppercase text-[#B3A996]">Part A Best</p>
                <p className="text-lg font-extrabold text-[#E8B954]">{progress.earPartAHighScore ?? 0}%</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-[#B3A996]">Part B Best</p>
                <p className="text-lg font-extrabold text-[#E8B954]">{progress.earPartBHighScore ?? 0}%</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-[#B3A996]">Part C Best</p>
                <p className="text-lg font-extrabold text-[#E8B954]">{progress.earPartCHighScore ?? 0}%</p>
              </div>
            </div>
          </div>

          {/* Part A / Part B / Part C Toggle */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                setEarPartTab('part_a');
                setEarBActive(false);
              }}
              className={`px-4 py-2 text-sm font-bold cursor-pointer ${
                earPartTab === 'part_a'
                  ? 'bg-[#E8B954] text-[#06080D]'
                  : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
              }`}
            >
              Part A · Listen &amp; Identify (6-Option Dropdown)
            </button>
            <button
              type="button"
              onClick={() => setEarPartTab('part_b')}
              className={`px-4 py-2 text-sm font-bold cursor-pointer ${
                earPartTab === 'part_b'
                  ? 'bg-[#E8B954] text-[#06080D]'
                  : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
              }`}
            >
              Part B · Sing Back Prompt (Mic Graded)
            </button>
            <button
              type="button"
              onClick={() => {
                setEarPartTab('part_c');
                setEarBActive(false);
                stopMic();
              }}
              className={`px-4 py-2 text-sm font-bold cursor-pointer ${
                earPartTab === 'part_c'
                  ? 'bg-[#E8B954] text-[#06080D]'
                  : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
              }`}
            >
              Part C · Sight-Singing (16 Bars)
            </button>
          </div>

          {/* PART A */}
          {earPartTab === 'part_a' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#B3A996] mr-1">
                  Pitch Combination:
                </span>
                {(
                  [
                    { id: '2_pitch', label: '2 Pitches (Intervals)' },
                    { id: '3_pitch', label: '3 Pitches (Chords / Triads)' },
                    { id: '4_pitch', label: '4 Pitches (7th vs 9th Chords)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setEarComboA(item.id);
                      loadNewEarA(item.id, voiceRange);
                    }}
                    className={`px-3 py-1.5 text-xs font-bold cursor-pointer ${
                      earComboA === item.id
                        ? 'bg-[#F5E7C8] text-[#06080D]'
                        : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="bg-[#06080D] border border-white/15 p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-lg font-bold text-white">
                      {earQ.comboType === '2_pitch'
                        ? 'Identify the 2-Pitch Interval'
                        : earQ.comboType === '3_pitch'
                        ? 'Identify the 3-Pitch Chord Type'
                        : 'Identify the 4-Pitch Chord (7th or 9th)'}
                    </h4>
                    <p className="text-xs text-[#B3A996] mt-0.5">
                      Voice Range: <strong className="text-[#F5E7C8]">{rangeConfig.shortLabel}</strong> · Session Score: {earASessionCorrect}/{earASessionTotal}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => playEarQAudio('block')}
                      className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F7D986]"
                    >
                      <Volume2 className="w-4 h-4" />
                      Play Together
                    </button>
                    <button
                      type="button"
                      onClick={() => playEarQAudio('broken')}
                      className="bg-[#0E121A] border border-white/20 px-4 py-2 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E8B954]"
                    >
                      <Play className="w-4 h-4" />
                      Play One-by-One
                    </button>
                  </div>
                </div>

                {/* 6-Option Dropdown */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                  <div className="md:col-span-7">
                    <label
                      htmlFor="ear-part-a-select"
                      className="block text-xs font-bold text-[#DCD3C2] mb-1.5"
                    >
                      Choose your answer (6 options)
                    </label>
                    <select
                      id="ear-part-a-select"
                      value={selectedOptionId}
                      onChange={(e) => setSelectedOptionId(e.target.value)}
                      disabled={Boolean(earAResult)}
                      className="w-full border border-white/25 bg-[#0E121A] px-3 py-2.5 text-sm text-white"
                    >
                      <option value="">-- Select an answer --</option>
                      {earQ.options.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-5 flex gap-2">
                    <button
                      type="button"
                      disabled={!selectedOptionId || Boolean(earAResult)}
                      onClick={() => void submitEarAAnswer()}
                      className="flex-1 bg-[#E8B954] px-4 py-2.5 text-sm font-extrabold text-[#06080D] disabled:opacity-40 cursor-pointer"
                    >
                      Check Answer
                    </button>
                    <button
                      type="button"
                      onClick={() => loadNewEarA()}
                      className="bg-[#0E121A] border border-white/20 px-4 py-2.5 text-sm font-bold text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E8B954]"
                    >
                      <RefreshCw className="w-4 h-4" />
                      Next
                    </button>
                  </div>
                </div>

                {earAResult && (
                  <div
                    className={`border p-4 flex flex-wrap items-center justify-between gap-3 ${
                      earAResult.correct
                        ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                        : 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-sm">
                      {earAResult.correct ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-5 h-5 text-rose-400 shrink-0" />
                      )}
                      <span>
                        <strong>{earAResult.grade}</strong> · {earAResult.message}{' '}
                        <span className="font-mono text-xs opacity-80">
                          ({earQ.midis.map((m) => midiToNoteName(m)).join(' – ')})
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => playEarQAudio('broken')}
                      className="text-xs font-bold underline cursor-pointer"
                    >
                      Replay Answer
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PART B */}
          {earPartTab === 'part_b' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: '2_pitch', label: '2-Note Interval' },
                      { id: '3_pitch', label: '3-Note Chord' },
                      { id: '4_pitch', label: '4-Note 7th/9th Chord' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setEarComboB(item.id);
                        loadNewEarB(item.id, voiceRange, earBDirection);
                      }}
                      className={`px-3 py-1.5 text-xs font-bold cursor-pointer ${
                        earComboB === item.id
                          ? 'bg-[#F5E7C8] text-[#06080D]'
                          : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {/* Standard Ascending vs Harder Descending */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEarBDirection('ascending');
                      loadNewEarB(earComboB, voiceRange, 'ascending');
                    }}
                    className={`px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                      earBDirection === 'ascending'
                        ? 'bg-[#E8B954] text-[#06080D]'
                        : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    Standard · Ascending (from 1)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEarBDirection('descending');
                      loadNewEarB(earComboB, voiceRange, 'descending');
                    }}
                    className={`px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                      earBDirection === 'descending'
                        ? 'bg-[#E8B954] text-[#06080D]'
                        : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
                    }`}
                  >
                    <ArrowDownRight className="w-3.5 h-3.5" />
                    Harder · Descending (from Top Note)
                  </button>
                </div>
              </div>

              <div className="bg-[#06080D] border border-white/15 p-6 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-[#E8B954]">
                      Sing This Prompt
                    </p>
                    <h4 className="font-display text-2xl font-extrabold text-white mt-1">
                      {earBQ.answer.label}
                    </h4>
                    <p className="text-sm text-[#DCD3C2] mt-1">
                      {earBDirection === 'ascending' ? (
                        <>
                          Given starting note is <strong className="text-[#E8B954]">1 (Tonic · {midiToNoteName(earBTargetMidis[0])})</strong>. Sing <strong>up</strong> through all {earBTargetMidis.length} notes.
                        </>
                      ) : (
                        <>
                          Given note is the <strong className="text-[#E8B954]">{earBQ.answer.topDegreeLabel} ({midiToNoteName(earBTargetMidis[0])})</strong>. Sing <strong>down</strong> to the 1 (tonic · {midiToNoteName(earBTargetMidis[earBTargetMidis.length - 1])}).
                        </>
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        playPianoNote(earBTargetMidis[0], 1.5, 0, 0.36);
                        setActiveKeyboardMidi(earBTargetMidis[0]);
                        window.setTimeout(() => setActiveKeyboardMidi(null), 1100);
                      }}
                      className="bg-[#0E121A] border border-white/20 px-4 py-2 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E8B954]"
                    >
                      <Volume2 className="w-4 h-4" />
                      Play Given Note ({midiToNoteName(earBTargetMidis[0])})
                    </button>
                    <button
                      type="button"
                      onClick={() => void startEarBSinging()}
                      className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F7D986]"
                    >
                      <Mic className="w-4 h-4" />
                      {earBActive ? 'Restart Singing' : 'Start & Grade with Mic'}
                    </button>
                    <button
                      type="button"
                      onClick={() => loadNewEarB()}
                      className="bg-[#0E121A] border border-white/20 px-3 py-2 text-xs font-bold text-white cursor-pointer hover:border-[#E8B954]"
                    >
                      New Prompt
                    </button>
                  </div>
                </div>

                {/* Note-by-note progress chips */}
                <div className="flex flex-wrap gap-2">
                  {(earBSteps.length > 0
                    ? earBSteps
                    : earBTargetMidis.map((m) => ({ targetMidi: m, status: 'pending' as const }))
                  ).map((st, idx) => (
                    <div
                      key={`${st.targetMidi}-${idx}`}
                      className={`px-3 py-2 border text-xs font-mono min-w-[74px] text-center ${
                        st.status === 'matched'
                          ? 'bg-emerald-950/60 border-emerald-400 text-emerald-200'
                          : st.status === 'missed'
                          ? 'bg-rose-950/60 border-rose-400 text-rose-200'
                          : st.status === 'active'
                          ? 'bg-[#E8B954]/20 border-[#E8B954] text-[#F5E7C8]'
                          : 'bg-[#0E121A] border-white/15 text-[#B3A996]'
                      }`}
                    >
                      <div className="text-[10px] opacity-75">Note {idx + 1}</div>
                      <div className="font-bold">
                        {st.status === 'matched' || st.status === 'missed' || idx === 0
                          ? midiToNoteName(st.targetMidi)
                          : '?'}
                      </div>
                    </div>
                  ))}
                </div>

                {earBActive && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#F5E7C8]">
                    <span>
                      Sing Note {Math.min(earBStepIdx + 1, earBTargetMidis.length)} of {earBTargetMidis.length} steadily into your microphone.
                    </span>
                    <button
                      type="button"
                      onClick={skipEarBStep}
                      className="text-xs text-[#B3A996] underline cursor-pointer hover:text-white"
                    >
                      Skip Note
                    </button>
                  </div>
                )}

                {earBResult && (
                  <div className="bg-[#0E121A] border border-[#E8B954]/40 p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <Award className="w-6 h-6 text-[#E8B954]" />
                      <div>
                        <p className="font-bold text-white">
                          Accuracy: {earBResult.scorePercent}% · Grade: {earBResult.grade}
                        </p>
                        <p className="text-xs text-[#B3A996]">
                          Matched {earBResult.matched} of {earBResult.total} pitches ({earBTargetMidis.map((m) => midiToNoteName(m)).join(' → ')}).
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        stopPlayback();
                        playbackCancelRef.current = playPianoSequenceWithHighlight(
                          earBTargetMidis,
                          0.55,
                          0.85,
                          (_i, m) => setActiveKeyboardMidi(m),
                          () => setActiveKeyboardMidi(null)
                        );
                      }}
                      className="text-xs font-bold text-[#E8B954] underline cursor-pointer"
                    >
                      Hear Correct Solution
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PART C — 16-Bar Sight-Singing */}
          {earPartTab === 'part_c' && (
            <SightSingingPartC
              voiceRange={voiceRange}
              highScore={progress.earPartCHighScore ?? 0}
              onRecordScore={recordResult}
            />
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* VOCAL EXERCISES TAB (High Scores + Scales, Arps, Chromatic)        */}
      {/* ================================================================= */}
      {activeTab === 'vocal' && (
        <div className="bg-[#0E121A] border border-white/15 p-6 space-y-6">
          {/* Dedicated Vocal Studio Games High Scores Banner */}
          <div className="bg-[#06080D] border border-[#E8B954]/25 p-4 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-xl font-extrabold text-white">Vocal Studio Games High Scores</h3>
              <p className="text-xs text-[#B3A996]">
                Scales &amp; Chromatics Completed: <strong className="text-white">{progress.scalesCompleted}</strong> ·
                Arpeggios Completed: <strong className="text-white">{progress.arpeggiosCompleted}</strong> ·
                Vocal Pitch Matches: <strong className="text-white">{progress.vocalPitchMatches}</strong>
              </p>
            </div>
            <div className="flex gap-5 text-right font-mono">
              <div>
                <p className="text-[10px] uppercase text-[#B3A996]">Vocal Best</p>
                <p className="text-lg font-extrabold text-[#E8B954]">{progress.vocalHighScore ?? 0}%</p>
              </div>
              <div>
                <p className="text-[10px] uppercase text-[#B3A996]">Simon Sings™</p>
                <p className="text-lg font-extrabold text-[#E8B954]">{progress.simonSingsHighScore ?? 0}%</p>
              </div>
            </div>
          </div>

          {/* Exercise Selector + Direction Toggle */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            <div className="md:col-span-3">
              <label className="block text-xs font-bold text-[#DCD3C2] mb-1">Exercise Type</label>
              <select
                value={vocalKind}
                onChange={(e) => {
                  setVocalKind(e.target.value as VocalExerciseKind);
                  setVocalActive(false);
                  setVocalResult(null);
                  setVocalSteps([]);
                }}
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
              >
                <option value="scale">2-Octave Scale (15 Notes)</option>
                <option value="arpeggio">Arpeggio (2 Octaves)</option>
                <option value="chromatic">Full Chromatic Scale (13 Notes)</option>
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block text-xs font-bold text-[#DCD3C2] mb-1">Key (All 12 Keys)</label>
              <select
                value={selectedKeyId}
                onChange={(e) => {
                  setSelectedKeyId(e.target.value);
                  setVocalActive(false);
                  setVocalResult(null);
                  setVocalSteps([]);
                }}
                className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
              >
                {ALL_TWELVE_KEYS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </div>

            {vocalKind === 'scale' && (
              <div className="md:col-span-3">
                <label className="block text-xs font-bold text-[#DCD3C2] mb-1">Scale Quality</label>
                <select
                  value={scaleQuality}
                  onChange={(e) => {
                    setScaleQuality(e.target.value as ScaleQuality);
                    setVocalActive(false);
                    setVocalResult(null);
                    setVocalSteps([]);
                  }}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                >
                  <option value="major">Major</option>
                  <option value="natural_minor">Natural Minor</option>
                  <option value="harmonic_minor">Harmonic Minor</option>
                  <option value="melodic_minor">Melodic Minor</option>
                </select>
              </div>
            )}

            {vocalKind === 'arpeggio' && (
              <div className="md:col-span-3">
                <label className="block text-xs font-bold text-[#DCD3C2] mb-1">Arpeggio Quality</label>
                <select
                  value={arpeggioQuality}
                  onChange={(e) => {
                    setArpeggioQuality(e.target.value as ArpeggioQuality);
                    setVocalActive(false);
                    setVocalResult(null);
                    setVocalSteps([]);
                  }}
                  className="w-full border border-white/20 bg-[#06080D] px-3 py-2 text-sm text-white"
                >
                  <option value="major">Major Arpeggio</option>
                  <option value="minor">Minor Arpeggio</option>
                </select>
              </div>
            )}

            <div className={vocalKind === 'chromatic' ? 'md:col-span-6' : 'md:col-span-3'}>
              <label className="block text-xs font-bold text-[#DCD3C2] mb-1">Direction Level</label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setVocalDirection('ascending');
                    setVocalActive(false);
                    setVocalResult(null);
                    setVocalSteps([]);
                  }}
                  className={`flex-1 py-2 text-xs font-bold cursor-pointer ${
                    vocalDirection === 'ascending'
                      ? 'bg-[#E8B954] text-[#06080D]'
                      : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
                  }`}
                >
                  Ascending
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setVocalDirection('descending');
                    setVocalActive(false);
                    setVocalResult(null);
                    setVocalSteps([]);
                  }}
                  className={`flex-1 py-2 text-xs font-bold cursor-pointer ${
                    vocalDirection === 'descending'
                      ? 'bg-[#E8B954] text-[#06080D]'
                      : 'bg-[#06080D] border border-white/15 text-[#DCD3C2]'
                  }`}
                >
                  Descending (Harder)
                </button>
              </div>
            </div>
          </div>

          <div className="bg-[#06080D] border border-white/15 p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h4 className="font-display text-2xl font-extrabold text-white">{vocalExerciseLabel}</h4>
                <p className="text-sm text-[#DCD3C2] mt-1">
                  {vocalDirection === 'ascending' ? (
                    <>
                      Starting pitch: <strong className="text-[#E8B954]">{midiToNoteName(vocalTargetMidis[0])}</strong> (ascending to{' '}
                      <strong>{midiToNoteName(vocalTargetMidis[vocalTargetMidis.length - 1])}</strong>).
                    </>
                  ) : (
                    <>
                      Harder Descending Mode — Top starting pitch:{' '}
                      <strong className="text-[#E8B954]">{midiToNoteName(vocalTargetMidis[0])}</strong> (sing down to{' '}
                      <strong>{midiToNoteName(vocalTargetMidis[vocalTargetMidis.length - 1])}</strong>).
                    </>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playPianoNote(vocalTargetMidis[0], 1.5, 0, 0.36);
                    setActiveKeyboardMidi(vocalTargetMidis[0]);
                    window.setTimeout(() => setActiveKeyboardMidi(null), 1000);
                  }}
                  className="bg-[#0E121A] border border-white/20 px-4 py-2 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E8B954]"
                >
                  <Volume2 className="w-4 h-4" />
                  Starting Note ({midiToNoteName(vocalTargetMidis[0])})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopPlayback();
                    playbackCancelRef.current = playPianoSequenceWithHighlight(
                      vocalTargetMidis,
                      0.38,
                      0.52,
                      (_i, m) => setActiveKeyboardMidi(m),
                      () => setActiveKeyboardMidi(null)
                    );
                  }}
                  className="bg-[#0E121A] border border-white/20 px-4 py-2 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E8B954]"
                >
                  <Play className="w-4 h-4" />
                  Hear Pattern
                </button>
                <button
                  type="button"
                  onClick={() => void startVocalExercise()}
                  className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F7D986]"
                >
                  <Mic className="w-4 h-4" />
                  {vocalActive ? 'Restart Exercise' : 'Start & Grade with Mic'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {(vocalSteps.length > 0
                ? vocalSteps
                : vocalTargetMidis.map((m) => ({ targetMidi: m, status: 'pending' as const }))
              ).map((st, idx) => (
                <div
                  key={`${st.targetMidi}-${idx}`}
                  className={`px-2.5 py-2 border text-xs font-mono min-w-[54px] text-center ${
                    st.status === 'matched'
                      ? 'bg-emerald-950/60 border-emerald-400 text-emerald-200'
                      : st.status === 'missed'
                      ? 'bg-rose-950/60 border-rose-400 text-rose-200'
                      : st.status === 'active'
                      ? 'bg-[#E8B954]/20 border-[#E8B954] text-[#F5E7C8]'
                      : 'bg-[#0E121A] border-white/15 text-[#B3A996]'
                  }`}
                >
                  {midiToNoteName(st.targetMidi)}
                </div>
              ))}
            </div>

            {vocalActive && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#F5E7C8]">
                <span>
                  Target #{Math.min(vocalStepIdx + 1, vocalTargetMidis.length)} of {vocalTargetMidis.length}:{' '}
                  <strong className="font-mono text-[#E8B954]">
                    {vocalTargetMidis[vocalStepIdx] ? midiToNoteName(vocalTargetMidis[vocalStepIdx]) : ''}
                  </strong>
                </span>
                <div className="flex gap-4">
                  <button
                    type="button"
                    onClick={skipVocalStep}
                    className="text-[#B3A996] underline cursor-pointer hover:text-white"
                  >
                    Skip Note
                  </button>
                  <button
                    type="button"
                    onClick={() => void finalizeVocal(vocalSteps)}
                    className="text-[#E8B954] font-bold underline cursor-pointer"
                  >
                    Finish &amp; Grade Now
                  </button>
                </div>
              </div>
            )}

            {vocalResult && (
              <div className="bg-[#0E121A] border border-[#E8B954]/40 p-4 flex items-center gap-3">
                <Award className="w-6 h-6 text-[#E8B954]" />
                <div>
                  <p className="font-bold text-white">
                    Exercise Score: {vocalResult.scorePercent}% · Grade: {vocalResult.grade}
                  </p>
                  <p className="text-xs text-[#B3A996]">
                    You accurately matched {vocalResult.matched} of {vocalResult.total} pitches in {vocalExerciseLabel}.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* "SIMON SINGS"™ — Original Memory & Intonation Game (Max 10 Notes)  */}
      {/* ================================================================= */}
      {activeTab === 'simon' && (
        <div className="bg-[#0E121A] border border-[#E8B954]/35 p-6 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#E8B954]">
                Hardest Studio Challenge
              </p>
              <h3 className="font-display text-3xl font-extrabold text-white mt-0.5">
                &ldquo;Simon Sings&rdquo;™
              </h3>
              <p className="text-xs text-[#B3A996] mt-1 max-w-2xl">
                Hear a melody one note longer each round (1 up to 10 notes). Sing the entire sequence back accurately from memory! You may replay each round&rsquo;s melody up to <strong className="text-white">5 times</strong> before singing.
              </p>
            </div>
            <div className="bg-[#06080D] border border-white/15 px-4 py-3 text-right font-mono shrink-0">
              <p className="text-[10px] uppercase text-[#B3A996]">Best Score</p>
              <p className="text-xl font-extrabold text-[#E8B954]">
                {progress.simonSingsHighScore ?? 0}% ({progress.simonSingsBestLength ?? 0}/10)
              </p>
            </div>
          </div>

          {/* Difficulty Selector */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {(
              [
                {
                  id: 'easy',
                  title: 'Easy · Major Scale',
                  desc: 'Simple steps & consonances within a major scale.',
                },
                {
                  id: 'medium',
                  title: 'Medium · Wider Intervals',
                  desc: 'Broader diatonic, minor, and chromatic leaps.',
                },
                {
                  id: 'hard',
                  title: 'Hard · Atonal Leaps',
                  desc: 'Tritones, 7ths, 9ths, and 11ths forming atonal melodies.',
                },
              ] as const
            ).map((d) => (
              <button
                key={d.id}
                type="button"
                disabled={simonPhase === 'playing' || simonPhase === 'listening'}
                onClick={() => setSimonDifficulty(d.id)}
                className={`text-left p-4 border cursor-pointer disabled:opacity-60 ${
                  simonDifficulty === d.id
                    ? 'bg-[#E8B954]/15 border-[#E8B954] text-white'
                    : 'bg-[#06080D] border-white/15 text-[#DCD3C2] hover:border-white/35'
                }`}
              >
                <p className="text-sm font-bold">{d.title}</p>
                <p className="text-xs text-[#B3A996] mt-1">{d.desc}</p>
              </button>
            ))}
          </div>

          {/* Simon Controls */}
          <div className="bg-[#06080D] border border-white/15 p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void startNewSimonGame()}
                  className="bg-[#E8B954] px-5 py-2.5 text-sm font-extrabold text-[#06080D] inline-flex items-center gap-2 cursor-pointer hover:bg-[#F7D986]"
                >
                  <Sparkles className="w-4 h-4" />
                  {simonSequence.length > 0 ? 'Restart Game' : 'Start "Simon Sings"™'}
                </button>
                <button
                  type="button"
                  disabled={
                    simonSequence.length === 0 ||
                    simonReplaysLeft <= 0 ||
                    simonPhase === 'playing' ||
                    simonPhase === 'game_over' ||
                    simonPhase === 'perfect'
                  }
                  onClick={replaySimonSequence}
                  className="bg-[#0E121A] border border-white/25 px-4 py-2.5 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Volume2 className="w-4 h-4" />
                  Replay Sample ({simonReplaysLeft}/{SIMON_MAX_REPLAYS} left)
                </button>
                {simonPhase === 'round_clear' && (
                  <button
                    type="button"
                    onClick={advanceSimonRound}
                    className="bg-emerald-500 px-5 py-2.5 text-sm font-extrabold text-[#06080D] cursor-pointer hover:bg-emerald-400"
                  >
                    Next Round ({simonSequence.length + 1} Notes) →
                  </button>
                )}
              </div>

              <div className="text-right text-xs font-mono">
                <div className="text-[#E8B954] font-bold">
                  Round Length: {simonSequence.length} / {SIMON_MAX_NOTES}
                </div>
                <div className="text-[#B3A996]">Notes Mastered: {simonNotesCompleted}</div>
              </div>
            </div>

            {simonStatusText && (
              <p className="text-sm font-medium text-[#F5E7C8]">{simonStatusText}</p>
            )}

            {/* Progress Slots */}
            {simonSequence.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {simonSequence.map((midi, idx) => {
                  const st = simonSteps[idx];
                  const revealNote =
                    simonPhase === 'round_clear' ||
                    simonPhase === 'game_over' ||
                    simonPhase === 'perfect' ||
                    st?.status === 'matched';
                  return (
                    <div
                      key={`${idx}-${midi}`}
                      className={`px-3 py-2 border text-xs font-mono min-w-[68px] text-center ${
                        st?.status === 'matched'
                          ? 'bg-emerald-950/60 border-emerald-400 text-emerald-200'
                          : st?.status === 'active'
                          ? 'bg-[#E8B954]/20 border-[#E8B954] text-white'
                          : 'bg-[#0E121A] border-white/15 text-[#B3A996]'
                      }`}
                    >
                      <div className="text-[10px] opacity-75">#{idx + 1}</div>
                      <div className="font-bold">{revealNote ? midiToNoteName(midi) : '♪'}</div>
                      {revealNote && idx > 0 && (
                        <div className="text-[10px] text-[#E8B954]">
                          {getIntervalDescription(simonSequence[idx - 1], midi)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {simonPhase === 'listening' && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B3A996]">
                <span>
                  Waiting for note #{Math.min(simonStepIdx + 1, simonSequence.length)} of {simonSequence.length}...
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void finishSimonRun(simonNotesCompleted, simonTotalCorrect, simonTotalAttempted + 1, false)
                  }
                  className="text-rose-300 underline cursor-pointer"
                >
                  End Run &amp; Save Score
                </button>
              </div>
            )}

            {simonPhase === 'perfect' && (
              <div className="bg-emerald-950/50 border border-emerald-400 p-4 flex items-center gap-3">
                <Trophy className="w-7 h-7 text-[#E8B954]" />
                <div>
                  <p className="font-display text-xl font-extrabold text-white">
                    PERFECT SCORE — 10/10 Notes!
                  </p>
                  <p className="text-xs text-emerald-200">
                    Your result has been posted to the Studio Scoreboard, Student Portal, and shared with your teacher (if you have 3+ lessons together).
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* SCOREBOARD & RECENT HISTORY TAB                                    */}
      {/* ================================================================= */}
      {activeTab === 'scoreboard' && (
        <div className="space-y-6">
          <div className="bg-[#0E121A] border border-white/15 p-6">
            <h3 className="font-display text-2xl font-extrabold text-white mb-1">
              Studio High Scores Leaderboard
            </h3>
            <p className="text-xs text-[#B3A996] mb-4">
              Privacy-friendly student initials displaying top stars and high scores across Ear Training, Vocal Exercises, and &ldquo;Simon Sings&rdquo;™.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/15 text-[#B3A996]">
                    <th className="py-2 pr-3">#</th>
                    <th className="py-2 pr-3">Singer</th>
                    <th className="py-2 pr-3 text-right">Stars</th>
                    <th className="py-2 pr-3 text-right">Ear A</th>
                    <th className="py-2 pr-3 text-right">Ear B</th>
                    <th className="py-2 pr-3 text-right">Ear C</th>
                    <th className="py-2 pr-3 text-right">Vocal</th>
                    <th className="py-2 text-right">Simon Sings™</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {(leaderboard.length > 0 ? leaderboard : [progress]).map((row, idx) => (
                    <tr
                      key={row.userId}
                      className={row.userId === progress.userId ? 'bg-[#E8B954]/10' : ''}
                    >
                      <td className="py-2.5 pr-3 font-mono text-[#B3A996]">{idx + 1}</td>
                      <td className="py-2.5 pr-3 font-bold text-white">
                        {row.displayName}
                        <span className="ml-2 font-normal text-[#B3A996]">Lv.{row.level}</span>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono font-bold text-[#E8B954]">
                        {row.stars} ★
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-[#DCD3C2]">
                        {row.earPartAHighScore ?? 0}%
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-[#DCD3C2]">
                        {row.earPartBHighScore ?? 0}%
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-[#DCD3C2]">
                        {row.earPartCHighScore ?? 0}%
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono text-[#DCD3C2]">
                        {row.vocalHighScore ?? 0}%
                      </td>
                      <td className="py-2.5 text-right font-mono text-[#F5E7C8]">
                        {row.simonSingsHighScore ?? 0}% ({row.simonSingsBestLength ?? 0}/10)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-[#0E121A] border border-white/15 p-6">
            <h3 className="font-display text-xl font-extrabold text-white mb-1">
              Your Recent Graded Attempts
            </h3>
            <p className="text-xs text-[#B3A996] mb-4">
              Every completed prompt posts here and automatically shares with the last teacher you completed 3 or more lessons with.
            </p>
            {recentResults.length === 0 ? (
              <p className="text-sm text-[#B3A996]">
                Complete an Ear Training prompt, Vocal Exercise, or &ldquo;Simon Sings&rdquo;™ round to record your first graded score.
              </p>
            ) : (
              <div className="space-y-2">
                {recentResults.map((res) => (
                  <div
                    key={res.id}
                    className="bg-[#06080D] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-bold text-[#E8B954] mr-2">
                        {formatSectionLabel(res.gameSection)}
                      </span>
                      <span className="text-white font-medium">{res.promptLabel}</span>
                      <span className="text-[#B3A996] ml-2">
                        · {res.voiceRange === 'changed' ? 'Changed (C3–G4)' : 'Treble (C4–G5)'} · {res.direction}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono">
                      <span className="font-bold text-white">
                        {res.scorePercent}% ({res.grade})
                      </span>
                      {res.sharedWithTeacherName && (
                        <span className="text-emerald-300">
                          Shared w/ {res.sharedWithTeacherName}
                        </span>
                      )}
                      <span className="text-[#B3A996]">
                        {new Date(res.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Interactive Acoustic Grand Piano Reference Bar (Matched to Voice Range) */}
      <div className="bg-[#0E121A] border border-white/15 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-white">
              Reference Studio Keyboard · {rangeConfig.label} ({rangeConfig.shortLabel})
            </h4>
            <p className="text-xs text-[#B3A996]">
              Tap any key to hear a warm grand piano reference tone in your selected octave.
            </p>
          </div>
          {activeKeyboardMidi !== null && (
            <span className="font-mono text-xs font-bold text-[#E8B954]">
              Playing: {midiToNoteName(activeKeyboardMidi)}
            </span>
          )}
        </div>
        <div className="overflow-x-auto pb-1">
          <div className="flex gap-1 min-w-max">
            {whiteKeys.map((midi) => {
              const isLit = activeKeyboardMidi === midi;
              const sharpMidi = midi + 1;
              const hasSharp = sharpMidi <= rangeConfig.keyboardMaxMidi && isBlackKey(sharpMidi);
              return (
                <div key={midi} className="relative flex">
                  <button
                    type="button"
                    onClick={() => {
                      playPianoNote(midi, 1.1, 0, 0.34);
                      setActiveKeyboardMidi(midi);
                      window.setTimeout(() => setActiveKeyboardMidi(null), 500);
                    }}
                    className={`w-10 h-24 border border-black/40 flex flex-col justify-end items-center pb-1.5 text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                      isLit ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#F8F5EE] text-[#1A1D24] hover:bg-[#F5E7C8]'
                    }`}
                  >
                    {midiToNoteName(midi)}
                  </button>
                  {hasSharp && (
                    <button
                      type="button"
                      onClick={() => {
                        playPianoNote(sharpMidi, 1.1, 0, 0.34);
                        setActiveKeyboardMidi(sharpMidi);
                        window.setTimeout(() => setActiveKeyboardMidi(null), 500);
                      }}
                      title={midiToNoteName(sharpMidi)}
                      className={`w-6 h-14 -mx-3 z-10 border border-black flex flex-col justify-end items-center pb-1 text-[8px] font-mono cursor-pointer transition-colors ${
                        activeKeyboardMidi === sharpMidi
                          ? 'bg-[#E8B954] text-[#06080D]'
                          : 'bg-[#11151E] text-[#F5E7C8] hover:bg-[#2A3040]'
                      }`}
                    >
                      ♯
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
