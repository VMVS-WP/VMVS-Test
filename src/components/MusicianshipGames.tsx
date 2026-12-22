import { useEffect, useRef, useState } from 'react';
import { Award, CheckCircle2, Mic, MicOff, Play, RotateCcw, Star, Volume2, XCircle } from 'lucide-react';
import type { GameProgress } from '../types.ts';
import { safeFetchJson } from '../utils/apiClient.ts';
import { isFirebaseSessionToken } from '../utils/firebaseAuthService.ts';
import {
  detectVocalPitch,
  midiToNoteName,
  playPianoNote,
  playPianoSequence,
  type PitchReading,
} from '../utils/pianoAudio.ts';
import { PianoKeyboard } from './PianoKeyboard.tsx';

interface IntervalDef {
  semitones: number;
  name: string;
  tier: 'beginner' | 'intermediate' | 'conservatory';
}

const INTERVALS: IntervalDef[] = [
  { semitones: 1, name: 'Minor 2nd', tier: 'conservatory' },
  { semitones: 2, name: 'Major 2nd', tier: 'beginner' },
  { semitones: 3, name: 'Minor 3rd', tier: 'intermediate' },
  { semitones: 4, name: 'Major 3rd', tier: 'beginner' },
  { semitones: 5, name: 'Perfect 4th', tier: 'beginner' },
  { semitones: 6, name: 'Tritone', tier: 'conservatory' },
  { semitones: 7, name: 'Perfect 5th', tier: 'beginner' },
  { semitones: 8, name: 'Minor 6th', tier: 'intermediate' },
  { semitones: 9, name: 'Major 6th', tier: 'intermediate' },
  { semitones: 10, name: 'Minor 7th', tier: 'conservatory' },
  { semitones: 11, name: 'Major 7th', tier: 'conservatory' },
  { semitones: 12, name: 'Octave', tier: 'beginner' },
];

interface VocalPattern {
  id: string;
  title: string;
  kind: 'interval' | 'scale' | 'arpeggio';
  offsets: number[];
  hint: string;
}

const VOCAL_PATTERNS: VocalPattern[] = [
  { id: 'p5', title: 'Perfect 5th Interval (1 - 5)', kind: 'interval', offsets: [0, 7], hint: 'Hear root, sing Do → Sol' },
  { id: 'm3', title: 'Major 3rd Interval (1 - 3)', kind: 'interval', offsets: [0, 4], hint: 'Hear root, sing Do → Mi' },
  { id: 'maj_arp', title: 'Major Arpeggio (1 - 3 - 5 - 8 - 5 - 3 - 1)', kind: 'arpeggio', offsets: [0, 4, 7, 12, 7, 4, 0], hint: 'Buoyant Bel Canto triad' },
  { id: 'min_arp', title: 'Minor Arpeggio (1 - b3 - 5 - 8)', kind: 'arpeggio', offsets: [0, 3, 7, 12], hint: 'Warm minor triad ascent' },
  { id: 'maj_scale', title: '5-Note Major Scale (1 - 2 - 3 - 4 - 5)', kind: 'scale', offsets: [0, 2, 4, 5, 7], hint: 'Smooth legato breath line' },
  { id: 'full_scale', title: 'Full Octave Major Scale', kind: 'scale', offsets: [0, 2, 4, 5, 7, 9, 11, 12], hint: 'Complete octave vocalise' },
];

interface MusicianshipGamesProps {
  token: string;
  progress: GameProgress;
  leaderboard: GameProgress[];
  onProgressUpdated: (progress: GameProgress, leaderboard: GameProgress[]) => void;
}

