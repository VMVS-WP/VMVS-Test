import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Compass,
  Mic,
  MicOff,
  Play,
  RefreshCw,
  Square,
  Volume2,
} from 'lucide-react';
import type { GameSectionId, VoiceRangeMode } from '../types';
import { scorePercentToGrade } from '../utils/musicTheoryGames';
import {
  detectVocalPitch,
  midiToNoteName,
  playKeyTriadWithBass,
  playMetronomeClick,
  playPianoNote,
} from '../utils/pianoAudio';
import {
  BASS_FLAT_POSITIONS,
  BASS_SHARP_POSITIONS,
  SIGHT_SINGING_LEVELS,
  TREBLE_FLAT_POSITIONS,
  TREBLE_SHARP_POSITIONS,
  formatSpanLabel,
  generateSightSingingExcerpt,
  getSpanSemitones,
  type SightSingingExcerpt,
  type SightSingingNote,
} from '../utils/sightSingingGenerator';

export type SightAssistMode = 'off' | 'every_2_bars' | 'every_downbeat';

interface NoteGradeResult {
  status: 'matched' | 'close' | 'missed';
  pitchHit: boolean;
  onBeat: boolean;
  sungNote?: string;
}

interface SightFinalReport {
  overallPercent: number;
  grade: string;
  pitchPercent: number;
  tempoPercent: number;
  matchedCount: number;
  closeCount: number;
  totalNotes: number;
  bpm: number;
  assistMode: SightAssistMode;
}

interface SightSingingPartCProps {
  voiceRange: VoiceRangeMode;
  highScore: number;
  onRecordScore: (payload: {
    gameType: 'vocal';
    correct: boolean;
    starsEarned: number;
    resultEntry: {
      gameSection: GameSectionId;
      promptLabel: string;
      scorePercent: number;
      grade: string;
      voiceRange: VoiceRangeMode;
      direction: 'ascending' | 'descending';
      difficulty: string;
    };
  }) => Promise<void>;
}

const ACC_GLYPH: Record<string, string> = {
  '#': '♯',
  b: '♭',
  n: '♮',
};

// SVG Geometry for crisp 4-systems × 4-bars = 16 bars on white sheet-music paper
const SVG_WIDTH = 980;
const LINE_SPACING = 9; // pixels between adjacent staff lines
const HALF_STEP_PX = LINE_SPACING / 2;
const STAFF_TOP_PAD = 44; // room for ledger lines up to 2.5 octaves
const STAFF_BOTTOM_PAD = 48;
const SYSTEM_HEIGHT = 4 * LINE_SPACING + STAFF_TOP_PAD + STAFF_BOTTOM_PAD;
const HEADER_LEFT_FIRST = 98;
const HEADER_LEFT_OTHER = 68;
const RIGHT_PAD = 18;

export function SightSingingPartC({
  voiceRange,
  highScore,
  onRecordScore,
}: SightSingingPartCProps) {
  const [selectedLevel, setSelectedLevel] = useState<number>(1);
  const [excerpt, setExcerpt] = useState<SightSingingExcerpt>(() =>
    generateSightSingingExcerpt(1, voiceRange)
  );
  const [bpm, setBpm] = useState<number>(72);
  const [assistMode, setAssistMode] = useState<SightAssistMode>('off');
  const [metronomeSoundOn, setMetronomeSoundOn] = useState<boolean>(true);

  // Runtime state
  const [runMode, setRunMode] = useState<'idle' | 'count_in' | 'singing' | 'playing_excerpt'>('idle');
  const [currentBeat, setCurrentBeat] = useState<number>(-1); // -4..-1 count-in, 0..63.99 piece
  const [activeBeatInBar, setActiveBeatInBar] = useState<number>(0); // 1..4
  const [countInRemaining, setCountInRemaining] = useState<number>(0);
  const [noteGrades, setNoteGrades] = useState<Record<number, NoteGradeResult>>({});
  const [finalReport, setFinalReport] = useState<SightFinalReport | null>(null);
  const [micStatusText, setMicStatusText] = useState<string>('Mic idle');
  const [micError, setMicError] = useState<string>('');
  const [showNoteNames, setShowNoteNames] = useState<boolean>(false);

  // Refs for accurate timer & microphone loops
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const runStartMsRef = useRef<number>(0);
  const lastMetronomeBeatRef = useRef<number>(-999);
  const lastHintBarRef = useRef<number>(-1);
  const playedNoteIndicesRef = useRef<Set<number>>(new Set());
  const pitchSamplesRef = useRef<Map<number, { hit: boolean; close: boolean; earliestHitBeat: number | null; lastNoteName?: string }>>(new Map());
  const liveMidiRef = useRef<{ midiFloat: number; noteName: string; ts: number } | null>(null);
  const excerptRef = useRef<SightSingingExcerpt>(excerpt);
  const bpmRef = useRef<number>(bpm);
  const assistRef = useRef<SightAssistMode>(assistMode);
  const metroSoundRef = useRef<boolean>(metronomeSoundOn);

  useEffect(() => {
    excerptRef.current = excerpt;
  }, [excerpt]);
  useEffect(() => {
    bpmRef.current = bpm;
  }, [bpm]);
  useEffect(() => {
    assistRef.current = assistMode;
  }, [assistMode]);
  useEffect(() => {
    metroSoundRef.current = metronomeSoundOn;
  }, [metronomeSoundOn]);

  const stopMicStream = useCallback(() => {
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
    liveMidiRef.current = null;
    setMicStatusText('Mic idle');
  }, []);

  const stopAll = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stopMicStream();
    setRunMode('idle');
    setCurrentBeat(-1);
    setActiveBeatInBar(0);
    setCountInRemaining(0);
  }, [stopMicStream]);

  // Regenerate excerpt when voice range changes
  useEffect(() => {
    stopAll();
    const next = generateSightSingingExcerpt(selectedLevel, voiceRange);
    setExcerpt(next);
    setNoteGrades({});
    setFinalReport(null);
  }, [voiceRange, selectedLevel, stopAll]);

  useEffect(() => {
    return () => {
      stopAll();
    };
  }, [stopAll]);

  const handleNewExcerpt = (lvl: number = selectedLevel) => {
    stopAll();
    const def = SIGHT_SINGING_LEVELS.find((l) => l.level === lvl) || SIGHT_SINGING_LEVELS[0];
    setSelectedLevel(lvl);
    setBpm(def.recommendedBpm);
    setExcerpt(generateSightSingingExcerpt(lvl, voiceRange));
    setNoteGrades({});
    setFinalReport(null);
  };

  const handleOrientKey = () => {
    if (excerpt.levelDef.mode === 'atonal') {
      playPianoNote(excerpt.notes[0].midi, 1.5, 0, 0.36);
    } else {
      playKeyTriadWithBass(excerpt.orientationRootMidi, excerpt.isMinor);
    }
  };

  const spanSemitones = useMemo(() => getSpanSemitones(excerpt), [excerpt]);

  // Finalize & grade completed 16-bar sight-singing attempt
  const finalizeAttempt = useCallback(async () => {
    const activeExcerpt = excerptRef.current;
    const samples = pitchSamplesRef.current;
    const gradesMap: Record<number, NoteGradeResult> = {};
    let pitchPoints = 0;
    let tempoPoints = 0;
    let matchedCount = 0;
    let closeCount = 0;

    for (const note of activeExcerpt.notes) {
      const s = samples.get(note.index);
      if (s?.hit) {
        pitchPoints += 1;
        // On-beat window: entered within 0.48 beats of expected downbeat/attack
        const offsetBeats =
          s.earliestHitBeat !== null ? Math.abs(s.earliestHitBeat - note.startBeat) : 99;
        const onBeat = offsetBeats <= 0.55;
        if (onBeat) {
          tempoPoints += 1;
          matchedCount += 1;
          gradesMap[note.index] = {
            status: 'matched',
            pitchHit: true,
            onBeat: true,
            sungNote: s.lastNoteName,
          };
        } else {
          tempoPoints += 0.45;
          closeCount += 1;
          gradesMap[note.index] = {
            status: 'close',
            pitchHit: true,
            onBeat: false,
            sungNote: s.lastNoteName,
          };
        }
      } else if (s?.close) {
        pitchPoints += 0.45;
        tempoPoints += 0.3;
        closeCount += 1;
        gradesMap[note.index] = {
          status: 'close',
          pitchHit: false,
          onBeat: false,
          sungNote: s.lastNoteName,
        };
      } else {
        gradesMap[note.index] = { status: 'missed', pitchHit: false, onBeat: false };
      }
    }

    const totalNotes = activeExcerpt.notes.length || 1;
    const pitchPercent = Math.round((pitchPoints / totalNotes) * 100);
    const tempoPercent = Math.round((tempoPoints / totalNotes) * 100);
    // Perfect 100% strictly requires BOTH pitch accuracy AND steady tempo!
    const overallPercent = Math.round(pitchPercent * 0.7 + tempoPercent * 0.3);
    const grade = scorePercentToGrade(overallPercent);

    setNoteGrades(gradesMap);
    const report: SightFinalReport = {
      overallPercent,
      grade,
      pitchPercent,
      tempoPercent,
      matchedCount,
      closeCount,
      totalNotes,
      bpm: bpmRef.current,
      assistMode: assistRef.current,
    };
    setFinalReport(report);
    stopAll();

    const starsEarned =
      overallPercent >= 98
        ? 18
        : overallPercent >= 88
        ? 12
        : overallPercent >= 75
        ? 8
        : overallPercent >= 55
        ? 4
        : 1;

    await onRecordScore({
      gameType: 'vocal',
      correct: overallPercent >= 70,
      starsEarned,
      resultEntry: {
        gameSection: 'ear_c',
        promptLabel: `Part C Sight-Singing (${activeExcerpt.levelDef.keyLabel}, 16 bars, ${bpmRef.current} BPM)`,
        scorePercent: overallPercent,
        grade,
        voiceRange: activeExcerpt.voiceRange,
        direction: 'ascending',
        difficulty: `lvl${activeExcerpt.levelDef.level}_${assistRef.current}`,
      },
    });
  }, [onRecordScore, stopAll]);

  // Start Mic-Graded 16-Bar Sight-Singing Run
  const startSightSingingAttempt = async () => {
    stopAll();
    setMicError('');
    setNoteGrades({});
    setFinalReport(null);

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

      const tickMic = () => {
        analyser.getFloatTimeDomainData(buffer);
        const reading = detectVocalPitch(buffer, ctx.sampleRate);
        if (reading) {
          liveMidiRef.current = {
            midiFloat: reading.midiFloat,
            noteName: reading.noteName,
            ts: performance.now(),
          };
          setMicStatusText(`Hearing: ${reading.noteName} (${Math.round(reading.frequencyHz)} Hz)`);
        }
        rafRef.current = requestAnimationFrame(tickMic);
      };
      rafRef.current = requestAnimationFrame(tickMic);
    } catch {
      setMicError('Please allow microphone access so Part C can listen and grade your sight-singing.');
      return;
    }

    // Begin 4-beat count-in synced to chosen BPM
    pitchSamplesRef.current = new Map();
    lastMetronomeBeatRef.current = -999;
    lastHintBarRef.current = -1;
    playedNoteIndicesRef.current = new Set();
    runStartMsRef.current = performance.now();
    setRunMode('count_in');

    const secPerBeat = 60 / bpmRef.current;

    timerRef.current = window.setInterval(() => {
      const elapsedSec = (performance.now() - runStartMsRef.current) / 1000;
      const rawBeat = elapsedSec / secPerBeat - 4; // -4..0 count-in, 0..64 piece
      const wholeBeat = Math.floor(rawBeat);

      if (rawBeat >= excerptRef.current.totalBeats) {
        void finalizeAttempt();
        return;
      }

      // Metronome click on every beat edge
      if (wholeBeat !== lastMetronomeBeatRef.current) {
        lastMetronomeBeatRef.current = wholeBeat;
        const beatInBar = (((wholeBeat % 4) + 4) % 4) + 1;
        setActiveBeatInBar(beatInBar);
        if (metroSoundRef.current) {
          playMetronomeClick(beatInBar === 1, wholeBeat < 0 ? 0.3 : 0.24);
        }
        if (rawBeat < 0) {
          setCountInRemaining(Math.max(1, -wholeBeat));
        } else {
          setRunMode('singing');
          setCountInRemaining(0);
        }
      }

      setCurrentBeat(rawBeat);

      if (rawBeat >= 0) {
        const activeExcerpt = excerptRef.current;
        const currentBar = Math.floor(rawBeat / 4);

        // Optional assistance hint pitch on downbeat or every 2 measures
        if (assistRef.current !== 'off' && currentBar !== lastHintBarRef.current) {
          lastHintBarRef.current = currentBar;
          const shouldHint =
            assistRef.current === 'every_downbeat' ||
            (assistRef.current === 'every_2_bars' && currentBar % 2 === 0);
          if (shouldHint) {
            const barFirstNote = activeExcerpt.notes.find((n) => n.measure === currentBar);
            if (barFirstNote) {
              playPianoNote(barFirstNote.midi, 0.72, 0, 0.24);
            }
          }
        }

        // Grade live mic pitch against active note window
        const live = liveMidiRef.current;
        if (live && performance.now() - live.ts < 220) {
          const activeNote = activeExcerpt.notes.find(
            (n) => rawBeat >= n.startBeat - 0.18 && rawBeat < n.startBeat + n.durationBeats + 0.12
          );
          if (activeNote) {
            const diff = Math.abs(live.midiFloat - activeNote.midi);
            const prev = pitchSamplesRef.current.get(activeNote.index) || {
              hit: false,
              close: false,
              earliestHitBeat: null,
            };
            if (diff <= 0.72) {
              prev.hit = true;
              prev.lastNoteName = live.noteName;
              if (prev.earliestHitBeat === null) prev.earliestHitBeat = rawBeat;
            } else if (diff <= 1.25) {
              prev.close = true;
              prev.lastNoteName = live.noteName;
            }
            pitchSamplesRef.current.set(activeNote.index, prev);

            // Live visual feedback as singer hits a note
            if (prev.hit) {
              setNoteGrades((old) =>
                old[activeNote.index]?.status === 'matched'
                  ? old
                  : {
                      ...old,
                      [activeNote.index]: {
                        status:
                          prev.earliestHitBeat !== null &&
                          Math.abs(prev.earliestHitBeat - activeNote.startBeat) <= 0.55
                            ? 'matched'
                            : 'close',
                        pitchHit: true,
                        onBeat:
                          prev.earliestHitBeat !== null &&
                          Math.abs(prev.earliestHitBeat - activeNote.startBeat) <= 0.55,
                        sungNote: live.noteName,
                      },
                    }
              );
            }
          }
        }
      }
    }, 35);
  };

  // Play the entire 16-bar excerpt accurately on the piano with moving cursor
  const playEntireExcerpt = () => {
    stopAll();
    const activeExcerpt = excerptRef.current;
    const secPerBeat = 60 / bpmRef.current;
    playedNoteIndicesRef.current = new Set();
    runStartMsRef.current = performance.now();
    lastMetronomeBeatRef.current = -999;
    setRunMode('playing_excerpt');

    timerRef.current = window.setInterval(() => {
      const elapsedSec = (performance.now() - runStartMsRef.current) / 1000;
      const rawBeat = elapsedSec / secPerBeat;
      if (rawBeat >= activeExcerpt.totalBeats + 0.5) {
        stopAll();
        return;
      }
      setCurrentBeat(rawBeat);
      const wholeBeat = Math.floor(rawBeat);
      if (wholeBeat !== lastMetronomeBeatRef.current) {
        lastMetronomeBeatRef.current = wholeBeat;
        setActiveBeatInBar((wholeBeat % 4) + 1);
      }

      for (const note of activeExcerpt.notes) {
        if (!playedNoteIndicesRef.current.has(note.index) && rawBeat >= note.startBeat) {
          playedNoteIndicesRef.current.add(note.index);
          const durSec = Math.max(0.24, note.durationBeats * secPerBeat * 0.96);
          playPianoNote(note.midi, durSec, 0, 0.3);
        }
      }
    }, 25);
  };

  // Render 4 staves (4 measures each = 16 bars) on crisp white sheet-music paper
  const systems = useMemo(() => {
    const groups: { systemIdx: number; startMeasure: number; notes: SightSingingNote[] }[] = [];
    for (let s = 0; s < 4; s++) {
      const startMeasure = s * 4;
      groups.push({
        systemIdx: s,
        startMeasure,
        notes: excerpt.notes.filter((n) => n.measure >= startMeasure && n.measure < startMeasure + 4),
      });
    }
    return groups;
  }, [excerpt]);

  const sharpPositions =
    excerpt.clef === 'treble' ? TREBLE_SHARP_POSITIONS : BASS_SHARP_POSITIONS;
  const flatPositions =
    excerpt.clef === 'treble' ? TREBLE_FLAT_POSITIONS : BASS_FLAT_POSITIONS;

  return (
    <div className="space-y-5">
      {/* Header & High Score Strip */}
      <div className="bg-[#06080D] border border-[#E8B954]/30 p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#E8B954]">
            Part C · 16-Bar Sight-Singing
          </p>
          <h4 className="font-display text-xl font-extrabold text-white mt-0.5">
            {excerpt.levelDef.title}
          </h4>
          <p className="text-xs text-[#B3A996] mt-0.5">
            {excerpt.clef === 'treble' ? 'Treble Clef (Female / Youth)' : 'Bass Clef (Adult Male / Changed Low Voice)'} ·
            Actual Range: <strong className="text-[#F5E7C8]">{formatSpanLabel(spanSemitones)}</strong> ·
            16 Bars (4/4)
          </p>
        </div>
        <div className="text-right font-mono shrink-0">
          <p className="text-[10px] uppercase text-[#B3A996]">Part C Best</p>
          <p className="text-2xl font-extrabold text-[#E8B954] tabular-nums">{highScore}%</p>
        </div>
      </div>

      {/* Controls Grid: Level, Metronome BPM, Assistance Mode */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-[#06080D] border border-white/15 p-4">
        <div className="lg:col-span-5 space-y-2">
          <label htmlFor="ss-level-select" className="block text-xs font-bold text-[#DCD3C2]">
            Progressive Difficulty Level (16 Bars)
          </label>
          <div className="flex gap-2">
            <select
              id="ss-level-select"
              value={selectedLevel}
              onChange={(e) => handleNewExcerpt(Number(e.target.value))}
              className="flex-1 border border-white/20 bg-[#0E121A] px-3 py-2 text-xs text-white"
            >
              {SIGHT_SINGING_LEVELS.map((lvl) => (
                <option key={lvl.level} value={lvl.level}>
                  {lvl.title} — {lvl.octaveSpanLabel}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleNewExcerpt(selectedLevel)}
              className="bg-[#0E121A] border border-white/20 px-3 py-2 text-xs font-bold text-white inline-flex items-center gap-1 cursor-pointer hover:border-[#E8B954]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              New
            </button>
          </div>
          <p className="text-[11px] text-[#B3A996]">{excerpt.levelDef.description}</p>
        </div>

        {/* Metronome BPM Controls */}
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="ss-bpm-slider" className="text-xs font-bold text-[#DCD3C2]">
              Metronome: <span className="font-mono text-[#E8B954]">{bpm} BPM</span>
            </label>
            <button
              type="button"
              onClick={() => setMetronomeSoundOn((v) => !v)}
              className="text-[11px] font-bold text-[#F5E7C8] underline cursor-pointer"
            >
              Click Sound: {metronomeSoundOn ? 'ON' : 'OFF'}
            </button>
          </div>
          <input
            id="ss-bpm-slider"
            type="range"
            min={50}
            max={144}
            value={bpm}
            disabled={runMode !== 'idle'}
            onChange={(e) => setBpm(Number(e.target.value))}
            className="w-full accent-[#E8B954] cursor-pointer disabled:opacity-50"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {[60, 72, 84, 96, 112].map((preset) => (
              <button
                key={preset}
                type="button"
                disabled={runMode !== 'idle'}
                onClick={() => setBpm(preset)}
                className={`px-2 py-0.5 text-[10px] font-mono border cursor-pointer disabled:opacity-40 ${
                  bpm === preset
                    ? 'bg-[#E8B954] text-[#06080D] border-[#E8B954] font-bold'
                    : 'bg-[#0E121A] text-[#DCD3C2] border-white/15'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        {/* Pitch Assistance Options */}
        <div className="lg:col-span-3 space-y-2">
          <p className="text-xs font-bold text-[#DCD3C2]">Pitch Hint Assistance</p>
          <div className="flex flex-col gap-1.5">
            {(
              [
                { id: 'off', label: 'Off (Independent)' },
                { id: 'every_2_bars', label: 'Every 2 Measures' },
                { id: 'every_downbeat', label: 'Every Downbeat' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setAssistMode(opt.id)}
                className={`text-left px-2.5 py-1 text-[11px] font-bold border cursor-pointer ${
                  assistMode === opt.id
                    ? 'bg-[#E8B954]/20 border-[#E8B954] text-[#F5E7C8]'
                    : 'bg-[#0E121A] border-white/15 text-[#B3A996] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Action Buttons Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleOrientKey}
            className="bg-[#0E121A] border border-[#E8B954]/60 px-4 py-2.5 text-xs font-bold text-[#F5E7C8] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#171E2E]"
          >
            <Compass className="w-4 h-4 text-[#E8B954]" />
            {excerpt.levelDef.mode === 'atonal'
              ? `Play Starting Pitch (${midiToNoteName(excerpt.notes[0].midi)})`
              : `Play ${excerpt.levelDef.keyLabel} Triad + Low Bass Note`}
          </button>

          {runMode === 'idle' ? (
            <button
              type="button"
              onClick={() => void startSightSingingAttempt()}
              className="bg-[#E8B954] px-5 py-2.5 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F7D986]"
            >
              <Mic className="w-4 h-4" />
              Start 16-Bar Sight-Singing (Mic Graded)
            </button>
          ) : (
            <button
              type="button"
              onClick={runMode === 'singing' ? () => void finalizeAttempt() : stopAll}
              className="bg-rose-500 px-5 py-2.5 text-xs font-extrabold text-white inline-flex items-center gap-1.5 cursor-pointer hover:bg-rose-400"
            >
              <Square className="w-3.5 h-3.5" />
              {runMode === 'singing' ? 'Stop & Grade Now' : 'Stop Playback'}
            </button>
          )}

          <button
            type="button"
            disabled={runMode === 'singing' || runMode === 'count_in'}
            onClick={playEntireExcerpt}
            className="bg-[#0E121A] border border-white/25 px-4 py-2.5 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E8B954] disabled:opacity-40"
          >
            <Play className="w-4 h-4 text-[#E8B954]" />
            Hear Entire Excerpt
          </button>
        </div>

        <div className="flex items-center gap-3">
          {/* Visual Metronome Beat Dots */}
          <div className="flex items-center gap-1.5 bg-[#06080D] border border-white/15 px-3 py-1.5">
            <span className="text-[10px] uppercase tracking-wider text-[#B3A996] mr-1">Beat</span>
            {[1, 2, 3, 4].map((b) => (
              <span
                key={b}
                className={`w-2.5 h-2.5 rounded-full transition-transform ${
                  activeBeatInBar === b && runMode !== 'idle'
                    ? b === 1
                      ? 'bg-[#E8B954] scale-125'
                      : 'bg-emerald-400 scale-110'
                    : 'bg-white/20'
                }`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowNoteNames((v) => !v)}
            className="text-[11px] font-bold text-[#B3A996] underline cursor-pointer hover:text-white"
          >
            {showNoteNames ? 'Hide Note Labels' : 'Show Note Labels'}
          </button>
        </div>
      </div>

      {/* Live Status / Count-in / Mic Banner */}
      {(runMode !== 'idle' || micError) && (
        <div
          className={`px-4 py-2.5 border text-xs flex flex-wrap items-center justify-between gap-2 ${
            micError
              ? 'bg-rose-950/40 border-rose-500/50 text-rose-200'
              : 'bg-[#121926] border-[#E8B954]/40 text-[#F5E7C8]'
          }`}
        >
          <span className="inline-flex items-center gap-2 font-bold">
            {micError ? (
              <MicOff className="w-4 h-4 text-rose-400" />
            ) : runMode === 'playing_excerpt' ? (
              <Volume2 className="w-4 h-4 text-[#E8B954]" />
            ) : (
              <Mic className="w-4 h-4 text-emerald-400" />
            )}
            {micError
              ? micError
              : runMode === 'count_in'
              ? `Count-in: ${countInRemaining}... get ready on Bar 1!`
              : runMode === 'singing'
              ? `Bar ${Math.min(16, Math.floor(Math.max(0, currentBeat) / 4) + 1)} of 16 · Keep a steady ${bpm} BPM!`
              : `Playing complete 16-bar excerpt — Bar ${Math.min(16, Math.floor(Math.max(0, currentBeat) / 4) + 1)} of 16`}
          </span>
          {!micError && runMode === 'singing' && (
            <span className="font-mono text-[#E8B954]">{micStatusText}</span>
          )}
        </div>
      )}

      {/* White Sheet Music Canvas — 16 Bars across 4 Clean SVG Systems */}
      <div className="bg-white border-2 border-[#DCD3C2] shadow-lg overflow-x-auto p-3 md:p-5">
        <div className="min-w-[820px] space-y-2">
          {systems.map((sys) => {
            const leftPad = sys.systemIdx === 0 ? HEADER_LEFT_FIRST : HEADER_LEFT_OTHER;
            const usableW = SVG_WIDTH - leftPad - RIGHT_PAD;
            const measureW = usableW / 4;
            const beatW = measureW / 4;
            const bottomLineY = STAFF_TOP_PAD + 4 * LINE_SPACING;
            const sysStartBeat = sys.startMeasure * 4;
            const sysEndBeat = sysStartBeat + 16;
            const showPlayhead = currentBeat >= sysStartBeat && currentBeat < sysEndBeat;
            const playheadX = leftPad + (currentBeat - sysStartBeat) * beatW;

            return (
              <svg
                key={sys.systemIdx}
                viewBox={`0 0 ${SVG_WIDTH} ${SYSTEM_HEIGHT}`}
                className="w-full h-auto block select-none"
                role="img"
                aria-label={`Sight-singing bars ${sys.startMeasure + 1} to ${sys.startMeasure + 4}`}
              >
                {/* Measure number at start of line */}
                <text
                  x={10}
                  y={STAFF_TOP_PAD - 8}
                  fill="#444444"
                  fontSize="11"
                  fontWeight="700"
                  fontFamily="monospace"
                >
                  m.{sys.startMeasure + 1}
                </text>

                {/* 5 crisp black staff lines */}
                {[0, 1, 2, 3, 4].map((lineIdx) => {
                  const y = STAFF_TOP_PAD + lineIdx * LINE_SPACING;
                  return (
                    <line
                      key={lineIdx}
                      x1={8}
                      y1={y}
                      x2={SVG_WIDTH - RIGHT_PAD}
                      y2={y}
                      stroke="#111111"
                      strokeWidth={1.15}
                    />
                  );
                })}

                {/* Clef Glyph */}
                <text
                  x={14}
                  y={excerpt.clef === 'treble' ? bottomLineY - 2 : bottomLineY - 12}
                  fill="#000000"
                  fontSize={excerpt.clef === 'treble' ? 48 : 34}
                  fontFamily="serif"
                >
                  {excerpt.clef === 'treble' ? '𝄞' : '𝄢'}
                </text>

                {/* Key Signature (sharps/flats; omitted on C Major, A Minor, & Atonal) */}
                {excerpt.levelDef.mode !== 'atonal' &&
                  excerpt.levelDef.keySignatureFifths > 0 &&
                  sharpPositions.map((step, idx) => (
                    <text
                      key={`sh-${idx}`}
                      x={46 + idx * 9}
                      y={bottomLineY - step * HALF_STEP_PX + 5}
                      fill="#000000"
                      fontSize="16"
                      fontWeight="700"
                    >
                      ♯
                    </text>
                  ))}
                {excerpt.levelDef.mode !== 'atonal' &&
                  excerpt.levelDef.keySignatureFifths < 0 &&
                  flatPositions.map((step, idx) => (
                    <text
                      key={`fl-${idx}`}
                      x={46 + idx * 9}
                      y={bottomLineY - step * HALF_STEP_PX + 5}
                      fill="#000000"
                      fontSize="17"
                      fontWeight="700"
                    >
                      ♭
                    </text>
                  ))}

                {/* 4/4 Time Signature on System 1 */}
                {sys.systemIdx === 0 && (
                  <g fill="#000000" fontFamily="serif" fontWeight="700" fontSize="19" textAnchor="middle">
                    <text x={leftPad - 20} y={STAFF_TOP_PAD + 15}>4</text>
                    <text x={leftPad - 20} y={STAFF_TOP_PAD + 33}>4</text>
                  </g>
                )}

                {/* Barlines for the 4 measures in this system */}
                {[0, 1, 2, 3, 4].map((bIdx) => {
                  const x = leftPad + bIdx * measureW;
                  const isFinalEnd = sys.systemIdx === 3 && bIdx === 4;
                  return (
                    <g key={`bar-${bIdx}`}>
                      <line
                        x1={x}
                        y1={STAFF_TOP_PAD}
                        x2={x}
                        y2={bottomLineY}
                        stroke="#111111"
                        strokeWidth={isFinalEnd ? 3.2 : 1.1}
                      />
                      {isFinalEnd && (
                        <line
                          x1={x - 5}
                          y1={STAFF_TOP_PAD}
                          x2={x - 5}
                          y2={bottomLineY}
                          stroke="#111111"
                          strokeWidth={1.1}
                        />
                      )}
                    </g>
                  );
                })}

                {/* Active Moving Playhead Line */}
                {showPlayhead && (
                  <line
                    x1={playheadX}
                    y1={STAFF_TOP_PAD - 20}
                    x2={playheadX}
                    y2={bottomLineY + 20}
                    stroke="#D99B16"
                    strokeWidth={2.5}
                    strokeOpacity={0.85}
                  />
                )}

                {/* Notes inside this 4-bar system */}
                {sys.notes.map((note) => {
                  const x = leftPad + (note.startBeat - sysStartBeat) * beatW + 14;
                  const y = bottomLineY - note.diatonicStep * HALF_STEP_PX;
                  const isHollow = note.durationBeats >= 2;
                  const hasStem = note.durationBeats < 4;
                  const hasDot = note.durationBeats === 1.5 || note.durationBeats === 3;
                  const isEighth = note.durationBeats === 0.5;
                  const stemUp = note.diatonicStep < 4;
                  const grade = noteGrades[note.index];
                  const isActiveNote =
                    currentBeat >= note.startBeat &&
                    currentBeat < note.startBeat + note.durationBeats;

                  const noteColor = isActiveNote
                    ? '#D99B16'
                    : grade?.status === 'matched'
                    ? '#059669'
                    : grade?.status === 'close'
                    ? '#D97706'
                    : grade?.status === 'missed'
                    ? '#DC2626'
                    : '#111111';

                  // Compute required ledger lines (below bottom line: steps -2, -4, ...; above top line step 8: steps 10, 12, ...)
                  const ledgerSteps: number[] = [];
                  if (note.diatonicStep <= -2) {
                    for (let s = -2; s >= note.diatonicStep; s -= 2) ledgerSteps.push(s);
                  } else if (note.diatonicStep >= 10) {
                    for (let s = 10; s <= note.diatonicStep; s += 2) ledgerSteps.push(s);
                  }

                  return (
                    <g key={note.index}>
                      {/* Ledger lines */}
                      {ledgerSteps.map((ls) => {
                        const ly = bottomLineY - ls * HALF_STEP_PX;
                        return (
                          <line
                            key={`lg-${ls}`}
                            x1={x - 9}
                            y1={ly}
                            x2={x + 9}
                            y2={ly}
                            stroke="#111111"
                            strokeWidth={1.1}
                          />
                        );
                      })}

                      {/* Explicit Accidental */}
                      {note.accidentalToDisplay && (
                        <text
                          x={x - 13}
                          y={y + 5}
                          fill={noteColor}
                          fontSize="14"
                          fontWeight="700"
                        >
                          {ACC_GLYPH[note.accidentalToDisplay]}
                        </text>
                      )}

                      {/* Notehead */}
                      <ellipse
                        cx={x}
                        cy={y}
                        rx={5.6}
                        ry={4.1}
                        transform={`rotate(-18 ${x} ${y})`}
                        fill={isHollow ? '#FFFFFF' : noteColor}
                        stroke={noteColor}
                        strokeWidth={isHollow ? 1.8 : 1.1}
                      />

                      {/* Augmentation Dot */}
                      {hasDot && (
                        <circle cx={x + 9} cy={y - 1} r={1.8} fill={noteColor} />
                      )}

                      {/* Stem */}
                      {hasStem && (
                        <line
                          x1={stemUp ? x + 5 : x - 5}
                          y1={y}
                          x2={stemUp ? x + 5 : x - 5}
                          y2={stemUp ? y - 26 : y + 26}
                          stroke={noteColor}
                          strokeWidth={1.3}
                        />
                      )}

                      {/* Eighth-note Flag */}
                      {isEighth && (
                        <path
                          d={
                            stemUp
                              ? `M ${x + 5} ${y - 26} Q ${x + 13} ${y - 21} ${x + 10} ${y - 13}`
                              : `M ${x - 5} ${y + 26} Q ${x + 4} ${y + 21} ${x + 1} ${y + 13}`
                          }
                          fill="none"
                          stroke={noteColor}
                          strokeWidth={1.5}
                        />
                      )}

                      {/* Optional pitch label helper */}
                      {showNoteNames && (
                        <text
                          x={x}
                          y={SYSTEM_HEIGHT - 6}
                          fill="#555555"
                          fontSize="8.5"
                          textAnchor="middle"
                          fontFamily="monospace"
                        >
                          {note.letter}
                          {ACC_GLYPH[note.accidentalToDisplay] || ''}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            );
          })}
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#B3A996]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> Pitch &amp; Beat Matched
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> Close / Off-Beat
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" /> Missed
          </span>
        </div>
        <span>Scoring: 70% Pitch Accuracy + 30% Steady Tempo (100% requires both!).</span>
      </div>

      {/* Final Report Card */}
      {finalReport && (
        <div className="bg-[#06080D] border border-[#E8B954]/50 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {finalReport.overallPercent >= 98 ? (
                <Award className="w-8 h-8 text-[#E8B954]" />
              ) : (
                <CheckCircle2 className="w-7 h-7 text-emerald-400" />
              )}
              <div>
                <h4 className="font-display text-2xl font-extrabold text-white">
                  Sight-Singing Score: {finalReport.overallPercent}% · Grade {finalReport.grade}
                </h4>
                <p className="text-xs text-[#B3A996]">
                  {excerpt.levelDef.title} · {finalReport.bpm} BPM · Assistance:{' '}
                  {finalReport.assistMode === 'off'
                    ? 'Off (Independent)'
                    : finalReport.assistMode === 'every_2_bars'
                    ? 'Every 2 Measures'
                    : 'Every Downbeat'}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={playEntireExcerpt}
              className="bg-[#E8B954] px-4 py-2 text-xs font-extrabold text-[#06080D] inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#F7D986]"
            >
              <Play className="w-4 h-4" />
              Hear Entire 16-Bar Excerpt
            </button>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 font-mono text-xs">
            <div className="bg-[#0E121A] border border-white/10 p-3">
              <div className="text-[#B3A996] uppercase text-[10px]">Pitch Accuracy</div>
              <div className="text-xl font-extrabold text-[#E8B954]">{finalReport.pitchPercent}%</div>
            </div>
            <div className="bg-[#0E121A] border border-white/10 p-3">
              <div className="text-[#B3A996] uppercase text-[10px]">Tempo Steadiness</div>
              <div className="text-xl font-extrabold text-[#F5E7C8]">{finalReport.tempoPercent}%</div>
            </div>
            <div className="bg-[#0E121A] border border-white/10 p-3">
              <div className="text-[#B3A996] uppercase text-[10px]">On-Time Matches</div>
              <div className="text-xl font-extrabold text-emerald-300">
                {finalReport.matchedCount}/{finalReport.totalNotes}
              </div>
            </div>
            <div className="bg-[#0E121A] border border-white/10 p-3">
              <div className="text-[#B3A996] uppercase text-[10px]">Close / Drifted</div>
              <div className="text-xl font-extrabold text-amber-300">{finalReport.closeCount}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