export function MusicianshipGames({
  token,
  progress,
  leaderboard,
  onProgressUpdated,
}: MusicianshipGamesProps) {
  const [activeGame, setActiveGame] = useState<'ear' | 'piano' | 'vocal'>('ear');

  const recordAttempt = async (payload: {
    gameType: 'ear' | 'piano' | 'vocal';
    correct: boolean;
    starsEarned: number;
    completedPattern?: 'scale' | 'arpeggio';
  }) => {
    if (isFirebaseSessionToken(token)) return;
    try {
      const data = await safeFetchJson<{ progress: GameProgress; leaderboard: GameProgress[] }>(
        '/api/games/record',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
        }
      );
      onProgressUpdated(data.progress, data.leaderboard);
    } catch {
      // Keep playing locally
    }
  };

  // --- GAME 1: Ear Training Quiz ---
  const [tier, setTier] = useState<'beginner' | 'intermediate' | 'conservatory'>('beginner');
  const [earQuestion, setEarQuestion] = useState<{
    rootMidi: number;
    targetMidi: number;
    interval: IntervalDef;
    answered: IntervalDef | null;
    isCorrect: boolean | null;
  }>(() => {
    const pool = INTERVALS.filter((i) => i.tier === 'beginner');
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const root = 60 + Math.floor(Math.random() * 7);
    return { rootMidi: root, targetMidi: root + chosen.semitones, interval: chosen, answered: null, isCorrect: null };
  });

  const poolForTier = (t: 'beginner' | 'intermediate' | 'conservatory') => {
    if (t === 'beginner') return INTERVALS.filter((i) => i.tier === 'beginner');
    if (t === 'intermediate') return INTERVALS.filter((i) => i.tier !== 'conservatory');
    return INTERVALS;
  };

  const nextEarQuestion = (nextTier = tier, autoPlay = true) => {
    const pool = poolForTier(nextTier);
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const root = 60 + Math.floor(Math.random() * 8);
    const q = {
      rootMidi: root,
      targetMidi: root + chosen.semitones,
      interval: chosen,
      answered: null,
      isCorrect: null,
    };
    setEarQuestion(q);
    if (autoPlay) {
      playPianoSequence([q.rootMidi, q.targetMidi], 0.65, 0.9);
    }
  };

  const handleEarAnswer = (choice: IntervalDef) => {
    if (earQuestion.answered) return;
    const isCorrect = choice.semitones === earQuestion.interval.semitones;
    setEarQuestion((prev) => ({ ...prev, answered: choice, isCorrect }));
    const bonus = isCorrect ? (progress.streak >= 2 ? 3 : 2) : 0;
    void recordAttempt({ gameType: 'ear', correct: isCorrect, starsEarned: bonus });
  };

  // --- GAME 2: Piano Keyboard Interval Builder ---
  const [pianoChallenge, setPianoChallenge] = useState<{
    rootMidi: number;
    interval: IntervalDef;
    targetMidi: number;
    selectedMidi: number | null;
    isCorrect: boolean | null;
  }>(() => {
    const pool = INTERVALS.filter((i) => i.semitones <= 12);
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const root = 60 + Math.floor(Math.random() * 7);
    return {
      rootMidi: root,
      interval: chosen,
      targetMidi: root + chosen.semitones,
      selectedMidi: null,
      isCorrect: null,
    };
  });

  const nextPianoChallenge = (autoPlay = true) => {
    const pool = INTERVALS.filter((i) => i.semitones <= 12);
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const root = 60 + Math.floor(Math.random() * 7);
    setPianoChallenge({
      rootMidi: root,
      interval: chosen,
      targetMidi: root + chosen.semitones,
      selectedMidi: null,
      isCorrect: null,
    });
    if (autoPlay) {
      playPianoNote(root, 1.1);
    }
  };

  const handlePianoKeyGuess = (midi: number) => {
    if (pianoChallenge.selectedMidi !== null) return;
    const isCorrect = midi === pianoChallenge.targetMidi;
    setPianoChallenge((prev) => ({ ...prev, selectedMidi: midi, isCorrect }));
    if (isCorrect) {
      setTimeout(() => playPianoNote(pianoChallenge.rootMidi, 0.9), 220);
      setTimeout(() => playPianoNote(pianoChallenge.targetMidi, 1.1), 420);
    }
    void recordAttempt({ gameType: 'piano', correct: isCorrect, starsEarned: isCorrect ? 2 : 0 });
  };

  // --- GAME 3: Live Mic Vocal Pitch Matching ---
  const [selectedPatternId, setSelectedPatternId] = useState<string>(VOCAL_PATTERNS[0].id);
  const [rootVocalMidi, setRootVocalMidi] = useState<number>(60);
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState('');
  const [livePitch, setLivePitch] = useState<PitchReading | null>(null);
  const [stepIndex, setStepIndex] = useState(0);
  const [patternCompleted, setPatternCompleted] = useState(false);

  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null);

  const activePattern = VOCAL_PATTERNS.find((p) => p.id === selectedPatternId) || VOCAL_PATTERNS[0];
  const targetStepMidis = activePattern.offsets.map((off) => rootVocalMidi + off);
  const currentTargetMidi = targetStepMidis[stepIndex] ?? rootVocalMidi;

  const stopMic = () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    if (micCtxRef.current) {
      void micCtxRef.current.close();
      micCtxRef.current = null;
    }
    setMicActive(false);
    setLivePitch(null);
    holdStartRef.current = null;
  };

  useEffect(() => {
    return () => stopMic();
  }, []);

  useEffect(() => {
    if (!micActive || patternCompleted || !livePitch) {
      holdStartRef.current = null;
      return;
    }
    const diffSemitones = Math.abs(livePitch.midiFloat - currentTargetMidi);
    const octaveNormalized = Math.abs(((livePitch.midiFloat - currentTargetMidi + 120) % 12) - 0);
    const wrappedDiff = Math.min(octaveNormalized, 12 - octaveNormalized);
    const inTune = diffSemitones <= 0.4 || wrappedDiff <= 0.35;

    if (inTune) {
      if (!holdStartRef.current) holdStartRef.current = performance.now();
      if (performance.now() - holdStartRef.current >= 320) {
        holdStartRef.current = null;
        if (stepIndex + 1 >= targetStepMidis.length) {
          setPatternCompleted(true);
          const stars = activePattern.kind === 'interval' ? 3 : 5;
          void recordAttempt({
            gameType: 'vocal',
            correct: true,
            starsEarned: stars,
            completedPattern: activePattern.kind === 'interval' ? undefined : activePattern.kind,
          });
        } else {
          const nextIdx = stepIndex + 1;
          setStepIndex(nextIdx);
          playPianoNote(targetStepMidis[nextIdx], 0.65, 0, 0.22);
        }
      }
    } else {
      holdStartRef.current = null;
    }
  }, [livePitch, micActive, patternCompleted, stepIndex, currentTargetMidi]);

  const startMic = async () => {
    setMicError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      micStreamRef.current = stream;
      const ctx = new AudioContext();
      micCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      const buffer = new Float32Array(analyser.fftSize);
      setMicActive(true);
      setStepIndex(0);
      setPatternCompleted(false);
      playPianoNote(rootVocalMidi, 1.1);

      const tick = () => {
        analyser.getFloatTimeDomainData(buffer);
        const reading = detectVocalPitch(buffer, ctx.sampleRate);
        setLivePitch(reading);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      setMicError('Microphone access was denied or unavailable. Please allow mic permissions in your browser.');
    }
  };

  const earAccuracy =
    progress.earTrainingAttempts > 0
      ? Math.round((progress.earTrainingCorrect / progress.earTrainingAttempts) * 100)
      : 0;

  return (
    <div className="space-y-8 text-white">
      {/* Gameboard & Star Leaderboard at Top */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 bg-[#0E121A] border border-white/15 p-6 flex flex-col justify-between">
          <div>
            <p className="text-xs font-bold text-[#E8B954] mb-1">Your Achievement Rank</p>
            <h3 className="font-display text-2xl font-extrabold text-white">
              Level {progress.level} · {progress.levelTitle}
            </h3>
            <div className="mt-5 grid grid-cols-3 gap-4 border-t border-white/12 pt-4">
              <div>
                <p className="font-mono text-2xl font-bold text-[#E8B954] tabular-nums flex items-center gap-1">
                  <Star className="w-5 h-5 fill-current" />
                  {progress.stars}
                </p>
                <p className="text-xs text-[#B3A996]">Total Stars</p>
              </div>
              <div>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {progress.streak}
                </p>
                <p className="text-xs text-[#B3A996]">Current Streak</p>
              </div>
              <div>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">{earAccuracy}%</p>
                <p className="text-xs text-[#B3A996]">Ear Accuracy</p>
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-white/12">
            <div className="flex items-center justify-between text-xs text-[#B3A996] mb-1.5">
              <span>Progress to Next Level</span>
              <span className="font-mono tabular-nums">{progress.stars % 35} / 35 ★</span>
            </div>
            <div className="h-2 w-full bg-[#06080D] border border-white/10 overflow-hidden">
              <div
                className="h-full bg-[#E8B954] transition-all"
                style={{ width: `${Math.min(100, ((progress.stars % 35) / 35) * 100)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 bg-[#0E121A] border border-white/15 p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-[#E8B954]" />
              <h3 className="font-display text-xl font-extrabold text-white">
                Star Players Gameboard
              </h3>
            </div>
            <span className="text-xs text-[#B3A996]">Visible to Alize &amp; Alan</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/12 text-[#B3A996]">
                  <th className="py-2 pr-3 font-medium">Rank</th>
                  <th className="py-2 pr-3 font-medium">Vocalist</th>
                  <th className="py-2 pr-3 font-medium">Level</th>
                  <th className="py-2 pr-3 font-medium text-right">Ear / Piano</th>
                  <th className="py-2 pr-3 font-medium text-right">Scales &amp; Arps</th>
                  <th className="py-2 font-medium text-right">Stars</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {leaderboard.slice(0, 6).map((row, idx) => (
                  <tr
                    key={row.userId}
                    className={row.userId === progress.userId ? 'bg-[#E8B954]/15 font-bold' : ''}
                  >
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-[#B3A996]">#{idx + 1}</td>
                    <td className="py-2.5 pr-3 text-white">{row.displayName}</td>
                    <td className="py-2.5 pr-3 text-[#B3A996]">
                      Lv.{row.level} · {row.levelTitle}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {row.earTrainingCorrect + row.pianoIntervalCorrect}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {row.scalesCompleted + row.arpeggiosCompleted}
                    </td>
                    <td className="py-2.5 text-right font-mono font-bold text-[#E8B954] tabular-nums">
                      {row.stars} ★
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Game Selector Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/15 pb-3">
        <button
          type="button"
          onClick={() => {
            stopMic();
            setActiveGame('ear');
          }}
          className={`px-4 py-2 text-sm font-bold transition-colors cursor-pointer ${
            activeGame === 'ear' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
          }`}
        >
          1. Ear Training Quiz (Listen &amp; Identify)
        </button>
        <button
          type="button"
          onClick={() => {
            stopMic();
            setActiveGame('piano');
          }}
          className={`px-4 py-2 text-sm font-bold transition-colors cursor-pointer ${
            activeGame === 'piano' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
          }`}
        >
          2. Piano Keyboard Interval Game
        </button>
        <button
          type="button"
          onClick={() => setActiveGame('vocal')}
          className={`px-4 py-2 text-sm font-bold transition-colors cursor-pointer ${
            activeGame === 'vocal' ? 'bg-[#E8B954] text-[#06080D]' : 'bg-[#0E121A] border border-white/15 text-[#DCD3C2]'
          }`}
        >
          3. Sing Intervals, Scales &amp; Arpeggios (Mic)
        </button>
      </div>

      {/* GAME 1: EAR TRAINING */}
      {activeGame === 'ear' && (
        <div className="bg-[#0E121A] border border-white/15 p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h3 className="font-display text-2xl font-extrabold text-white">
                Interval Ear Training Quiz
              </h3>
              <p className="text-sm text-[#B3A996]">
                Listen to two grand piano pitches played sequentially, then identify the interval.
              </p>
            </div>
            <div className="flex items-center gap-1 bg-[#06080D] border border-white/12 p-1 text-xs">
              {(['beginner', 'intermediate', 'conservatory'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setTier(t);
                    nextEarQuestion(t, true);
                  }}
                  className={`px-3 py-1.5 capitalize cursor-pointer ${
                    tier === t ? 'bg-[#E8B954] font-extrabold text-[#06080D]' : 'text-[#B3A996]'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 mb-6">
            <button
              type="button"
              onClick={() => playPianoSequence([earQuestion.rootMidi, earQuestion.targetMidi], 0.65, 0.9)}
              className="bg-white px-5 py-2.5 text-sm font-bold text-[#06080D] hover:bg-[#EDE5D5] inline-flex items-center gap-2 cursor-pointer"
            >
              <Volume2 className="w-4 h-4" />
              Play Two Pitches (Piano)
            </button>
            <button
              type="button"
              onClick={() => nextEarQuestion(tier, true)}
              className="border border-white/25 px-4 py-2.5 text-sm font-bold text-white hover:border-[#E8B954] inline-flex items-center gap-2 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              New Interval
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-6">
            {poolForTier(tier).map((item) => {
              const isSelected = earQuestion.answered?.semitones === item.semitones;
              const isTrueAnswer = earQuestion.interval.semitones === item.semitones;
              let btnStyle = 'border-white/15 bg-[#06080D] hover:border-[#E8B954] text-white';
              if (earQuestion.answered) {
                if (isTrueAnswer) btnStyle = 'border-[#22C55E] bg-[#166534]/30 text-[#86EFAC] font-bold';
                else if (isSelected) btnStyle = 'border-[#EF4444] bg-[#991B1B]/30 text-[#FCA5A5]';
              }
              return (
                <button
                  key={item.semitones}
                  type="button"
                  disabled={Boolean(earQuestion.answered)}
                  onClick={() => handleEarAnswer(item)}
                  className={`border px-4 py-3 text-sm text-left transition-colors cursor-pointer ${btnStyle}`}
                >
                  {item.name}
                </button>
              );
            })}
          </div>

          {earQuestion.answered && (
            <div
              className={`border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                earQuestion.isCorrect
                  ? 'border-[#22C55E]/40 bg-[#166534]/20 text-[#86EFAC]'
                  : 'border-[#EF4444]/40 bg-[#991B1B]/20 text-[#FCA5A5]'
              }`}
            >
              <div className="flex items-start gap-2.5 text-sm">
                {earQuestion.isCorrect ? (
                  <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-5 h-5 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold">
                    {earQuestion.isCorrect
                      ? `Correct — ${earQuestion.interval.name}!`
                      : `Not quite — that was a ${earQuestion.interval.name} (you selected ${earQuestion.answered.name}).`}
                  </p>
                  <p className="text-xs mt-0.5 font-mono">
                    Notes played: {midiToNoteName(earQuestion.rootMidi)} → {midiToNoteName(earQuestion.targetMidi)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!earQuestion.isCorrect && (
                  <button
                    type="button"
                    onClick={() =>
                      playPianoSequence(
                        [earQuestion.rootMidi, earQuestion.rootMidi + earQuestion.answered!.semitones],
                        0.45,
                        0.65
                      )
                    }
                    className="border border-current px-3 py-1.5 text-xs font-bold cursor-pointer"
                  >
                    Hear Your Guess
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => nextEarQuestion(tier, true)}
                  className="bg-white px-4 py-1.5 text-xs font-bold text-[#06080D] cursor-pointer"
                >
                  Next Quiz Question
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* GAME 2: PIANO KEYBOARD INTERVAL BUILDER */}
      {activeGame === 'piano' && (
        <div className="bg-[#0E121A] border border-white/15 p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-2xl font-extrabold text-white">
                Build the Interval on the Piano Keyboard
              </h3>
              <p className="text-sm text-[#B3A996]">
                Starting note{' '}
                <span className="font-mono font-bold text-[#E8B954]">
                  {midiToNoteName(pianoChallenge.rootMidi)}
                </span>{' '}
                is highlighted. Click the key that forms a{' '}
                <strong className="text-white">{pianoChallenge.interval.name}</strong> above it.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => playPianoNote(pianoChallenge.rootMidi, 1.0)}
                className="border border-white/25 px-4 py-2 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Hear Starting Note
              </button>
              <button
                type="button"
                onClick={() => nextPianoChallenge(true)}
                className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] cursor-pointer"
              >
                Next Challenge
              </button>
            </div>
          </div>

          <PianoKeyboard
            startMidi={60}
            endMidi={81}
            rootMidi={pianoChallenge.rootMidi}
            correctMidi={pianoChallenge.selectedMidi !== null ? pianoChallenge.targetMidi : null}
            wrongMidi={
              pianoChallenge.selectedMidi !== null && !pianoChallenge.isCorrect
                ? pianoChallenge.selectedMidi
                : null
            }
            onNotePlay={handlePianoKeyGuess}
          />

          {pianoChallenge.selectedMidi !== null && (
            <div
              className={`border p-4 text-sm flex items-center justify-between ${
                pianoChallenge.isCorrect
                  ? 'border-[#22C55E]/40 bg-[#166534]/20 text-[#86EFAC]'
                  : 'border-[#EF4444]/40 bg-[#991B1B]/20 text-[#FCA5A5]'
              }`}
            >
              <span>
                {pianoChallenge.isCorrect
                  ? `Spot on! ${midiToNoteName(pianoChallenge.rootMidi)} → ${midiToNoteName(
                      pianoChallenge.targetMidi
                    )} is a ${pianoChallenge.interval.name} (+2 ★).`
                  : `You played ${midiToNoteName(pianoChallenge.selectedMidi)}. The ${
                      pianoChallenge.interval.name
                    } above ${midiToNoteName(pianoChallenge.rootMidi)} is ${midiToNoteName(
                      pianoChallenge.targetMidi
                    )} (highlighted in green).`}
              </span>
              <button
                type="button"
                onClick={() => nextPianoChallenge(true)}
                className="bg-white px-4 py-1.5 text-xs font-bold text-[#06080D] cursor-pointer shrink-0 ml-4"
              >
                Continue
              </button>
            </div>
          )}
        </div>
      )}

      {/* GAME 3: LIVE MICROPHONE SINGING */}
      {activeGame === 'vocal' && (
        <div className="bg-[#0E121A] border border-white/15 p-6 sm:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="font-display text-2xl font-extrabold text-white">
                Live Microphone Singing: Intervals, Scales &amp; Arpeggios
              </h3>
              <p className="text-sm text-[#B3A996]">
                Hear the starting piano pitch, then sing each note aloud into your microphone to level up.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!micActive ? (
                <button
                  type="button"
                  onClick={() => void startMic()}
                  className="bg-[#E8B954] px-5 py-2.5 text-sm font-extrabold text-[#06080D] hover:bg-[#F7D986] inline-flex items-center gap-2 cursor-pointer"
                >
                  <Mic className="w-4 h-4" />
                  Start Microphone Practice
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopMic}
                  className="bg-white px-5 py-2.5 text-sm font-bold text-[#06080D] inline-flex items-center gap-2 cursor-pointer"
                >
                  <MicOff className="w-4 h-4" />
                  Stop Microphone
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 bg-[#06080D] border border-white/12 p-4">
            <div className="md:col-span-6">
              <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Vocal Pattern</label>
              <select
                value={selectedPatternId}
                onChange={(e) => {
                  setSelectedPatternId(e.target.value);
                  setStepIndex(0);
                  setPatternCompleted(false);
                }}
                className="w-full border border-white/20 bg-[#0E121A] px-3 py-2 text-sm text-white"
              >
                {VOCAL_PATTERNS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3">
              <label className="block text-xs font-medium text-[#DCD3C2] mb-1">Starting Pitch</label>
              <select
                value={rootVocalMidi}
                onChange={(e) => {
                  const m = Number(e.target.value);
                  setRootVocalMidi(m);
                  setStepIndex(0);
                  setPatternCompleted(false);
                  playPianoNote(m, 1.0);
                }}
                className="w-full border border-white/20 bg-[#0E121A] px-3 py-2 text-sm font-mono text-white"
              >
                {[48, 50, 52, 53, 55, 57, 60, 62, 64, 65, 67].map((m) => (
                  <option key={m} value={m}>
                    {midiToNoteName(m)}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-3 flex items-end">
              <button
                type="button"
                onClick={() => playPianoSequence(targetStepMidis, 0.42, 0.55)}
                className="w-full border border-white/25 bg-[#0E121A] px-3 py-2 text-xs font-bold text-white hover:border-[#E8B954] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Hear Pattern on Piano
              </button>
            </div>
          </div>

          {micError && (
            <p className="text-xs text-[#FCA5A5] bg-[#7F1D1D]/30 border border-[#DC2626]/40 p-3">{micError}</p>
          )}

          <div>
            <p className="text-xs text-[#B3A996] mb-2">{activePattern.hint}</p>
            <div className="flex flex-wrap gap-2">
              {targetStepMidis.map((midi, idx) => {
                const done = patternCompleted || idx < stepIndex;
                const current = !patternCompleted && idx === stepIndex;
                return (
                  <button
                    key={`${midi}-${idx}`}
                    type="button"
                    onClick={() => playPianoNote(midi, 0.8)}
                    className={`border px-4 py-2.5 text-sm font-mono tabular-nums cursor-pointer transition-colors ${
                      done
                        ? 'border-[#22C55E] bg-[#166534]/30 text-[#86EFAC] font-bold'
                        : current
                        ? 'border-[#F5E7C8] bg-[#E8B954] text-[#06080D] font-bold'
                        : 'border-white/15 bg-[#06080D] text-[#B3A996]'
                    }`}
                  >
                    {midiToNoteName(midi)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border border-white/15 p-5 bg-[#06080D]">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <p className="text-xs text-[#B3A996]">Target Note</p>
                <p className="font-mono text-2xl font-bold text-[#E8B954]">
                  {midiToNoteName(currentTargetMidi)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#B3A996]">Detected Voice Pitch</p>
                <p className="font-mono text-2xl font-bold text-white tabular-nums">
                  {livePitch ? `${livePitch.noteName} (${livePitch.frequencyHz.toFixed(1)} Hz)` : 'Listening...'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#B3A996]">Tuning Status</p>
                <p className="font-mono text-sm font-bold text-white">
                  {!micActive
                    ? 'MIC STANDBY'
                    : !livePitch
                    ? 'SING TO BEGIN'
                    : Math.abs(livePitch.centsOff) <= 25
                    ? 'ON PITCH'
                    : livePitch.centsOff < 0
                    ? `FLAT (${livePitch.centsOff}¢)`
                    : `SHARP (+${livePitch.centsOff}¢)`}
                </p>
              </div>
            </div>

            <div className="relative h-4 bg-[#0E121A] border border-white/15 overflow-hidden">
              <div className="absolute left-1/2 top-0 bottom-0 w-0.5 bg-[#22C55E] z-10" />
              {livePitch && (
                <div
                  className="absolute top-0.5 bottom-0.5 w-3 bg-[#E8B954] transition-all duration-75"
                  style={{
                    left: `calc(${Math.max(4, Math.min(96, 50 + livePitch.centsOff))}% - 6px)`,
                  }}
                />
              )}
            </div>
            <div className="flex justify-between text-[10px] font-mono text-[#B3A996] mt-1">
              <span>-50¢ Flat</span>
              <span>0¢ Pure Pitch</span>
              <span>+50¢ Sharp</span>
            </div>
          </div>

          {patternCompleted && (
            <div className="border border-[#22C55E]/40 bg-[#166534]/20 p-4 flex items-center justify-between text-sm text-[#86EFAC]">
              <div className="flex items-center gap-2 font-bold">
                <CheckCircle2 className="w-5 h-5" />
                <span>
                  Beautifully sung! Pattern completed (+{activePattern.kind === 'interval' ? 3 : 5} ★ awarded).
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStepIndex(0);
                  setPatternCompleted(false);
                  playPianoNote(rootVocalMidi, 1.0);
                }}
                className="bg-[#22C55E] px-4 py-1.5 text-xs font-bold text-[#06080D] cursor-pointer"
              >
                Sing Again
              </button>
            </div>
          )}

          <PianoKeyboard
            startMidi={48}
            endMidi={72}
            rootMidi={rootVocalMidi}
            highlightMidi={currentTargetMidi}
            activeMidis={livePitch ? [livePitch.nearestMidi] : []}
            compact
          />
        </div>
      )}
    </div>
  );
}
